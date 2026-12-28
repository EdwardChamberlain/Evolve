import math
import os

import pytest

from agentcad.viewer.snapshot import write_snapshot

from .workbench import choose_view, part_action


pytestmark = pytest.mark.browser


def _require_playwright():
    if os.environ.get("AGENTCAD_BROWSER_SMOKE") != "1":
        pytest.skip("set AGENTCAD_BROWSER_SMOKE=1 to run browser smoke tests")
    from playwright.sync_api import sync_playwright

    return sync_playwright


@pytest.mark.parametrize("engine", ["chromium", "webkit"])
@pytest.mark.parametrize("tab", ["parts", "changes"])
def test_camera_fit_while_loading_with_another_tab_open(engine, tab, tmp_path):
    sync_playwright = _require_playwright()
    import trimesh

    glb = tmp_path / "model.glb"
    glb.write_bytes(trimesh.creation.box(extents=[20, 10, 5]).export(file_type="glb"))
    html = tmp_path / "viewer.html"
    write_snapshot(html, glb, parts=[{"id": "box"}], part_review={"ghost_rest": False})
    with sync_playwright() as playwright:
        browser = getattr(playwright, engine).launch(headless=True)
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        # Hold the model's bytes until the user has chosen a tab.
        page.add_init_script("""
            const load = window.fetch;
            const released = new Promise(resolve => { window.finishModelLoad = resolve; });
            window.fetch = async (...request) => { await released; return load(...request); };
        """)
        try:
            page.goto(html.as_uri())
            page.wait_for_function("typeof window.finishModelLoad === 'function'", timeout=45_000)
            page.click(f"#tab-{tab}")
            page.evaluate("window.finishModelLoad()")
            page.wait_for_function("window.agentcadViewer?.debugState().ready")
            state = page.evaluate("window.agentcadViewer.captureState()")
            assert state["tab"] == tab
            assert all(math.isfinite(value) for value in state["position"] + state["target"])
            assert math.dist(state["position"], state["target"]) > 0

            page.click("#fit-view-btn")
            before = page.evaluate("window.agentcadViewer.captureState()")
            page.mouse.move(850, 400)
            page.mouse.down()
            page.mouse.move(1000, 450, steps=5)
            page.mouse.up()
            after = page.evaluate("window.agentcadViewer.captureState()")
            assert all(math.isfinite(value) for value in after["position"] + after["target"])
            assert after["position"] != pytest.approx(before["position"])
            assert not errors, errors
        finally:
            browser.close()


@pytest.mark.parametrize("engine", ["chromium", "webkit"])
def test_comparison_pin_updates_do_not_repeat_part_name_matching(engine, tmp_path):
    sync_playwright = _require_playwright()
    import trimesh

    scene = trimesh.Scene()
    parts = []
    for index in range(300):
        part_id = f"part_{index:04d}"
        mesh = trimesh.creation.box()
        mesh.apply_translation([index % 20 * 2, index // 20 * 2, 0])
        scene.add_geometry(mesh, node_name=part_id, geom_name=part_id)
        parts.append({"id": part_id})
    glb = tmp_path / "assembly.glb"
    glb.write_bytes(scene.export(file_type="glb"))
    html = tmp_path / "viewer.html"
    write_snapshot(html, glb, glb, parts=parts, parts_model="b", default_mode="side-by-side")
    with sync_playwright() as playwright:
        browser = getattr(playwright, engine).launch(headless=True)
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        try:
            page.goto(html.as_uri())
            page.wait_for_function("window.agentcadViewer?.debugState().ready", timeout=45_000)
            page.evaluate("""() => {
                const viewer = window.agentcadViewer;
                viewer.reviewDebugState().comments.push(...Array.from({length: 20}, (_, i) => ({
                    id: `C${i + 1}`, text: 'Assembly review', status: 'open',
                    target: {part_id: `part_${String(i).padStart(4, '0')}`, scope: 'both', source_model: 'b'},
                    anchor: {kind: 'part'},
                })));
                viewer.restoreState(viewer.captureState());
            }""")
            matches = "window.agentcadViewer.reviewDebugState().part_name_matches"
            initial_matches = page.evaluate(matches)
            assert initial_matches > 0

            def check_pins(expected):
                page.wait_for_function(
                    """expected => [...document.querySelectorAll('.comment-pin')]
                      .filter(pin => getComputedStyle(pin).display !== 'none').length === expected""",
                    arg=expected,
                )
                # No time threshold: even a slow CI runner must do no further
                # name matching as pins are updated on animation frames.
                assert page.evaluate(matches) == initial_matches

            check_pins(40)
            choose_view(page, "#btn-overlay")
            check_pins(20)
            page.uncheck("#visible-b")
            check_pins(0)
            page.check("#visible-b")
            check_pins(20)
            choose_view(page, "#btn-single-b")
            check_pins(20)
            part_action(page, '#parts-list [data-part-id="part_0000"]', "hide")
            check_pins(19)
            # The part is hidden on both sides of a comparison, with its pins.
            choose_view(page, "#btn-side")
            check_pins(38)
        finally:
            browser.close()
