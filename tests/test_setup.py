"""`evolve setup` changes Claude Code's settings only as agreed, and undoes only its own."""
import json
import shutil

import pytest

from evolve.cli import cli
from evolve.commands import setup as claude_setup


@pytest.fixture
def computer(tmp_path, monkeypatch):
    """A home folder of its own and a `claude` command that records what it is asked."""
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    monkeypatch.setenv("EVOLVE_HOME", str(tmp_path / ".evolve"))
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(tmp_path / ".claude"))
    monkeypatch.delenv("EVOLVE_PARTS_DIR", raising=False)
    calls = []

    def claude(*args):
        calls.append(args)
        config = tmp_path / ".claude" / ".claude.json"
        config.parent.mkdir(exist_ok=True)
        servers = {"evolve": {"command": args[-2], "args": [args[-1]]}} if args[1] == "add" else {}
        config.write_text(json.dumps({"mcpServers": servers}))

    monkeypatch.setattr(claude_setup, "_claude", claude)
    monkeypatch.setattr(claude_setup, "evolve_command", lambda: ["/opt/evolve"])
    monkeypatch.setattr(shutil, "which", lambda name: f"/usr/bin/{name}")
    return tmp_path, calls


def run(runner, *args):
    result = runner.invoke(cli, ["setup", *args])
    return result.exit_code, json.loads(result.stdout.strip().splitlines()[-1])


def settings(home):
    return json.loads((home / ".claude" / "settings.json").read_text())


def test_without_an_answer_nothing_changes(runner, computer):
    home, calls = computer

    code, data = run(runner)

    assert code == 0 and "Nothing was changed" in data["message"]
    assert [step["state"] for step in data["steps"]] == ["not done"] * 3
    assert calls == [] and not (home / ".claude").exists()


def test_setup_connects_claude_code_without_approving_builds(runner, computer):
    home, calls = computer

    code, data = run(runner, "--yes")

    assert code == 0, data
    assert calls == [("mcp", "add", "--scope", "user", "evolve", "--", "/opt/evolve", "mcp")]
    assert settings(home)["permissions"]["allow"] == [
        "Read(~/EvolveParts/**)", "Edit(~/EvolveParts/**)", "Bash(evolve review wait *)"]
    skill = (home / ".claude" / "skills" / "evolve" / "SKILL.md").read_text()
    frontmatter = skill.split("---")[1]
    assert "Bash(evolve:*)" not in frontmatter and "evolve run" not in frontmatter
    assert [step["state"] for step in run(runner, "--yes")[1]["steps"]] == ["already done"] * 3
    assert len(calls) == 1


def test_remove_takes_out_only_what_setup_added(runner, computer):
    home, calls = computer
    (home / ".claude").mkdir()
    (home / ".claude" / "settings.json").write_text(json.dumps(
        {"model": "opus", "permissions": {"allow": ["Edit(~/EvolveParts/**)", "Bash(ls)"], "deny": ["Read(.env)"]}}))
    run(runner, "--yes")

    code, data = run(runner, "--remove", "--yes")

    assert code == 0, data
    assert settings(home) == {"model": "opus", "permissions": {
        "allow": ["Edit(~/EvolveParts/**)", "Bash(ls)"], "deny": ["Read(.env)"]}}
    assert not (home / ".claude" / "skills" / "evolve").exists()
    assert calls[-1] == ("mcp", "remove", "evolve", "--scope", "user")


def test_settings_it_cannot_read_are_left_alone(runner, computer):
    home, calls = computer
    (home / ".claude").mkdir()
    (home / ".claude" / "settings.json").write_text("{not json")

    code, data = run(runner, "--yes")

    assert code == 1 and "left alone" in data["message"]
    assert (home / ".claude" / "settings.json").read_text() == "{not json"
    assert calls == []


def test_missing_claude_is_explained(runner, computer, monkeypatch):
    monkeypatch.setattr(shutil, "which", lambda name: None)

    code, data = run(runner, "--yes")

    assert code == 0
    assert data["steps"][0]["state"] == "skipped" and "Claude Code" in data["steps"][0]["reason"]
