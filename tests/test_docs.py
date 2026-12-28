import json
import textwrap

import shlex

from build123d import Compound
from click.testing import CliRunner
from agentcad.cli import cli


# Only the porting guide may show CadQuery code; anywhere else an agent could
# copy an API that no longer runs.
CADQUERY_CODE_TOKENS = [
    "cq.Workplane",
    ".val().wrapped",
    "importers.importStep",
    "from cadquery import",
    "cadquery.exporters",
    "import cadquery",
]


def test_default_docs_sections_contain_no_cadquery_code(runner, isolated_dir):
    """Only `porting` compares the two APIs."""
    sections = json.loads(runner.invoke(cli, ["docs"]).stdout)["sections"]
    for section in sections:
        if section == "porting":
            continue
        data = json.loads(runner.invoke(cli, ["docs", section]).stdout)
        for token in CADQUERY_CODE_TOKENS:
            assert token not in data["content"], f"{section} teaches {token!r}"


def test_default_help_contains_no_cadquery_code(runner, isolated_dir):
    result = runner.invoke(cli, ["--help"])
    assert result.exit_code == 0
    for token in CADQUERY_CODE_TOKENS:
        assert token not in result.output, f"--help teaches {token!r}"


def test_docs_returns_full_documentation(runner):
    result = runner.invoke(cli, ["docs"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    assert data["status"] == "success"
    assert data["command"] == "docs"
    assert len(data["content"]) > 100


def test_docs_lists_sections(runner):
    result = runner.invoke(cli, ["docs"])
    data = json.loads(result.stdout)
    sections = data["sections"]
    assert "quickstart" in sections
    assert "install" in sections
    assert "commands" in sections
    assert "render" in sections
    assert "export" in sections
    assert "schema" in sections
    assert "helpers" in sections
    assert "metrics" in sections
    assert "measure" in sections
    assert "check-spec" in sections
    assert "preamble" in sections
    assert "recipes" in sections
    assert "validation" in sections
    assert "workflow" in sections
    assert "daemon" in sections
    assert "inspect" in sections
    assert "parts" in sections
    assert "review" in sections
    assert not {"account", "cloud", "feedback"} & set(sections)
    assert "recovery" in sections


def test_docs_recipes_section_indexes_the_pcb_enclosure(runner, isolated_dir):
    data = json.loads(runner.invoke(cli, ["docs", "recipes"]).stdout)

    assert data["status"] == "success"
    content = data["content"]
    assert "recipes/pcb_enclosure/" in content
    assert "cp -r recipes/pcb_enclosure" in content
    assert "agentcad init --name pcb-enclosure" in content
    assert "agentcad run example.py --label pcb_v1 --render iso" in content
    assert "agentcad check-spec" in content
    assert "physical board fit" in content
    assert "screw length" in content
    assert "hardware selection" in content
    assert "manufacturing" in content

    rollup = json.loads(runner.invoke(cli, ["docs"]).stdout)
    assert "=== Recipes ===" in rollup["content"]
    assert "recipes/pcb_enclosure/" in rollup["content"]


def test_docs_commands_section(runner):
    result = runner.invoke(cli, ["docs", "commands"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    for cmd in [
        "init", "run", "render", "measure", "check-spec", "parts",
        "context", "recover", "review", "docs", "diff",
    ]:
        assert cmd in content
    assert "part review viewers" in content
    assert "--spec spec.json" in content


def test_docs_render_section(runner):
    result = runner.invoke(cli, ["docs", "render"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    assert "view" in content
    assert "zoom" in content
    assert "focus" in content


def test_docs_recovery_section_is_explicit_and_non_destructive(runner):
    result = runner.invoke(cli, ["docs", "recovery"])
    assert result.exit_code == 0
    content = json.loads(result.stdout)["content"]
    assert "agentcad context" in content
    assert "agentcad recover v3_edit" in content
    assert "--make-current" in content
    assert "never deletes" in content
    assert "source files" in content
    assert "never repairs history by itself" in content
    assert "atomic JSON" in content
    assert "safely retryable" in content
    assert "malformed/invalid STEP" in content
    assert "pending by the interruption become unavailable" in content
    assert "does not rerun" in content


def test_mcp_docs_include_recovery_tool(runner):
    content = json.loads(runner.invoke(cli, ["docs", "mcp"]).stdout)["content"]
    assert "context" in content
    assert "recover" in content
    assert "interrupted version history" in content


def test_docs_schema_section(runner):
    result = runner.invoke(cli, ["docs", "schema"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    normalized = " ".join(content.split())
    assert "success" in content
    assert "failed" in content
    assert "error" in content
    assert "validation_error" in content
    assert "invalid_geometry" in content
    assert "unknown_format" in content
    assert "recognized_deferred" in content
    assert "viewer_glb" in content
    assert "outputs.glb appears only when --export glb" in content
    assert "artifacts" in content
    assert "pending, success, unavailable, timeout, failed, or skipped" in normalized
    assert "Keep and use that STEP" in normalized
    assert "run core, artifacts" in normalized


def test_docs_schema_documents_stdout_vs_stderr(runner):
    """Agents learn the CLI contract from `docs schema`; it must spell out that
    JSON goes to stdout and progress to stderr, and warn against merging the
    streams with 2>&1 before a JSON parser (a real parse-corruption footgun)."""
    result = runner.invoke(cli, ["docs", "schema"])
    assert result.exit_code == 0
    content = json.loads(result.stdout)["content"]
    assert "stdout" in content
    assert "stderr" in content
    assert "2>&1" in content


def test_docs_schema_scopes_next_actions_contract(runner, isolated_dir):
    schema = runner.invoke(cli, ["docs", "schema"])
    assert schema.exit_code == 0, schema.output
    content = " ".join(json.loads(schema.stdout)["content"].split())
    assert (
        "For these CLI input-error recoveries, next_actions contains "
        "commands or SCRIPT/LABEL templates; prose belongs in suggestion."
    ) in content
    assert (
        "Successful init/context guidance may include explanations "
        "after ' — '; execute only the command before that separator."
    ) in content

    initialized = runner.invoke(cli, ["init", "--no-agent-setup"])
    context = runner.invoke(cli, ["context"])
    for result in (initialized, context):
        assert result.exit_code == 0, result.output
        for action in json.loads(result.stdout)["next_actions"]:
            command, separator, explanation = action.partition(" — ")
            assert separator and explanation
            followed = runner.invoke(cli, shlex.split(command)[1:])
            assert followed.exit_code == 0, followed.output

    # With no scripts to recommend, input-error recovery is a literal docs command.
    failed = runner.invoke(cli, ["run", "missing.py", "--label", "first", "--no-daemon"])
    assert failed.exit_code == 1, failed.output
    for action in json.loads(failed.stdout)["next_actions"]:
        assert " — " not in action
        followed = runner.invoke(cli, shlex.split(action)[1:])
        assert followed.exit_code == 0, followed.output


def test_docs_schema_lists_current_inspect_measure_fields(runner):
    result = runner.invoke(cli, ["docs", "schema"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]

    for field in (
        "format_detected", "extension", "size_bytes", "next_actions",
        "more_at", "solids?/faces?/edges?", "summary?", "truncation?",
        "validity", "cylindrical_features", "feature_summary?", "features?",
        "query?", "edit_risk?",
    ):
        assert field in content


def test_docs_workflow_section(runner):
    result = runner.invoke(cli, ["docs", "workflow"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    assert "init" in content
    assert "run" in content
    assert "check-spec" in content
    assert "A=previous and B=current" in content
    assert "opens automatically" in content


def test_default_docs_follow_required_workflow_order(runner):
    result = runner.invoke(cli, ["docs"])
    assert result.exit_code == 0
    content = json.loads(result.stdout)["content"]

    headings = [
        "=== Inspect ===",
        "=== Specify ===",
        "=== Build ===",
        "=== Validate ===",
        "=== Deliver ===",
    ]
    positions = [content.index(heading) for heading in headings]
    assert positions == sorted(positions)

    assert content.index("Inspecting shape topology") < content.index("Measurement workflow")
    assert content.index("Spec checks") < content.index("Quickstart")
    assert content.index("Geometry validation") < content.index("Exporting mesh formats")


def test_docs_and_skill_present_viewer_as_default_review_path(runner):
    commands = json.loads(runner.invoke(cli, ["docs", "commands"]).stdout)["content"]
    parts = json.loads(runner.invoke(cli, ["docs", "parts"]).stdout)["content"]
    skill_result = runner.invoke(cli, ["skill", "show"])
    skill_content = json.loads(skill_result.stdout)["content"]

    assert "--no-view" in commands
    assert "A=previous and B=current" in commands
    assert "What changed" in parts
    assert "added, removed, renamed" in parts
    assert "opens automatically" in skill_content
    assert "A=previous and B=current" in skill_content


def test_docs_check_spec_section(runner):
    result = runner.invoke(cli, ["docs", "check-spec"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    assert "spec.json" in content
    assert "diameter_tolerance_mm" in content
    assert "missing_features" in content
    assert "Read passed" in content
    assert "cylindrical_features[].axis" in content
    assert "validity" in content
    assert "metrics" in content


def test_docs_export_section(runner):
    result = runner.invoke(cli, ["docs", "export"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    assert "stl" in content
    assert "glb" in content
    assert "export_glb" in content


def test_docs_helpers_section(runner):
    result = runner.invoke(cli, ["docs", "helpers"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    assert "loft_sections" in content
    assert "tapered_sweep" in content
    assert "naca_wire" in content
    assert "mirror_fuse" in content
    assert "copy_shape" in content
    assert "independent" in content
    assert "safe_cut" in content
    assert "safe_intersection" in content
    assert "safe_fuse" in content


def test_docs_install_section(runner):
    result = runner.invoke(cli, ["docs", "install"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    assert "Python 3.12 or newer" in content
    assert "pip install" in content


def test_docs_metrics_section(runner):
    result = runner.invoke(cli, ["docs", "metrics"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    assert "bounding_box" in content
    assert "volume" in content
    assert "surface_area" in content
    assert "face_count" in content


def test_docs_unknown_section_error(runner):
    result = runner.invoke(cli, ["docs", "nonexistent"])
    assert result.exit_code == 1
    data = json.loads(result.stdout)
    assert data["status"] == "error"
    assert "nonexistent" in data["message"]


def test_docs_parts_mentions_review_viewers(runner):
    result = runner.invoke(cli, ["docs", "parts"])
    assert result.exit_code == 0
    content = json.loads(result.stdout)["content"]

    assert "agentcad parts view" in content
    assert "--isolate front_leg" in content
    assert "--isolate-group frame" in content
    assert "--ghost-rest" in content
    assert "viewer_glb" in content
    assert "group_color" in content
    assert "--label \"Frame check\"" in content
    assert "--note \"Inspect the gussets\"" in content
    assert "temporary=true" in content
    assert "persisted=false" in content
    assert "saved-views catalog" in content
    assert "canonical live viewer" in content.lower()
    assert "persistent comments" in content.lower()


def test_docs_works_without_project(runner, isolated_dir):
    # No agentcad.json in isolated_dir
    result = runner.invoke(cli, ["docs"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    assert data["status"] == "success"


# --- M17: Quickstart section (Fix 2) ---


def test_docs_quickstart_section(runner):
    result = runner.invoke(cli, ["docs", "quickstart"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    assert "show_object" in content
    assert "Box(10, 20, 5)" in content
    assert "agentcad init --name myproject" in content


def test_docs_default_quickstart_uses_build123d_without_runtime_flag(runner):
    result = runner.invoke(cli, ["docs", "quickstart"])
    assert result.exit_code == 0
    content = json.loads(result.stdout)["content"]
    assert "Quickstart (build123d)" in content
    assert "agentcad init --name myproject" in content
    assert "--runtime build123d" not in content
    assert "Box(10, 20, 5)" in content


def test_docs_default_workflow_does_not_require_build123d_flag(runner):
    result = runner.invoke(cli, ["docs", "workflow"])
    assert result.exit_code == 0
    content = json.loads(result.stdout)["content"]
    assert "agentcad init --name myproject" in content
    assert "--runtime build123d" not in content


def test_docs_quickstart_shows_multi_show_object(runner):
    result = runner.invoke(cli, ["docs", "quickstart"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    assert "compound" in content.lower()


# --- M17: Units note in metrics (Fix 3) ---


def test_docs_metrics_mentions_units(runner):
    result = runner.invoke(cli, ["docs", "metrics"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    assert "unit-agnostic" in content


# --- M17: tapered_sweep limitation (Fix 4) ---


def test_docs_helpers_tapered_sweep_limitation(runner):
    result = runner.invoke(cli, ["docs", "helpers"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    assert "smooth spines" in content


# --- M17: Helper type conversion (Fix 5) ---


def test_docs_helpers_conversion_patterns(runner):
    result = runner.invoke(cli, ["docs", "helpers"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    assert "TopoDS_Shape" in content


# --- M18: Preview in commands docs ---


def test_docs_commands_mentions_preview(runner):
    result = runner.invoke(cli, ["docs", "commands"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    # Preview is on by default; docs should advertise the --no-preview escape hatch
    assert "--no-preview" in content
    assert "preview" in content


def test_docs_commands_mentions_no_diff_fast_path(runner):
    result = runner.invoke(cli, ["docs", "commands"])
    assert result.exit_code == 0
    content = json.loads(result.stdout)["content"]
    assert "--no-diff" in content
    assert "--no-preview --no-diff --no-view" in content
    assert "agentcad diff" in content
    assert "meta.json" in content


def test_docs_schemas_explains_observable_comparison_phases(runner):
    result = runner.invoke(cli, ["docs", "schema"])
    assert result.exit_code == 0
    content = json.loads(result.stdout)["content"]
    assert "comparison_phases" in content
    for name in (
        "source_loading",
        "comparison_rendering",
        "projection_comparison",
        "exact_3d_comparison",
        "approximate_3d_comparison",
        "difference_artifact_export",
        "viewer_generation",
    ):
        assert name in content
    assert "duration_ms" in content
    assert "most expensive" in content
    assert "explanatory\n              message" in content
    assert "omitted when no\n              comparison was attempted" in content
    assert "Source panels are captured once" in content
    assert "reuses those pixels" in content
    assert "independent of display material and lighting" in content
    assert "AGENTCAD_DIFF_TIMEOUT_S" in content
    assert "terminable worker" in content
    assert "method=approximate_voxel_volume" in content
    assert "comparison_3d.exact_attempt" in content
    assert "one non-destructive exact" in content
    assert "comparison_3d.kernel" in content
    assert "comparison_3d.exact_attempt.kernel" in content
    assert "exact_partition_runs" in content
    assert "counts instead of duplicate entries" in content
    assert "Unavailable results include a suggestion" in content
    assert "volume_semantics" in content
    assert "only when an input" in content
    assert "never published" in content
    assert "create a duplicate version" in content


def test_docs_commands_mentions_exact_comparison_budget(runner):
    result = runner.invoke(cli, ["docs", "commands"])
    content = json.loads(result.output)["content"]

    assert "30s default worker budget" in content
    assert "AGENTCAD_DIFF_TIMEOUT_S" in content


# --- M19: Colored GLB in export docs ---


def test_docs_export_mentions_colored_glb(runner):
    result = runner.invoke(cli, ["docs", "export"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"].lower()
    assert "color" in content or "per-solid" in content


# --- M20: Patterns section ---


def test_docs_patterns_section(runner):
    result = runner.invoke(cli, ["docs", "patterns"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    assert "build" in data["content"].lower() and "origin" in data["content"].lower()


def test_docs_patterns_mentions_compound_vs_union(runner):
    result = runner.invoke(cli, ["docs", "patterns"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    assert "Compound" in content
    assert "fuse" in content.lower()


def test_docs_patterns_mentions_revolve(runner):
    result = runner.invoke(cli, ["docs", "patterns"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    assert "revolve" in data["content"].lower()


# --- M21: Parametric docs ---


def test_docs_parametric_section(runner):
    result = runner.invoke(cli, ["docs", "parametric"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    assert "--params" in content
    assert "key=value" in content


# --- M22: Rotate direction convention ---


def test_docs_helpers_rotate_direction_convention(runner):
    result = runner.invoke(cli, ["docs", "helpers"])
    data = json.loads(result.stdout)
    content = data["content"]
    assert "right-hand rule" in content.lower() or "counterclockwise" in content.lower()


# --- M22: Angled positioning example ---


def test_docs_patterns_angled_positioning_example(runner):
    result = runner.invoke(cli, ["docs", "patterns"])
    data = json.loads(result.stdout)
    content = data["content"]
    assert "rotate(" in content and "translate(" in content
    assert "arm" in content.lower() or "angle" in content.lower()


def test_docs_preamble_requires_explicit_math_imports(runner):
    result = runner.invoke(cli, ["docs", "preamble"])
    assert result.exit_code == 0
    content = json.loads(result.stdout)["content"]
    assert "math names are not pre-injected" in content
    assert "from math import cos, sin, sqrt, pi" in content


# --- Daemon docs (auto-managed: minimal surface area) ---


def test_docs_daemon_section(runner):
    """Daemon docs reflect the auto-managed reality: agents don't start the
    daemon, while lifecycle commands remain available for diagnostics and
    explicit recovery after a package upgrade."""
    result = runner.invoke(cli, ["docs", "daemon"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    # The kept diagnostic commands.
    assert "daemon stop" in content
    assert "daemon status" in content
    assert "daemon restart" in content
    # Auto-managed framing: the daemon spawns itself.
    assert "auto" in content.lower() or "automatic" in content.lower()
    # Version drift is reported, not automatically healed. Keep the docs in
    # sync with daemon.py's manual-restart contract.
    lower_content = content.lower()
    assert "self-heal" not in lower_content
    assert "pip" in lower_content and "upgrade" in lower_content
    assert "loaded at" in lower_content and "startup" in lower_content
    assert "progress heartbeat" in lower_content
    assert "30-second response-idle window" in lower_content
    assert "never resubmitted" in lower_content
    assert "stderr" in lower_content
    assert "stdout" in lower_content
    assert "via='daemon'" in lower_content
    assert "exits 124" in lower_content
    assert "daemon_response_timeout" in lower_content
    assert "retry_safe=false" in lower_content
    assert "agentcad context" in lower_content
    assert "before retrying" in lower_content
    assert "any daemon-routed" in lower_content


def test_docs_commands_does_not_list_daemon(runner):
    """`docs commands` is the agent-facing command listing. The daemon is
    auto-managed and shouldn't appear there — agents who don't know about
    the daemon should never need to learn."""
    result = runner.invoke(cli, ["docs", "commands"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    assert "daemon" not in data["content"].lower()


# --- M24: Inspect docs ---


def test_docs_inspect_section(runner):
    result = runner.invoke(cli, ["docs", "inspect"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    assert "solid_count" in content
    assert "shell" in content.lower()
    assert "free_edge" in content
    assert "format_detected" in content
    assert "next_actions" in content
    assert "--summary" in content
    assert "solids / faces / edges" in content
    assert "[--ids] [--summary]" in content
    assert "face_clusters" in content
    assert "ids_total?" in content
    assert "truncation" in content


def test_docs_commands_mentions_inspect(runner):
    result = runner.invoke(cli, ["docs", "commands"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    assert "inspect" in data["content"]


def test_docs_measure_section(runner):
    result = runner.invoke(cli, ["docs", "measure"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    assert "agentcad measure" in content
    assert "diameter" in content
    assert "cylindrical_features" in content
    assert "not a manufacturing tolerance" in content
    assert "--features" in content
    assert "metrics.is_valid" in content
    assert "validity         {is_valid}" not in content
    assert "query" in content
    assert "features" in content
    assert "direction?" in content
    assert "+x/+y/+z/other" in content
    assert "face_clusters" in content
    assert "diameter_tolerance_mm" in content
    assert "Use reported axis labels" in content
    assert "ids_total?" in content
    assert "truncation" in content
    assert "Omitted by --cylinders-only" in content


# --- M33: Parts docs ---


def test_docs_parts_section(runner):
    result = runner.invoke(cli, ["docs", "parts"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    assert "show_object" in content
    assert "name=" in content
    assert "color" in content.lower()
    assert "metrics" in content.lower()
    assert "diff" in content.lower()


# --- M35: Wire helpers + elliptical_sweep docs ---


def test_docs_helpers_mentions_wire_helpers(runner):
    result = runner.invoke(cli, ["docs", "helpers"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    assert "ellipse_wire" in content
    assert "spline_wire" in content
    assert "polygon_wire" in content
    assert "rounded_rect_wire" in content
    assert "elliptical_sweep" in content


def test_docs_preamble_mentions_wire_helpers(runner):
    result = runner.invoke(cli, ["docs", "preamble"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    assert "ellipse_wire" in content
    assert "elliptical_sweep" in content


def test_docs_build123d_mentions_annular_edit_helpers(runner):
    result = runner.invoke(cli, ["docs", "helpers"])
    assert result.exit_code == 0
    content = json.loads(result.stdout)["content"]
    assert "annular_boss" in content
    assert "raise_annulus" in content
    assert "load_step_shape" in content
    # Issue #194: the Compound(raw) idiom is gone; helpers keep the input kind.
    assert "Compound(result)" not in content
    assert "same kind" in content
    assert "fragile boolean" in content
    assert "loft_sections([lower, upper])" in content
    assert "copy_shape" in content
    assert "independent geometry copy" in content
    assert "safe_cut" in content
    assert "subtraction" in content
    assert "safe_intersection" in content
    assert "safe_fuse" in content


def test_docs_preamble_mentions_annular_edit_helpers(runner):
    result = runner.invoke(cli, ["docs", "preamble"])
    assert result.exit_code == 0
    content = json.loads(result.stdout)["content"]
    assert "annular_boss" in content
    assert "raise_annulus" in content


def test_docs_editing_describes_annular_helpers(runner):
    result = runner.invoke(cli, ["docs", "editing"])
    assert result.exit_code == 0
    content = json.loads(result.stdout)["content"]
    assert "annular_boss" in content
    assert "raise_annulus" in content


def test_docs_build123d_editing_starts_with_imported_part_contract(runner):
    result = runner.invoke(cli, ["docs", "editing"])
    assert result.exit_code == 0
    content = json.loads(result.stdout)["content"]

    assert "load_step('input.step')  # build123d Part" in content
    assert "base.solids()" in content
    assert "base.faces()" in content
    assert "base.edges()" in content
    assert "base.bounding_box()" in content
    assert "xmin, ymin, zmin = bbox_point(base, 'min', 'min', 'min')" in content
    assert "xc, yc, zc = bbox_point(base)" in content
    assert "xmax, ymax, zmax = bbox_point(base, 'max', 'max', 'max')" in content
    assert "xlen, ylen, zlen = bbox_size(base)" in content
    assert "from agentcad.api import bbox_point, bbox_size" in content
    assert "bounds.center().X" in content
    assert content.index("Imported-part contract") < content.index("1. Import the file")


# --- M38: Complex profile patterns ---


def test_docs_patterns_subtractive_construction(runner):
    """Patterns should document cut-from-blank strategy."""
    result = runner.invoke(cli, ["docs", "patterns"])
    assert result.exit_code == 0
    content = json.loads(result.stdout)["content"].lower()
    assert "subtractive" in content or "cut from" in content
    assert "boolean" in content or "brepalgoapiapi_cut" in content or "cut" in content


def test_docs_patterns_wire_winding(runner):
    """Patterns should document wire winding direction and normals."""
    result = runner.invoke(cli, ["docs", "patterns"])
    assert result.exit_code == 0
    content = json.loads(result.stdout)["content"].lower()
    assert "winding" in content
    assert "ccw" in content or "counter-clockwise" in content
    assert "normal" in content


def test_docs_patterns_mixed_edge_wire(runner):
    """The hand-built wire in the patterns docs runs as written."""
    from agentcad.runners.build123d import execute

    content = json.loads(runner.invoke(cli, ["docs", "patterns"]).stdout)["content"]
    block = content.split("then make a face:\n", 1)[1].split("    make_face()", 1)[0]
    result = execute(textwrap.dedent(block))
    assert result.success, result.exception


def test_docs_preamble_explains_extrude_direction(runner, isolated_dir):
    """extrude(sketch, amount=N) pushes along the sketch plane's +normal,
    and fresh agents have to guess that without a doc. Issue #168 — UC4
    phone-stand friction trial inferred it from build123d experience but
    flagged the absence."""
    runner.invoke(cli, ["init", "--name", "p"])
    result = runner.invoke(cli, ["docs", "preamble"])
    content = json.loads(result.stdout)["content"]
    # Each plane → axis mapping must be present so the agent doesn't guess.
    assert "Plane.XY" in content and "+Z" in content
    assert "Plane.XZ" in content and "+Y" in content
    assert "Plane.YZ" in content and "+X" in content
    # And the "amount=-N flips" escape hatch.
    assert "amount=-N" in content or "flip" in content.lower()


def test_docs_examples_section_exists(runner, isolated_dir):
    runner.invoke(cli, ["init", "--name", "p"])
    result = runner.invoke(cli, ["docs", "examples"])
    parsed = json.loads(result.stdout)
    assert parsed["status"] == "success"
    # Three examples: plate, bracket, gear
    assert "Example 1" in parsed["content"]
    assert "Example 2" in parsed["content"]
    assert "Example 3" in parsed["content"]


def test_docs_example3_is_buildable(runner, isolated_dir):
    """The headline gear recipe must produce working geometry — it did not
    previously, which is exactly the Phase 2.5 friction-log finding."""
    runner.invoke(cli, ["init", "--name", "p"])
    result = runner.invoke(cli, ["docs", "examples"])
    parsed = json.loads(result.stdout)
    # Subtractive cylinder-blank recipe, not the broken Face(Wire(involute)) path.
    assert "Cylinder(radius=tip_radius" in parsed["content"]
    from agentcad.runners.build123d import execute

    example = parsed["content"].split("Example 3", 1)[1].split("\n", 1)[1]
    result = execute(textwrap.dedent(example.split("  Run:", 1)[0]))
    assert result.success, result.exception
    assert len(Compound(result.topo_shape).faces()) > 60  # 20 teeth, not a disc
    assert "Face(Wire(profile))" not in parsed["content"]
    # And the limitation is documented so future agents know why.
    assert "issue #68" in parsed["content"]


def test_docs_parts_documents_per_part(runner, isolated_dir):
    """After PR #79 closed issue #69, build123d supports per-part output.
    The overlay should now teach the working API, not the old limitation."""
    runner.invoke(cli, ["init", "--name", "p"])
    result = runner.invoke(cli, ["docs", "parts"])
    parsed = json.loads(result.stdout)
    content = parsed["content"]
    # Teaches the per-part API
    assert "parts" in content.lower()
    assert "name=" in content
    assert "color" in content.lower()
    # Stale limitation language should be gone
    assert "CADQUERY-ONLY" not in content
    assert "issues/69" not in content


def test_docs_patterns_includes_edges_by_position(runner, isolated_dir):
    """filter_by(Axis.Z) footgun: docs should teach position-based fallback."""
    runner.invoke(cli, ["init", "--name", "p"])
    result = runner.invoke(cli, ["docs", "patterns"])
    parsed = json.loads(result.stdout)
    assert "parallel to the Z axis" in parsed["content"].lower() or "PARALLEL to the Z axis" in parsed["content"]
    assert "e.center().Z" in parsed["content"]
