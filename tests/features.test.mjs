import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(root, "static", "app.js"), "utf8");

function createApp(storedValues = {}) {
  const storage = new Map(Object.entries(storedValues));
  const proxyCaptureCount = { textContent: "" };
  const context = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    Date,
    proxyCaptureCount,
    localStorage: {
      getItem(key) { return storage.get(key) ?? null; },
      setItem(key, value) { storage.set(key, String(value)); },
    },
    document: {
      addEventListener() {},
      querySelector(selector) {
        return selector === "#proxyCaptureCount" ? proxyCaptureCount : null;
      },
      querySelectorAll() { return []; },
    },
  });
  vm.runInContext(source, context, { filename: "static/app.js" });
  vm.runInContext(`
    globalThis.__mp = {
      state, moveTreeNode, moveTreeNodeToRoot, canDropNode,
      normalizeCollectionVars, exampleList, createExample, deleteExample,
      matrixForRun, matrixCellFor, matrixCheck, runnerCases,
      collectFolderKeys, buildReportHtml,
      datasetBodyParamKeys, datasetHeaderKeys, datasetFieldsFromRequest,
      datasetScriptTemplate, isLegacyDatasetScript,
      mergeRuleValues, applyDatasetHeaders, requestDatasetId, runnerDatasetForNode,
      requestSettings, renderRequestDataset, writeRequestDataset,
      buildRequest, loadRunnerNodes, runnerCaseCount, loadProxyConfig,
      applyProxyStatus, updateProxyButtons, proxyCaptureCount,
      privateNetworkTargetsAllowed, savePrivateNetworkTargetsAllowed,
    };
  `, context);
  return context.__mp;
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function sampleRoot() {
  return {
    item: [
      { name: "First", request: { method: "GET", url: "http://a.test/1" } },
      { name: "Second", request: { method: "GET", url: "http://a.test/2" } },
      {
        name: "Folder A",
        item: [
          { name: "Inside A", request: { method: "GET", url: "http://a.test/3" } },
          { name: "Folder B", item: [{ name: "Deep", request: { method: "GET", url: "http://a.test/4" } }] },
        ],
      },
    ],
  };
}

function names(items) {
  return items.map((node) => node.name);
}

test("proxy config defaults to loopback and migrates an old all-interface default", () => {
  const defaultApp = createApp();
  assert.equal(defaultApp.state.proxy.host, "127.0.0.1");

  const oldConfig = JSON.stringify({ host: "0.0.0.0", port: 8080 });
  const migratedApp = createApp({ "mp-proxy-config": oldConfig });
  const config = migratedApp.loadProxyConfig();
  assert.equal(config.host, "127.0.0.1");
});

test("proxy capture count reports when older calls were discarded", () => {
  const { state, applyProxyStatus, updateProxyButtons, proxyCaptureCount } = createApp();
  applyProxyStatus({
    running: true,
    captures: Array.from({ length: 1000 }, (_, id) => ({ id: String(id) })),
    pending: [],
    captureLimit: 1000,
    droppedCaptures: 12,
  });
  updateProxyButtons();

  assert.match(proxyCaptureCount.textContent, /12 older captures dropped \(newest 1,000 kept\)/);
});

test("drag and drop reorders requests before and after a target", () => {
  const { moveTreeNode } = createApp();
  const root = sampleRoot();
  const [first, second] = root.item;

  assert.equal(moveTreeNode(root, first, second, "after"), true);
  assert.deepEqual(names(root.item), ["Second", "First", "Folder A"]);
  assert.equal(root.item[0], second);
  assert.equal(root.item[1], first);

  assert.equal(moveTreeNode(root, first, second, "before"), true);
  assert.deepEqual(names(root.item), ["First", "Second", "Folder A"]);
});

test("drag and drop moves a request into a folder and back to the root", () => {
  const { moveTreeNode, moveTreeNodeToRoot } = createApp();
  const root = sampleRoot();
  const first = root.item[0];
  const folder = root.item[2];

  assert.equal(moveTreeNode(root, first, folder, "inside"), true);
  assert.deepEqual(names(root.item), ["Second", "Folder A"]);
  assert.deepEqual(names(folder.item), ["Inside A", "Folder B", "First"]);

  assert.equal(moveTreeNodeToRoot(root, first), true);
  assert.deepEqual(names(root.item), ["Second", "Folder A", "First"]);
  assert.deepEqual(names(folder.item), ["Inside A", "Folder B"]);
});

test("drag and drop reorders folders and rejects invalid folder moves", () => {
  const { moveTreeNode, moveTreeNodeToRoot, canDropNode } = createApp();
  const root = sampleRoot();
  const folderA = root.item[2];
  const folderB = folderA.item[1];

  assert.equal(moveTreeNode(root, folderA, root.item[0], "before"), true);
  assert.deepEqual(names(root.item), ["Folder A", "First", "Second"]);

  assert.equal(canDropNode(folderA, folderA, "inside"), false);
  assert.equal(canDropNode(folderA, folderB, "inside"), false);
  assert.equal(moveTreeNode(root, folderA, folderB, "inside"), false);
  assert.equal(canDropNode(root.item[1], folderA, "inside"), true);

  assert.equal(moveTreeNodeToRoot(root, folderB), true);
  assert.deepEqual(names(root.item), ["Folder A", "First", "Second", "Folder B"]);
  assert.deepEqual(names(folderA.item), ["Inside A"]);
});

test("collection variables keep named rows and drop blank names", () => {
  const { normalizeCollectionVars } = createApp();
  const result = normalizeCollectionVars([
    { key: " baseUrl ", value: "https://api.example.com" },
    { key: "", value: "orphan" },
    { key: "token", value: "abc" },
    { key: "empty", value: "" },
  ]);
  assert.deepEqual(plain(result), [
    { key: "baseUrl", value: "https://api.example.com" },
    { key: "token", value: "abc" },
    { key: "empty", value: "" },
  ]);
  assert.deepEqual(plain(normalizeCollectionVars(null)), []);
});

test("saved examples copy the response and are deleted by id", () => {
  const { exampleList, createExample, deleteExample } = createApp();
  const item = { name: "Get user", request: {} };
  assert.deepEqual(plain(exampleList(item)), []);

  const result = {
    status: 200,
    statusText: "OK",
    timeMs: 42,
    headers: [["Content-Type", "application/json"]],
    body: '{"id":1}',
  };
  const first = createExample(item, result, "");
  assert.equal(first.name, "Example 1");
  assert.equal(first.status, 200);
  assert.equal(first.statusText, "OK");
  assert.equal(first.timeMs, 42);
  assert.deepEqual(plain(first.headers), [["Content-Type", "application/json"]]);
  assert.equal(first.body, '{"id":1}');

  const second = createExample(item, result, "Example 1");
  assert.equal(second.name, "Example 1 (2)");
  assert.equal(exampleList(item).length, 2);
  assert.notEqual(first.id, second.id);

  assert.equal(deleteExample(item, first.id), true);
  assert.deepEqual(plain(exampleList(item).map((example) => example.name)), ["Example 1 (2)"]);
  assert.equal(deleteExample(item, "missing"), false);
});

test("matrix checks use a number for status and text for body", () => {
  const { matrixCheck } = createApp();
  const ok = { status: 200, body: '{"name":"Ada"}', error: "" };

  assert.equal(matrixCheck("", ok), null);
  assert.deepEqual(plain(matrixCheck("200", ok)), { name: "Matrix: status 200", passed: true, error: null });

  const badStatus = matrixCheck("201", ok);
  assert.equal(badStatus.passed, false);
  assert.match(badStatus.error, /expected status 201 but got 200/);

  const bodyHit = matrixCheck("Ada", ok);
  assert.equal(bodyHit.passed, true);
  assert.equal(bodyHit.name, 'Matrix: body includes "Ada"');

  const bodyMiss = matrixCheck("Grace", ok);
  assert.equal(bodyMiss.passed, false);
  assert.match(bodyMiss.error, /Grace/);

  const errorResult = { status: null, body: "", error: "Connection refused" };
  assert.equal(matrixCheck("200", errorResult).passed, false);
  assert.match(matrixCheck("200", errorResult).error, /Connection refused/);
  assert.equal(matrixCheck("Ada", errorResult).passed, false);
});

test("runner cases carry the matrix cell for the dataset row", () => {
  const app = createApp();
  const { state, matrixForRun, matrixCellFor, runnerCases } = app;
  const folderRoot = sampleRoot();

  state.activeCollection = { id: "col1", raw: folderRoot };
  state.datasets = [{ id: "ds1", name: "Users", fields: ["name"], rows: [{ name: "Ada" }, { name: "Grace" }] }];
  state.matrices = [{
    id: "m1",
    name: "Checkout matrix",
    collectionId: "col1",
    datasetId: "ds1",
    cells: {
      "First::0": "200",
      "First::1": "Ada",
      "Folder A / Inside A::1": "Grace",
    },
  }];

  assert.equal(matrixForRun("col1", "ds1").id, "m1");
  assert.equal(matrixForRun("col1", "other"), null);
  assert.equal(matrixCellFor(state.matrices[0], { path: ["First"] }, 0), "200");
  assert.equal(matrixCellFor(state.matrices[0], { path: ["Folder A", "Inside A"] }, 1), "Grace");
  assert.equal(matrixCellFor(state.matrices[0], { path: ["Second"] }, 0), "");

  state.runnerDatasetMode = "same";
  state.runnerDatasetId = "ds1";
  state.runnerNodes = [
    { name: "First", path: ["First"], item: folderRoot.item[0] },
    { name: "Second", path: ["Second"], item: folderRoot.item[1] },
  ];
  state.runnerSelected = new Set([0, 1]);

  const cases = runnerCases();
  assert.equal(cases.length, 4);
  assert.equal(cases[0].node.name, "First");
  assert.equal(cases[0].rowNumber, 1);
  assert.equal(cases[0].datasetId, "ds1");
  assert.equal(cases[0].matrixCell, "200");
  assert.equal(cases[1].matrixCell, "Ada");
  assert.equal(cases[2].node.name, "Second");
  assert.equal(cases[2].matrixCell, "");
});

test("collection folder keys include nested folders", () => {
  const { collectFolderKeys } = createApp();
  assert.deepEqual(plain(collectFolderKeys(sampleRoot().item)), ["Folder A", "Folder A/Folder B"]);
  assert.deepEqual(plain(collectFolderKeys([{ name: "Only", request: {} }])), []);
});

test("request body params and headers become dataset fields", () => {
  const { datasetFieldsFromRequest } = createApp();
  const jsonRequest = {
    request: {
      method: "POST",
      body: { mode: "raw", raw: '{"name":"Ada","email":"ada@example.com"}' },
      header: [
        { key: "Content-Type", value: "application/json" },
        { key: "Authorization", value: "Bearer t" },
        { key: "", value: "skip" },
      ],
    },
  };
  const bodyOnly = datasetFieldsFromRequest(jsonRequest, false);
  assert.deepEqual(plain(bodyOnly.fields), ["name", "email"]);
  assert.deepEqual(plain(bodyOnly.rows), [{ name: "", email: "" }]);

  const withHeaders = datasetFieldsFromRequest(jsonRequest, true);
  assert.deepEqual(plain(withHeaders.fields), ["name", "email", "headers_Content-Type", "headers_Authorization"]);

  const formRequest = {
    request: {
      body: { mode: "urlencoded", urlencoded: [{ key: "user" }, { key: "pass" }] },
    },
  };
  assert.deepEqual(plain(datasetFieldsFromRequest(formRequest, false).fields), ["user", "pass"]);

  const formDataRequest = {
    request: {
      body: { mode: "formdata", formdata: [{ key: "title" }, { key: "file", type: "file" }] },
    },
  };
  assert.deepEqual(plain(datasetFieldsFromRequest(formDataRequest, false).fields), ["title", "file"]);

  const rawText = { request: { body: { mode: "raw", raw: "plain text" } } };
  assert.deepEqual(plain(datasetFieldsFromRequest(rawText, false).fields), ["body"]);

  const kept = datasetFieldsFromRequest(jsonRequest, true, [
    { name: "Grace", email: "grace@example.com" },
  ]);
  assert.deepEqual(plain(kept.rows), [{ name: "Grace", email: "grace@example.com", "headers_Content-Type": "", "headers_Authorization": "" }]);
});

test("private-network access is an explicit browser-local opt-in", () => {
  const { privateNetworkTargetsAllowed, savePrivateNetworkTargetsAllowed } = createApp();
  assert.equal(privateNetworkTargetsAllowed(), false);
  savePrivateNetworkTargetsAllowed(true);
  assert.equal(privateNetworkTargetsAllowed(), true);
});

test("dataset row fields replace request body values during a run", () => {
  const { buildRequest } = createApp();
  const jsonItem = {
    request: {
      method: "POST",
      url: "http://a.test/people",
      header: [
        { key: "Content-Type", value: "application/json" },
        { key: "Authorization", value: "Bearer old" },
      ],
      body: { mode: "raw", raw: '{"name":"Ada","age":30,"active":true}' },
    },
  };
  const rowVars = {
    name: "Grace",
    age: "31",
    active: "false",
    "headers_Authorization": "Bearer new",
  };
  const builtJson = buildRequest(jsonItem, { ...rowVars }, { rowVars });
  assert.deepEqual(JSON.parse(builtJson.body), { name: "Grace", age: 31, active: false });
  assert.equal(builtJson.headers.Authorization, "Bearer new");
  assert.equal(builtJson.headers["Content-Type"], "application/json");

  const arrayItem = {
    request: {
      method: "POST",
      url: "http://a.test/people",
      body: { mode: "raw", raw: '[{"name":"Ada"},{"name":"Alan"}]' },
    },
  };
  const builtArray = buildRequest(arrayItem, {}, { rowVars });
  assert.deepEqual(JSON.parse(builtArray.body), [{ name: "Grace" }, { name: "Grace" }]);

  const formItem = {
    request: {
      method: "POST",
      url: "http://a.test/form",
      body: {
        mode: "urlencoded",
        urlencoded: [
          { key: "user", value: "ada" },
          { key: "pass", value: "old" },
        ],
      },
    },
  };
  const builtForm = buildRequest(formItem, {}, { rowVars: { user: "grace", pass: "secret" } });
  assert.equal(builtForm.body, "user=grace&pass=secret");

  const formDataItem = {
    request: {
      method: "POST",
      url: "http://a.test/form",
      body: { mode: "formdata", formdata: [{ key: "title", value: "old" }] },
    },
  };
  const builtFormData = buildRequest(formDataItem, {}, { rowVars: { title: "new" } });
  assert.deepEqual(plain(builtFormData.formData), [{ key: "title", type: "text", value: "new" }]);

  const textItem = {
    request: {
      method: "POST",
      url: "http://a.test/text",
      body: { mode: "raw", raw: "plain old" },
    },
  };
  const builtText = buildRequest(textItem, {}, { rowVars: { body: "plain new" } });
  assert.equal(builtText.body, "plain new");
});

test("dataset headers_{key} replaces the request header with that key", () => {
  const { applyDatasetHeaders } = createApp();
  const headers = { Authorization: "Bearer old", "X-Trace": "keep", "Content-Type": "application/json" };
  applyDatasetHeaders(headers, {
    headers_authorization: "Bearer new",
    "headers_X-Trace": "",
    headers_Missing: "ignored",
    name: "Ada",
  });
  assert.equal(headers.Authorization, "Bearer new");
  assert.equal(headers["X-Trace"], "keep");
  assert.equal(headers["Content-Type"], "application/json");
  assert.equal(headers.Missing, undefined);
});

test("request links a dataset and each mode selects it automatically", () => {
  const app = createApp();
  const { state, requestDatasetId, runnerDatasetForNode, loadRunnerNodes, runnerCaseCount } = app;
  const root = {
    info: { name: "Demo" },
    item: [
      { name: "Linked", request: { method: "GET", url: "http://a.test/1", datasetId: "ds1" } },
      { name: "Plain", request: { method: "GET", url: "http://a.test/2" } },
    ],
  };
  state.activeCollection = { id: "col1", raw: root };
  state.datasets = [
    { id: "ds1", name: "Users", fields: ["name"], rows: [{ name: "Ada" }, { name: "Grace" }] },
    { id: "ds2", name: "Orders", fields: ["id"], rows: [{ id: "1" }] },
  ];
  assert.equal(requestDatasetId(root.item[0]), "ds1");
  assert.equal(requestDatasetId(root.item[1]), "");

  state.runnerNodes = root.item.map((item, index) => ({ item, name: item.name, path: [item.name] }));
  state.runnerSelected = new Set([0, 1]);
  state.runnerRepeats = new Map();
  state.runnerItemDatasets = new Map([[0, "ds1"]]);
  state.runnerDatasetMode = "each";
  assert.equal(runnerDatasetForNode(0).id, "ds1");
  assert.equal(runnerDatasetForNode(1), null);
  assert.equal(runnerCaseCount(), 3);

  state.runnerDatasetMode = "none";
  assert.equal(runnerDatasetForNode(0), null);

  state.runnerDatasetMode = "each";
  state.runnerCollection = { id: "col1", name: "Demo", raw: root };
  state.runnerFolder = null;
  loadRunnerNodes();
  assert.equal(state.runnerItemDatasets.get(0), "ds1");
  assert.equal(state.runnerItemDatasets.has(1), false);
  assert.equal(runnerDatasetForNode(0).id, "ds1");
});

test("script template uses current fields and loop count n", () => {
  const { datasetScriptTemplate, isLegacyDatasetScript } = createApp();
  const script = datasetScriptTemplate(["name", "email"], 2);
  assert.match(script, /n = 2/);
  assert.match(script, /for i in range\(n\):/);
  assert.match(script, /"name": ""/);
  assert.match(script, /"email": ""/);
  assert.match(script, /xeger\("\[A-Z\]\{3\}"\)/);

  const single = datasetScriptTemplate([], 0);
  assert.match(single, /n = 1/);
  assert.match(single, /"field1": ""/);

  assert.equal(isLegacyDatasetScript('return [\n  { name: "Ada" }\n];'), true);
  assert.equal(isLegacyDatasetScript("n = 1\nrows = []\n"), false);
});

test("rule generate updates an existing field and keeps other fields", () => {
  const { mergeRuleValues } = createApp();
  const rows = [
    { name: "Grace", email: "old@example.com" },
    { name: "Alan", email: "old2@example.com" },
  ];
  const updated = mergeRuleValues(["name", "email"], rows, "email", ["a@x.test", "b@x.test", "c@x.test"]);
  assert.deepEqual(plain(updated.fields), ["name", "email"]);
  assert.deepEqual(plain(updated.rows), [
    { name: "Grace", email: "a@x.test" },
    { name: "Alan", email: "b@x.test" },
    { name: "", email: "c@x.test" },
  ]);

  const added = mergeRuleValues(["name"], [{ name: "Ada" }], "phone", ["+1-555-0100"]);
  assert.deepEqual(plain(added.fields), ["name", "phone"]);
  assert.deepEqual(plain(added.rows), [{ name: "Ada", phone: "+1-555-0100" }]);
});

test("exported HTML report has expand and collapse for every request", () => {
  const { buildReportHtml } = createApp();
  const results = [
    {
      name: "Login", path: ["Auth", "Login"], method: "POST", url: "http://a.test/login",
      status: 200, statusText: "OK", timeMs: 12, size: 20,
      request: { headers: { "Content-Type": "application/json" }, body: '{"user":"ada"}' },
      headers: [["Content-Type", "application/json"]],
      body: '{"token":"abc"}', logs: ["log line"],
      tests: [{ name: "status is 200", passed: true }],
    },
    {
      name: "Ping", path: ["Ping"], method: "GET", url: "http://a.test/ping",
      status: 500, statusText: "Error", timeMs: 4, size: 2,
      request: { headers: {} }, headers: [], body: "no", logs: [],
      tests: [{ name: "ok", passed: false, error: "bad status" }],
    },
  ];
  const html = buildReportHtml(results, new Date(0));
  assert.equal((html.match(/<details class="req" open>/g) || []).length, 2);
  assert.match(html, /Expand all/);
  assert.match(html, /Collapse all/);
  assert.match(html, /function setAllReports/);
  assert.match(html, /setAllReports\(true\)/);
  assert.match(html, /setAllReports\(false\)/);
  assert.match(html, /http:\/\/a\.test\/login/);
  assert.match(html, /http:\/\/a\.test\/ping/);
  assert.match(html, /\{&quot;user&quot;:&quot;ada&quot;\}/);
  assert.match(html, /Content-Type/);
  assert.match(html, /Response headers/);
  assert.match(html, /Response body/);
  assert.match(html, /log line/);
  assert.match(html, /bad status/);
});
