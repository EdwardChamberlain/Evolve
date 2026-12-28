"""Local project viewer registration and process ownership (no CAD imports).

The persisted port and secret belong to the user, independently of Python
environments. Protocol mismatches require an explicit authenticated stop;
we never signal a PID obtained from a stale file.
"""
from __future__ import annotations

import hashlib
from http.client import HTTPException
import hmac
import json
import os
import re
import secrets
import shlex
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.request import ProxyHandler, Request, build_opener

from evolve.versioning import atomic_write_json
from evolve.viewer import ViewerUnavailable
from evolve.viewer.snapshot import built_file

PROTOCOL = 9
_VIEW_ID_RE = re.compile(r"[a-zA-Z0-9_-]{1,80}\Z")


def runtime_dir(*, create=True) -> Path:
    import click
    ctx = click.get_current_context(silent=True)
    layout = ctx.meta.get("project_layout") if ctx else None
    # Configured builds own their complete viewer service state. The child
    # receives this directory explicitly in its environment at startup.
    path = (layout.artifact_path(".evolve/viewer") if layout and layout.configured
            else Path(os.environ.get("EVOLVE_VIEWER_HOME", Path.home() / ".evolve/viewer")))
    if create:
        path.mkdir(mode=0o700, parents=True, exist_ok=True)
    return path.resolve()


@contextmanager
def locked(name="registry"):
    """OS-released locks survive process crashes without stale lock guessing."""
    with (runtime_dir() / f"{name}.lock").open("a+b") as handle:
        handle.seek(0)
        if os.name == "nt":
            import msvcrt
            # Windows locks deny reads too. Lock beyond EOF directly instead
            # of reading/initializing a byte another process may already own.
            def acquire():
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            def release():
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            def acquire():
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            def release():
                fcntl.flock(handle, fcntl.LOCK_UN)
        deadline = time.monotonic() + 8
        while True:
            try:
                acquire()
                break
            except OSError:
                if time.monotonic() >= deadline:
                    raise ViewerUnavailable(f"Viewer {name} is busy; retry shortly.")
                time.sleep(0.05)
        try:
            yield
        finally:
            release()


def read_json(path: Path, default=None):
    try:
        return json.loads(path.read_text())
    except FileNotFoundError:
        return default


def configuration():
    with locked():
        path = runtime_dir() / "config.json"
        config = read_json(path)
        if config is None:
            config = {"port": 0, "secret": secrets.token_hex(32)}
            atomic_write_json(path, config)
        return config


def project_token(root: Path) -> str:
    return hmac.new(
        configuration()["secret"].encode(),
        str(root.resolve()).encode(), hashlib.sha256,
    ).hexdigest()


def project_record(token: str):
    # Callers on the HTTP boundary must validate tokens before path creation.
    return runtime_dir() / f"project-{token}.json"


def home_token() -> str:
    """Grants the parts list. Project tokens sign absolute paths, so none can equal it."""
    return hmac.new(configuration()["secret"].encode(), b"home", hashlib.sha256).hexdigest()


def home_url() -> str:
    config = ensure_service()
    return f"http://127.0.0.1:{config['port']}/home/{home_token()}/"


def register_part(root: Path, version_dirs: list[Path]) -> str:
    """Give a part a workbench page, showing whatever it has built so far."""
    root = Path(root).resolve()
    token = project_token(root)
    with locked():
        if read_json(project_record(token)) is None:
            atomic_write_json(project_record(token), {"root": str(root), "versions": {}})
    for version_dir in version_dirs:
        publish(root, version_dir, started_ns=0)
    return token


def publish(root: Path, version_dir: Path, *, started_ns: int) -> bool:
    """Publish only complete, successful viewer snapshots; never regress N to N-1."""
    root, version_dir = Path(root).resolve(), Path(version_dir).absolute()
    meta = read_json(version_dir / "meta.json", {})
    if (meta.get("status") != "success"
            or meta.get("artifacts", {}).get("viewer", {}).get("status") != "success"
            or not (version_dir / "viewer.html").is_file()
            or not (version_dir / "output.glb").is_file()):
        return False
    if version_dir.parent != root or version_dir.resolve() != version_dir:
        raise ViewerUnavailable("Viewer snapshot must be inside the project.")
    token = project_token(root)
    with locked():
        record = read_json(project_record(token), {"root": str(root), "versions": {}})
        number = int(meta["version"])
        record["versions"][str(number)] = str(version_dir / "viewer.html")
        record.setdefault("version_labels", {})[str(number)] = meta["label"]
        latest = record.get("latest", {})
        if number >= latest.get("version", 0):
            record["latest"] = {"version": number, "label": meta["label"],
                                "artifact": f"artifacts/{number}/viewer.html"}
            record["active"] = dict(record["latest"])
            record.pop("viewer_config", None)
        if started_ns >= record.get("attempt", {}).get("started_ns", 0):
            record["attempt"] = {"status": "success", "label": meta["label"],
                                 "started_ns": started_ns, "finished_at": time.time()}
        atomic_write_json(project_record(token), record)
    return True


def record_building(root: Path, label: str | None):
    """Tell an open workbench that a build has started. Returns whether it did."""
    if not (runtime_dir(create=False) / "config.json").exists():
        return False
    token = project_token(Path(root))
    with locked():
        record = read_json(project_record(token))
        if not record:
            return False
        record["building"] = {"label": label, "pid": os.getpid(), "started_at": time.time()}
        atomic_write_json(project_record(token), record)
    return True


def finish_building(root: Path):
    token = project_token(Path(root))
    with locked():
        record = read_json(project_record(token))
        # Another build may have started meanwhile; leave its entry alone.
        if record and (record.get("building") or {}).get("pid") == os.getpid():
            del record["building"]
            atomic_write_json(project_record(token), record)


def _process_alive(pid: int) -> bool:
    if os.name != "nt":
        from evolve.daemon import _pid_alive
        return _pid_alive(pid)
    # os.kill(pid, 0) sends Ctrl+C on Windows, which would interrupt the build.
    import ctypes
    from ctypes import wintypes

    kernel32 = ctypes.WinDLL("kernel32")
    kernel32.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.GetExitCodeProcess.argtypes = (wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD))
    kernel32.CloseHandle.argtypes = (wintypes.HANDLE,)
    query_limited_information, still_active = 0x1000, 259
    handle = kernel32.OpenProcess(query_limited_information, False, pid)
    if not handle:
        return False
    try:
        code = wintypes.DWORD()
        return bool(kernel32.GetExitCodeProcess(handle, ctypes.byref(code))) and code.value == still_active
    finally:
        kernel32.CloseHandle(handle)


def building(record: dict) -> dict | None:
    """The build in progress, unless the process making it has gone."""
    item = record.get("building")
    if not item or time.time() - item["started_at"] > 3600:
        return None
    if not _process_alive(item["pid"]):
        return None
    return {"label": item["label"], "started_at": item["started_at"]}


def record_failure(root: Path, label: str, status: str, *, started_ns: int, message: str = ""):
    # Failed runs never create or start a viewer. There must already be a
    # registered good build. The page shows the first line of the error; full
    # diagnostics stay in the CLI output.
    if not (runtime_dir() / "config.json").exists():
        return
    token = project_token(Path(root))
    with locked():
        record = read_json(project_record(token))
        if record and started_ns >= record.get("attempt", {}).get("started_ns", 0):
            record["attempt"] = {"status": status, "label": label,
                                 "started_ns": started_ns, "finished_at": time.time(),
                                 "message": (message.strip().splitlines() or [""])[0][:300]}
            atomic_write_json(project_record(token), record)


def request(config, route, payload=None, timeout=0.5):
    req = Request(
        f"http://127.0.0.1:{config['port']}/{route}",
        data=json.dumps(payload).encode() if payload is not None else None,
        headers={"Authorization": f"Bearer {config['secret']}", "Content-Type": "application/json"},
    )
    with build_opener(ProxyHandler({})).open(req, timeout=timeout) as response:
        return json.load(response)


def service_status(*, require_protocol=True):
    # The service replaces config.json while holding this lock. Windows can
    # deny a concurrent read during that replacement, so read under the same
    # lock instead of racing the child process at startup.
    with locked():
        config = read_json(runtime_dir() / "config.json")
    if config and config.get("port"):
        try:
            state = request(config, "health")
            if require_protocol and state.get("protocol") != PROTOCOL:
                raise ViewerUnavailable("Viewer protocol mismatch. Run 'evolve viewer stop', then reopen the viewer with this installation.")
            return {"running": True, "port": config["port"], **state}
        except ViewerUnavailable:
            raise
        except (OSError, ValueError, HTTPException):
            pass
    return {"running": False, "port": config.get("port") if config else None}


def ensure_service():
    built_file("project.html")  # Say so here, not as an error page in the browser.
    with locked("startup"):
        state = service_status(require_protocol=False)
        if state["running"]:
            running_proto = state.get("protocol")
            if running_proto == PROTOCOL:
                return configuration()
            # Auto-upgrade an older managed viewer service via its authenticated /stop
            # control endpoint so upgrades don't fail silently. Never downgrade a newer
            # protocol listener or signal a PID from disk.
            if type(running_proto) is int and 0 < running_proto < PROTOCOL:
                config = configuration()
                try:
                    request(config, "stop", {})
                except (OSError, ValueError, HTTPException) as exc:
                    raise ViewerUnavailable(
                        "Viewer protocol mismatch. Run 'evolve viewer stop', "
                        "then reopen the viewer with this installation."
                    ) from exc
                stop_deadline = time.monotonic() + 4
                while time.monotonic() < stop_deadline:
                    if not service_status(require_protocol=False)["running"]:
                        break
                    time.sleep(0.05)
                else:
                    raise ViewerUnavailable(
                        "Viewer protocol mismatch and the previous viewer did not stop in time. "
                        "Run 'evolve viewer stop', then reopen the viewer with this installation."
                    )
            else:
                raise ViewerUnavailable(
                    "Viewer protocol mismatch. Run 'evolve viewer stop', "
                    "then reopen the viewer with this installation."
                )
        configuration()
        env = os.environ.copy()
        env["EVOLVE_VIEWER_HOME"] = str(runtime_dir())
        env["PYTHONPATH"] = str(Path(__file__).resolve().parents[2]) + os.pathsep + env.get("PYTHONPATH", "")
        with (runtime_dir() / "service.log").open("ab") as log:
            process = subprocess.Popen(
                [sys.executable, "-m", "evolve.viewer.service"],
                stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                cwd=runtime_dir(), env=env, start_new_session=True,
            )
        # The child may first wait up to eight seconds for the previous
        # service's process lock before it can bind the saved port.
        deadline = time.monotonic() + 12
        while time.monotonic() < deadline:
            if service_status()["running"]:
                return configuration()
            if process.poll() is not None:
                break
            time.sleep(0.05)
        # A child started by this call is safe to stop; never signal a PID from disk.
        if process.poll() is None:
            process.terminate()
        process.wait(timeout=3)
        raise ViewerUnavailable(
            f"Could not start viewer on its saved port. Another process may own it. "
            f"See {runtime_dir() / 'service.log'}; the saved URL was preserved."
        )


def stop_service():
    with locked("startup"):
        # Health and stop use the stable authenticated control API, including
        # protocol 3. Normal reuse still requires the current viewer protocol.
        state = service_status(require_protocol=False)
        if not state["running"]:
            return {"status": "stopped", "running": False}
        config = configuration()
        request(config, "stop", {})
        deadline = time.monotonic() + 4
        while time.monotonic() < deadline:
            if not service_status(require_protocol=False)["running"]:
                return {"status": "stopped", "running": False}
            time.sleep(0.05)
        raise ViewerUnavailable("Viewer is still stopping; retry status shortly.")


def _write_view_bytes(target: Path, data: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(prefix=f".{target.name}.", dir=target.parent)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp_name, target)
    except BaseException:
        Path(temp_name).unlink(missing_ok=True)
        raise


def make_view_id() -> str:
    """Return a unique canonical view id safe for HTTP routes and filenames."""
    return f"v_{secrets.token_hex(8)}"


def live_project_url(
    root: Path,
    *,
    view_id: str | None = None,
    revision_id: str | None = None,
    version: int | str | None = None,
    create_config: bool = False,
) -> str | None:
    """Return the saved loopback project URL if a port has been configured."""
    config_path = runtime_dir(create=create_config) / "config.json"
    config = configuration() if create_config else read_json(config_path)
    if not config or not config.get("port"):
        return None
    token = hmac.new(
        config["secret"].encode(),
        str(Path(root).resolve()).encode(),
        hashlib.sha256,
    ).hexdigest()
    url = f"http://127.0.0.1:{config['port']}/projects/{token}/"
    if view_id:
        url += f"?view={view_id}"
    elif revision_id:
        url += f"?revision={revision_id}"
    elif version is not None:
        url += f"?version={version}"
    return url


def publish_view(
    root: Path,
    html_path: Path,
    *,
    label: str,
    kind: str = "view",
    view_id: str | None = None,
    metadata: dict | None = None,
    activate: bool = True,
) -> dict:
    """Publish a canonical view HTML under ``<root>/.evolve/views/``."""
    root = Path(root).resolve()
    source = Path(html_path).resolve()
    if not source.is_file():
        raise ViewerUnavailable("Viewer HTML file does not exist.")
    data = source.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    resolved_id = view_id or f"v_{digest[:16]}"
    if not _VIEW_ID_RE.fullmatch(resolved_id):
        raise ViewerUnavailable(f"Invalid canonical view id: {resolved_id}")

    state_dir = root / ".evolve"
    views_dir = state_dir / "views"
    for directory in (root, state_dir, views_dir):
        if directory.exists() and directory.resolve() != directory:
            raise ViewerUnavailable("Viewer state path changed.")
    target = views_dir / f"{resolved_id}.html"
    if target.exists() and target.resolve() != target:
        raise ViewerUnavailable("Viewer artifact path changed.")
    if not target.exists() or hashlib.sha256(target.read_bytes()).hexdigest() != digest:
        _write_view_bytes(target, data)

    token = project_token(root)
    item = {
        "view_id": resolved_id,
        "kind": kind,
        "label": label,
        "artifact": f"views/{resolved_id}/viewer.html",
        "html": f".evolve/views/{resolved_id}.html",
        "sha256": digest,
        **(metadata or {}),
    }
    with locked():
        record = read_json(project_record(token), {"root": str(root), "versions": {}})
        record.setdefault("views", {})[resolved_id] = item
        record["last_view"] = item
        if activate:
            record["active"] = item
            if item.get("viewer_config"):
                record["viewer_config"] = item["viewer_config"]
            else:
                record.pop("viewer_config", None)
        atomic_write_json(project_record(token), record)
    return item


def open_view(
    root: Path,
    view_id: str,
    open_browser,
    *,
    launch_browser: bool = True,
    pinned: bool = False,
) -> dict:
    """Open or reuse the live loopback project viewer for a registered view."""
    root = Path(root).resolve()
    token = project_token(root)
    record = read_json(project_record(token), {})
    item = (record.get("views") or {}).get(view_id)
    if not item:
        raise ViewerUnavailable(f"Unknown canonical view '{view_id}'.")
    config = ensure_service()
    base_url = f"http://127.0.0.1:{config['port']}/projects/{token}/"
    pinned_url = f"{base_url}?view={view_id}"
    direct_url = f"{base_url}{item['artifact']}"
    use_pinned = bool(pinned or record.get("experimental_changes"))
    url = pinned_url if use_pinned else base_url
    opened = False
    reused = False
    if launch_browser:
        if use_pinned:
            opened = open_browser(url) is not False
        else:
            claim = request(config, "open", {"project": token})
            reused = bool(claim["reused"])
            if not reused:
                try:
                    opened = open_browser(url) is not False
                finally:
                    if not opened:
                        request(config, "release", {"project": token})
    return {
        "url": url,
        "canonical_url": url,
        "pinned_url": pinned_url,
        "direct_url": direct_url,
        "view_id": view_id,
        "kind": item.get("kind", "view"),
        "label": item.get("label"),
        "comments_enabled": True,
        "opened": opened,
        "reused": reused,
    }


def handoff_view(
    root: Path,
    html_path: Path,
    *,
    label: str,
    kind: str = "view",
    view_id: str | None = None,
    metadata: dict | None = None,
    open_browser: bool = True,
    pinned: bool = False,
) -> dict:
    """Best-effort canonical publish + live HTTP handoff for view/diff/parts."""
    from evolve.browser import open_browser as open_browser_tab

    try:
        item = publish_view(
            root,
            html_path,
            label=label,
            kind=kind,
            view_id=view_id,
            metadata=metadata,
            activate=not pinned,
        )
        return open_view(
            root,
            item["view_id"],
            open_browser_tab,
            launch_browser=open_browser,
            pinned=pinned,
        )
    except Exception as exc:
        return {
            "status": "unavailable",
            "opened": False,
            "reused": False,
            "comments_enabled": False,
            "message": f"Project viewer unavailable: {exc}",
        }


def open_project(root: Path, open_browser):
    token = project_token(Path(root))
    record = read_json(project_record(token), {})
    if (
        not record.get("latest")
        and not record.get("experimental_changes")
        and not record.get("views")
    ):
        raise ViewerUnavailable("No completed project viewer. Run a build with viewing enabled first.")
    config = ensure_service()
    claim = request(config, "open", {"project": token})
    url = f"http://127.0.0.1:{config['port']}/projects/{token}/"
    opened = False
    if not claim["reused"]:
        try:
            opened = open_browser(url) is not False
        finally:
            if not opened:
                request(config, "release", {"project": token})
    return {"url": url, "canonical_url": url, "latest_version": claim["version"],
            "comments_enabled": True, "opened": opened, "reused": claim["reused"]}


def set_viewer_config(root: Path, viewer_config: dict | None, *, clear: bool = False) -> dict | None:
    """Persist or clear the active declarative ViewerConfig for a project."""
    from evolve.viewer.config import make_config_nonce, normalize_viewer_config

    root = Path(root).resolve()
    token = project_token(root)
    normalized = None if clear or viewer_config is None else normalize_viewer_config(viewer_config)
    with locked():
        record = read_json(project_record(token), {})
        if (
            not record.get("latest")
            and not record.get("experimental_changes")
            and not record.get("views")
        ):
            raise ViewerUnavailable(
                "No completed project viewer. Run a build or 'evolve view <file>' first."
            )
        if clear or normalized is None:
            record.pop("viewer_config", None)
            record["viewer_config_reset_nonce"] = make_config_nonce()
        else:
            record["viewer_config"] = normalized
        atomic_write_json(project_record(token), record)
    return normalized


def configure_project(
    root: Path,
    viewer_config: dict | None,
    open_browser,
    *,
    launch_browser: bool = True,
    clear: bool = False,
) -> dict:
    """Apply declarative ViewerConfig to the live project viewer, reusing any open tab."""
    root = Path(root).resolve()
    applied = set_viewer_config(root, viewer_config, clear=clear)
    token = project_token(root)
    config = ensure_service()
    url = f"http://127.0.0.1:{config['port']}/projects/{token}/"
    opened = False
    reused = False
    if launch_browser:
        claim = request(config, "open", {"project": token})
        reused = bool(claim["reused"])
        if not reused:
            try:
                opened = open_browser(url) is not False
            finally:
                if not opened:
                    request(config, "release", {"project": token})
    return {
        "url": url,
        "canonical_url": url,
        "comments_enabled": True,
        "opened": opened,
        "reused": reused,
        "viewer_config": applied,
    }


# Said in the build result because agents act on it there far more than in the guide.
AFTER_HANDOFF = (
    "When you hand this model to the user: give them this url, then run "
    "`evolve review wait` as a background command and end your turn, so their "
    "comments and approval wake you. Skip it only if nobody will review."
)


def wait_command(root: Path) -> str:
    """The wait to run for this project. A part is named, so it works from any directory."""
    from evolve.library import parts_dir

    root = Path(root).resolve()
    if root.parent == parts_dir():
        return f"evolve review wait --part {shlex.quote(root.name)}"
    return "evolve review wait"


def after_handoff(root: Path) -> str:
    return AFTER_HANDOFF.replace("evolve review wait", wait_command(root))


def handoff(root: Path, version_dir: Path, *, open_view: bool):
    """Best effort at the CLI boundary; failures must not invalidate a CAD build."""
    import click
    from evolve.browser import open_browser as open_browser_tab
    ctx = click.get_current_context(silent=True)
    started_ns = ctx.meta.get("viewer_started_ns", time.time_ns()) if ctx else time.time_ns()
    try:
        if publish(root, version_dir, started_ns=started_ns) and open_view:
            return {**open_project(root, open_browser_tab), "after_handoff": after_handoff(root)}
    except Exception as exc:
        return {"status": "unavailable", "opened": False, "reused": False,
                "message": f"Project viewer unavailable: {exc}"}
    return None
