"""Threaded static HTTP server for Layer 3 Playwright tests.

Supports root `/` AND GitHub Pages subpath `--mount-prefix /zelda-blood`
(returning HTTP 301 for `/zelda-blood` -> `/zelda-blood/` and strict HTTP 404
for any request outside the mounted prefix), explicit MIME types
(`application/wasm`, `text/javascript; charset=utf-8`, `application/manifest+json`),
`Cache-Control: no-store`, zero COOP/COEP headers, optional `override_wasm_mime`
for fallback testing, and fail-loud preflight checks on missing `index.html` or
`zelda.wasm`.
"""

from __future__ import annotations

import http.server
import posixpath
import threading
import urllib.parse
from pathlib import Path
from typing import Any

EXPLICIT_MIME_MAP: dict[str, str] = {
    ".wasm": "application/wasm",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".webmanifest": "application/manifest+json",
    ".json": "application/json; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".zsave": "application/octet-stream",
}


def validate_web_dir(web_dir: Path, require_wasm: bool = True) -> None:
    """Fail loudly if required static web artifacts are missing or malformed."""
    if not web_dir.is_dir():
        raise FileNotFoundError(f"[FAIL-LOUD] Missing required Web directory: {web_dir}")
    index_path = web_dir / "index.html"
    if not index_path.is_file() or index_path.stat().st_size == 0:
        raise FileNotFoundError(f"[FAIL-LOUD] Missing required Web artifact: {index_path}")
    if require_wasm:
        wasm_path = web_dir / "zelda.wasm"
        if not wasm_path.is_file() or wasm_path.stat().st_size < 8:
            raise FileNotFoundError(f"[FAIL-LOUD] Missing required WASM artifact: {wasm_path}")
        with wasm_path.open("rb") as fh:
            magic = fh.read(4)
        if magic != b"\x00asm":
            raise ValueError(
                f"[FAIL-LOUD] Invalid WASM magic in {wasm_path}: expected \\x00asm, got {magic!r}"
            )


class _ReusableThreadingHTTPServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


class StaticWebServer:
    """Context-managed static HTTP server bound to 127.0.0.1:0."""

    def __init__(
        self,
        web_dir: Path | str,
        mount_prefix: str = "",
        require_wasm: bool = True,
        override_wasm_mime: str | None = None,
    ) -> None:
        self.web_dir = Path(web_dir).resolve()
        self.require_wasm = require_wasm
        self.override_wasm_mime = override_wasm_mime
        norm = mount_prefix.strip("/")
        self.mount_prefix = f"/{norm}" if norm else ""
        self._lock = threading.Lock()
        self.request_log: list[dict[str, Any]] = []
        self.out_of_prefix_requests: list[str] = []
        self._httpd: _ReusableThreadingHTTPServer | None = None
        self._thread: threading.Thread | None = None
        self.port: int = 0

    @property
    def origin(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    @property
    def base_url(self) -> str:
        if self.mount_prefix:
            return f"{self.origin}{self.mount_prefix}/"
        return f"{self.origin}/"

    @property
    def bare_prefix_url(self) -> str:
        if self.mount_prefix:
            return f"{self.origin}{self.mount_prefix}"
        return f"{self.origin}/"

    def _record(self, method: str, raw_path: str, status: int, content_type: str, in_prefix: bool) -> None:
        with self._lock:
            self.request_log.append(
                {
                    "method": method,
                    "path": raw_path,
                    "status": status,
                    "content_type": content_type,
                    "in_prefix": in_prefix,
                }
            )
            if not in_prefix:
                self.out_of_prefix_requests.append(raw_path)

    def clear_logs(self) -> None:
        with self._lock:
            self.request_log.clear()
            self.out_of_prefix_requests.clear()

    def _make_handler(self):
        server_ref = self
        web_dir_str = str(self.web_dir)
        mount_prefix = self.mount_prefix
        override_wasm_mime = self.override_wasm_mime

        class Handler(http.server.SimpleHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def __init__(self, *args, **kwargs):
                self._req_in_prefix = True
                self._sent_status = 200
                self._sent_ctype = ""
                super().__init__(*args, directory=web_dir_str, **kwargs)

            def log_message(self, format: str, *args) -> None:  # noqa: A002
                return

            def guess_type(self, path: str) -> str:
                ext = posixpath.splitext(path)[1].lower()
                if ext == ".wasm" and override_wasm_mime:
                    return override_wasm_mime
                if ext in EXPLICIT_MIME_MAP:
                    return EXPLICIT_MIME_MAP[ext]
                return super().guess_type(path)

            def send_response(self, code: int, message: str | None = None) -> None:
                self._sent_status = code
                super().send_response(code, message)

            def send_header(self, keyword: str, value: str) -> None:
                # Explicitly refuse accidental COOP/COEP emission so GitHub Pages parity holds.
                low = keyword.lower()
                if low in ("cross-origin-opener-policy", "cross-origin-embedder-policy"):
                    return
                if low == "content-type":
                    self._sent_ctype = value
                super().send_header(keyword, value)

            def end_headers(self) -> None:
                super().send_header("Cache-Control", "no-store")
                super().end_headers()

            def _handle_prefix_routing(self, method: str) -> bool:
                parsed = urllib.parse.urlsplit(self.path)
                req_path = parsed.path
                if not mount_prefix:
                    self._req_in_prefix = True
                    return True
                if req_path == mount_prefix:
                    self._req_in_prefix = True
                    target = f"{mount_prefix}/"
                    if parsed.query:
                        target += f"?{parsed.query}"
                    self.send_response(301)
                    self.send_header("Location", target)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    server_ref._record(method, self.path, 301, "", True)
                    return False
                prefix_slash = f"{mount_prefix}/"
                if req_path.startswith(prefix_slash):
                    self._req_in_prefix = True
                    stripped = req_path[len(mount_prefix):]
                    self.path = stripped + (f"?{parsed.query}" if parsed.query else "")
                    return True
                # Out-of-prefix request: strict 404 (catches root-absolute /zelda.wasm bugs!).
                self._req_in_prefix = False
                body = f"404 Not Found (outside mount prefix {mount_prefix}): {req_path}\n".encode("utf-8")
                self.send_response(404)
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                if method != "HEAD":
                    self.wfile.write(body)
                server_ref._record(method, self.path, 404, "text/plain; charset=utf-8", False)
                return False

            def do_GET(self) -> None:  # noqa: N802
                raw = self.path
                if not self._handle_prefix_routing("GET"):
                    return
                super().do_GET()
                server_ref._record("GET", raw, self._sent_status, self._sent_ctype, self._req_in_prefix)

            def do_HEAD(self) -> None:  # noqa: N802
                raw = self.path
                if not self._handle_prefix_routing("HEAD"):
                    return
                super().do_HEAD()
                server_ref._record("HEAD", raw, self._sent_status, self._sent_ctype, self._req_in_prefix)

        return Handler

    def start(self) -> "StaticWebServer":
        validate_web_dir(self.web_dir, require_wasm=self.require_wasm)
        self._httpd = _ReusableThreadingHTTPServer(("127.0.0.1", 0), self._make_handler())
        self.port = int(self._httpd.server_address[1])
        self._thread = threading.Thread(
            target=self._httpd.serve_forever,
            kwargs={"poll_interval": 0.05},
            daemon=True,
        )
        self._thread.start()
        return self

    def stop(self) -> None:
        if self._httpd is not None:
            self._httpd.shutdown()
            self._httpd.server_close()
            self._httpd = None
        if self._thread is not None:
            self._thread.join(timeout=5.0)
            self._thread = None

    def __enter__(self) -> "StaticWebServer":
        return self.start()

    def __exit__(self, exc_type, exc, tb) -> None:
        self.stop()
