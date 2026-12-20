"""Private-network inference companion. Only the service token grants API access."""
import argparse
import hmac
import json
import logging
from logging.handlers import RotatingFileHandler
import os
from pathlib import Path
import re
import secrets
import socket
import sys
import threading
import time
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from engine import Engine
from standby import Standby
from speech import Speech, LANGUAGES, MODEL, parse_options
from tasks import MODES, Tasks, Problem, MAX_UPLOAD, MAX_RESULTS, TTL, log

ROOT = Path(__file__).resolve().parent
KEY = r"[A-Za-z0-9_-]{1,80}"


def encode(obj):
    return json.dumps(obj, separators=(",", ":")).encode()


class Server(ThreadingHTTPServer):
    daemon_threads = False
    allow_reuse_address = False

    def __init__(self, address, engine, token, password):
        if address[0] != "127.0.0.1" and not token:
            raise ValueError("Set AUDIO_ANALYSIS_TOKEN before listening on the network")
        if not password or password == token:
            raise ValueError("Use a separate admin password")
        self.token, self.password = token, password
        self.jobs = Tasks(engine)
        self.sessions = {}
        self.failures = []
        super().__init__(address, Handler)

    def server_bind(self):
        if os.name == "nt":
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()

    def service_actions(self):
        stop = getattr(self, "stop_file", None)
        if stop and stop.is_file():
            stop.unlink()
            self.stop_file = None
            threading.Thread(target=self.shutdown).start()
        with self.jobs.lock:
            self.jobs.prune()

    def handle_error(self, request, client_address):
        log.warning("Request interrupted")


class Handler(BaseHTTPRequestHandler):
    timeout = 60
    server_version = "Inference"
    sys_version = ""

    def log_message(self, *args):
        pass  # Never log request paths, headers or user input.

    def send_error(self, code, *args):
        self.reply(code, {"error": "bad_request"})

    def headers_for(self, status, mime, size=None, cookie=None):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
        if size is not None:
            self.send_header("Content-Length", str(size))
        if cookie:
            self.send_header("Set-Cookie", cookie + "; HttpOnly; SameSite=Strict; Path=/")
        if self.path == "/health" and status == 200:
            if self.server.jobs.audio_groups and self.server.token:
                self.send_header("X-Audio-Groups", "1")
            self.send_header("X-Audio-Device", self.server.jobs.engine.device)
        self.end_headers()

    def reply(self, status, value, mime="application/json", cookie=None):
        body = value if isinstance(value, bytes) else encode(value)
        self.headers_for(status, mime, len(body), cookie)
        self.wfile.write(body)

    def read_body(self, limit):
        size = self.headers.get("Content-Length", "")
        if ("Transfer-Encoding" in self.headers or len(self.headers.get_all("Content-Length", [])) != 1
                or not re.fullmatch(r"[0-9]{1,9}", size) or not 0 < int(size) <= limit):
            raise Problem(413, "invalid_size")
        body = self.rfile.read(int(size))
        if len(body) != int(size):
            raise Problem(400, "incomplete_upload")
        return body

    def dispatch(self):
        try:
            self.route()
        except Problem as problem:
            self.reply(problem.status, {"error": problem.code})
        except (ConnectionError, TimeoutError):
            pass

    do_GET = do_POST = do_DELETE = dispatch

    def route(self):
        path, method, jobs = self.path, self.command, self.server.jobs
        assets = {"/": ("index.html", "text/html; charset=utf-8"),
                  "/favicon.svg": ("favicon.svg", "image/svg+xml"),
                  "/ui.js": ("ui.js", "text/javascript"), "/ui.css": ("ui.css", "text/css")}
        if method == "GET" and path in assets:
            name, mime = assets[path]
            return self.reply(200, (ROOT / name).read_bytes(), mime)
        if path.startswith("/admin/"):
            return self.admin()
        token = self.server.token
        legacy = path in ("/health", "/diarize")
        if not legacy and not token:
            raise Problem(403, "token_required")
        if token and not hmac.compare_digest(self.headers.get("Authorization", "").encode(),
                                             ("Bearer " + token).encode()):
            raise Problem(401, "unauthorized")
        if method == "GET" and path == "/health":
            if jobs.engine.error:
                raise Problem(503, jobs.engine.error)
            return self.reply(200, b"ready", "text/plain")
        if method == "GET" and path == "/v1/capabilities":
            return self.reply(200, self.capabilities())
        if method == "DELETE" and re.fullmatch("/v1/groups/" + KEY, path):
            jobs.release_group(path.split("/")[-1])
            return self.reply(200, {"released": True})
        if method == "POST" and path in ("/diarize", "/v1/tasks"):
            return self.submit(legacy)
        match = re.fullmatch(r"/v1/tasks/(" + KEY + ")", path)
        if match and method in ("GET", "DELETE"):
            key = match[1]
            with jobs.lock:
                task = jobs.lookup(key)
                if task.legacy:
                    raise Problem(404, "unknown_task")
                if method == "DELETE":
                    body = encode(jobs.cancel(key))
                else:
                    task.heartbeat = time.monotonic()
                    body = encode(task.view())
                    if task.result:
                        field = b',"segments":' if task.operation == "transcribe" else b',"turns":'
                        body = body[:-1] + field + task.result + b'}'
            return self.reply(200, body)
        raise Problem(404, "unknown_route")

    def capabilities(self):
        jobs = self.server.jobs
        engine = jobs.engine
        speech = self.server.jobs.speech
        operations = ["diarize"]
        info = None
        if speech:
            info = dict(model=getattr(speech, "name", MODEL), revision=speech.revision, language="ja",
                        languages=list(speech.languages) if isinstance(speech, Speech) else list(LANGUAGES),
                        vocabulary=speech.vocabulary if isinstance(speech, Speech) else True,
                        loaded=speech.model is not None, error=speech.error or engine.error)
            if not info["error"]:
                operations.append("transcribe")
        return dict(version=1, operations=operations, speech=info, model="Community-1",
                    switching=jobs.standby.state if jobs.managed else None,
                    speechGroups=jobs.managed, audioGroups=jobs.audio_groups,
                    memoryMode=jobs.mode, effectiveMode=jobs.effective, modeReason=jobs.reason,
                    modeEditable=bool(jobs.mode_file), reserved=bool(jobs.group),
                    recoveryPending=bool(jobs.standby and jobs.standby.state == "Recovery needed"),
                    engine=engine.version, device=engine.device, error=engine.error,
                    loaded=engine.error is None and engine.model is not None, memory=engine.memory(),
                    uploadBytes=MAX_UPLOAD, retentionSeconds=TTL, maxResults=MAX_RESULTS)

    def submit(self, legacy):
        jobs = self.server.jobs
        key = secrets.token_hex(16) if legacy else self.headers.get("X-Task-Id", "")
        label = self.headers.get("X-Episode", "Subtitle request" if legacy else key)
        if not re.fullmatch(KEY, key) or not re.fullmatch(r"[ -~]{1,100}", label):
            raise Problem(400, "invalid_task")
        operation = self.headers.get("X-Operation", "diarize")
        group = self.headers.get("X-Speech-Group", "")
        if group and (legacy or not jobs.managed or not re.fullmatch(KEY, group)
                      or (operation != "transcribe" and not jobs.audio_groups)):
            raise Problem(400, "invalid_group")
        offset = 0
        if operation == "transcribe" and not legacy and jobs.speech:
            if jobs.speech.error:
                raise Problem(503, jobs.speech.error)
            if self.headers.get("X-ASR-Revision") != jobs.speech.revision:
                raise Problem(409, "revision_mismatch")
            if self.headers.get("X-ASR-Model", MODEL) != getattr(jobs.speech, "name", MODEL):
                raise Problem(409, "model_mismatch")
            size = self.headers.get("X-Options-Bytes", "")
            if not re.fullmatch(r"[1-9][0-9]{0,5}", size) or int(size) > 131072:
                raise Problem(400, "invalid_options")
            offset = int(size)
        elif operation != "diarize":
            raise Problem(422, "unsupported_capability")
        if not jobs.upload.acquire(False):
            raise Problem(503 if legacy else 409, "busy")
        try:
            with jobs.lock:
                if jobs.active and (legacy or key not in jobs.records):
                    raise Problem(503 if legacy else 409, "busy")
            data = self.read_body(MAX_UPLOAD)
            try:
                options = parse_options(data[:offset]) if offset else None
                if options and isinstance(jobs.speech, Speech) and options["language"] not in jobs.speech.languages:
                    raise Problem(422, "unsupported_language")
            except (ValueError, RecursionError):
                raise Problem(400, "invalid_options") from None
            task = jobs.submit(key, label, data, legacy, options, offset, group)
        finally:
            jobs.upload.release()
        if not legacy:
            with jobs.lock:
                snapshot = task.view()
            return self.reply(202 if snapshot["state"] in ("running", "cancelling") else 200, snapshot)
        last = None

        def heartbeat():
            nonlocal last
            if last is None:
                self.headers_for(200, "application/json")
            if last is None or time.monotonic() - last >= 10:
                last = time.monotonic()
                self.wfile.write(b" ")

        jobs.execute(task, data, heartbeat)
        if last is None:
            raise Problem(422 if task.error == "invalid_audio" else 503, task.error or task.state)
        if task.result:
            self.wfile.write(b'{"turns":' + task.result + b'}')
        else:
            self.wfile.write(encode({"error": task.error or task.state}))

    def admin(self):
        server, jobs = self.server, self.server.jobs
        method, path = self.command, self.path
        if method != "GET":
            host = self.headers.get("Host", "")
            if not host or self.headers.get("Origin") not in ("http://" + host, "https://" + host):
                raise Problem(403, "invalid_origin")
        now = time.monotonic()
        if method == "POST" and path == "/admin/login":
            if self.headers.get("X-Inference-UI") != "1":
                raise Problem(403, "invalid_origin")
            password = self.read_body(512)
            with jobs.lock:
                server.failures = [t for t in server.failures if now - t < 60]
                if len(server.failures) >= 8:
                    raise Problem(429, "try_later")
                if not hmac.compare_digest(password, server.password.encode()):
                    server.failures.append(now)
                    raise Problem(401, "unauthorized")
                sid = secrets.token_hex(32)
                server.sessions[sid] = (now + 28800, secrets.token_hex(24))
                if len(server.sessions) > 8:
                    del server.sessions[next(iter(server.sessions))]
            return self.reply(200, {}, cookie="inference=" + sid)
        cookies = SimpleCookie(self.headers.get("Cookie", ""))
        sid = cookies["inference"].value if "inference" in cookies else ""
        mode = self.read_body(32).decode("ascii", "replace") if method == "POST" and path == "/admin/memory" else None
        with jobs.lock:
            expires, csrf = server.sessions.get(sid, (0, ""))
            if expires <= now:
                raise Problem(401, "unauthorized")
            if method != "GET" and not hmac.compare_digest(
                    self.headers.get("X-CSRF", "").encode(), csrf.encode()):
                raise Problem(403, "invalid_csrf")
            if method == "GET" and path == "/admin/status":
                result = dict(csrf=csrf, active=jobs.active.view() if jobs.active else None,
                              history=list(reversed(jobs.history)))
            elif mode is not None:
                jobs.configure(mode, save=True)
                result = {}
            elif method == "POST" and path == "/admin/logout":
                del server.sessions[sid]
                result = {}
            elif method == "DELETE" and re.fullmatch("/admin/tasks/" + KEY, path):
                result = jobs.cancel(path.split("/")[-1])
            else:
                raise Problem(404, "unknown_route")
        if method == "GET":
            result["service"] = self.capabilities()
        self.reply(200, result, cookie="inference=; Max-Age=0" if path == "/admin/logout" else None)


def main(base=ROOT):
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=5761)
    parser.add_argument("--device", choices=["cpu", "cuda"], default="cpu")
    parser.add_argument("--model", type=Path, default=base / "model")
    parser.add_argument("--asr-model", type=Path)
    parser.add_argument("--memory-mode", choices=MODES)
    parser.add_argument("--polystrata-model")
    parser.add_argument("--polystrata-port", type=int, default=8780)
    parser.add_argument("--asr-revision")
    parser.add_argument("--config", type=Path, default=base)
    args = parser.parse_args()
    if args.polystrata_model and (args.device != "cuda" or not 1 <= args.polystrata_port <= 65535):
        parser.error("PolyStrata control needs CUDA and a valid local port")
    args.config.mkdir(parents=True, exist_ok=True)

    mode_file = args.config / "memory-mode.txt"
    override = args.memory_mode or os.getenv("INFERENCE_MEMORY_MODE")
    # Only initialize a new local managed installation. Preserve pre-mode launchers.
    new_managed = args.polystrata_model and not any((args.config / name).exists() for name in
                                                   ("progress.log", "admin.token", "restore-polystrata.json"))
    if new_managed and not override and not mode_file.exists():
        mode_file.write_text("automatic", encoding="ascii")
    mode = override or (mode_file.read_text().strip() if mode_file.exists() else "performance")
    if mode not in MODES:
        parser.error("Unknown memory mode")
    if (args.config / "restore-polystrata.json").exists() and (not args.polystrata_model or mode == "external"):
        parser.error("Restart with the original local profile and managed mode to complete recovery")

    def secret(name, variable):
        path = args.config / name
        return os.getenv(variable) or (path.read_text(encoding="utf-8-sig").strip() if path.exists() else "")

    token = secret("service.token", "AUDIO_ANALYSIS_TOKEN")
    password = secret("admin.token", "INFERENCE_ADMIN_PASSWORD")
    if not password:
        if (args.config / "admin.token").exists():
            parser.error("The dashboard password file is empty")
        password = secrets.token_urlsafe(24)
        with open(args.config / "admin.token", "x", opener=lambda p, f: os.open(p, f, 0o600)) as f:
            f.write(password)
    log.setLevel(logging.INFO)
    logging.basicConfig(level=logging.WARNING, format="%(asctime)s  %(message)s",
                        handlers=[logging.StreamHandler(sys.stdout), RotatingFileHandler(
                            args.config / "progress.log", maxBytes=2_000_000, backupCount=3)])
    try:
        server = Server((args.host, args.port), None, token, password)
    except (ValueError, OSError) as exc:
        parser.error(str(exc))
    try:
        server.stop_file = args.config / "stop.request"
        server.stop_file.unlink(missing_ok=True)
        server.jobs.mode_file = None if override else mode_file
        server.jobs.configure(mode)
        if args.polystrata_model:
            server.jobs.standby = Standby(args.config, args.polystrata_port, args.polystrata_model)
            try:
                server.jobs.standby.recover()
            except Exception:
                log.error("PolyStrata recovery pending. Will retry before audio analysis.")
        log.info("Preparing Community-1 on %s (%s)", args.device, mode)
        recovering = server.jobs.standby and server.jobs.standby.state == "Recovery needed"
        server.jobs.engine = Engine(args.model, args.device, eager=mode == "performance" and not recovering)
        if args.asr_model:
            server.jobs.speech = Speech(args.asr_model, args.device, args.asr_revision)
        if server.jobs.engine.error:
            log.warning("Analysis unavailable (%s). See Models in the dashboard.", server.jobs.engine.error)
        log.info("Listening on http://%s:%d (%s). Dashboard password in admin.token or environment.",
                 args.host, server.server_port, args.device)
        server.serve_forever()
    except KeyboardInterrupt:
        log.info("Stopping after active work finishes")
    finally:
        server.server_close()
        while server.jobs.active:
            time.sleep(.2)
        if server.jobs.group:
            try:
                server.jobs.release_group(server.jobs.group)
            except Problem:
                log.error("Recovery pending on restart")
        log.info("Service stopped")


if __name__ == "__main__":
    main()
