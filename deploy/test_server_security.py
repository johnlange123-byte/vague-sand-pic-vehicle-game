"""Security regression tests for deploy/server.py and Beelink deployment units."""

from __future__ import annotations

import importlib.util
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

DEPLOY_DIR = Path(__file__).resolve().parent
REPO_ROOT = DEPLOY_DIR.parent
SERVER_PATH = DEPLOY_DIR / "server.py"
SERVICE_PATH = DEPLOY_DIR / "vspvg.service"
DEPLOY_SCRIPT_PATH = REPO_ROOT / "deploy-beelink.ps1"


def load_server_module():
    spec = importlib.util.spec_from_file_location("vspvg_deploy_server", SERVER_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def send_raw_bytes(host: str, port: int, raw_request: bytes, timeout: float = 3.0) -> bytes:
    with socket.create_connection((host, port), timeout=timeout) as sock:
        sock.settimeout(timeout)
        sock.sendall(raw_request)
        chunks: list[bytes] = []
        while True:
            try:
                data = sock.recv(4096)
            except TimeoutError:
                break
            if not data:
                break
            chunks.append(data)
    return b"".join(chunks)


def send_raw_http(host: str, port: int, raw_request: bytes, timeout: float = 3.0) -> tuple[int, dict[str, str], bytes]:
    raw = send_raw_bytes(host, port, raw_request, timeout=timeout)
    header_blob, _, body = raw.partition(b"\r\n\r\n")
    lines = header_blob.decode("iso-8859-1", errors="replace").split("\r\n")
    status_line = lines[0] if lines else ""
    parts = status_line.split(" ", 2)
    status_code = int(parts[1]) if len(parts) >= 2 and parts[1].isdigit() else 0
    headers: dict[str, str] = {}
    for line in lines[1:]:
        if ":" in line:
            k, v = line.split(":", 1)
            headers[k.strip().lower()] = v.strip()
    return status_code, headers, body


class ServerSecurityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.server_mod = load_server_module()

    def test_default_host_is_loopback_127_0_0_1(self) -> None:
        env = dict(os.environ)
        env.pop("HOST", None)
        proc = subprocess.run(
            [
                sys.executable,
                "-c",
                (
                    "import importlib.util; "
                    f"spec = importlib.util.spec_from_file_location('srv', {str(SERVER_PATH)!r}); "
                    "mod = importlib.util.module_from_spec(spec); "
                    "spec.loader.exec_module(mod); "
                    "print(mod.HOST)"
                ),
            ],
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertEqual(proc.stdout.strip(), "127.0.0.1")

    def _start_fixture_server(self, dist_dir: Path, handler_cls=None, **server_kwargs):
        base_handler = handler_cls or self.server_mod.StaticPwaHandler

        class FixtureHandler(base_handler):
            def __init__(self, *args, **kwargs):
                kwargs["directory"] = str(dist_dir)
                super().__init__(*args, **kwargs)

            def log_message(self, format: str, *args) -> None:
                pass

        httpd = self.server_mod.BoundedPwaServer(("127.0.0.1", 0), FixtureHandler, **server_kwargs)
        thread = threading.Thread(target=httpd.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
        thread.start()
        return httpd, thread

    def test_valid_routes_and_authority_double_slash_and_traversal_rejections(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp) / "dist"
            assets_dir = dist_dir / "assets"
            assets_dir.mkdir(parents=True)
            (dist_dir / "index.html").write_text("<!doctype html><title>ok</title>", encoding="utf-8")
            (assets_dir / "app.js").write_text("console.log('ok');", encoding="utf-8")
            (dist_dir / ".env").write_text("SECRET=1", encoding="utf-8")
            (assets_dir / ".hidden").write_text("SECRET=2", encoding="utf-8")
            (Path(tmp) / "outside.txt").write_text("OUTSIDE", encoding="utf-8")

            httpd, thread = self._start_fixture_server(dist_dir)
            try:
                host, port = httpd.server_address

                # Health endpoint works
                status, headers, body = send_raw_http(
                    host, port, b"GET /health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"
                )
                self.assertEqual(status, 200)
                self.assertEqual(json.loads(body.decode("utf-8")), {"ok": True, "service": "vspvg"})
                self.assertEqual(headers.get("x-frame-options"), "DENY")

                # Normal static file works
                status, headers, body = send_raw_http(
                    host, port, b"GET /assets/app.js HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"
                )
                self.assertEqual(status, 200)
                self.assertIn("immutable", headers.get("cache-control", ""))

                # Authority-form / double-slash paths must be rejected with 403
                authority_targets = [
                    b"//assets",
                    b"//assets/",
                    b"//assets/app.js",
                    b"//evil.example/foo",
                    b"//",
                    b"///assets",
                    b"/%2fassets",
                    b"/%2Fassets",
                    b"http://evil.example/index.html",
                ]
                for target in authority_targets:
                    with self.subTest(authority_target=target):
                        status, _, _ = send_raw_http(
                            host,
                            port,
                            b"GET " + target + b" HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
                        )
                        self.assertEqual(status, 403, f"Expected 403 for GET {target!r}, got {status}")

                        head_status, _, _ = send_raw_http(
                            host,
                            port,
                            b"HEAD " + target + b" HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
                        )
                        self.assertEqual(head_status, 403, f"Expected 403 for HEAD {target!r}, got {head_status}")

                # Traversal, dotfile, backslash, and null-byte paths must be rejected with 403
                forbidden_targets = [
                    b"/../outside.txt",
                    b"/assets/../../outside.txt",
                    b"/%2e%2e/outside.txt",
                    b"/.env",
                    b"/assets/.hidden",
                    b"/assets\\..\\outside.txt",
                    b"/index.html%00.png",
                ]
                for target in forbidden_targets:
                    with self.subTest(forbidden_target=target):
                        status, _, _ = send_raw_http(
                            host,
                            port,
                            b"GET " + target + b" HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
                        )
                        self.assertEqual(status, 403, f"Expected 403 for GET {target!r}, got {status}")
            finally:
                httpd.shutdown()
                httpd.server_close()
                thread.join(timeout=2)

    def test_bounded_concurrency_semaphore_rejects_excess_with_503_and_recovers(self) -> None:
        entered_lock = threading.Lock()
        active_count = 0
        max_active = 0
        two_entered = threading.Event()
        release_slow = threading.Event()

        class SlowHandler(self.server_mod.StaticPwaHandler):
            def do_GET(self) -> None:
                nonlocal active_count, max_active
                if self._clean_path() == "/slow":
                    with entered_lock:
                        active_count += 1
                        max_active = max(max_active, active_count)
                        if active_count >= 2:
                            two_entered.set()
                    try:
                        release_slow.wait(timeout=5.0)
                    finally:
                        with entered_lock:
                            active_count -= 1
                    self._send_health(head_only=False)
                    return
                super().do_GET()

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp) / "dist"
            dist_dir.mkdir()
            (dist_dir / "index.html").write_text("ok", encoding="utf-8")

            httpd, server_thread = self._start_fixture_server(
                dist_dir,
                handler_cls=SlowHandler,
                max_concurrent_requests=2,
            )
            slow_results: list[int] = []
            try:
                host, port = httpd.server_address

                def hit_slow():
                    status, _, _ = send_raw_http(
                        host,
                        port,
                        b"GET /slow HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
                        timeout=5.0,
                    )
                    slow_results.append(status)

                t1 = threading.Thread(target=hit_slow)
                t2 = threading.Thread(target=hit_slow)
                t1.start()
                t2.start()

                self.assertTrue(two_entered.wait(timeout=3.0), "Two slow handlers did not enter concurrently")

                # 3rd concurrent request while semaphore (2) is full must fail fast with 503
                # Repeat burst with urllib to catch TCP RST races when client request bytes remain unread
                for _ in range(40):
                    with self.assertRaises(urllib.error.HTTPError) as ctx:
                        urllib.request.urlopen(f"http://{host}:{port}/health", timeout=1.5)
                    self.assertEqual(ctx.exception.code, 503)
                    ctx.exception.close()

                status_3, _, _ = send_raw_http(
                    host,
                    port,
                    b"GET /health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
                    timeout=1.5,
                )
                self.assertEqual(status_3, 503)
                self.assertLessEqual(max_active, 2)

                # Release the two slow requests and verify slots recover
                release_slow.set()
                t1.join(timeout=3.0)
                t2.join(timeout=3.0)
                self.assertEqual(slow_results, [200, 200])

                status_4, _, _ = send_raw_http(
                    host,
                    port,
                    b"GET /health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
                    timeout=2.0,
                )
                self.assertEqual(status_4, 200)
            finally:
                release_slow.set()
                httpd.shutdown()
                httpd.server_close()
                server_thread.join(timeout=2)

    def test_error_responses_do_not_crash_on_missing_path_or_bad_ipv6_url_and_never_cache_asset_errors(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp) / "dist"
            assets_dir = dist_dir / "assets"
            assets_dir.mkdir(parents=True)
            (dist_dir / "index.html").write_text("<!doctype html><title>ok</title>", encoding="utf-8")
            (assets_dir / "app.js").write_text("console.log('ok');", encoding="utf-8")

            httpd, thread = self._start_fixture_server(dist_dir)
            try:
                host, port = httpd.server_address

                # 400 Bad Request with HTTP/1.1 version (len(words)==4 leaves self.path unset before send_error)
                status_400, headers_400, _ = send_raw_http(
                    host, port, b"GET / extra HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"
                )
                self.assertEqual(status_400, 400)
                self.assertEqual(headers_400.get("cache-control"), "no-cache")
                self.assertEqual(headers_400.get("x-content-type-options"), "nosniff")

                # Single-token 400, 414 URI Too Long, and 505 Version Not Supported must return
                # their error responses instead of crashing with AttributeError -> b""
                raw_400 = send_raw_bytes(host, port, b"GARBAGE\r\n\r\n")
                self.assertIn(b"400", raw_400)

                long_req = b"GET /" + (b"a" * 70000) + b" HTTP/1.1\r\nHost: localhost\r\n\r\n"
                raw_414 = send_raw_bytes(host, port, long_req)
                self.assertIn(b"414", raw_414)

                raw_505 = send_raw_bytes(
                    host, port, b"GET / HTTP/9.9\r\nHost: localhost\r\nConnection: close\r\n\r\n"
                )
                self.assertIn(b"505", raw_505)

                # 403 on invalid IPv6 URL (urlsplit raises ValueError if unguarded in end_headers)
                status_ipv6, headers_ipv6, _ = send_raw_http(
                    host, port, b"GET http://[::1/foo HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"
                )
                self.assertEqual(status_ipv6, 403)
                self.assertEqual(headers_ipv6.get("cache-control"), "no-cache")

                # 200 on /assets/app.js gets immutable caching; 304 preserves immutable caching;
                # 404 and 403 under /assets/ must get no-cache
                status_ok, headers_ok, _ = send_raw_http(
                    host, port, b"GET /assets/app.js HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"
                )
                self.assertEqual(status_ok, 200)
                self.assertEqual(headers_ok.get("cache-control"), "public, max-age=31536000, immutable")

                last_modified = headers_ok.get("last-modified")
                self.assertTrue(last_modified, "Expected Last-Modified header on /assets/app.js")
                status_304, headers_304, _ = send_raw_http(
                    host,
                    port,
                    (
                        f"GET /assets/app.js HTTP/1.1\r\n"
                        f"Host: localhost\r\n"
                        f"If-Modified-Since: {last_modified}\r\n"
                        f"Connection: close\r\n\r\n"
                    ).encode("latin-1"),
                )
                self.assertEqual(status_304, 304)
                self.assertEqual(headers_304.get("cache-control"), "public, max-age=31536000, immutable")

                status_404, headers_404, _ = send_raw_http(
                    host, port, b"GET /assets/missing.js HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"
                )
                self.assertEqual(status_404, 404)
                self.assertEqual(headers_404.get("cache-control"), "no-cache")

                status_dir, headers_dir, _ = send_raw_http(
                    host, port, b"GET /assets/ HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"
                )
                self.assertEqual(status_dir, 403)
                self.assertEqual(headers_dir.get("cache-control"), "no-cache")
            finally:
                httpd.shutdown()
                httpd.server_close()
                thread.join(timeout=2)

    def test_silent_excess_connections_do_not_stall_accept_thread_on_503_drains(self) -> None:
        entered = threading.Event()
        release = threading.Event()
        slot_released = threading.Event()

        class OneSlowHandler(self.server_mod.StaticPwaHandler):
            def do_GET(self) -> None:
                if self._clean_path() == "/slow":
                    entered.set()
                    release.wait(timeout=5.0)
                    self._send_health(head_only=False)
                    return
                super().do_GET()

        class TrackedServer(self.server_mod.BoundedPwaServer):
            def process_request_thread(self, request, client_address) -> None:
                try:
                    super().process_request_thread(request, client_address)
                finally:
                    slot_released.set()

        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp) / "dist"
            dist_dir.mkdir()
            (dist_dir / "index.html").write_text("ok", encoding="utf-8")

            class FixtureHandler(OneSlowHandler):
                def __init__(self, *args, **kwargs):
                    kwargs["directory"] = str(dist_dir)
                    super().__init__(*args, **kwargs)

                def log_message(self, format: str, *args) -> None:
                    pass

            httpd = TrackedServer(("127.0.0.1", 0), FixtureHandler, max_concurrent_requests=1)
            server_thread = threading.Thread(target=httpd.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
            server_thread.start()
            idle_socks: list[socket.socket] = []
            try:
                host, port = httpd.server_address
                slow_thread = threading.Thread(
                    target=send_raw_http,
                    args=(host, port, b"GET /slow HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n", 5.0),
                )
                slow_thread.start()
                self.assertTrue(entered.wait(timeout=3.0), "Slow handler did not start")

                # Open 6 silent TCP sockets that send 0 bytes and never close while saturated.
                # Synchronous 50ms+50ms drain timeouts on the accept thread would stall for >= 600ms
                # before accepting the 7th request below.
                for _ in range(6):
                    s = socket.create_connection((host, port), timeout=1.5)
                    idle_socks.append(s)

                t0 = time.monotonic()
                status_busy, _, _ = send_raw_http(
                    host,
                    port,
                    b"GET /health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
                    timeout=2.0,
                )
                elapsed = time.monotonic() - t0

                self.assertEqual(status_busy, 503)
                self.assertLess(
                    elapsed,
                    0.25,
                    f"Accept thread stalled for {elapsed:.3f}s behind silent 503 connections",
                )

                # Release the slow worker and verify server recovers to 200 OK
                release.set()
                self.assertTrue(slot_released.wait(timeout=3.0), "Slow worker did not release slot")
                slow_thread.join(timeout=3.0)
                status_ok, _, _ = send_raw_http(
                    host,
                    port,
                    b"GET /health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
                    timeout=2.0,
                )
                self.assertEqual(status_ok, 200)
            finally:
                release.set()
                for s in idle_socks:
                    try:
                        s.close()
                    except OSError:
                        pass
                httpd.shutdown()
                httpd.server_close()
                server_thread.join(timeout=2)

    def test_systemd_unit_and_deploy_script_hardening(self) -> None:
        service_text = SERVICE_PATH.read_text(encoding="utf-8")
        self.assertIn("Environment=HOST=127.0.0.1", service_text)
        self.assertIn("TasksMax=64", service_text)
        self.assertIn("MemoryMax=128M", service_text)
        self.assertIn("LimitNOFILE=256", service_text)

        deploy_text = DEPLOY_SCRIPT_PATH.read_text(encoding="utf-8")
        self.assertNotIn("/tmp/$ServiceName", deploy_text)
        self.assertIn(".new", deploy_text)
        self.assertIn("sudo chown root:root", deploy_text)
        self.assertIn("0644", deploy_text)


if __name__ == "__main__":
    unittest.main()
