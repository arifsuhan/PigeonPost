# Mini Postman — Features

A local API testing tool. Flask serves one web page at `http://127.0.0.1:5000` and stores your work in JSON files under `data/`. The browser runs test scripts and the Flask backend sends the HTTP requests, so browser CORS rules do not block calls to other APIs.

---

## 1. Collections

- **Import** Postman collections in v2.0 or v2.1 JSON format, by file picker or JSON payload.
- **OpenAPI / Swagger import:** import an OpenAPI 3.x or Swagger 2.0 JSON/YAML spec by file or pasted text. Requests group into folders by tag. The converter uses server URLs and server variable defaults for `baseUrl` (relative URLs start at `http://localhost`), resolves local `$ref` values for parameters, request bodies and schemas, fills examples from media examples, schema defaults, enums, formats and `allOf` / `oneOf` / `anyOf`, reads path/query/header/cookie parameters (optional empty query params are disabled and left out of the raw URL), builds JSON, urlencoded, multipart form-data and binary bodies, and maps security schemes to auth: Bearer, Basic, API key (header, query or cookie) and OAuth 2 flows (Authorization Code, Client Credentials or Password). An operation with `security: []` gets **No auth** even when the collection has auth.
- **Create** an empty collection with **+ Collection**.
- **Rename** a collection with ✎, and **delete** it with ✕ in the sidebar.
- **Folders** nest to any depth. Add a folder with **+ Folder** or the **+** on a folder row. Click a folder to collapse or expand it. Use **Expand all** / **Collapse all** above the tree to open or close every folder in the collection.
- **Requests** live in folders or at the root. Each request row has a **⋯** menu:
  - **Move to folder…**
  - **Rename request**
  - **Duplicate request**
  - **Delete request**
  - Folders also have **Rename folder**, **Folder settings…** and **Delete folder**.
- **Drag and drop:** drag a request or folder row to change its order or its folder. Drop on the top or bottom edge of a row to put it before or after that row. Drop on the middle of a folder row, or on the open space of a folder, to put it inside the folder. Drop on empty tree space to put it at the end of the collection. A folder cannot go into itself or into its own folders. Drag is off while the **Find a request** filter is set.
- **Create a request** with **+ Request**. Type the method, URL, headers and body in the form, or switch to **Import cURL** and paste a `curl` command.
- **Import cURL:** use **Import** in the top bar to paste one or more cURL commands or pick a `.sh` / `.txt` file, or use **⋯ → Import cURL…** on a collection or folder row. Multiple commands split on new lines, `;` or `&&`; `#` comments are ignored. The parser reads `-X`, `-H`, `--url`, `-d` / `--data-raw` / `--data-binary` / `--data-urlencode`, `--json`, `-u`, `--oauth2-bearer`, `-F`, `--form-string`, `-b`, `-A`, `-e`, `-L`, `-k`, `-m`, `--compressed`, `--head` and `--option=value` forms. `-L`, `-k` and `-m` set the request options.
- **Export as cURL:** use **⋯ → Export as cURL** on a request, folder or collection row, or **More → Export…** → **Open request** / **Active collection**. The file is one `.sh` script with a comment for each request. Importing that file again gives the same method, URL, headers, body and request options.
- **Export** one or more collections and environments as Postman JSON files from **More → Export…**.
- **Find a request:** type in the **Find a request** box above the tree. Only requests with a matching name show. Folders with no match hide. Collapsed folders open while the filter is set. The filter clears when you switch collection.

## 2. Request Editor

- Methods: `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`.
- **Tabs:** Headers, Params, Auth, Body, Tests, Pre-request, Settings, Code.
- **Headers:** one row per header. Add rows with **+ Add header**.
- **Params:** query parameters use rows with a tick box, key and value. Ticked rows are sent. Unticked rows stay in the request but are not sent. The table and the URL query string stay in sync as you edit either one. `{{variables}}` work in keys and values.
- **Auth:** pick a type in the **Auth** tab:
  - **Inherit from collection/folder** — uses the nearest collection or folder auth.
  - **No auth** — turns auth off for this request, even when a parent sets auth.
  - **Bearer token** — sends `Authorization: Bearer <token>`.
  - **Basic auth** — sends `Authorization: Basic <username:password>`.
  - **API key** — sends a key and value in a header or in the URL query.
  - **OAuth 2.0** — gets an access token from the provider and sends it in the `Authorization` header. Pick a grant type: **Authorization Code**, **Client Credentials** or **Password**. Fill the access token URL, client ID, client secret and scope. Authorization Code also uses the authorization URL, an optional redirect URI and **Use PKCE (S256)** (on by default). **Client authentication** sends the client secret in the body or as a Basic auth header. Password grant also uses the username and password. The optional **Static access token** field sends that token and skips the flow.
  - **OAuth 2.0 token buttons:** **Authorize** opens the provider sign-in page and saves the token when the provider sends the redirect back to `/oauth/callback`. **Get token** fetches a token for Client Credentials and Password. **Refresh token** uses the saved refresh token. **Clear token** deletes the token. The status line shows the token preview, expiry and if a refresh token is saved. If a token expires within 30 seconds, the next request refreshes it or fetches a new one. Tokens are saved per environment, or in **Global** when no environment is active. Client secrets, passwords and tokens are masked with `[secret]` in reports, history and check diff. Exported collections have empty client secret, password and token fields.
  Values can use `{{variables}}`. The same auth applies to **Send**, **Run collection**, the **cURL** tab, `pm.sendRequest` and the request saved to **History**. Imported request auth shows in this tab and can be edited.
- **Collection variables:** open **Settings** above the tree. The collection editor has a **Collection variables** list of name/value rows. Use a name in a request as `{{name}}`. An environment variable with the same name wins. The values apply to Send, Run collection, the Code tab and scripts. Tick **Secret** on a row to hide its value. See **Environments and Variables** for what masking does.
- **Collection and folder auth/scripts:** open **Settings** above the tree, or **Folder settings…** in a folder's **⋯** menu. Each collection and folder can have auth, a Pre-request script and a Tests script. Requests inside inherit them:
  - Auth: a request setting wins; a folder setting wins over the collection; a request or folder with **No auth** turns inherited auth off.
  - Pre-request scripts run in order: collection, then folders from outer to inner, then the request.
  - Tests scripts run in order: request, then folders from inner to outer, then collection.
- **Body:** choose a body type with the selector:
  - **None** — no body.
  - **Raw** — text body with a format (JSON, Text, XML, HTML, JavaScript), **Beautify JSON** and live JSON colours.
  - **x-www-form-urlencoded** — key/value fields. Untick a field to keep it without sending it.
  - **form-data** — text fields and file fields. File fields hold the picked file data with the request.
  - **Binary file** — send one file as the raw body.
  The same body types work in **Send**, **Run collection**, the **cURL** tab, reports and history. The proxy sends multipart bodies with the correct boundary and sets default content types.
- **Variables:** `{{name}}` placeholders are coloured in the URL and the body. They are resolved when the request is sent.
- **Settings tab:** sets the request options:
  - **Timeout (ms)** — 100 to 300000, default 30000.
  - **Follow redirects** — on by default. Turn it off to get the 3xx response itself.
  - **Verify SSL** — on by default. Turn it off to accept self-signed certificates.
  - **Send cookies** — on by default. Turn it off to send the request without cookies and skip saving cookies from the response.
  - **Allow private network / localhost targets** — off by default. Enable only for trusted local or private APIs; otherwise, non-public IP destinations, including redirect targets, are rejected. This consent is stored only in this browser and is not included in collection exports.
  The timeout, redirect, SSL and cookie options are saved with the request, so they stay after reload, export and import. They apply to **Send**, **Run collection**, `pm.sendRequest` and history copies.
- **Cookie jar:** open the **Settings** tab. The **Cookie jar** panel lists the cookies saved for the active environment, or **Global (no environment)** when no environment is active. Each row shows the name, value, domain, path, flags and expiry. **Refresh** reloads the list. **Clear cookies** removes all cookies for that scope. Responses save their cookies after **Send**, **Run collection** and `pm.sendRequest`, and matching cookies go with later requests. Each environment has its own jar. Deleting an environment also deletes its cookies.
- **Examples tab:** saved responses for the open request. Press **Save example** above the response to copy the current response onto the request, then give it a name. Each example shows its status, time, date and body, with a **Headers** list you can open. **Delete** removes the example. Examples save with the collection and stay with the request after reload, export, import and **Duplicate request**. You can save an example only for a response from the open request.
- **Check Diff:** press **Diff** beside **Save example**, or open **More → Check Diff** to compare any two requests in the active collection. Each side has its own **Request** list and **Response** list. A response can be a saved example, the current response (when it belongs to that request), a response from **Run live**, or **Manual text (paste)…** to paste any text (plain text, JSON, XML) and compare it. When a side uses manual text, the window compares only the text. **Run left live** / **Run right live** sends that side's request and adds its response to the list; run it again to compare two live responses. The window compares the request (method, URL, headers and body) and the response (status, headers and body). JSON bodies are pretty-printed first. Removed lines are red on the left, added lines are green on the right. **⇄ Swap sides** exchanges the two sides. Secret values are masked with `[secret]`.
- **Code tab:** pick **cURL**, **JavaScript (fetch)** or **Python (requests)**. The snippet shows the request with the active environment, request options, auth, headers and body resolved. For an OAuth 2.0 flow, the snippet uses `<access-token>` with a comment to replace it. **Copy** puts it on the clipboard. For form-data and binary bodies, the snippet includes the fields and notes for file data.
- **Line numbers** show in Headers, Body, Tests, Pre-request and cURL. Long lines scroll sideways.
- **Full screen** opens the Tests or Pre-request editor in full screen. Press `Esc` or **Exit full screen** to go back.
- **Insert starter tests** adds a starter test script. New requests get one automatically.
- **Open tabs:** each request opens in its own tab. Click a tab to switch. Use ‹ / › to scroll the tab strip. Close a tab with ✕, or use **⋯** on the tab strip to close other tabs or all tabs. Clicking a tab from another collection switches the active collection to that tab's collection.
- Changes save automatically to `data/collections.json` 700 ms after the last edit. If the page closes or reloads during that wait, the pending change is sent before the page goes away. **Save** writes the open request immediately. A small status label beside **Save** shows **Unsaved**, **Saving…**, **Saved** or **Save failed**.
- **Sidebar:** drag the right edge of the sidebar to resize it (180 to 520px), double-click the edge to reset to 290px, or press the arrow keys on the focused edge. Use **☰** in the top bar or **Ctrl+B** to hide and show it. Width and open state save in `localStorage`.
- **Keyboard shortcuts:** **Ctrl+Enter** sends, **Ctrl+S** saves, **Ctrl+K** focuses the URL, **Ctrl+B** toggles the sidebar, **Alt+]** / **Alt+[** switch open tabs, and **Esc** closes the open window. **More → Keyboard shortcuts** lists them. On macOS, use Cmd instead of Ctrl.

## 3. Environments and Variables

- Create, edit and delete named environments with key/value rows.
- **Secret variables:** tick **Secret** on an environment or collection variable row. The value shows as a password field in the editor. In exports the value is empty and the type is `secret`. In history, reports (window, saved runs and JSON, HTML, CSV exports) and the live runner report, the value is replaced by `[secret]`. Values shorter than 3 characters are not masked. Imported Postman environment or collection variables with type `secret` get the same flag.
- Choose the active environment in the **Environment** dropdown. **Edit** opens the editor.
- **Collections** can also define variables. When names clash, the order is: runtime values → dataset row (in a collection run) → environment → collection.
- **Environment variables from scripts:** a Tests or Pre-request script can save variables with `pm.environment.set("userId", pm.response.json().id)`. The app saves the change to the active environment, or to the environment picked in the run window. `pm.environment.unset` removes a variable and `pm.environment.clear` clears the environment. When no environment is selected, the app creates one named **Script environment** and selects it. Script variables stay available to later requests and after a page reload. `pm.variables` and `pm.globals` set values for the current run only.
- Environments import and export as Postman environment JSON files.

## 4. Test and Pre-request Scripts

Scripts are JavaScript and run in the browser. They can use `async`/`await`.

- **Pre-request script** runs before the request is sent.
- **Tests script** runs after the response arrives. Each `pm.test(name, fn)` result is recorded as pass or fail. A thrown error fails the test and shows the message.
- `console.log`, `info`, `warn` and `error` write to the **Logs** tab.

**Supported `pm` API:**

| Object | Members |
|---|---|
| `pm.test` | `pm.test(name, fn)` |
| `pm.expect` | Chai-style chain: `to`, `be`, `been`, `is`, `that`, `which`, `and`, `has`, `have`, `with`, `not`; assertions `equal`/`equals`, `eql`, `a`/`an`, `include`/`contain`, `property`, `lengthOf`, `below`/`lessThan`, `above`/`greaterThan`, `within`, `match`, `oneOf`, and getters `true`, `false`, `null`, `undefined`, `ok`, `empty` |
| `pm.response` | `code`, `status`, `responseTime`, `responseSize`, `headers.get/has/all`, `text()`, `json()` |
| `pm.response.to.have` | `status(code)`, `header(name)`, `body(text)`, `jsonSchema(schema)` |
| `pm.environment` | `get`, `has`, `set`, `unset`, `clear`, `toObject`; `set`, `unset` and `clear` also save the selected environment |
| `pm.variables`, `pm.globals` | Same methods as `pm.environment`; values last for the current run only |
| `pm.collectionVariables` | `get`, `set` |
| `pm.request` | `url`, `method`, `headers` |
| `pm.sendRequest` | `pm.sendRequest(urlOrSpec, callback)` — callback style `(err, response)`; returns a Promise too |

**JSON schema check** supports `type` (with `integer`), `enum`, `required`, `properties`, `items`, `minimum` and `maximum`.

**Chained requests:** `pm.sendRequest` accepts a URL string or an object with `url`, `method`, `header`, `body` and `auth`. It sends through the same proxy and uses the active variables, inherited auth and active cookie scope. It saves cookies it receives. The callback runs before the script finishes, and variable values it sets are available to later requests. The script waits for pending `pm.sendRequest` calls before it ends.

**Limits:**
- The `pm` object is not available in Test data scripts.

## 5. Sending a Request

- **Send** runs the inherited pre-request scripts (collection, folders, request), sends the request through Flask, runs the inherited tests (request, folders, collection), and shows the response. Press **Ctrl+Enter** (Cmd+Enter on macOS) to send from anywhere on the page.
- The backend proxy (`/api/execute`):
  - accepts only `http://` and `https://` URLs,
  - follows redirects,
  - uses the request **Timeout (ms)** option for the read timeout (default 30000 ms) and a connect timeout of up to 10 seconds,
  - follows redirects and checks SSL unless the request **Settings** turn them off,
  - strips line breaks and surrounding spaces from header values,
  - sends cookies from the active cookie scope and saves the cookies from each response (including redirects) when **Send cookies** is on.
- Request auth from the **Auth** tab, or inherited from a collection or folder, is applied to requests: Bearer token, Basic auth, API key (in header or query), and OAuth 2 access token.
- Request bodies can be raw text, x-www-form-urlencoded, multipart form-data with file uploads, or a binary file. The proxy sends multipart bodies with the correct boundary.
- The response pane shows:
  - status chip with status text, time in ms, and response size,
  - **Body** (JSON auto-prettified with colours),
    - **Pretty** / **Raw** toggles the pretty JSON view and the exact response text.
    - **Search** finds matches in the shown text, with a count and **Prev** / **Next**.
    - **Copy** copies the shown body text. **Save** downloads it as a file with a matching extension.
    - The tools reset when a new response arrives.
  - **Headers**,
  - **Test results**,
  - **Logs**.
- **Right / Bottom** moves the response beside or below the request. The choice is stored in `localStorage` (`mp-response-side`). Below 860 px wide the response always shows below the request.

## 6. Collection Runner and Reports

- **Run collection** (top bar or **More → Run collection**) opens a window with every request in the active collection, all ticked. Untick requests you do not want, or use **Select all** / **Clear all**.
- The **Collection** and **Environment** lists beside **Dataset use** choose the scope of the run. They default to the collection and environment selected in the main window, but can be changed without leaving the run window. Collection variables, environment variables, scripts, auth and cookie scope all come from the picked scope. Cookies captured during the run save to the picked environment's jar, or to **Global** when no environment is picked. Picking another collection rebuilds the request list.
- The **...** menu on a collection has **Run collection**; the **...** menu on a folder has **Run folder**, which opens the same window with only that folder's requests (including subfolders).
- **Flow checks:** when a saved test flow links the run collection to a dataset used in the run, the window shows a note. For each dataset row, the runner checks the matching matrix cell and adds the result as a test. A cell with a 3-digit number (for example `200`) checks the status code. Any other text must appear in the response body. Empty cells do nothing. A failed check counts as a failed test, so it shows in the report and in **Retry failed**.
- **Dataset use:** choose how the run uses saved datasets:
  - **No dataset** (default) — each request runs once per repeat.
  - **Same dataset for all** — pick one dataset in the **Dataset** list. Each ticked request runs once per dataset row.
  - **Different dataset for each request** — each request row has its own dataset list. A request that has a linked dataset in its **Dataset** tab starts with that dataset selected. Leave a request on **No dataset** to run it once per repeat.
  Each row field becomes a `{{field}}` variable for that request. Dataset values override environment values. A script can still set a runtime value. A row field with the same name as a body param replaces that value in raw JSON, form-urlencoded, form-data and plain text bodies. A row field named `headers_{key}` replaces the value of the request header with the same key. A blank field keeps the request value.
- **Times:** each request row has a **Times** box (default 1, range 1–100). It sets how many times the request runs. With a dataset, each repeat runs all dataset rows.
- The count line shows the number of cases when a dataset or a repeat count is used.
- **Delay (ms)** sets the wait time between requests. The default is 250 ms. The range is 0 to 5000 ms. There is no wait before the first request or after the last one.
- Press **Run N requests** (or **Run N cases** with a dataset). The window shows:
  - a progress bar with a count,
  - a live report table. Click a request row to expand its details. Use **Show** to pick **All details**, **Response only**, **Response + tests (no headers)** or **All except headers**. Use **Expand all** / **Collapse all** to open or close every row,
  - the current request's response while the run is active, with start and finish times. When the run ends, the current request panel hides and the result rows keep all request and response details in their expandable sections.
- Each request run is one case. With a dataset, a `Row N` tag names the dataset row. With **Times** above 1, a `Repeat N` tag names the repeat. Click the row to see the row values in the request details.
- **Stop** ends the run after the request in progress. The current request finishes. The next request does not start. The progress line adds **stopped**, and the results so far stay.
- **Retry N failed** appears after a run with failed requests. A request fails when it has an error or a failed test. **Retry N failed** starts a new run with only those requests or cases. A retried dataset case keeps its row values. The live table and the report show only the retry run. Runtime variables from the last run stay.
- **Cancel** closes the window before a run starts. After a run, the **Run** button becomes **Close**, and **Back** beside it returns to the request list with the ticks, **Times** boxes and dataset choices kept. While a run is in progress, the header ✕ is hidden and a click on the dimmed background does nothing. **Stop** is the only way to end the run early.
- Click any row in the live table to see the details for that request: status, tests, request, response headers, response body and logs.
- The run summary shows totals: requests, tests passed, tests failed, request errors and total time.
- Each finished collection run is saved to `data/reports.json`. The newest 10 runs are kept. Stopped runs and retry runs are saved too.
- **Export report** opens the report window. The left column lists **Latest** and the saved runs, newest first. Click a run to show it, then click a request row to expand its tests, request, response headers, response body and logs. After a page reload, the report window shows the newest saved run until you send or run again.
- **Export JSON**, **Export HTML** and **Export CSV** save the report on screen (the live result or the selected saved run). CSV has one row per request or case: name, case (row and repeat tags), method, URL, status, time, tests passed, tests failed, result and error. The HTML report has one collapsible block per request with all request and response details, open by default, plus **Expand all** / **Collapse all** buttons.

## 7. Test Data

Link a dataset to one request in the request **Dataset** tab. The list starts on **No dataset**. In **Run collection** with **Dataset use = Different dataset for each request**, the linked dataset is selected for that request.

Open **More → Test data**. A **Test data** tab opens in the open-tabs strip above the request editor. Click a request tab to go back to a request; the Test data tab stays open. Press **Open in new tab** to open Test data full screen in a new browser tab. Click **✕** in the Test data header, the tab **✕**, or press **Esc** to close the tab. Datasets are saved to `data/testdata.json` with **Save dataset**.

| Mode | What it does |
|---|---|
| Manual | Edit the grid directly. **+ Field** adds a column, **+ Row** adds a record, and ✕ in a field header removes the field. |
| Script | The generated script loops `n` times (default 1) and adds a row of fields. Values may be string literals or `xeger("pattern")` calls. For safety, generation interprets only this data-only subset; arbitrary Python statements and expressions are not executed. The script updates when the fields change until you edit it; press **Fill from fields** to rebuild it. Press **Generate** to run it on the server. |
| Regex | Enter a Python xeger pattern and a row count. Pick the field name from the dropdown of fields below. **Generate** replaces that field's values on the server with random values that match the pattern; other fields stay. |
| Rule | Pick a field name, a generator and a row count, then press **Generate**. Other fields stay. If the field name already exists, **Generate** updates its values. Pick **Custom (Python xeger)** to write your own rule with a regex pattern. |

**Rule generators:** email, full name, first name, username, phone, UUID, integer, decimal, boolean, date (YYYY-MM-DD), word, sentence, URL, custom (Python xeger pattern).

**Fill from a request:** pick a **Collection** and then a **Request**. The fields become the request body param labels (JSON keys, or form keys). Tick **Include headers** to add one field per header, labelled `headers_{key}`. You can remove any field with ✕ and add more with **+ Field**.

## 8. Test Flow

Open **More → Test Flow**. A **Test Flow** tab opens in the open-tabs strip above the request editor. Click a request tab to go back to a request; the Test Flow tab stays open. Press **Open in new tab** to open Test Flow full screen in a new browser tab. Click **✕** in the Test Flow header, the tab **✕**, or press **Esc** to close the tab. A flow links one collection to one dataset:

- Each request in the collection becomes a row.
- Each dataset row becomes a case column.
- Each cell is free text: expected status, a note, or a value to check.
- **Run collection** uses the saved flow: a cell with a 3-digit number checks the status code, and other text must appear in the response body. See **Collection Runner and Reports**.
- **Build table** rebuilds the grid from the selected collection and dataset.
- **Save flow** stores the flow in `data/testdata.json`.
- Deleting a dataset also deletes the flows that use it.

## 9. Test Matrix

Open **More → Test Matrix**. A **Test Matrix** tab opens in the open-tabs strip above the request editor. Write Mermaid syntax in the editor and press **Render** (the diagram also updates as you type). Press **Pair Wise** to make tables from the syntax: flowchart nodes and connections, sequence participants/messages/notes, class members and relationships, state descriptions and transitions, ER entities and relationships, pie slices, and gantt tasks. Other diagram types become a table of lines. For a sequenceDiagram, each participant ID gets its own color in the Participants, Messages and Notes tables. Labels replace IDs in the Connections, Relationships, Transitions, Messages and Notes tables when a label exists. Press **Decision Table** to make a participant table for a sequenceDiagram. When **IN_OUT** is off, the columns are the participant labels and **Flow**. Each flow gets a **Start** row for request messages and a **F1 Completed** row for response messages. The **Flow** column shows `F1` and `F1 return`. When **IN_OUT** is on, each participant gets **IN** and **Out** columns and each flow gets one row from **Start** to **End**: `Client, API Gateway: IN, Database: IN, Database: Out, API Gateway: Out, Client IN`. The **Cell value** setting shows the **Message text** or a **Fixed** text that you type. The **Column title** setting picks **Label**, **Participant** (ID) or **Participant, label** for participant columns. When a sequenceDiagram has a retry `loop`, the **With Loop** setting adds a **Retry** column and retry rows with values `1`, `2`, `3`, and so on. When a retry loop has an `alt` block with a timeout or error branch, only that branch gets retry rows; a success branch gets one row with `—`. The **Case** setting adds an **Alt and Else Message** column. Each row shows the `alt`/`else` branch message for that flow. When a flow has more than one branch message, they are joined as a numbered list. The **Edit** setting turns cell editing on or off. The table color-codes cells: green for message values, blue for **Start** and **Completed** states, orange for **Flow** and **End**, yellow for **Retry**, and gray for `—`. Each column title has a colored top line. Press **Add row** or **Add column** to add a row or column. Press **Remove row** or **Remove column** to remove the selected row or column, or the last row or column. You can click a column title to rename it when **Edit** is on. For a flowchart or graph, **Decision Table** follows every path from a start node to an end node. Each node on a path that has an outgoing arrow is a column title, and the last column is **Result**. A step column shows the message text when **Cell value** is **Message text**, or the fixed text when **Cell value** is **Fixed** (or `—` when the path skips that step). A decision column (a node with more than one outgoing arrow, or a diamond shape) shows the arrow label or next node taken on that path (or `—` when the path skips that step). The **Result** column shows the last node on the path. When the Decision Table is open, a **Rule settings** panel lets you turn **Edit**, **With Loop**, **IN_OUT** and **Case** on or off, pick the **Column title** format, pick the **Cell value** (**Message text** or **Fixed**) and type the fixed text. These settings apply to the Decision Table and are saved in this browser (`localStorage`, key `mp-testmatrix-rules`). Click a cell to edit it before **Export CSV**; the CSV uses your edits. Click **Pair Wise** or **Decision Table** again to hide the table. Press **Export CSV** to download all sections of the shown table as a CSV file. For Pair Wise on a sequenceDiagram, press **Export Messages CSV** to download only the Messages section. Drag the divider between the syntax and rendered panes, or the bar above the table, to resize them. Press **Animate** in the Rendered header to turn on the flow animation. It plays the steps in order: step 1, step 2, step 3, and so on. The current step shows an orange moving flow, and steps already played turn green. The box color animation highlights one box at a time in flow order. When the syntax has `alt`/`else` blocks, each branch starts again from the last step before `alt`. Press **Animate** again to stop. Press **Settings** next to **Animate** to open the **Test Matrix animation** section in Settings. You can set the step delay, branch restart delay, play mode (**Loop** or **Once**), pause before repeat, line flow speed, box pulse speed, colors, and turn line flow, box color animation and message text highlight on or off. In **Once** mode the animation plays one time and stops. The settings are saved in this browser (`localStorage`, key `mp-settings`). Write the matrix name and press **Save** to keep the syntax in this browser (`localStorage`, key `mp-testmatrix-saved`). Pick **Default** or a saved diagram from the diagram list to load it. Press **New** to start again from the default syntax. Press **Diagram** to show or hide the Mermaid syntax. Click **Render** to show and render the diagram, and click it again to hide the rendered pane. Use the zoom buttons (**−**, **+**, **Reset**) or Ctrl+wheel over the diagram to zoom in and out. **Reset** also stops the animation. Bad syntax shows a small error pop-up with a close button above the preview. Press **Bottom** / **Side** to switch the rendered diagram between below the editor and beside the editor. Press **Open in new tab** to open Test Matrix full screen in a new browser tab. Click **✕** in the Test Matrix header, the tab **✕**, or press **Esc** to close the tab. The layout choice is stored in `localStorage` (`mp-testmatrix-layout`). The Mermaid library is bundled in `static/mermaid.min.js`.

## 10. Settings and AI Chat

Open **More → Settings**. The window saves to `localStorage` (`mp-settings`) in this browser.

- **Default modes:** **After Send, show** picks Response body, Response headers, Test results or Logs (default Response body). **Response body view** picks Pretty or Raw. **Response position** picks Bottom or Right side and moves the response at once.
- **Features:** untick a feature to hide it. This covers Run collection, Test data, Test Flow, Test Matrix, History, Check Diff, Proxy, Export, Keyboard shortcuts and AI chat. Tick it again to show it.
- **LLM connections:** pick **Source** (Cloud or Local), then pick a provider.
  - **Cloud → Claude:** set API key, Model and Base URL (default `https://api.anthropic.com`). Cloud base URLs must use HTTPS and receive the API key. Non-public targets are blocked unless **Allow private network / localhost targets** is enabled in the request Settings tab. **Connect** checks the key with the models endpoint.
  - **Cloud → Gemini:** set API key, Model and Base URL (default `https://generativelanguage.googleapis.com`). Cloud base URLs must use HTTPS and receive the API key. Non-public targets are blocked unless **Allow private network / localhost targets** is enabled in the request Settings tab. **Connect** checks the key with the models endpoint.
  - **Local → Ollama or llama.cpp:** pick **Local mode**.
    - **Connect to a server:** set only **IP:port** (Ollama default `127.0.0.1:11434`, llama.cpp default `127.0.0.1:8080`) and press **Connect**. Connect lists models and picks the first one when no model is set. Ollama loads one model at a time: switching models unloads the previous model.
    - **Start a server:** set **IP:port** and the **CLI command** (default `ollama serve` or `llama-server -m /models/model.gguf`). The app allows only server commands: `ollama serve` (or `llama serve`) for Ollama, and `llama serve` or `llama-server` with a model (`-m` path) for llama.cpp. **Start server** runs the command and connects; **Stop server** stops the server started this way. For Ollama, the app sets `OLLAMA_HOST` from IP:port. For llama.cpp, the app adds `--host` and `--port` from IP:port when the command does not have them. `llama serve` runs router mode and loads one model at a time (the app adds `--models-max 1` and unloads the previous model when you switch). `llama-server` serves one model; stop, then start again with a new model to change it.
- **AI chat:** when no request tab is open and no tool tab is shown, the workspace shows **AI chat** instead of the request editor. The **LLM** list shows all models from all connected providers. For llama.cpp, the cached models come from `llama cli --cache-list`; the selected model loads on demand, one model at a time. Pick an LLM, write a prompt and press **Send**. While the model runs, **Send** is hidden and **Stop** is shown. **Stop** ends the wait and marks the reply **Stopped.** **Clear chat** removes the messages and stops a run. Chat sends the earlier messages as context. **Settings** opens the connection window. Open a request tab to return to the request editor; close all request tabs to see the chat again.

## 11. Request History

Open **More → History**.

- Every request sent by **Send** or **Run collection** is added to the list. The newest is first.
- The list keeps the last 50 requests in `data/history.json`.
- Each row shows method, URL, request name, collection, status, time and date.
- Click a row to open the original request in its collection.
- If the collection or request is gone, the row makes a copy in the active collection. It copies the method, URL, headers, body type, body fields and request options. Raw, x-www-form-urlencoded, form-data and binary files keep their body mode. The URL has the variables resolved.
- **Clear history** removes all entries.

## 12. Interface and Storage

- **Keyboard shortcuts:** **Ctrl+Enter** sends the open request, **Ctrl+S** saves it, **Ctrl+K** focuses the URL, **Ctrl+B** shows or hides the sidebar, and **Alt+]** / **Alt+[** switch open tabs. **Esc** closes the open window (it does not close a running collection run). On macOS, use Cmd instead of Ctrl. **More → Keyboard shortcuts** lists them. Shortcuts are off while a window is open, except Esc. The browser save dialog does not open.
- **Save status:** a small label beside **Save** shows **Unsaved**, **Saving…**, **Saved** or **Save failed**.
- **Theme:** **Light** / **Dark** button in the top bar. The choice is stored in `localStorage` (`mp-theme`). On first visit the app follows the OS colour scheme.
- **Layout:** top bar, left sidebar with the collection tree, request pane above the response pane. Drag the sidebar edge to resize it (180 to 520 px) or use **☰** / **Ctrl+B** to hide it. Drag the divider between the request and response panes to resize them (20% to 80% for the request pane). Double-click the divider to reset it. With the divider focused, use the arrow keys to move it by 2% steps. The size saves for the bottom layout (`mp-request-height`) and the right layout (`mp-request-width`). Several areas stack in one column below 860 px wide. Sidebar width (`mp-sidebar-width`) and open state (`mp-sidebar-collapsed`) are stored in `localStorage`.
- **Toast messages** show short status messages and errors.
- **Saved files:**

| File | Contents |
|---|---|
| `data/collections.json` | Imported and created collections |
| `data/environments.json` | Environments and their variables |
| `data/testdata.json` | Datasets and matrices |
| `data/history.json` | Recent sent requests (last 50) |
| `data/reports.json` | Saved run reports (last 10) |
| `data/cookies.json` | Cookie jar for each environment and for **Global** |
| `data/tokens.json` | OAuth 2 tokens for each environment and for **Global** |
| `data/mitmproxy/` | Proxy CA certificate and HTTPS host certificates |

The `data/` folder is created on the first write and is ignored by git. Each file is saved with a temp-file write and a rename, and the last good copy stays as `<name>.json.bak`. If a file is broken, the app reads the backup copy.

## 13. Proxy

Open **More → Proxy** to capture API calls through a local proxy, edit calls at breakpoints, send calls to a mock endpoint, and save captured calls into a new collection. A **Proxy** tab opens in the open-tabs strip above the request editor and shows the Proxy panel in the workspace. Click a request tab to go back to a request; the Proxy tab stays open. Press **Show beside request** to keep the request and response panes visible with the Proxy panel docked on the right side of the same window. Press **Show as tab** to return the Proxy panel to its own tab. Press **Open in new tab** to open the Proxy panel full screen in a new browser tab; the Proxy tab in the current window closes after the new tab opens. Click **✕** in the Proxy header, the tab **✕**, or press **Esc** to close the Proxy tab. The proxy keeps running after the tab closes.

- **Listen address:** set **Listen IP** and **PORT** (default `127.0.0.1:8080`), then press **Start**. The proxy has no login and listens on this computer only by default. Set the IP to `0.0.0.0` only to accept clients on a trusted network. A busy port or a bad address shows an error. **Stop** releases the port. You can change the listen address only while the proxy is stopped.
- **Capture:** point a client at `http://<listen-ip>:<port>` as its HTTP and HTTPS proxy. Every request shows in the **Captured calls** table with method, URL, status and time. Click a row to see request headers and body, response headers and body, and flags such as **REQ EDITED**, **RES EDITED**, **MOCK**, **ABORTED** or **TIMED OUT**. Calls show in arrival order. Captures stay in memory only: the list keeps the last 1000 calls and the count reports how many older calls were discarded; a body over 2 MB is cut. Binary or cut bodies are marked and cannot be edited or saved. **Clear** removes all captures. **Stop** keeps captures so you can save them; **Start** clears old captures after you confirm.
- **Search and filter:** type in the search box to match method, URL, host, path, status, error or flags. Pick a method, a status group (**2xx**, **3xx**, **4xx**, **5xx**, **Error**, **Pending**) or a flag (**Mock**, **Request edited**, **Response edited**, **Aborted**, **Timed out**, **Binary**, **Cut body**). Filters combine. **Reset filters** clears them. **Select all** selects only the calls shown by the current filters.
- **HTTPS:** **Start** creates a CA certificate. Press **Download CA** and trust that certificate on the client, or its HTTPS requests fail with a certificate warning. **Reset CA** removes the CA and its host certificates while the proxy is stopped; clients must then trust the new CA. System trust stores are not changed.
- **Breakpoints:** tick **Pause request**, **Pause response** or both. Each matching call waits in **Waiting breakpoints**. For a request, edit the method, URL, headers and body; for a response, edit the status code, headers and body. Press **Continue** to apply the edits and send the call on. Press **Abort** to stop the call; the client gets a `502` response and the capture is marked **ABORTED**. A request abort skips the response breakpoint. A waiting call continues unchanged after 5 minutes and is marked **TIMED OUT**. Header edits are written as `Name: value` lines, one per line.
- **Mock redirect:** tick **Redirect to mock** and enter a target as `host:port` or `http://host:port` (the field shows `127.0.0.1:9000` as a hint; `http://` is added when no scheme is given). While it is on, every call goes to that target. The path and query stay the same. `Host` is set to the mock target, and `X-Forwarded-Host` and `X-Forwarded-Proto` keep the original values. A target that points back to the proxy is rejected. The capture keeps the original URL and adds **MOCK**. Mock redirect runs after request breakpoint edits. For HTTPS mock targets, the proxy must trust the mock certificate.
- **Save selected calls:** stop the proxy, tick the calls you want (or **Select all**), type a **New collection name**, then press **Save selected**. The app creates a new collection with one request per ticked call, using the request as edited before any mock redirect. `Host` and connection-only headers are dropped; `Authorization` and `Cookie` headers are kept. A text body is saved as raw and JSON gets the JSON language. Each completed response is saved as an example. An existing collection name returns an error. Binary or cut bodies are not saved.
- **Settings:** the checkboxes, mock target and listen address are remembered in `localStorage` (`mp-proxy-config`). Breakpoint and mock switches can change while the proxy is running.

## Quick Checklist

| Step | Do this |
|---|---|
| Import | **Import** → pick a Postman collection or environment `.json` |
| Environment | Pick or edit an environment in the top bar |
| Request | Open a request tab, set method, URL, headers and body |
| Tests | Add `pm.test(...)` in the **Tests** tab |
| Run | **Send** for one request, **Run collection** for several |
| Report | Check the report window, then **Export JSON**, **Export HTML** or **Export CSV** |
| History | Open **More → History** to reopen a request you sent before |
| Reuse | Build a dataset in **Test data**, link it in **Test Flow** |
| Diagram | Open **More → Test Matrix**, write Mermaid syntax and press **Render** |
| Settings | Open **More → Settings** to pick default response modes, hide or show features, and connect local or cloud LLMs |
| Chat | Close all request tabs to see **AI chat**; pick a connected LLM, write a prompt and press **Send** or **Stop** |
| Share | **More → Export…** → export collections and environments |
| Proxy | **More → Proxy** → set IP and port → **Start**; download and trust the CA for HTTPS; capture, edit at breakpoints or redirect to a mock; stop and save selected calls |
