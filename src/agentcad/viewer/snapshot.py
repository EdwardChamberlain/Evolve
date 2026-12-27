"""Snapshots: a viewer page and its data in one HTML file.

A snapshot opens from disk with no server and no network. It is also the only
stored copy of a view: the live service reads the data back out of it.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

from agentcad.project import derived_dir
from agentcad.viewer import ViewerUnavailable
from agentcad.viewer.payload import build_payload, part_change_summary

DIST = Path(__file__).parent / "dist"
_SLOT = re.compile(
    r'(<script type="application/json" id="viewer-payload">)(.*?)(</script>)', re.DOTALL
)


def built_file(name: str) -> str:
    """Return a built frontend file, or say how to build it."""
    try:
        return (DIST / name).read_text(encoding="utf-8")
    except FileNotFoundError:
        raise ViewerUnavailable(
            "The viewer frontend is not built. In the source checkout run "
            "'npm --prefix frontend ci' and then 'npm --prefix frontend run build'."
        ) from None


def render(payload: dict) -> str:
    """Return the viewer page with this data inside it."""
    # Escaping every "<" stops text in the data from closing the element early.
    data = json.dumps(payload).replace("<", "\\u003c")
    html, count = _SLOT.subn(lambda m: m[1] + data + m[3], built_file("viewer.html"), count=1)
    if not count:
        raise ViewerUnavailable("The built viewer page has no place for its data; rebuild it.")
    return html


def read_payload(html: str) -> dict | None:
    """Return a snapshot's data, or None for one written before data was separate."""
    match = _SLOT.search(html)
    return json.loads(match[2]) if match else None


def write_snapshot(out_html_path, glb_a, glb_b=None, **contents) -> None:
    """Write one view to disk; ``contents`` are the options of ``build_payload``."""
    html = render(build_payload(glb_a, glb_b, **contents))
    Path(out_html_path).write_text(html, encoding="utf-8")


def diff_name_parts(glb_a, glb_b):
    """Pick readable identifiers, disambiguating collisions."""
    if glb_a.stem != glb_b.stem:
        return glb_a.stem, glb_b.stem
    return f"{glb_a.parent.name}_{glb_a.stem}", f"{glb_b.parent.name}_{glb_b.stem}"


def diff_display_labels(path_a, path_b):
    """Keep distinct basenames short and disambiguate repeated output names."""
    path_a = Path(path_a)
    path_b = Path(path_b)
    if path_a.name != path_b.name:
        return path_a.name, path_b.name
    return (
        f"{path_a.parent.name}/{path_a.name}",
        f"{path_b.parent.name}/{path_b.name}",
    )


def write_single(
    glb_path,
    *,
    review=None,
    label=None,
    parts=None,
    groups=None,
    preview_png=None,
    diff_side_png=None,
    diff_overlay_png=None,
    diff_volume_png=None,
    viewer_context=None,
    viewer_config=None,
):
    """Write single-model viewer HTML. Returns (html_path, url)."""
    html_path = derived_dir("view", glb_path) / f"{glb_path.stem}_viewer.html"
    resolved_label = label or (
        review["change_receipt"]["candidate"]["revision_id"]
        if review and review.get("change_receipt") else glb_path.name
    )
    write_snapshot(
        html_path,
        glb_a=glb_path,
        label_a=resolved_label,
        default_mode="spec" if review else "single-a",
        preview_png=preview_png,
        diff_side_png=diff_side_png,
        diff_overlay_png=diff_overlay_png,
        diff_volume_png=diff_volume_png,
        parts=parts,
        groups=groups,
        review=review,
        viewer_context=viewer_context,
        viewer_config=viewer_config,
    )
    return html_path, html_path.as_uri()


def write_comparison(
    glb_a,
    glb_b,
    overlay=False,
    out_dir=None,
    review=None,
    diff_side_png=None,
    diff_overlay_png=None,
    diff_volume_png=None,
    parts=None,
    groups=None,
    previous_parts=None,
    part_changes=None,
    viewer_context=None,
    viewer_config=None,
    label_a=None,
    label_b=None,
):
    """Write diff viewer HTML (with side-by-side or overlay as default).

    Returns (html_path, url, mode).
    """
    mode = "spec" if review else ("overlay" if overlay else "side-by-side")
    name_a, name_b = diff_name_parts(glb_a, glb_b)
    default_a, default_b = diff_display_labels(glb_a, glb_b)
    resolved_label_a = label_a or default_a
    resolved_label_b = label_b or default_b
    if part_changes is None and (previous_parts or parts):
        part_changes = part_change_summary(
            previous_parts or [], parts or [], resolved_label_a
        )
    target_dir = out_dir if out_dir is not None else glb_a.parent
    html_path = target_dir / f"diff_{name_a}_{name_b}.html"
    write_snapshot(
        html_path,
        glb_a=glb_a,
        glb_b=glb_b,
        label_a=resolved_label_a,
        label_b=resolved_label_b,
        default_mode=mode,
        diff_side_png=diff_side_png,
        diff_overlay_png=diff_overlay_png,
        diff_volume_png=diff_volume_png,
        parts=parts,
        parts_model="b",
        part_changes=part_changes,
        groups=groups,
        review=review,
        viewer_context=viewer_context,
        viewer_config=viewer_config,
        previous_parts=previous_parts,
    )
    return html_path, html_path.as_uri(), mode
