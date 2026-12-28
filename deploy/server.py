#!/usr/bin/env python3
"""Minimal zero-dependency static PWA server for Vague Sand Pic Vehicle Game."""

from __future__ import annotations

import json
import mimetypes
import os
import socket
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8097"))
MAX_CONCURRENT_REQUESTS = max(1, int(os.environ.get("MAX_CONCURRENT_REQUESTS", "32")))
MAX_BUSY_REJECT_WORKERS = 4
DIST_DIR = Path(__file__).resolve().parent / "dist"
DIST_ROOT = DIST_DIR.resolve(strict=False)
HEALTH_PAYLOAD = json.dumps({"ok": True, "service": "vspvg"}).encode("utf-8")
BUSY_RESPONSE = (
    b"HTTP/1.1 503 Service Unavailable\r\n"
    b"Content-Type: text/plain; charset=utf-8\r\n"
    b"Content-Length: 19\r\n"
    b"Retry-After: 1\r\n"
    b"X-Content-Type-Options: nosniff\r\n"
    b"Connection: close\r\n"
    b"\r\n"
    b"Service Unavailable"
)

CSP_POLICY = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
    "font-src 'self' https://fonts.gstatic.com; "
    "img-src 'self' data: blob:; "
    "connect-src 'self' https:; "
    "worker-src 'self'; "
    "manifest-src 'self'; "
    "base-uri 'self'; "
    "object-src 'none'; "
    "frame-ancestors 'none'"
)

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("application/json", ".json")
mimetypes.add_type("font/woff2", ".woff2")


class BoundedPwaServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 16

    def __init__(
        self,
        server_address,
        RequestHandlerClass,
        bind_and_activate: bool = True,
        max_concurrent_requests: int = MAX_CONCURRENT_REQUESTS,
    ) -> None:
        self.max_concurrent_requests = max(1, int(max_concurrent_requests))
        self._request_semaphore = threading.BoundedSemaphore(self.max_concurrent_requests)
        self._reject_semaphore = threading.BoundedSemaphore(MAX_BUSY_REJECT_WORKERS)
        super().__init__(
            server_address,
            RequestHandlerClass,
            bind_and_activate=bind_and_activate,
        )

    def _send_busy_and_close(self, request, *, non_blocking: bool = False) -> None:
        try:
            if non_blocking:
                request.setblocking(False)
                try:
                    request.recv(4096)
                except OSError:
                    pass
                try:
                    request.send(BUSY_RESPONSE)
                except OSError:
                    pass
                try:
                    request.shutdown(socket.SHUT_WR)
                except OSError:
                    pass
                return

            request.settimeout(0.05)
            try:
                request.recv(4096)
            except OSError:
                pass
            request.sendall(BUSY_RESPONSE)
            try:
                request.shutdown(socket.SHUT_WR)
            except OSError:
                pass
            deadline = time.monotonic() + 0.05
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    break
                request.settimeout(remaining)
                try:
                    if not request.recv(4096):
                        break
                except OSError:
                    break
        except OSError:
            pass
        finally:
            self.close_request(request)

    def _reject_busy_worker(self, request) -> None:
        try:
            self._send_busy_and_close(request, non_blocking=False)
        finally:
            self._reject_semaphore.release()

    def process_request(self, request, client_address) -> None:
        if not self._request_semaphore.acquire(blocking=False):
            if self._reject_semaphore.acquire(blocking=False):
                try:
                    t = threading.Thread(
                        target=self._reject_busy_worker,
                        args=(request,),
                        daemon=True,
                    )
                    t.start()
                except RuntimeError:
                    self._reject_semaphore.release()
                    self._send_busy_and_close(request, non_blocking=True)
                except BaseException:
                    self._reject_semaphore.release()
                    self.close_request(request)
                    raise
                return
            self._send_busy_and_close(request, non_blocking=True)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self._request_semaphore.release()
            raise

    def process_request_thread(self, request, client_address) -> None:
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._request_semaphore.release()


class StaticPwaHandler(SimpleHTTPRequestHandler):
    timeout = 15

    def __init__(self, *args, **kwargs) -> None:
        kwargs.setdefault("directory", str(DIST_DIR))
        super().__init__(*args, **kwargs)

    def _raw_request_target(self) -> str:
        requestline = getattr(self, "requestline", "") or ""
        parts = requestline.split()
        if len(parts) >= 2:
            return parts[1]
        return getattr(self, "path", "") or ""

    def _clean_path(self) -> str:
        raw_path = getattr(self, "path", "") or ""
        try:
            return urlsplit(raw_path).path
        except ValueError:
            return ""

    def _is_safe_path(self, raw_path: str) -> bool:
        if not raw_path or not raw_path.startswith("/") or raw_path.startswith("//"):
            return False
        try:
            parsed = urlsplit(raw_path)
        except ValueError:
            return False
        if parsed.scheme or parsed.netloc:
            return False
        clean_path = parsed.path
        if clean_path.startswith("//"):
            return False
        unquoted = unquote(clean_path)
        if unquoted.startswith("//") or "\\" in unquoted or "\x00" in unquoted:
            return False
        rel = unquoted.lstrip("/")
        if not rel:
            return True
        parts = [p for p in rel.split("/") if p]
        if any(p.startswith(".") or p == ".." for p in parts):
            return False
        try:
            root = Path(getattr(self, "directory", DIST_ROOT)).resolve(strict=False)
            resolved = (root / "/".join(parts)).resolve(strict=False)
            resolved.relative_to(root)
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

    def send_response(self, code: int, message: str | None = None) -> None:
        self._response_status = int(code)
        super().send_response(code, message)

    def end_headers(self) -> None:
        status = getattr(self, "_response_status", 0)
        self._response_status = 0
        raw_target = self._raw_request_target()
        clean_path = self._clean_path()
        if (
            (200 <= status < 300 or status == 304)
            and self._is_safe_path(raw_target)
            and clean_path.startswith("/assets/")
        ):
            self.send_header("Cache-Control", "public, max-age=31536000, immutable")
        else:
            self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Security-Policy", CSP_POLICY)
        super().end_headers()

    def do_GET(self) -> None:
        if not self._is_safe_path(self._raw_request_target()) or not self._is_safe_path(self.path):
            self.send_error(403, "Forbidden")
            return
        clean_path = self._clean_path()
        if clean_path == "/health":
            self._send_health(head_only=False)
            return
        super().do_GET()

    def do_HEAD(self) -> None:
        if not self._is_safe_path(self._raw_request_target()) or not self._is_safe_path(self.path):
            self.send_error(403, "Forbidden")
            return
        clean_path = self._clean_path()
        if clean_path == "/health":
            self._send_health(head_only=True)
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
