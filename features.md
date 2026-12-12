# Basic API Testing with Postman

A focused guide to the essentials: **import a collection → set environment variables → write test scripts → run the tests → get a report.**

---

## 1. Import a Postman Collection

A collection is a JSON file (usually `*.postman_collection.json`) that holds requests, folders, and scripts.

**Desktop / web app:**
1. Click **Import** (top-left).
2. Drop the `.json` file, paste a raw JSON link, or paste a `curl` command.
3. Choose the target workspace and confirm.

**Command line (Postman CLI):**
```bash
postman collection import --file ./my-api.postman_collection.json
```
**Newman (Node.js):** imports on the fly — no import step needed:
```bash
newman run ./my-api.postman_collection.json
```

> Tip: to import and use the collection immediately, export the environment too (`*.postman_environment.json`) and import it the same way.

---

## 2. Environment Variables

Variables keep data like base URLs, tokens, and IDs out of your requests.

**Create an environment:**
1. Click the **environment selector** (top-right) → **+ Add**.
2. Add rows, e.g.:

| Variable | Type | Value |
|---|---|---|
| `baseUrl` | default | `https://api.example.com` |
| `token` | secret | `abc123...` |
| `userId` | default | (leave empty — set at runtime) |

3. Save, then select it in the dropdown.

**Scope order** (highest wins):
`local` → `data` (from a data file) → `environment` → `collection` → `global`

**Use them anywhere with `{{name}}`:**
```
GET {{baseUrl}}/users/{{userId}}
Authorization: Bearer {{token}}
```

**Set them from test scripts** (chained requests):
```js
// Save a value from a response into the environment
pm.environment.set("userId", pm.response.json().id);
```

**Dynamic variables** for generated data: `{{$guid}}`, `{{$timestamp}}`, `{{$randomInt}}`.

> Mark tokens as **secret** type so they are masked and not synced in plaintext.

---

## 3. Write Test Scripts

Tests live on the **Tests** tab of a request, folder, or the whole collection. They run after the response arrives and use the `pm` API.

### Basic assertions
```js
// Status code
pm.test("Status is 200", function () {
  pm.response.to.have.status(200);
});

// Response time
pm.test("Responds under 500ms", function () {
  pm.expect(pm.response.responseTime).to.be.below(500);
});

// Header check
pm.test("Returns JSON", function () {
  pm.response.to.have.header("Content-Type");
  pm.expect(pm.response.headers.get("Content-Type")).to.include("application/json");
});

// Body field check
pm.test("Body has expected user", function () {
  const body = pm.response.json();
  pm.expect(body).to.have.property("id");
  pm.expect(body.email).to.eql("test@example.com");
});

// Schema check
pm.test("Matches schema", function () {
  pm.response.to.have.jsonSchema({
    type: "object",
    required: ["id", "email"],
    properties: { id: { type: "number" }, email: { type: "string" } }
  });
});
```

### Reusable / pre-request scripts
- **Pre-request** tab: fetch a token, generate a value, or sign a request before it sends.
- Putting tests or pre-request scripts at **folder or collection level** applies them to every request beneath.

---

## 4. Run the Tests

### In the app — Collection Runner
1. Select the collection → **Run**.
2. Choose the **environment** and iteration count.
3. Optionally attach a **CSV/JSON data file** — one run per row, referenced as `{{columnName}}`.
4. Click **Run**. You get a live pass/fail summary per request.

### From the terminal — Postman CLI
```bash
postman collection run <collection-id> \
  --environment ./env.postman_environment.json
```

### From the terminal — Newman
```bash
newman run ./my-api.postman_collection.json \
  -e ./env.postman_environment.json \
  -n 3                # number of iterations
```

**Exit codes:** the CLI exits non-zero when a test fails, so a CI step fails automatically.

**Use in CI** (GitHub Actions example):
```yaml
- name: Run API tests
  run: |
    npm install -g newman
    newman run ./my-api.postman_collection.json -e ./env.json
```

---

## 5. Reports

### In-app summary
The Collection Runner shows, per request: **status, response time, test pass/fail**, plus totals at the top. Click any request to inspect the failing assertion and response.

### HTML / JSON reports with Newman
```bash
newman run ./my-api.postman_collection.json \
  -e ./env.json \
  -r cli,json,html \
  --reporter-json-export ./report/results.json \
  --reporter-html-export ./report/results.html
```
- `cli` — terminal summary
- `json` — machine-readable, for dashboards/CI artifacts
- `html` — shareable report with request details and assertion results

### Reports with Postman CLI
```bash
postman collection run <collection-id> \
  --environment ./env.postman_environment.json \
  --reporters cli,json \
  --reporter-json-export ./report/results.json
```

### Scheduled / cloud runs
Publish the collection to a workspace, then create a **Monitor**: it reruns on a schedule from Postman's cloud, records each run's results, and can alert via Slack, email, or webhook on failures.

---

## Quick Checklist

| Step | Do this |
|---|---|
| Import | `Import` → drop `.json`, or `newman run` directly |
| Environment | Create env, add `baseUrl`/`token`, select it |
| Variables | Reference as `{{var}}`; set with `pm.environment.set()` |
| Tests | Add `pm.test(...)` on the **Tests** tab |
| Run | Collection Runner, `postman collection run`, or `newman run` |
| Report | Runner summary, or Newman `-r cli,json,html` with export paths |
| Automate | Fail the build on non-zero exit; schedule a Monitor for ongoing checks |

---

*Assumes the Postman desktop/web app (current version) or the Postman CLI/Newman for terminal runs. For advanced features (mocks, monitors, governance, AI), see Postman's docs at [learning.postman.com](https://learning.postman.com).*
