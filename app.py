"""Mini Postman: API testing with collections, environments, test scripts, reports, test data and matrices."""

from __future__ import annotations

import ast
import base64
import binascii
import hashlib
import html
import ipaddress
import json
import os
import re
import secrets
import shlex
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import uuid
from http.cookiejar import Cookie
from pathlib import Path
from urllib.parse import quote, urlencode, urlsplit

import requests
from flask import Flask, jsonify, render_template, request, send_file
from xeger import Xeger

from proxy_capture import ProxyError, build_collection, proxy_manager

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 20 * 1024 * 1024

DATA_DIR = Path(__file__).resolve().parent / "data"
DATA_DIR.mkdir(exist_ok=True)
COLLECTIONS_PATH = DATA_DIR / "collections.json"
ENVIRONMENTS_PATH = DATA_DIR / "environments.json"
TEST_DATA_PATH = DATA_DIR / "testdata.json"
HISTORY_PATH = DATA_DIR / "history.json"
REPORTS_PATH = DATA_DIR / "reports.json"
COOKIES_PATH = DATA_DIR / "cookies.json"
TOKENS_PATH = DATA_DIR / "tokens.json"
DATASET_MODES = {"manual", "script", "regex", "rule"}
DATASET_ROW_LIMIT = 500
HISTORY_LIMIT = 50
REPORT_LIMIT = 10


# --------------------------------------------------------------------------- #
# Storage helpers
# --------------------------------------------------------------------------- #
def _backup_path(path: Path) -> Path:
    return path.with_name(path.name + ".bak")


def _load(path: Path, default):
    """Read a JSON file. Use the last good backup if the file is broken."""
    for candidate in (path, _backup_path(path)):
        if not candidate.exists():
            continue
        try:
            return json.loads(candidate.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            continue
    return default


def _fsync_dir(directory: Path) -> None:
    """Make the rename durable. Some systems do not allow this; ignore errors."""
    try:
        fd = os.open(directory, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(fd)
    except OSError:
        pass
    finally:
        os.close(fd)


def _save(path: Path, value) -> None:
    """Write JSON safely: temp file, flush to disk, keep a backup, then rename."""
    payload = json.dumps(value, indent=2, ensure_ascii=False)
    fd, tmp_name = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    tmp = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        if path.exists():
            shutil.copy2(path, _backup_path(path))
        os.replace(tmp, path)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
    _fsync_dir(path.parent)


def load_collections() -> list:
    return _load(COLLECTIONS_PATH, [])


def save_collections(items: list) -> None:
    _save(COLLECTIONS_PATH, items)


def load_environments() -> list:
    return _load(ENVIRONMENTS_PATH, [])


def save_environments(items: list) -> None:
    _save(ENVIRONMENTS_PATH, items)


def load_test_data() -> dict:
    data = _load(TEST_DATA_PATH, {})
    if not isinstance(data, dict):
        data = {}
    datasets = data.get("datasets")
    matrices = data.get("matrices")
    return {
        "datasets": datasets if isinstance(datasets, list) else [],
        "matrices": matrices if isinstance(matrices, list) else [],
    }


def save_test_data(data: dict) -> None:
    _save(TEST_DATA_PATH, data)


def load_history() -> list:
    data = _load(HISTORY_PATH, [])
    return data if isinstance(data, list) else []


def save_history(items: list) -> None:
    _save(HISTORY_PATH, items)


def load_reports() -> list:
    data = _load(REPORTS_PATH, [])
    return data if isinstance(data, list) else []


def save_reports(items: list) -> None:
    _save(REPORTS_PATH, items)


# --------------------------------------------------------------------------- #
# Cookie jar (per scope: environment/global). Stored locally, never auto-masked.
# --------------------------------------------------------------------------- #
def load_cookie_jars() -> dict:
    data = _load(COOKIES_PATH, {})
    return data if isinstance(data, dict) else {}


def save_cookie_jars(data: dict) -> None:
    _save(COOKIES_PATH, data)


def _cookie_scope(scope_id: str | None) -> str:
    scope = str(scope_id or "").strip()
    return scope or "__global__"


def _cookie_domain(host: str, domain: str) -> str:
    value = str(domain or "").lstrip(".").strip().lower() or str(host or "").lower()
    return value


def _cookie_jar_for_scope(scope_id: str | None) -> requests.cookies.RequestsCookieJar:
    jar = requests.cookies.RequestsCookieJar()
    for item in load_cookie_jars().get(_cookie_scope(scope_id), []):
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "")
        if not name:
            continue
        domain = _cookie_domain("", str(item.get("domain") or ""))
        path = str(item.get("path") or "/") or "/"
        value = str(item.get("value") or "")
        expires = item.get("expires")
        try:
            expires_val = int(expires) if expires is not None and str(expires) != "" else None
        except (TypeError, ValueError):
            expires_val = None
        host_only = bool(item.get("hostOnly"))
        cookie = Cookie(
            version=0,
            name=name,
            value=value,
            port=None,
            port_specified=False,
            domain=domain,
            domain_specified=not host_only and bool(domain),
            domain_initial_dot=str(item.get("domain") or "").startswith("."),
            path=path,
            path_specified=True,
            secure=bool(item.get("secure")),
            expires=expires_val,
            discard=expires_val is None,
            comment=None,
            comment_url=None,
            rest={"HttpOnly": str(item.get("httpOnly") or "")},
            rfc2109=False,
        )
        jar.set_cookie(cookie)
    return jar


def _serialize_cookie(cookie, fallback_host: str = "") -> dict:
    domain = _cookie_domain(fallback_host, cookie.domain)
    return {
        "name": cookie.name,
        "value": cookie.value,
        "domain": domain,
        "path": cookie.path or "/",
        "secure": bool(cookie.secure),
        "httpOnly": bool((cookie._rest or {}).get("HttpOnly")),
        "expires": cookie.expires,
        "hostOnly": not bool(cookie.domain_specified),
    }


def _store_scope_cookies(scope_id: str | None, jar: requests.cookies.RequestsCookieJar, host: str = "") -> None:
    data = load_cookie_jars()
    scope = _cookie_scope(scope_id)
    existing = {}
    for item in data.get(scope, []):
        if not isinstance(item, dict):
            continue
        key = (str(item.get("domain") or ""), str(item.get("path") or "/"), str(item.get("name") or ""))
        if key[2]:
            existing[key] = item
    for cookie in jar:
        serialized = _serialize_cookie(cookie, host)
        key = (serialized["domain"], serialized["path"], serialized["name"])
        existing[key] = serialized
    # Drop expired cookies
    now = time.time()
    items = []
    for item in existing.values():
        exp = item.get("expires")
        if isinstance(exp, (int, float)) and exp > 0 and exp < now:
            continue
        items.append(item)
    items.sort(key=lambda c: (c.get("domain", ""), c.get("path", ""), c.get("name", "")))
    data[scope] = items
    save_cookie_jars(data)


def list_scope_cookies(scope_id: str | None) -> list:
    items = load_cookie_jars().get(_cookie_scope(scope_id), [])
    out = []
    now = time.time()
    for item in items:
        if not isinstance(item, dict) or not item.get("name"):
            continue
        exp = item.get("expires")
        if isinstance(exp, (int, float)) and exp > 0 and exp < now:
            continue
        out.append({
            "name": str(item.get("name") or ""),
            "value": str(item.get("value") or ""),
            "domain": str(item.get("domain") or ""),
            "path": str(item.get("path") or "/"),
            "secure": bool(item.get("secure")),
            "httpOnly": bool(item.get("httpOnly")),
            "expires": exp,
            "hostOnly": bool(item.get("hostOnly")),
        })
    out.sort(key=lambda c: (c.get("domain", ""), c.get("path", ""), c.get("name", "")))
    return out


def count_requests(node: dict) -> int:
    total = 0
    for child in node.get("item", []) or []:
        if "request" in child:
            total += 1
        elif "item" in child:
            total += count_requests(child)
    return total


def find_collection(collection_id: str):
    for entry in load_collections():
        if entry.get("id") == collection_id:
            return entry
    return None


# --------------------------------------------------------------------------- #
# Pages
# --------------------------------------------------------------------------- #
@app.get("/")
def index():
    return render_template("index.html")


# --------------------------------------------------------------------------- #
# Collections
# --------------------------------------------------------------------------- #
@app.get("/api/collections")
def list_collections():
    return jsonify(
        [
            {
                "id": entry["id"],
                "name": entry.get("name", "Untitled"),
                "requestCount": count_requests(entry.get("collection", {})),
            }
            for entry in load_collections()
        ]
    )


@app.get("/api/collections/<collection_id>")
def get_collection(collection_id: str):
    entry = find_collection(collection_id)
    if entry is None:
        return jsonify({"error": "Collection not found"}), 404
    return jsonify(entry["collection"])


def _parse_spec_text(text: str):
    """Parse JSON or YAML (if available) spec text."""
    try:
        return json.loads(text)
    except Exception:
        pass
    try:
        import yaml  # type: ignore
    except Exception as exc:
        raise ValueError("File is not valid JSON. For YAML OpenAPI import, install PyYAML.") from exc
    try:
        data = yaml.safe_load(text)
    except Exception as exc:
        raise ValueError("File is not valid JSON/YAML") from exc
    return data


def _openapi_server_url(spec: dict) -> tuple[str, dict]:
    """Return (base URL, server variable defaults) for a spec."""
    defaults: dict[str, str] = {}
    servers = spec.get("servers")
    if isinstance(servers, list) and servers:
        first = servers[0] if isinstance(servers[0], dict) else {}
        url = str(first.get("url") or "").strip()
        if url:
            variables = first.get("variables") if isinstance(first.get("variables"), dict) else {}
            for name, var in variables.items():
                if isinstance(var, dict) and "default" in var:
                    defaults[str(name)] = str(var.get("default"))
                    url = url.replace("{" + str(name) + "}", str(var.get("default")))
            url = re.sub(r"\{([^{}]+)\}", r"{{\1}}", url)
            if url.startswith("http://") or url.startswith("https://"):
                return url.rstrip("/"), defaults
            path = "" if url == "/" else url.rstrip("/")
            if path and not path.startswith("/"):
                path = "/" + path
            return "http://localhost" + path, defaults
    # Swagger 2.0
    host = str(spec.get("host") or "").strip()
    base_path = str(spec.get("basePath") or "").strip()
    if base_path and not base_path.startswith("/"):
        base_path = "/" + base_path
    if base_path == "/":
        base_path = ""
    if host:
        schemes = spec.get("schemes") if isinstance(spec.get("schemes"), list) else []
        scheme = str(schemes[0]) if schemes else "https"
        return f"{scheme}://{host}{base_path}".rstrip("/"), defaults
    return "http://localhost" + base_path.rstrip("/"), defaults


def _resolve_ref(spec: dict, node, depth: int = 0):
    """Resolve a local JSON Pointer $ref and merge sibling keys."""
    if not isinstance(node, dict) or "$ref" not in node or depth > 6:
        return node
    ref = str(node.get("$ref") or "")
    if not ref.startswith("#/"):
        return node
    current = spec
    for raw_part in ref[2:].split("/"):
        part = raw_part.replace("~1", "/").replace("~0", "~")
        if isinstance(current, dict):
            current = current.get(part)
        else:
            current = None
            break
    if not isinstance(current, dict):
        return node
    merged = dict(current)
    for key, value in node.items():
        if key != "$ref":
            merged[key] = value
    return _resolve_ref(spec, merged, depth + 1)


def _security_schemes(spec: dict) -> dict:
    schemes = {}
    swagger = spec.get("securityDefinitions")
    if isinstance(swagger, dict):
        schemes.update(swagger)
    components = spec.get("components") if isinstance(spec.get("components"), dict) else {}
    openapi = components.get("securitySchemes") if isinstance(components.get("securitySchemes"), dict) else {}
    schemes.update(openapi)
    return schemes


def _openapi_oauth_fields(grants: dict, scopes) -> dict:
    fields = {
        "grantType": grants.get("grantType") or "authorization_code",
        "accessTokenUrl": grants.get("accessTokenUrl") or "",
        "clientId": "{{clientId}}",
        "clientSecret": "{{clientSecret}}",
        "scope": " ".join(scopes or []),
    }
    if fields["grantType"] == "authorization_code":
        fields["authUrl"] = grants.get("authUrl") or ""
    return fields


def _scheme_to_auth(scheme: dict, scopes) -> dict | None:
    typ = str(scheme.get("type") or "").lower()
    if typ == "http":
        http_scheme = str(scheme.get("scheme") or "").lower()
        if http_scheme == "bearer":
            return {"type": "bearer", "bearer": [{"key": "token", "value": "{{token}}", "type": "string"}]}
        if http_scheme == "basic":
            return {"type": "basic", "basic": [
                {"key": "username", "value": "{{username}}", "type": "string"},
                {"key": "password", "value": "{{password}}", "type": "string"},
            ]}
    if typ == "basic":
        return {"type": "basic", "basic": [
            {"key": "username", "value": "{{username}}", "type": "string"},
            {"key": "password", "value": "{{password}}", "type": "string"},
        ]}
    if typ == "apikey":
        loc = str(scheme.get("in") or "header").lower()
        key_name = str(scheme.get("name") or "api_key")
        if loc == "query":
            return {"type": "apikey", "apikey": [
                {"key": "key", "value": key_name, "type": "string"},
                {"key": "value", "value": "{{apiKey}}", "type": "string"},
                {"key": "in", "value": "query", "type": "string"},
            ]}
        if loc == "cookie":
            return {"type": "apikey", "apikey": [
                {"key": "key", "value": "Cookie", "type": "string"},
                {"key": "value", "value": f"{key_name}={{{{apiKey}}}}", "type": "string"},
                {"key": "in", "value": "header", "type": "string"},
            ]}
        return {"type": "apikey", "apikey": [
            {"key": "key", "value": key_name, "type": "string"},
            {"key": "value", "value": "{{apiKey}}", "type": "string"},
            {"key": "in", "value": "header", "type": "string"},
        ]}
    if typ == "oauth2":
        flows = scheme.get("flows") if isinstance(scheme.get("flows"), dict) else {}
        grants: dict[str, str] = {}
        scope_names: list[str] = []
        if isinstance(flows, dict) and flows:
            def flow(name):
                value = flows.get(name)
                return value if isinstance(value, dict) else None
            code = flow("authorizationCode")
            client = flow("clientCredentials")
            password = flow("password")
            implicit = flow("implicit")
            if code:
                grants = {"grantType": "authorization_code", "authUrl": str(code.get("authorizationUrl") or ""), "accessTokenUrl": str(code.get("tokenUrl") or "")}
                scope_names = list((code.get("scopes") or {}).keys())
            elif client:
                grants = {"grantType": "client_credentials", "accessTokenUrl": str(client.get("tokenUrl") or "")}
                scope_names = list((client.get("scopes") or {}).keys())
            elif password:
                grants = {"grantType": "password", "accessTokenUrl": str(password.get("tokenUrl") or "")}
                scope_names = list((password.get("scopes") or {}).keys())
            elif implicit:
                grants = {"grantType": "authorization_code", "authUrl": str(implicit.get("authorizationUrl") or ""), "accessTokenUrl": ""}
                scope_names = list((implicit.get("scopes") or {}).keys())
            else:
                return {"type": "oauth2", "oauth2": [{"key": "accessToken", "value": "{{accessToken}}", "type": "string"}]}
        else:
            flow_name = str(scheme.get("flow") or "").lower()
            if flow_name == "accesscode":
                grants = {"grantType": "authorization_code", "authUrl": str(scheme.get("authorizationUrl") or ""), "accessTokenUrl": str(scheme.get("tokenUrl") or "")}
            elif flow_name == "application":
                grants = {"grantType": "client_credentials", "accessTokenUrl": str(scheme.get("tokenUrl") or "")}
            elif flow_name == "password":
                grants = {"grantType": "password", "accessTokenUrl": str(scheme.get("tokenUrl") or "")}
            elif flow_name == "implicit":
                grants = {"grantType": "authorization_code", "authUrl": str(scheme.get("authorizationUrl") or ""), "accessTokenUrl": ""}
            else:
                return {"type": "oauth2", "oauth2": [{"key": "accessToken", "value": "{{accessToken}}", "type": "string"}]}
            scope_names = list((scheme.get("scopes") or {}).keys())
        fields = _openapi_oauth_fields(grants, list(scopes) if scopes else scope_names)
        return {"type": "oauth2", "oauth2": [
            {"key": key, "value": value, "type": "string"} for key, value in fields.items()
        ]}
    if typ == "openidconnect":
        return {"type": "oauth2", "oauth2": [{"key": "accessToken", "value": "{{accessToken}}", "type": "string"}]}
    return None


def _openapi_security_to_auth(spec: dict, security) -> dict | None:
    """Map the first supported OpenAPI security requirement to an app auth."""
    if not isinstance(security, list) or not security:
        return None
    schemes = _security_schemes(spec)
    for req in security:
        if not isinstance(req, dict) or not req:
            continue
        for name, scopes in req.items():
            scheme = _resolve_ref(spec, schemes.get(name))
            if not isinstance(scheme, dict):
                continue
            auth = _scheme_to_auth(scheme, scopes if isinstance(scopes, list) else [])
            if auth:
                return auth
    return None


def _schema_example(schema, components=None, depth=0):
    if not isinstance(schema, dict):
        return {}
    if depth > 6:
        return {}
    root = components.get("__root__") if isinstance(components, dict) and "__root__" in components else components
    if isinstance(root, dict):
        schema = _resolve_ref(root, schema)
    if not isinstance(schema, dict):
        return {}
    if "example" in schema:
        return schema["example"]
    examples = schema.get("examples")
    if isinstance(examples, list) and examples:
        return examples[0]
    if "default" in schema:
        return schema["default"]
    if "const" in schema:
        return schema["const"]
    if isinstance(schema.get("enum"), list) and schema["enum"]:
        return schema["enum"][0]
    for key in ("allOf",):
        if isinstance(schema.get(key), list) and schema[key]:
            merged = {}
            for sub in schema[key]:
                value = _schema_example(sub, components, depth + 1)
                if isinstance(value, dict):
                    merged.update(value)
                elif not merged:
                    return value
            return merged
    for key in ("oneOf", "anyOf"):
        if isinstance(schema.get(key), list) and schema[key]:
            return _schema_example(schema[key][0], components, depth + 1)
    typ = schema.get("type")
    if isinstance(typ, list):
        typ = next((entry for entry in typ if entry != "null"), "string")
    props = schema.get("properties")
    if typ == "object" or isinstance(props, dict):
        out = {}
        for key, value in list((props or {}).items())[:30]:
            out[key] = _schema_example(value if isinstance(value, dict) else {}, components, depth + 1)
        extra = schema.get("additionalProperties")
        if not out and isinstance(extra, dict):
            out["key"] = _schema_example(extra, components, depth + 1)
        return out
    if typ == "array":
        prefix = schema.get("prefixItems")
        if isinstance(prefix, list) and prefix:
            return [_schema_example(prefix[0], components, depth + 1)]
        items = schema.get("items") if isinstance(schema.get("items"), dict) else {}
        return [_schema_example(items, components, depth + 1)]
    if typ == "integer":
        return 0
    if typ == "number":
        return 0
    if typ == "boolean":
        return False
    if typ == "string":
        fmt = str(schema.get("format") or "").lower()
        if fmt == "date":
            return "2024-01-01"
        if fmt == "date-time":
            return "2024-01-01T00:00:00Z"
        if fmt == "email":
            return "user@example.com"
        if fmt == "uuid":
            return "00000000-0000-4000-8000-000000000000"
        if fmt in {"uri", "url"}:
            return "https://example.com"
        if fmt == "binary":
            return ""
        return "string"
    return {}


def _object_properties(spec: dict, schema) -> tuple[dict, set]:
    """Return (properties, required names) for an object schema, including allOf."""
    schema = _resolve_ref(spec, schema)
    if not isinstance(schema, dict):
        return {}, set()
    props = dict(schema.get("properties") or {}) if isinstance(schema.get("properties"), dict) else {}
    required = set(schema.get("required") or []) if isinstance(schema.get("required"), list) else set()
    for sub in schema.get("allOf") or []:
        sub_props, sub_required = _object_properties(spec, sub)
        props.update(sub_props)
        required.update(sub_required)
    return props, required


def _scalar_text(value) -> str:
    if value is None:
        return ""
    if isinstance(value, (dict, list)):
        try:
            return json.dumps(value, ensure_ascii=False)
        except Exception:
            return str(value)
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def _param_example(spec: dict, param: dict):
    if not isinstance(param, dict):
        return None
    for key in ("example", "default", "x-example"):
        if key in param:
            return param[key]
    if isinstance(param.get("enum"), list) and param["enum"]:
        return param["enum"][0]
    if str(param.get("type") or "").lower() == "boolean" and "default" not in param:
        return None
    if "example" in param:
        return param["example"]
    examples = param.get("examples")
    if isinstance(examples, dict):
        for entry in examples.values():
            entry = _resolve_ref(spec, entry)
            if isinstance(entry, dict) and "value" in entry:
                return entry["value"]
    schema = _resolve_ref(spec, param.get("schema"))
    if isinstance(schema, dict):
        for key in ("example", "default"):
            if key in schema:
                return schema[key]
        if isinstance(schema.get("enum"), list) and schema["enum"]:
            return schema["enum"][0]
        if schema.get("type") == "boolean":
            return False
    return None


def _form_value(spec: dict, schema) -> str:
    resolved = _resolve_ref(spec, schema)
    if not isinstance(resolved, dict):
        return ""
    for key in ("example", "default", "const"):
        if key in resolved:
            return _scalar_text(resolved[key])
    examples = resolved.get("examples")
    if isinstance(examples, list) and examples:
        return _scalar_text(examples[0])
    if isinstance(resolved.get("enum"), list) and resolved["enum"]:
        return _scalar_text(resolved["enum"][0])
    typ = resolved.get("type")
    if isinstance(typ, list):
        typ = next((entry for entry in typ if entry != "null"), "string")
    if typ == "string" or typ is None:
        fmt = str(resolved.get("format") or "").lower()
        if fmt:
            return _scalar_text(_schema_example(resolved, {"__root__": spec}, 0))
        return ""
    if typ in {"integer", "number"}:
        return "0"
    if typ == "boolean":
        return "false"
    return _scalar_text(_schema_example(resolved, {"__root__": spec}, 0))


def _media_example(spec: dict, media: dict, schema):
    if isinstance(media, dict):
        if "example" in media:
            return media["example"]
        examples = media.get("examples")
        if isinstance(examples, dict):
            for entry in examples.values():
                entry = _resolve_ref(spec, entry)
                if isinstance(entry, dict) and "value" in entry:
                    return entry["value"]
    if isinstance(schema, dict):
        schema = _resolve_ref(spec, schema)
        if isinstance(schema, dict):
            return _schema_example(schema, {"__root__": spec}, 0)
    return None


def _schema_is_binary(spec: dict, schema) -> bool:
    schema = _resolve_ref(spec, schema)
    if not isinstance(schema, dict):
        return False
    return str(schema.get("format") or "").lower() == "binary" or bool(schema.get("contentMediaType"))


def _openapi_body(spec: dict, operation: dict, consumes=None):
    """Return (body, content_type) for an operation, or None."""
    rb = operation.get("requestBody")
    if isinstance(rb, dict):
        rb = _resolve_ref(spec, rb)
        content = rb.get("content") if isinstance(rb, dict) else None
        if isinstance(content, dict) and content:
            def find(pred):
                for ctype, media in content.items():
                    if pred(str(ctype).lower()):
                        return str(ctype), media if isinstance(media, dict) else {}
                return None

            candidates = [
                find(lambda ct: ct == "application/json" or ct.endswith("+json") or ct.startswith("application/json")),
                find(lambda ct: ct.startswith("application/x-www-form-urlencoded")),
                find(lambda ct: ct.startswith("multipart/form-data")),
                find(lambda ct: any(token in ct for token in ("octet-stream", "image/", "audio/", "video/", "application/pdf", "application/zip"))),
            ]
            pick = next((item for item in candidates if item is not None), None)
            if pick is None:
                ctype, media = next(iter(content.items()))
                pick = (str(ctype), media if isinstance(media, dict) else {})
            ctype_key, media = pick
            ct = ctype_key.lower()
            schema = media.get("schema") if isinstance(media, dict) else None
            if ct == "application/json" or ct.endswith("+json") or ct.startswith("application/json"):
                example = _media_example(spec, media, schema)
                if example is None:
                    example = {}
                raw = json.dumps(example, indent=2, ensure_ascii=False)
                return {"mode": "raw", "raw": raw, "options": {"raw": {"language": "json"}}}, ctype_key
            if ct.startswith("application/x-www-form-urlencoded"):
                props, required = _object_properties(spec, schema)
                rows = []
                for key, value in props.items():
                    text = _form_value(spec, value)
                    rows.append({"key": key, "value": text, "disabled": key not in required and text == ""})
                if not rows:
                    ex = _media_example(spec, media, schema)
                    if isinstance(ex, dict):
                        rows = [{"key": str(k), "value": _scalar_text(v), "disabled": False} for k, v in ex.items()]
                return {"mode": "urlencoded", "urlencoded": rows}, ctype_key
            if ct.startswith("multipart/form-data"):
                props, required = _object_properties(spec, schema)
                encoding = media.get("encoding") if isinstance(media, dict) else {}
                rows = []
                for key, value in props.items():
                    resolved = _resolve_ref(spec, value)
                    fmt = str(resolved.get("format") or "").lower() if isinstance(resolved, dict) else ""
                    is_file = fmt in {"binary", "byte"} or (isinstance(resolved, dict) and "contentMediaType" in resolved)
                    if is_file:
                        row = {"key": key, "type": "file", "src": "", "fileName": key}
                        enc = encoding.get(key) if isinstance(encoding, dict) else None
                        if isinstance(enc, dict) and enc.get("contentType"):
                            row["contentType"] = str(enc.get("contentType"))
                        rows.append(row)
                    else:
                        rows.append({"key": key, "type": "text", "value": _form_value(spec, resolved)})
                if not rows:
                    ex = _media_example(spec, media, schema)
                    if isinstance(ex, dict):
                        rows = [{"key": str(k), "type": "text", "value": _scalar_text(v)} for k, v in ex.items()]
                return {"mode": "formdata", "formdata": rows}, None
            if "octet-stream" in ct or _schema_is_binary(spec, schema):
                return {"mode": "file", "file": {"contentType": ctype_key, "fileName": "file"}}, ctype_key or "application/octet-stream"
            example = _media_example(spec, media, schema)
            if example is not None:
                raw = example if isinstance(example, str) else json.dumps(example, indent=2, ensure_ascii=False)
                lang = "json" if "json" in ct else ("xml" if "xml" in ct else "text")
                return {"mode": "raw", "raw": raw, "options": {"raw": {"language": lang}}}, ctype_key
    # Swagger 2 body and formData params
    params = operation.get("parameters")
    if isinstance(params, list):
        resolved_params = [_resolve_ref(spec, p) for p in params]
        for p in resolved_params:
            if isinstance(p, dict) and p.get("in") == "body":
                schema = _resolve_ref(spec, p.get("schema")) or {}
                example = _schema_example(schema, {"__root__": spec}, 0)
                if isinstance(example, str) and isinstance(schema, dict) and schema.get("type") == "string":
                    raw = example
                    lang = "text"
                else:
                    raw = json.dumps(example, indent=2, ensure_ascii=False)
                    lang = "json"
                return {"mode": "raw", "raw": raw, "options": {"raw": {"language": lang}}}, "application/json"
        form = [p for p in resolved_params if isinstance(p, dict) and p.get("in") == "formData"]
        if form:
            consumes_list = [str(c).lower() for c in (consumes or [])]
            multipart = any("multipart/form-data" in c for c in consumes_list) or any(p.get("type") == "file" for p in form)
            rows = []
            for p in form:
                key = str(p.get("name") or "")
                if not key:
                    continue
                if p.get("type") == "file":
                    rows.append({"key": key, "type": "file", "src": "", "fileName": key})
                else:
                    value = p.get("default", p.get("example", p.get("x-example", "")))
                    rows.append({"key": key, "type": "text", "value": _scalar_text(value)})
            if multipart:
                return {"mode": "formdata", "formdata": rows}, None
            return {"mode": "urlencoded", "urlencoded": [
                {"key": row["key"], "value": row["value"], "disabled": False} for row in rows
            ]}, "application/x-www-form-urlencoded"
    return None


def _openapi_params(spec: dict, operation: dict, path_item: dict):
    merged: list[dict] = []
    index: dict[tuple, int] = {}
    for src in (path_item.get("parameters") or []), (operation.get("parameters") or []):
        if not isinstance(src, list):
            continue
        for raw in src:
            p = _resolve_ref(spec, raw)
            if not isinstance(p, dict):
                continue
            name = str(p.get("name") or "")
            loc = str(p.get("in") or "").lower()
            if not name or loc not in {"query", "header", "cookie", "path"}:
                continue
            key = (loc, name.lower())
            example = _param_example(spec, p)
            value = "" if example is None else _scalar_text(example)
            required = bool(p.get("required", False))
            entry = {
                "key": name,
                "value": value,
                "disabled": not required and value == "",
                "required": required,
                "loc": loc,
            }
            if key in index:
                merged[index[key]] = entry
            else:
                index[key] = len(merged)
                merged.append(entry)
    headers = [{"key": p["key"], "value": p["value"], "disabled": p["disabled"]} for p in merged if p["loc"] == "header"]
    query = [{"key": p["key"], "value": p["value"], "disabled": p["disabled"]} for p in merged if p["loc"] == "query"]
    cookies = [p for p in merged if p["loc"] == "cookie"]
    paths = [p for p in merged if p["loc"] == "path"]
    return {"headers": headers, "query": query, "cookies": cookies, "path": paths}


def _openapi_to_collection(spec: dict, source_name: str = "") -> dict:
    info = spec.get("info") if isinstance(spec.get("info"), dict) else {}
    title = str(info.get("title") or source_name or "Imported OpenAPI")
    version = str(info.get("version") or "").strip()
    name = f"{title} {version}".strip() if version else title
    base, server_defaults = _openapi_server_url(spec)

    variables = [{"key": "baseUrl", "value": base, "type": "string"}]
    seen_vars = {"baseUrl"}
    for key, value in server_defaults.items():
        if key not in seen_vars:
            variables.append({"key": key, "value": value, "type": "string"})
            seen_vars.add(key)
    auth = _openapi_security_to_auth(spec, spec.get("security"))

    paths = spec.get("paths") if isinstance(spec.get("paths"), dict) else {}
    tag_folders: dict[str, list] = {}
    folder_order: list[str] = []
    for path, raw_path_item in paths.items():
        path_item = _resolve_ref(spec, raw_path_item)
        if not isinstance(path_item, dict):
            continue
        for method in ("get", "post", "put", "patch", "delete", "head", "options"):
            op = path_item.get(method)
            if not isinstance(op, dict):
                continue
            op = _resolve_ref(spec, op)
            if not isinstance(op, dict):
                continue
            tags = op.get("tags") if isinstance(op.get("tags"), list) and op.get("tags") else ["Default"]
            tag = str(tags[0]) or "Default"
            if tag not in tag_folders:
                tag_folders[tag] = []
                folder_order.append(tag)

            op_name = str(op.get("summary") or op.get("operationId") or f"{method.upper()} {path}")
            raw_path = str(path)
            postman_path = raw_path.replace("{", ":").replace("}", "")

            consumes = op.get("consumes") if isinstance(op.get("consumes"), list) else (spec.get("consumes") if isinstance(spec.get("consumes"), list) else [])
            produces = op.get("produces") if isinstance(op.get("produces"), list) else (spec.get("produces") if isinstance(spec.get("produces"), list) else [])
            if not produces and isinstance(op.get("responses"), dict):
                for code, response in op["responses"].items():
                    response = _resolve_ref(spec, response)
                    if str(code).startswith("2") and isinstance(response, dict) and isinstance(response.get("content"), dict):
                        produces = [str(entry) for entry in response["content"].keys()]
                        break

            params = _openapi_params(spec, op, path_item)
            headers = [dict(entry) for entry in params["headers"]]
            query = params["query"]
            cookies = params["cookies"]
            path_params = params["path"]

            query_pairs = []
            for q in query:
                if q.get("disabled"):
                    continue
                query_pairs.append(f"{quote(str(q['key']), safe='')}={quote(str(q['value']), safe='')}")
            url_raw = "{{baseUrl}}" + (raw_path if raw_path.startswith("/") else "/" + raw_path)
            if query_pairs:
                url_raw += "?" + "&".join(query_pairs)

            path_vars = []
            for p in path_params:
                name_key = p["key"]
                if not any(v["key"] == name_key for v in path_vars):
                    path_vars.append({"key": name_key, "value": p["value"] if p["value"] != "" else "{{" + name_key + "}}"})
                if p["value"] != "" and name_key not in seen_vars:
                    variables.append({"key": name_key, "value": p["value"], "type": "string"})
                    seen_vars.add(name_key)

            cookie_parts = []
            for c in cookies:
                if c["value"] != "":
                    cookie_parts.append(f"{c['key']}={c['value']}")
                elif c.get("required"):
                    cookie_parts.append(c["key"] + "={{" + c["key"] + "}}")
            if cookie_parts:
                cookie_value = "; ".join(cookie_parts)
                existing_cookie = next((h for h in headers if h["key"].lower() == "cookie"), None)
                if existing_cookie:
                    existing_cookie["value"] = (existing_cookie["value"] + "; " if existing_cookie["value"] else "") + cookie_value
                else:
                    headers.append({"key": "Cookie", "value": cookie_value, "disabled": False})

            body_pack = _openapi_body(spec, op, consumes)
            body = None
            body_type = None
            if body_pack:
                body, body_type = body_pack
            if body and body_type and body.get("mode") != "formdata" and not any(h["key"].lower() == "content-type" for h in headers):
                headers.append({"key": "Content-Type", "value": body_type})
            if not any(h["key"].lower() == "accept" for h in headers):
                headers.append({"key": "Accept", "value": str(produces[0]) if produces else "application/json"})

            req = {
                "method": method.upper(),
                "header": headers,
                "url": {
                    "raw": url_raw,
                    "host": ["{{baseUrl}}"],
                    "path": [seg for seg in postman_path.lstrip("/").split("/") if seg],
                },
            }
            if query:
                req["url"]["query"] = [{"key": q["key"], "value": q["value"], "disabled": q.get("disabled", False)} for q in query]
            if path_vars:
                req["url"]["variable"] = path_vars
            if body:
                req["body"] = body

            op_security = op.get("security") if "security" in op else spec.get("security")
            op_auth = _openapi_security_to_auth(spec, op_security)
            if op_auth:
                req["auth"] = op_auth
            elif op_security is not None:
                req["auth"] = {"type": "none"}

            item = {
                "name": op_name,
                "request": req,
            }
            desc = str(op.get("description") or "").strip()
            if desc:
                item["request"]["description"] = desc[:500]
            tag_folders[tag].append(item)

    items = []
    for tag in folder_order:
        children = tag_folders[tag]
        if len(folder_order) == 1 and tag == "Default":
            items.extend(children)
        else:
            items.append({"name": tag, "item": children})

    collection = {
        "info": {
            "name": name,
            "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
            "description": str(info.get("description") or f"Imported from OpenAPI spec: {source_name or name}")[:1000],
        },
        "item": items,
        "variable": variables,
    }
    if auth:
        collection["auth"] = auth
    return collection


@app.post("/api/import")
def import_collection():
    payload = request.get_json(silent=True) or {}
    data = payload.get("collection") if isinstance(payload, dict) else None
    spec_text = payload.get("specText") if isinstance(payload, dict) else None
    source_name = str((payload.get("name") or "")) if isinstance(payload, dict) else ""
    if data is None and isinstance(spec_text, str) and spec_text.strip():
        try:
            data = _parse_spec_text(spec_text)
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400
        source_name = source_name or "OpenAPI"
    if data is None and "file" in request.files:
        raw = request.files["file"].read()
        try:
            data = _parse_spec_text(raw.decode("utf-8"))
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400
        source_name = source_name or request.files["file"].filename or "import"
    if not isinstance(data, dict):
        return jsonify({"error": "Not a supported import file"}), 400

    # OpenAPI / Swagger spec
    if "openapi" in data or "swagger" in data or ("paths" in data and "info" in data and "item" not in data):
        try:
            data = _openapi_to_collection(data, source_name=source_name)
        except Exception as exc:
            return jsonify({"error": f"Could not convert OpenAPI spec: {exc}"}), 400

    if "item" not in data:
        return jsonify({"error": "Not a Postman collection or OpenAPI spec (missing 'item'/'paths')"}), 400

    info = data.get("info") or {}
    name = info.get("name") or data.get("name") or "Imported collection"
    entry = {"id": uuid.uuid4().hex[:10], "name": name, "collection": data}

    entries = load_collections()
    entries = [item for item in entries if item.get("name") != name]
    entries.append(entry)
    save_collections(entries)

    return jsonify({"id": entry["id"], "name": name, "requestCount": count_requests(data)})


@app.put("/api/collections/<collection_id>")
def update_collection(collection_id: str):
    entry = find_collection(collection_id)
    if entry is None:
        return jsonify({"error": "Collection not found"}), 404
    payload = request.get_json(silent=True) or {}
    data = payload.get("collection")
    if not isinstance(data, dict):
        return jsonify({"error": "Missing 'collection'"}), 400

    entries = load_collections()
    for item in entries:
        if item.get("id") == collection_id:
            item["collection"] = data
            item["name"] = (data.get("info") or {}).get("name") or item.get("name")
            break
    save_collections(entries)
    return jsonify({"ok": True})


@app.delete("/api/collections/<collection_id>")
def delete_collection(collection_id: str):
    entries = [item for item in load_collections() if item.get("id") != collection_id]
    save_collections(entries)
    return jsonify({"ok": True})


# --------------------------------------------------------------------------- #
# Environments
# --------------------------------------------------------------------------- #
@app.get("/api/environments")
def list_environments():
    return jsonify(load_environments())


@app.post("/api/environments")
def upsert_environment():
    payload = request.get_json(silent=True) or {}
    name = (payload.get("name") or "").strip() or "Untitled environment"
    values = payload.get("values") or []
    if not isinstance(values, list):
        return jsonify({"error": "'values' must be a list"}), 400

    entries = load_environments()
    env_id = payload.get("id")
    if env_id:
        for entry in entries:
            if entry.get("id") == env_id:
                entry["name"] = name
                entry["values"] = values
                save_environments(entries)
                return jsonify(entry)
        return jsonify({"error": "Environment not found"}), 404

    entry = {"id": uuid.uuid4().hex[:10], "name": name, "values": values}
    entries.append(entry)
    save_environments(entries)
    return jsonify(entry)


@app.delete("/api/environments/<env_id>")
def delete_environment(env_id: str):
    entries = [item for item in load_environments() if item.get("id") != env_id]
    save_environments(entries)
    # Also drop any cookies stored for this environment scope.
    data = load_cookie_jars()
    scope = _cookie_scope(env_id)
    if scope in data:
        del data[scope]
        save_cookie_jars(data)
    token_data = load_tokens()
    if scope in token_data:
        del token_data[scope]
        save_tokens(token_data)
    return jsonify({"ok": True})


# --------------------------------------------------------------------------- #
# Cookies (session jar)
# --------------------------------------------------------------------------- #
@app.get("/api/cookies")
def get_cookies():
    scope_id = request.args.get("scopeId", "")
    return jsonify({"scopeId": _cookie_scope(scope_id), "cookies": list_scope_cookies(scope_id)})


@app.delete("/api/cookies")
def clear_cookies():
    scope_id = request.args.get("scopeId", "")
    data = load_cookie_jars()
    data[_cookie_scope(scope_id)] = []
    save_cookie_jars(data)
    return jsonify({"ok": True})


# --------------------------------------------------------------------------- #
# OAuth 2.0 token cache (per environment/global scope)
# --------------------------------------------------------------------------- #
OAUTH_FINGERPRINT_KEYS = {
    "grantType", "authUrl", "accessTokenUrl", "clientId", "scope",
    "redirectUri", "usePkce", "clientAuth",
}
PENDING_OAUTH: dict = {}
PENDING_OAUTH_TTL = 600  # seconds


def load_tokens() -> dict:
    data = _load(TOKENS_PATH, {})
    return data if isinstance(data, dict) else {}


def save_tokens(data: dict) -> None:
    _save(TOKENS_PATH, data)


def _oauth_fields(auth) -> dict:
    """Turn a Postman-shaped auth object into a simple key/value map."""
    if not isinstance(auth, dict):
        return {}
    out = {}
    for field in auth.get("oauth2") or []:
        if isinstance(field, dict) and field.get("key"):
            value = field.get("value")
            out[str(field["key"])] = "" if value is None else str(value)
    return out


def _oauth_fingerprint(auth) -> str:
    """Stable key for one OAuth configuration (independent of secret values)."""
    fields = _oauth_fields(auth)
    pairs = sorted([[key, fields.get(key, "")] for key in OAUTH_FINGERPRINT_KEYS])
    return json.dumps(pairs, separators=(",", ":"), ensure_ascii=False)


def _get_stored_token(scope_id: str, fingerprint: str) -> dict | None:
    data = load_tokens()
    scope = data.get(_cookie_scope(scope_id))
    if not isinstance(scope, dict):
        return None
    token = scope.get(fingerprint)
    return token if isinstance(token, dict) else None


def _store_token(scope_id: str, fingerprint: str, record: dict) -> None:
    data = load_tokens()
    scope = data.get(_cookie_scope(scope_id))
    if not isinstance(scope, dict):
        scope = {}
        data[_cookie_scope(scope_id)] = scope
    scope[fingerprint] = record
    save_tokens(data)


def _clear_stored_token(scope_id: str, fingerprint: str) -> None:
    data = load_tokens()
    scope = data.get(_cookie_scope(scope_id))
    if isinstance(scope, dict):
        scope.pop(fingerprint, None)
        if not scope:
            data.pop(_cookie_scope(scope_id), None)
        save_tokens(data)


def _token_expired(record: dict, skew: int = 30) -> bool:
    try:
        expires = float((record or {}).get("expiresAt") or 0)
    except (TypeError, ValueError):
        return False
    return expires > 0 and expires <= time.time() + skew


def _token_preview(token: str) -> str:
    token = str(token or "")
    if not token:
        return ""
    return "\u2022\u2022\u2022\u2022" + token[-4:] if len(token) > 4 else "\u2022\u2022\u2022\u2022"


def _token_public(record: dict | None) -> dict:
    if not record:
        return {"hasToken": False}
    token = str(record.get("accessToken") or "")
    return {
        "hasToken": bool(token),
        "tokenType": str(record.get("tokenType") or "Bearer"),
        "expiresAt": record.get("expiresAt") or 0,
        "obtainedAt": record.get("obtainedAt") or 0,
        "scope": str(record.get("scope") or ""),
        "hasRefreshToken": bool(record.get("refreshToken")),
        "expired": _token_expired(record),
        "accessTokenPreview": _token_preview(token),
    }


def _token_record(payload: dict, previous: dict | None = None) -> dict:
    if not isinstance(payload, dict):
        raise ValueError("Token endpoint returned an invalid response")
    access = payload.get("access_token")
    if not access:
        message = payload.get("error_description") or payload.get("error") or "No access token in the response"
        raise ValueError(str(message))
    try:
        expires_in = float(payload.get("expires_in") or 0)
    except (TypeError, ValueError):
        expires_in = 0
    record = {
        "accessToken": str(access),
        "tokenType": str(payload.get("token_type") or (previous or {}).get("tokenType") or "Bearer"),
        "scope": str(payload.get("scope") or (previous or {}).get("scope") or ""),
        "expiresAt": (time.time() + expires_in) if expires_in > 0 else 0,
        "obtainedAt": time.time(),
    }
    refresh = payload.get("refresh_token") or (previous or {}).get("refreshToken")
    if refresh:
        record["refreshToken"] = str(refresh)
    return record


def _oauth_http_post(url: str, data: dict, fields: dict) -> dict:
    headers = {"Accept": "application/json"}
    auth = None
    if str(fields.get("clientAuth") or "body") == "header" and fields.get("clientId"):
        auth = (fields.get("clientId", ""), fields.get("clientSecret", ""))
        data = {key: value for key, value in data.items() if key not in {"client_id", "client_secret"}}
    try:
        response = requests.post(url, data=data, headers=headers, auth=auth, timeout=30)
    except requests.exceptions.RequestException as exc:
        raise ValueError(f"Token request failed: {exc}") from exc
    try:
        payload = response.json()
    except ValueError:
        payload = {}
    if response.status_code >= 400:
        message = (
            payload.get("error_description")
            or payload.get("error")
            or response.text[:300]
            or f"HTTP {response.status_code}"
        )
        raise ValueError(str(message))
    return payload


def _oauth_token_endpoint(fields: dict) -> str:
    url = str(fields.get("accessTokenUrl") or fields.get("tokenUrl") or "").strip()
    if not url:
        raise ValueError("An access token URL is required")
    if not url.lower().startswith(("http://", "https://")):
        raise ValueError("The access token URL must start with http:// or https://")
    return url


def _oauth_request_token(auth: dict, grant: str, extra: dict | None = None) -> dict:
    fields = _oauth_fields(auth)
    url = _oauth_token_endpoint(fields)
    data = {"grant_type": grant}
    if fields.get("clientId"):
        data["client_id"] = fields["clientId"]
    if fields.get("clientSecret"):
        data["client_secret"] = fields["clientSecret"]
    if fields.get("scope"):
        data["scope"] = fields["scope"]
    if extra:
        data.update({key: value for key, value in extra.items() if value not in (None, "")})
    payload = _oauth_http_post(url, data, fields)
    return _token_record(payload)


def _pkce_verifier() -> str:
    return secrets.token_urlsafe(64)


def _pkce_challenge(verifier: str) -> str:
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")


def _oauth_authorize_url(fields: dict, redirect_uri: str, state: str, challenge: str) -> str:
    base = str(fields.get("authUrl") or "").strip()
    if not base:
        raise ValueError("An authorization URL is required")
    if not base.lower().startswith(("http://", "https://")):
        raise ValueError("The authorization URL must start with http:// or https://")
    params = {
        "response_type": "code",
        "client_id": fields.get("clientId", ""),
        "redirect_uri": redirect_uri,
        "state": state,
    }
    if fields.get("scope"):
        params["scope"] = fields["scope"]
    if challenge:
        params["code_challenge"] = challenge
        params["code_challenge_method"] = "S256"
    separator = "&" if "?" in base else "?"
    return base + separator + urlencode(params)


def _oauth_callback_page(ok: bool, message: str) -> str:
    title = "Authorization complete" if ok else "Authorization failed"
    color = "#3fb950" if ok else "#f85149"
    safe_message = html.escape(str(message))
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>{html.escape(title)}</title>
<style>
  body {{ margin: 0; min-height: 100vh; display: grid; place-items: center;
    font-family: system-ui, -apple-system, Segoe UI, sans-serif;
    background: #0d1117; color: #e6edf3; }}
  .card {{ max-width: 420px; padding: 28px 32px; border: 1px solid #30363d;
    border-radius: 12px; background: #161b22; text-align: center; }}
  h1 {{ margin: 0 0 8px; font-size: 18px; color: {color}; }}
  p {{ margin: 0; color: #8b949e; line-height: 1.5; font-size: 14px; }}
</style></head>
<body><div class="card"><h1>{html.escape(title)}</h1><p>{safe_message}</p></div>
<script>if ({str(ok).lower()}) setTimeout(function () {{ window.close(); }}, 1200);</script>
</body></html>"""


@app.post("/api/oauth/authorize-url")
def oauth_authorize_url():
    payload = request.get_json(silent=True) or {}
    auth = payload.get("auth")
    if not isinstance(auth, dict) or auth.get("type") != "oauth2":
        return jsonify({"error": "OAuth 2 auth config required"}), 400
    fields = _oauth_fields(auth)
    redirect_uri = str(payload.get("redirectUri") or fields.get("redirectUri") or "").strip()
    if not redirect_uri:
        redirect_uri = request.host_url.rstrip("/") + "/oauth/callback"
    state = secrets.token_urlsafe(24)
    verifier = _pkce_verifier()
    use_pkce = str(fields.get("usePkce") or "true").lower() not in {"false", "0", "no"}
    challenge = _pkce_challenge(verifier) if use_pkce else ""
    try:
        url = _oauth_authorize_url(fields, redirect_uri, state, challenge)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    now = time.time()
    for key in [k for k, value in PENDING_OAUTH.items() if now - value.get("createdAt", 0) > PENDING_OAUTH_TTL]:
        PENDING_OAUTH.pop(key, None)
    fingerprint = _oauth_fingerprint(auth)
    PENDING_OAUTH[state] = {
        "auth": auth,
        "scopeId": str(payload.get("scopeId") or ""),
        "fingerprint": fingerprint,
        "verifier": verifier,
        "redirectUri": redirect_uri,
        "createdAt": now,
    }
    return jsonify({"url": url, "state": state, "fingerprint": fingerprint, "redirectUri": redirect_uri})


@app.post("/api/oauth/token")
def oauth_exchange_token():
    payload = request.get_json(silent=True) or {}
    auth = payload.get("auth")
    if not isinstance(auth, dict) or auth.get("type") != "oauth2":
        return jsonify({"error": "OAuth 2 auth config required"}), 400
    code = str(payload.get("code") or "").strip()
    state = str(payload.get("state") or "").strip()
    if not code:
        return jsonify({"error": "Authorization code is required"}), 400
    pending = PENDING_OAUTH.pop(state, None) if state else None
    redirect_uri = str(payload.get("redirectUri") or (pending or {}).get("redirectUri") or "").strip()
    verifier = (pending or {}).get("verifier") or ""
    try:
        record = _oauth_request_token(auth, "authorization_code", {
            "code": code,
            "redirect_uri": redirect_uri,
            "code_verifier": verifier or None,
        })
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    fingerprint = _oauth_fingerprint(auth)
    _store_token(str(payload.get("scopeId") or ""), fingerprint, record)
    return jsonify({**_token_public(record), "fingerprint": fingerprint})


@app.post("/api/oauth/grant")
def oauth_grant():
    payload = request.get_json(silent=True) or {}
    auth = payload.get("auth")
    if not isinstance(auth, dict) or auth.get("type") != "oauth2":
        return jsonify({"error": "OAuth 2 auth config required"}), 400
    grant = str(payload.get("grantType") or "")
    if grant not in {"client_credentials", "password"}:
        return jsonify({"error": "Unsupported grant type"}), 400
    fields = _oauth_fields(auth)
    extra = None
    if grant == "password":
        username = str(fields.get("username") or "")
        password = str(fields.get("password") or "")
        if not username or not password:
            return jsonify({"error": "Username and password are required"}), 400
        extra = {"username": username, "password": password}
    try:
        record = _oauth_request_token(auth, grant, extra)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    fingerprint = _oauth_fingerprint(auth)
    _store_token(str(payload.get("scopeId") or ""), fingerprint, record)
    return jsonify({**_token_public(record), "fingerprint": fingerprint})


@app.post("/api/oauth/refresh")
def oauth_refresh():
    payload = request.get_json(silent=True) or {}
    auth = payload.get("auth")
    if not isinstance(auth, dict) or auth.get("type") != "oauth2":
        return jsonify({"error": "OAuth 2 auth config required"}), 400
    scope_id = str(payload.get("scopeId") or "")
    fingerprint = _oauth_fingerprint(auth)
    record = _get_stored_token(scope_id, fingerprint)
    if not record or not record.get("refreshToken"):
        return jsonify({"error": "No refresh token is stored for this auth"}), 400
    try:
        new_record = _oauth_request_token(auth, "refresh_token", {"refresh_token": record["refreshToken"]})
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    if not new_record.get("refreshToken"):
        new_record["refreshToken"] = record["refreshToken"]
    _store_token(scope_id, fingerprint, new_record)
    return jsonify({**_token_public(new_record), "fingerprint": fingerprint})


@app.post("/api/oauth/ensure")
def oauth_ensure():
    """Return a usable access token, refreshing or fetching one when needed."""
    payload = request.get_json(silent=True) or {}
    auth = payload.get("auth")
    if not isinstance(auth, dict) or auth.get("type") != "oauth2":
        return jsonify({"error": "OAuth 2 auth config required"}), 400
    scope_id = str(payload.get("scopeId") or "")
    fields = _oauth_fields(auth)
    fingerprint = _oauth_fingerprint(auth)
    record = _get_stored_token(scope_id, fingerprint)
    refreshed = False

    needs_token = not record or not record.get("accessToken") or _token_expired(record)
    if needs_token and record and record.get("refreshToken"):
        try:
            new_record = _oauth_request_token(auth, "refresh_token", {"refresh_token": record["refreshToken"]})
            if not new_record.get("refreshToken"):
                new_record["refreshToken"] = record["refreshToken"]
            record = new_record
            _store_token(scope_id, fingerprint, record)
            refreshed = True
            needs_token = _token_expired(record)
        except ValueError:
            pass

    grant = str(fields.get("grantType") or "")
    if needs_token and grant == "client_credentials":
        try:
            record = _oauth_request_token(auth, "client_credentials")
            _store_token(scope_id, fingerprint, record)
            refreshed = True
            needs_token = _token_expired(record)
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    if needs_token and grant == "password" and fields.get("username") and fields.get("password"):
        try:
            record = _oauth_request_token(auth, "password", {
                "username": fields["username"],
                "password": fields["password"],
            })
            _store_token(scope_id, fingerprint, record)
            refreshed = True
            needs_token = _token_expired(record)
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    if not record or not record.get("accessToken"):
        return jsonify({"error": "Authorization required. Get a token first."}), 401
    return jsonify({
        "accessToken": record["accessToken"],
        "tokenType": record.get("tokenType") or "Bearer",
        "expiresAt": record.get("expiresAt") or 0,
        "scope": record.get("scope") or "",
        "refreshed": refreshed,
        "fingerprint": fingerprint,
    })


@app.post("/api/oauth/status")
def oauth_status():
    payload = request.get_json(silent=True) or {}
    auth = payload.get("auth")
    if not isinstance(auth, dict) or auth.get("type") != "oauth2":
        return jsonify({"error": "OAuth 2 auth config required"}), 400
    fingerprint = _oauth_fingerprint(auth)
    record = _get_stored_token(str(payload.get("scopeId") or ""), fingerprint)
    return jsonify({**_token_public(record), "fingerprint": fingerprint})


@app.post("/api/oauth/clear")
def oauth_clear():
    payload = request.get_json(silent=True) or {}
    auth = payload.get("auth")
    if not isinstance(auth, dict) or auth.get("type") != "oauth2":
        return jsonify({"error": "OAuth 2 auth config required"}), 400
    _clear_stored_token(str(payload.get("scopeId") or ""), _oauth_fingerprint(auth))
    return jsonify({"ok": True})


@app.get("/oauth/callback")
def oauth_callback():
    state = request.args.get("state", "")
    code = request.args.get("code", "")
    error = request.args.get("error")
    error_description = request.args.get("error_description") or error
    pending = PENDING_OAUTH.pop(state, None) if state else None
    if error:
        return _oauth_callback_page(False, str(error_description or "Authorization was denied"))
    if not pending:
        return _oauth_callback_page(False, "This authorization response is unknown or has expired. Start again from the app.")
    if not code:
        return _oauth_callback_page(False, "No authorization code was returned.")
    try:
        record = _oauth_request_token(pending["auth"], "authorization_code", {
            "code": code,
            "redirect_uri": pending.get("redirectUri", ""),
            "code_verifier": pending.get("verifier") or None,
        })
        _store_token(pending.get("scopeId", ""), pending.get("fingerprint", ""), record)
    except ValueError as exc:
        return _oauth_callback_page(False, str(exc))
    return _oauth_callback_page(True, "Token received. You can close this window.")


# --------------------------------------------------------------------------- #
# Test data: generated datasets and API/test-case matrices
# --------------------------------------------------------------------------- #
def _clean_dataset(payload: dict) -> tuple[dict, str | None]:
    name = str(payload.get("name") or "").strip() or "Untitled dataset"
    mode = payload.get("mode") if payload.get("mode") in DATASET_MODES else "manual"

    raw_fields = payload.get("fields") or []
    if not isinstance(raw_fields, list):
        return {}, "'fields' must be a list"
    fields = [str(field).strip() for field in raw_fields if str(field).strip()]
    if not fields:
        return {}, "A dataset needs at least one field"

    raw_rows = payload.get("rows") or []
    if not isinstance(raw_rows, list):
        return {}, "'rows' must be a list"
    rows = []
    for row in raw_rows:
        if not isinstance(row, dict):
            return {}, "Each row must be an object"
        rows.append({field: str(row.get(field, "")) for field in fields})

    config = payload.get("config") if isinstance(payload.get("config"), dict) else {}
    return {
        "name": name,
        "mode": mode,
        "fields": fields,
        "rows": rows,
        "config": config,
    }, None


def _xeger_value(pattern: str) -> str:
    text = str(pattern or "")
    if not text:
        raise ValueError("Regex pattern is required")
    return str(Xeger().xeger(text))


def _dataset_count(value, default: int = 5) -> int:
    try:
        count = int(value)
    except (TypeError, ValueError):
        count = default
    return max(1, min(count, DATASET_ROW_LIMIT))


def _merge_dataset_field(fields: list[str], rows: list, field: str, values: list[str]) -> tuple[list[str], list[dict]]:
    """Set one field to generated values. Other fields and their rows stay."""
    name = str(field or "").strip() or "value"
    next_fields = list(fields) if name in fields else [*fields, name]
    next_rows = []
    for row in rows if isinstance(rows, list) else []:
        item = row if isinstance(row, dict) else {}
        next_rows.append({key: "" if item.get(key) is None else str(item.get(key)) for key in next_fields})
    while len(next_rows) < len(values):
        next_rows.append({key: "" for key in next_fields})
    for index, value in enumerate(values):
        next_rows[index][name] = str(value)
    return next_fields, next_rows


def _dataset_script_rows(script, fields: list[str]) -> tuple[list[str], list[dict]]:
    """Interpret the supported data-only subset of the dataset script template."""
    source = str(script or "")
    if not source.strip():
        raise ValueError("Script is empty")
    if len(source) > 65536:
        raise ValueError("Script is too long (maximum 65536 characters)")
    try:
        tree = ast.parse(source, filename="<dataset script>", mode="exec")
    except (SyntaxError, ValueError, RecursionError) as exc:
        raise ValueError(f"Script error: {exc}") from exc
    if sum(1 for _ in ast.walk(tree)) > 10000:
        raise ValueError("Script is too complex")

    def script_error(message):
        raise ValueError(f"Script error: {message}")

    def parse_row(node):
        if not isinstance(node, ast.Dict):
            script_error("rows must contain dictionary objects")
        row = {}
        for key_node, value_node in zip(node.keys, node.values):
            if not isinstance(key_node, ast.Constant) or not isinstance(key_node.value, str):
                script_error("row keys must be string literals")
            key = key_node.value
            if isinstance(value_node, ast.Constant) and isinstance(value_node.value, str):
                value = value_node.value
            elif (
                isinstance(value_node, ast.Call)
                and isinstance(value_node.func, ast.Name)
                and value_node.func.id == "xeger"
                and len(value_node.args) == 1
                and not value_node.keywords
                and isinstance(value_node.args[0], ast.Constant)
                and isinstance(value_node.args[0].value, str)
            ):
                value = _xeger_value(value_node.args[0].value)
            else:
                script_error('values must be string literals or xeger("pattern")')
            row[key] = value
        return row

    row_target = None
    row_nodes = []
    row_count = None
    loop_seen = False
    for statement in tree.body:
        if (
            isinstance(statement, ast.Assign)
            and len(statement.targets) == 1
            and isinstance(statement.targets[0], ast.Name)
            and statement.targets[0].id == "n"
            and isinstance(statement.value, ast.Constant)
            and type(statement.value.value) is int
            and row_count is None
            and not loop_seen
        ):
            row_count = statement.value.value
            if not 1 <= row_count <= DATASET_ROW_LIMIT:
                script_error(f"n must be from 1 to {DATASET_ROW_LIMIT}")
            continue

        if (
            isinstance(statement, ast.Assign)
            and len(statement.targets) == 1
            and isinstance(statement.targets[0], ast.Name)
            and statement.targets[0].id in {"rows", "result"}
            and isinstance(statement.value, ast.List)
            and row_target is None
            and not loop_seen
        ):
            row_target = statement.targets[0].id
            row_nodes.extend(statement.value.elts)
            if len(row_nodes) > DATASET_ROW_LIMIT:
                script_error(f"Script returned more than {DATASET_ROW_LIMIT} rows")
            continue

        if (
            isinstance(statement, ast.For)
            and isinstance(statement.target, ast.Name)
            and isinstance(statement.iter, ast.Call)
            and isinstance(statement.iter.func, ast.Name)
            and statement.iter.func.id == "range"
            and len(statement.iter.args) == 1
            and isinstance(statement.iter.args[0], ast.Name)
            and statement.iter.args[0].id == "n"
            and not statement.iter.keywords
            and row_count is not None
            and row_target is not None
            and not loop_seen
        ):
            loop_seen = True
            append_nodes = []
            for body_statement in statement.body:
                if (
                    isinstance(body_statement, ast.Expr)
                    and isinstance(body_statement.value, ast.Call)
                    and isinstance(body_statement.value.func, ast.Attribute)
                    and isinstance(body_statement.value.func.value, ast.Name)
                    and body_statement.value.func.value.id == row_target
                    and body_statement.value.func.attr == "append"
                    and len(body_statement.value.args) == 1
                    and not body_statement.value.keywords
                ):
                    append_nodes.append(body_statement.value.args[0])
                else:
                    script_error("the loop may only append dictionary rows")
            if not append_nodes:
                script_error("the loop must append at least one dictionary row")
            if row_count * len(append_nodes) + len(row_nodes) > DATASET_ROW_LIMIT:
                script_error(f"Script returned more than {DATASET_ROW_LIMIT} rows")
            row_nodes.extend(append_nodes * row_count)
            continue

        script_error(
            "only n = <integer>, rows/result = [<dictionary rows>], "
            "and for i in range(n): rows.append({...}) are supported"
        )

    if row_target is None:
        raise ValueError("Script must set rows to a list of objects")

    out_fields = list(fields)
    kept = []
    for row_node in row_nodes:
        row = parse_row(row_node)
        for key in row:
            name = str(key).strip()
            if name and name not in out_fields:
                out_fields.append(name)
        kept.append(row)
    if not kept:
        raise ValueError("Script returned no object rows")
    out_rows = [
        {field: "" if row.get(field) is None else str(row.get(field)) for field in out_fields}
        for row in kept
    ]
    return out_fields, out_rows


def generate_dataset(payload: dict) -> tuple[dict, str | None]:
    """Generate dataset rows with Python xeger for the Test data modes."""
    mode = payload.get("mode")
    fields = [str(field).strip() for field in (payload.get("fields") or []) if str(field).strip()]
    rows = payload.get("rows") if isinstance(payload.get("rows"), list) else []
    config = payload.get("config") if isinstance(payload.get("config"), dict) else {}
    try:
        if mode == "script":
            out_fields, out_rows = _dataset_script_rows(config.get("script"), fields)
        elif mode == "regex":
            field = str(config.get("regexField") or "").strip() or (fields[0] if fields else "value")
            count = _dataset_count(config.get("regexCount", config.get("count", 5)))
            values = [_xeger_value(config.get("pattern", "")) for _ in range(count)]
            out_fields, out_rows = _merge_dataset_field(fields, rows, field, values)
        elif mode == "rule":
            if config.get("rule") != "custom":
                return {}, "Preset rules run in the browser; use rule = custom for a Python xeger rule"
            field = str(config.get("ruleField") or "").strip() or (fields[0] if fields else "value")
            pattern = config.get("rulePattern") or config.get("pattern") or ""
            count = _dataset_count(config.get("ruleCount", config.get("count", 5)))
            values = [_xeger_value(pattern) for _ in range(count)]
            out_fields, out_rows = _merge_dataset_field(fields, rows, field, values)
        else:
            return {}, "Unknown generate mode"
    except ValueError as exc:
        return {}, str(exc)
    except Exception as exc:
        return {}, f"Generate failed: {exc}"
    return {"fields": out_fields, "rows": out_rows}, None


@app.get("/api/testdata")
def get_test_data():
    return jsonify(load_test_data())


@app.post("/api/testdata/generate")
def generate_test_data():
    payload = request.get_json(silent=True) or {}
    if not isinstance(payload, dict):
        return jsonify({"error": "Invalid payload"}), 400
    result, error = generate_dataset(payload)
    if error:
        return jsonify({"error": error}), 400
    return jsonify(result)


@app.post("/api/testdata/datasets")
def upsert_dataset():
    payload = request.get_json(silent=True) or {}
    if not isinstance(payload, dict):
        return jsonify({"error": "Invalid payload"}), 400

    cleaned, error = _clean_dataset(payload)
    if error:
        return jsonify({"error": error}), 400

    data = load_test_data()
    dataset_id = payload.get("id")
    if dataset_id:
        for entry in data["datasets"]:
            if entry.get("id") == dataset_id:
                entry.update(cleaned)
                save_test_data(data)
                return jsonify(entry)
        return jsonify({"error": "Dataset not found"}), 404

    entry = {"id": uuid.uuid4().hex[:10], **cleaned}
    data["datasets"].append(entry)
    save_test_data(data)
    return jsonify(entry)


@app.delete("/api/testdata/datasets/<dataset_id>")
def delete_dataset(dataset_id: str):
    data = load_test_data()
    data["datasets"] = [item for item in data["datasets"] if item.get("id") != dataset_id]
    data["matrices"] = [item for item in data["matrices"] if item.get("datasetId") != dataset_id]
    save_test_data(data)
    return jsonify({"ok": True})


@app.post("/api/testdata/matrices")
def upsert_matrix():
    payload = request.get_json(silent=True) or {}
    if not isinstance(payload, dict):
        return jsonify({"error": "Invalid payload"}), 400

    name = str(payload.get("name") or "").strip() or "Untitled matrix"
    cells = payload.get("cells") if isinstance(payload.get("cells"), dict) else {}
    cleaned = {
        "name": name,
        "collectionId": str(payload.get("collectionId") or ""),
        "datasetId": str(payload.get("datasetId") or ""),
        "cells": {str(key): str(value) for key, value in cells.items()},
    }

    data = load_test_data()
    matrix_id = payload.get("id")
    if matrix_id:
        for entry in data["matrices"]:
            if entry.get("id") == matrix_id:
                entry.update(cleaned)
                save_test_data(data)
                return jsonify(entry)
        return jsonify({"error": "Matrix not found"}), 404

    entry = {"id": uuid.uuid4().hex[:10], **cleaned}
    data["matrices"].append(entry)
    save_test_data(data)
    return jsonify(entry)


@app.delete("/api/testdata/matrices/<matrix_id>")
def delete_matrix(matrix_id: str):
    data = load_test_data()
    data["matrices"] = [item for item in data["matrices"] if item.get("id") != matrix_id]
    save_test_data(data)
    return jsonify({"ok": True})


# --------------------------------------------------------------------------- #
# Request history: recent requests sent from the browser
# --------------------------------------------------------------------------- #
@app.get("/api/history")
def list_history():
    return jsonify(load_history())


@app.post("/api/history")
def add_history():
    payload = request.get_json(silent=True) or {}
    if not isinstance(payload, dict):
        return jsonify({"error": "Invalid payload"}), 400

    raw_headers = payload.get("headers")
    raw_path = payload.get("path")
    entry = {
        "id": uuid.uuid4().hex[:10],
        "at": int(payload.get("at") or time.time() * 1000),
        "name": str(payload.get("name") or "Request"),
        "collectionId": str(payload.get("collectionId") or ""),
        "collectionName": str(payload.get("collectionName") or ""),
        "path": [str(part) for part in raw_path] if isinstance(raw_path, list) else [],
        "method": str(payload.get("method") or "GET").upper(),
        "url": str(payload.get("url") or ""),
        "status": payload.get("status"),
        "statusText": str(payload.get("statusText") or ""),
        "timeMs": int(payload.get("timeMs") or 0),
        "error": str(payload.get("error") or ""),
        "headers": raw_headers if isinstance(raw_headers, dict) else {},
        "body": payload.get("body") if isinstance(payload.get("body"), str) else "",
        "requestBody": payload.get("requestBody") if isinstance(payload.get("requestBody"), dict) else None,
        "settings": payload.get("settings") if isinstance(payload.get("settings"), dict) else None,
    }
    items = load_history()
    items.insert(0, entry)
    save_history(items[:HISTORY_LIMIT])
    return jsonify(entry)


@app.delete("/api/history")
def clear_history():
    save_history([])
    return jsonify({"ok": True})


# --------------------------------------------------------------------------- #
# Saved run reports
# --------------------------------------------------------------------------- #
def summarize_results(results: list) -> dict:
    rows = [result for result in results if isinstance(result, dict)]
    passed = failed = errors = duration = 0
    for result in rows:
        duration += int(result.get("timeMs") or 0)
        if result.get("error"):
            errors += 1
        for test in result.get("tests") or []:
            if isinstance(test, dict) and test.get("passed"):
                passed += 1
            else:
                failed += 1
    return {
        "total": len(rows),
        "passed": passed,
        "failed": failed,
        "errors": errors,
        "duration": duration,
    }


def report_summary(entry: dict) -> dict:
    return {
        "id": entry.get("id", ""),
        "at": entry.get("at", 0),
        "collectionId": entry.get("collectionId", ""),
        "collectionName": entry.get("collectionName", ""),
        "summary": entry.get("summary", {}),
    }


@app.get("/api/reports")
def list_reports():
    return jsonify([report_summary(entry) for entry in load_reports()])


@app.post("/api/reports")
def add_report():
    payload = request.get_json(silent=True) or {}
    if not isinstance(payload, dict):
        return jsonify({"error": "Invalid payload"}), 400
    results = payload.get("results")
    if not isinstance(results, list) or not results:
        return jsonify({"error": "A report needs at least one result"}), 400

    entry = {
        "id": uuid.uuid4().hex[:10],
        "at": int(payload.get("at") or time.time() * 1000),
        "collectionId": str(payload.get("collectionId") or ""),
        "collectionName": str(payload.get("collectionName") or "Collection"),
        "summary": summarize_results(results),
        "results": results,
    }
    reports = load_reports()
    reports.insert(0, entry)
    save_reports(reports[:REPORT_LIMIT])
    return jsonify(report_summary(entry))


@app.get("/api/reports/<report_id>")
def get_report(report_id: str):
    for entry in load_reports():
        if entry.get("id") == report_id:
            return jsonify(entry)
    return jsonify({"error": "Report not found"}), 404


# --------------------------------------------------------------------------- #
# Request execution (server-side proxy avoids browser CORS limits)
# --------------------------------------------------------------------------- #
def _decode_base64(value) -> bytes:
    """Decode browser file data. Raises ValueError on bad input."""
    text = str(value or "")
    if not text:
        return b""
    try:
        return base64.b64decode(text, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("Invalid file data") from exc


class UnsafeRequestTarget(ValueError):
    """Raised when an outbound request targets a non-public network address."""


def _validate_public_request_target(url: str) -> None:
    parts = urlsplit(url)
    if parts.scheme not in {"http", "https"} or not parts.hostname:
        raise UnsafeRequestTarget("Request URL must include an HTTP(S) host")
    try:
        port = parts.port or (443 if parts.scheme == "https" else 80)
    except ValueError as exc:
        raise UnsafeRequestTarget("Request URL has an invalid port") from exc
    try:
        addresses = socket.getaddrinfo(parts.hostname, port, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise UnsafeRequestTarget(f"Could not resolve request host: {parts.hostname}") from exc
    if not addresses:
        raise UnsafeRequestTarget(f"Could not resolve request host: {parts.hostname}")
    for address in addresses:
        try:
            ip = ipaddress.ip_address(address[4][0].split("%", 1)[0])
        except ValueError as exc:
            raise UnsafeRequestTarget("Request host resolved to an invalid IP address") from exc
        if not ip.is_global:
            raise UnsafeRequestTarget(
                "Request target resolves to a private or reserved address. "
                "Enable 'Allow private network targets' for trusted local services."
            )


class PublicTargetSession(requests.Session):
    """Validate the initial URL and every redirect before opening a connection."""

    def __init__(self, allow_private_network: bool = False):
        super().__init__()
        self.allow_private_network = allow_private_network

    def send(self, request, **kwargs):
        if not self.allow_private_network:
            _validate_public_request_target(request.url)
        return super().send(request, **kwargs)


@app.post("/api/execute")
def execute():
    payload = request.get_json(silent=True) or {}
    method = (payload.get("method") or "GET").upper()
    url = (payload.get("url") or "").strip()
    headers = payload.get("headers") or {}
    body = payload.get("body")
    body_mode = payload.get("bodyMode") or "raw"
    form_data = payload.get("formData") or []
    file_payload = payload.get("file") or {}

    if not url.startswith(("http://", "https://")):
        return jsonify({"error": "URL must start with http:// or https://"}), 400
    if not isinstance(headers, dict):
        return jsonify({"error": "'headers' must be an object"}), 400
    if body_mode not in {"none", "raw", "urlencoded", "formdata", "file"}:
        return jsonify({"error": "Unknown body mode"}), 400

    timeout_ms = payload.get("timeoutMs", 30000)
    if (
        isinstance(timeout_ms, bool)
        or not isinstance(timeout_ms, (int, float))
        or not 100 <= timeout_ms <= 300000
    ):
        return jsonify({"error": "'timeoutMs' must be a number from 100 to 300000"}), 400
    follow_redirects = payload.get("followRedirects", True)
    verify_ssl = payload.get("verifySsl", True)
    send_cookies = payload.get("sendCookies", True)
    allow_private_network = payload.get("allowPrivateNetwork", False)
    if (
        not isinstance(follow_redirects, bool)
        or not isinstance(verify_ssl, bool)
        or not isinstance(send_cookies, bool)
        or not isinstance(allow_private_network, bool)
    ):
        return jsonify({
            "error": "'followRedirects', 'verifySsl', 'sendCookies' and "
            "'allowPrivateNetwork' must be true or false"
        }), 400
    cookie_scope = payload.get("cookieScopeId")
    timeout_s = timeout_ms / 1000.0

    # HTTP header values cannot carry surrounding whitespace or line breaks;
    # exported collections often contain values like " application/json".
    clean_headers = {}
    for raw_key, raw_value in headers.items():
        key = str(raw_key).strip()
        if not key:
            continue
        value = " ".join(str(raw_value).splitlines()).strip()
        clean_headers[key] = value

    def header_present(name: str) -> bool:
        return any(key.lower() == name.lower() for key in clean_headers)

    data_param = None
    files_param = None
    try:
        if body_mode == "formdata":
            if not isinstance(form_data, list):
                return jsonify({"error": "'formData' must be a list"}), 400
            parts = []
            for entry in form_data:
                if not isinstance(entry, dict):
                    continue
                key = str(entry.get("key") or "")
                if not key:
                    continue
                if entry.get("type") == "file":
                    raw_bytes = _decode_base64(entry.get("data"))
                    filename = str(entry.get("fileName") or "file")
                    content_type = str(entry.get("contentType") or "application/octet-stream")
                    parts.append((key, (filename, raw_bytes, content_type)))
                else:
                    # Text fields also use multipart/form-data (no filename).
                    parts.append((key, (None, str(entry.get("value") or ""))))
            # Let requests add the multipart boundary.
            clean_headers = {k: v for k, v in clean_headers.items() if k.lower() != "content-type"}
            data_param = None
            files_param = parts or None
        elif body_mode == "file":
            if not isinstance(file_payload, dict):
                return jsonify({"error": "'file' must be an object"}), 400
            data_param = _decode_base64(file_payload.get("data"))
            if not header_present("Content-Type"):
                clean_headers["Content-Type"] = str(
                    file_payload.get("contentType") or "application/octet-stream"
                )
        elif body_mode == "urlencoded":
            data_param = body.encode("utf-8") if isinstance(body, str) and body else None
            if data_param is not None and not header_present("Content-Type"):
                clean_headers["Content-Type"] = "application/x-www-form-urlencoded"
        elif body_mode == "raw":
            data_param = body.encode("utf-8") if isinstance(body, str) and body else None
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    started = time.perf_counter()
    host = urlsplit(url).hostname or ""
    session = PublicTargetSession(allow_private_network)
    if send_cookies:
        session.cookies = _cookie_jar_for_scope(cookie_scope)
    try:
        response = session.request(
            method,
            url,
            headers=clean_headers,
            data=data_param,
            files=files_param,
            timeout=(min(10.0, timeout_s), timeout_s),
            allow_redirects=follow_redirects,
            verify=verify_ssl,
        )
    except requests.exceptions.RequestException as exc:
        return jsonify({"error": f"Request failed: {exc}"}), 502
    except UnsafeRequestTarget as exc:
        return jsonify({"error": str(exc)}), 400
    finally:
        # Persist cookies captured during this request (including redirects).
        if send_cookies:
            _store_scope_cookies(cookie_scope, session.cookies, host)

    elapsed_ms = int((time.perf_counter() - started) * 1000)
    try:
        text = response.content.decode(response.encoding or "utf-8", errors="replace")
    except (LookupError, UnicodeError):
        text = response.content.decode("utf-8", errors="replace")

    return jsonify(
        {
            "status": response.status_code,
            "statusText": response.reason or "",
            "headers": [[key, value] for key, value in response.headers.items()],
            "body": text,
            "timeMs": elapsed_ms,
            "size": len(response.content),
        }
    )


# --------------------------------------------------------------------------- #
# Proxy capture
# --------------------------------------------------------------------------- #
def _proxy_error(exc: ProxyError):
    return jsonify({"error": exc.message}), exc.status


@app.get("/api/proxy/status")
def proxy_status():
    return jsonify(proxy_manager.status())


@app.post("/api/proxy/start")
def proxy_start():
    payload = request.get_json(silent=True) or {}
    try:
        return jsonify(proxy_manager.start(payload))
    except ProxyError as exc:
        return _proxy_error(exc)


@app.post("/api/proxy/stop")
def proxy_stop():
    try:
        return jsonify(proxy_manager.stop())
    except ProxyError as exc:
        return _proxy_error(exc)


@app.post("/api/proxy/config")
def proxy_config():
    payload = request.get_json(silent=True) or {}
    try:
        return jsonify(proxy_manager.update_config(payload))
    except ProxyError as exc:
        return _proxy_error(exc)


@app.post("/api/proxy/captures/clear")
def proxy_clear_captures():
    try:
        return jsonify(proxy_manager.clear_captures())
    except ProxyError as exc:
        return _proxy_error(exc)


@app.get("/api/proxy/captures/<capture_id>")
def proxy_capture(capture_id: str):
    try:
        return jsonify(proxy_manager.get_capture(capture_id))
    except ProxyError as exc:
        return _proxy_error(exc)


@app.get("/api/proxy/breakpoints")
def proxy_breakpoints():
    return jsonify({"pending": proxy_manager.pending()})


@app.post("/api/proxy/breakpoints/<capture_id>/continue")
def proxy_breakpoint_continue(capture_id: str):
    payload = request.get_json(silent=True) or {}
    try:
        return jsonify(proxy_manager.continue_breakpoint(capture_id, payload))
    except ProxyError as exc:
        return _proxy_error(exc)


@app.post("/api/proxy/breakpoints/<capture_id>/abort")
def proxy_breakpoint_abort(capture_id: str):
    try:
        return jsonify(proxy_manager.abort_breakpoint(capture_id))
    except ProxyError as exc:
        return _proxy_error(exc)


@app.get("/api/proxy/ca")
def proxy_ca():
    path = proxy_manager.ca_file()
    if not path.exists():
        return jsonify({"error": "Start the proxy first to create the CA certificate."}), 404
    return send_file(
        path,
        mimetype="application/x-pem-file",
        as_attachment=True,
        download_name="mitmproxy-ca-cert.pem",
    )


@app.post("/api/proxy/ca/reset")
def proxy_ca_reset():
    try:
        return jsonify(proxy_manager.reset_ca())
    except ProxyError as exc:
        return _proxy_error(exc)


@app.post("/api/proxy/save-collection")
def proxy_save_collection():
    payload = request.get_json(silent=True) or {}
    try:
        captures = proxy_manager.selected_captures(payload.get("captureIds"))
        collection = build_collection(payload.get("name"), captures)
    except ProxyError as exc:
        return _proxy_error(exc)
    name = collection["info"]["name"]
    entries = load_collections()
    if any(item.get("name") == name for item in entries):
        return jsonify({"error": f'A collection named "{name}" already exists. Pick another name.'}), 409
    entry = {"id": uuid.uuid4().hex[:10], "name": name, "collection": collection}
    entries.append(entry)
    save_collections(entries)
    return jsonify({"id": entry["id"], "name": name, "requestCount": count_requests(collection)}), 201


# --------------------------------------------------------------------------- #
# LLM providers and local model servers
# --------------------------------------------------------------------------- #
LLM_LOCAL_LOCK = threading.Lock()
LLM_LOCAL_STATE = {
    "ollama": {"process": None, "modelPath": "", "command": None},
    "llamacpp": {"process": None, "modelPath": "", "command": None},
}
LLM_LOADED = {"ollama_model": None, "llamacpp_model": None}

# The app is local. Keep local binary names short and check the service URL before use.
LLM_PROVIDER_DEFAULTS = {
    "ollama": "http://127.0.0.1:11434",
    "llamacpp": "http://127.0.0.1:8080",
    "claude": "https://api.anthropic.com",
    "gemini": "https://generativelanguage.googleapis.com",
}


def _llm_base_url(value, default, *, require_https=False):
    url = str(value or default).strip().rstrip("/")
    parts = urlsplit(url)
    if parts.scheme not in {"http", "https"} or not parts.hostname:
        raise ValueError("Base URL must start with http:// or https://")
    if require_https and parts.scheme != "https":
        raise ValueError("Cloud provider base URLs must use HTTPS")
    if parts.username is not None or parts.password is not None:
        raise ValueError("Base URL must not contain credentials")
    if parts.query or parts.fragment:
        raise ValueError("Base URL must not contain a query or fragment")
    try:
        parts.port
    except ValueError as exc:
        raise ValueError("Base URL has an invalid port") from exc
    return url


def _llm_private_network_allowed(payload):
    value = payload.get("allowPrivateNetwork", False)
    if not isinstance(value, bool):
        raise ValueError("'allowPrivateNetwork' must be true or false")
    return value


def _llm_host_port(base_url, default_port):
    parts = urlsplit(base_url)
    host = parts.hostname or "127.0.0.1"
    port = parts.port or default_port
    return host, port


def _llm_service_ready(url, timeout=2.0):
    try:
        response = requests.get(url, timeout=timeout)
        return response.status_code == 200
    except requests.RequestException:
        return False


def _llm_wait_ready(url, timeout=15.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if _llm_service_ready(url, timeout=1.0):
            return True
        time.sleep(0.3)
    return False


def _llm_models(payload):
    provider = str(payload.get("provider") or "").strip().lower()
    if provider == "ollama":
        base = _llm_base_url(payload.get("baseUrl"), LLM_PROVIDER_DEFAULTS["ollama"])
        response = requests.get(base + "/api/tags", timeout=4)
        response.raise_for_status()
        data = response.json() or {}
        return [str(item.get("name")) for item in data.get("models") or [] if isinstance(item, dict) and item.get("name")]
    if provider == "llamacpp":
        base = _llm_base_url(payload.get("baseUrl"), LLM_PROVIDER_DEFAULTS["llamacpp"])
        try:
            response = requests.get(base + "/v1/models", timeout=4)
            response.raise_for_status()
            data = response.json() or {}
            models = [str(item.get("id")) for item in data.get("data") or [] if isinstance(item, dict) and item.get("id")]
            return models or ["local"]
        except requests.RequestException:
            response = requests.get(base + "/health", timeout=4)
            response.raise_for_status()
            return ["local"]
    if provider == "claude":
        api_key = str(payload.get("apiKey") or "").strip()
        if not api_key:
            raise ValueError("Claude API key is required")
        base = _llm_base_url(payload.get("baseUrl"), LLM_PROVIDER_DEFAULTS["claude"], require_https=True)
        response = PublicTargetSession(_llm_private_network_allowed(payload)).get(
            base + "/v1/models",
            headers={"x-api-key": api_key, "anthropic-version": "2023-06-01"},
            timeout=10,
        )
        response.raise_for_status()
        data = response.json() or {}
        return [str(item.get("id")) for item in data.get("data") or [] if isinstance(item, dict) and item.get("id")]
    if provider == "gemini":
        api_key = str(payload.get("apiKey") or "").strip()
        if not api_key:
            raise ValueError("Gemini API key is required")
        base = _llm_base_url(payload.get("baseUrl"), LLM_PROVIDER_DEFAULTS["gemini"], require_https=True)
        response = PublicTargetSession(_llm_private_network_allowed(payload)).get(
            base + "/v1beta/models", params={"key": api_key}, timeout=10
        )
        response.raise_for_status()
        data = response.json() or {}
        models = []
        for item in data.get("models") or []:
            if not isinstance(item, dict):
                continue
            name = str(item.get("name") or "")
            if name:
                models.append(name.rsplit("/", 1)[-1])
        return models
    raise ValueError("Unknown LLM provider")


@app.post("/api/llm/connect")
def llm_connect():
    payload = request.get_json(silent=True) or {}
    provider = str(payload.get("provider") or "").strip().lower()
    try:
        models = _llm_models(payload)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    except requests.RequestException as exc:
        return jsonify({"error": f"Could not connect: {exc}"}), 502
    except (TypeError, ValueError) as exc:
        return jsonify({"error": f"Unexpected connect response: {exc}"}), 502
    labels = {"ollama": "Ollama", "llamacpp": "llama.cpp", "claude": "Claude", "gemini": "Gemini"}
    return jsonify({
        "ok": True,
        "models": models,
        "message": f"Connected to {labels.get(provider, provider)}" + (f" ({len(models)} models)" if models else ""),
    })


def _llm_ollama_chat(base, model, messages, timeout):
    with LLM_LOCAL_LOCK:
        previous = LLM_LOADED.get("ollama_model")
        if previous and previous != model:
            try:
                requests.post(base + "/api/generate", json={"model": previous, "keep_alive": 0}, timeout=5)
            except requests.RequestException:
                pass
        LLM_LOADED["ollama_model"] = model
    response = requests.post(
        base + "/api/chat",
        json={"model": model, "messages": messages, "stream": False},
        timeout=timeout,
    )
    response.raise_for_status()
    data = response.json() or {}
    message = data.get("message") if isinstance(data, dict) else None
    return str((message or {}).get("content") or "")


def _llm_llamacpp_chat(base, model, messages, timeout):
    with LLM_LOCAL_LOCK:
        previous = LLM_LOADED.get("llamacpp_model")
        if previous and previous != model:
            try:
                requests.post(base + "/models/unload", json={"model": previous}, timeout=5)
            except requests.RequestException:
                pass
        LLM_LOADED["llamacpp_model"] = model
    body = {"messages": messages, "stream": False}
    if model:
        body["model"] = model
    response = requests.post(base + "/v1/chat/completions", json=body, timeout=timeout)
    response.raise_for_status()
    data = response.json() or {}
    choices = data.get("choices") or []
    if not choices:
        return ""
    message = choices[0].get("message") or {}
    return str(message.get("content") or "")


def _llm_claude_chat(base, api_key, model, messages, timeout, allow_private_network=False):
    if not api_key:
        raise ValueError("Claude API key is required")
    system_parts = [str(item.get("content") or "") for item in messages if item.get("role") == "system"]
    conversation = [
        {"role": item["role"], "content": str(item.get("content") or "")}
        for item in messages
        if item.get("role") in ("user", "assistant")
    ]
    body = {"model": model or "claude-sonnet-4-5", "max_tokens": 2048, "messages": conversation}
    if system_parts:
        body["system"] = "\n\n".join(system_parts)
    response = PublicTargetSession(allow_private_network).post(
        base + "/v1/messages",
        headers={
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
        },
        json=body,
        timeout=timeout,
    )
    response.raise_for_status()
    data = response.json() or {}
    blocks = data.get("content") or []
    return "".join(str(block.get("text") or "") for block in blocks if isinstance(block, dict) and block.get("type") == "text")


def _llm_gemini_chat(base, api_key, model, messages, timeout, allow_private_network=False):
    if not api_key:
        raise ValueError("Gemini API key is required")
    system_parts = []
    contents = []
    for item in messages:
        role = item.get("role")
        text = str(item.get("content") or "")
        if role == "system":
            system_parts.append(text)
        elif role in ("user", "assistant"):
            contents.append({
                "role": "model" if role == "assistant" else "user",
                "parts": [{"text": text}],
            })
    body = {"contents": contents}
    if system_parts:
        body["systemInstruction"] = {"parts": [{"text": "\n\n".join(system_parts)}]}
    model_name = quote(model or "gemini-2.5-flash", safe="")
    response = PublicTargetSession(allow_private_network).post(
        f"{base}/v1beta/models/{model_name}:generateContent",
        params={"key": api_key},
        json=body,
        timeout=timeout,
    )
    response.raise_for_status()
    data = response.json() or {}
    candidates = data.get("candidates") or []
    if not candidates:
        return ""
    parts = ((candidates[0].get("content") or {}).get("parts") or [])
    return "".join(str(part.get("text") or "") for part in parts if isinstance(part, dict))


@app.post("/api/llm/chat")
def llm_chat():
    payload = request.get_json(silent=True) or {}
    provider = str(payload.get("provider") or "").strip().lower()
    raw_messages = payload.get("messages")
    if not isinstance(raw_messages, list) or not raw_messages:
        return jsonify({"error": "messages must be a non-empty list"}), 400
    messages = []
    for item in raw_messages:
        if not isinstance(item, dict):
            continue
        role = str(item.get("role") or "")
        content = str(item.get("content") or "")
        if role in ("system", "user", "assistant") and content.strip():
            messages.append({"role": role, "content": content})
    if not any(item["role"] == "user" for item in messages):
        return jsonify({"error": "Add a user prompt first"}), 400
    model = str(payload.get("model") or "").strip()
    api_key = str(payload.get("apiKey") or "").strip()
    try:
        timeout = float(payload.get("timeoutSeconds") or 180)
    except (TypeError, ValueError):
        timeout = 180
    timeout = max(5.0, min(timeout, 600.0))
    try:
        allow_private_network = _llm_private_network_allowed(payload)
        if provider == "ollama":
            if not model:
                return jsonify({"error": "Pick an Ollama model first"}), 400
            base = _llm_base_url(payload.get("baseUrl"), LLM_PROVIDER_DEFAULTS["ollama"])
            text = _llm_ollama_chat(base, model, messages, timeout)
        elif provider == "llamacpp":
            base = _llm_base_url(payload.get("baseUrl"), LLM_PROVIDER_DEFAULTS["llamacpp"])
            text = _llm_llamacpp_chat(base, model, messages, timeout)
        elif provider == "claude":
            base = _llm_base_url(payload.get("baseUrl"), LLM_PROVIDER_DEFAULTS["claude"], require_https=True)
            text = _llm_claude_chat(base, api_key, model, messages, timeout, allow_private_network)
        elif provider == "gemini":
            base = _llm_base_url(payload.get("baseUrl"), LLM_PROVIDER_DEFAULTS["gemini"], require_https=True)
            text = _llm_gemini_chat(base, api_key, model, messages, timeout, allow_private_network)
        else:
            return jsonify({"error": "Unknown LLM provider"}), 400
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    except requests.RequestException as exc:
        return jsonify({"error": f"LLM request failed: {exc}"}), 502
    except (KeyError, TypeError, ValueError, IndexError) as exc:
        return jsonify({"error": f"Unexpected LLM response: {exc}"}), 502
    return jsonify({"text": text, "provider": provider, "model": model})


@app.post("/api/llm/local/start")
def llm_local_start():
    payload = request.get_json(silent=True) or {}
    provider = str(payload.get("provider") or "").strip().lower()
    if provider not in ("ollama", "llamacpp"):
        return jsonify({"error": "provider must be 'ollama' or 'llamacpp'"}), 400
    try:
        base = _llm_base_url(payload.get("baseUrl"), LLM_PROVIDER_DEFAULTS[provider])
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    host, port = _llm_host_port(base, 11434 if provider == "ollama" else 8080)
    cli_command = str(payload.get("cliCommand") or "").strip()
    model_path = str(payload.get("modelPath") or "").strip()
    if cli_command:
        try:
            command = shlex.split(cli_command)
        except ValueError as exc:
            return jsonify({"error": f"Invalid CLI command: {exc}"}), 400
        if not command:
            return jsonify({"error": "CLI command is required"}), 400
        binary_name = os.path.basename(command[0]).lower()
        if provider == "ollama":
            if binary_name not in ("ollama", "llama"):
                return jsonify({"error": "CLI command must be 'ollama serve' (or 'llama serve')"}), 400
            if len(command) == 1:
                command.append("serve")
            if len(command) != 2 or command[1] != "serve":
                return jsonify({"error": "CLI command must be 'ollama serve' (or 'llama serve')"}), 400
        else:
            if binary_name in ("llama", "llama.exe"):
                if len(command) == 1:
                    command.append("serve")
                if len(command) != 2 or command[1] != "serve":
                    return jsonify({"error": "CLI command must be 'llama serve' or 'llama-server -m <model>' for llama.cpp"}), 400
            elif binary_name in ("llama-server", "llama-server.exe"):
                has_model = any(token in ("-m", "--model") or token.startswith("--model=") for token in command)
                if not has_model:
                    if not model_path:
                        return jsonify({"error": "CLI command must include a model (-m path) for llama.cpp"}), 400
                    command.extend(["-m", model_path])
            else:
                return jsonify({"error": "CLI command must be 'llama serve' or 'llama-server -m <model>' for llama.cpp"}), 400
            if "--host" not in command and not any(token.startswith("--host=") for token in command):
                command.extend(["--host", host])
            if "--port" not in command and not any(token.startswith("--port=") for token in command):
                command.extend(["--port", str(port)])
            if binary_name in ("llama", "llama.exe") and "--models-max" not in command and not any(token.startswith("--models-max=") for token in command):
                command.extend(["--models-max", "1"])
    else:
        binary = str(payload.get("binaryPath") or ("ollama" if provider == "ollama" else "llama-server")).strip()
        if not binary:
            return jsonify({"error": "Binary path is required"}), 400
        if os.path.basename(binary).lower() not in (("ollama", "llama") if provider == "ollama" else ("llama-server", "llama-server.exe", "llama")):
            return jsonify({"error": "Binary must be 'ollama' (or 'llama')" if provider == "ollama" else "Binary must be 'llama-server'"}), 400
        if provider == "llamacpp" and not model_path:
            return jsonify({"error": "Model file path is required for llama.cpp"}), 400
        if provider == "ollama":
            command = [binary, "serve"]
        else:
            command = [binary, "-m", model_path, "--host", host, "--port", str(port)]
    ready_url = base + ("/api/tags" if provider == "ollama" else "/health")
    with LLM_LOCAL_LOCK:
        info = LLM_LOCAL_STATE[provider]
        existing = info.get("process")
        if existing is not None and existing.poll() is None:
            if command != info.get("command"):
                existing.terminate()
                try:
                    existing.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    existing.kill()
                info["process"] = None
            else:
                return jsonify({"ok": True, "alreadyRunning": True, "message": f"{provider} server is already running"})
        if _llm_service_ready(ready_url, timeout=1.0):
            return jsonify({"ok": True, "alreadyRunning": True, "message": f"{provider} server is already running"})
        env = os.environ.copy()
        if provider == "ollama":
            env["OLLAMA_HOST"] = f"{host}:{port}"
        try:
            process = subprocess.Popen(
                command,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                env=env,
            )
        except (OSError, ValueError) as exc:
            return jsonify({"error": f"Could not start {provider} server: {exc}"}), 502
        info["process"] = process
        info["command"] = list(command)
        info["modelPath"] = model_path
        if not _llm_wait_ready(ready_url, timeout=15.0 if provider == "ollama" else 30.0):
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
            info["process"] = None
            info["command"] = None
            info["modelPath"] = ""
            if provider == "ollama":
                LLM_LOADED["ollama_model"] = None
            else:
                LLM_LOADED["llamacpp_model"] = None
            return jsonify({"error": f"{provider} server did not start in time. Check the CLI command and IP:port."}), 502
    return jsonify({"ok": True, "message": f"{'Ollama' if provider == 'ollama' else 'llama.cpp'} server started"})


@app.post("/api/llm/local/stop")
def llm_local_stop():
    payload = request.get_json(silent=True) or {}
    provider = str(payload.get("provider") or "").strip().lower()
    if provider not in ("ollama", "llamacpp"):
        return jsonify({"error": "provider must be 'ollama' or 'llamacpp'"}), 400
    with LLM_LOCAL_LOCK:
        info = LLM_LOCAL_STATE[provider]
        process = info.get("process")
        info["process"] = None
        info["command"] = None
        info["modelPath"] = ""
        if provider == "ollama":
            LLM_LOADED["ollama_model"] = None
        else:
            LLM_LOADED["llamacpp_model"] = None
        if process is None or process.poll() is not None:
            return jsonify({"ok": True, "message": f"No {provider} server started by Mini Postman is running"})
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
    return jsonify({"ok": True, "message": f"{'Ollama' if provider == 'ollama' else 'llama.cpp'} server stopped"})


def _llama_cache_list_models(cli_command):
    try:
        cmd = shlex.split(cli_command) if cli_command else ["llama"]
    except ValueError:
        return []
    binary = cmd[0] if cmd else "llama"
    base = os.path.basename(binary).lower()
    if base in ("llama", "llama.exe"):
        argv = [binary, "cli", "--cache-list"]
    elif base in ("llama-server", "llama-server.exe", "llama-cli", "llama-cli.exe"):
        argv = [binary, "--cache-list"]
    else:
        return []
    try:
        result = subprocess.run(argv, capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return []
    models = []
    for line in (result.stdout or "").splitlines():
        head, dot, rest = line.strip().partition(".")
        if dot and head.isdigit() and rest.strip():
            models.append(rest.strip())
    return models


@app.post("/api/llm/local/models")
def llm_local_models():
    payload = request.get_json(silent=True) or {}
    provider = str(payload.get("provider") or "").strip().lower()
    if provider != "llamacpp":
        return jsonify({"error": "provider must be 'llamacpp'"}), 400
    cli_command = str(payload.get("cliCommand") or "").strip()
    try:
        cmd = shlex.split(cli_command) if cli_command else ["llama"]
    except ValueError as exc:
        return jsonify({"error": f"Invalid CLI command: {exc}"}), 400
    binary_name = os.path.basename(cmd[0] if cmd else "llama").lower()
    if binary_name not in ("llama", "llama.exe", "llama-server", "llama-server.exe", "llama-cli", "llama-cli.exe"):
        return jsonify({"error": "CLI command must use 'llama' or 'llama-server'"}), 400
    return jsonify({"ok": True, "models": _llama_cache_list_models(cli_command)})


@app.get("/api/llm/local/status")
def llm_local_status():
    with LLM_LOCAL_LOCK:
        out = {}
        for provider, info in LLM_LOCAL_STATE.items():
            process = info.get("process")
            out[provider] = {
                "running": bool(process is not None and process.poll() is None),
                "modelPath": info.get("modelPath") or "",
            }
        return jsonify(out)


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)
