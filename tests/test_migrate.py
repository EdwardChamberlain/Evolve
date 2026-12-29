"""Converting a part folder made with agentcad keeps everything the engineer made."""
import json
import shutil
from pathlib import Path

import pytest

from evolve.cli import cli
from evolve.migrate import current_path

# Recorded with the last agentcad-named release: one saved version with retained
# history, a comment and an approval.
OLD_PROJECT = Path(__file__).parent / "fixtures" / "old_project"


@pytest.fixture
def old_project(isolated_dir):
    shutil.copytree(OLD_PROJECT, isolated_dir, dirs_exist_ok=True)
    return isolated_dir


def invoke(runner, *args):
    result = runner.invoke(cli, list(args))
    return result.exit_code, json.loads(result.stdout)


def test_other_commands_ask_for_migration_first(runner, old_project):
    code, data = invoke(runner, "context")

    assert code != 0
    assert data["reason"] == "old_project_format"
    assert data["suggestion"].startswith("evolve migrate")
    assert not (old_project / "evolve.json").exists()


def test_migrate_keeps_versions_comments_approvals_and_history(runner, old_project):
    code, data = invoke(runner, "migrate")
    assert code == 0, data

    _, context = invoke(runner, "context")
    assert [v["label"] for v in context["versions"]] == ["base"]
    _, review = invoke(runner, "review", "list")
    assert [c["text"] for c in review["comments"]] == ["Make it taller"]
    assert [a["version"] for a in review["approvals"]] == [1]
    _, changes = invoke(runner, "changes", "list", "--experimental-changes")
    assert [c["integrity"] for c in changes["changes"]] == ["verified"]
    assert not list(old_project.glob("*agentcad*"))


def test_migrate_updates_scripts_and_guidance_but_not_saved_copies(runner, old_project):
    saved = (old_project / "v1_base" / "script.py").read_bytes()

    assert invoke(runner, "migrate")[0] == 0

    assert "from evolve.helpers import *" in (old_project / "part.py").read_text()
    assert (old_project / "v1_base" / "script.py").read_bytes() == saved
    guide = (old_project / "AGENTS.md").read_text()
    assert "Keep this line." in guide and "<!-- evolve:start -->" in guide
    assert "agentcad" not in guide
    assert (old_project / ".claude/skills/evolve/SKILL.md").is_file()
    assert not (old_project / ".claude/skills/agentcad").exists()


def test_migrate_points_out_old_server_settings_without_editing_them(runner, old_project):
    config = '{"mcpServers":{"agentcad":{"command":"python","args":["-m","agentcad.mcp"]}}}'
    (old_project / ".mcp.json").write_text(config)

    code, data = invoke(runner, "migrate")

    assert code == 0 and "evolve mcp" in data["change_by_hand"][0]
    assert (old_project / ".mcp.json").read_text() == config


def test_migrate_changes_nothing_when_a_new_file_is_in_the_way(runner, old_project):
    (old_project / ".evolve").mkdir()

    code, data = invoke(runner, "migrate")

    assert code != 0 and "Both" in data["message"]
    assert (old_project / "agentcad.json").is_file()
    assert (old_project / ".agentcad").is_dir()


def test_migrate_twice_reports_nothing_to_do(runner, old_project):
    assert invoke(runner, "migrate")[0] == 0

    code, data = invoke(runner, "migrate")

    assert code != 0 and "Nothing to migrate" in data["message"]


def test_recorded_paths_are_translated_only_at_the_old_state_folder():
    assert current_path(".agentcad/changes/x.json") == ".evolve/changes/x.json"
    assert current_path("v1_base/agentcad.step") == "v1_base/agentcad.step"
