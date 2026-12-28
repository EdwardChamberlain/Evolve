"""The data a viewer page shows (contract: ``payload.schema.json``)."""
from __future__ import annotations

import base64
from pathlib import Path

SCHEMA_VERSION = 1
_PART_FIELDS = ("id", "id_source", "name", "color", "part_of", "connection")
_GROUP_FIELDS = ("id", "name", "color", "part_ids")


def _data_uri(path) -> str | None:
    if path is None:
        return None
    mime = "image/png" if str(path).endswith(".png") else "application/octet-stream"
    encoded = base64.b64encode(Path(path).read_bytes()).decode("ascii")
    return f"data:{mime};base64,{encoded}"


def _pick(rows, fields) -> list[dict]:
    return [{key: row[key] for key in fields if key in row} for row in rows or []]


def _model(glb, label) -> dict:
    return {"url": _data_uri(glb) or "", "label": label or (glb.name if glb else "")}


def build_payload(
    glb_a,
    glb_b=None,
    *,
    label_a=None,
    label_b=None,
    default_mode="single-a",
    preview_png=None,
    diff_side_png=None,
    diff_overlay_png=None,
    diff_volume_png=None,
    parts=None,
    parts_model="a",
    part_changes=None,
    groups=None,
    review=None,
    part_review=None,
    viewer_context=None,
    viewer_config=None,
    previous_parts=None,
) -> dict:
    """Describe one view. Anything left out is absent, and its mode is greyed out."""
    return {
        "schema_version": SCHEMA_VERSION,
        "default_mode": default_mode,
        "models": {
            "a": _model(glb_a, label_a),
            "b": _model(glb_b, label_b) if glb_b else None,
        },
        "images": {
            "preview": _data_uri(preview_png),
            "diff_side": _data_uri(diff_side_png),
            "diff_overlay": _data_uri(diff_overlay_png),
            "diff_volume": _data_uri(diff_volume_png),
        },
        "parts_model": parts_model,
        "parts": _pick(parts, _PART_FIELDS),
        "previous_parts": _pick(previous_parts, _PART_FIELDS),
        "part_changes": part_changes or None,
        "groups": _pick(groups, _GROUP_FIELDS),
        "review": review or None,
        "part_review": part_review or None,
        "context": viewer_context or {},
        "config": viewer_config or None,
    }


#: Where the live service serves each embedded file, relative to the page.
MEDIA = {
    "model-a.glb": ("models", "a"),
    "model-b.glb": ("models", "b"),
    "preview.png": ("images", "preview"),
    "diff-side.png": ("images", "diff_side"),
    "diff-overlay.png": ("images", "diff_overlay"),
    "diff-volume.png": ("images", "diff_volume"),
}


def _embedded(payload, name) -> str | None:
    group, key = MEDIA[name]
    item = payload[group][key]
    return item["url"] if group == "models" and item else item


def media(payload, name) -> tuple[bytes, str] | None:
    """Return one embedded file and its type, or None if this view has none."""
    header, _, encoded = (_embedded(payload, name) or "").partition(",")
    if not encoded:
        return None
    return base64.b64decode(encoded), header.removeprefix("data:").removesuffix(";base64")


def with_media_links(payload) -> dict:
    """Replace embedded files with links, so a page can load its data first."""
    linked = {**payload, "models": dict(payload["models"]), "images": dict(payload["images"])}
    for name, (group, key) in MEDIA.items():
        if not _embedded(payload, name):
            continue
        linked[group][key] = {**payload[group][key], "url": name} if group == "models" else name
    return linked


def compare(current, previous, current_version, previous_version, metas) -> dict:
    """Describe one build beside any earlier one, from their published views.

    ``metas`` are the two builds' records (current, previous): they hold the part
    measurements that a view leaves out.
    """
    def own(payload, version):
        role = "b" if payload["models"]["b"] else "a"
        name = f"model-{role}.glb"
        return {"label": payload["models"][role]["label"], "url": f"../{version}/{name}"}

    newer, older = own(current, current_version), own(previous, previous_version)
    identity = {
        "a": {"version": previous_version, "label": older["label"]},
        "b": {"version": current_version, "label": newer["label"]},
    }
    now, before = (meta.get("parts") or [] for meta in metas)
    return {
        **current,
        "default_mode": "side-by-side",
        "models": {"a": older, "b": newer},
        # The saved comparison pictures show the version built just before.
        "images": {"preview": current["images"]["preview"] and "preview.png",
                   "diff_side": None, "diff_overlay": None, "diff_volume": None},
        "parts_model": "b",
        "previous_parts": _pick(before, _PART_FIELDS),
        "part_changes": part_change_summary(before, now, older["label"]) if now or before else None,
        "context": {**current["context"], "models": identity},
    }


def _rounded(value):
    """Ignore harmless float noise when comparing measurements."""
    if isinstance(value, float):
        return round(value, 6)
    if isinstance(value, dict):
        return {key: _rounded(value[key]) for key in sorted(value)}
    if isinstance(value, list):
        return [_rounded(item) for item in value]
    return value


def _only_moved(before, after):
    """Whether a part's extent and centre of mass shifted together and nothing else changed."""
    place = ("bounding_box", "center_of_mass")
    try:
        if any(_rounded(before.get(key)) != _rounded(after.get(key)) for key in {*before, *after} - {*place}):
            return False
        for axis in "xyz":
            shift = after["center_of_mass"][axis] - before["center_of_mass"][axis]
            for was, now in zip(before["bounding_box"][axis], after["bounding_box"][axis], strict=True):
                if abs(now - was - shift) > 1e-3:
                    return False
    except (AttributeError, KeyError, TypeError, ValueError):
        return False
    return True


def part_change_summary(previous_parts, current_parts, previous_label):
    """Build the compact stable-ID part delta shown under Changes."""
    previous_by_id = {
        str(part["id"]): part
        for part in (previous_parts or [])
        if part.get("id") is not None
    }
    current_by_id = {
        str(part["id"]): part
        for part in (current_parts or [])
        if part.get("id") is not None
    }

    def snapshot(part):
        return {
            "id": str(part["id"]),
            **({"name": part["name"]} if part.get("name") else {}),
        }

    added = [
        snapshot(current_by_id[part_id])
        for part_id in sorted(current_by_id.keys() - previous_by_id.keys())
    ]
    removed = [
        snapshot(previous_by_id[part_id])
        for part_id in sorted(previous_by_id.keys() - current_by_id.keys())
    ]
    renamed = []
    changed = []
    for part_id in sorted(previous_by_id.keys() & current_by_id.keys()):
        before = previous_by_id[part_id]
        after = current_by_id[part_id]
        if before.get("name") != after.get("name"):
            renamed.append({
                "id": part_id,
                "from": before.get("name") or part_id,
                "to": after.get("name") or part_id,
            })

        fields = []
        if _rounded(before.get("metrics")) != _rounded(
            after.get("metrics")
        ):
            moved = _only_moved(before.get("metrics"), after.get("metrics"))
            fields.append("position" if moved else "geometry")
        if before.get("part_of") != after.get("part_of"):
            fields.append("group")
        if before.get("color") != after.get("color"):
            fields.append("color")
        if fields:
            changed.append({
                "id": part_id,
                "name": after.get("name") or part_id,
                "fields": fields,
            })

    counts = [
        (len(added), "added"),
        (len(removed), "removed"),
        (len(renamed), "renamed"),
        (len(changed), "changed"),
    ]
    changed_count = sum(count for count, _label in counts)
    summary = (
        "No named part changes"
        if changed_count == 0
        else " · ".join(f"{count} {label}" for count, label in counts if count)
    )
    return {
        "against": previous_label,
        "summary": summary,
        "added": added,
        "removed": removed,
        "renamed": renamed,
        "changed": changed,
    }
