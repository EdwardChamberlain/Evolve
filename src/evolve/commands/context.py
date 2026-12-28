import json
import shlex
from pathlib import Path

import click
from evolve.project import get_project, project_options

from evolve import __version__
from evolve.commands.instructions import instructions_status
from evolve.commands.skill import skill_status
from evolve.guide import guide_fingerprint
from evolve.manifest import load_manifest
from evolve.recovery import recovery_summary
from evolve.reviews import review_summary


def _agent_setup_report(cwd: Path) -> tuple[dict, list[str]]:
    """Summarize installed agent-guide surfaces and suggest repairs.

    Only advisory: context never mutates instruction files. A stale state is
    normal right after upgrading evolve and is fixed by re-running the
    install commands, which replace only the marked block.
    """
    instructions = instructions_status(cwd)
    skill = skill_status(cwd)
    report = {
        "guide_fingerprint": guide_fingerprint(),
        "instructions": instructions,
        "skill": skill,
    }
    actions = []
    if instructions["state"] != "current":
        detail = (
            "install the agent guide into AGENTS.md/CLAUDE.md"
            if instructions["state"] == "missing"
            else "refresh the outdated agent guide in AGENTS.md/CLAUDE.md"
        )
        actions.append(f"evolve instructions install — {detail}")
    if skill["state"] != "current":
        detail = (
            "install the Claude Code skill"
            if skill["state"] == "missing"
            else "refresh the outdated Claude Code skill"
        )
        actions.append(f"evolve skill install — {detail}")
    return report, actions


@click.command()
@project_options
def context():
    """Show the current project context."""
    manifest = load_manifest(command="context")

    versions = manifest.get("versions", [])
    current = manifest.get("current", None)
    recovery = recovery_summary(get_project().build_root, manifest)
    reviews = review_summary(get_project().build_root)
    agent_setup, setup_actions = _agent_setup_report(get_project().project_root)
    if get_project().configured:
        root_arg = " --build-dir " + shlex.quote(str(get_project().build_root))
        setup_actions = [
            action.replace("evolve instructions install", f"evolve instructions{root_arg} install")
                  .replace("evolve skill install", f"evolve skill{root_arg} install")
            for action in setup_actions
        ]

    versions_summary = [
        {
            "version": v["version"],
            "label": v["label"],
            "status": v["status"],
            "path": v["path"],
            # Pre-1b entries don't have `source` — default to "script" since
            # before `evolve import` shipped, every version was scripted.
            "source": v.get("source", "script"),
        }
        for v in versions
    ]

    response = {
        "command": "context",
        "status": "success",
        "project": manifest["name"],
        "tool_version": __version__,
        "current": current,
        "version_count": len(versions),
        "versions": versions_summary,
        "recovery": recovery,
        "agent_setup": agent_setup,
        **reviews,
    }
    from evolve.intent_validation import _read_checks, project_intent
    from evolve.core_build import file_sha256
    for version in versions:
        step = get_project().version_dir(version) / "output.step"
        if step.is_file() and _read_checks(step):
            meta = json.loads(step.with_name("meta.json").read_text())
            geometry = meta.get("geometry_readiness") or meta.get("delivery_readiness", {})
            geometry = dict(geometry)
            actual = file_sha256(step)
            if actual != geometry.get("artifact_sha256"):
                geometry.update(ready=False,
                                blocking_reasons=["geometry_evidence_stale"])
            row = {"version": version["version"], "label": version["label"], "delivery_readiness": geometry}
            project_intent(row, step)
            response.setdefault("artifact_readiness", []).append(row)
    from evolve.experimental_changes import enabled
    if enabled() and (get_project().build_root / ".evolve/changes/working.json").exists():
        from evolve.change_store import ChangeStore
        try:
            changes = ChangeStore(get_project().build_root)
            saved = changes.read(changes.working_revision_id)
            checked = changes.read_checks(changes.working_revision_id)
            response["working_change"] = {
                "revision_id": saved["request"]["revision_id"],
                "promotion_mode": saved["request"]["promotion_mode"],
                "status": saved["status"],
                "validation_state": checked["receipt"]["validation_state"] if checked["receipt"] else "pending",
            }
        except (OSError, ValueError) as exc:
            response["working_change"] = {"status": "unavailable", "message": str(exc)}
    if setup_actions:
        response["next_actions"] = setup_actions
    if reviews["open_review_comments"]:
        prefix = "evolve review"
        if get_project().configured:
            prefix += " --build-dir " + shlex.quote(str(get_project().build_root))
        response["review_next_action"] = prefix + " list --status open"
    click.echo(json.dumps(response))
