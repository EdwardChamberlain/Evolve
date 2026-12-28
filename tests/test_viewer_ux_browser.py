"""Browser verification for PR 3 viewer UX fixes (#331, #330, #329)."""
from __future__ import annotations

import itertools
import json
import math
import os
from pathlib import Path

import pytest
from build123d import Box, export_step

from agentcad.viewer import state as live
from agentcad.cli import cli

from .workbench import boxes_overlap, choose_view


def _invoke(runner, *args, code=0):
    result = runner.invoke(cli, list(args))
    assert result.exit_code == code, (result.stdout, result.exception)
    return json.loads(result.stdout)


def _wait_for_active_frame(page, timeout=60_000):
    page.wait_for_function(
        "() => { const f = document.querySelector('#frames iframe:not(.pending)'); "
        "return Boolean(f && f.contentWindow && f.contentWindow.agentcadViewer?.debugState()?.ready === true); }",
        timeout=timeout,
    )
    handle = page.locator("#frames iframe:not(.pending)").element_handle()
    assert handle is not None
    frame = handle.content_frame()
    assert frame is not None
    return frame


@pytest.mark.browser
@pytest.mark.timeout(240)
@pytest.mark.parametrize("engine", ["chromium", "webkit"])
def test_overlay_surface_pinning_matrix(engine, runner, isolated_dir, monkeypatch):
    """#331: Overlay mode supports surface pinning with Previous/Current target selection,
    visibility rules, exact CAD coordinate binding, preserved comparison state, and Both scope."""
    if os.environ.get("AGENTCAD_BROWSER_SMOKE") != "1":
        pytest.skip("set AGENTCAD_BROWSER_SMOKE=1")
    from playwright.sync_api import sync_playwright

    monkeypatch.setenv("AGENTCAD_VIEWER_HOME", str(isolated_dir / "runtime"))
    _invoke(runner, "init", "--name", "overlay-pin-smoke", "--no-agent-setup")
    (isolated_dir / "assembly.py").write_text(
        'show_object(Box(40, 30, 8), id="base", name="Base")\n'
        'show_object(Pos(0, 0, 8) * Box(14, 14, 8), id="lid", name="Lid")\n'
    )
    _invoke(runner, "run", "assembly.py", "--label", "v1-base", "--no-preview", "--no-diff", "--no-daemon")
    (isolated_dir / "assembly.py").write_text(
        'show_object(Box(40, 30, 8), id="base", name="Base")\n'
        'show_object(Pos(0, 0, 8) * Box(18, 18, 12), id="lid", name="Lid")\n'
    )
    v2 = _invoke(runner, "run", "assembly.py", "--label", "v2-tall-lid", "--no-preview", "--no-daemon")

    with sync_playwright() as playwright:
        browser = getattr(playwright, engine).launch(headless=True)
        page = browser.new_page(viewport={"width": 1400, "height": 900})
        errors = []
        page.on("pageerror", lambda err: errors.append(str(err)))
        try:
            page.goto(v2["project_viewer"]["url"])
            frame = _wait_for_active_frame(page)

            # Verify exact CAD coordinate match between single-b and overlay Current clicks.
            choose_view(frame, "#btn-single-b")
            frame.click("#tab-comments")
            frame.click("#new-comment-btn")
            box = frame.locator("#canvas").bounding_box()
            cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
            page.mouse.click(cx, cy)
            frame.locator("#comment-composer.open").wait_for(timeout=10_000)
            single_b_point = frame.evaluate("window.agentcadViewer.reviewDebugState().pending_anchor.point_mm")
            frame.click("#cancel-comment-btn")

            # Enter Overlay mode and customize opacity sliders.
            choose_view(frame, "#btn-overlay")
            assert frame.evaluate("window.agentcadViewer.debugState().mode") == "overlay"
            frame.locator("#opacity-a").fill("45")
            frame.locator("#opacity-a").dispatch_event("input")
            frame.locator("#opacity-b").fill("85")
            frame.locator("#opacity-b").dispatch_event("input")
            cam_before = frame.evaluate("window.agentcadViewer.debugState().camera")

            # 1. Both visible: default pin target is Current (b); exact point_mm matches single-b.
            frame.click("#new-comment-btn")
            frame.locator("#overlay-pin-target").wait_for(state="visible", timeout=5_000)
            assert frame.evaluate("window.agentcadViewer.reviewDebugState().overlay_pin_target") == "b"
            assert frame.locator("#overlay-target-a").text_content() == "Previous"
            assert frame.locator("#overlay-target-b").text_content() == "Current"
            page.mouse.click(cx, cy)
            frame.locator("#comment-composer.open").wait_for(timeout=10_000)
            overlay_b_point = frame.evaluate("window.agentcadViewer.reviewDebugState().pending_anchor.point_mm")
            assert math.dist(single_b_point, overlay_b_point) < 0.05

            frame.fill("#comment-text", "Overlay current pin")
            frame.click("#send-comment-btn")
            frame.wait_for_function("() => window.agentcadViewer?.reviewDebugState().comments.length === 1", timeout=10_000)
            # Comparison context preserved after save.
            assert frame.evaluate("window.agentcadViewer?.debugState().mode") == "overlay"
            assert frame.locator("#opacity-a").input_value() == "45"
            assert frame.locator("#opacity-b").input_value() == "85"
            assert math.dist(frame.evaluate("window.agentcadViewer.debugState().camera").get("position"), cam_before["position"]) < 1e-2
            c1 = frame.evaluate("window.agentcadViewer.reviewDebugState().comments[0]")
            assert c1["source_version"] == 2
            assert c1["target"]["source_model"] == "b"
            assert c1["view"]["mode"] == "overlay"

            # 2. Switch target to Previous (a) before placing.
            frame.click("#new-comment-btn")
            frame.click("#overlay-target-a")
            assert frame.evaluate("window.agentcadViewer.reviewDebugState().overlay_pin_target") == "a"
            page.mouse.click(cx, cy)
            frame.locator("#comment-composer.open").wait_for(timeout=10_000)
            frame.fill("#comment-text", "Overlay previous pin")
            frame.click("#send-comment-btn")
            frame.wait_for_function("() => window.agentcadViewer?.reviewDebugState().comments.length === 2", timeout=10_000)
            c2 = frame.evaluate("window.agentcadViewer?.reviewDebugState().comments[1]")
            assert c2["source_version"] == 1
            assert c2["target"]["source_model"] == "a"

            # 3. Only Previous visible: auto-targets Previous and disables Current target button.
            frame.uncheck("#visible-b")
            frame.click("#new-comment-btn")
            assert frame.evaluate("window.agentcadViewer.reviewDebugState().overlay_pin_target") == "a"
            assert frame.locator("#overlay-target-b").is_disabled()
            page.keyboard.press("Escape")
            assert frame.evaluate("window.agentcadViewer.debugState().mode") == "overlay"
            assert not frame.locator("#visible-b").is_checked()

            # 4. Both hidden: actionable status, does not open composer or mention A/B jargon.
            frame.uncheck("#visible-a")
            frame.click("#new-comment-btn")
            assert frame.evaluate("window.agentcadViewer.reviewDebugState().overlay_pin_target") is None
            page.mouse.click(cx, cy)
            assert frame.locator("#comment-composer.open").count() == 0
            status_text = frame.locator("#comment-placement-hint").text_content() or ""
            assert "Show Previous or Current" in status_text
            assert "A or B" not in status_text
            page.keyboard.press("Escape")

            # 5. Re-enable both, place a pin with Both scope, then verify 0% opacity hiding
            # and clicking saved Overlay comments restores hidden / 0%-opacity targets.
            frame.check("#visible-a")
            frame.check("#visible-b")
            frame.click("#new-comment-btn")
            page.mouse.click(cx, cy)
            frame.locator("#comment-composer.open").wait_for(timeout=10_000)
            frame.click('[data-comment-scope="both"]')
            frame.fill("#comment-text", "Compare lid height increase")
            frame.click("#send-comment-btn")
            frame.wait_for_function("() => window.agentcadViewer?.reviewDebugState().comments.length === 3", timeout=10_000)
            c3 = frame.evaluate("window.agentcadViewer?.reviewDebugState().comments[2]")
            assert c3["target"]["scope"] == "both"
            assert c3["target"]["model"] == "both"
            assert c3["target"]["source_model"] in {"a", "b"}
            assert c3["source_version"] in {1, 2}

            # Setting Current opacity to 0% must hide C1's pin in Overlay mode.
            pin_c1 = frame.locator('.comment-pin[data-comment-id="C1"]')
            pin_c2 = frame.locator('.comment-pin[data-comment-id="C2"]')
            assert pin_c1.is_visible()
            assert pin_c2.is_visible()
            frame.locator("#opacity-b").fill("0")
            frame.locator("#opacity-b").dispatch_event("input")
            assert pin_c1.is_hidden()
            assert pin_c2.is_visible()

            # Clicking C1 while Current is unchecked and at 0% opacity must restore Current & show pin.
            frame.uncheck("#visible-b")
            frame.locator('.comment-row[data-comment-id="C1"]').click()
            assert frame.evaluate("window.agentcadViewer.debugState().mode") == "overlay"
            assert frame.locator("#visible-b").is_checked()
            assert int(frame.locator("#opacity-b").input_value()) > 0
            assert pin_c1.is_visible()

            # Clicking Both-scoped C3 while Previous is at 0% opacity restores Previous too.
            frame.locator("#opacity-a").fill("0")
            frame.locator("#opacity-a").dispatch_event("input")
            assert pin_c2.is_hidden()
            frame.locator('.comment-row[data-comment-id="C3"]').click()
            assert frame.locator("#visible-a").is_checked()
            assert int(frame.locator("#opacity-a").input_value()) > 0
            assert frame.locator("#visible-b").is_checked()
            assert int(frame.locator("#opacity-b").input_value()) > 0
            assert pin_c2.is_visible()

            # Switching away and clicking saved Overlay comment C1 restores Overlay mode.
            choose_view(frame, "#btn-single-a")
            assert frame.evaluate("window.agentcadViewer.debugState().mode") == "single-a"
            frame.locator('.comment-row[data-comment-id="C1"]').click()
            assert frame.evaluate("window.agentcadViewer.debugState().mode") == "overlay"
            assert not errors
        finally:
            browser.close()
            live.stop_service()


@pytest.mark.browser
@pytest.mark.timeout(240)
@pytest.mark.parametrize("engine", ["chromium", "webkit"])
def test_panels_never_overlap_and_inspector_closes(engine, runner, isolated_dir, monkeypatch):
    """#330 + #329: tools, options, labels and the inspector never cover each other from desktop
    to half-screen widths, and the inspector closes and returns with its receipt and camera intact."""
    if os.environ.get("AGENTCAD_BROWSER_SMOKE") != "1":
        pytest.skip("set AGENTCAD_BROWSER_SMOKE=1")
    from playwright.sync_api import sync_playwright

    monkeypatch.setenv("AGENTCAD_VIEWER_HOME", str(isolated_dir / "runtime"))
    _invoke(runner, "init", "--name", "ux-layout-smoke", "--no-agent-setup")
    (isolated_dir / "part.py").write_text(
        'show_object(Box(30, 20, 8), id="base", name="Base")\n'
        'show_object(Pos(0, 0, 8) * Box(12, 12, 8), id="lid", name="Lid")\n'
    )
    acc = _invoke(
        runner, "run", "part.py", "--label", "accepted-base",
        "--no-preview", "--no-diff", "--no-daemon", "--experimental-changes",
    )
    accepted_rev = acc["change"]["revision_id"]
    (isolated_dir / "part.py").write_text(
        'show_object(Box(34, 22, 8), id="base", name="Base")\n'
        'show_object(Pos(0, 0, 8) * Box(14, 14, 10), id="lid", name="Lid")\n'
    )
    staged = _invoke(
        runner, "run", "part.py", "--label", "staged-candidate", "--stage",
        "--no-preview", "--no-diff", "--no-daemon", "--experimental-changes",
    )
    staged_rev = staged["change"]["revision_id"]
    viewed = _invoke(runner, "view", staged_rev, "--experimental-changes", "--no-open")

    with sync_playwright() as playwright:
        browser = getattr(playwright, engine).launch(headless=True)
        page = browser.new_page(viewport={"width": 1400, "height": 900})
        errors = []
        page.on("pageerror", lambda err: errors.append(str(err)))
        try:
            page.goto(viewed["url"])
            frame = _wait_for_active_frame(page)
            frame.locator("#spec-panel").wait_for(state="visible", timeout=15_000)

            assert frame.locator("#tab-checks").get_attribute("aria-selected") == "true"
            cam_open = frame.evaluate("window.agentcadViewer.debugState().camera")
            receipt_text = frame.locator("#spec-panel").inner_text()

            # The full revision stays readable and can be copied.
            assert frame.locator("#label-left").get_attribute("data-full-label") == f"Retained · {staged_rev}"
            assert frame.locator("#label-left").get_attribute("title") == f"Retained · {staged_rev}"
            assert frame.locator("#label-left-copy").is_visible()

            # Hiding the inspector gives the model the room; the camera stays put.
            before = frame.locator("#canvas").bounding_box()["width"]
            frame.get_by_role("button", name="Hide the inspector").click()
            assert frame.locator("#spec-panel").is_hidden()
            frame.wait_for_function("width => document.querySelector('#canvas').clientWidth > width", arg=before)
            assert frame.evaluate("window.agentcadViewer.debugState().tab") is None

            # Bringing it back shows the exact same receipt.
            frame.click("#open-inspector-btn")
            assert frame.locator("#spec-panel").inner_text() == receipt_text
            frame.wait_for_function("width => document.querySelector('#canvas').clientWidth === width", arg=before)
            cam_after = frame.evaluate("window.agentcadViewer.debugState().camera")
            assert math.dist(cam_open["position"], cam_after["position"]) < 1e-3

            # Escape cancels placing a comment and leaves the checks open.
            frame.click("#new-comment-btn")
            assert frame.locator("#comment-placement-hud").is_visible()
            page.keyboard.press("Escape")
            assert frame.locator("#comment-placement-hud").is_hidden()
            assert frame.locator("#inspector").is_visible()

            # Verify acceptance was never mutated by opening/closing checks.
            status = _invoke(runner, "viewer", "status", "--experimental-changes")
            assert status["accepted"]["revision_id"] == accepted_rev

            # Also verify non-overlap in Overlay + Side-by-side + Part-controls on a 2-version viewer.
            std_dir = isolated_dir.parent / f"{isolated_dir.name}_std"
            std_dir.mkdir(exist_ok=True)
            monkeypatch.chdir(std_dir)
            _invoke(runner, "init", "--name", "std-layout-smoke", "--no-agent-setup")
            (std_dir / "two.py").write_text(
                'show_object(Box(30, 20, 6), id="base", name="Base")\n'
                'show_object(Pos(0, 0, 6) * Box(12, 12, 8), id="lid", name="Lid")\n'
            )
            _invoke(runner, "run", "two.py", "--label", "very-long-previous-version-label-001", "--no-preview", "--no-diff", "--no-daemon")
            (std_dir / "two.py").write_text(
                'show_object(Box(34, 22, 6), id="base", name="Base")\n'
                'show_object(Pos(0, 0, 6) * Box(15, 15, 10), id="lid", name="Lid")\n'
            )
            v2 = _invoke(runner, "run", "two.py", "--label", "very-long-current-version-label-002", "--no-preview", "--no-daemon")
            page.goto(v2["project_viewer"]["url"])
            frame = _wait_for_active_frame(page)

            # Nothing covers anything else, whatever is open and however wide the page.
            def check(width, height, *shown):
                frame.wait_for_timeout(120)
                boxes = {name: frame.locator(name).bounding_box() for name in shown}
                for first, second in itertools.combinations(shown, 2):
                    assert not boxes_overlap(boxes[first], boxes[second]), (
                        f"{first} and {second} overlap at {width}x{height}: {boxes}")
                for name, box in boxes.items():
                    assert box["x"] >= -1 and box["x"] + box["width"] <= width + 1, f"{name} leaves the page: {box}"

            always = ("#viewer-tools", "#view-cube", "#inspector")
            for width, height in ((1500, 900), (1400, 900), (1100, 800), (900, 700), (720, 900), (640, 700)):
                page.set_viewport_size({"width": width, "height": height})
                choose_view(frame, "#btn-side")
                check(width, height, *always, "#compare-options", "#label-left", "#label-right")
                choose_view(frame, "#btn-overlay")
                check(width, height, *always, "#compare-options", "#viewport-footer")
                frame.click("#new-comment-btn")
                check(width, height, *always, "#comment-placement-hud", "#viewport-footer")
                page.keyboard.press("Escape")
                choose_view(frame, "#btn-single-b")
                frame.click("#section-btn")
                check(width, height, *always, "#section-controls", "#viewport-footer")
                frame.click("#section-btn")

            assert not errors
        finally:
            browser.close()
            live.stop_service()


@pytest.mark.browser
@pytest.mark.timeout(240)
@pytest.mark.parametrize("engine", ["chromium", "webkit"])
def test_overlay_unnamed_previous_and_two_file_spec_close(engine, runner, isolated_dir, monkeypatch):
    """Regressions for PR #337 review:
    - Pinning Previous in Overlay when Previous is an unnamed STEP (and Current has named parts)
      leaves part_id=None instead of assigning a Current-only part_id that turns the pin Unplaced.
    - Closing #spec-panel on a 2-file --measure view stays on Model A (single-a) instead of
      swapping to Model B (single-b), and reopening preserves the selected review row."""
    if os.environ.get("AGENTCAD_BROWSER_SMOKE") != "1":
        pytest.skip("set AGENTCAD_BROWSER_SMOKE=1")
    from build123d import Cylinder, Pos
    from playwright.sync_api import sync_playwright

    monkeypatch.setenv("AGENTCAD_VIEWER_HOME", str(isolated_dir / "runtime"))
    _invoke(runner, "init", "--name", "mismatched-parts-smoke", "--no-agent-setup")
    (isolated_dir / "named.py").write_text(
        'show_object(Box(36, 26, 8), id="base", name="Base")\n'
        'show_object(Pos(0, 0, 8) * Box(16, 16, 10), id="lid", name="Lid")\n'
    )
    v1 = _invoke(runner, "run", "named.py", "--label", "named-v1", "--no-preview", "--no-diff", "--no-daemon")
    named_step = str(isolated_dir / v1["outputs"]["step"])

    raw_a = isolated_dir / "raw_a.step"
    export_step(Box(36, 26, 8), str(raw_a))

    # Build a single-file model with two cylindrical holes so --measure yields multiple check rows.
    holed_step = isolated_dir / "holed.step"
    holed = Box(40, 30, 8) - Pos(-8, 0, 0) * Cylinder(3, 12) - Pos(8, 0, 0) * Cylinder(4, 12)
    export_step(holed, str(holed_step))

    overlay_view = _invoke(runner, "view", str(raw_a), named_step, "--overlay", "--no-open")

    with sync_playwright() as playwright:
        browser = getattr(playwright, engine).launch(headless=True)
        page = browser.new_page(viewport={"width": 1400, "height": 900})
        errors = []
        page.on("pageerror", lambda err: errors.append(str(err)))
        try:
            # 1. Overlay with unnamed raw_a.step (Previous) vs named_v1 (Current).
            page.goto(overlay_view["url"])
            frame = _wait_for_active_frame(page)
            assert frame.evaluate("window.agentcadViewer.debugState().mode") == "overlay"
            frame.click("#tab-comments")
            frame.click("#new-comment-btn")
            frame.click("#overlay-target-a")
            box = frame.locator("#canvas").bounding_box()
            page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
            frame.locator("#comment-composer.open").wait_for(timeout=10_000)
            assert frame.locator("#comment-part-field").count() == 0
            assert frame.evaluate("window.agentcadViewer.reviewDebugState().pending_anchor.part_id") is None
            frame.fill("#comment-text", "Pin on unnamed Previous STEP")
            frame.click("#send-comment-btn")
            frame.wait_for_function("() => window.agentcadViewer?.reviewDebugState().comments.length === 1", timeout=10_000)
            c1 = frame.evaluate("window.agentcadViewer?.reviewDebugState().comments[0]")
            assert c1["target"]["part_id"] is None
            assert c1["target"]["source_model"] == "a"
            assert frame.locator(".comment-unplaced").count() == 0
            assert frame.locator('.comment-pin[data-comment-id="C1"]').is_visible()

            # 2. Two-file --measure view opens in spec mode on Model A.
            measure_view = _invoke(runner, "view", str(holed_step), str(raw_a), "--measure", "--no-open")
            page.goto(measure_view["url"])
            frame = _wait_for_active_frame(page)
            frame.locator("#spec-panel").wait_for(state="visible", timeout=15_000)
            assert frame.evaluate("window.agentcadViewer.debugState().tab") == "checks"
            rows = frame.locator("#spec-panel .review-row")
            assert rows.count() >= 2, f"Expected >= 2 measure rows, got {rows.count()}"
            rows.nth(1).click()
            assert "active" in (rows.nth(1).get_attribute("class") or "")

            # Closing #spec-panel must keep Model A (single-a), not swap to Model B (single-b).
            frame.click("#close-inspector-btn")
            assert frame.locator("#spec-panel").is_hidden()
            assert frame.evaluate("window.agentcadViewer.debugState().mode") == "single-a"

            # Reopening #spec-panel must preserve row 1's active selection.
            frame.click("#open-inspector-btn")
            assert frame.locator("#spec-panel").is_visible()
            assert "active" in (rows.nth(1).get_attribute("class") or "")

            assert not errors
        finally:
            browser.close()
            live.stop_service()
