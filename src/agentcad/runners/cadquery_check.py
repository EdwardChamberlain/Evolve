"""Recognize CadQuery projects and scripts, which Evolve no longer runs.

CadQuery was an optional second modelling API in earlier agentcad releases.
Its scripts would otherwise fail with a bare ``NameError`` or
``ModuleNotFoundError``, so ``agentcad run`` checks here first and explains
how to move to build123d. Nothing in this module imports a CAD library.
"""

from __future__ import annotations

import ast

PORTING_HINT = (
    "Port the script to build123d: `agentcad docs porting` shows the same "
    "shapes in both APIs. Existing STEP files and versions remain usable."
)


def _uses_cadquery(source: str) -> bool:
    """True for a ``cadquery`` import or the old pre-injected ``cq.`` name."""
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return False  # The script validator reports syntax errors.
    reads_cq = binds_cq = False
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            if any(alias.name.split(".")[0] == "cadquery" for alias in node.names):
                return True
            binds_cq |= any((alias.asname or alias.name) == "cq" for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            if not node.level and (node.module or "").split(".")[0] == "cadquery":
                return True
            binds_cq |= any((alias.asname or alias.name) == "cq" for alias in node.names)
        elif isinstance(node, ast.arg):
            binds_cq |= node.arg == "cq"
        elif isinstance(node, ast.Name) and node.id == "cq":
            if isinstance(node.ctx, ast.Load):
                reads_cq = True
            else:
                binds_cq = True
    return reads_cq and not binds_cq


def cadquery_error(source: str, manifest: dict) -> dict | None:
    """Return error fields when this run needs CadQuery, otherwise ``None``."""
    if _uses_cadquery(source):
        return {
            "error_kind": "cadquery_unsupported",
            "message": "This script uses CadQuery, which is no longer supported. "
                       "Models are written with build123d.",
            "suggestion": PORTING_HINT,
            "more_at": "agentcad docs porting",
        }
    if manifest.get("runtime") == "cadquery":
        return {
            "error_kind": "cadquery_unsupported",
            "message": "This project is set to the CadQuery runtime, which is no longer supported.",
            "suggestion": 'Set "runtime" to "build123d" in agentcad.json, then rerun. ' + PORTING_HINT,
            "more_at": "agentcad docs porting",
        }
    return None
