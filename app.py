"""Mini Postman: API testing with collections, environments, test scripts, reports, test data and matrices."""

from __future__ import annotations

import json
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
DATASET_MODES = {"manual", "script", "regex", "rule"}


# --------------------------------------------------------------------------- #
# Storage helpers
# --------------------------------------------------------------------------- #
def _load(path: Path, default):
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return default


def _save(path: Path, value) -> None:
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False), encoding="utf-8")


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
# Request execution (server-side proxy avoids browser CORS limits)
# --------------------------------------------------------------------------- #
@app.post("/api/execute")
def execute():
    payload = request.get_json(silent=True) or {}
    method = (payload.get("method") or "GET").upper()
    url = (payload.get("url") or "").strip()
    headers = payload.get("headers") or {}
    body = payload.get("body")

    if not url.startswith(("http://", "https://")):
        return jsonify({"error": "URL must start with http:// or https://"}), 400
    if not isinstance(headers, dict):
        return jsonify({"error": "'headers' must be an object"}), 400

    # HTTP header values cannot carry surrounding whitespace or line breaks;
    # exported collections often contain values like " application/json".
    clean_headers = {}
    for raw_key, raw_value in headers.items():
        key = str(raw_key).strip()
        if not key:
            continue
        value = " ".join(str(raw_value).splitlines()).strip()
        clean_headers[key] = value

    started = time.perf_counter()
    try:
        response = requests.request(
            method,
            url,
            headers=clean_headers,
            data=body.encode("utf-8") if isinstance(body, str) and body else None,
            timeout=(10, 30),
            allow_redirects=True,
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
