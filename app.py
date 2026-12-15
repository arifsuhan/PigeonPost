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
from pathlib import Path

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


@app.post("/api/import")
def import_collection():
    payload = request.get_json(silent=True) or {}
    data = payload.get("collection") if isinstance(payload, dict) else None
    if data is None and "file" in request.files:
        try:
            data = json.loads(request.files["file"].read().decode("utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError):
            return jsonify({"error": "File is not valid JSON"}), 400
    if not isinstance(data, dict) or "item" not in data:
        return jsonify({"error": "Not a Postman collection (missing 'item')"}), 400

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
    if not isinstance(follow_redirects, bool) or not isinstance(verify_ssl, bool):
        return jsonify({"error": "'followRedirects' and 'verifySsl' must be true or false"}), 400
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
    try:
        response = requests.request(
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
