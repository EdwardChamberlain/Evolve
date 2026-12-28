"""Shared steps for driving the workbench in browser tests."""


def choose_view(page, button):
    """Pick Previous, Current, Side by side or Overlay from the Compare options."""
    if not page.locator(button).is_visible():
        page.click("#compare-btn")
    page.click(button)


def part_action(page, row, action):
    """Hide, isolate or look at a part or group from the Parts tab."""
    page.click("#tab-parts")
    page.click(f"{row} {'.name' if action == 'name' else f'[data-action={action}]'}")


def boxes_overlap(a, b, tol=1.0):
    return not (
        a["x"] + a["width"] <= b["x"] + tol or b["x"] + b["width"] <= a["x"] + tol
        or a["y"] + a["height"] <= b["y"] + tol or b["y"] + b["height"] <= a["y"] + tol
    )
