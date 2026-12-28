"""Repo-level pytest hooks.

Keeps viewer service state and subprocesses out of the developer's account.
"""

from __future__ import annotations

import os

import pytest


@pytest.fixture(scope="session", autouse=True)
def isolated_viewer_service(tmp_path_factory):
    from agentcad.viewer import state
    with pytest.MonkeyPatch.context() as patch:
        patch.setenv("AGENTCAD_VIEWER_HOME", str(tmp_path_factory.mktemp("viewer-runtime")))
        yield
        state.stop_service()


def pytest_collection_modifyitems(config, items):
    """PYTEST_SHARD=2/4 runs every fourth test, so CI can split a run across machines."""
    shard = os.environ.get("PYTEST_SHARD")
    if not shard:
        return
    index, count = (int(part) for part in shard.split("/"))
    if not 1 <= index <= count:
        raise pytest.UsageError(f"PYTEST_SHARD={shard} is not INDEX/COUNT")
    mine = items[index - 1::count]
    config.hook.pytest_deselected(items=[item for item in items if item not in mine])
    config.stash[_SHARD_HAD_TESTS] = bool(items)
    items[:] = mine


_SHARD_HAD_TESTS = pytest.StashKey[bool]()


def pytest_sessionfinish(session, exitstatus):
    # A shard can be left with none of a small selection; that is not a failure.
    if exitstatus == pytest.ExitCode.NO_TESTS_COLLECTED and session.config.stash.get(_SHARD_HAD_TESTS, False):
        session.exitstatus = pytest.ExitCode.OK
