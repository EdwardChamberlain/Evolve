#!/usr/bin/env python3
"""Capture or check reference geometry across a CAD kernel change.

    python scripts/geometry_reference.py capture --output REFERENCE.json
    python scripts/geometry_reference.py check REFERENCE.json

Only agentcad's own API and build123d scripts are used, never the kernel
binding directly, so the same file measures the stack on either side of an
upgrade. ``check`` exits 1 and lists every value outside tolerance.
"""

from __future__ import annotations

import argparse
import importlib.metadata
import json
import math
import os
import shutil
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_REFERENCE = ROOT / "tests" / "fixtures" / "geometry_reference.json"

# One short model per family of kernel operation that a port could disturb.
MODELS = {
    "boolean": "show_object(Box(40, 30, 10) - Cylinder(6, 10) - Pos(12, 8, 0) * Cylinder(2, 10))",
    "fillet": "b = Box(40, 30, 10)\nshow_object(fillet(b.edges().filter_by(Axis.Z), 4))",
    "chamfer": "b = Box(40, 30, 10)\nshow_object(chamfer(b.faces().sort_by(Axis.Z)[-1].edges(), 1.5))",
    "shell": "b = Box(40, 30, 20)\nshow_object(offset(b, amount=-2, openings=b.faces().sort_by(Axis.Z)[-1:]))",
    "loft": "show_object(loft([Plane.XY * Rectangle(30, 20), Plane.XY.offset(25) * Circle(8)]))",
    "revolve": "show_object(revolve(Plane.XZ * Pos(15, 0) * Circle(4), Axis.Z, 270))",
    "sweep": (
        "path = Line((0, 0, 0), (0, 0, 20)) + RadiusArc((0, 0, 20), (15, 0, 35), 15)\n"
        "show_object(sweep(Plane.XY * Circle(3), path=path))"
    ),
    "taper": "show_object(extrude(Rectangle(20, 20), 15, taper=8))",
    "assembly": (
        "show_object(Box(40, 40, 5), id='base', name='Base')\n"
        "show_object(Pos(0, 0, 10) * Sphere(5), id='ball', name='Ball')\n"
        "show_object(Pos(12, 12, 10) * Torus(6, 1.5), id='ring', name='Ring')"
    ),
}


def _sources() -> dict[str, tuple[str, str]]:
    sources = {f"model/{name}": ("source", source) for name, source in MODELS.items()}
    sources["example/cloud-bracket"] = (
        "script", str(ROOT / "examples" / "cloud" / "bracket.py")
    )
    sources["recipe/pcb-enclosure"] = (
        "project", str(ROOT / "recipes" / "pcb_enclosure" / "example.py")
    )
    for folder in ("comparison", "real_world", "validation"):
        for path in sorted((ROOT / "tests" / "fixtures" / folder).glob("*")):
            if path.suffix in {".step", ".stp", ".brep"}:
                sources[f"fixture/{folder}/{path.name}"] = ("cad", str(path))
    return sources


def _run_script(script: Path, work: Path, *, project: Path | None = None) -> Path:
    """Run one script through the real CLI and return its STEP output."""
    from click.testing import CliRunner

    from agentcad.cli import cli

    os.environ["AGENTCAD_VIEWER_HOME"] = str(work / "viewer")
    if project is not None:
        work = project
    os.chdir(work)
    runner = CliRunner()
    for args in (
        ["init", "--name", "reference", "--no-agent-setup"],
        ["run", str(script), "--label", "ref", "--no-preview", "--no-view", "--no-daemon"],
    ):
        result = runner.invoke(cli, args)
        if result.exit_code:
            raise RuntimeError(result.stdout[-2000:] or repr(result.exception))
    return next(work.rglob("output.step"))


def measure(item: tuple[str, tuple[str, str]]) -> tuple[str, dict]:
    with tempfile.TemporaryDirectory(prefix="geometry-reference-") as directory:
        try:
            return _measure(item, Path(directory).resolve())
        finally:
            os.chdir(ROOT)


def _measure(item: tuple[str, tuple[str, str]], work: Path) -> tuple[str, dict]:
    name, (kind, value) = item
    from agentcad.metrics import compute_metrics
    from agentcad.step_io import load_cad_shape

    try:
        if kind == "source":
            script = work / "model.py"
            script.write_text(value + "\n", encoding="utf-8")
            path = _run_script(script, work)
        elif kind == "script":
            path = _run_script(Path(value), work)
        elif kind == "project":
            # Scripts with sibling modules and data run from a private copy.
            source = Path(value)
            copy = work / source.parent.name
            shutil.copytree(source.parent, copy)
            path = _run_script(copy / source.name, work, project=copy)
        else:
            path = Path(value)
        metrics = compute_metrics(load_cad_shape(path))
        if abs(metrics.get("volume") or 0) < 1e-6:
            metrics.pop("center_of_mass", None)  # Divided by nothing: noise.
        return name, metrics
    except Exception as exc:  # A failure is itself a comparable result.
        return name, {"error": type(exc).__name__, "detail": str(exc)[-2000:]}


def capture(jobs: int) -> dict:
    with ProcessPoolExecutor(max_workers=jobs) as pool:
        cases = dict(pool.map(measure, _sources().items()))
    versions = {}
    for package in ("build123d", "nanocct"):
        try:
            versions[package] = importlib.metadata.version(package)
        except importlib.metadata.PackageNotFoundError:
            pass
    return {"schema_version": 1, "versions": versions, "cases": cases}


def differences(expected, actual, *, rel: float, abs_: float, path: str = "") -> list[str]:
    if path.endswith("/detail"):  # Error wording may change with the kernel.
        return []
    if isinstance(expected, dict) and isinstance(actual, dict):
        found = []
        for key in sorted(expected.keys() | actual.keys()):
            if key not in expected or key not in actual:
                found.append(f"{path}/{key}: only in {'reference' if key in expected else 'current'}")
            else:
                found += differences(
                    expected[key], actual[key], rel=rel, abs_=abs_, path=f"{path}/{key}"
                )
        return found
    if isinstance(expected, list) and isinstance(actual, list) and len(expected) == len(actual):
        return [
            line
            for index, (left, right) in enumerate(zip(expected, actual))
            for line in differences(left, right, rel=rel, abs_=abs_, path=f"{path}/{index}")
        ]
    numeric = all(
        isinstance(value, (int, float)) and not isinstance(value, bool)
        for value in (expected, actual)
    )
    # Counts must match exactly; only measured floats get a tolerance.
    if numeric and (isinstance(expected, float) or isinstance(actual, float)):
        same = math.isclose(expected, actual, rel_tol=rel, abs_tol=abs_)
    else:
        same = expected == actual
    return [] if same else [f"{path}: reference {expected!r}, current {actual!r}"]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--jobs", type=int, default=2)
    commands = parser.add_subparsers(dest="command", required=True)
    capture_parser = commands.add_parser("capture")
    capture_parser.add_argument("--output", type=Path, default=DEFAULT_REFERENCE)
    check_parser = commands.add_parser("check")
    check_parser.add_argument("reference", type=Path, nargs="?", default=DEFAULT_REFERENCE)
    check_parser.add_argument("--rel", type=float, default=1e-5)
    check_parser.add_argument("--abs", type=float, default=1e-3, dest="abs_")
    args = parser.parse_args()

    current = capture(args.jobs)
    if args.command == "capture":
        args.output.write_text(json.dumps(current, indent=1, sort_keys=True) + "\n")
        failed = [name for name, value in current["cases"].items() if "error" in value]
        print(f"Captured {len(current['cases'])} cases to {args.output}; errors: {failed or 'none'}")
        return 0
    reference = json.loads(args.reference.read_text())
    found = differences(reference["cases"], current["cases"], rel=args.rel, abs_=args.abs_)
    for name, value in current["cases"].items():
        if "error" in value and "error" not in reference["cases"].get(name, {}):
            print(f"/{name} failed: {value['error']}: {value['detail']}")
    print("\n".join(found) or f"All {len(current['cases'])} cases match.")
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
