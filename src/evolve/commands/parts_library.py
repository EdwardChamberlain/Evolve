"""evolve new / evolve open — the engineer's parts."""
import json
import sys

import click

from evolve import library
from evolve.project import ProjectError
from evolve.runners import RUNTIME


def _fail(command: str, exc: Exception) -> None:
    payload = exc.payload(command) if isinstance(exc, ProjectError) else {
        "command": command, "status": "error", "message": str(exc)}
    click.echo(json.dumps({**payload, "runtime": RUNTIME}))
    sys.exit(1)


@click.command("new")
@click.argument("name")
def new_part(name):
    """Create a part folder in your parts folder (~/EvolveParts)."""
    try:
        part = library.create_part(name)
    except (ProjectError, OSError) as exc:
        _fail("new", exc)
    click.echo(json.dumps({
        "command": "new", "status": "success", "runtime": RUNTIME, "part": part["name"],
        "path": part["path"],
        "next_actions": [f"Write the build123d script in {part['path']} and run it there with evolve run"],
    }))


@click.command("open")
@click.option("--no-browser", is_flag=True, help="Only print the address.")
def open_home(no_browser):
    """Show your parts in the browser."""
    from evolve.browser import open_browser
    from evolve.viewer import ViewerUnavailable
    from evolve.viewer.state import home_url

    try:
        url = home_url()
    except (ViewerUnavailable, OSError) as exc:
        _fail("open", exc)
    opened = False if no_browser else open_browser(url) is not False
    click.echo(json.dumps({"command": "open", "status": "success", "runtime": RUNTIME,
                           "url": url, "opened": opened}))
