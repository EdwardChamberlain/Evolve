"""The revisions of a model, in one shape whatever they are stored in.

Today they come from the builds a project has recorded. The page asks only for
this list, so revisions kept in git can be added here without changing it.
"""
from __future__ import annotations


def list_revisions(record: dict) -> list[dict]:
    """Return the published revisions, newest first.

    ``page`` is the address of the revision's viewer, relative to the project.
    """
    labels = record.get("version_labels") or {}
    latest = record.get("latest") or {}
    builds = []
    for number in sorted(map(int, record.get("versions") or {}), reverse=True):
        is_latest = latest.get("version") == number
        label = labels.get(str(number)) or (latest.get("label") if is_latest else None)
        builds.append({
            "id": f"v{number}",
            "kind": "build",
            "label": label or f"v{number}",
            "page": f"artifacts/{number}/viewer.html",
            "latest": is_latest,
        })
    candidates = sorted(
        (record.get("working_snapshots") or {}).values(),
        key=lambda item: item["generation"],
        reverse=True,
    )
    return [
        *({
            "id": item["revision_id"],
            "kind": "candidate",
            "label": item["label"],
            "page": item["artifact"],
            "latest": False,
        } for item in candidates),
        *builds,
    ]
