"""Loopback-only viewer process. Run via evolve.viewer.state.ensure_service()."""
from __future__ import annotations

import hashlib
import json
import re
import socketserver
import secrets
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

from evolve import __version__
from evolve.viewer import state as live
from evolve.versioning import atomic_write_json
from evolve.viewer.payload import MEDIA, compare, media, with_media_links
from evolve.viewer.revisions import list_revisions
from evolve.viewer.snapshot import built_file, read_payload
from evolve import library, reviews
from evolve.project import ProjectError


HTML = "text/html; charset=utf-8"
# One published view: a build, a retained revision, or an opened file.
VIEW_FILE = re.compile(
    r"(artifacts/\d+|views/[a-zA-Z0-9_-]{1,80}|revisions/r_[a-f0-9]{32}/[a-f0-9]{64})/([a-z-]+\.[a-z]+)"
)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, config):
        super().__init__(("127.0.0.1", config["port"]), Handler)
        self.secret = config["secret"]
        self.instance = secrets.token_hex(16)
        # Short-lived leases survive ordinary service restarts, so an open
        # command need not race an existing tab's first reconnecting heartbeat.
        self.clients = live.read_json(live.runtime_dir() / "clients.json", {})
        self.claims = {}
        self.guard = threading.Lock()

    def persist_clients(self):
        now = time.time()
        self.clients = {
            token: {client: seen for client, seen in clients.items() if 0 <= now - seen < 90}
            for token, clients in self.clients.items()
        }
        self.clients = {token: clients for token, clients in self.clients.items() if clients}
        atomic_write_json(live.runtime_dir() / "clients.json", self.clients)

    def server_bind(self):
        # HTTPServer also looks up this computer's network name, which can take
        # longer on a Mac than a caller waits for the service. It is never used.
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address[:2]


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(5)

    def log_message(self, *args):
        pass  # URLs contain private project capabilities.

    def reply(self, status, body, kind="application/json"):
        data = json.dumps(body).encode() if kind == "application/json" else body
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(data)

    def allowed(self):
        origin = f"http://127.0.0.1:{self.server.server_port}"
        if (self.headers.get("Host") != origin.removeprefix("http://")
                or self.headers.get("Origin", origin) != origin
                or self.headers.get("Sec-Fetch-Site") == "cross-site"):
            self.reply(403, {"error": "Local same-origin requests only"})
            return False
        return True

    def admin(self):
        if self.headers.get("Authorization") != f"Bearer {self.server.secret}":
            self.reply(403, {"error": "Unauthorized"})
            return False
        return True

    def evict_project_clients(self, token):
        with self.server.guard:
            removed = self.server.clients.pop(token, None)
            self.server.claims.pop(token, None)
            if removed:
                self.server.persist_clients()

    def do_GET(self):
        if not self.allowed():
            return
        path = urlsplit(self.path).path
        if path in ("/favicon.svg", "/favicon.ico"):
            self.reply(200, built_file("favicon.svg").encode("utf-8"), "image/svg+xml")
            return
        if path == "/health":
            if self.admin():
                self.reply(200, {"protocol": live.PROTOCOL, "instance": self.server.instance,
                                 "version": __version__, "cad_loaded": "nanocct" in sys.modules})
            return
        if home := re.fullmatch(r"/home/([a-f0-9]{64})/(.*)", path):
            self.home_get(*home.groups())
            return
        match = re.fullmatch(r"/projects/([a-f0-9]{64})/(.*)", path)
        if not match:
            self.reply(404, {"error": "Unknown project"})
            return
        token, route = match.groups()
        try:
            record = live.read_json(live.project_record(token))
            if record and (Path(record["root"]).resolve() != Path(record["root"]) or not Path(record["root"]).is_dir()):
                self.evict_project_clients(token)
                self.reply(403, {"error": "Project path changed"})
                return
            if record is None:
                self.evict_project_clients(token)
                self.reply(404, {"error": "Unknown project"})
            elif route == "":
                self.reply(200, built_file("project.html").encode("utf-8"), HTML)
            elif route == "revisions":
                approved = {item["version"] for item in reviews.approvals(Path(record["root"]))}
                self.reply(200, {"revisions": list_revisions(record, approved)})
            elif route == "review/comments":
                root = self.review_root(token, record)
                if root is not None:
                    # Listening first: a wait that exits in between has already marked them seen.
                    listening = reviews.is_listening(root)
                    self.reply(200, {
                        "comments": reviews.with_seen(root, reviews.list_comments(root)),
                        "listening": listening,
                    })
            elif route == "state":
                query = parse_qs(urlsplit(self.path).query)
                client = query.get("client", [""])[0]
                view_id = query.get("view", [None])[0]
                version_param = query.get("version", [None])[0]
                revision = query.get("revision", [None])[0]
                # Only unpinned live-following tabs count as reusable clients for /open.
                # Pinned ?view=, ?version=, and ?revision= tabs stay fixed and must not
                # block new builds or views from opening a live-following tab.
                is_pinned = (
                    view_id is not None
                    or version_param is not None
                    or revision is not None
                )
                if not is_pinned and re.fullmatch(r"[a-zA-Z0-9-]{1,64}", client):
                    with self.server.guard:
                        now = time.time()
                        clients = self.server.clients.setdefault(token, {})
                        clients[client] = now
                        self.server.clients[token] = {key: seen for key, seen in clients.items() if now - seen < 90}
                        self.server.claims.pop(token, None)
                        self.server.persist_clients()
                project = {"project": Path(record["root"]).name, "building": live.building(record),
                           "active_view": active.get("label") if (active := record.get("active") or {}).get("view_id") else None}
                if view_id is not None:
                    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", view_id):
                        self.reply(400, {"error": "Invalid canonical view id"})
                        return
                    view_item = (record.get("views") or {}).get(view_id)
                    if view_item is None:
                        self.reply(404, {"error": "Unknown viewer"})
                        return
                    self.reply(200, {
                        **project,
                        "latest": view_item,
                        "pinned_view": view_item,
                        "viewer_config": view_item.get("viewer_config"),
                        "latest_build": record.get("latest"),
                        "attempt": record.get("attempt"),
                    })
                    return
                if version_param is not None:
                    if not re.fullmatch(r"\d+", version_param):
                        self.reply(400, {"error": "Invalid version number"})
                        return
                    if version_param not in (record.get("versions") or {}):
                        self.reply(404, {"error": "Unknown viewer"})
                        return
                    label = (record.get("version_labels") or {}).get(version_param)
                    if not label and (record.get("latest") or {}).get("version") == int(version_param):
                        label = record["latest"].get("label")
                    version_item = {
                        "version": int(version_param),
                        "label": label or f"v{version_param}",
                        "artifact": f"artifacts/{version_param}/viewer.html",
                    }
                    self.reply(200, {
                        **project,
                        "latest": version_item,
                        "pinned_version": version_item,
                        "latest_build": record.get("latest"),
                        "attempt": record.get("attempt"),
                    })
                    return
                latest_item = record.get("active") or record.get("latest") or record.get("last_view")
                result = {
                    **project,
                    "latest": latest_item,
                    "viewer_config": record.get("viewer_config"),
                    "viewer_config_reset_nonce": record.get("viewer_config_reset_nonce"),
                    "latest_build": record.get("latest"),
                    "attempt": record.get("attempt"),
                }
                if record.get("experimental_changes") or (revision and record.get("working_snapshots")):
                    from evolve.viewer.working import state
                    if revision is not None and not re.fullmatch(r"r_[a-f0-9]{32}", revision):
                        self.reply(400, {"error": "Use an exact retained revision ID for a pin"})
                        return
                    result.update(state(record["root"], record, revision))
                    if revision is not None:
                        result["viewer_config"] = (record.get("revision_viewer_configs") or {}).get(revision)
                self.reply(200, result)
            elif record.get("working_snapshots") and re.fullmatch(r"evidence/r_[a-f0-9]{32}\.json", route):
                from evolve.viewer.working import evidence
                self.reply(200, evidence(record["root"], route[9:-5]))
            elif (match := re.fullmatch(r"artifacts/(\d+)/model\.step", route)):
                self.reply_step(record, match[1])
            elif (match := VIEW_FILE.fullmatch(route)):
                self.reply_view_file(record, *match.groups())
            else:
                self.reply(404, {"error": "Unknown viewer"})
        except (OSError, ValueError, RuntimeError, ProjectError):
            self.reply(503, {"error": "Viewer artifact unavailable; retry after rebuilding"})

    def home_allowed(self, token):
        if secrets.compare_digest(token, live.home_token()):
            return True
        self.reply(404, {"message": "Unknown page. Run evolve open for the current address."})
        return False

    def home_get(self, token, route):
        if not self.home_allowed(token):
            return
        try:
            if route == "":
                self.reply(200, built_file("home.html").encode("utf-8"), HTML)
            elif route == "parts":
                self.reply(200, {"folder": str(library.parts_dir()), "parts": library.list_parts()})
            elif route.startswith("preview/"):
                picture = library.preview_path(library.part_path(unquote(route[8:])))
                if picture is None:
                    self.reply(404, {"message": "No picture yet"})
                else:
                    self.reply(200, picture.read_bytes(), "image/png")
            else:
                self.reply(404, {"message": "Unknown page"})
        except ProjectError as exc:
            self.reply(400, {"message": str(exc)})
        except (OSError, ValueError, RuntimeError):
            self.reply(503, {"message": "Parts unavailable; retry shortly"})

    def home_post(self, token, route):
        """Create a part, or give one a workbench page. Neither runs model code."""
        if not self.home_allowed(token):
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 4096:
                raise ValueError("Request is too large or empty")
            payload = json.loads(self.rfile.read(length))
            if not isinstance(payload, dict):
                raise ValueError("Request must be an object")
            if route == "parts":
                self.reply(201, library.create_part(payload.get("name")))
            elif route == "open":
                root = library.part_path(payload.get("name"))
                project = live.register_part(root, library.versions_built(root))
                self.reply(200, {"url": f"/projects/{project}/"})
            else:
                self.reply(404, {"message": "Unknown operation"})
        except ProjectError as exc:
            self.reply(400, {"message": str(exc)})
        except (ValueError, TypeError) as exc:
            self.reply(400, {"message": str(exc)})
        except (OSError, RuntimeError):
            self.reply(503, {"message": "Parts unavailable; retry shortly"})

    def reply_view_file(self, record, view, name):
        """Serve a view's page, its data, or one of its models and pictures."""
        data = self.read_snapshot(record, view)
        if data is None:
            return
        if name == "snapshot.html":
            self.reply(200, data, HTML)
            return
        payload = read_payload(data.decode("utf-8"))
        if name == "viewer.html":
            # A snapshot from an earlier release carries its own page.
            page = built_file(name).encode("utf-8") if payload else data
            self.reply(200, page, HTML)
        elif payload and name == "data.json":
            against = parse_qs(urlsplit(self.path).query).get("against", [None])[0]
            if against is None:
                self.reply(200, with_media_links(payload))
            else:
                self.reply_comparison(record, view, payload, against)
        elif payload and name in MEDIA and (found := media(payload, name)):
            self.reply(200, *found)
        else:
            self.reply(404, {"error": "Unknown viewer"})

    def reply_step(self, record, version):
        """Serve the STEP file delivered with a registered build."""
        source = (record.get("versions") or {}).get(version)
        root, file = Path(record["root"]), Path(source or "missing").parent / "output.step"
        if source is None or not file.is_file():
            self.reply(404, {"error": "This version has no STEP file"})
        elif file.resolve() != file or file.parent.parent != root:
            self.reply(403, {"error": "Viewer path changed"})
        else:
            self.reply(200, file.read_bytes(), "model/step")

    def reply_comparison(self, record, view, payload, against):
        """Serve a build's data with another build in place of its predecessor."""
        kind, _, current = view.partition("/")
        if kind != "artifacts" or not re.fullmatch(r"\d+", against) or against == current:
            self.reply(400, {"error": "Compare one build with another"})
            return
        data = self.read_snapshot(record, f"artifacts/{against}")
        if data is None:
            return
        previous = read_payload(data.decode("utf-8"))
        if previous is None:
            self.reply(404, {"error": "That version was built by an earlier release"})
            return
        metas = [live.read_json(Path(record["versions"][number]).parent / "meta.json", {})
                 for number in (current, against)]
        self.reply(200, compare(payload, previous, int(current), int(against), metas))

    def read_snapshot(self, record, view):
        """Return a registered snapshot's bytes; otherwise reply and return None.

        Serve only this exact registered file; never source, metadata,
        directory listings, or redirected symlinks.
        """
        kind, _, view_id = view.partition("/")
        root = Path(record["root"])
        if kind == "revisions":
            item = (record.get("revision_artifacts") or {}).get(f"{view}/viewer.html")
            if item is None:
                self.reply(404, {"error": "Unknown viewer"})
                return None
            from evolve.viewer.working import artifact
            return artifact(root, item)
        if kind == "views":
            item = (record.get("views") or {}).get(view_id)
            if item is None:
                self.reply(404, {"error": "Unknown viewer"})
                return None
            views_dir = root / ".evolve" / "views"
            file = root / item["html"]
            if any(path.resolve() != path for path in (root, views_dir.parent, views_dir, file)) \
                    or not file.is_relative_to(views_dir):
                self.reply(403, {"error": "Viewer path changed"})
                return None
            data = file.read_bytes()
            if hashlib.sha256(data).hexdigest() != item["sha256"]:
                self.reply(503, {"error": "Viewer artifact changed; reopen the view"})
                return None
            return data
        source = (record.get("versions") or {}).get(view_id)
        if source is None:
            self.reply(404, {"error": "Unknown viewer"})
            return None
        file = Path(source)
        if file.resolve() != file or file.parent.parent != root or root.resolve() != root:
            self.reply(403, {"error": "Viewer path changed"})
            return None
        return file.read_bytes()

    def do_POST(self):
        if not self.allowed():
            return
        if home := re.fullmatch(r"/home/([a-f0-9]{64})/(.*)", urlsplit(self.path).path):
            self.home_post(*home.groups())
            return
        review = re.fullmatch(r"/projects/([a-f0-9]{64})/review/(.*)", urlsplit(self.path).path)
        if review:
            self.review_post(*review.groups())
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 <= length <= 4096:
                raise ValueError()
            payload = json.loads(self.rfile.read(length))
            route = urlsplit(self.path).path
            leaving = re.fullmatch(r"/projects/([a-f0-9]{64})/leave", route)
            if leaving:
                client = payload.get("client", "")
                if not isinstance(client, str):
                    raise ValueError()
                with self.server.guard:
                    self.server.clients.get(leaving[1], {}).pop(client, None)
                    self.server.persist_clients()
                self.reply(200, {"status": "disconnected"})
                return
            if not self.admin():
                return
            if route == "/stop":
                self.reply(200, {"status": "stopping"})
                threading.Thread(target=self.server.shutdown, daemon=True).start()
                return
            token = payload.get("project", "")
            if not re.fullmatch(r"[a-f0-9]{64}", token):
                raise ValueError()
            record = live.read_json(live.project_record(token), {})
            if not record.get("latest") and not record.get("experimental_changes") and not record.get("views"):
                self.reply(404, {"error": "Unknown project"})
                return
            with self.server.guard:
                now = time.monotonic()
                if route == "/open":
                    reused = (any(0 <= time.time() - seen < 90 for seen in self.server.clients.get(token, {}).values())
                              or now - self.server.claims.get(token, float('-inf')) < 5)
                    if not reused:
                        self.server.claims[token] = now
                    self.reply(200, {"reused": reused, "version": (record.get("latest") or {}).get("version")})
                elif route == "/release":
                    self.server.claims.pop(token, None)
                    self.reply(200, {"status": "released"})
                else:
                    self.reply(404, {"error": "Unknown operation"})
        except (ValueError, TypeError, AttributeError):
            self.reply(400, {"error": "Invalid request"})

    def review_root(self, token, record):
        # A project capability grants access only to that project's reviews.
        if not secrets.compare_digest(self.headers.get("X-Evolve-Review-Token", ""), token):
            self.reply(403, {"message": "Invalid review capability"})
            return None
        if not record:
            self.reply(404, {"message": "Unknown project"})
            return None
        root = Path(record["root"])
        if root.resolve() != root or not root.is_dir():
            self.reply(403, {"message": "Project path changed"})
            return None
        for path in (
            root / ".evolve", root / ".evolve/reviews",
            root / ".evolve/reviews/comments.json",
            root / ".evolve/reviews/screenshots", root / ".evolve/reviews-write.lock",
                root / ".evolve/review-listener",
        ):
            if path.resolve() != path:
                self.reply(403, {"message": "Review path changed"})
                return None
        return root

    def review_post(self, token, route):
        try:
            root = self.review_root(token, live.read_json(live.project_record(token)))
            if root is None:
                return
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 2_000_000:
                raise ValueError("Review request is too large or empty")
            payload = json.loads(self.rfile.read(length))
            if not isinstance(payload, dict):
                raise ValueError("Review request must be an object")
            if route == "comments":
                comment = reviews.create_comment(
                    root, payload, status="open" if payload.get("send") is True else "draft"
                )
                self.reply(201, {"comment": comment})
                return
            if route == "approve":
                version, approved = payload.get("version"), payload.get("approved")
                record = live.read_json(live.project_record(token)) or {}
                if str(version) not in (record.get("versions") or {}) or not isinstance(approved, bool):
                    raise ValueError("Approve or withdraw one published version")
                self.reply(200, {"approvals": reviews.set_approval(root, int(version), approved)})
                return
            if route == "submit":
                self.reply(200, reviews.submit_drafts(root, payload.get("comment_ids")))
                return
            match = re.fullmatch(r"comments/(C\d+)/(update|delete|reply|resolve|reopen)", route)
            if not match:
                self.reply(404, {"message": "Unknown review operation"})
                return
            comment_id, action = match.groups()
            if action == "update":
                comment = reviews.update_draft_comment(root, comment_id, payload)
            elif action == "delete":
                comment = reviews.delete_draft_comment(root, comment_id)
            elif action == "reply":
                comment = reviews.reply_to_comment(root, comment_id, payload.get("message", ""), actor="human")
            else:
                comment = reviews.transition_comment(root, comment_id, action, actor="human", message=payload.get("message"))
            self.reply(200, {"comment": comment})
        except KeyError:
            self.reply(404, {"message": "Comment not found"})
        except ValueError as exc:
            self.reply(400, {"message": str(exc)})
        except TypeError:
            self.reply(400, {"message": "Invalid comment request"})
        except OSError:
            self.reply(503, {"message": "Review unavailable; retry shortly"})


def main():
    # An OS lock is held for the process lifetime, including socket shutdown.
    with live.locked("service"):
        config = live.configuration()
        with Server(config) as server:
            config["port"] = server.server_port
            with live.locked():
                atomic_write_json(live.runtime_dir() / "config.json", config)
            server.serve_forever(poll_interval=0.1)


if __name__ == "__main__":
    main()
