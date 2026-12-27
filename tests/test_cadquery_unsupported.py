"""CadQuery projects and scripts get one clear error and leave no version."""

import json

import pytest

from agentcad.cli import cli
from agentcad.runners.cadquery_check import cadquery_error


@pytest.mark.parametrize("source", [
    "import cadquery as cq\nshow_object(cq.Workplane('XY').box(1, 2, 3))\n",
    "from cadquery import importers\nshow_object(importers.importStep('a.step'))\n",
    "import cadquery.exporters\nshow_object(1)\n",
    "def make():\n    import cadquery\nshow_object(make())\n",
    # `cq` used to be pre-injected, so old scripts may not import it.
    "show_object(cq.Workplane('XY').box(1, 2, 3))\n",
])
def test_cadquery_scripts_are_rejected_before_a_version_exists(runner, isolated_dir, source):
    assert runner.invoke(cli, ["init", "--no-agent-setup"]).exit_code == 0
    manifest = (isolated_dir / "agentcad.json").read_bytes()
    (isolated_dir / "old.py").write_text(source)

    result = runner.invoke(cli, ["run", "old.py", "--label", "old"])

    assert result.exit_code == 1
    payload = json.loads(result.stdout)
    assert payload["error_kind"] == "cadquery_unsupported"
    assert payload["more_at"] == "agentcad docs porting"
    assert (isolated_dir / "agentcad.json").read_bytes() == manifest
    assert not list(isolated_dir.glob("v[0-9]*"))


@pytest.mark.parametrize("source", [
    "show_object(Box(1, 2, 3))\n",
    "# ported from cadquery, was cq.Workplane\nshow_object(Box(1, 2, 3))\n",
    "import numpy as cq\nshow_object(cq)\n",
    "cq = 5\nshow_object(Box(cq, cq, cq))\n",
    "def make(cq):\n    return Box(cq, cq, cq)\nshow_object(make(2))\n",
    "syntax error!",
])
def test_other_scripts_are_not_mistaken_for_cadquery(source):
    assert cadquery_error(source, {"runtime": "build123d"}) is None
    assert cadquery_error(source, {}) is None


def test_cadquery_project_says_which_setting_to_change(runner, isolated_dir):
    assert runner.invoke(cli, ["init", "--no-agent-setup"]).exit_code == 0
    path = isolated_dir / "agentcad.json"
    manifest = json.loads(path.read_text())
    path.write_text(json.dumps({**manifest, "runtime": "cadquery"}))
    (isolated_dir / "box.py").write_text("show_object(Box(1, 2, 3))\n")
    args = ["run", "box.py", "--label", "box", "--no-preview", "--no-view", "--no-daemon"]

    refused = json.loads(runner.invoke(cli, args).stdout)
    assert refused["error_kind"] == "cadquery_unsupported"
    assert 'Set "runtime" to "build123d" in agentcad.json' in refused["suggestion"]

    path.write_text(json.dumps(manifest))
    assert runner.invoke(cli, args).exit_code == 0


def test_porting_guide_exists(runner):
    result = runner.invoke(cli, ["docs", "porting"])
    assert result.exit_code == 0
    assert "Cylinder(RADIUS, HEIGHT)" in json.loads(result.stdout)["content"]
