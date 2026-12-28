"""Convert a part folder made with agentcad, the project Evolve was forked from.

This module and its command are the only places that know the old names.
Saved versions, comments and approvals are moved, never rewritten.
"""
from __future__ import annotations

import os
import re
import tomllib
from pathlib import Path

OLD_NAME = "agentcad"
OLD_MARKER_FILES = ("agentcad.toml", "agentcad.json")
OLD_REGION_MAP_KIND = "agentcad.region_map"
_RENAMES = (("agentcad.toml", "evolve.toml"), ("agentcad.json", "evolve.json"),
            (".agentcad", ".evolve"))
_OLD_BLOCK = re.compile(r"\n*<!-- agentcad:start -->.*?<!-- agentcad:end -->\n*", re.DOTALL)
_OLD_IMPORT = re.compile(r"(?m)^([ \t]*(?:from|import)[ \t]+)agentcad\b")
_OLD_ATTRIBUTE = re.compile(r"\bagentcad\.(api|helpers)\b")
_OLD_SKILL = Path(".claude") / "skills" / "agentcad"


def current_path(relative: str) -> str:
    """Where a path recorded before conversion lives now.

    Retained history is content-hashed, so its records are never rewritten.
    """
    head, separator, rest = str(relative).partition("/")
    return ".evolve" + separator + rest if head == ".agentcad" else str(relative)


class MigrationError(Exception):
    pass


def old_marker(directory: Path) -> Path | None:
    """The agentcad file that marks ``directory`` as an unconverted project."""
    if any((directory / new).exists() for new in ("evolve.toml", "evolve.json")):
        return None
    return next((directory / name for name in OLD_MARKER_FILES if (directory / name).is_file()), None)


def find_old_project(start: Path) -> Path | None:
    for candidate in (start, *start.parents):
        if old_marker(candidate):
            return candidate
        if any((candidate / new).exists() for new in ("evolve.toml", "evolve.json")):
            return None
    return None


def _build_root(root: Path, build_dir: str | None) -> Path:
    if build_dir is None:
        config = root / "agentcad.toml"
        if config.is_file():
            try:
                build_dir = tomllib.loads(config.read_text()).get("build_dir")
            except (OSError, ValueError) as exc:
                raise MigrationError(f"Cannot read {config}: {exc}") from exc
    return (root / (build_dir or ".")).resolve()


def _scripts(root: Path, build_root: Path):
    """The part's own scripts: not saved versions, environments or build output."""
    for directory, names, files in os.walk(root):
        here = Path(directory)
        names[:] = [
            name for name in names
            if not name.startswith(".") and not re.match(r"v\d+_", name)
            and name not in {"node_modules", "__pycache__", "venv"}
            and (build_root == root or here / name != build_root)
        ]
        yield from (here / name for name in files if name.endswith(".py"))


def migrate_project(root: Path, build_dir: str | None = None) -> dict:
    build_root = _build_root(root, build_dir)
    directories = [root] if build_root == root else [root, build_root]

    # Check everything before changing anything.
    renames = []
    for directory in directories:
        for old, new in _RENAMES:
            source, target = directory / old, directory / new
            if not source.exists():
                continue
            if target.exists():
                raise MigrationError(
                    f"Both {source} and {target} exist. Move one of them aside, then migrate again.")
            renames.append((source, target))
    if not renames:
        raise MigrationError(f"Nothing to migrate in {root}: it has no agentcad files.")

    for source, target in renames:
        source.rename(target)

    updated = []
    for script in _scripts(root, build_root):
        try:
            text = script.read_bytes().decode("utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        changed = _OLD_ATTRIBUTE.sub(r"evolve.\1", _OLD_IMPORT.sub(r"\1evolve", text))
        if changed != text:
            script.write_bytes(changed.encode("utf-8"))
            updated.append(str(script))

    return {
        "project": str(root),
        "renamed": [{"from": str(source), "to": str(target)} for source, target in renames],
        "updated_scripts": updated,
        "updated_guidance": _replace_guidance(root),
        "change_by_hand": _old_server_settings(root),
    }


def _old_server_settings(root: Path) -> list[str]:
    """Settings that start the old server. They belong to Claude Code, so only say so."""
    path = root / ".mcp.json"
    try:
        if "agentcad" not in path.read_text(encoding="utf-8").lower():
            return []
    except (OSError, UnicodeDecodeError):
        return []
    return [f"{path} still starts the old agentcad server, which no longer exists. "
            "Change it to run `evolve mcp`, or delete the entry and run `evolve setup`."]


def _replace_guidance(root: Path) -> list[str]:
    """Swap the old agent guide for the current one, keeping the user's own text."""
    from evolve.commands.instructions import install_instructions
    from evolve.commands.skill import install_skill

    updated = []
    for name, target in (("AGENTS.md", "agents"), ("CLAUDE.md", "claude")):
        path = root / name
        if not path.is_file():
            continue
        try:
            content = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        if not _OLD_BLOCK.search(content):
            continue
        remaining = _OLD_BLOCK.sub("\n\n", content).strip()
        path.write_text(remaining + "\n" if remaining else "", encoding="utf-8")
        updated.extend(install_instructions(root, target)["paths"])
    skill = root / _OLD_SKILL
    if (skill / "SKILL.md").is_file():
        (skill / "SKILL.md").unlink()
        if not any(skill.iterdir()):
            skill.rmdir()
        updated.append(install_skill(root)["path"])
    return updated
