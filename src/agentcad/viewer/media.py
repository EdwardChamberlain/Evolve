"""Prepares the models and comparison pictures a view shows. Loads CAD."""
from __future__ import annotations

from pathlib import Path

from agentcad.project import derived_dir, get_project
from agentcad.viewer.snapshot import diff_display_labels, diff_name_parts


def resolve_to_glb_and_shape(file_str, *, need_shape=True):
    """Resolve a file path to (glb_path, topods_shape_or_none, error).

    TopoDS_Shape is returned for STEP/BREP inputs when `need_shape=True` (or when
    exporting a fresh GLB). Recorded project versions with an existing, up-to-date
    named `output.glb` reuse that GLB directly so per-part node names and colors
    for Part controls are never overwritten.
    """
    file_path = Path(file_str).resolve()
    if not file_path.exists():
        return None, None, f"File '{file_str}' not found"

    suffix = file_path.suffix.lower()
    if suffix not in (".glb", ".step", ".stp", ".brep"):
        return None, None, f"Unsupported format '{suffix}'. Use .glb, .step, or .brep"

    if suffix in (".step", ".stp", ".brep"):
        from agentcad.viewer.canonical import resolve_recorded_version_assets
        from agentcad.export import export_glb
        from agentcad.part_rendering import saved_render_parts
        from agentcad.step_io import load_cad_shape

        recorded = None
        try:
            recorded = resolve_recorded_version_assets(get_project(), file_path)
        except Exception:
            recorded = None

        is_recorded_output = bool(
            recorded is not None
            and file_path == (recorded["version_dir"] / "output.step").resolve()
        )
        recorded_glb = recorded.get("glb") if is_recorded_output else None
        if (
            recorded_glb is not None
            and recorded_glb.is_file()
            and recorded_glb.stat().st_size > 0
            and recorded_glb.stat().st_mtime >= file_path.stat().st_mtime - 1e-3
        ):
            shape = None
            if need_shape:
                try:
                    shape = load_cad_shape(file_path)
                except ValueError as exc:
                    return None, None, str(exc)
            return recorded_glb, shape, None

        try:
            shape = load_cad_shape(file_path)
        except ValueError as exc:
            # load_cad_shape raises with an agent-actionable message; surface
            # it as a clean error string so the command's JSON envelope picks
            # it up instead of a Python traceback escaping to stderr.
            return None, None, str(exc)
        glb_path = derived_dir("view", file_path) / (file_path.stem + ".glb")
        if get_project().configured:
            glb_path = get_project().artifact_path(glb_path)
        matched_parts = (
            saved_render_parts(shape, recorded.get("parts"))
            if is_recorded_output and recorded and recorded.get("parts")
            else None
        )
        export_glb(shape, str(glb_path), parts=matched_parts)
        return glb_path, shape, None

    return file_path, None, None


def diff_png_path(glb_a, glb_b, out_dir):
    label_a, label_b = diff_name_parts(glb_a, glb_b)
    return out_dir / f"diff_{label_a}_{label_b}.png"


def render_diff_png(shape_a, shape_b, glb_a, glb_b, out_dir):
    """Render the four-view side-by-side comparison next to the diff HTML."""
    from agentcad.render import render_diff_side_by_side

    png_path = diff_png_path(glb_a, glb_b, out_dir)
    label_a, label_b = diff_display_labels(glb_a, glb_b)
    source_views = render_diff_side_by_side(
        shape_a, shape_b, label_a, label_b, png_path
    )
    return png_path, source_views


def render_diff_overlay_png(
    shape_a,
    shape_b,
    glb_a,
    glb_b,
    out_dir,
    *,
    source_views=None,
):
    """Render the four-view semantic difference map next to the diff HTML."""
    from agentcad.render import render_diff_overlay

    name_a, name_b = diff_name_parts(glb_a, glb_b)
    label_a, label_b = diff_display_labels(glb_a, glb_b)
    png_path = out_dir / f"diff_{name_a}_{name_b}_overlay.png"
    comparison = render_diff_overlay(
        shape_a,
        shape_b,
        label_a,
        label_b,
        png_path,
        source_views=source_views,
    )
    return png_path, comparison


def render_solid_comparison_artifacts(
    solid_comparison,
    glb_a,
    glb_b,
    out_dir,
):
    """Write colored source-frame Boolean comparison artifacts."""
    from agentcad.solid_compare import write_solid_comparison_artifacts

    label_a, label_b = diff_name_parts(glb_a, glb_b)
    base = out_dir / f"diff_{label_a}_{label_b}_volume"
    glb_path = base.with_suffix(".glb")
    png_path = base.with_suffix(".png")
    try:
        written = write_solid_comparison_artifacts(
            solid_comparison,
            glb_path,
            png_path,
        )
    except Exception:
        # Numeric comparison remains authoritative if rendering/export fails.
        return None, None
    if not written:
        return None, None
    return glb_path, png_path
