"""Local capture proxy for Mini Postman, built on mitmproxy.

mitmproxy owns the network side: HTTP/1.1, HTTP/2, HTTPS interception and
certificate generation. This module adds the capture store, breakpoints, mock
redirect and collection building used by the Flask routes and the web UI.
"""

from __future__ import annotations

import asyncio
import copy
import ipaddress
import re
import shutil
import socket
import threading
import time
import uuid
from http.client import responses as HTTP_REASONS
from pathlib import Path
from urllib.parse import urlsplit

DATA_DIR = Path(__file__).resolve().parent / "data"
DEFAULT_CONFDIR = DATA_DIR / "mitmproxy"
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8080
MAX_CAPTURES = 1000
MAX_BODY_BYTES = 2 * 1024 * 1024
BREAKPOINT_TIMEOUT = 300
MUTABLE_CONFIG_KEYS = {"mockEnabled", "mockTarget", "breakRequest", "breakResponse"}

# Connection-only headers do not belong in a saved collection request.
DROP_REQUEST_HEADERS = {
    "host",
    "content-length",
    "connection",
    "proxy-connection",
    "transfer-encoding",
    "proxy-authorization",
    "keep-alive",
    "upgrade",
    "te",
    "trailer",
    "http2-settings",
}

METHOD_TOKEN = re.compile(r"^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$")


class ProxyError(Exception):
    """An error with an HTTP status for the Flask routes."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status


# --------------------------------------------------------------------------- #
# Settings and small helpers
# --------------------------------------------------------------------------- #
def default_config() -> dict:
    return {
        "host": DEFAULT_HOST,
        "port": DEFAULT_PORT,
        "mockEnabled": False,
        "mockTarget": "",
        "breakRequest": False,
        "breakResponse": False,
    }


def _is_local_host(host: str) -> bool:
    value = str(host or "").strip().lower().strip("[]")
    if value in {"localhost", "0.0.0.0", "::"}:
        return True
    try:
        address = ipaddress.ip_address(value)
    except ValueError:
        return False
    return address.is_loopback or address.is_unspecified


def parse_mock_target(value: str) -> dict:
    if not isinstance(value, str) or not value.strip():
        raise ProxyError("Enter a mock target, for example 127.0.0.1:9000")
    text = value.strip()
    if "://" not in text:
        text = "http://" + text
    parts = urlsplit(text)
    scheme = parts.scheme.lower()
    if scheme not in {"http", "https"}:
        raise ProxyError("Mock target must start with http:// or https://")
    if parts.path not in {"", "/"} or parts.query or parts.fragment:
        raise ProxyError("Mock target must contain only host and port, for example 127.0.0.1:9000")
    host = parts.hostname
    if not host:
        raise ProxyError("Mock target must include a host, for example 127.0.0.1:9000")
    try:
        port = parts.port
    except ValueError as exc:
        raise ProxyError("Mock target port is not valid") from exc
    if port is None:
        raise ProxyError("Mock target must include a port, for example 127.0.0.1:9000")
    netloc = f"[{host}]:{port}" if ":" in host else f"{host}:{port}"
    return {
        "scheme": scheme,
        "host": host,
        "port": port,
        "netloc": netloc,
        "url": f"{scheme}://{netloc}",
    }


def _mock_loop(config: dict, target: dict) -> bool:
    """True when the mock target resolves to the proxy listener itself."""
    if int(target["port"]) != int(config["port"]):
        return False
    listen_host = str(config.get("host") or "").lower().strip("[]")
    target_host = str(target["host"]).lower().strip("[]")
    if listen_host in {"0.0.0.0", "::", ""}:
        return _is_local_host(target_host)
    if target_host == listen_host:
        return True
    return _is_local_host(listen_host) and _is_local_host(target_host)


def normalize_config(payload, base: dict | None = None) -> dict:
    if payload is None:
        payload = {}
    if not isinstance(payload, dict):
        raise ProxyError("Proxy settings must be an object")
    cfg = default_config()
    if base:
        cfg.update({key: base[key] for key in cfg if key in base})

    if "host" in payload:
        raw = payload.get("host")
        if not isinstance(raw, str) or not raw.strip():
            raise ProxyError("Listen IP is required")
        host = raw.strip()
        try:
            ipaddress.ip_address(host)
        except ValueError as exc:
            raise ProxyError("Listen IP must be an IP address, for example 0.0.0.0 or 127.0.0.1") from exc
        cfg["host"] = host

    if "port" in payload:
        raw = payload.get("port")
        if isinstance(raw, bool):
            raise ProxyError("Port must be a number from 1 to 65535")
        try:
            port = int(raw)
        except (TypeError, ValueError) as exc:
            raise ProxyError("Port must be a number from 1 to 65535") from exc
        if not 1 <= port <= 65535:
            raise ProxyError("Port must be a number from 1 to 65535")
        cfg["port"] = port

    for key in ("mockEnabled", "breakRequest", "breakResponse"):
        if key in payload:
            cfg[key] = bool(payload[key])

    if "mockTarget" in payload:
        raw = payload.get("mockTarget")
        cfg["mockTarget"] = raw.strip() if isinstance(raw, str) else ""

    if cfg["mockTarget"]:
        cfg["mockTarget"] = parse_mock_target(cfg["mockTarget"])["url"]

    if cfg["mockEnabled"]:
        if not cfg["mockTarget"]:
            raise ProxyError("Enter a mock target, for example 127.0.0.1:9000")
        target = parse_mock_target(cfg["mockTarget"])
        if _mock_loop(cfg, target):
            raise ProxyError("Mock target points to the proxy itself. Use a different port.")

    return cfg


def _validate_method(value) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ProxyError("Request method is required")
    method = value.strip().upper()
    if not METHOD_TOKEN.match(method):
        raise ProxyError("Request method is not valid")
    return method


def _validate_url(value) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ProxyError("URL is required")
    url = value.strip()
    if any(ch.isspace() for ch in url):
        raise ProxyError("URL must not contain spaces")
    parts = urlsplit(url)
    if parts.scheme.lower() not in {"http", "https"} or not parts.hostname:
        raise ProxyError("URL must start with http:// or https:// and include a host")
    try:
        parts.port
    except ValueError as exc:
        raise ProxyError("URL port is not valid") from exc
    return url


def _parse_headers_payload(value) -> list[list[str]]:
    if not isinstance(value, list):
        raise ProxyError("'headers' must be a list of [key, value] pairs")
    headers: list[list[str]] = []
    for entry in value:
        if not isinstance(entry, (list, tuple)) or len(entry) != 2:
            raise ProxyError("Each header must be a [key, value] pair")
        key = str(entry[0]).strip()
        val = str(entry[1])
        if not key:
            raise ProxyError("Header name cannot be empty")
        if any(ch in key or ch in val for ch in "\r\n"):
            raise ProxyError("Header names and values cannot contain line breaks")
        headers.append([key, val])
    return headers


def _request_edits(payload: dict) -> dict:
    edits: dict = {}
    if payload.get("method") is not None:
        edits["method"] = _validate_method(payload["method"])
    if payload.get("url") is not None:
        edits["url"] = _validate_url(payload["url"])
    if payload.get("headers") is not None:
        edits["headers"] = _parse_headers_payload(payload["headers"])
    if payload.get("body") is not None:
        if not isinstance(payload["body"], str):
            raise ProxyError("Request body must be text")
        edits["body"] = payload["body"]
    return edits


def _response_edits(payload: dict) -> dict:
    edits: dict = {}
    raw_status = payload.get("status", payload.get("statusCode"))
    if raw_status is not None:
        if isinstance(raw_status, bool):
            raise ProxyError("Status must be a number from 100 to 599")
        try:
            status = int(raw_status)
        except (TypeError, ValueError) as exc:
            raise ProxyError("Status must be a number from 100 to 599") from exc
        if not 100 <= status <= 599:
            raise ProxyError("Status must be a number from 100 to 599")
        edits["status"] = status
    if payload.get("headers") is not None:
        edits["headers"] = _parse_headers_payload(payload["headers"])
    if payload.get("body") is not None:
        if not isinstance(payload["body"], str):
            raise ProxyError("Response body must be text")
        edits["body"] = payload["body"]
    return edits


# --------------------------------------------------------------------------- #
# Capture data helpers
# --------------------------------------------------------------------------- #
def _headers_list(headers) -> list[list[str]]:
    return [[str(key), str(value)] for key, value in headers.items(multi=True)]


def _looks_binary(raw: bytes, content_type: str) -> bool:
    ctype = (content_type or "").split(";")[0].strip().lower()
    if ctype.startswith(("image/", "audio/", "video/", "font/")):
        return True
    if ctype in {
        "application/octet-stream",
        "application/pdf",
        "application/zip",
        "application/gzip",
        "application/x-tar",
    }:
        return True
    return b"\x00" in raw[:4096]


def _body_info(content: bytes | None, content_type: str) -> dict:
    raw = content or b""
    size = len(raw)
    truncated = size > MAX_BODY_BYTES
    sample = raw[:MAX_BODY_BYTES]
    if _looks_binary(sample, content_type):
        return {"body": "", "bodyBinary": True, "bodyTruncated": truncated, "bodySize": size}
    try:
        text = sample.decode("utf-8")
    except UnicodeDecodeError:
        text = sample.decode("utf-8", errors="replace")
        if text.count("\ufffd") > max(3, len(text) // 20):
            return {"body": "", "bodyBinary": True, "bodyTruncated": truncated, "bodySize": size}
    return {"body": text, "bodyBinary": False, "bodyTruncated": truncated, "bodySize": size}


def _request_info(req) -> dict:
    return {
        "method": req.method,
        "url": req.pretty_url,
        "headers": _headers_list(req.headers),
        **_body_info(req.content, req.headers.get("content-type", "")),
    }


def _response_info(resp) -> dict:
    return {
        "status": resp.status_code,
        "statusText": resp.reason or "",
        "headers": _headers_list(resp.headers),
        **_body_info(resp.content, resp.headers.get("content-type", "")),
    }


def _synthetic_response_info(message: str) -> dict:
    raw = message.encode("utf-8")
    return {
        "status": 502,
        "statusText": "Bad Gateway",
        "headers": [["Content-Type", "text/plain"], ["Content-Length", str(len(raw))]],
        **_body_info(raw, "text/plain"),
    }


def _host_header(scheme: str, host: str, port: int) -> str:
    default_port = 443 if scheme == "https" else 80
    host_part = f"[{host}]" if ":" in host and not host.startswith("[") else host
    if port and int(port) != default_port:
        return f"{host_part}:{port}"
    return host_part


def _apply_request_edits(flow, edits: dict, pending: dict) -> bool:
    from mitmproxy import http

    changed = False
    if "method" in edits and edits["method"] != flow.request.method:
        flow.request.method = edits["method"]
        changed = True
    if "url" in edits and edits["url"] != flow.request.pretty_url:
        flow.request.url = edits["url"]
        changed = True
    if "headers" in edits:
        current = _headers_list(flow.request.headers)
        if edits["headers"] != current:
            flow.request.headers = http.Headers(
                [(str(k).encode("utf-8"), str(v).encode("utf-8")) for k, v in edits["headers"]]
            )
            changed = True
    if not (pending.get("bodyBinary") or pending.get("bodyTruncated")) and "body" in edits:
        current_text = (flow.request.content or b"").decode("utf-8", errors="replace")
        if edits["body"] != current_text:
            flow.request.content = edits["body"].encode("utf-8")
            if flow.request.headers.get("content-encoding"):
                del flow.request.headers["content-encoding"]
            changed = True
    return changed


def _apply_response_edits(flow, edits: dict, pending: dict) -> bool:
    from mitmproxy import http

    resp = flow.response
    changed = False
    if "status" in edits and edits["status"] != resp.status_code:
        resp.status_code = edits["status"]
        resp.reason = HTTP_REASONS.get(edits["status"], "")
        changed = True
    if "headers" in edits:
        current = _headers_list(resp.headers)
        if edits["headers"] != current:
            resp.headers = http.Headers(
                [(str(k).encode("utf-8"), str(v).encode("utf-8")) for k, v in edits["headers"]]
            )
            changed = True
    if not (pending.get("responseBodyBinary") or pending.get("responseBodyTruncated")) and "body" in edits:
        current_text = (resp.content or b"").decode("utf-8", errors="replace")
        if edits["body"] != current_text:
            resp.content = edits["body"].encode("utf-8")
            if resp.headers.get("content-encoding"):
                del resp.headers["content-encoding"]
            changed = True
    return changed


# --------------------------------------------------------------------------- #
# mitmproxy addon
# --------------------------------------------------------------------------- #
class _CaptureAddon:
    def __init__(self, manager: "ProxyManager"):
        self.manager = manager

    def running(self):
        self.manager._on_running()

    def request(self, flow):
        self.manager._handle_request(flow)

    def response(self, flow):
        self.manager._handle_response(flow)

    def error(self, flow):
        self.manager._handle_error(flow)


# --------------------------------------------------------------------------- #
# Manager
# --------------------------------------------------------------------------- #
class ProxyManager:
    def __init__(self, confdir: Path | str | None = None, ssl_insecure: bool = False):
        self.confdir = Path(confdir) if confdir else DEFAULT_CONFDIR
        self.ssl_insecure = ssl_insecure
        self.breakpoint_timeout = BREAKPOINT_TIMEOUT
        self._lock = threading.RLock()
        self._config = default_config()
        self._captures: dict[str, dict] = {}
        self._dropped_captures = 0
        self._pending: dict[str, dict] = {}
        self._timers: dict[str, threading.Timer] = {}
        # Flow objects are only touched on the proxy event loop.
        self._flows: dict[str, object] = {}
        self._flow_ids: dict[int, str] = {}
        self._master = None
        self._loop: asyncio.AbstractEventLoop | None = None
        self._thread: threading.Thread | None = None
        self._addon = None
        self._ready: threading.Event | None = None
        self._running = False
        self._error = ""
        self._bound = {"host": DEFAULT_HOST, "port": DEFAULT_PORT}

    # ---- lifecycle -------------------------------------------------------
    def _on_running(self):
        with self._lock:
            self._running = True
            self._error = ""
            if self._ready:
                self._ready.set()

    def _run(self, loop: asyncio.AbstractEventLoop, addon: _CaptureAddon):
        asyncio.set_event_loop(loop)
        try:
            from mitmproxy import options
            from mitmproxy.tools.dump import DumpMaster

            opts = options.Options(
                listen_host=self._bound["host"],
                listen_port=self._bound["port"],
                confdir=str(self.confdir),
                http2=True,
                ssl_insecure=self.ssl_insecure,
            )
            master = DumpMaster(opts, loop=loop, with_termlog=False, with_dumper=False)
            master.addons.add(addon)
            self._master = master
            try:
                loop.run_until_complete(master.run())
            finally:
                # mitmproxy's CLI closes sockets when the process exits. When
                # embedded, stop the listening servers ourselves so the port is
                # free for the next Start.
                try:
                    pservers = master.addons.get("proxyserver")
                    if pservers is not None:
                        loop.run_until_complete(pservers.servers.update([]))
                except Exception:
                    pass
        except BaseException as exc:  # SystemExit is raised by mitmproxy startup errors.
            if isinstance(exc, (KeyboardInterrupt, SystemExit)):
                message = "Proxy could not start. Check the IP and port."
            else:
                message = str(exc) or "Proxy could not start"
            with self._lock:
                self._error = message
        finally:
            with self._lock:
                self._running = False
                self._master = None
                if self._ready:
                    self._ready.set()
            try:
                loop.close()
            except Exception:
                pass

    def _check_bind(self, host: str, port: int):
        family = socket.AF_INET6 if ":" in host else socket.AF_INET
        sock = socket.socket(family, socket.SOCK_STREAM)
        try:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.bind((host, port))
        except OSError as exc:
            reason = exc.strerror or str(exc)
            raise ProxyError(f"Cannot listen on {host}:{port}: {reason}", 409) from exc
        finally:
            sock.close()

    def start(self, payload=None) -> dict:
        with self._lock:
            if self._running:
                raise ProxyError("Proxy is already running", 409)
            if self._thread and self._thread.is_alive():
                raise ProxyError("Proxy is still stopping. Try again.", 409)
            old_config = dict(self._config)
            config = normalize_config(payload, base=None)

        host, port = config["host"], config["port"]
        self._check_bind(host, port)

        loop = asyncio.new_event_loop()
        ready = threading.Event()
        addon = _CaptureAddon(self)
        thread = threading.Thread(target=self._run, args=(loop, addon), name="mini-postman-proxy", daemon=True)
        with self._lock:
            self._config = config
            self._bound = {"host": host, "port": port}
            self._error = ""
            self._loop = loop
            self._ready = ready
            self._addon = addon
            self._thread = thread
        thread.start()
        ready.wait(8)

        with self._lock:
            ok = self._running and not self._error
            error = self._error
            master = self._master
        if not ok:
            if thread.is_alive():
                if master is not None:
                    try:
                        loop.call_soon_threadsafe(master.shutdown)
                    except Exception:
                        pass
                thread.join(2)
            with self._lock:
                self._running = False
                self._loop = None
                self._thread = None
                self._master = None
                self._addon = None
                self._config = old_config
            raise ProxyError(error or "Proxy could not start. Check the IP and port.", 500)

        with self._lock:
            self._cancel_timers_locked()
            self._pending.clear()
            self._captures.clear()
            self._dropped_captures = 0
            self._flows.clear()
            self._flow_ids.clear()
            return self._status_locked()

    def stop(self) -> dict:
        with self._lock:
            loop = self._loop
            master = self._master
            thread = self._thread
            running = self._running
        if loop is not None and master is not None:
            try:
                loop.call_soon_threadsafe(self._shutdown_on_loop)
            except RuntimeError:
                pass
        if thread is not None and thread.is_alive():
            thread.join(5)
        with self._lock:
            self._running = False
            self._master = None
            self._loop = None
            self._thread = None
            self._addon = None
            self._cancel_timers_locked()
            self._pending.clear()
            self._flows.clear()
            self._flow_ids.clear()
            if running:
                self._error = ""
            return self._status_locked()

    def _shutdown_on_loop(self):
        from mitmproxy import http

        with self._lock:
            flows = list(self._flows.values())
            for cid in list(self._pending):
                capture = self._captures.get(cid)
                timer = self._timers.pop(cid, None)
                if timer:
                    timer.cancel()
                if capture:
                    capture["flags"]["aborted"] = True
                    capture["error"] = "Proxy stopped"
                    capture["status"] = 502
                    capture["statusText"] = "Bad Gateway"
                    capture["response"] = _synthetic_response_info("Proxy stopped")
                    capture["responseSize"] = len(b"Proxy stopped")
            self._pending.clear()
        for flow in flows:
            try:
                if getattr(flow, "intercepted", False):
                    flow.response = http.Response.make(
                        502, b"Proxy stopped", {"Content-Type": "text/plain"}
                    )
                    flow.resume()
            except Exception:
                pass
        if self._master is not None:
            self._master.shutdown()

    def update_config(self, payload) -> dict:
        with self._lock:
            if self._running and isinstance(payload, dict) and any(k in payload for k in ("host", "port")):
                raise ProxyError("Stop the proxy before changing the IP or port.", 409)
            if not isinstance(payload, dict):
                raise ProxyError("Proxy settings must be an object")
            updates = {k: v for k, v in payload.items() if k in MUTABLE_CONFIG_KEYS}
            config = normalize_config(updates, base=self._config)
            self._config = config
            return self._status_locked()

    # ---- capture hooks (called on the proxy event loop) ------------------
    def _new_capture_locked(self, flow) -> dict:
        req = flow.request
        req_info = _request_info(req)
        cid = uuid.uuid4().hex[:12]
        capture = {
            "id": cid,
            "startedAt": int(time.time() * 1000),
            "startedPerf": time.perf_counter(),
            "method": req.method,
            "url": req.pretty_url,
            "receivedUrl": req.pretty_url,
            "upstreamUrl": "",
            "scheme": req.scheme,
            "host": req.host,
            "port": req.port,
            "path": req.path,
            "request": req_info,
            "response": None,
            "status": None,
            "statusText": "",
            "durationMs": 0,
            "error": "",
            "mockTarget": "",
            "requestSize": req_info["bodySize"],
            "responseSize": 0,
            "flags": {
                "mock": False,
                "requestEdited": False,
                "responseEdited": False,
                "aborted": False,
                "timedOut": False,
            },
        }
        return capture

    def _trim_captures_locked(self):
        while len(self._captures) >= MAX_CAPTURES:
            victim = next((cid for cid in self._captures if cid not in self._pending), None)
            if victim is None:
                return
            self._captures.pop(victim, None)
            self._dropped_captures += 1

    def _handle_request(self, flow):
        with self._lock:
            self._trim_captures_locked()
            capture = self._new_capture_locked(flow)
            cid = capture["id"]
            self._captures[cid] = capture
            self._flow_ids[id(flow)] = cid
            self._flows[cid] = flow
            cfg = dict(self._config)
            intercept = False
            if cfg["breakRequest"]:
                self._pending[cid] = self._make_pending_locked(capture, "request")
                self._start_timer_locked(cid)
                intercept = True
        if intercept:
            flow.intercept()
            return
        self._apply_mock(flow, cid)

    def _handle_response(self, flow):
        cid = self._flow_ids.get(id(flow))
        if not cid:
            return
        with self._lock:
            capture = self._captures.get(cid)
            if capture is None:
                self._finish_flow_locked(cid, flow)
                return
            resp = flow.response
            if resp is None:
                capture["error"] = capture.get("error") or "No response"
                capture["durationMs"] = int((time.perf_counter() - capture["startedPerf"]) * 1000)
                self._finish_flow_locked(cid, flow)
                return
            info = _response_info(resp)
            capture["response"] = info
            capture["status"] = info["status"]
            capture["statusText"] = info["statusText"]
            capture["responseSize"] = info["bodySize"]
            capture["durationMs"] = int((time.perf_counter() - capture["startedPerf"]) * 1000)
            cfg = dict(self._config)
            intercept = False
            if not capture["flags"]["aborted"] and cfg["breakResponse"]:
                self._pending[cid] = self._make_pending_locked(capture, "response")
                self._start_timer_locked(cid)
                intercept = True
            else:
                self._finish_flow_locked(cid, flow)
        if intercept:
            flow.intercept()

    def _handle_error(self, flow):
        cid = self._flow_ids.get(id(flow))
        if not cid:
            return
        with self._lock:
            capture = self._captures.get(cid)
            if capture:
                err = getattr(getattr(flow, "error", None), "msg", "") or "Proxy error"
                capture["error"] = str(err)
                capture["durationMs"] = int((time.perf_counter() - capture["startedPerf"]) * 1000)
                self._drop_pending_locked(cid)
                self._finish_flow_locked(cid, flow)

    def _finish_flow_locked(self, cid: str, flow):
        self._flows.pop(cid, None)
        self._flow_ids.pop(id(flow), None)

    def _apply_mock(self, flow, cid: str) -> bool:
        from mitmproxy import http

        with self._lock:
            cfg = dict(self._config)
            capture = self._captures.get(cid)
            bound = dict(self._bound)
        if not cfg["mockEnabled"] or not cfg["mockTarget"]:
            return True
        try:
            target = parse_mock_target(cfg["mockTarget"])
        except ProxyError as exc:
            message = exc.message
            flow.response = http.Response.make(502, message.encode("utf-8"), {"Content-Type": "text/plain"})
            with self._lock:
                if capture:
                    capture["flags"]["aborted"] = True
                    capture["error"] = message
                    capture["status"] = 502
                    capture["statusText"] = "Bad Gateway"
                    capture["response"] = _synthetic_response_info(message)
                    capture["responseSize"] = len(message.encode("utf-8"))
            return False
        if _mock_loop({"host": bound.get("host") or cfg["host"], "port": bound.get("port") or cfg["port"]}, target):
            message = "Mock target points to the proxy itself. Use a different port."
            flow.response = http.Response.make(502, message.encode("utf-8"), {"Content-Type": "text/plain"})
            with self._lock:
                if capture:
                    capture["flags"]["aborted"] = True
                    capture["error"] = message
                    capture["status"] = 502
                    capture["statusText"] = "Bad Gateway"
                    capture["response"] = _synthetic_response_info(message)
                    capture["responseSize"] = len(message.encode("utf-8"))
                    capture["durationMs"] = int((time.perf_counter() - capture["startedPerf"]) * 1000)
            return False

        req = flow.request
        original_scheme = req.scheme
        original_host = req.host
        original_port = req.port
        original_host_header = req.headers.get("Host") or _host_header(original_scheme, original_host, original_port)
        req.scheme = target["scheme"]
        req.host = target["host"]
        req.port = target["port"]
        req.headers["Host"] = target["netloc"]
        req.headers["X-Forwarded-Host"] = original_host_header
        req.headers["X-Forwarded-Proto"] = original_scheme
        with self._lock:
            if capture:
                capture["flags"]["mock"] = True
                capture["mockTarget"] = target["url"]
                capture["upstreamUrl"] = req.pretty_url
        return True

    def _make_pending_locked(self, capture: dict, phase: str) -> dict:
        req = capture["request"]
        resp = capture.get("response") or {}
        return {
            "id": capture["id"],
            "phase": phase,
            "createdAt": int(time.time() * 1000),
            "method": req.get("method") or capture["method"],
            "url": req.get("url") or capture["url"],
            "headers": copy.deepcopy(req.get("headers") or []),
            "body": req.get("body") or "",
            "bodyBinary": bool(req.get("bodyBinary")),
            "bodyTruncated": bool(req.get("bodyTruncated")),
            "status": resp.get("status"),
            "statusText": resp.get("statusText") or "",
            "responseHeaders": copy.deepcopy(resp.get("headers") or []),
            "responseBody": resp.get("body") or "",
            "responseBodyBinary": bool(resp.get("bodyBinary")),
            "responseBodyTruncated": bool(resp.get("bodyTruncated")),
        }

    def _start_timer_locked(self, cid: str):
        timer = threading.Timer(self.breakpoint_timeout, self._timeout_pending, args=(cid,))
        timer.daemon = True
        self._timers[cid] = timer
        timer.start()

    def _cancel_timers_locked(self):
        for timer in self._timers.values():
            timer.cancel()
        self._timers.clear()

    def _drop_pending_locked(self, cid: str):
        self._pending.pop(cid, None)
        timer = self._timers.pop(cid, None)
        if timer:
            timer.cancel()

    def _timeout_pending(self, cid: str):
        with self._lock:
            if cid not in self._pending:
                return
            loop = self._loop
        if loop is not None:
            try:
                loop.call_soon_threadsafe(self._apply_breakpoint, cid, "continue", None, True)
            except RuntimeError:
                pass

    def _apply_breakpoint(self, cid: str, action: str, edits: dict | None = None, timed_out: bool = False):
        from mitmproxy import http

        with self._lock:
            pending = self._pending.pop(cid, None)
            timer = self._timers.pop(cid, None)
            capture = self._captures.get(cid)
            flow = self._flows.get(cid)
        if timer:
            timer.cancel()
        if pending is None or capture is None or flow is None:
            return
        phase = pending["phase"]
        if timed_out:
            with self._lock:
                capture["flags"]["timedOut"] = True

        if action == "abort":
            message = "Aborted by proxy breakpoint"
            with self._lock:
                capture["flags"]["aborted"] = True
                capture["error"] = "Aborted by user"
                capture["status"] = 502
                capture["statusText"] = "Bad Gateway"
                capture["response"] = _synthetic_response_info(message)
                capture["responseSize"] = len(message.encode("utf-8"))
                capture["durationMs"] = int((time.perf_counter() - capture["startedPerf"]) * 1000)
            try:
                flow.response = http.Response.make(502, message.encode("utf-8"), {"Content-Type": "text/plain"})
                flow.resume()
            except Exception:
                try:
                    flow.resume()
                except Exception:
                    pass
            if phase == "response":
                with self._lock:
                    self._finish_flow_locked(cid, flow)
            return

        try:
            if phase == "request":
                if edits:
                    changed = _apply_request_edits(flow, edits, pending)
                    if changed:
                        with self._lock:
                            capture["flags"]["requestEdited"] = True
                            info = _request_info(flow.request)
                            capture["request"] = info
                            capture["method"] = flow.request.method
                            capture["url"] = flow.request.pretty_url
                            capture["scheme"] = flow.request.scheme
                            capture["host"] = flow.request.host
                            capture["port"] = flow.request.port
                            capture["path"] = flow.request.path
                            capture["requestSize"] = info["bodySize"]
                self._apply_mock(flow, cid)
                flow.resume()
            else:
                if edits:
                    changed = _apply_response_edits(flow, edits, pending)
                    if changed:
                        with self._lock:
                            capture["flags"]["responseEdited"] = True
                            info = _response_info(flow.response)
                            capture["response"] = info
                            capture["status"] = info["status"]
                            capture["statusText"] = info["statusText"]
                            capture["responseSize"] = info["bodySize"]
                flow.resume()
                with self._lock:
                    self._finish_flow_locked(cid, flow)
        except Exception as exc:
            with self._lock:
                capture["error"] = f"Breakpoint edit failed: {exc}"
                if phase == "response":
                    self._finish_flow_locked(cid, flow)
            try:
                flow.resume()
            except Exception:
                pass

    # ---- public API ------------------------------------------------------
    def _summary(self, capture: dict) -> dict:
        req = capture.get("request") or {}
        resp = capture.get("response") or {}
        return {
            "id": capture["id"],
            "startedAt": capture["startedAt"],
            "method": capture["method"],
            "url": capture["url"],
            "receivedUrl": capture["receivedUrl"],
            "host": capture["host"],
            "path": capture["path"],
            "status": capture.get("status"),
            "statusText": capture.get("statusText") or "",
            "durationMs": capture.get("durationMs") or 0,
            "error": capture.get("error") or "",
            "mockTarget": capture.get("mockTarget") or "",
            "flags": dict(capture.get("flags") or {}),
            "requestSize": capture.get("requestSize") or 0,
            "responseSize": capture.get("responseSize") or 0,
            "binary": bool(req.get("bodyBinary") or resp.get("bodyBinary")),
            "truncated": bool(req.get("bodyTruncated") or resp.get("bodyTruncated")),
        }

    def _detail(self, capture: dict) -> dict:
        detail = copy.deepcopy(capture)
        detail.pop("startedPerf", None)
        return detail

    def _status_locked(self) -> dict:
        ca_path = self.ca_file()
        return {
            "running": self._running,
            "host": self._bound.get("host") or self._config["host"],
            "port": self._bound.get("port") or self._config["port"],
            "config": dict(self._config),
            "error": self._error,
            "pendingCount": len(self._pending),
            "pending": [copy.deepcopy(item) for item in self._pending.values()],
            "captures": [self._summary(capture) for capture in self._captures.values()],
            "captureLimit": MAX_CAPTURES,
            "droppedCaptures": self._dropped_captures,
            "caReady": ca_path.exists(),
            "caUrl": "/api/proxy/ca",
        }

    def status(self) -> dict:
        with self._lock:
            return self._status_locked()

    def get_capture(self, cid: str) -> dict:
        with self._lock:
            capture = self._captures.get(cid)
            if capture is None:
                raise ProxyError("Captured call not found", 404)
            return self._detail(capture)

    def pending(self) -> list[dict]:
        with self._lock:
            return [copy.deepcopy(item) for item in self._pending.values()]

    def clear_captures(self) -> dict:
        with self._lock:
            if self._pending:
                raise ProxyError("Resolve waiting breakpoints first.", 409)
            self._captures.clear()
            self._dropped_captures = 0
            return self._status_locked()

    def _schedule_breakpoint(self, cid: str, action: str, edits: dict | None = None) -> dict:
        with self._lock:
            pending = self._pending.get(cid)
            if pending is None:
                raise ProxyError("No waiting breakpoint for this call", 404)
            loop = self._loop
            if not self._running or loop is None:
                raise ProxyError("Proxy is not running", 409)
        if loop is not None:
            try:
                loop.call_soon_threadsafe(self._apply_breakpoint, cid, action, edits, False)
            except RuntimeError as exc:
                raise ProxyError("Proxy is not running", 409) from exc
        return {"ok": True}

    def continue_breakpoint(self, cid: str, payload) -> dict:
        if payload is None:
            payload = {}
        if not isinstance(payload, dict):
            raise ProxyError("Breakpoint edits must be an object")
        with self._lock:
            pending = self._pending.get(cid)
        if pending is None:
            raise ProxyError("No waiting breakpoint for this call", 404)
        edits = _request_edits(payload) if pending["phase"] == "request" else _response_edits(payload)
        return self._schedule_breakpoint(cid, "continue", edits)

    def abort_breakpoint(self, cid: str) -> dict:
        return self._schedule_breakpoint(cid, "abort")

    def ca_file(self) -> Path:
        return self.confdir / "mitmproxy-ca-cert.pem"

    def reset_ca(self) -> dict:
        with self._lock:
            if self._running:
                raise ProxyError("Stop the proxy before resetting the CA.", 409)
            shutil.rmtree(self.confdir, ignore_errors=True)
            return self._status_locked()

    def selected_captures(self, ids) -> list[dict]:
        if not isinstance(ids, list) or not ids:
            raise ProxyError("Select at least one captured call")
        wanted = {str(item) for item in ids}
        with self._lock:
            selected = [copy.deepcopy(capture) for capture in self._captures.values() if capture["id"] in wanted]
        if not selected:
            raise ProxyError("No matching captured calls were found", 404)
        return selected


def build_collection(name: str, captures: list[dict]) -> dict:
    """Turn selected captures into a Postman v2.1 collection."""
    collection_name = str(name or "").strip()
    if not collection_name:
        raise ProxyError("Collection name is required")
    if len(collection_name) > 200:
        raise ProxyError("Collection name is too long")

    items = []
    used_names: dict[str, int] = {}
    for capture in captures:
        req = capture.get("request") or {}
        method = str(req.get("method") or capture.get("method") or "GET").upper()
        url = str(capture.get("url") or req.get("url") or capture.get("receivedUrl") or "").strip()
        if not url:
            continue
        path = urlsplit(url).path or "/"
        base_name = f"{method} {path}"
        used_names[base_name] = used_names.get(base_name, 0) + 1
        item_name = base_name if used_names[base_name] == 1 else f"{base_name} ({used_names[base_name]})"

        headers = []
        content_type = ""
        for pair in req.get("headers") or []:
            if not isinstance(pair, (list, tuple)) or len(pair) != 2:
                continue
            key, value = str(pair[0]), str(pair[1])
            if key.lower() in DROP_REQUEST_HEADERS:
                continue
            if key.lower() == "content-type":
                content_type = value
            headers.append({"key": key, "value": value})

        request_obj = {"method": method, "header": headers, "url": {"raw": url}}
        body = req.get("body") or ""
        if body and not req.get("bodyBinary") and not req.get("bodyTruncated"):
            lower_type = content_type.lower()
            if "json" in lower_type:
                language = "json"
            elif "xml" in lower_type:
                language = "xml"
            elif "html" in lower_type:
                language = "html"
            elif "javascript" in lower_type:
                language = "javascript"
            else:
                language = "text"
            request_obj["body"] = {
                "mode": "raw",
                "raw": body,
                "options": {"raw": {"language": language}},
            }

        item = {"name": item_name, "request": request_obj}
        resp = capture.get("response") or {}
        flags = capture.get("flags") or {}
        if resp and not flags.get("aborted") and resp.get("status") is not None:
            example = {
                "id": f"ex-{uuid.uuid4().hex[:10]}",
                "name": "Captured response",
                "savedAt": int(time.time() * 1000),
                "status": resp.get("status"),
                "statusText": resp.get("statusText") or "",
                "timeMs": int(capture.get("durationMs") or 0),
                "headers": [[str(k), str(v)] for k, v in (resp.get("headers") or [])],
                "body": "" if resp.get("bodyBinary") else (resp.get("body") or ""),
            }
            item["examples"] = [example]

        if req.get("bodyBinary") or req.get("bodyTruncated"):
            item["description"] = "The captured request body was binary or cut at 2 MB, so it was not saved."
        elif resp.get("bodyBinary"):
            item["description"] = "The captured response body was binary, so the saved example has an empty body."
        items.append(item)

    if not items:
        raise ProxyError("No valid captured calls to save")

    return {
        "info": {
            "name": collection_name,
            "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
        },
        "item": items,
    }


proxy_manager = ProxyManager()
