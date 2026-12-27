"""Pin the CLI's public surface so it cannot change without someone noticing.

Agents learn agentcad through its command list and `agentcad docs` sections.
This snapshot makes any change to either a visible diff in the pull request.
Regenerate deliberately:

    AGENTCAD_UPDATE_SURFACE=1 pytest tests/test_public_surface.py
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path

from click.testing import CliRunner

from agentcad.cli import cli

SURFACE_PATH = Path(__file__).parent / "fixtures" / "public_surface.json"

SURFACE_REMINDER = (
    "The CLI's public surface changed. If that is intended:\n"
    "  1. AGENTCAD_UPDATE_SURFACE=1 pytest tests/test_public_surface.py\n"
    "  2. Update README.md and the agent guide (src/agentcad/guide.py) to match."
)


def _commands() -> list[str]:
    """Top-level command names, read from the `Commands:` block of --help."""
    output = CliRunner().invoke(cli, ["--help"]).output
    block = re.search(r"Commands:\n(.*?)(?:\n\n|\Z)", output, re.S)
    assert block, "--help no longer has a Commands: block"
    return sorted(re.findall(r"^\s{2}(\S+)", block.group(1), re.M))


def _docs_sections() -> list[str]:
    result = CliRunner().invoke(cli, ["docs"])
    assert result.exit_code == 0
    return sorted(json.loads(result.stdout)["sections"])


def _current() -> dict[str, list[str]]:
    return {"commands": _commands(), "docs_sections": _docs_sections()}


def test_public_surface_matches_snapshot():
    current = _current()

    if os.environ.get("AGENTCAD_UPDATE_SURFACE"):
        SURFACE_PATH.write_text(json.dumps(current, indent=2) + "\n")
        return

    expected = json.loads(SURFACE_PATH.read_text())

    for key in ("commands", "docs_sections"):
        added = sorted(set(current[key]) - set(expected[key]))
        removed = sorted(set(expected[key]) - set(current[key]))
        if added or removed:
            raise AssertionError(
                f"{key}: added={added} removed={removed}\n\n{SURFACE_REMINDER}"
            )
