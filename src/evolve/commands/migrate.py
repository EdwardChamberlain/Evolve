"""evolve migrate — convert a part folder made with agentcad."""
import json
import sys
from pathlib import Path

import click

from evolve.migrate import MigrationError, find_old_project, migrate_project
from evolve.runners import RUNTIME


@click.command()
@click.argument("directory", required=False, type=click.Path(exists=True, file_okay=False, path_type=Path))
@click.option("--build-dir", default=None, metavar="PATH",
              help="Also convert a build directory chosen with --build-dir.")
def migrate(directory, build_dir):
    """Convert a part folder made with agentcad. Versions and comments are kept."""
    start = (directory or Path.cwd()).resolve()
    try:
        result = migrate_project(find_old_project(start) or start, build_dir)
    except (MigrationError, OSError) as exc:
        click.echo(json.dumps({"command": "migrate", "status": "error", "runtime": RUNTIME,
                               "message": str(exc)}))
        sys.exit(1)
    click.echo(json.dumps({"command": "migrate", "status": "success", "runtime": RUNTIME,
                           **result, "next_actions": ["evolve context"]}))
