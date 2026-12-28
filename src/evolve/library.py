"""The engineer's parts: one plain folder each, under one parts folder.

Listing and creating only. Nothing here runs model code or imports CAD.
"""
from __future__ import annotations

import os
import re
import tomllib
from pathlib import Path

from evolve import reviews
from evolve.migrate import old_marker
from evolve.project import ProjectError
from evolve.versioning import atomic_write_json

_NAME = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9 _-]{0,62}[A-Za-z0-9_-])?")


def settings_dir() -> Path:
    return Path(os.environ.get("EVOLVE_HOME") or Path.home() / ".evolve")


def parts_dir() -> Path:
    """``EVOLVE_PARTS_DIR``, else ``parts_dir`` in ~/.evolve/config.toml, else ~/EvolveParts."""
    chosen = os.environ.get("EVOLVE_PARTS_DIR")
    config = settings_dir() / "config.toml"
    if not chosen and config.is_file():
        try:
            chosen = tomllib.loads(config.read_text(encoding="utf-8")).get("parts_dir")
        except (OSError, ValueError) as exc:
            raise ProjectError("invalid_settings", f"Cannot read {config}: {exc}",
                               f"Fix or delete {config}.") from exc
    return Path(chosen or Path.home() / "EvolveParts").expanduser().resolve()


def _check_name(name: str) -> str:
    if not isinstance(name, str) or not _NAME.fullmatch(name):
        raise ProjectError(
            "invalid_part_name",
            f"{name!r} is not a part name. Use up to 64 letters, digits, spaces, - or _, "
            "starting with a letter or digit.",
            "evolve new shelf-bracket",
        )
    return name


def part_path(name: str) -> Path:
    root = parts_dir() / _check_name(name)
    if not (root / "evolve.json").is_file():
        raise ProjectError("unknown_part", f"There is no part called {name!r} in {parts_dir()}.",
                           f"Create it with: evolve new {name!r}")
    return root


def create_part(name: str) -> dict:
    """Make a new part folder with its agent guide. Never touches an existing one."""
    from evolve.commands.init import _build_manifest, install_agent_setup

    _check_name(name)
    folder = parts_dir()
    folder.mkdir(parents=True, exist_ok=True)
    # Two names differing only in case are one folder on a Mac.
    if any(existing.name.casefold() == name.casefold() for existing in folder.iterdir()):
        raise ProjectError("part_exists", f"{folder / name} already exists.",
                           "Choose another name, or open the existing part.")
    root = folder / name
    root.mkdir()
    atomic_write_json(root / "evolve.json", _build_manifest(name))
    install_agent_setup(root)
    return {"name": name, "path": str(root), "prompt": prompt_for(name, root)}


def prompt_for(name: str, root: Path) -> str:
    """The line the engineer pastes into Claude Code to start work on a part."""
    return f'Design the Evolve part "{name}" in {root}. It should '


def _latest(manifest: dict) -> dict | None:
    built = [v for v in manifest.get("versions", []) if v.get("status") == "success"]
    return max(built, key=lambda v: v["version"], default=None)


def preview_path(root: Path) -> Path | None:
    """The newest build's picture, only if it really is inside the part."""
    try:
        latest = _latest(_manifest(root))
    except (OSError, ValueError, KeyError, TypeError):
        return None
    if latest is None:
        return None
    picture = root / str(latest["path"]) / "preview.png"
    inside = picture.resolve() == picture and picture.is_relative_to(root)
    return picture if inside and picture.is_file() else None


def _manifest(root: Path) -> dict:
    import json

    return json.loads((root / "evolve.json").read_text(encoding="utf-8"))


def summarise(root: Path) -> dict:
    item = {"name": root.name, "path": str(root), "prompt": prompt_for(root.name, root),
            "version": None, "comments": 0, "approved": False, "preview": False,
            "updated": None, "problem": None}
    if old_marker(root):
        item["problem"] = f"Made with an earlier version. Run: evolve migrate \"{root}\""
        return item
    try:
        latest = _latest(_manifest(root))
        comments = reviews.list_comments(root, status="open")
        approved = {entry["version"] for entry in reviews.approvals(root)}
        item["updated"] = (root / "evolve.json").stat().st_mtime
    except (OSError, ValueError, KeyError, TypeError):
        item["problem"] = "This part's records cannot be read."
        return item
    item["comments"] = len(comments)
    if latest:
        item["version"] = latest["version"]
        item["approved"] = latest["version"] in approved
        item["preview"] = preview_path(root) is not None
    return item


def list_parts() -> list[dict]:
    folder = parts_dir()
    if not folder.is_dir():
        return []
    roots = [root for root in folder.iterdir()
             if root.is_dir() and not root.is_symlink() and _NAME.fullmatch(root.name)
             and ((root / "evolve.json").is_file() or old_marker(root))]
    return sorted((summarise(root) for root in roots),
                  key=lambda item: (-(item["updated"] or 0), item["name"].casefold()))


def versions_built(root: Path) -> list[Path]:
    """Saved version folders, oldest first."""
    try:
        versions = _manifest(root).get("versions", [])
        built = sorted((v for v in versions if v.get("status") == "success"), key=lambda v: v["version"])
        return [root / str(v["path"]).rstrip("/") for v in built]
    except (OSError, ValueError, KeyError, TypeError):
        return []
