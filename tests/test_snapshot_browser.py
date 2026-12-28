"""A saved snapshot works on its own: no server, no network, nothing downloaded."""
import os

import pytest

from agentcad.viewer.snapshot import write_snapshot

pytestmark = [pytest.mark.browser, pytest.mark.timeout(120)]


@pytest.fixture
def snapshot_page(tmp_path):
    if os.environ.get("AGENTCAD_BROWSER_SMOKE") != "1":
        pytest.skip("set AGENTCAD_BROWSER_SMOKE=1 to run browser smoke tests")
    import trimesh
    from playwright.sync_api import sync_playwright

    glb = tmp_path / "model.glb"
    glb.write_bytes(trimesh.creation.box(extents=[20, 10, 5]).export(file_type="glb"))
    html = tmp_path / "viewer.html"
    write_snapshot(html, glb, label_a="offline")
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        context = browser.new_context(offline=True)
        page = context.new_page()
        requested, errors = [], []
        page.on("request", lambda request: requested.append(request.url))
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(html.as_uri())
        page.wait_for_function("window.agentcadViewer?.debugState().ready", timeout=45_000)
        yield page
        assert not errors, errors
        assert [url for url in requested if not url.startswith(("file:", "data:", "blob:"))] == []
        browser.close()


def test_snapshot_shows_its_model_offline(snapshot_page):
    assert "offline" in snapshot_page.locator("#label-left").inner_text()
    # Without this the page draws, but every captured frame is blank.
    assert snapshot_page.evaluate(
        "document.querySelector('#canvas').getContext('webgl2').getContextAttributes().preserveDrawingBuffer"
    )


def test_snapshot_exports_a_moving_gif_offline(snapshot_page, tmp_path):
    from PIL import Image

    with snapshot_page.expect_download(timeout=90_000) as download:
        snapshot_page.click("#export-gif-btn")
    target = tmp_path / "turntable.gif"
    download.value.save_as(target)
    with Image.open(target) as gif:
        assert gif.n_frames > 1
        first = gif.convert("RGB").tobytes()
        gif.seek(gif.n_frames // 3)
        assert gif.convert("RGB").tobytes() != first


def test_moving_the_model_stops_its_rotation(snapshot_page):
    rotating = "window.agentcadViewer.captureState().autoRotate"
    if not snapshot_page.evaluate(rotating):
        snapshot_page.click("#pause-btn")
    assert snapshot_page.evaluate(rotating)
    box = snapshot_page.locator("#canvas").bounding_box()
    x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    snapshot_page.mouse.move(x, y)
    snapshot_page.mouse.down()
    snapshot_page.mouse.move(x + 60, y, steps=4)
    snapshot_page.mouse.up()
    assert not snapshot_page.evaluate(rotating)
