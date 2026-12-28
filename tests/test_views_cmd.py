"""Standard views, sections and the up direction.

The test part is deliberately lopsided so a wrong side or a flipped axis shows.
"""
import json

import pytest
from build123d import Box, Cylinder, Pos, Rot, export_step
from PIL import Image, ImageChops

from agentcad import render as render_module
from agentcad.cli import cli
from agentcad.commands.views import _section_views
from agentcad.render import render_shape, render_shape_custom

VIEW_KEYS = ["front", "back", "left", "right", "top", "bottom", "iso", "opposite_iso"]


def _part():
    part = Box(60, 40, 30)
    part -= Pos(22, -14, 11) * Box(16, 12, 8)
    part += Pos(37, 0, -10) * Box(14, 10, 10)
    part -= Pos(-12, 20, 3) * (Rot(90, 0, 0) * Cylinder(7, 30))
    return part


@pytest.fixture
def step(isolated_dir):
    export_step(_part(), "part.step")
    return "part.step"


def _call(runner, *args):
    result = runner.invoke(cli, [*args, "--no-daemon"])
    return result.exit_code, json.loads(result.stdout)


def _same(a, b):
    with Image.open(a) as left, Image.open(b) as right:
        return ImageChops.difference(left.convert("RGB"), right.convert("RGB")).getbbox() is None


def _section_pixels(path):
    """Count the orange-brown pixels that mark cut material."""
    with Image.open(path) as image:
        colours = image.convert("RGB").getcolors(maxcolors=image.width * image.height)
        return sum(count for count, (r, g, b) in colours if r > g + 20 and g > b + 20)


def test_views_returns_a_sheet_and_every_view(runner, step):
    code, out = _call(runner, "views", step, "--size", "200")

    assert code == 0 and out["status"] == "success"
    assert list(out["renders"]) == VIEW_KEYS
    assert out["up"] == "z"
    with Image.open(out["sheet"]) as sheet:
        assert sheet.size == (800, 460)
    for a, b in (("front", "back"), ("left", "right"), ("top", "bottom"), ("iso", "opposite_iso")):
        assert not _same(out["renders"][a], out["renders"][b]), (a, b)


def test_perspective_changes_only_angled_views(runner, step):
    _, flat = _call(runner, "views", step, "--size", "200")
    saved = {key: Image.open(path).convert("RGB") for key, path in flat["renders"].items()}
    code, deep = _call(runner, "views", step, "--size", "200", "--perspective")

    assert code == 0
    for key, path in deep["renders"].items():
        unchanged = ImageChops.difference(saved[key], Image.open(path).convert("RGB")).getbbox() is None
        assert unchanged == (key not in {"iso", "opposite_iso"}), key


def test_up_y_stands_the_model_on_its_y_axis(runner, isolated_dir):
    export_step(Box(60, 40, 10), "plate.step")  # thin along Z

    def ink(path):
        with Image.open(path) as image:
            rgb = image.convert("RGB")
            flat = Image.new("RGB", rgb.size, rgb.getpixel((0, 0)))
            left, top, right, bottom = ImageChops.difference(rgb, flat).getbbox()
        return (right - left) / (bottom - top)

    _, z_up = _call(runner, "views", "plate.step", "--size", "200")
    assert ink(z_up["renders"]["front"]) == pytest.approx(6, abs=0.3)  # X by Z
    _, y_up = _call(runner, "views", "plate.step", "--size", "200", "--up", "y")
    assert y_up["up"] == "y"
    assert ink(y_up["renders"]["front"]) == pytest.approx(1.5, abs=0.1)  # X by Y


def test_up_direction_comes_from_project_config(runner, step, isolated_dir):
    (isolated_dir / "agentcad.toml").write_text('[render]\nup = "y"\n')
    code, out = _call(runner, "views", step, "--size", "128")
    assert code == 0 and out["up"] == "y"

    (isolated_dir / "agentcad.toml").write_text('[render]\nup = "x"\n')
    code, out = _call(runner, "views", step)
    assert code != 0 and out["reason"] == "invalid_project_config"


@pytest.mark.parametrize("up", ["z", "y"])
@pytest.mark.parametrize("plane", ["x", "y=0", "z", "-x", "-y=0", "-z"])
def test_section_always_shows_the_cut_face(runner, step, plane, up):
    code, out = _call(runner, "section", step, plane, "--size", "200", "--up", up)

    assert code == 0, out
    assert out["section"]["flip"] == plane.startswith("-")
    assert out["face_view"] in VIEW_KEYS
    assert _section_pixels(out["renders"]["face"]) > 2000
    assert _section_pixels(out["renders"]["angled"]) > 1000


def test_section_camera_stands_on_the_removed_side():
    assert _section_views("x", False, "z")[0][1] == "right"
    assert _section_views("x", True, "z")[0][1] == "left"
    assert _section_views("z", False, "z")[0][1] == "top"
    # With Y up, model +Y is the top and model +Z faces the front.
    assert _section_views("y", False, "y")[0][1] == "top"
    assert _section_views("z", False, "y")[0][1] == "front"


@pytest.mark.parametrize("command", [["views", "missing.step"], ["section", "missing.step", "x"]])
def test_missing_step_is_an_actionable_error(runner, isolated_dir, command):
    code, out = _call(runner, *command)
    assert code == 1 and out["status"] == "error"
    assert out["next_actions"]


@pytest.mark.parametrize("plane", ["x=1000", "x=44", "-x=-1000", "x=-1000"])
def test_section_beside_the_part_is_an_error_not_an_uncut_picture(runner, step, plane):
    code, out = _call(runner, "section", step, plane)
    assert code == 1 and out["status"] == "error"
    assert "-30" in out["message"] and "44" in out["message"]


@pytest.mark.parametrize("plane", ["w", "x=abc", "none"])
def test_bad_section_plane_is_rejected(runner, step, plane):
    code, out = _call(runner, "section", step, plane)
    assert code == 1 and out["command"] == "section" and out["status"] == "error"


def test_render_section_needs_no_view(runner, step):
    code, out = _call(runner, "render", step, "--section", "y=0")
    assert code == 0, out
    assert list(out["renders"]) == ["back"]

    code, out = _call(runner, "render", step)
    assert code == 1 and "--view is required" in out["message"]


def test_focus_stays_centred_when_zoomed(tmp_path):
    out = tmp_path / "hole.png"
    render_shape(_part().wrapped, "back", out, zoom=4, focus=(-12, 20, 3))

    with Image.open(out) as image:
        lines = image.convert("L").point(lambda value: 255 if value < 20 else 0).getbbox()
        centre = ((lines[0] + lines[2]) / 2, (lines[1] + lines[3]) / 2)
        assert centre == pytest.approx((image.width / 2, image.height / 2), abs=3)


def test_edge_lines_are_drawn_by_default(tmp_path):
    shape = _part().wrapped
    render_shape(shape, "front", tmp_path / "default.png")
    render_shape_custom(shape, 0, 0, tmp_path / "custom.png")
    render_shape(shape, "front", tmp_path / "plain.png", show_edges=False)

    assert not _same(tmp_path / "default.png", tmp_path / "plain.png")
    assert render_module.current_up() == "z"
