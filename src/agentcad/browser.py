"""Open pages in the engineer's web browser."""

import webbrowser

from agentcad.native_io import suppress_native_output


def open_browser(url: str) -> bool:
    """Open ``url`` without letting the browser touch this command's output.

    The browser inherits our file descriptors and usually outlives us. Left
    attached, its messages follow our JSON on stdout, and an agent reading to
    the end of that output waits until the browser closes.
    """
    with suppress_native_output():
        return webbrowser.open(url)
