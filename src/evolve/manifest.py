import json
import sys

import click
from evolve.project import ProjectError, get_project

MANIFEST_FILE = "evolve.json"


def _has_parts() -> bool:
    from evolve import library

    try:
        return any(library.parts_dir().glob(f"*/{MANIFEST_FILE}"))
    except (ProjectError, OSError):
        return False


def load_manifest(command=None):
    """Load and return the manifest dict, or exit with error JSON if missing."""
    layout = get_project()
    manifest_path = layout.manifest_path
    if not manifest_path.exists():
        if layout.configured:
            raise layout.missing_manifest()
        error = {}
        if command:
            error["command"] = command
        error["status"] = "error"
        error["message"] = f"{MANIFEST_FILE} not found. Run 'evolve init' first."
        if _has_parts():
            error["message"] += " To work on an existing part, run this from its folder (`evolve open` lists them)."
        error["next_actions"] = ["evolve init"]
        if command == "run":
            from evolve.commands.run import _run_contract_payload
            error = _run_contract_payload(error)
        click.echo(json.dumps(error))
        sys.exit(1)
    return layout.read_manifest(require_context=command == "context")


def save_manifest(manifest):
    """Atomically write the manifest to evolve.json."""
    from evolve.versioning import atomic_write_json

    manifest_path = get_project().manifest_path
    atomic_write_json(manifest_path, manifest)
