"""The workbench page: its layout in both themes and at two widths, and what only it can do."""
import io
import itertools
import json
import math
import os

import pytest
from PIL import Image

from agentcad import reviews
from agentcad.cli import cli
from agentcad.viewer import state as live

from .workbench import boxes_overlap, choose_view, part_action

pytestmark = [pytest.mark.browser, pytest.mark.timeout(240)]

# The second version grows on one side only, so its centre moves.
VERSIONS = (
    ("plain", 'show_object(Box(40, 30, 10), id="plate", name="Plate")\n'),
    ("with rib", 'show_object(Box(40, 30, 10), id="plate", name="Plate")\n'
                 'show_object(Pos(0, 0, 10) * Box(6, 30, 10), id="rib", name="Rib")\n'),
    ("longer", 'show_object(Pos(20, 0, 0) * Box(80, 30, 10), id="plate", name="Plate")\n'
               'show_object(Pos(0, 0, 10) * Box(6, 30, 10), id="rib", name="Rib")\n'),
)


@pytest.fixture
def project(runner, isolated_dir, monkeypatch):
    if os.environ.get("AGENTCAD_BROWSER_SMOKE") != "1":
        pytest.skip("set AGENTCAD_BROWSER_SMOKE=1 to run browser smoke tests")
    monkeypatch.setenv("AGENTCAD_VIEWER_HOME", str(isolated_dir / "runtime"))
    assert runner.invoke(cli, ["init", "--name", "workbench", "--no-agent-setup"]).exit_code == 0
    for label, source in VERSIONS:
        (isolated_dir / "part.py").write_text(source)
        built = runner.invoke(cli, ["run", "part.py", "--label", label, "--preview", "--no-view", "--no-daemon"])
        assert built.exit_code == 0, built.output
    yield isolated_dir
    live.stop_service()


@pytest.fixture
def open_page(project):
    from playwright.sync_api import sync_playwright

    url = live.open_project(project, lambda _: True)["url"]
    errors = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)

        def go(width=1400, height=900, theme="light"):
            context = browser.new_context(viewport={"width": width, "height": height}, color_scheme=theme)
            page = context.new_page()
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto(url)
            return page, showing(page, 3)

        go.errors = errors
        yield go
        browser.close()
    assert not errors, errors


def showing(page, number):
    page.wait_for_function(
        "n => document.querySelector('#status').textContent.includes('Showing v' + n + ' ·')",
        arg=number, timeout=60_000,
    )
    return page.locator("iframe:not(.pending)").element_handle().content_frame()


def state(frame):
    return frame.evaluate("window.agentcadViewer.debugState()")


@pytest.mark.parametrize("theme", ["light", "dark"])
@pytest.mark.parametrize("width", [1440, 720])
def test_everything_is_in_reach_in_both_themes_and_widths(open_page, theme, width):
    page, frame = open_page(width=width, theme=theme)

    def brightness(target, selector):
        colour = target.locator(selector).evaluate("el => getComputedStyle(el).backgroundColor")
        return sum(int(part) for part in colour[4:-1].split(",")[:3]) / 3

    for target, selector in ((page, "body"), (frame, "#inspector"), (frame, "#viewport")):
        assert (brightness(target, selector) > 128) == (theme == "light"), f"{selector} ignores the theme"

    # Docked, not floating: the parts of the page share it without overlapping.
    boxes = [frame.locator(name).bounding_box() for name in ("#viewport", "#inspector")]
    boxes.append(page.locator("#header").bounding_box())
    if width == 1440:
        boxes.append(page.locator("#revisions").bounding_box())
    else:
        assert not page.locator("#revisions").is_visible()
        assert "v3 against v2" in page.locator("#revisions-toggle").inner_text()
        page.click("#revisions-toggle")
    assert page.locator("#revisions li").count() == 3
    page.keyboard.press("Escape")
    for first, second in itertools.combinations(boxes, 2):
        assert not boxes_overlap(first, second)
    assert page.evaluate("document.documentElement.scrollWidth") <= width
    for control in ("#approve-btn", "#export-btn", "#theme-btn", "#turn"):
        box = page.locator(control).bounding_box()
        assert box["x"] >= 0 and box["x"] + box["width"] <= width, control

    for tab in ("parts", "changes", "checks", "comments"):
        frame.click(f"#tab-{tab}")
        assert frame.locator(f"#panel-{tab}").inner_text().strip()

    # The choice applies to both documents and is remembered.
    page.click("#theme-btn")
    other = "dark" if theme == "light" else "light"
    frame.wait_for_function("theme => document.documentElement.dataset.theme === theme", arg=other)
    page.reload()
    showing(page, 3)
    assert page.evaluate("document.documentElement.dataset.theme") == other


def test_revisions_can_be_opened_compared_and_followed(open_page, runner, project):
    page, frame = open_page()
    rows = page.locator("#revisions li")
    assert [row.get_attribute("data-version") for row in rows.all()] == ["3", "2", "1"]
    assert "Latest" in rows.nth(0).inner_text() and "Compared" in rows.nth(1).inner_text()
    assert rows.nth(0).locator("img").evaluate("img => img.naturalWidth") > 0

    # Compare with a version other than the one before.
    rows.nth(2).hover()
    rows.nth(2).get_by_role("button", name="Compare v3 with v1").click()
    page.wait_for_function("document.querySelector('#revisions li[data-version=\"1\"]').textContent.includes('Compared')")
    frame = showing(page, 3)
    assert state(frame)["mode"] == "side-by-side"
    assert "plain" in frame.locator("#label-left").inner_text()
    assert "longer" in frame.locator("#label-right").inner_text()
    frame.click("#tab-changes")
    assert "Rib" in frame.locator("#parts-changes").inner_text()

    # Look at an old version: it stays put while newer builds arrive.
    rows.nth(2).locator(".revision").click()
    frame = showing(page, 1)
    assert "version=1" in page.url
    (project / "part.py").write_text(VERSIONS[0][1])
    built = runner.invoke(cli, ["run", "part.py", "--label", "back again", "--no-preview", "--no-daemon"])
    assert built.exit_code == 0, built.output
    page.wait_for_function("document.querySelectorAll('#revisions li').length === 4")
    assert "Showing v1" in page.locator("#status").inner_text()
    page.click("#latest-build")
    showing(page, 4)
    assert "version=" not in page.url


def test_links_to_missing_versions_leave_a_way_on(open_page, project):
    page, _ = open_page()
    address = page.url
    page.goto(address + "?version=99")
    page.wait_for_function("document.querySelector('#status').textContent.includes('v99 was not found')")
    page.wait_for_function("document.querySelectorAll('#revisions li').length === 3")
    page.locator("#revisions li .revision").nth(1).click()
    showing(page, 2)
    next(project.glob("v1_*/viewer.html")).unlink()
    page.goto(address + "?against=1")
    showing(page, 3)
    page.wait_for_function("document.querySelector('#status').textContent.includes('v1 cannot be compared')")
    assert "against" not in page.url
    assert open_page.errors == ["Viewer data request failed (503)"]
    open_page.errors.clear()


def test_an_older_version_is_always_the_previous_one(open_page):
    page, _ = open_page()
    rows = page.locator("#revisions li")
    rows.nth(2).locator(".revision").click()
    showing(page, 1)
    rows.nth(1).get_by_role("button", name="Compare v1 with v2").click()
    frame = showing(page, 2)
    assert "plain" in frame.locator("#label-left").inner_text()
    assert "with rib" in frame.locator("#label-right").inner_text()
    # Each side gives its own size.
    assert "40 × 30 × 10 mm" in frame.locator("#viewport-footer").inner_text()
    assert "40 × 30 × 20 mm" in frame.locator("#viewport-footer").inner_text()


@pytest.mark.parametrize("mode", ["side", "overlay"])
def test_parts_can_be_hidden_and_isolated_in_comparisons(open_page, mode):
    page, frame = open_page()
    choose_view(frame, f"#btn-{mode}")

    def drawn():
        """How much of the picture is model rather than background."""
        page.wait_for_timeout(300)
        picture = Image.open(io.BytesIO(frame.locator("#canvas").screenshot())).convert("RGB")
        width, height = picture.size
        # Leave out the controls at the top and bottom.
        picture = picture.crop((0, int(height * .25), width, int(height * .9)))
        background = picture.getpixel((2, 2))
        return sum(count for count, colour in picture.getcolors(1 << 24)
                   if sum(abs(a - b) for a, b in zip(colour, background)) > 60)

    before = drawn()
    frame.click("#tab-parts")
    part_action(frame, '#parts-list [data-part-id="plate"]', "hide")
    assert drawn() < before * 0.6
    frame.click("#show-all-btn")
    assert drawn() == pytest.approx(before, rel=0.05)


def test_pins_stay_on_the_place_they_were_put(open_page, project, runner):
    """A pin that stretched with its part would send Claude to change the wrong hole."""
    # Seen from above on v3, whose plate spans X -20..60: one place on v2's plate
    # too, one only on the longer plate, and one on the rib, which never changed.
    for text, part, x in (("near", "plate", -10), ("far", "plate", 55), ("rib", "rib", 0)):
        reviews.create_comment(project, {
            "text": text, "source_version": 3, "target": {"model": "b", "scope": "current", "part_id": part},
            "anchor": {"kind": "surface", "normal": [0, 0, 1], "point_mm": [x, 0, 15 if part == "rib" else 5],
                       "part_relative": [(x + 20) / 80 if part == "plate" else 0.5, 1, 0.5],
                       "part_size": [80, 10, 30] if part == "plate" else [6, 10, 30]},
        })
    page, frame = open_page()

    def pins():
        frame.click('#view-cube [aria-label="Top view"]')
        frame.wait_for_function("document.querySelectorAll('.comment-pin').length > 0")
        page.wait_for_timeout(300)
        camera = state(frame)["camera"]
        box = frame.locator("#canvas").bounding_box()
        found = {}
        for pin in frame.locator(".comment-pin").all():
            style = pin.evaluate("el => [el.style.display, parseFloat(el.style.left), el.dataset.commentId]")
            if style[0] == "block":
                found[style[2]] = style[1] - box["width"] / 2, camera
        return {
            key: camera["target"][0] + pixels * 2 * math.tan(math.radians(15))
            * (camera["position"][1] - height) / box["height"]
            for (key, (pixels, camera)), height in ((item, 15 if item[0] == "C3" else 5) for item in found.items())
        }

    assert pins() == {"C1": pytest.approx(-10, abs=0.5), "C2": pytest.approx(55, abs=0.5), "C3": pytest.approx(0, abs=0.5)}
    page.locator("#revisions li .revision").nth(1).click()
    frame = showing(page, 2)
    frame.click("#tab-comments")
    assert pins() == {"C1": pytest.approx(-10, abs=0.5), "C3": pytest.approx(0, abs=0.5)}
    assert frame.locator('.comment-row[data-comment-id="C2"] .comment-unplaced').is_visible()


def test_a_failed_build_says_why(open_page, project, runner):
    page, _ = open_page(width=720)
    (project / "part.py").write_text("show_object(fillet(Box(10, 10, 10).edges(), 30))\n")
    built = runner.invoke(cli, ["run", "part.py", "--label", "too round", "--no-view", "--no-daemon"])
    assert built.exit_code != 0
    page.wait_for_function("document.querySelector('#turn').textContent === 'Build failed'")
    reason = page.locator("#build-error")
    assert "too round" in reason.inner_text() and "fillet" in reason.inner_text()
    (project / "part.py").write_text(VERSIONS[0][1])
    assert runner.invoke(cli, ["run", "part.py", "--label", "ok", "--no-preview", "--no-view", "--no-daemon"]).exit_code == 0
    showing(page, 5)
    assert not reason.is_visible()


def test_overlay_keeps_both_versions_where_they_are(open_page):
    """Growing one end must not look like both ends moving."""
    page, frame = open_page()
    choose_view(frame, "#btn-overlay")
    bounds = state(frame)["section"]["bounds"]
    assert bounds["x"] == pytest.approx([-20, 60], abs=0.1)
    choose_view(frame, "#btn-single-a")
    assert state(frame)["section"]["bounds"]["x"] == pytest.approx([-20, 20], abs=0.1)
    choose_view(frame, "#btn-single-b")
    assert state(frame)["section"]["bounds"]["x"] == pytest.approx([-20, 60], abs=0.1)


def test_measuring_between_two_corners(open_page):
    page, frame = open_page()
    frame.click('#view-cube [aria-label="Top view"]')
    frame.click("#measure-btn")
    box = frame.locator("#canvas").bounding_box()
    camera = state(frame)["camera"]
    # Seen from above, X runs along the page. Find the scale from the camera.
    height = camera["position"][1] - 5
    scale = box["height"] / 2 / (height * math.tan(math.radians(15)))
    middle = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    for corner in ((-20, 15), (60, 15)):
        x = middle[0] + (corner[0] - camera["target"][0]) * scale
        y = middle[1] + (-corner[1] - camera["target"][2]) * scale
        # Click a little inside; the corner is what gets measured.
        page.mouse.click(x + (3 if corner[0] < 0 else -3), y + 3)
    measured = state(frame)["measurement"]
    assert measured["distance"] == pytest.approx(80, abs=0.05)
    assert frame.locator("#measure-distance").inner_text() == "80.00 mm"
    page.keyboard.press("Escape")
    assert frame.locator("#measure-options").count() == 0


def test_header_says_whose_turn_it_is_and_records_approval(open_page, runner, project):
    page, frame = open_page()
    turn = page.locator("#turn")
    assert turn.inner_text() == "Waiting for you"
    assert page.locator("#approve-btn").inner_text() == "Approve v3"

    frame.click("#new-comment-btn")
    box = frame.locator("#canvas").bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    frame.fill("#comment-text", "Round this off.")
    frame.click("#send-comment-btn")
    # Nothing is waiting for it, so the workbench must not claim Claude has it.
    page.wait_for_function("document.querySelector('#turn').textContent === 'Claude hasn’t seen this'")
    assert "isn't listening" in frame.locator("#comment-status").inner_text()
    woken = runner.invoke(cli, ["review", "wait", "--timeout", "5"])
    assert json.loads(woken.stdout)["comments"][0]["text"] == "Round this off."
    page.wait_for_function("document.querySelector('#turn').textContent === 'Waiting for Claude'")
    answered = runner.invoke(cli, ["review", "reply", "C1", "--message", "Done.", "--version", "current"])
    assert answered.exit_code == 0, answered.output
    page.wait_for_function("document.querySelector('#turn').textContent === 'Waiting for you'")
    row = frame.locator('.comment-row[data-comment-id="C1"]')
    assert "Done." in row.locator(".comment-reply").inner_text()
    row.get_by_role("button", name="Accept", exact=True).click()

    page.click("#approve-btn")
    page.wait_for_function("document.querySelector('#turn').textContent === 'Approved'")
    assert [item["version"] for item in reviews.approvals(project)] == [3]
    assert json.loads(runner.invoke(cli, ["context"]).stdout)["approved_versions"] == [3]
    page.click("#approve-btn")
    page.wait_for_function("document.querySelector('#turn').textContent === 'Waiting for you'")
    assert reviews.approvals(project) == []

    live.record_building(project, "rounder")
    page.wait_for_function("document.querySelector('#turn').textContent === 'Claude is building'")
    assert "rounder" in page.locator("#building").inner_text()
    live.finish_building(project)
    page.wait_for_function("document.querySelector('#turn').textContent === 'Waiting for you'")


def test_export_offers_the_step_file_and_a_single_page(open_page, project):
    page, _ = open_page()
    page.click("#export-btn")
    with page.expect_download() as download:
        page.click("#export-step")
    assert download.value.suggested_filename.endswith("-v3.step")
    delivered = next(project.glob("v3_*/output.step"))
    assert download.value.path().read_bytes() == delivered.read_bytes()
    assert not page.locator("#export-menu").is_visible()
    page.click("#export-btn")
    with page.context.expect_page() as opened:
        page.click("#snapshot")
    opened.value.wait_for_function("window.agentcadViewer?.debugState().ready", timeout=60_000)


def test_shortcuts_work_wherever_the_focus_is(open_page):
    page, frame = open_page()
    page.locator("#theme-btn").focus()
    page.keyboard.press("1")
    frame.wait_for_function("window.agentcadViewer.debugState().tab === 'parts'")
    page.keyboard.press("s")
    frame.wait_for_function("window.agentcadViewer.debugState().section.enabled")
    page.keyboard.press("v")
    frame.wait_for_function("window.agentcadViewer.debugState().mode === 'side-by-side'")
    # Letters typed into a comment are text, not commands.
    page.keyboard.press("v")
    frame.click("#new-comment-btn")
    box = frame.locator("#canvas").bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    frame.click("#comment-text")
    page.keyboard.type("move 4 ribs")
    assert frame.locator("#comment-text").input_value() == "move 4 ribs"
    assert state(frame)["tab"] == "comments"
