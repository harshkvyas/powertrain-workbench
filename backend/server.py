"""Loopback-only static workbench + isolated, time-bounded solver requests."""

import argparse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import sys
import threading
from urllib.parse import unquote, urlsplit

from solvers import InputError, availability, normalize

ROOT = Path(__file__).resolve().parent.parent
WORKER = Path(__file__).resolve().with_name("solvers.py")
MAX_BODY = 16_384
SOLVE_TIMEOUT = 60
JOB_LOCK = threading.Lock()


class WorkbenchHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def json_response(self, status, payload):
        body = json.dumps(payload, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def local_request(self):
        port = self.server.server_address[1]
        allowed = {f"127.0.0.1:{port}", f"localhost:{port}"}
        host = self.headers.get("Host", "")
        origin = self.headers.get("Origin")
        if host not in allowed or (
            origin is not None and origin not in {"http://" + h for h in allowed}
        ):
            self.json_response(
                403,
                {
                    "ok": False,
                    "code": "forbidden_origin",
                    "error": "Loopback same-origin access only.",
                },
            )
            return False
        return True

    def do_GET(self):
        if not self.local_request():
            return
        if urlsplit(self.path).path == "/api/health":
            self.json_response(
                200,
                {
                    "ok": True,
                    "solvers": availability(),
                    "busy": JOB_LOCK.locked(),
                    "scope": "Independent component experiments; not coupled vehicle CFD.",
                },
            )
        else:
            super().do_GET()

    def do_HEAD(self):
        if self.local_request():
            super().do_HEAD()

    def send_head(self):
        parts = Path(unquote(urlsplit(self.path).path)).parts
        target = Path(self.translate_path(self.path)).resolve()
        resolved_parts = (
            target.relative_to(ROOT).parts if target.is_relative_to(ROOT) else ()
        )
        if (
            not target.is_relative_to(ROOT)
            or any(part.startswith(".") for part in parts)
            or any(part.startswith(".") for part in resolved_parts)
            or "backend" in parts
            or "backend" in resolved_parts
            or "node_modules" in parts
            or "node_modules" in resolved_parts
        ):
            self.send_error(404)
            return None
        return super().send_head()

    def list_directory(self, path):
        self.send_error(404)
        return None

    def do_POST(self):
        if not self.local_request():
            return
        path = urlsplit(self.path).path
        if path != "/api/solve":
            self.json_response(
                404, {"ok": False, "code": "not_found", "error": "Unknown API route."}
            )
            return
        if self.headers.get_content_type() != "application/json":
            self.json_response(
                415,
                {
                    "ok": False,
                    "code": "content_type",
                    "error": "Send application/json.",
                },
            )
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MAX_BODY:
                self.json_response(
                    413,
                    {
                        "ok": False,
                        "code": "request_size",
                        "error": "JSON request must be 1–16384 bytes.",
                    },
                )
                return
            request = json.loads(self.rfile.read(length))
            normalize(request)
        except InputError as error:
            self.json_response(
                400, {"ok": False, "code": "invalid_input", "error": str(error)}
            )
            return
        except (ValueError, UnicodeError, RecursionError):
            self.json_response(
                400,
                {
                    "ok": False,
                    "code": "invalid_input",
                    "error": "Invalid JSON or inputs. Check finite numbers, field names and documented limits.",
                },
            )
            return
        if not JOB_LOCK.acquire(blocking=False):
            self.json_response(
                409,
                {
                    "ok": False,
                    "code": "busy",
                    "error": "A solver is already running; wait for it to finish.",
                },
            )
            return
        try:
            completed = subprocess.run(
                [sys.executable, str(WORKER)],
                input=json.dumps(request),
                text=True,
                capture_output=True,
                timeout=SOLVE_TIMEOUT,
                cwd=str(WORKER.parent),
            )
            if completed.returncode != 0:
                self.json_response(
                    422,
                    {
                        "ok": False,
                        "code": "worker_failed",
                        "error": "Solver process failed; no numerical fallback used.",
                    },
                )
                return
            response = json.loads(completed.stdout)
            code = response.get("code")
            status = (
                200
                if response.get("ok")
                else {"unavailable": 503, "invalid_input": 400}.get(code, 422)
            )
            self.json_response(status, response)
        except subprocess.TimeoutExpired:
            self.json_response(
                504,
                {
                    "ok": False,
                    "code": "timeout",
                    "error": "Solver exceeded 60 seconds and was terminated.",
                },
            )
        except (ValueError, OSError):
            self.json_response(
                500,
                {
                    "ok": False,
                    "code": "worker_protocol",
                    "error": "Solver did not return a valid result.",
                },
            )
        finally:
            JOB_LOCK.release()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8768)
    args = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), WorkbenchHandler)
    print(f"Workbench: http://127.0.0.1:{args.port} — local only", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
