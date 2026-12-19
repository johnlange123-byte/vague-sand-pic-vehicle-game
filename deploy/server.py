#!/usr/bin/env python3
"""Minimal zero-dependency static PWA server for Vague Sand Pic Vehicle Game."""

from __future__ import annotations

import json
import mimetypes
import os
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8097"))
DIST_DIR = Path(__file__).resolve().parent / "dist"
DIST_ROOT = DIST_DIR.resolve(strict=False)
HEALTH_PAYLOAD = json.dumps({"ok": True, "service": "vspvg"}).encode("utf-8")

CSP_POLICY = "; ".join([
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "connect-src 'self' https:",
    "worker-src 'self'",
    "manifest-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
])

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("application/json", ".json")
mimetypes.add_type("font/woff2", ".woff2")


class BoundedPwaServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class StaticPwaHandler(SimpleHTTPRequestHandler):
    timeout = 15

    def __init__(self, *args, **kwargs) -> None:
        super().__init__(*args, directory=str(DIST_DIR), **kwargs)

    def _clean_path(self) -> str:
        return urlsplit(self.path).path

    def _is_safe_path(self, clean_path: str) -> bool:
        rel = unquote(clean_path).lstrip("/")
        if not rel:
            return True
        if "\\" in rel or "\x00" in rel:
            return False
        parts = [p for p in rel.split("/") if p]
        if any(p.startswith(".") or p == ".." for p in parts):
            return False
        try:
            resolved = (DIST_ROOT / "/".join(parts)).resolve(strict=False)
            resolved.relative_to(DIST_ROOT)
        except (OSError, ValueError):
            return False
        return True

    def _send_health(self, head_only: bool) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(HEALTH_PAYLOAD)))
        self.end_headers()
        if not head_only:
            self.wfile.write(HEALTH_PAYLOAD)

    def list_directory(self, path):  # type: ignore[override]
        self.send_error(403, "Directory listing disabled")
        return None

    def end_headers(self) -> None:
        clean_path = self._clean_path()
        if clean_path.startswith("/assets/"):
            self.send_header("Cache-Control", "public, max-age=31536000, immutable")
        else:
            self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Security-Policy", CSP_POLICY)
        super().end_headers()

    def do_GET(self) -> None:
        clean_path = self._clean_path()
        if clean_path == "/health":
            self._send_health(head_only=False)
            return
        if not self._is_safe_path(clean_path):
            self.send_error(403, "Forbidden")
            return
        super().do_GET()

    def do_HEAD(self) -> None:
        clean_path = self._clean_path()
        if clean_path == "/health":
            self._send_health(head_only=True)
            return
        if not self._is_safe_path(clean_path):
            self.send_error(403, "Forbidden")
            return
        super().do_HEAD()

    def log_message(self, format: str, *args) -> None:
        # Log HTTP errors only to keep systemd journal concise
        if len(args) >= 2 and str(args[1]).startswith(("4", "5")):
            sys.stderr.write(f"[vspvg] {format % args}\n")


def main() -> None:
    server = BoundedPwaServer((HOST, PORT), StaticPwaHandler)
    print(f"Serving {DIST_DIR} on http://{HOST}:{PORT}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
