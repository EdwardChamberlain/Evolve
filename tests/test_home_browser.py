"""The home page in a real browser: make a part, then open a built one."""
import os

import pytest

from evolve.cli import cli
from evolve.viewer import state as live

pytestmark = [pytest.mark.browser, pytest.mark.timeout(240)]


@pytest.fixture
def parts(runner, tmp_path, monkeypatch):
    if os.environ.get("EVOLVE_BROWSER_SMOKE") != "1":
        pytest.skip("set EVOLVE_BROWSER_SMOKE=1 to run browser smoke tests")
    monkeypatch.setenv("EVOLVE_PARTS_DIR", str(tmp_path / "parts"))
    monkeypatch.setenv("EVOLVE_VIEWER_HOME", str(tmp_path / "viewer"))
    assert runner.invoke(cli, ["new", "plate"]).exit_code == 0
    root = tmp_path / "parts" / "plate"
    (root / "plate.py").write_text("show_object(Box(40, 30, 5), name='plate')\n")
    monkeypatch.chdir(root)
    built = runner.invoke(cli, ["run", "plate.py", "--label", "first", "--no-view", "--no-daemon"])
    assert built.exit_code == 0, built.output
    yield tmp_path / "parts"
    live.stop_service()


def test_make_a_part_and_open_a_built_one(parts):
    from playwright.sync_api import expect, sync_playwright

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        page = browser.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(live.home_url())
        expect(page.get_by_role("button", name="plate")).to_contain_text("v1 to review")
        assert page.locator(".card img").evaluate("image => image.decode().then(() => image.naturalWidth)") > 0

        page.get_by_role("button", name="New part").click()
        page.get_by_label("Name").fill("../nope")
        page.get_by_role("button", name="Create").click()
        expect(page.get_by_role("alert")).to_contain_text("not a part name")
        page.get_by_label("Name").fill("gear box")
        page.get_by_role("button", name="Create").click()
        expect(page.locator("dialog code")).to_contain_text('the Evolve part "gear box"')
        page.get_by_role("button", name="Done").click()
        assert (parts / "gear box" / "evolve.json").is_file()

        page.get_by_role("button", name="plate").click()
        page.wait_for_url("**/projects/**")
        expect(page.locator("#approve-btn")).to_have_text("Approve v1")
        assert errors == []
        browser.close()
