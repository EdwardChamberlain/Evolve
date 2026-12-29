"""evolve skill — install or show the agent skill file.

The skill body is the canonical guide from `evolve.guide`; this module only
adds the Agent Skills frontmatter and the `.claude/skills` install location.
`evolve init` installs the skill automatically, so this command is mainly a
refresh/repair path.
"""

import json
from pathlib import Path

import click
from evolve.project import get_project, project_options

from evolve.guide import GUIDE_BODY, guide_fingerprint, read_text_file
from evolve.runners import RUNTIME


SKILL_RELATIVE_PATH = Path(".claude") / "skills" / "evolve" / "SKILL.md"

_FRONTMATTER = """\
---
name: evolve
description: >
  CAD tool for AI agents. Use when the user asks you to design, model, or build
  a 3D object. evolve executes build123d Python scripts and produces STEP
  files, PNG renders, mesh exports (STL/GLB/OBJ), and geometric metrics.
compatibility: Requires Python 3.12 or newer and evolve installed from its repository.
allowed-tools: Bash(evolve docs *) Bash(evolve context *) Bash(evolve review wait *)
---

"""


def _skill_content() -> str:
    return _FRONTMATTER + GUIDE_BODY


def install_skill(cwd: Path) -> dict:
    """Write the skill file and return install evidence."""
    skill_path = cwd / SKILL_RELATIVE_PATH
    skill_path.parent.mkdir(parents=True, exist_ok=True)
    skill_path.write_text(_skill_content(), encoding="utf-8")
    return {
        "runtime": RUNTIME,
        "path": str(skill_path),
        "guide_fingerprint": guide_fingerprint(),
    }


def skill_status(cwd: Path) -> dict:
    """Report whether the installed skill matches this package's guide."""
    skill_path = cwd / SKILL_RELATIVE_PATH
    if not skill_path.exists():
        return {"state": "missing", "path": str(skill_path)}
    try:
        installed = read_text_file(skill_path)
    except UnicodeDecodeError:
        return {"state": "stale", "path": str(skill_path)}
    except OSError:
        return {"state": "missing", "path": str(skill_path)}
    state = "current" if installed == _skill_content() else "stale"
    return {"state": state, "path": str(skill_path)}


@click.group()
@project_options
def skill():
    """Manage the evolve agent skill."""


@skill.command()
def show():
    """Print the skill file content as JSON."""
    click.echo(json.dumps({
        "command": "skill show",
        "status": "success",
        "runtime": RUNTIME,
        "guide_fingerprint": guide_fingerprint(),
        "content": _skill_content(),
    }))


@skill.command()
def install():
    """Install the agent skill to .claude/skills/evolve/SKILL.md."""
    result = install_skill(get_project().project_root)
    click.echo(json.dumps({
        "command": "skill install",
        "status": "success",
        **result,
        "message": "Skill installed. Claude Code will auto-discover it in this project.",
    }))
