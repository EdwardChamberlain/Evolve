"""The old name survives only as credit, and where old part folders are converted."""
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).parents[1]
# Historical records, the licence, and the code that reads old folders.
EXEMPT = (
    "LICENSE", "NOTICE", "benchmarks/", "docs/product-plans/", "docs/benchmarks/",
    "src/evolve/migrate.py", "src/evolve/commands/migrate.py",
    "tests/test_migrate.py", "tests/test_product_name.py", "tests/fixtures/old_project/",
)
CREDIT = re.compile(
    r"jdilla1277/agentcad(-skill)?(/agentcad)?|fork of \[?agentcad\]?"
    r"|[Cc]oming from agentcad|`from agentcad…`")


def test_old_name_does_not_reappear():
    tracked = subprocess.run(["git", "ls-files", "-z"], cwd=ROOT, capture_output=True,
                             check=True, text=True).stdout.split("\0")
    found = []
    for name in filter(None, tracked):
        if name.startswith(EXEMPT) or not (ROOT / name).is_file():
            continue
        try:
            text = (ROOT / name).read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        if "agentcad" in CREDIT.sub("", name + "\n" + text).lower():
            found.append(name)
    assert not found
