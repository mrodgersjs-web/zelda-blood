#!/usr/bin/env bash
set -euo pipefail

HOST="127.0.0.1"
PORT="8080"
PREFIX="/"

usage() {
  cat <<'EOF'
Usage: ./scripts/serve.sh [--host IP] [--port PORT] [--prefix PATH]

Serves /web as a static bundle with explicit MIME types (application/wasm,
application/manifest+json, text/javascript), Cache-Control: no-store,
X-Content-Type-Options: nosniff, and strict subpath isolation when --prefix
is non-root (301 on bare prefix, 404 outside prefix).

Options:
  --host IP       Bind address (default: 127.0.0.1; use 0.0.0.0 for LAN)
  --port PORT     TCP port, or 0 for ephemeral port (default: 8080)
  --prefix PATH   URL mount prefix (default: /; e.g. /zelda-blood)
  -h, --help      Show this help message and exit 0
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --host)
      [[ $# -ge 2 ]] || { echo "Error: --host requires a value" >&2; exit 2; }
      HOST="$2"
      shift 2
      ;;
    --port)
      [[ $# -ge 2 ]] || { echo "Error: --port requires a value" >&2; exit 2; }
      PORT="$2"
      shift 2
      ;;
    --prefix)
      [[ $# -ge 2 ]] || { echo "Error: --prefix requires a value" >&2; exit 2; }
      PREFIX="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Error: unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
WEB_ROOT="$(cd -- "${SCRIPT_DIR}/../web" && pwd)"

if [[ ! -d "${WEB_ROOT}" ]]; then
  echo "Error: web directory not found at ${WEB_ROOT}" >&2
  exit 1
fi

PYTHON_BIN="python3"
if ! command -v "${PYTHON_BIN}" >/dev/null 2>&1; then
  if [[ -x "/opt/pyenv/shims/python3" ]]; then
    PYTHON_BIN="/opt/pyenv/shims/python3"
  else
    echo "Error: python3 not found" >&2
    exit 1
  fi
fi

exec "${PYTHON_BIN}" - "${WEB_ROOT}" "${HOST}" "${PORT}" "${PREFIX}" <<'PY'
import http.server
import posixpath
import signal
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit

MIME_TYPES = {
    ".wasm": "application/wasm",
    ".webmanifest": "application/manifest+json",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".zsave": "application/json; charset=utf-8",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".txt": "text/plain; charset=utf-8",
}

web_root = Path(sys.argv[1]).resolve()
host = sys.argv[2]
try:
    port = int(sys.argv[3])
    if port < 0 or port > 65535:
        raise ValueError("port out of range")
except ValueError:
    print(f"Error: invalid --port value: {sys.argv[3]}", file=sys.stderr)
    sys.exit(2)

raw_prefix = sys.argv[4].strip()
if raw_prefix in ("", "/"):
    prefix_bare = ""
    prefix_slash = "/"
else:
    trimmed = raw_prefix.strip("/")
    prefix_bare = "/" + trimmed
    prefix_slash = prefix_bare + "/"


class SubpathStaticHandler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        # Keep stdout clean for readiness parsing; log requests to stderr.
        sys.stderr.write(f"[serve] {self.address_string()} - {fmt % args}\n")
        sys.stderr.flush()

    def _send_plain(self, status, text, extra_headers=None, send_body=True):
        body = text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        if send_body and body:
            self.wfile.write(body)

    def _handle(self, send_body):
        split = urlsplit(self.path)
        req_path = split.path
        query = split.query

        if prefix_bare != "":
            if req_path == prefix_bare:
                location = prefix_slash + (f"?{query}" if query else "")
                self._send_plain(
                    301,
                    f"Moved Permanently: {location}\n",
                    extra_headers={"Location": location},
                    send_body=send_body,
                )
                return
            if not req_path.startswith(prefix_slash):
                self._send_plain(404, "Not Found\n", send_body=send_body)
                return
            rel_url_path = req_path[len(prefix_slash):]
        else:
            rel_url_path = req_path.lstrip("/")

        decoded = unquote(rel_url_path)
        if "\x00" in decoded or "\\" in decoded:
            self._send_plain(404, "Not Found\n", send_body=send_body)
            return

        segments = [seg for seg in decoded.split("/") if seg]
        if any(seg in (".", "..") for seg in segments):
            self._send_plain(404, "Not Found\n", send_body=send_body)
            return

        rel_fs = posixpath.join(*segments) if segments else ""
        try:
            target = (web_root / rel_fs).resolve()
            if rel_fs and decoded.endswith("/") and not target.is_dir():
                self._send_plain(404, "Not Found\n", send_body=send_body)
                return
            if target.is_dir():
                target = (target / "index.html").resolve()
            if not target.is_relative_to(web_root) or not target.is_file():
                self._send_plain(404, "Not Found\n", send_body=send_body)
                return
            data = target.read_bytes()
        except OSError:
            self._send_plain(404, "Not Found\n", send_body=send_body)
            return

        mime = MIME_TYPES.get(target.suffix.lower(), "application/octet-stream")
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if send_body and data:
            self.wfile.write(data)

    def do_GET(self):
        self._handle(send_body=True)

    def do_HEAD(self):
        self._handle(send_body=False)


class ReusableThreadingHTTPServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


server = ReusableThreadingHTTPServer((host, port), SubpathStaticHandler)
actual_port = server.server_address[1]


def _shutdown(signum, frame):
    raise KeyboardInterrupt()


signal.signal(signal.SIGTERM, _shutdown)
signal.signal(signal.SIGINT, _shutdown)

print(f"Serving web/ at http://{host}:{actual_port}{prefix_slash}", flush=True)
try:
    server.serve_forever()
except KeyboardInterrupt:
    pass
finally:
    server.server_close()
PY
