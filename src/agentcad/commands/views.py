"""``agentcad views`` and ``agentcad section``: pictures to check a part against a drawing."""
import json
import math
import sys
from pathlib import Path

import click

from agentcad.commands._daemon_routing import (
    maybe_route_through_daemon,
    maybe_spawn_daemon_for_next_run,
)
from agentcad.commands._input_recovery import missing_step_payload
from agentcad.commands.render import _is_version_dir
from agentcad.project import derived_dir, get_project, project_options
from agentcad.viewer.config import parse_section_spec

# Which named view looks back along each picture-space direction.
_FACE_ON = {
    (1, 0, 0): "right", (-1, 0, 0): "left",
    (0, 1, 0): "back", (0, -1, 0): "front",
    (0, 0, 1): "top", (0, 0, -1): "bottom",
}


def _fail(command, message, **extra):
    click.echo(json.dumps({
        "command": command, "status": "error", "message": message,
        "next_actions": [f"agentcad {command} --help"], **extra,
    }))
    sys.exit(1)


def _common_options(function):
    for option in reversed((
        click.option("--up", type=click.Choice(["y", "z"]), default=None,
                     help="Model axis that points up in the pictures (default: render.up in agentcad.toml, else z)."),
        click.option("--perspective", is_flag=True, default=False,
                     help="Perspective for angled views. Straight views stay parallel, to compare with a drawing."),
        click.option("--size", default=512, show_default=True, type=click.IntRange(128, 2048),
                     help="Pixels along each side of one view."),
        click.option("--no-daemon", is_flag=True, default=False, help="Skip daemon routing for this run."),
    )):
        function = option(function)
    return function


def _daemon_argv(argv, up, perspective, size):
    if up:
        argv += ["--up", up]
    if perspective:
        argv.append("--perspective")
    if size != 512:
        argv += ["--size", str(size)]
    return argv


def _load(command, step_path):
    from agentcad.step_io import load_cad_shape

    try:
        return load_cad_shape(step_path)
    except ValueError as exc:
        click.echo(json.dumps({
            "command": command, "status": "malformed", "message": str(exc),
            "suggestion": "Re-export from your CAD tool; the file may be incomplete or corrupted.",
        }))
        sys.exit(1)


def _output_dir(command, step_path, folder):
    parent = derived_dir(command, step_path)
    directory = parent / folder if _is_version_dir(parent) else parent / f"{step_path.stem}_{folder}"
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def _artifact(path):
    return get_project().artifact_path(path) if get_project().configured else path


def _render(command, shape, views, sheet, paths, *, up, **options):
    from agentcad.render import RenderUnavailableError, current_up, render_view_sheet, up_axis

    try:
        with up_axis(up):
            render_view_sheet(shape, views, sheet, view_paths=paths, **options)
            return current_up()
    except RenderUnavailableError as exc:
        _fail(command, str(exc), error_kind="render_unavailable",
              suggestion="Use an X11/XWayland desktop session, or prefix the command with `xvfb-run -a` "
                         "when running headlessly. If a daemon has lost its display, add --no-daemon.")


@click.command()
@click.argument("step_file")
@_common_options
@project_options
def views(step_file, up, perspective, size, no_daemon):
    """Draw the standard views of a STEP file: one labelled sheet plus each view.

    Front, back, left, right, top, bottom and two angled views from opposite
    corners, with edge lines. Read `sheet`; open one of `renders` for detail.
    More: agentcad docs render.
    """
    step_path = Path(step_file)
    if not step_path.is_file():
        click.echo(json.dumps(missing_step_payload("views", step_file, {
            "--up": up, "--perspective": perspective, "--size": size, "--no-daemon": no_daemon,
        })))
        sys.exit(1)
    maybe_route_through_daemon(_daemon_argv(["views", step_file], up, perspective, size), no_daemon=no_daemon)

    from agentcad.render import STANDARD_VIEWS, _view_key

    shape = _load("views", step_path)
    directory = _output_dir("views", step_path, "views")
    paths = [_artifact(directory / f"{_view_key(label)}.png") for label, _ in STANDARD_VIEWS]
    sheet = _artifact(directory / "sheet.png")
    used_up = _render("views", shape, STANDARD_VIEWS, sheet, paths, up=up,
                      size=size, columns=4, perspective=perspective)
    click.echo(json.dumps({
        "command": "views", "status": "success", "sheet": str(sheet),
        "renders": {_view_key(label): str(path) for (label, _), path in zip(STANDARD_VIEWS, paths)},
        "up": used_up, "projection": "perspective angled views" if perspective else "parallel",
    }))
    maybe_spawn_daemon_for_next_run(no_daemon=no_daemon)


def _section_views(axis, flip, up):
    """Look square at the cut from the removed side, plus one angled view."""
    from agentcad.render import upright_point

    removed = [0, 0, 0]
    removed["xyz".index(axis)] = -1 if flip else 1
    normal = upright_point(removed, up)
    face = _FACE_ON[tuple(int(value) for value in normal)]
    tilt = (0.5, -0.5, 0.0) if normal[2] else (-0.5 * normal[1], 0.5 * normal[0], 0.5)
    eye = [n + t for n, t in zip(normal, tilt)]
    length = math.sqrt(sum(value * value for value in eye))
    angled = (math.degrees(math.atan2(-eye[0], eye[1])), -math.degrees(math.asin(eye[2] / length)))
    return [("CUT FACE", face), ("ANGLED", angled)]


# ignore_unknown_options lets `-x=25` (keep the other half) reach the argument.
@click.command(context_settings={"ignore_unknown_options": True})
@click.argument("step_file")
@click.argument("plane")
@_common_options
@project_options
def section(step_file, plane, up, perspective, size, no_daemon):
    """Cut a STEP file at PLANE and look at the cut face.

    PLANE is x, y or z with an optional offset in model units: x, z=12.5.
    Without an offset the cut is through the middle. The half with larger
    coordinates is removed; write -x=25 to remove the other half. The camera
    always stands on the removed side. The STEP file is not changed.
    More: agentcad docs render.
    """
    try:
        parsed = parse_section_spec(plane)
        if not parsed.get("enabled"):
            raise ValueError("PLANE needs an axis such as 'x', 'y=0' or 'z=10'.")
    except ValueError as exc:
        _fail("section", str(exc))
    step_path = Path(step_file)
    if not step_path.is_file():
        click.echo(json.dumps(missing_step_payload("section", step_file, {
            "PLANE": plane, "--up": up, "--perspective": perspective, "--size": size, "--no-daemon": no_daemon,
        })))
        sys.exit(1)
    maybe_route_through_daemon(
        _daemon_argv(["section", step_file, plane], up, perspective, size), no_daemon=no_daemon,
    )

    from agentcad.render import current_up
    from agentcad.section import analyze_cavity_evidence, cut_shape_by_section

    shape = _load("section", step_path)
    try:
        cut = cut_shape_by_section(shape, axis=parsed["axis"], offset_mm=parsed.get("offset_mm"),
                                   flip=bool(parsed.get("flip", False)))
        cavity = analyze_cavity_evidence(shape)
    except (ValueError, RuntimeError) as exc:
        _fail("section", str(exc))
    meta = cut["metadata"]
    # A plane beside the part cuts nothing: the picture would be the uncut outside.
    if not meta["intersects_bbox"]:
        low, high = meta["original_bbox_mm"][meta["axis"]]
        _fail("section", f"The plane {meta['axis']}={meta['offset_mm']:g} does not pass through the model, "
                         f"which spans {low:g} to {high:g} along {meta['axis'].upper()}. "
                         "Choose an offset strictly between them.")
    directory = _output_dir("section", step_path, "sections")
    offset = str(meta["offset_mm"]).replace("-", "m").replace(".", "p")
    stem = f"section_{meta['axis']}_{offset}{'_flip' if meta['flip'] else ''}"
    chosen = _section_views(meta["axis"], meta["flip"], up or current_up())
    paths = [_artifact(directory / f"{stem}_{key}.png") for key in ("face", "angled")]
    sheet = _artifact(directory / f"{stem}.png")
    used_up = _render("section", cut["shape"], chosen, sheet, paths, up=up,
                      size=size, columns=2, perspective=perspective, section_cap_shape=cut["cap_shape"])
    click.echo(json.dumps({
        "command": "section", "status": "success", "sheet": str(sheet),
        "renders": {"face": str(paths[0]), "angled": str(paths[1])},
        "up": used_up, "face_view": chosen[0][1], "section": meta, "cavity_evidence": cavity,
    }))
    maybe_spawn_daemon_for_next_run(no_daemon=no_daemon)
