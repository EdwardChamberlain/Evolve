"""Opening a browser must never disturb the JSON on our own stdout."""

import json
import os
import subprocess
import sys
import time

import pytest

LAUNCH = """
import json
from agentcad.browser import open_browser
print(json.dumps({"opened": open_browser("http://127.0.0.1:9/")}), flush=True)
"""


@pytest.mark.skipif(os.name == "nt", reason="uses a POSIX shell script as the browser")
def test_browser_neither_writes_to_nor_holds_open_our_output(tmp_path):
    """A real browser prints messages and outlives the command.

    If it inherits stdout, its text lands after our JSON and a caller reading
    to the end of the output waits until the engineer closes the browser.
    """
    started = tmp_path / "started"
    browser = tmp_path / "browser"
    browser.write_text(
        "#!/bin/sh\n"
        "echo 'Opening in existing browser session.'\n"
        "echo 'browser warning' >&2\n"
        f"echo $$ > {started}\n"
        "exec sleep 20\n"
    )
    browser.chmod(0o755)
    env = os.environ | {"BROWSER": f"{browser} %s &"}
    begun = time.monotonic()
    result = subprocess.run(
        [sys.executable, "-c", LAUNCH], env=env, capture_output=True, text=True, timeout=60
    )
    elapsed = time.monotonic() - begun
    try:
        assert json.loads(result.stdout) == {"opened": True}
        assert "browser warning" not in result.stderr
        assert elapsed < 15, "the caller waited for the browser to close"
        for _ in range(50):
            if started.exists() and started.read_text().strip():
                break
            time.sleep(0.1)
        assert started.exists()
    finally:
        if started.exists() and started.read_text().strip():
            os.kill(int(started.read_text()), 15)
