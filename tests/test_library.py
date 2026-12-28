"""Parts by name, and the home page that lists them. Neither runs model code."""
import json
import re
import socket
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

import pytest

from evolve import library, reviews
from evolve.cli import cli
from evolve.project import ProjectError
from evolve.versioning import atomic_write_json
from evolve.viewer import service, state

_urlopen = build_opener(ProxyHandler({})).open


@pytest.fixture
def parts(tmp_path, monkeypatch):
    folder = tmp_path / "parts"
    monkeypatch.setenv("EVOLVE_PARTS_DIR", str(folder))
    monkeypatch.setenv("EVOLVE_VIEWER_HOME", str(tmp_path / "viewer"))
    yield folder
    state.stop_service()


def built(root: Path, number: int = 1):
    """Record a build the way a run does, without running one."""
    version = root / f"v{number}_first"
    version.mkdir()
    (version / "preview.png").write_bytes(b"\x89PNG picture")
    manifest = json.loads((root / "evolve.json").read_text())
    manifest["versions"].append({"version": number, "label": "first", "status": "success",
                                 "path": f"v{number}_first/"})
    atomic_write_json(root / "evolve.json", manifest)


def test_new_part_is_a_ready_folder(runner, parts, isolated_dir):
    result = runner.invoke(cli, ["new", "shelf bracket"])

    data = json.loads(result.stdout)
    assert result.exit_code == 0, data
    root = parts / "shelf bracket"
    assert data["path"] == str(root)
    assert json.loads((root / "evolve.json").read_text())["versions"] == []
    assert (root / "AGENTS.md").is_file()
    assert not (isolated_dir / "evolve.json").exists()


@pytest.mark.parametrize("name", ["", ".hidden", "../escape", "a/b", "trailing ", "x" * 65, None])
def test_bad_names_create_nothing(parts, name):
    with pytest.raises(ProjectError) as caught:
        library.create_part(name)

    assert caught.value.reason == "invalid_part_name"
    assert not parts.exists()


def test_a_part_is_never_overwritten_even_by_another_case(parts):
    library.create_part("Bracket")
    (parts / "Bracket" / "part.py").write_text("keep me")

    with pytest.raises(ProjectError):
        library.create_part("bracket")

    assert (parts / "Bracket" / "part.py").read_text() == "keep me"


def test_parts_folder_can_be_set_in_the_settings_file(tmp_path, monkeypatch):
    monkeypatch.delenv("EVOLVE_PARTS_DIR", raising=False)
    monkeypatch.setenv("EVOLVE_HOME", str(tmp_path))
    (tmp_path / "config.toml").write_text(f'parts_dir = "{(tmp_path / "mine").as_posix()}"\n')

    assert library.parts_dir() == (tmp_path / "mine").resolve()


def test_summary_shows_version_comments_and_approval(parts):
    library.create_part("plate")
    root = parts / "plate"
    built(root)
    assert library.list_parts()[0] | {"version": 1, "comments": 0, "approved": False, "preview": True} == library.list_parts()[0]

    reviews.set_approval(root, 1, True)

    assert library.list_parts()[0]["approved"] is True


def test_folders_that_are_not_parts_are_left_alone(parts):
    (parts / "notes").mkdir(parents=True)
    library.create_part("real")

    assert [item["name"] for item in library.list_parts()] == ["real"]


def fetch(url, payload=None, headers=None):
    request = Request(url, data=None if payload is None else json.dumps(payload).encode(),
                      headers={"Content-Type": "application/json", **(headers or {})})
    try:
        with _urlopen(request, timeout=10) as response:
            return response.status, response.read()
    except HTTPError as exc:
        return exc.code, exc.read()


def test_home_page_lists_creates_and_opens_parts(parts):
    base = state.home_url()

    assert b'id="home"' in fetch(base)[1]
    status, body = fetch(base + "parts", {"name": "gear"})
    assert status == 201 and json.loads(body)["path"] == str(parts / "gear")
    assert [p["name"] for p in json.loads(fetch(base + "parts")[1])["parts"]] == ["gear"]

    status, body = fetch(base + "open", {"name": "gear"})
    project = base.split("/home/")[0] + json.loads(body)["url"]
    assert status == 200
    assert json.loads(fetch(project + "state")[1])["project"] == "gear"

    built(parts / "gear")
    assert fetch(base + "preview/gear")[1] == b"\x89PNG picture"


def test_service_start_does_not_look_up_the_computer_name(parts, monkeypatch):
    def slow_lookup(*_):
        raise AssertionError("a name lookup can take longer than callers wait on a Mac")

    monkeypatch.setattr(socket, "getfqdn", slow_lookup)

    with service.Server({"port": 0, "secret": "x"}) as server:
        assert server.server_port > 0


def test_home_page_refuses_strangers(parts):
    library.create_part("secret")
    base = state.home_url()
    port = re.search(r":(\d+)/", base)[1]

    assert fetch(f"http://127.0.0.1:{port}/home/{'0' * 64}/parts")[0] == 404
    assert fetch(base + "parts", {"name": "x"}, {"Origin": "https://example.com"})[0] == 403
    # A project's own address does not list the others.
    project = state.register_part(parts / "secret", [])
    assert fetch(f"http://127.0.0.1:{port}/home/{project}/parts")[0] == 404


def test_wait_finds_a_part_from_any_directory(runner, parts, isolated_dir):
    library.create_part("plate")

    result = runner.invoke(cli, ["review", "wait", "--part", "plate", "--timeout", "0"])

    assert json.loads(result.stdout)["reason"] == "timeout", result.stdout
    assert "no part" in runner.invoke(cli, ["review", "wait", "--part", "missing"]).stdout


def test_wait_messages_keep_the_part_name(runner, parts, isolated_dir):
    library.create_part("plate")

    data = json.loads(runner.invoke(cli, ["review", "wait", "--part", "plate", "--timeout", "0"]).stdout)

    assert "`evolve review wait --part plate` again" in data["message"]


def test_outside_a_part_the_error_points_to_the_parts(runner, parts, isolated_dir):
    assert "evolve open" not in runner.invoke(cli, ["context"]).stdout

    library.create_part("plate")

    assert "evolve open" in runner.invoke(cli, ["context"]).stdout


def test_build_reminder_names_the_part(parts):
    library.create_part("shelf bracket")

    assert "evolve review wait --part 'shelf bracket'`" in state.after_handoff(parts / "shelf bracket")
    assert "evolve review wait`" in state.after_handoff(parts.parent)
