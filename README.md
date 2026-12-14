# Setup & Run Guide

How to set up and run **Mini Postman** — the Flask + HTML/CSS/JS API testing app in this repo.

---

## Prerequisites

| Requirement | Version | Check |
|---|---|---|
| Python | 3.9+ | `python3 --version` |
| pip | bundled with Python | `python3 -m pip --version` |

No Node.js, database, or external services are required. The browser does the test execution; Flask only proxies HTTP requests and stores JSON files.

---

## 1. Get the project

```bash
cd /path/to/project
```

You should see `app.py`, `requirements.txt`, `templates/`, `static/`, and `samples/`.

## 2. Create a virtual environment

```bash
python3 -m venv .venv
```

Activate it:

```bash
# macOS / Linux
source .venv/bin/activate

# Windows (PowerShell)
.venv\Scripts\Activate.ps1

# Windows (cmd)
.venv\Scripts\activate.bat
```

> `.venv/` is already in `.gitignore`. You can skip activation and call `./.venv/bin/python` directly if you prefer.

## 3. Install dependencies

```bash
pip install -r requirements.txt
```

This installs:

- **Flask** — web server and routes
- **requests** — server-side HTTP client used to execute your API calls

## 4. Start the app

```bash
python app.py
```

Expected output:

```
 * Running on http://127.0.0.1:5000
 * Debug mode: on
```

Open **http://127.0.0.1:5000** in your browser.

Stop the server with `Ctrl+C`.

> The dev server uses `debug=True` (auto-reload). Do not expose it to untrusted networks or use it as a production server.

---

## First Run: Load the Demo

The app starts empty. Two sample files live in `samples/`.

1. **Import the environment**
   Click **Import** → choose `samples/demo.postman_environment.json`.
   It defines `baseUrl` (`https://jsonplaceholder.typicode.com`), `token`, and `postId`.

2. **Import the collection**
   Click **Import** again → choose `samples/demo.postman_collection.json`.
   The same button accepts either file type: collections and environments are detected from the JSON.
   It contains three requests: *List posts*, *Get post by id*, and *Create post*, with test scripts and a bearer-auth example.

3. Confirm the environment dropdown shows **Demo Environment**.

4. Click **Run collection**.

You should see the report modal with 3 requests and their test results (the *Create post* request uses a fake token, so expect an auth/status failure against the live API — that's the demo working as intended).

### Importing your own work

- **Collections:** Postman → collection `...` menu → **Export** → Collection v2.1 → import the `.json`.
- **Environments:** Postman → environment → **Export** → import the `.json`.
- Imports are stored by collection name; re-importing the same name replaces the previous copy.

---

## Using the App

| Action | Where |
|---|---|
| Create a collection | **+ Collection** in the sidebar header |
| Create a folder / subfolder | **+ Folder** in the tree, or **+** on any folder row to add a folder inside it |
| Create a request | **+ Request** in the tree — fill the form, or switch to **Import cURL** and paste a command |
| Open a request | Left sidebar tree (folders nest and collapse). Each request opens in its own tab, so you can keep several open |
| Switch between open requests | Click a tab above the request bar; use ‹ / › to scroll the tab strip when it is full |
| Close tabs | ✕ on a tab, or **⋯** at the end of the tab strip → **Close other tabs** / **Close all tabs** |
| Save a request | **Save** beside **Send** (changes also save automatically) |
| Move a request to another folder | **⋯** beside the request row → **Move to folder…** → pick a folder (or Root) → **Move** |
| Rename a request | **⋯** beside the request row → **Rename request** |
| Duplicate a request | **⋯** beside the request row → **Duplicate request**; the copy goes below the original in the same folder |
| Delete a request or folder | **⋯** beside the request or folder row → **Delete request** / **Delete folder** |
| Collapse / expand a folder | Click the folder row |
| Switch dark / light mode | **Light** / **Dark** button in the top bar |
| Move the response pane | **Right** / **Bottom** button in the response header — puts the response beside the request or below it. The choice is remembered in `localStorage` (`mp-response-side`). Below 860px wide the response always stays below |
| Change method / URL | Top request bar |
| Edit headers | **Headers** tab |
| Edit raw JSON body | **Body** tab |
| Edit test script | **Tests** tab (JavaScript colours, `{{variables}}` in orange) |
| Edit pre-request script | **Pre-request** tab (JavaScript colours, `{{variables}}` in orange) |
| Send one request | **Send** |
| Switch the active collection | **Collection** dropdown in the top bar; the sidebar shows only the selected collection. Open tabs stay, and clicking a tab of another collection switches back to it |
| Colour-code and beautify a JSON body | **Beautify JSON** in the **Body** tab; the editor is syntax-highlighted as you type. `{{variable}}` placeholders are coloured in the URL and the body |
| Read a highlighted response | **Body** tab is auto-prettified with JSON colours; **Headers** shows coloured keys/values |
| Add a starter test script | **Insert starter tests** in the **Tests** tab (new requests get one automatically) |
| Generate reusable test data | **Test data** in the **More** menu (beside **Export report**) — Manual grid, Script, Regex or Rule |
| Build a test matrix | **Test matrix** in the **More** menu (beside **Export report**) — link a collection's APIs to generated data cases |
| Run selected requests | **Run collection** opens a window that lists every request in the selected collection, all ticked. Untick the ones you do not want, or press **Select all** / **Clear all**. Then press **Run N requests**. A progress bar, a live report table and the current request's response (with start and finish time) update after each request. Click any row of the live table to see that request's full details (status, tests, request, response headers, body, logs). **Export report** opens the report window with the run results. **Close** ends the window |
| Copy a ready-to-run cURL command | **cURL** tab (resolved with the active environment) |
| See line numbers | **Headers**, **Body**, **Tests**, **Pre-request** and **cURL** each show a line index on the left. Long lines scroll sideways, so the numbers stay in line with the code |
| Rename a collection | ✎ next to the selected collection name in the sidebar |
| Rename an environment | Change the name in **Edit** |
| Export collections and environments | **More** menu (beside **Export report**) → **Export…**, tick the items (or **Select all**), then **Export selected**. Each collection becomes a Postman collection JSON file and each environment becomes a Postman environment JSON file. |
| Show the Tests or Pre-request editor full screen | **Full screen** in the **Tests** or **Pre-request** tab; press **Esc** or **Exit full screen** to go back |
| Delete a collection | ✕ next to the selected collection name in the sidebar |
| Delete an environment | **Edit** → **Delete environment** in the modal (open while it is selected) |
| View assertions | **Test results** tab |
| View test results and the response for each request | In the report, click a request row. The row opens its tests, request, response headers, response body and logs |
| View console output | **Logs** tab |
| Export results | **Export JSON** / **Export HTML** in the report. The export has the request details, tests, response headers and response body for each request |
| Manage variables | **Environment** dropdown + **Edit** |

Changes to requests and scripts save automatically (debounced) back to `data/collections.json`; **Save** writes the open request immediately. Test datasets and matrices save to `data/testdata.json` when you press **Save dataset** / **Save matrix**. Your theme choice is stored in the browser's `localStorage` (`mp-theme`); on first visit it follows the OS color scheme.

### Test data modes

| Mode | What it does |
|---|---|
| Manual | Edit the grid directly; **+ Field** and **+ Row** add columns/records |
| Script | Write JavaScript that returns an array of objects, then **Generate** |
| Regex | Enter a pattern, flags, field name and sample text; each match becomes a row |
| Rule | Pick a field name and a generator (email, full name, UUID, date, integer, …) plus a row count |

### Test matrix

A matrix links one imported collection to one dataset: every request in the collection becomes a row, every dataset record becomes a case column, and each cell is free text (expected status, note, or value to check). Deleting a dataset also removes matrices that reference it.

---

## Project Layout

```
.
├── app.py                 # Flask routes: import, execute proxy, environments, test data
├── requirements.txt
├── setup.md
├── features.md            # Product/spec notes
├── templates/
│   └── index.html         # Single-page UI
├── static/
│   ├── style.css
│   └── app.js             # Collection parser, pm shim, runner, reports
├── samples/
│   ├── demo.postman_collection.json
│   └── demo.postman_environment.json
└── data/                  # Created on first write (gitignored)
    ├── collections.json
    ├── environments.json
    └── testdata.json       # Saved datasets + matrices
```

## Backend API (for reference)

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/` | Web UI |
| `GET` | `/api/collections` | List imported collections |
| `GET` | `/api/collections/<id>` | Raw collection JSON |
| `POST` | `/api/import` | Import `{ "collection": {...} }` |
| `PUT` | `/api/collections/<id>` | Save edits |
| `DELETE` | `/api/collections/<id>` | Delete a collection |
| `GET` | `/api/environments` | List environments |
| `POST` | `/api/environments` | Create/update `{ id?, name, values }` |
| `DELETE` | `/api/environments/<id>` | Delete an environment |
| `GET` | `/api/testdata` | All datasets and matrices |
| `POST` | `/api/testdata/datasets` | Create/update `{ id?, name, mode, fields, rows, config }` |
| `DELETE` | `/api/testdata/datasets/<id>` | Delete a dataset and its matrices |
| `POST` | `/api/testdata/matrices` | Create/update `{ id?, name, collectionId, datasetId, cells }` |
| `DELETE` | `/api/testdata/matrices/<id>` | Delete a matrix |
| `POST` | `/api/execute` | Proxy `{ method, url, headers, body }` |

---

## Configuration

| Setting | Where | Default |
|---|---|---|
| Host | `app.py` → `app.run(...)` | `127.0.0.1` |
| Port | `app.py` → `app.run(...)` | `5000` |
| Request timeout | `app.py` → `requests.request(timeout=(10, 30))` | 10s connect / 30s read |
| Upload size | `app.config["MAX_CONTENT_LENGTH"]` | 20 MB |
| Data directory | `app.py` → `DATA_DIR` | `./data` |

To change the port:

```bash
python -c "from app import app; app.run(port=8080)"
```

---

## Troubleshooting

**`ModuleNotFoundError: No module named 'flask'`**
The virtualenv is not active or dependencies aren't installed. Activate `.venv` and re-run `pip install -r requirements.txt`.

**Port 5000 already in use**
Run on another port: `python -c "from app import app; app.run(port=8080)"` (macOS AirPlay Receiver also uses 5000).

**`Address already in use` after a crash**
Find and stop the old process: `lsof -i :5000` then `kill <PID>`.

**Requests fail with a network error**
The Flask process makes the outbound call, not the browser — confirm the host can reach the API. Corporate proxies may need `HTTP_PROXY`/`HTTPS_PROXY` set in the server environment.

**Tests show "No tests for this request."**
The imported collection has no `test` event, or the script wasn't saved. Add `pm.test(...)` in the **Tests** tab and run again.

**Imported collection is missing requests**
Only Postman Collection **v2.0/v2.1** format is supported. Re-export from Postman choosing v2.1.

**Changes don't persist**
Writes go to `data/`. Verify the directory is writable and not excluded by your filesystem.

**`pm.sendRequest` errors**
Not implemented in this build. Use a test script only for assertions and variable writes; chain requests with the Collection Runner instead.

---

## Resetting Everything

Stop the server, then:

```bash
rm -rf data
```

This deletes all imported collections, environments, test datasets and matrices. Restart the app for a clean workspace.
