"""Mini Postman: API testing with collections, environments, test scripts, reports, test data and matrices."""

from __future__ import annotations

import base64
import binascii
import json
import os
import shutil
import tempfile
import time
import uuid
from http.cookiejar import Cookie
from pathlib import Path
from urllib.parse import urlsplit

import requests
from flask import Flask, jsonify, render_template, request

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
DATASET_MODES = {"manual", "script", "regex", "rule"}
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


def _openapi_server_url(spec: dict) -> str:
    servers = spec.get("servers")
    if isinstance(servers, list) and servers:
        first = servers[0] if isinstance(servers[0], dict) else {}
        url = str(first.get("url") or "").strip()
        if url:
            # Keep absolute URLs; resolve relative server URLs against a placeholder.
            if url.startswith("http://") or url.startswith("https://"):
                return url.rstrip("/")
            return "{{baseUrl}}" + ("" if url.startswith("/") else "/") + url.rstrip("/")
    # Swagger 2.0
    host = str(spec.get("host") or "").strip()
    if host:
        schemes = spec.get("schemes") if isinstance(spec.get("schemes"), list) else []
        scheme = str(schemes[0]) if schemes else "https"
        base_path = str(spec.get("basePath") or "/")
        if not base_path.startswith("/"):
            base_path = "/" + base_path
        return f"{scheme}://{host}{base_path}".rstrip("/")
    return "{{baseUrl}}"


def _openapi_security_to_auth(spec: dict, security) -> dict | None:
    """Map first supported OpenAPI security requirement to a Postman-like auth."""
    if not isinstance(security, list) or not security:
        return None
    components = ((spec.get("components") or {}).get("securitySchemes") or {})
    # swagger2
    if not components and isinstance(spec.get("securityDefinitions"), dict):
        components = spec.get("securityDefinitions") or {}
    for req in security:
        if not isinstance(req, dict) or not req:
            continue
        name = next(iter(req.keys()))
        scheme = components.get(name) if isinstance(components, dict) else None
        if not isinstance(scheme, dict):
            continue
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
        if typ == "apiKey":
            loc = "header" if str(scheme.get("in") or "header") == "header" else "query"
            key_name = str(scheme.get("name") or "api_key")
            return {"type": "apikey", "apikey": [
                {"key": "key", "value": key_name, "type": "string"},
                {"key": "value", "value": "{{apiKey}}", "type": "string"},
                {"key": "in", "value": loc, "type": "string"},
            ]}
        if typ in {"oauth2", "openIdConnect"}:
            return {"type": "oauth2", "oauth2": [{"key": "accessToken", "value": "{{accessToken}}", "type": "string"}]}
    return None


def _schema_example(schema, components=None, depth=0):
    if not isinstance(schema, dict) or depth > 4:
        return "string" if depth > 4 else {}
    if "$ref" in schema and isinstance(components, dict):
        ref = str(schema.get("$ref") or "")
        # resolve local refs like #/components/schemas/Name
        parts = [p for p in ref.lstrip("#/").split("/") if p]
        root = components.get("__root__") if isinstance(components, dict) else None
        if isinstance(root, dict) and parts:
            node = root
            for p in parts:
                node = node.get(p) if isinstance(node, dict) else None
            if isinstance(node, dict):
                return _schema_example(node, components, depth + 1)
        return {}
    if "example" in schema:
        return schema["example"]
    if "default" in schema:
        return schema["default"]
    if isinstance(schema.get("enum"), list) and schema["enum"]:
        return schema["enum"][0]
    typ = schema.get("type")
    if typ == "object" or (isinstance(schema.get("properties"), dict)):
        props = schema.get("properties") or {}
        out = {}
        for k, v in list(props.items())[:20]:
            out[k] = _schema_example(v if isinstance(v, dict) else {}, components, depth + 1)
        return out
    if typ == "array":
        items = schema.get("items") if isinstance(schema.get("items"), dict) else {}
        return [_schema_example(items, components, depth + 1)]
    if typ == "integer":
        return 0
    if typ == "number":
        return 0
    if typ == "boolean":
        return False
    return "string"


def _openapi_body(spec: dict, operation: dict):
    # OpenAPI 3 requestBody
    rb = operation.get("requestBody")
    if isinstance(rb, dict):
        content = rb.get("content")
        if isinstance(content, dict):
            # prefer json
            for ctype, media in content.items():
                if not isinstance(media, dict):
                    continue
                ct = str(ctype).lower()
                if ct == "application/json" or ct.endswith("+json") or ct.startswith("application/json"):
                    schema = media.get("schema") if isinstance(media.get("schema"), dict) else None
                    example = media.get("example") if "example" in media else None
                    if example is None and isinstance(schema, dict):
                        comps = {"__root__": spec}
                        example = _schema_example(schema, comps, 0)
                    try:
                        raw = json.dumps(example, indent=2, ensure_ascii=False)
                    except Exception:
                        raw = "{}"
                    return {"mode": "raw", "raw": raw, "options": {"raw": {"language": "json"}}}
            # form-urlencoded
            if "application/x-www-form-urlencoded" in content:
                media = content.get("application/x-www-form-urlencoded") or {}
                schema = media.get("schema") if isinstance(media, dict) else {}
                props = schema.get("properties") if isinstance(schema, dict) else {}
                required = set(schema.get("required") or []) if isinstance(schema, dict) else set()
                rows = []
                for k, v in (props or {}).items():
                    ex = _schema_example(v if isinstance(v, dict) else {}, {"__root__": spec}, 0)
                    rows.append({"key": k, "value": "" if isinstance(ex, (dict, list)) else str(ex), "disabled": False})
                return {"mode": "urlencoded", "urlencoded": rows}
            # first available
            for ctype, media in content.items():
                if isinstance(media, dict) and "example" in media:
                    try:
                        raw = json.dumps(media["example"], indent=2, ensure_ascii=False)
                    except Exception:
                        raw = str(media["example"])
                    lang = "json" if "json" in ctype else "text"
                    return {"mode": "raw", "raw": raw, "options": {"raw": {"language": lang}}}
    # Swagger2 body param
    params = operation.get("parameters")
    if isinstance(params, list):
        for p in params:
            if isinstance(p, dict) and p.get("in") == "body":
                schema = p.get("schema") if isinstance(p.get("schema"), dict) else {}
                comps = {"__root__": spec}
                example = _schema_example(schema, comps, 0)
                try:
                    raw = json.dumps(example, indent=2, ensure_ascii=False)
                except Exception:
                    raw = "{}"
                return {"mode": "raw", "raw": raw, "options": {"raw": {"language": "json"}}}
        # swagger2 formData
        form = [p for p in params if isinstance(p, dict) and p.get("in") == "formData"]
        if form:
            rows = []
            for p in form:
                rows.append({"key": str(p.get("name") or ""), "value": str(p.get("default") or ""), "disabled": False})
            return {"mode": "urlencoded", "urlencoded": rows}
    return None


def _openapi_params(operation: dict, path_item: dict):
    params = []
    seen = set()
    for src in (path_item.get("parameters") or []), (operation.get("parameters") or []):
        if not isinstance(src, list):
            continue
        for p in src:
            if not isinstance(p, dict):
                continue
            name = str(p.get("name") or "")
            loc = str(p.get("in") or "")
            if not name or loc not in {"query", "header"}:
                continue
            key = (loc, name.lower())
            if key in seen:
                # operation overrides path-level
                params = [x for x in params if not (x.get("_loc") == loc and x.get("key", "").lower() == name.lower())]
            seen.add(key)
            example = p.get("example")
            if example is None:
                schema = p.get("schema") if isinstance(p.get("schema"), dict) else {}
                example = schema.get("default", schema.get("example", ""))
            params.append({
                "key": name,
                "value": "" if example is None else str(example),
                "disabled": not bool(p.get("required", False)) and loc == "query" and example in (None, ""),
                "_loc": loc,
                "_required": bool(p.get("required", False)),
            })
    headers = [{"key": p["key"], "value": p["value"], "disabled": p.get("disabled", False)} for p in params if p["_loc"] == "header"]
    query = [{"key": p["key"], "value": p["value"], "disabled": p.get("disabled", False)} for p in params if p["_loc"] == "query"]
    return headers, query


def _openapi_to_collection(spec: dict, source_name: str = "") -> dict:
    info = spec.get("info") if isinstance(spec.get("info"), dict) else {}
    title = str(info.get("title") or source_name or "Imported OpenAPI")
    version = str(info.get("version") or "").strip()
    name = f"{title} {version}".strip() if version else title
    base = _openapi_server_url(spec)
    # collection-level vars
    variables = [{"key": "baseUrl", "value": base, "type": "string"}]
    auth = _openapi_security_to_auth(spec, spec.get("security"))

    paths = spec.get("paths") if isinstance(spec.get("paths"), dict) else {}
    # Group by tag
    tag_folders: dict[str, list] = {}
    folder_order: list[str] = []
    for path, path_item in paths.items():
        if not isinstance(path_item, dict):
            continue
        common_params = path_item.get("parameters")
        for method in ("get", "post", "put", "patch", "delete", "head", "options"):
            op = path_item.get(method)
            if not isinstance(op, dict):
                continue
            tags = op.get("tags") if isinstance(op.get("tags"), list) and op.get("tags") else ["Default"]
            tag = str(tags[0]) or "Default"
            if tag not in tag_folders:
                tag_folders[tag] = []
                folder_order.append(tag)

            op_name = str(op.get("summary") or op.get("operationId") or f"{method.upper()} {path}")
            raw_path = str(path)
            # Convert {id} to :id for path vars, keep as {{}} friendly
            postman_path = raw_path.replace("{", ":").replace("}", "")
            url_raw = "{{baseUrl}}" + (raw_path if raw_path.startswith("/") else "/" + raw_path)
            headers, query = _openapi_params(op, path_item)
            # ensure JSON accept/content-type hints
            has_accept = any(h["key"].lower() == "accept" for h in headers)
            body = _openapi_body(spec, op)
            if body and not any(h["key"].lower() == "content-type" for h in headers):
                if body.get("mode") == "raw":
                    headers.append({"key": "Content-Type", "value": "application/json"})
                elif body.get("mode") == "urlencoded":
                    headers.append({"key": "Content-Type", "value": "application/x-www-form-urlencoded"})
            if not has_accept:
                headers.append({"key": "Accept", "value": "application/json"})

            # path variables
            path_vars = []
            if isinstance(path_item.get("parameters"), list) or isinstance(op.get("parameters"), list):
                for src in (path_item.get("parameters") or []), (op.get("parameters") or []):
                    if not isinstance(src, list):
                        continue
                    for p in src:
                        if isinstance(p, dict) and p.get("in") == "path":
                            pname = str(p.get("name") or "")
                            if pname and not any(v["key"] == pname for v in path_vars):
                                path_vars.append({"key": pname, "value": f"{{{{{pname}}}}}"})

            req = {
                "method": method.upper(),
                "header": headers,
                "url": {
                    "raw": url_raw + ("?" + "&".join(f"{q['key']}={q['value']}" for q in query) if query else ""),
                    "host": ["{{baseUrl}}"],
                    "path": [seg for seg in postman_path.lstrip("/").split("/") if seg],
                },
            }
            if query:
                req["url"]["query"] = [{"key": q["key"], "value": q["value"], "disabled": q.get("disabled", False)} for q in query]
            if path_vars:
                req["url"]["variable"] = path_vars
                # also use {{var}} form in raw for our resolver
                for v in path_vars:
                    req["url"]["raw"] = req["url"]["raw"].replace("{" + v["key"] + "}", "{{" + v["key"] + "}}")
            if body:
                req["body"] = body

            op_security = op.get("security", spec.get("security"))
            op_auth = _openapi_security_to_auth(spec, op_security)
            if op_auth:
                req["auth"] = op_auth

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


@app.get("/api/testdata")
def get_test_data():
    return jsonify(load_test_data())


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
    if (
        not isinstance(follow_redirects, bool)
        or not isinstance(verify_ssl, bool)
        or not isinstance(send_cookies, bool)
    ):
        return jsonify({"error": "'followRedirects', 'verifySsl' and 'sendCookies' must be true or false"}), 400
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
    session = requests.Session()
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


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True)
