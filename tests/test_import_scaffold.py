"""`agentcad import` writes an `edit.py` scaffold (Phase 2)."""
import json
from pathlib import Path

from build123d import Axis, Box, Cylinder, Pos, export_step, fillet

from tests.inspection_helpers import core_import_args

from agentcad.cli import cli


def _bracket_step(directory: Path, name: str = "bracket.step") -> Path:
    plate = Box(40, 30, 5)
    body = plate - Pos(10, 0, 5) * Cylinder(5, 10)
    part = fillet(body.edges().group_by(Axis.Z)[-1], 1)
    path = directory / name
    export_step(part, str(path))
    return path


class TestImportScaffold:
    def test_import_writes_edit_py_scaffold(self, runner, isolated_dir):
        """First-time import in a fresh project writes edit.py templated
        for the just-imported version."""
        runner.invoke(cli, ["init"])
        step = _bracket_step(isolated_dir)
        result = runner.invoke(cli, core_import_args(["import", str(step)]))

        scaffold = isolated_dir / "edit.py"
        assert scaffold.exists(), "edit.py scaffold not written"
        content = scaffold.read_text()
        # Templated to the imported version's path
        assert "v1_bracket/output.step" in content
        # Bind selection to the normalized baseline's saved identity map.
        assert "geometry = load_geometry(" in content
        assert "base = geometry.shape" in content
        # Establishes the positive object contract where editing starts.
        assert "build123d Part" in content
        assert "base.solids()" in content
        assert "base.faces()" in content
        assert "base.edges()" in content
        assert "base.bounding_box()" in content
        assert "agentcad measure" in content
        assert "agentcad inspect" in content
        # build123d-only path per design conventions
        assert "from build123d" in content
        # Has show_object so the script produces a v2 immediately
        assert "show_object" in content

    def test_import_full_response_includes_scaffold_path(self, runner, isolated_dir):
        runner.invoke(cli, ["init"])
        step = _bracket_step(isolated_dir)
        result = runner.invoke(cli, core_import_args(["import", str(step)]))
        parsed = json.loads(result.stdout)
        assert parsed.get("scaffold") == "edit.py"

    def test_import_does_not_overwrite_existing_edit_py(self, runner, isolated_dir):
        """Don't clobber the agent's work-in-progress."""
        runner.invoke(cli, ["init"])
        existing = isolated_dir / "edit.py"
        existing.write_text("# my work in progress, do not overwrite\n")
        step = _bracket_step(isolated_dir)
        runner.invoke(cli, core_import_args(["import", str(step)]))
        assert existing.read_text() == "# my work in progress, do not overwrite\n"

    def test_import_response_omits_scaffold_when_already_existed(
        self, runner, isolated_dir
    ):
        """If the scaffold isn't written, the JSON shouldn't claim it was."""
        runner.invoke(cli, ["init"])
        (isolated_dir / "edit.py").write_text("# existing\n")
        step = _bracket_step(isolated_dir)
        result = runner.invoke(cli, core_import_args(["import", str(step)]))
        parsed = json.loads(result.stdout)
        assert "scaffold" not in parsed

    def test_scaffold_runs_successfully_unedited(self, runner, isolated_dir):
        """A fresh agent who runs `agentcad run edit.py --output v2` without
        editing anything should get a successful v2 — useful as a sanity
        baseline before they start modifying."""
        runner.invoke(cli, ["init"])
        step = _bracket_step(isolated_dir)
        runner.invoke(cli, core_import_args(["import", str(step)]))
        # Run the scaffold as-is.
        result = runner.invoke(
            cli, ["run", "edit.py", "--output", "scaffold_baseline"]
        )
        assert result.exit_code == 0, result.output
        parsed = json.loads(result.stdout)
        assert parsed["status"] == "success"
