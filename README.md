# Setup & Run Guide

How to set up and run **PigeonPost** — the Flask + HTML/CSS/JS API testing app in this repo.

---

## Prerequisites

| Requirement | Version | Check |
|---|---|---|
| Python | 3.12+ (needed by mitmproxy 12) | `python3 --version` |
| pip | bundled with Python | `python3 -m pip --version` |

No Node.js, database, or external services are required. The browser does the test execution; Flask sends requests, runs the embedded mitmproxy capture proxy, and stores JSON files.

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
- **mitmproxy** — embedded proxy engine for **More → Proxy** (capture, breakpoints, mock redirect)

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

4. Click **Run collection**. The run window lists all 3 requests, ticked. Click **Run 3 requests**.

A progress bar and a live report table fill in as the run goes (the *Create post* request uses a fake token, so expect an auth/status failure against the live API — that's the demo working as intended). In the live table, click a request row to expand all its request and response details, or use **Expand all** / **Collapse all**. Click **Export report** in the run window, or in the top bar, to open the report window with the 3 test results.

### Importing your own work

- **Collections:** Postman → collection `...` menu → **Export** → Collection v2.1 → import the `.json`.
- **Environments:** Postman → environment → **Export** → import the `.json`.
- **OpenAPI / Swagger:** click **Import** and pick a `.json`, `.yaml` or `.yml` spec, or paste the spec text. OpenAPI 3.x and Swagger 2.0 are converted to a collection grouped by tag. The importer reads server URLs and server variables (`baseUrl`), path/query/header/cookie parameters with examples and defaults, `$ref` parameters/schemas/request bodies, JSON examples (`allOf`, `oneOf`, `anyOf`, enums and formats), urlencoded, multipart form-data and binary bodies, and security schemes (Bearer, Basic, API key in header/query/cookie, OAuth 2 flows). Operation-level `security: []` turns collection auth off for that request. A relative server URL uses `http://localhost` as the starting `baseUrl`.
- Imports are stored by collection name; re-importing the same name replaces the previous copy.

---

## Using the App

| Action | Where |
|---|---|
| Create a collection | **+ Collection** in the sidebar header |
| Create a folder / subfolder | **+ Folder** in the tree, or **+** on any folder row to add a folder inside it |
| Create a request | **+ Request** in the tree — fill the form, or switch to **Import cURL** and paste a command |
| Import cURL commands | **Import** in the top bar — paste one or more cURL commands or pick a `.sh` / `.txt` file. Requests go into the active collection root. Use **⋯ → Import cURL…** on a collection or folder row to add them inside that folder. If no collection is active, a new **cURL import** collection is created |
| Open a request | Left sidebar tree (folders nest and collapse). Each request opens in its own tab, so you can keep several open |
| Find a request | Type in the **Find a request** box above the collection tree — only requests whose name matches stay, folders with no match hide, and collapsed folders open while the filter is set. The filter clears when you switch collection |
| Switch between open requests | Click a tab above the request bar; use ‹ / › to scroll the tab strip when it is full |
| Close tabs | ✕ on a tab, or **⋯** at the end of the tab strip → **Close other tabs** / **Close all tabs** |
| Save a request | **Save** beside **Send**, or **Ctrl+S** (Cmd+S on macOS) (changes also save automatically) |
| Move a request to another folder | **⋯** beside the request row → **Move to folder…** → pick a folder (or Root) → **Move**, or drag the row |
| Reorder requests and folders | Drag a request or folder row. Drop on the top or bottom edge to put it before or after another row. Drop on the middle of a folder row to put it inside the folder. Drop on empty tree space to put it at the end of the collection. Drag is off while the **Find a request** filter is set |
| Rename a request | **⋯** beside the request row → **Rename request** |
| Duplicate a request | **⋯** beside the request row → **Duplicate request**; the copy goes below the original in the same folder |
| Delete a request or folder | **⋯** beside the request or folder row → **Delete request** / **Delete folder** |
| Collapse / expand a folder | Click the folder row, or use **Expand all** / **Collapse all** above the tree to open or close every folder |
| Switch dark / light mode | **Light** / **Dark** button in the top bar |
| Resize or hide the sidebar | Drag the right edge of the sidebar to change its width; double-click the edge to reset to 290px. Use the **☰** button or **Ctrl+B** to hide or show the sidebar. The width and open state are remembered in `localStorage` |
| See save status | The small label beside **Save** shows **Unsaved**, **Saving…**, **Saved** or **Save failed** |
| Use keyboard shortcuts | **Ctrl+Enter** sends the open request, **Ctrl+S** saves it, **Ctrl+K** focuses the URL, **Ctrl+B** hides or shows the sidebar, **Alt+]** / **Alt+[** switch tabs, and **Esc** closes the open window. **More → Keyboard shortcuts** shows this list. On macOS, use Cmd instead of Ctrl |
| Move the response pane | **Right** / **Bottom** button in the response header — puts the response beside the request or below it. The choice is remembered in `localStorage` (`mp-response-side`). Below 860px wide the response always stays below |
| Resize the request and response panes | Drag the divider between the request and response panes. Double-click it to reset. With the divider focused, use the arrow keys in 2% steps. The size is remembered for the bottom layout (`mp-request-height`) and the right layout (`mp-request-width`) |
| Change method / URL | Top request bar |
| Edit headers | **Headers** tab |
| Edit query parameters | **Params** tab — tick a row to send it, or untick it to keep the row saved. The rows stay in sync with the URL query string. `{{variables}}` work in keys and values |
| Set request auth | **Auth** tab — pick **Inherit from collection/folder**, **No auth**, **Bearer token**, **Basic auth**, **API key** (header or query) or **OAuth 2.0**, then type the values. The values can use `{{variables}}`. **Inherit** uses the nearest collection or folder auth; **No auth** turns it off for this request. The auth applies to **Send**, **Run collection**, the **cURL** tab and **History** |
| Use OAuth 2.0 | In the **Auth** tab, pick **OAuth 2.0** and a grant type (**Authorization Code**, **Client Credentials** or **Password**). Fill the token URL, client ID, client secret and scope (and the authorization URL for Authorization Code). **Authorize** opens the provider sign-in page; **Get token** fetches a Client Credentials or Password token; **Refresh token** uses the saved refresh token; **Clear token** removes it. The status line shows the token preview and expiry. Tokens save per environment (or **Global**) and refresh before they expire. A **Static access token** field is also there if you want to send a fixed token. Client secrets, passwords and tokens are masked in reports, history and check diff, and left empty in export files |
| Set request options | **Settings** tab — **Timeout (ms)** (100 to 300000, default 30000), **Follow redirects** (on by default), **Verify SSL** (on by default) and **Send cookies** (on by default). They apply to **Send**, **Run collection**, `pm.sendRequest` and history copies |
| Link a dataset to a request | **Dataset** tab — pick a saved dataset or leave **No dataset**. In **Run collection** with **Dataset use = Different dataset for each request**, the linked dataset is selected for that request. A dataset field named `headers_{key}` replaces the header with the same key during the run |
| Manage cookies | **Settings** tab → **Cookie jar**. It lists the cookies for the active environment, or **Global** when no environment is active, with name, value, domain, path, flags and expiry. **Refresh** reloads the list; **Clear cookies** removes all cookies for that scope. Responses save their cookies after **Send**, **Run collection** and `pm.sendRequest`; matching cookies go with later requests when **Send cookies** is on. Each environment has its own jar |
| Set collection or folder auth and scripts | **Settings** above the tree, or **Folder settings…** in a folder's **⋯** menu — edit auth, Pre-request and Tests scripts. Requests inside inherit them; request settings win, and a closer folder wins over the collection |
| Set collection variables | **Settings** above the tree → **Collection variables** → fill name/value rows → **Save**. Use `{{name}}` in requests. An environment variable with the same name wins |
| Save a response as an example | Send the request, then press **Save example** above the response. Give the example a name. Open the **Examples** tab to see the status, body, headers, time and date, or press **Delete** to remove one |
| Compare two requests or responses | Press **Diff** beside **Save example**, or open **More → Check Diff** to compare any two requests in the active collection. Each side has its own **Request** list and **Response** list. Pick saved examples, the current response, or press **Run left live** / **Run right live** to send that request and add its response. Pick **Manual text (paste)…** to paste any text (plain text, JSON, XML) and compare it with the other side. The window compares the request (method, URL, headers and body) and the response (status, headers and body) side by side. **⇄ Swap sides** exchanges the two sides |
| Edit the request body | **Body** tab — pick **None**, **Raw** (JSON, Text, XML, HTML or JavaScript), **x-www-form-urlencoded**, **form-data** (text fields and file uploads) or **Binary file**. File bytes are saved with the request so Send and Run collection can use them |
| Import form-data from cURL | New request → **Import cURL** — `-F 'key=value'` and `-F 'file=@path'` create form-data fields. Pick the file again in the Body tab before you send it |
| Read cURL flags | cURL import reads `-X`, `-H`, `--url`, `-d` / `--data-raw` / `--data-binary` / `--data-urlencode`, `--json`, `-u`, `--oauth2-bearer`, `-F`, `--form-string`, `-b`, `-A`, `-e`, `-L`, `-k`, `-m`, `--compressed`, `--head` and `--option=value` forms. `-L`, `-k` and `-m` set the request options. Multiple commands split on new lines, `;` or `&&`, and `#` comments are ignored |
| Edit test script | **Tests** tab (JavaScript colours, `{{variables}}` in orange) |
| Edit pre-request script | **Pre-request** tab (JavaScript colours, `{{variables}}` in orange) |
| Send one request | **Send**, or **Ctrl+Enter** (Cmd+Enter on macOS) |
| Switch the active collection | **Collection** dropdown in the top bar; the sidebar shows only the selected collection. Open tabs stay, and clicking a tab of another collection switches back to it |
| Colour-code and beautify a JSON body | **Beautify JSON** in the **Body** tab; the editor is syntax-highlighted as you type. `{{variable}}` placeholders are coloured in the URL and the body |
| Read a highlighted response | **Body** tab is auto-prettified with JSON colours; **Headers** shows coloured keys/values |
| Work with the response body | In the response **Body** tab toolbar: **Pretty** / **Raw** toggles JSON pretty view and the exact text, **Search** finds matches with a count and **Prev** / **Next**, **Copy** copies the shown text, **Save** downloads it as a file |
| Add a starter test script | **Insert starter tests** in the **Tests** tab (new requests get one automatically) |
| Generate reusable test data | **More** menu in the top bar → **Test data** — a **Test data** tab opens in the open-tabs strip; press **Open in new tab** to open it in a new browser tab. Modes: Manual grid, Script, Regex or Rule |
| Build a test flow | **More** menu in the top bar → **Test Flow** — a **Test Flow** tab opens in the open-tabs strip; press **Open in new tab** to open it in a new browser tab. Link a collection's APIs to generated data cases. In a collection run that uses the flow dataset, each cell becomes a check: a 3-digit number must match the status code, other text must be in the response body |
| Draw a test matrix | **More** menu in the top bar → **Test Matrix** — a **Test Matrix** tab opens in the open-tabs strip; press **Open in new tab** to open it in a new browser tab. Write Mermaid syntax and press **Render**. Press **Bottom** / **Side** to switch where the rendered diagram shows |
| Open Settings | **More → Settings** — pick the response tab, response view and response position after Send; tick or untick features to show or hide them; connect Ollama, llama.cpp, Claude or Gemini |
| Chat with an LLM | Close all request tabs (and tool tabs) to show **AI chat**. Pick a connected LLM, write a prompt and press **Send**. Press **Stop** to stop a running request |
| Run selected requests | **Run collection** in the top bar (or **More → Run collection**, or the **...** menu on a collection/folder) opens a window that lists every request in the selected collection (or just the folder), all ticked. The **Collection** and **Environment** lists beside **Dataset use** let you run any collection with any environment without changing the main window. Untick the ones you do not want, or press **Select all** / **Clear all**. Set **Delay (ms)** between requests (default 250, range 0–5000) if you want pauses. Set **Times** on any request (default 1) to run it again. Use **Dataset use** to pick **No dataset**, **Same dataset for all** (choose one dataset) or **Different dataset for each request** (each request has its own dataset list, default **No dataset**, and a request with a linked dataset starts with it selected). With a dataset, each request runs once per dataset row and each row field becomes a `{{field}}` variable; each repeat runs all rows. A row field named `headers_{key}` replaces the request header with the same key during the run. The window shows one case per request run. Then press **Run N requests** (or **Run N cases**). A progress bar, a live report table and the current request's response (with start and finish time) update after each request. When the run ends, the current request panel hides; click any row of the live table to see that request's full details (status, tests, request, response headers, body, logs); the **Show** list in the results bar filters those details to **All details**, **Response only**, **Response + tests (no headers)** or **All except headers**. After the run, **Export report** in the run window opens the report window with the run results, the **Run** button becomes **Close**, and **Back** beside it returns to the request list with all choices kept. **Cancel** closes the window before a run starts |
| Stop a collection run | **Stop** in the run window — the request in progress finishes, the next request does not start. The progress line adds **stopped**, and the results so far stay. During a run, **Cancel** and the header ✕ are hidden, and a click on the dimmed background does nothing. **Stop** is the only way out |
| Retry failed requests | **Retry N failed** in the run window after a run with failures (an error or a failed test). It starts a new run with only those requests (or cases), and keeps the runtime variables from the last run. A retried dataset case uses the same row values. The table and report show only the retry run |
| Open the last report | **Export report** in the top bar — it turns on after a **Send**, a run, or when saved runs exist (after a page reload). It opens the report window for the last run, or for the last sent request when no run has happened. With no live result, it shows the newest saved run |
| Browse saved runs | Each finished collection run is saved to `data/reports.json` (newest 10 kept). The **Saved runs** column in the report window lists **Latest** and the saved runs, newest first. Click a run to show it |
| Open request history | **More** menu in the top bar → **History** — requests sent by **Send** and **Run collection**, newest first (last 50 kept). Click a row to open the original request. If the original is gone, the request is copied into the active collection with its method, URL, headers, body type and body fields kept. **Clear history** removes all rows |
| Capture API calls with a proxy | **More → Proxy** — a **Proxy** tab opens in the open-tabs strip. Press **Show beside request** to dock the Proxy panel beside the request and response panes in the same window, or **Show as tab** to return it to its own tab. Press **Open in new tab** to open the Proxy panel full screen in a new browser tab. Set **Listen IP** and **PORT** (default `0.0.0.0:8080`), then **Start** and point the client at that address as its HTTP and HTTPS proxy. Calls show in the capture table; click a row for headers and bodies. Use the search box and the method, status and flag lists to find calls; **Reset filters** clears them. Click **✕** in the Proxy header, the tab **✕**, or press **Esc** to close the Proxy tab |
| Trust the proxy CA for HTTPS | With the proxy started, press **Download CA** in the proxy window and trust the file on the client. **Reset CA** removes the CA and host certificates while the proxy is stopped |
| Pause and edit calls | Tick **Pause request** and/or **Pause response** in **More → Proxy**. Edit the waiting call, then press **Continue** or **Abort**. A waiting call continues unchanged after 5 minutes |
| Redirect traffic to a mock | Tick **Redirect to mock** and set the `host:port` target. Path, query, `Host`, `X-Forwarded-Host` and `X-Forwarded-Proto` are set for you |
| Save captured calls | Stop the proxy, tick calls (or **Select all**), name a new collection and press **Save selected**. Each call becomes a request with its response as an example |
| Copy ready-to-run code | **Code** tab — pick **cURL**, **JavaScript (fetch)** or **Python (requests)**, then **Copy**. The snippet uses the active environment, request options, auth, headers and body |
| See line numbers | **Headers**, **Body**, **Tests**, **Pre-request** and **cURL** each show a line index on the left. Long lines scroll sideways, so the numbers stay in line with the code |
| Rename a collection | ✎ next to the selected collection name in the sidebar |
| Rename a folder | **⋯** on the folder row → **Rename folder** |
| Rename an environment | Change the name in **Edit** |
| Export collections and environments | **More** menu in the top bar → **Export…**, tick the items (the **Select all** button ticks or clears a whole list), then **Export selected**. Each collection becomes a Postman collection JSON file and each environment becomes a Postman environment JSON file. |
| Export as cURL | **⋯** on a request, folder or collection row → **Export as cURL**, or **More → Export…** → **Open request** / **Active collection**. Downloads one `.sh` file with a comment for each request. You can import that file again with **Import** |
| Show the Tests or Pre-request editor full screen | **Full screen** in the **Tests** or **Pre-request** tab; press **Esc** or **Exit full screen** to go back |
| Delete a collection | ✕ next to the selected collection name in the sidebar |
| Delete an environment | **Edit** → **Delete environment** in the modal (open while it is selected) |
| View assertions | **Test results** tab |
| View test results and the response for each request | In the report, click a request row. The row opens its tests, request, response headers, response body and logs |
| View console output | **Logs** tab |
| Export results | **Export JSON** / **Export HTML** / **Export CSV** in the report window. The export covers the report on screen: the live result or the selected saved run. JSON and HTML have the request details, tests, response headers and response body for each request. CSV has one row per request or case: name, case (row and repeat tags), method, URL, status, time, tests passed, tests failed, result and error |
| Manage variables | **Environment** dropdown + **Edit**. Tick **Secret** on a row to show its value as a password field and replace it with `[secret]` in the runner report, saved reports, exports and history. Exported secret values are empty with type `secret` |
| Set environment variables from scripts | In a **Tests** or **Pre-request** script, call `pm.environment.set("name", "value")`. The value saves to the active environment, or to the environment picked in the run window. With no environment selected, the app creates **Script environment**. `pm.environment.unset` removes a variable and `pm.environment.clear` clears the environment |

Every data file is written to a temp file and then renamed into place, so a crash or full disk does not break it. The previous good copy is kept as `<name>.json.bak`, and the app reads that copy when a file is broken. Changes to requests and scripts save automatically back to `data/collections.json` 700 ms after the last edit. If the page closes or reloads during that wait, the pending change is sent before the page goes away. **Save** writes the open request immediately. Test datasets and flows save to `data/testdata.json` when you press **Save dataset** / **Save flow**. Each request sent by **Send** or a run goes to `data/history.json` (newest 50 kept). Each finished collection run goes to `data/reports.json` (newest 10 kept). Cookies go to `data/cookies.json`, with one jar per environment and one for **Global**. OAuth 2 tokens go to `data/tokens.json`, with one scope per environment and one for **Global**. Your theme choice is stored in the browser's `localStorage` (`mp-theme`); on first visit it follows the OS color scheme. The sidebar width and open state are stored in `localStorage` (`mp-sidebar-width`, `mp-sidebar-collapsed`).

### Proxy capture

Open **More → Proxy** in the top bar. A **Proxy** tab opens in the open-tabs strip above the request editor and shows the Proxy panel in the workspace. Click any request tab to go back to a request; the Proxy tab stays open. Press **Show beside request** to show the Proxy panel on the right side of the same window, with the request and response panes still visible. Press **Show as tab** to return it to its own tab. Press **Open in new tab** to open the Proxy panel in a new browser tab with only the Proxy panel, full screen; the Proxy tab in the current window closes after the new tab opens. Click **✕** in the Proxy header, the tab **✕**, or press **Esc** to close the Proxy tab. The default listen address is `0.0.0.0:8080`; change **Listen IP** and **PORT** as needed. The proxy has no login, so use `127.0.0.1` for local capture and open `0.0.0.0` only on a trusted network.

1. Press **Start**, then set the client's HTTP and HTTPS proxy to `http://<listen-ip>:<port>` (for example `curl -x http://127.0.0.1:8080 http://example.com`).
2. For HTTPS, press **Download CA** and make the client trust `mitmproxy-ca-cert.pem`. The CA and host certificates live in `data/mitmproxy/`. System trust stores are not changed. Use **Reset CA** while stopped to replace them.
3. Every call appears in **Captured calls**. Click a row to view the request and response. Use the search box and the method, status and flag lists to find calls; **Reset filters** clears them. The store is in memory only, keeps up to 1000 calls, cuts bodies over 2 MB, and skips binary or cut bodies for edit and save. **Stop** keeps the captures; **Start** clears them after a confirm.
4. To change traffic, tick **Pause request** / **Pause response**. Open a waiting call, edit it and press **Continue**, or press **Abort** to return `502`. A call still waiting after 5 minutes continues unchanged and is marked **TIMED OUT**.
5. To redirect calls, tick **Redirect to mock** and enter `host:port`. Path and query are kept, `Host` points at the mock, and `X-Forwarded-Host` / `X-Forwarded-Proto` keep the original host and scheme.
6. Stop the proxy, tick the calls to keep (or **Select all**), enter a new collection name and press **Save selected**. Each call is saved as a request (with its completed response as an example) in a new collection. `Host` and connection headers are dropped; `Authorization` and `Cookie` are kept. An existing collection name is rejected.

The proxy runs inside the Flask process with mitmproxy. Only one proxy session can run at a time, and settings are remembered in `localStorage` (`mp-proxy-config`).

### Test data modes

| Mode | What it does |
|---|---|
| Manual | Edit the grid directly; **+ Field** and **+ Row** add columns/records, and ✕ in a field header removes the field |
| Script | A Python script loops `n` times (default 1) over the current fields. Each value is plain text or `xeger("pattern")`. **Generate** runs it on the server with Python xeger |
| Regex | Enter a Python xeger pattern, pick a field name from the dropdown of fields below and set rows. **Generate** makes random values that match the pattern |
| Rule | Pick a field name and a generator (email, full name, UUID, date, integer, …) plus a row count. **Custom (Python xeger)** lets you write your own rule with a regex pattern |

Pick a **Collection** and a **Request** to fill the grid fields from the request body params. Tick **Include headers** to add fields named `headers_{key}`. Remove a field with ✕ in its header, or add one with **+ Field**.

### Test flow

Open **More → Test Flow** in the top bar. A **Test Flow** tab opens in the open-tabs strip above the request editor. Click any request tab to go back to a request; the Test Flow tab stays open. Press **Open in new tab** to open Test Flow full screen in a new browser tab. Click **✕** in the Test Flow header, the tab **✕**, or press **Esc** to close the tab. A flow links one imported collection to one dataset: every request in the collection becomes a row, every dataset record becomes a case column, and each cell is free text (expected status, note, or value to check). Deleting a dataset also removes flows that reference it.

### Test Matrix (Mermaid)

Open **More → Test Matrix** in the top bar. A **Test Matrix** tab opens in the open-tabs strip above the request editor. Write Mermaid syntax and press **Render**; the diagram also updates as you type. Press **Pair Wise** to make tables from the syntax: flowchart nodes and connections, sequence participants/messages/notes, class members and relationships, state descriptions and transitions, ER entities and relationships, pie slices, and gantt tasks. Other diagram types become a table of lines. For a sequenceDiagram, each participant ID gets its own color in the Participants, Messages and Notes tables. Labels replace IDs in the Connections, Relationships, Transitions, Messages and Notes tables when a label exists. Press **Decision Table** to make a participant table for a sequenceDiagram. When **IN_OUT** is off, the columns are the participant labels and **Flow**. Each flow gets a **Start** row for request messages and a **F1 Completed** row for response messages. The **Flow** column shows `F1` and `F1 return`. When **IN_OUT** is on, each participant gets **IN** and **Out** columns and each flow gets one row from **Start** to **End**: `Client, API Gateway: IN, Database: IN, Database: Out, API Gateway: Out, Client IN`. The **Cell value** setting shows the **Message text** or a **Fixed** text that you type. The **Column title** setting picks **Label**, **Participant** (ID) or **Participant, label** for participant columns. When a sequenceDiagram has a retry `loop`, the **With Loop** setting adds a **Retry** column and retry rows with values `1`, `2`, `3`, and so on. When a retry loop has an `alt` block with a timeout or error branch, only that branch gets retry rows; a success branch gets one row with `—`. The **Case** setting adds an **Alt and Else Message** column. Each row shows the `alt`/`else` branch message for that flow. When a flow has more than one branch message, they are joined as a numbered list. The **Edit** setting turns cell editing on or off. The table color-codes cells: green for message values, blue for **Start** and **Completed** states, orange for **Flow** and **End**, yellow for **Retry**, and gray for `—`. Each column title has a colored top line. Press **Add row** or **Add column** to add a row or column. Press **Remove row** or **Remove column** to remove the selected row or column, or the last row or column. You can click a column title to rename it when **Edit** is on. For a flowchart or graph, **Decision Table** follows every path from a start node to an end node. Each node on a path that has an outgoing arrow is a column title, and the last column is **Result**. A step column shows the message text when **Cell value** is **Message text**, or the fixed text when **Cell value** is **Fixed** (or `—` when the path skips that step). A decision column (a node with more than one outgoing arrow, or a diamond shape) shows the arrow label or next node taken on that path (or `—` when the path skips that step). The **Result** column shows the last node on the path. When the Decision Table is open, a **Rule settings** panel lets you turn **Edit**, **With Loop**, **IN_OUT** and **Case** on or off, pick the **Column title** format, pick the **Cell value** (**Message text** or **Fixed**) and type the fixed text. These settings apply to the Decision Table and are saved in this browser (`localStorage`, key `mp-testmatrix-rules`). Click a cell to edit it before **Export CSV**; the CSV uses your edits. Click **Pair Wise** or **Decision Table** again to hide the table. Press **Export CSV** to download all sections of the shown table as a CSV file. For Pair Wise on a sequenceDiagram, press **Export Messages CSV** to download only the Messages section. Drag the divider between the syntax and rendered panes, or the bar above the table, to resize them. Press **Animate** in the Rendered header to turn on the flow animation. It plays the steps in order: step 1, step 2, step 3, and so on. The current step shows an orange moving flow, and steps already played turn green. The box color animation highlights one box at a time in flow order. When the syntax has `alt`/`else` blocks, each branch starts again from the last step before `alt`. Press **Animate** again to stop. Press **Settings** next to **Animate** to open the **Test Matrix animation** section in Settings. You can set the step delay, branch restart delay, play mode (**Loop** or **Once**), pause before repeat, line flow speed, box pulse speed, colors, and turn line flow, box color animation and message text highlight on or off. In **Once** mode the animation plays one time and stops. The settings are saved in this browser (`localStorage`, key `mp-settings`). Write the matrix name and press **Save** to keep the syntax in this browser (`localStorage`, key `mp-testmatrix-saved`). Pick **Default** or a saved diagram from the diagram list to load it. Press **New** to start again from the default syntax. Press **Diagram** to show or hide the Mermaid syntax. Click **Render** to show and render the diagram, and click it again to hide the rendered pane. Use the zoom buttons (**−**, **+**, **Reset**) or Ctrl+wheel over the diagram to zoom in and out. **Reset** also stops the animation. Press **Bottom** / **Side** to switch the rendered diagram between below the editor and beside the editor. Press **Open in new tab** to open Test Matrix full screen in a new browser tab. Click **✕** in the Test Matrix header, the tab **✕**, or press **Esc** to close the tab. Bad syntax shows a small error pop-up with a close button above the preview. The Mermaid library is bundled in `static/mermaid.min.js`, so the diagram works offline. The layout choice is stored in `localStorage` (`mp-testmatrix-layout`).

### Settings and AI chat

Open **More → Settings**. The window saves to `localStorage` (`mp-settings`) in this browser, including API keys.

- **Default modes:** **After Send, show** picks Response body (default), Response headers, Test results or Logs. **Response body view** picks Pretty (default) or Raw. **Response position** picks Bottom (default) or Right side and moves the response at once.
- **Features:** untick a feature to hide it. This covers Run collection, Test data, Test Flow, Test Matrix, History, Check Diff, Proxy, Export, Keyboard shortcuts and AI chat. Tick it again to show it.
- **LLM connections:** pick **Source** (Cloud or Local), then pick a provider.
  - **Cloud → Claude:** set API key, Model and Base URL (default `https://api.anthropic.com`). **Connect** checks the key with the models endpoint.
  - **Cloud → Gemini:** set API key, Model and Base URL (default `https://generativelanguage.googleapis.com`). **Connect** checks the key with the models endpoint.
  - **Local → Ollama or llama.cpp:** pick **Local mode**.
    - **Connect to a server:** set only **IP:port** (Ollama default `127.0.0.1:11434`, llama.cpp default `127.0.0.1:8080`) and press **Connect**. Connect lists models and picks the first one when no model is set. Ollama loads one model at a time: switching models unloads the previous model.
    - **Start a server:** set **IP:port** and the **CLI command** (default `ollama serve` or `llama-server -m /models/model.gguf`). The app allows only server commands: `ollama serve` (or `llama serve`) for Ollama, and `llama serve` or `llama-server` with a model (`-m` path) for llama.cpp. **Start server** runs the command and connects; **Stop server** stops the server started this way. For Ollama, the app sets `OLLAMA_HOST` from IP:port. For llama.cpp, the app adds `--host` and `--port` from IP:port when the command does not have them. `llama serve` runs router mode and loads one model at a time (the app adds `--models-max 1` and unloads the previous model when you switch). `llama-server` serves one model; stop, then start again with a new model to change it.
- **AI chat:** when no request tab is open and no tool tab is shown, the workspace shows **AI chat** instead of the request editor. The **LLM** list shows all models from all connected providers. For llama.cpp, the cached models come from `llama cli --cache-list`; the selected model loads on demand, one model at a time. Pick a connected LLM, write a prompt and press **Send**. While the model runs, **Send** is hidden and **Stop** is shown; **Stop** ends the wait and marks the reply **Stopped.** **Clear chat** removes the messages and stops a run. Chat sends the earlier messages as context. Open a request tab to return to the request editor; close all request tabs to see the chat again.

---

## Tests

Run the tests:

```bash
node --test tests/history_copy.test.mjs tests/code_snippets.test.mjs tests/features.test.mjs tests/runner_scope.test.mjs tests/oauth.test.mjs tests/curl_io.test.mjs tests/env_proxy_filters.test.mjs
.venv/bin/python -m unittest discover -s tests -p "test_*.py"
```

The history test checks that raw, x-www-form-urlencoded, form-data and binary bodies stay intact when a history entry is copied after the original collection or request is gone. The snippet test checks the cURL, JavaScript and Python code, request options and body types. The features test checks drag-and-drop moves, collection variables, saved examples and matrix checks. The runner scope test checks that a run uses its picked collection, environment and cookie jar. The environment and proxy filter test checks that scripts save environment variables (and create an environment when none is selected) and that proxy search and filters narrow captures by method, status and flag. The cURL test checks cURL flags, bulk command splitting, the cURL `.sh` export and the import/export round trip for raw, form-data and urlencoded requests. The OAuth Node test checks token headers, caching, refresh, masking, export scrubbing and the code snippet placeholder. The Python OAuth test checks the token routes with a fake token endpoint: token fetch, refresh on expiry, password grant, PKCE callback replay and scope separation. The Python OpenAPI test checks OpenAPI 3 and Swagger 2 conversion: server variables, `$ref` values, examples, parameters, body types, security schemes, operation-level auth off, relative server URLs and the import route. The Python proxy test uses local upstream, mock and HTTPS servers and a temporary data folder to check start/stop, config checks, CA download/reset, HTTP and HTTPS capture, request and response breakpoint edits, abort, breakpoint timeout, mock redirect, and saving selected calls (including duplicate names and missing ids). The Node tests need no extra packages; the Python tests use the app's virtual environment.

## Project Layout

```
.
├── app.py                 # Flask routes: import, execute, environments, cookies, OAuth 2 tokens, test data, history, reports, proxy control
├── proxy_capture.py       # Embedded mitmproxy engine: captures, breakpoints, mock redirect, CA, save to collection
├── requirements.txt
├── features.md            # Product/spec notes
├── templates/
│   └── index.html         # Single-page UI
├── static/
│   ├── style.css
│   ├── mermaid.min.js     # Bundled Mermaid library for Test Matrix diagrams
│   └── app.js             # Collection parser, pm shim, runner, reports
├── tests/
│   ├── history_copy.test.mjs   # History copy test (Node, no packages)
│   ├── code_snippets.test.mjs  # Code snippet test (Node, no packages)
│   ├── features.test.mjs       # Drag-and-drop, collection variables, examples and matrix checks
│   ├── runner_scope.test.mjs   # Run scope: picked collection, environment and cookie jar
│   ├── oauth.test.mjs          # OAuth 2 headers, token cache, masking and export scrubbing
│   ├── curl_io.test.mjs        # cURL parser, bulk split, .sh export and round trip
│   ├── env_proxy_filters.test.mjs # Script environment saves and proxy search/filters
│   ├── test_oauth.py           # OAuth 2 token routes (fake token endpoint)
│   ├── test_openapi.py         # OpenAPI 3 / Swagger 2 import conversion
│   └── test_proxy.py           # Proxy routes: capture, breakpoints, mock redirect, HTTPS, save collection
├── samples/
│   ├── demo.postman_collection.json
│   └── demo.postman_environment.json
└── data/                  # Created on first write (gitignored)
    ├── collections.json
    ├── environments.json
    ├── testdata.json       # Saved datasets + flows
    ├── history.json        # Recent sent requests
    ├── reports.json        # Saved run reports
        ├── cookies.json         # Cookie jar per environment and Global
    ├── tokens.json          # OAuth 2 tokens per environment and Global
    └── mitmproxy/           # Proxy CA certificate and HTTPS host certificates
```

## Backend API (for reference)

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/` | Web UI |
| `GET` | `/api/collections` | List imported collections |
| `GET` | `/api/collections/<id>` | Raw collection JSON |
| `POST` | `/api/import` | Import `{ "collection": {...} }`, `{ "specText": "..." }` or a Postman collection; OpenAPI/Swagger specs are converted first |
| `PUT` | `/api/collections/<id>` | Save edits |
| `DELETE` | `/api/collections/<id>` | Delete a collection |
| `GET` | `/api/environments` | List environments |
| `POST` | `/api/environments` | Create/update `{ id?, name, values }` |
| `DELETE` | `/api/environments/<id>` | Delete an environment |
| `GET` | `/api/testdata` | All datasets and matrices |
| `POST` | `/api/testdata/datasets` | Create/update `{ id?, name, mode, fields, rows, config }` |
| `POST` | `/api/testdata/generate` | Generate rows with Python xeger for `{ mode, fields, rows, config }`; returns `{ fields, rows }` |
| `DELETE` | `/api/testdata/datasets/<id>` | Delete a dataset and its matrices |
| `POST` | `/api/testdata/matrices` | Create/update `{ id?, name, collectionId, datasetId, cells }` |
| `DELETE` | `/api/testdata/matrices/<id>` | Delete a matrix |
| `GET` | `/api/history` | List recent sent requests (newest first) |
| `POST` | `/api/history` | Add one history entry; keeps the last 50 |
| `DELETE` | `/api/history` | Clear the history |
| `GET` | `/api/cookies?scopeId=…` | List cookies for one environment or Global |
| `DELETE` | `/api/cookies?scopeId=…` | Clear cookies for one environment or Global |
| `POST` | `/api/oauth/authorize-url` | Build the sign-in URL and save the pending PKCE state |
| `GET` | `/oauth/callback` | Receive the provider redirect, exchange the code and save the token |
| `POST` | `/api/oauth/token` | Exchange an authorization code for a token |
| `POST` | `/api/oauth/grant` | Fetch a token with the Client Credentials or Password grant |
| `POST` | `/api/oauth/ensure` | Return a valid token, refreshing or fetching one when needed |
| `POST` | `/api/oauth/refresh` | Refresh the saved token |
| `POST` | `/api/oauth/status` | Token preview, expiry and flags (no secret token value) |
| `POST` | `/api/oauth/clear` | Delete the token for one auth and scope |
| `GET` | `/api/reports` | List saved run summaries |
| `POST` | `/api/reports` | Save a run `{ at, collectionId, collectionName, results }`; keeps the last 10 |
| `GET` | `/api/reports/<id>` | One saved run with full results |
| `POST` | `/api/execute` | Proxy `{ method, url, headers, body, bodyMode, formData, file, timeoutMs, followRedirects, verifySsl }` |
| `GET` | `/api/proxy/status` | Proxy running state, config, captures summary, pending breakpoints and CA state |
| `POST` | `/api/proxy/start` | Start the proxy `{ host?, port?, mockEnabled?, mockTarget?, breakRequest?, breakResponse? }` |
| `POST` | `/api/proxy/stop` | Stop the proxy and keep captures |
| `POST` | `/api/proxy/config` | Update `mockEnabled`, `mockTarget`, `breakRequest`, `breakResponse` (listen host/port only while stopped) |
| `POST` | `/api/proxy/captures/clear` | Remove all captured calls |
| `GET` | `/api/proxy/captures/<id>` | One capture with request, response and flags |
| `GET` | `/api/proxy/breakpoints` | List calls waiting at a breakpoint |
| `POST` | `/api/proxy/breakpoints/<id>/continue` | Continue a waiting call with edited request or response fields |
| `POST` | `/api/proxy/breakpoints/<id>/abort` | Abort a waiting call with a `502` response |
| `GET` | `/api/proxy/ca` | Download the proxy CA certificate (`mitmproxy-ca-cert.pem`) |
| `POST` | `/api/proxy/ca/reset` | Remove the CA and host certificates while stopped |
| `POST` | `/api/proxy/save-collection` | Save selected calls `{ name, captureIds }` into a new collection |
| `POST` | `/api/llm/connect` | Check an LLM connection `{ provider, baseUrl, apiKey?, model? }` and list models |
| `POST` | `/api/llm/chat` | Send chat messages `{ provider, baseUrl, apiKey?, model, messages }` and return `{ text }` |
| `POST` | `/api/llm/local/start` | Start a local server `{ provider: "ollama" | "llamacpp", baseUrl, cliCommand?, binaryPath?, modelPath? }` |
| `POST` | `/api/llm/local/models` | List llama.cpp cached models with `llama cli --cache-list` `{ provider: "llamacpp", cliCommand? }` |
| `POST` | `/api/llm/local/stop` | Stop a local server started by the app `{ provider }` |
| `GET` | `/api/llm/local/status` | Local server running state and model path |

---

## Configuration

| Setting | Where | Default |
|---|---|---|
| Host | `app.py` → `app.run(...)` | `127.0.0.1` |
| Port | `app.py` → `app.run(...)` | `5000` |
| Request timeout | **Settings** tab → **Timeout (ms)**; `app.py` → `requests.request(timeout=...)` | 30000 ms read, connect up to 10 s |
| Upload size | `app.config["MAX_CONTENT_LENGTH"]` | 20 MB |
| Data directory | `app.py` → `DATA_DIR` | `./data` |
| Proxy listen address | **More → Proxy** → **Listen IP** / **PORT**; `proxy_capture.py` defaults | `0.0.0.0:8080` |
| Proxy CA directory | `proxy_capture.py` → `DEFAULT_CONFDIR` | `./data/mitmproxy` |
| Settings and LLM keys | **More → Settings**; browser `localStorage` (`mp-settings`) | Response body, Pretty, Bottom; all features on |
| Ollama server | **More → Settings** → Local → Ollama | `127.0.0.1:11434`, CLI command `ollama serve` |
| llama.cpp server | **More → Settings** → Local → llama.cpp | `127.0.0.1:8080`, CLI command `llama-server -m /models/model.gguf` |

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
For Postman files, only Collection **v2.0/v2.1** format is supported. Re-export from Postman choosing v2.1. For API specs, use OpenAPI 3.x or Swagger 2.0 JSON/YAML.

**Proxy won't start or the port is busy**
Pick another port in **More → Proxy**, or stop the other program that uses the port. A busy port shows an error without changing the running state.

**HTTPS capture fails or shows a certificate warning**
Trust the downloaded CA file on the client, then try again. After **Reset CA**, remove the old CA from the client and trust the new download.

**Changes don't persist**
Writes go to `data/`. Verify the directory is writable and not excluded by your filesystem.

**`pm.sendRequest` errors**
`pm.sendRequest` is supported in Pre-request and Tests scripts. It sends through the same Flask proxy, with the active variables, environment and inherited auth. Give a full `http://` or `https://` URL. Errors come back in the callback's first argument.

---

## Resetting Everything

Stop the server, then:

```bash
rm -rf data
```

This deletes all imported collections, environments, test datasets and matrices, request history, saved run reports, cookies, OAuth 2 tokens and the proxy CA files in `data/mitmproxy/`. Restart the app for a clean workspace.
