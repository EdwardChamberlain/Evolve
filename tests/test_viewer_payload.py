"""The contract between the Python side and the viewer pages."""
import json
import re
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urljoin
from urllib.request import urlopen

import jsonschema
import pytest

import agentcad.viewer
from agentcad.viewer import ViewerUnavailable, snapshot
from agentcad.viewer import state as live
from agentcad.viewer.payload import build_payload, media, with_media_links
from agentcad.viewer.revisions import list_revisions

SCHEMA = json.loads(
    (Path(agentcad.viewer.__file__).parent / "payload.schema.json").read_text(encoding="utf-8")
)
GLB = b"glTF model bytes"
PNG = b"\x89PNG picture bytes"


def check(payload):
    jsonschema.validate(payload, SCHEMA)
    return payload


@pytest.fixture
def files(tmp_path):
    (tmp_path / "model.glb").write_bytes(GLB)
    (tmp_path / "preview.png").write_bytes(PNG)
    return tmp_path


def test_smallest_and_fullest_views_match_the_schema(files):
    check(build_payload(files / "model.glb"))
    check(build_payload(
        files / "model.glb",
        files / "model.glb",
        label_a="before",
        label_b="after",
        default_mode="side-by-side",
        preview_png=files / "preview.png",
        parts=[{"id": "deck", "name": "Deck", "color": "gray", "metrics": {"volume": 1}}],
        parts_model="b",
        previous_parts=[{"id": "deck"}],
        groups=[{"id": "frame", "part_ids": ["deck"], "color": None}],
    ))


def test_a_view_without_required_data_fails_the_schema(files):
    payload = build_payload(files / "model.glb")
    del payload["models"]
    with pytest.raises(jsonschema.ValidationError):
        check(payload)


def test_snapshot_returns_exactly_the_data_written(files):
    hostile = 'x</script><script>alert(1)</script><!-- "quoted" \u2028 \u2192'
    out = files / "viewer.html"
    snapshot.write_snapshot(out, files / "model.glb", label_a=hostile)
    html = out.read_text(encoding="utf-8")
    assert "alert(1)</script>" not in html
    payload = check(snapshot.read_payload(html))
    assert payload["models"]["a"]["label"] == hostile
    assert media(payload, "model-a.glb") == (GLB, "application/octet-stream")


def test_snapshot_page_needs_no_other_files(files):
    out = files / "viewer.html"
    snapshot.write_snapshot(out, files / "model.glb")
    page = re.sub(r"<script\b(?![^>]*\bsrc=).*?</script>", "", out.read_text(encoding="utf-8"), flags=re.DOTALL)
    assert not re.search(r"<(script|link|img)\b[^>]*(src|href)=\"(?!data:)[^\"]+\"", page)


def test_links_replace_only_the_files_a_view_has(files):
    payload = build_payload(files / "model.glb", preview_png=files / "preview.png")
    linked = check(with_media_links(payload))
    assert linked["models"] == {"a": {"url": "model-a.glb", "label": "model.glb"}, "b": None}
    assert linked["images"]["preview"] == "preview.png"
    assert linked["images"]["diff_side"] is None
    assert payload["models"]["a"]["url"].startswith("data:")
    assert media(payload, "model-b.glb") is None
    assert media(payload, "preview.png") == (PNG, "image/png")


def test_missing_frontend_says_how_to_build_it(files, monkeypatch):
    monkeypatch.setattr(snapshot, "DIST", files / "nowhere")
    with pytest.raises(ViewerUnavailable, match="npm --prefix frontend run build"):
        snapshot.write_snapshot(files / "viewer.html", files / "model.glb")
    assert not (files / "viewer.html").exists()


def test_commands_report_a_missing_frontend_as_json(files, monkeypatch, runner):
    from agentcad.cli import cli

    monkeypatch.chdir(files)
    monkeypatch.setattr(snapshot, "DIST", files / "nowhere")
    result = runner.invoke(cli, ["view", "model.glb", "--no-open"])
    assert result.exit_code == 1
    response = json.loads(result.stdout)
    assert response["command"] == "view" and response["status"] == "error"
    assert "npm --prefix frontend run build" in response["message"]


def test_revisions_are_listed_newest_first_whatever_their_store():
    record = {
        "versions": {"2": "x", "10": "x", "1": "x"},
        "version_labels": {"2": "second", "10": "tenth"},
        "latest": {"version": 10, "label": "tenth"},
        "working_snapshots": {
            "r_a": {"revision_id": "r_a", "label": "older", "generation": 1, "artifact": "revisions/a"},
            "r_b": {"revision_id": "r_b", "label": "newer", "generation": 2, "artifact": "revisions/b"},
        },
    }
    rows = list_revisions(record)
    assert [row["id"] for row in rows] == ["r_b", "r_a", "v10", "v2", "v1"]
    assert [row["id"] for row in rows if row["latest"]] == ["v10"]
    assert rows[-1] == {
        "id": "v1", "kind": "build", "version": 1, "label": "v1", "page": "artifacts/1/viewer.html",
        "latest": False, "approved": False, "created": None, "source": None,
    }
    assert [row["id"] for row in list_revisions(record, {2}) if row.get("approved")] == ["v2"]
    assert list_revisions({}) == []


def test_service_serves_page_data_and_files_separately(files, monkeypatch):
    monkeypatch.setenv("AGENTCAD_VIEWER_HOME", str(files / "runtime"))
    root = files / "project"
    version = root / "v1_part"
    version.mkdir(parents=True)
    (version / "output.glb").write_bytes(GLB)
    (version / "meta.json").write_text(json.dumps({
        "status": "success", "version": 1, "label": "part",
        "artifacts": {"viewer": {"status": "success"}},
    }))
    snapshot.write_snapshot(
        version / "viewer.html", version / "output.glb",
        label_a="part", preview_png=files / "preview.png",
    )
    live.publish(root, version, started_ns=1)

    def read(url):
        with urlopen(url, timeout=3) as response:
            return response.read(), response.headers["Content-Type"]

    try:
        base = live.open_project(root, lambda url: True)["url"]
        view = base + "artifacts/1/"
        page, _ = read(view + "viewer.html")
        assert snapshot.read_payload(page.decode("utf-8")) is None
        data = check(json.loads(read(view + "data.json")[0]))
        assert read(view + data["models"]["a"]["url"]) == (GLB, "application/octet-stream")
        assert read(view + data["images"]["preview"]) == (PNG, "image/png")
        assert read(view + "snapshot.html")[0] == (version / "viewer.html").read_bytes()
        assert [row["id"] for row in json.loads(read(base + "revisions")[0])["revisions"]] == ["v1"]
        for missing in ("model-b.glb", "meta.json", "output.glb", "viewer.html/x"):
            with pytest.raises(HTTPError) as caught:
                read(view + missing)
            assert caught.value.code == 404
    finally:
        live.stop_service()


def test_any_two_builds_can_be_compared(files, tmp_path, monkeypatch):
    monkeypatch.setenv("AGENTCAD_VIEWER_HOME", str(tmp_path / "home"))
    root = tmp_path / "project"

    def build(number, volume, extra=()):
        folder = root / f"v{number}_part"
        folder.mkdir(parents=True)
        (folder / "output.glb").write_bytes(GLB)
        parts = [{"id": "plate", "metrics": {"volume": volume}}, *({"id": name} for name in extra)]
        (folder / "meta.json").write_text(json.dumps({
            "status": "success", "version": number, "label": f"take {number}", "parts": parts,
            "artifacts": {"viewer": {"status": "success"}},
        }))
        previous = root / f"v{number - 1}_part" / "output.glb"
        with_previous = {"glb_b": folder / "output.glb", "label_b": f"take {number}"} if number > 1 else {}
        snapshot.write_snapshot(
            folder / "viewer.html", previous if number > 1 else folder / "output.glb",
            label_a=f"take {max(1, number - 1)}", parts=parts, **with_previous,
        )
        live.publish(root, folder, started_ns=number)

    build(1, 10)
    build(2, 11)
    build(3, 12, extra=["rib"])

    def read(url):
        with urlopen(url, timeout=3) as response:
            return response.read()

    try:
        base = live.open_project(root, lambda url: True)["url"] + "artifacts/3/"
        assert check(json.loads(read(base + "data.json")))["models"]["a"]["label"] == "take 2"
        chosen = check(json.loads(read(base + "data.json?against=1")))
        assert [chosen["models"][role]["label"] for role in "ab"] == ["take 1", "take 3"]
        assert [chosen["context"]["models"][role]["version"] for role in "ab"] == [1, 3]
        assert [part["id"] for part in chosen["part_changes"]["added"]] == ["rib"]
        assert [part["id"] for part in chosen["part_changes"]["changed"]] == ["plate"]
        for role in "ab":
            assert read(urljoin(base, chosen["models"][role]["url"])) == GLB
        for wrong, code in (("3", 400), ("9", 404), ("../2", 400)):
            with pytest.raises(HTTPError) as caught:
                read(base + "data.json?against=" + wrong)
            assert caught.value.code == code
    finally:
        live.stop_service()


def test_a_part_that_only_moved_is_not_called_reshaped():
    from agentcad.viewer.payload import part_change_summary

    def part(x, volume=8.0, centre=None):
        return {"id": "cap", "metrics": {
            "bounding_box": {"x": [x, x + 2.0], "y": [0.0, 2.0], "z": [0.0, 2.0]},
            "center_of_mass": {"x": x + 1.0 if centre is None else centre, "y": 1.0, "z": 1.0},
            "volume": volume, "is_valid": True,
        }}

    def fields(after):
        return [item["fields"] for item in part_change_summary([part(0.0)], [after], "before")["changed"]]

    assert fields(part(0.0)) == []
    assert fields(part(5.0)) == [["position"]]
    assert fields(part(5.0, volume=7.0)) == [["geometry"]]
    # Same outline and volume, but the material sits elsewhere: a hole moved.
    assert fields(part(0.0, centre=1.2)) == [["geometry"]]
