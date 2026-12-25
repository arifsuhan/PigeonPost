import datetime
import http.server as hs
import json
import pathlib
import socket
import socketserver
import ssl
import sys
import tempfile
import threading
import time
import unittest

import requests

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import app as mp
from proxy_capture import MAX_CAPTURES, ProxyManager, default_config, normalize_config


class ThreadingServer(socketserver.ThreadingMixIn, hs.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class UpstreamHandler(hs.BaseHTTPRequestHandler):
    hits = []

    def _send(self, payload, code=200):
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _payload(self):
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length).decode("utf-8", errors="replace") if length else ""
        return {
            "kind": "upstream",
            "method": self.command,
            "path": self.path,
            "host": self.headers.get("Host"),
            "forwarded_host": self.headers.get("X-Forwarded-Host"),
            "forwarded_proto": self.headers.get("X-Forwarded-Proto"),
            "x_test": self.headers.get("X-Test"),
            "authorization": self.headers.get("Authorization"),
            "body": body,
        }

    def do_GET(self):
        type(self).hits.append((self.command, self.path))
        self._send(self._payload())

    def do_POST(self):
        type(self).hits.append((self.command, self.path))
        self._send(self._payload())

    def do_PUT(self):
        type(self).hits.append((self.command, self.path))
        self._send(self._payload())

    def log_message(self, *args):
        pass


class MockHandler(UpstreamHandler):
    hits = []

    def _payload(self):
        payload = super()._payload()
        payload["kind"] = "mock"
        return payload


def pick_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def make_https_server():
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID

    tmp = tempfile.TemporaryDirectory()
    cert_dir = pathlib.Path(tmp.name)
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "localhost")])
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(days=1))
        .not_valid_after(now + datetime.timedelta(days=2))
        .add_extension(x509.SubjectAlternativeName([x509.DNSName("localhost")]), critical=False)
        .sign(key, hashes.SHA256())
    )
    cert_path = cert_dir / "cert.pem"
    key_path = cert_dir / "key.pem"
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    key_path.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.TraditionalOpenSSL,
            serialization.NoEncryption(),
        )
    )
    server = ThreadingServer(("127.0.0.1", 0), UpstreamHandler)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(str(cert_path), str(key_path))
    server.socket = context.wrap_socket(server.socket, server_side=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, tmp


def proxy_request(proxy_url, method, url, **kwargs):
    session = requests.Session()
    session.trust_env = False
    try:
        return session.request(
            method,
            url,
            proxies={"http": proxy_url, "https": proxy_url},
            timeout=kwargs.pop("timeout", 8),
            **kwargs,
        )
    finally:
        session.close()


class ProxyRoutesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.old_collections = mp.COLLECTIONS_PATH
        mp.COLLECTIONS_PATH = pathlib.Path(self.tmp.name) / "collections.json"
        self.addCleanup(lambda: setattr(mp, "COLLECTIONS_PATH", self.old_collections))

        self.old_manager = mp.proxy_manager
        self.manager = ProxyManager(pathlib.Path(self.tmp.name) / "ca")
        mp.proxy_manager = self.manager
        self.addCleanup(self.restore_manager)

        self.client = mp.app.test_client()
        self.proxy_port = pick_port()
        self.proxy_url = f"http://127.0.0.1:{self.proxy_port}"
        UpstreamHandler.hits.clear()
        MockHandler.hits.clear()
        self.upstream = ThreadingServer(("127.0.0.1", 0), UpstreamHandler)
        self.mock = ThreadingServer(("127.0.0.1", 0), MockHandler)
        self.https_upstream = None
        self.https_tmp = None
        for server in (self.upstream, self.mock):
            threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(self.stop_servers)

    def stop_servers(self):
        for server in (self.https_upstream, self.mock, self.upstream):
            if server is not None:
                try:
                    server.shutdown()
                    server.server_close()
                except Exception:
                    pass
        if self.https_tmp is not None:
            self.https_tmp.cleanup()

    def restore_manager(self):
        try:
            self.manager.stop()
        except Exception:
            pass
        mp.proxy_manager = self.old_manager

    def start_proxy(self, **extra):
        payload = {"host": "127.0.0.1", "port": self.proxy_port}
        payload.update(extra)
        res = self.client.post("/api/proxy/start", json=payload)
        self.assertEqual(res.status_code, 200, res.get_json())
        self.assertTrue(res.get_json()["running"])
        return res.get_json()

    def wait_status(self, predicate, timeout=6):
        deadline = time.time() + timeout
        last = None
        while time.time() < deadline:
            last = self.client.get("/api/proxy/status").get_json()
            if predicate(last):
                return last
            time.sleep(0.05)
        self.fail(f"Timed out waiting for proxy status. Last status: {last}")

    def wait_pending(self, phase, timeout=6):
        status = self.wait_status(
            lambda data: any(item["phase"] == phase for item in data["pending"]), timeout
        )
        return next(item for item in status["pending"] if item["phase"] == phase)

    def send_async(self, method, url, **kwargs):
        result = {}

        def run():
            try:
                response = proxy_request(self.proxy_url, method, url, **kwargs)
                result["status"] = response.status_code
                result["text"] = response.text
            except requests.RequestException as exc:
                result["error"] = str(exc)

        thread = threading.Thread(target=run, daemon=True)
        thread.start()
        return thread, result

    def _url(self, server, path):
        return f"http://127.0.0.1:{server.server_address[1]}{path}"

    def test_default_proxy_config_is_loopback(self):
        self.assertEqual(default_config()["host"], "127.0.0.1")

    def test_status_counts_evicted_captures_and_clear_resets_count(self):
        with self.manager._lock:
            self.manager._captures = {
                str(index): {"id": str(index)} for index in range(MAX_CAPTURES)
            }
            self.manager._trim_captures_locked()

        self.assertEqual(self.manager.status()["droppedCaptures"], 1)
        cleared = self.manager.clear_captures()
        self.assertEqual(cleared["droppedCaptures"], 0)
        self.assertEqual(cleared["captures"], [])
        self.assertEqual(normalize_config({"host": "0.0.0.0"})["host"], "0.0.0.0")

    def test_start_stop_validation_and_ca(self):
        for payload in (
            {"host": "not-an-ip", "port": self.proxy_port},
            {"host": "127.0.0.1", "port": 0},
            {"host": "127.0.0.1", "port": self.proxy_port, "mockEnabled": True, "mockTarget": ""},
            {"host": "127.0.0.1", "port": self.proxy_port, "mockEnabled": True,
             "mockTarget": f"127.0.0.1:{self.proxy_port}"},
        ):
            res = self.client.post("/api/proxy/start", json=payload)
            self.assertEqual(res.status_code, 400, payload)
            self.assertIn("error", res.get_json())

        busy = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        busy.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        busy.bind(("127.0.0.1", self.proxy_port))
        busy.listen(1)
        try:
            res = self.client.post(
                "/api/proxy/start", json={"host": "127.0.0.1", "port": self.proxy_port}
            )
            self.assertEqual(res.status_code, 409)
            self.assertIn("Cannot listen", res.get_json()["error"])
        finally:
            busy.close()

        status = self.start_proxy()
        self.assertTrue(any(item["id"] for item in status["captures"]) is False)
        self.assertTrue(self.client.get("/api/proxy/status").get_json()["running"])

        res = self.client.post("/api/proxy/config", json={"breakRequest": True})
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.get_json()["config"]["breakRequest"])
        res = self.client.post("/api/proxy/config", json={"host": "127.0.0.1"})
        self.assertEqual(res.status_code, 409)

        ca_path = self.manager.ca_file()
        self.assertTrue(ca_path.exists())
        res = self.client.get("/api/proxy/ca")
        self.assertEqual(res.status_code, 200)
        self.assertIn(b"-----BEGIN CERTIFICATE-----", res.data)
        res.close()
        res = self.client.post("/api/proxy/ca/reset")
        self.assertEqual(res.status_code, 409)

        res = self.client.post("/api/proxy/stop")
        self.assertEqual(res.status_code, 200)
        self.assertFalse(res.get_json()["running"])
        res = self.client.post("/api/proxy/ca/reset")
        self.assertEqual(res.status_code, 200)
        self.assertFalse(res.get_json()["caReady"])
        self.assertFalse(ca_path.exists())

        self.start_proxy()
        self.client.post("/api/proxy/stop")

    def test_capture_http_requests_and_details(self):
        self.start_proxy()
        first = proxy_request(
            self.proxy_url,
            "GET",
            self._url(self.upstream, "/users?active=1"),
            headers={"X-Test": "yes"},
        )
        self.assertEqual(first.status_code, 200)
        second = proxy_request(
            self.proxy_url,
            "POST",
            self._url(self.upstream, "/users"),
            json={"name": "Ada"},
            headers={"X-Test": "post"},
        )
        self.assertEqual(second.status_code, 200)

        status = self.wait_status(lambda data: len(data["captures"]) == 2)
        first_id, second_id = [item["id"] for item in status["captures"]]
        detail = self.client.get(f"/api/proxy/captures/{first_id}").get_json()
        self.assertEqual(detail["method"], "GET")
        self.assertIn("/users?active=1", detail["url"])
        request_headers = {key.lower(): value for key, value in detail["request"]["headers"]}
        self.assertEqual(request_headers.get("x-test"), "yes")
        self.assertEqual(detail["status"], 200)
        response = json.loads(detail["response"]["body"])
        self.assertEqual(response["kind"], "upstream")
        self.assertEqual(response["path"], "/users?active=1")
        self.assertEqual(response["x_test"], "yes")

        detail = self.client.get(f"/api/proxy/captures/{second_id}").get_json()
        self.assertEqual(detail["method"], "POST")
        self.assertIn('"name": "Ada"', detail["request"]["body"])
        self.assertIn('"method": "POST"', detail["response"]["body"])
        self.assertGreaterEqual(detail["durationMs"], 0)
        self.assertEqual(detail["flags"]["aborted"], False)
        self.assertEqual(self.client.get("/api/proxy/captures/missing").status_code, 404)

    def test_breakpoints_edit_and_abort(self):
        self.start_proxy(breakRequest=True, breakResponse=True)
        thread, result = self.send_async(
            "POST",
            self._url(self.upstream, "/breakpoint"),
            json={"name": "old"},
            headers={"X-Test": "before"},
        )
        pending = self.wait_pending("request")
        self.assertEqual(pending["method"], "POST")
        headers = [
            ["X-Test", "edited"] if key.lower() == "x-test" else [key, value]
            for key, value in pending["headers"]
        ]
        res = self.client.post(
            f"/api/proxy/breakpoints/{pending['id']}/continue",
            json={
                "method": "POST",
                "url": self._url(self.upstream, "/edited?x=1"),
                "headers": headers,
                "body": '{"name": "Grace"}',
            },
        )
        self.assertEqual(res.status_code, 200)

        pending = self.wait_pending("response")
        response_headers = pending["responseHeaders"]
        res = self.client.post(
            f"/api/proxy/breakpoints/{pending['id']}/continue",
            json={
                "status": 201,
                "headers": response_headers,
                "body": '{"edited": true}',
            },
        )
        self.assertEqual(res.status_code, 200)
        thread.join(6)
        self.assertFalse(thread.is_alive())
        self.assertEqual(result.get("status"), 201)
        self.assertEqual(result.get("text"), '{"edited": true}')
        self.assertIn(("POST", "/edited?x=1"), UpstreamHandler.hits)

        status = self.wait_status(lambda data: len(data["captures"]) == 1 and data["pendingCount"] == 0)
        detail_id = status["captures"][0]["id"]
        detail = self.client.get(f"/api/proxy/captures/{detail_id}").get_json()
        self.assertTrue(detail["flags"]["requestEdited"])
        self.assertTrue(detail["flags"]["responseEdited"])
        self.assertIn("/edited?x=1", detail["url"])
        self.assertEqual(detail["request"]["body"], '{"name": "Grace"}')
        self.assertIn(["X-Test", "edited"], detail["request"]["headers"])
        self.assertEqual(detail["status"], 201)
        self.assertEqual(detail["response"]["body"], '{"edited": true}')

        abort_thread, abort_result = self.send_async("GET", self._url(self.upstream, "/abort"))
        pending = self.wait_pending("request")
        res = self.client.post(f"/api/proxy/breakpoints/{pending['id']}/abort")
        self.assertEqual(res.status_code, 200)
        abort_thread.join(6)
        self.assertEqual(abort_result.get("status"), 502)
        status = self.wait_status(
            lambda data: len(data["captures"]) == 2 and data["pendingCount"] == 0
        )
        detail = self.client.get(f"/api/proxy/captures/{status['captures'][-1]['id']}").get_json()
        self.assertTrue(detail["flags"]["aborted"])
        self.assertEqual(detail["status"], 502)
        self.assertIn("Aborted", detail["error"])
        self.assertEqual(self.client.post("/api/proxy/breakpoints/missing/abort").status_code, 404)

    def test_breakpoint_timeout_continues(self):
        self.manager.breakpoint_timeout = 0.35
        self.start_proxy(breakRequest=True)
        thread, result = self.send_async("GET", self._url(self.upstream, "/slow-break"))
        thread.join(8)
        self.assertFalse(thread.is_alive())
        self.assertEqual(result.get("status"), 200)
        status = self.wait_status(lambda data: data["pendingCount"] == 0)
        detail = self.client.get(f"/api/proxy/captures/{status['captures'][0]['id']}").get_json()
        self.assertTrue(detail["flags"]["timedOut"])
        self.assertEqual(detail["status"], 200)

    def test_mock_redirect(self):
        self.start_proxy(
            mockEnabled=True,
            mockTarget=f"127.0.0.1:{self.mock.server_address[1]}",
        )
        response = proxy_request(
            self.proxy_url,
            "GET",
            self._url(self.upstream, "/mock/path?x=1"),
            headers={"X-Test": "mock"},
        )
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["kind"], "mock")
        self.assertEqual(payload["path"], "/mock/path?x=1")
        self.assertEqual(payload["host"], f"127.0.0.1:{self.mock.server_address[1]}")
        self.assertEqual(payload["forwarded_host"], f"127.0.0.1:{self.upstream.server_address[1]}")
        self.assertEqual(payload["forwarded_proto"], "http")
        self.assertEqual(payload["x_test"], "mock")
        self.assertNotIn(("GET", "/mock/path?x=1"), UpstreamHandler.hits)
        self.assertIn(("GET", "/mock/path?x=1"), MockHandler.hits)

        status = self.wait_status(lambda data: len(data["captures"]) == 1)
        capture = status["captures"][0]
        self.assertTrue(capture["flags"]["mock"])
        self.assertEqual(capture["mockTarget"], f"http://127.0.0.1:{self.mock.server_address[1]}")
        self.assertEqual(capture["url"], self._url(self.upstream, "/mock/path?x=1"))

    def test_save_selected_to_collection(self):
        self.start_proxy()
        proxy_request(
            self.proxy_url,
            "GET",
            self._url(self.upstream, "/one"),
            headers={"Authorization": "Bearer secret"},
        )
        proxy_request(
            self.proxy_url,
            "POST",
            self._url(self.upstream, "/two"),
            json={"name": "Ada"},
        )
        status = self.wait_status(lambda data: len(data["captures"]) == 2)
        first_id, second_id = [item["id"] for item in status["captures"]]

        res = self.client.post(
            "/api/proxy/save-collection",
            json={"name": "Proxy Captures", "captureIds": [first_id]},
        )
        self.assertEqual(res.status_code, 201, res.get_json())
        saved = res.get_json()
        self.assertEqual(saved["name"], "Proxy Captures")
        self.assertEqual(saved["requestCount"], 1)
        entries = mp.load_collections()
        entry = next(item for item in entries if item["id"] == saved["id"])
        self.assertEqual(entry["name"], "Proxy Captures")
        collection = entry["collection"]
        self.assertEqual(len(collection["item"]), 1)
        item = collection["item"][0]
        self.assertEqual(item["name"], "GET /one")
        self.assertEqual(item["request"]["method"], "GET")
        self.assertEqual(item["request"]["url"]["raw"], self._url(self.upstream, "/one"))
        header_keys = [header["key"].lower() for header in item["request"]["header"]]
        self.assertNotIn("host", header_keys)
        self.assertNotIn("content-length", header_keys)
        self.assertIn("authorization", header_keys)
        self.assertEqual(len(item["examples"]), 1)
        self.assertEqual(item["examples"][0]["status"], 200)
        self.assertEqual(item["examples"][0]["name"], "Captured response")
        self.assertIn('"kind": "upstream"', item["examples"][0]["body"])

        res = self.client.post(
            "/api/proxy/save-collection",
            json={"name": "Proxy Captures", "captureIds": [second_id]},
        )
        self.assertEqual(res.status_code, 409)
        res = self.client.post(
            "/api/proxy/save-collection", json={"name": "Second Batch", "captureIds": [second_id]}
        )
        self.assertEqual(res.status_code, 201)
        entry = next(item for item in mp.load_collections() if item["id"] == res.get_json()["id"])
        item = entry["collection"]["item"][0]
        self.assertEqual(item["name"], "POST /two")
        self.assertEqual(item["request"]["body"]["mode"], "raw")
        self.assertEqual(item["request"]["body"]["options"]["raw"]["language"], "json")
        self.assertIn('"name": "Ada"', item["request"]["body"]["raw"])

        self.assertEqual(
            self.client.post(
                "/api/proxy/save-collection", json={"name": "Empty", "captureIds": []}
            ).status_code,
            400,
        )
        self.assertEqual(
            self.client.post(
                "/api/proxy/save-collection", json={"name": "Missing", "captureIds": ["nope"]}
            ).status_code,
            404,
        )

    def test_https_capture_with_ca(self):
        self.https_upstream, self.https_tmp = make_https_server()
        self.manager = ProxyManager(pathlib.Path(self.tmp.name) / "ca-https", ssl_insecure=True)
        mp.proxy_manager = self.manager
        self.start_proxy()
        ca_path = self.manager.ca_file()
        self.assertTrue(ca_path.exists())
        response = proxy_request(
            self.proxy_url,
            "GET",
            f"https://localhost:{self.https_upstream.server_address[1]}/secure?x=1",
            verify=str(ca_path),
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["kind"], "upstream")
        status = self.wait_status(lambda data: len(data["captures"]) == 1)
        detail = self.client.get(f"/api/proxy/captures/{status['captures'][0]['id']}").get_json()
        self.assertIn("https://localhost:", detail["url"])
        self.assertIn("/secure?x=1", detail["url"])
        self.assertEqual(detail["status"], 200)
        self.assertIn('"kind": "upstream"', detail["response"]["body"])


if __name__ == "__main__":
    unittest.main()
