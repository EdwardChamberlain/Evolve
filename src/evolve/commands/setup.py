"""evolve setup — connect Claude Code on this computer to Evolve, and undo it.

Every change to the engineer's Claude Code settings is described and confirmed
before it is made, and what was added is recorded so ``--remove`` takes out only
that. Building is deliberately not pre-approved: it runs the model's Python.
"""
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import click

from evolve import library
from evolve.commands.skill import _skill_content
from evolve.versioning import atomic_write_json

_SERVER = "evolve"


def claude_dir() -> Path:
    configured = os.environ.get("CLAUDE_CONFIG_DIR")
    return Path(configured).expanduser() if configured else Path.home() / ".claude"


def evolve_command() -> list[str]:
    """An absolute way to start this installation, whatever PATH Claude Code has."""
    found = shutil.which("evolve")
    return [str(Path(found).absolute())] if found else [sys.executable, "-m", "evolve"]


def _registered_server() -> dict | None:
    configured = os.environ.get("CLAUDE_CONFIG_DIR")
    path = (Path(configured).expanduser() if configured else Path.home()) / ".claude.json"
    try:
        return json.loads(path.read_text(encoding="utf-8")).get("mcpServers", {}).get(_SERVER)
    except (OSError, ValueError, AttributeError):
        return None


def _claude(*args: str) -> None:
    done = subprocess.run([shutil.which("claude"), *args], capture_output=True, text=True)
    if done.returncode:
        raise click.ClickException((done.stderr or done.stdout).strip() or "claude failed")


def _rule_path(folder: Path) -> str:
    """A folder as Claude Code permission rules write it: ~/x, or //x from the root."""
    try:
        return f"~/{folder.relative_to(Path.home().resolve()).as_posix()}"
    except ValueError:
        return f"//{folder.as_posix().lstrip('/')}"


def permission_rules() -> list[str]:
    folder = _rule_path(library.parts_dir())
    return [f"Read({folder}/**)", f"Edit({folder}/**)", "Bash(evolve review wait *)"]


def _read_settings(path: Path) -> dict:
    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return {}
    try:
        settings = json.loads(text) if text.strip() else {}
        allowed = settings.get("permissions", {}).get("allow", [])
        if not isinstance(allowed, list):
            raise ValueError
    except (ValueError, AttributeError):
        raise click.ClickException(f"{path} is not valid Claude Code settings, so it was left alone.")
    return settings


class _Record:
    """What setup added, so removing it never takes out what was already there."""

    def __init__(self):
        self.path = library.settings_dir() / "setup.json"
        try:
            self.data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.data = {}

    def save(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        atomic_write_json(self.path, self.data)


def _server_step(record):
    command = [*evolve_command(), "mcp"]
    current = _registered_server()
    step = {"step": "server", "change": "Add the Evolve tools to Claude Code, for every folder: "
            f"claude mcp add --scope user {_SERVER} -- {' '.join(command)}"}
    if current and [current.get("command"), *current.get("args", [])] == command:
        return step | {"state": "already done"}
    if not shutil.which("claude"):
        return step | {"state": "skipped", "reason": "Claude Code (the `claude` command) was not found. "
                       "Install it, then run `evolve setup` again."}

    def apply():
        if current:
            _claude("mcp", "remove", _SERVER, "--scope", "user")
        _claude("mcp", "add", "--scope", "user", _SERVER, "--", *command)
        record.data["server"] = True

    return step | {"apply": apply}


def _skill_step(record):
    path = claude_dir() / "skills" / "evolve" / "SKILL.md"
    step = {"step": "skill", "change": f"Teach Claude how to use Evolve, for every folder: write {path}"}
    content = _skill_content()
    if path.is_file() and path.read_text(encoding="utf-8", errors="replace") == content:
        return step | {"state": "already done"}

    def apply():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        record.data["skill"] = str(path)

    return step | {"apply": apply}


def _permission_step(record):
    path = claude_dir() / "settings.json"
    settings = _read_settings(path)
    have = settings.get("permissions", {}).get("allow", [])
    missing = [rule for rule in permission_rules() if rule not in have]
    step = {"step": "permissions", "change": "Let Claude read and edit your parts, and wait for your "
            f"comments, without asking each time. Building still asks. Adds to {path}: {', '.join(missing or permission_rules())}"}
    if not missing:
        return step | {"state": "already done"}

    def apply():
        latest = _read_settings(path)
        allowed = latest.setdefault("permissions", {}).setdefault("allow", [])
        allowed.extend(rule for rule in missing if rule not in allowed)
        path.parent.mkdir(parents=True, exist_ok=True)
        atomic_write_json(path, latest)
        record.data["rules"] = sorted({*record.data.get("rules", []), *missing})

    return step | {"apply": apply}


def _removal_steps(record):
    if record.data.get("server") and shutil.which("claude") and _registered_server():
        def remove_server():
            _claude("mcp", "remove", _SERVER, "--scope", "user")
            record.data.pop("server")

        yield {"step": "server", "change": "Remove the Evolve tools from Claude Code", "apply": remove_server}
    skill = record.data.get("skill")
    if skill and Path(skill).is_file():
        def remove_skill():
            Path(skill).unlink()
            if not any(Path(skill).parent.iterdir()):
                Path(skill).parent.rmdir()
            record.data.pop("skill")

        yield {"step": "skill", "change": f"Delete {skill}", "apply": remove_skill}
    rules = record.data.get("rules")
    if rules:
        path = claude_dir() / "settings.json"

        def remove_rules():
            settings = _read_settings(path)
            permissions = settings.get("permissions", {})
            permissions["allow"] = [rule for rule in permissions.get("allow", []) if rule not in rules]
            atomic_write_json(path, settings)
            record.data.pop("rules")

        yield {"step": "permissions", "change": f"Remove from {path}: {', '.join(rules)}", "apply": remove_rules}


@click.command("setup")
@click.option("--yes", is_flag=True, help="Make the changes without asking.")
@click.option("--remove", is_flag=True, help="Undo what setup added. Your parts are kept.")
def setup_command(yes, remove):
    """Connect Claude Code on this computer to Evolve."""
    record = _Record()
    steps = []
    try:
        planned = list(_removal_steps(record)) if remove else [
            _server_step(record), _skill_step(record), _permission_step(record)]
        ask = not yes and sys.stdin.isatty()
        for step in planned:
            apply = step.pop("apply", None)
            if apply:
                click.echo(f"\n{step['change']}", err=True)
                if yes or (ask and click.confirm("Do this?", default=True, err=True)):
                    apply()
                    record.save()
                    step["state"] = "done"
                else:
                    step["state"] = "not done"
            steps.append(step)
        if not remove:
            library.parts_dir().mkdir(parents=True, exist_ok=True)
    except (click.ClickException, OSError) as exc:
        click.echo(json.dumps({"command": "setup", "status": "error", "steps": steps,
                               "message": getattr(exc, "message", str(exc))}))
        sys.exit(1)
    result = {"command": "setup", "status": "success", "steps": steps, "parts_folder": str(library.parts_dir())}
    if not (yes or ask) and any(step.get("state") == "not done" for step in steps):
        result["message"] = "Nothing was changed: run `evolve setup` in a terminal to confirm, or add --yes."
    elif not remove:
        result["next"] = 'Start Claude Code and say "Make me a shelf bracket", or run `evolve open`.'
    click.echo(json.dumps(result))


@click.command("mcp")
def mcp_command():
    """Run the MCP server on stdio."""
    import runpy

    runpy.run_module("evolve.mcp", run_name="__main__")
