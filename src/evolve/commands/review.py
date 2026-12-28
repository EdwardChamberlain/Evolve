"""Agent- and human-facing commands for spatial review comments."""

import json
import math
import re
import sys

import click

from evolve.commands.parts import _load_version_meta, _parts_from_meta, _resolve_version
from evolve.viewer.state import wait_command
from evolve.manifest import load_manifest
from evolve.project import get_project, project_options
from evolve.reviews import (
    approvals,
    create_comment,
    get_comment,
    list_comments,
    reply_to_comment,
    submit_drafts,
    take_feedback,
    transition_comment,
    wait_for_feedback,
)

_REVISION_RE = re.compile(r"r_[a-f0-9]{32}\Z")


def _resolve_version_or_revision(manifest, version_ref):
    version = _resolve_version(manifest, version_ref)
    if version is not None:
        return version.get("version")
    if isinstance(version_ref, str) and _REVISION_RE.fullmatch(version_ref):
        from evolve.change_store import ChangeStore

        try:
            ChangeStore(get_project().build_root).read(version_ref)
        except ValueError:
            pass
        else:
            return version_ref
    return None


def _error(message):
    click.echo(json.dumps({"command": "review", "status": "error", "message": message}))
    sys.exit(1)


class ReviewGroup(click.Group):
    def invoke(self, ctx):
        try:
            return super().invoke(ctx)
        except (OSError, ValueError) as exc:
            _error(str(exc))


@click.group("review", cls=ReviewGroup)
@project_options
def review_cmd():
    """Read and participate in shared spatial comment threads."""


@review_cmd.command("list")
@click.option("--status", type=click.Choice(["draft", "open", "addressed", "resolved"]))
def list_review_comments(status):
    """List sent comments and approved versions; use --status draft for unsent drafts."""
    load_manifest(command="review")
    comments = list_comments(get_project().build_root, status=status)
    if status is None:
        comments = [comment for comment in comments if comment.get("status") != "draft"]
    if status in (None, "open"):
        # Read here, so a later `review wait` need not deliver them again.
        take_feedback(get_project().build_root)
    click.echo(json.dumps({
        "command": "review",
        "action": "list",
        "status": "success",
        "filter": status,
        "count": len(comments),
        "comments": comments,
        "approvals": approvals(get_project().build_root),
    }))


_WAIT_MESSAGES = {
    "feedback": "The engineer sent this from the workbench. Deal with it, reply to each comment, "
                "then start `{wait}` in the background again.",
    "timeout": "Nothing arrived. Start `{wait}` again if the engineer is still reviewing.",
    "already_listening": "A wait is already running for this project. Do nothing; do not start another.",
}


@review_cmd.command("wait")
@click.option("--timeout", "timeout_s", type=click.FloatRange(min=0), default=None,
              help="Give up after this many seconds (default: wait until something arrives).")
@click.option("--part", default=None, metavar="NAME",
              help="Wait on this part in your parts folder, from any directory.")
def wait_for_review(timeout_s, part):
    """Wait until the engineer sends a comment, reply, reopen or approval.

    Run this as a background command after showing a build: it exits when
    there is something to act on, which wakes the agent. Anything sent while
    no wait was running is returned at once.
    """
    if part is not None:
        from evolve.library import part_path
        from evolve.project import ProjectError, resolve_project

        try:
            click.get_current_context().meta["project_layout"] = resolve_project(start=part_path(part))
        except ProjectError as exc:
            _error(str(exc))
    load_manifest(command="review")
    reason, items = wait_for_feedback(get_project().build_root, timeout_s=timeout_s)
    click.echo(json.dumps({
        "command": "review", "action": "wait", "status": "success", "reason": reason,
        "message": _WAIT_MESSAGES[reason].format(wait=wait_command(get_project().project_root)),
        **(items or {}),
    }))


@review_cmd.command("show")
@click.argument("comment_id")
def show_review_comment(comment_id):
    """Show one review comment."""
    load_manifest(command="review")
    comment = get_comment(get_project().build_root, comment_id)
    if comment is None:
        _error(f"Comment '{comment_id}' not found")
    click.echo(json.dumps({"command": "review", "action": "show", "status": "success", "comment": comment}))


@review_cmd.command("submit")
@click.argument("comment_ids", nargs=-1)
def submit_review(comment_ids):
    """Submit draft viewer comments as one review batch."""
    load_manifest(command="review")
    try:
        batch = submit_drafts(get_project().build_root, list(comment_ids) or None)
    except ValueError as exc:
        _error(str(exc))
    click.echo(json.dumps({"command": "review", "action": "submit", "status": "success", **batch}))


@review_cmd.command("mark-addressed")
@click.argument("comment_id")
@click.option("--version", "version_ref", required=True, help="Revision that addresses the comment.")
@click.option("--message", help="Optional explanation for the human reviewer.")
def mark_addressed(comment_id, version_ref, message):
    """Mark an open human comment addressed by a revision."""
    manifest = load_manifest(command="review")
    resolved = _resolve_version_or_revision(manifest, version_ref)
    if resolved is None:
        _error(f"Version '{version_ref}' not found")
    try:
        comment = transition_comment(
            get_project().build_root, comment_id, "address", version=resolved,
            actor="agent", message=message,
        )
    except KeyError:
        _error(f"Comment '{comment_id}' not found")
    except ValueError as exc:
        _error(str(exc))
    click.echo(json.dumps({"command": "review", "action": "mark-addressed", "status": "success", "comment": comment}))


def _optional_version(manifest, version_ref):
    if version_ref is None:
        return None
    resolved = _resolve_version_or_revision(manifest, version_ref)
    if resolved is None:
        _error(f"Version '{version_ref}' not found")
    return resolved


def _previous_successful_version(manifest, version_entry):
    previous = None
    for candidate in manifest.get("versions", []):
        if candidate is version_entry or (
            candidate.get("version") == version_entry.get("version")
            and candidate.get("path") == version_entry.get("path")
        ):
            return previous
        if candidate.get("status") == "success":
            previous = candidate
    return previous


def _part_from_version(version_entry, part_id):
    meta = _load_version_meta(version_entry)
    for part in _parts_from_meta(meta):
        aliases = {str(part.get("id"))}
        if "legacy_id" in part:
            aliases.add(str(part["legacy_id"]))
        if part_id in aliases:
            return part, meta
    available = sorted(str(part.get("id")) for part in _parts_from_meta(meta))
    _error(
        f"Part '{part_id}' not found in revision '{version_entry.get('label')}'. "
        f"Available parts: {', '.join(available) or 'none'}"
    )


def _point_anchor(part, point_value):
    if point_value is None:
        return {"kind": "part"}
    try:
        values = [float(value.strip()) for value in point_value.split(",")]
    except ValueError:
        values = []
    if len(values) != 3 or not all(math.isfinite(value) for value in values):
        _error("--point-mm must be three finite comma-separated values: X,Y,Z")
    bounds = (part.get("metrics") or {}).get("bounding_box") or {}
    axes = [bounds.get(axis) for axis in ("x", "y", "z")]
    if any(not isinstance(axis, list) or len(axis) != 2 for axis in axes):
        _error(f"Part '{part.get('id')}' has no bounding box for --point-mm anchoring")
    relative, extents = [], []
    for value, axis in zip(values, axes):
        extent = float(axis[1]) - float(axis[0])
        extents.append(extent)
        relative.append((value - float(axis[0])) / extent if extent else 0.5)
    return {"kind": "surface", "point_mm": values,
            "part_relative": [relative[0], relative[2], 1 - relative[1]],
            "part_size": [extents[0], extents[2], extents[1]]}


@review_cmd.command("comment")
@click.option("--message", required=True, help="Comment text.")
@click.option("--part", "part_id", required=True, help="Named part id to attach to.")
@click.option(
    "--scope", type=click.Choice(["current", "previous", "both"]),
    default="current", show_default=True, help="Revision side the comment applies to.",
)
@click.option(
    "--version", "version_ref", default="current", show_default=True,
    help="Saved viewer revision whose Current/Previous sides should be used.",
)
@click.option(
    "--point-mm", metavar="X,Y,Z",
    help="Optional exact CAD-space pin location; defaults to the part center.",
)
def create_review_comment(message, part_id, scope, version_ref, point_mm):
    """Start a new spatial review thread as the agent."""
    manifest = load_manifest(command="review")
    current = _resolve_version(manifest, version_ref)
    if current is None:
        _error(f"Version '{version_ref}' not found")
    if current.get("status") != "success":
        _error("Comments require a successful saved revision")
    meta = _load_version_meta(current)
    models = (meta.get("viewer_context") or {}).get("models")
    previous = _previous_successful_version(manifest, current)
    if models is not None:
        previous = (_resolve_version(manifest, str(models["a"]["version"]))
                    if "b" in models else None)
    if scope in {"previous", "both"} and previous is None:
        _error(f"Revision '{version_ref}' has no previous successful revision")

    source = previous if scope == "previous" else current
    part, source_meta = _part_from_version(source, part_id)
    if scope == "both":
        _part_from_version(previous, part_id)

    has_previous = previous is not None
    model = {"current": "b" if has_previous else "a", "previous": "a", "both": "both"}[scope]
    source_model = "a" if scope == "previous" else ("b" if has_previous else "a")
    payload = {
        "text": message,
        "source_version": source_meta.get("version", source.get("version")),
        "source_label": source_meta.get("label", source.get("label")),
        "target": {"model": model, "scope": scope, "source_model": source_model,
                   "part_id": str(part.get("id"))},
        "anchor": _point_anchor(part, point_mm),
        "view": {"mode": "side-by-side" if scope == "both" else f"single-{source_model}"},
    }
    try:
        comment = create_comment(get_project().build_root, payload, actor="agent", status="open")
    except ValueError as exc:
        _error(str(exc))
    click.echo(json.dumps({
        "command": "review", "action": "comment", "status": "success", "comment": comment,
    }))


@review_cmd.command("reply")
@click.argument("comment_id")
@click.option("--message", required=True, help="Reply text.")
@click.option("--version", "version_ref", help="Revision associated with this reply.")
def reply_to_review_comment(comment_id, message, version_ref):
    """Reply to an open review thread as the agent."""
    manifest = load_manifest(command="review")
    version = _optional_version(manifest, version_ref)
    try:
        comment = reply_to_comment(
            get_project().build_root, comment_id, message, actor="agent", version=version
        )
    except KeyError:
        _error(f"Comment '{comment_id}' not found")
    except ValueError as exc:
        _error(str(exc))
    click.echo(json.dumps({
        "command": "review", "action": "reply", "status": "success", "comment": comment,
    }))


@review_cmd.command("resolve")
@click.argument("comment_id")
@click.option("--message", help="Optional closing reply.")
@click.option("--version", "version_ref", help="Revision associated with this resolution.")
def resolve_review_comment(comment_id, message, version_ref):
    """Resolve an open review thread as the agent."""
    manifest = load_manifest(command="review")
    version = _optional_version(manifest, version_ref)
    try:
        comment = transition_comment(
            get_project().build_root, comment_id, "resolve", version=version,
            actor="agent", message=message,
        )
    except KeyError:
        _error(f"Comment '{comment_id}' not found")
    except ValueError as exc:
        _error(str(exc))
    click.echo(json.dumps({
        "command": "review", "action": "resolve", "status": "success", "comment": comment,
    }))


@review_cmd.command("reopen")
@click.argument("comment_id")
@click.option("--message", help="Optional explanation for reopening.")
def reopen_review_comment(comment_id, message):
    """Reopen a resolved review thread as the agent."""
    load_manifest(command="review")
    try:
        comment = transition_comment(
            get_project().build_root, comment_id, "reopen", actor="agent", message=message
        )
    except KeyError:
        _error(f"Comment '{comment_id}' not found")
    except ValueError as exc:
        _error(str(exc))
    click.echo(json.dumps({
        "command": "review", "action": "reopen", "status": "success", "comment": comment,
    }))
