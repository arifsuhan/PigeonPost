import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(root, "static", "app.js"), "utf8");

const VAR = { colVar: "v1" };

const CASES = [
  {
    name: "raw",
    input: { mode: "raw", raw: '{"v":"{{colVar}}"}', options: { raw: { language: "xml" } } },
    expected: { mode: "raw", raw: '{"v":"v1"}', options: { raw: { language: "xml" } } },
  },
  {
    name: "urlencoded",
    input: {
      mode: "urlencoded",
      urlencoded: [
        { key: "first", value: "one {{colVar}}" },
        { key: "skip", value: "no", disabled: true },
      ],
    },
    expected: {
      mode: "urlencoded",
      urlencoded: [
        { key: "first", value: "one v1" },
        { key: "skip", value: "no", disabled: true },
      ],
    },
  },
  {
    name: "form-data",
    input: {
      mode: "formdata",
      formdata: [
        { key: "field", type: "text", value: "val {{colVar}}" },
        {
          key: "upload",
          type: "file",
          src: "hello.txt",
          fileName: "hello.txt",
          contentType: "text/plain",
          data: "aGVsbG8=",
        },
        { key: "off", type: "text", value: "x", disabled: true },
      ],
    },
    expected: {
      mode: "formdata",
      formdata: [
        { key: "field", type: "text", value: "val v1" },
        {
          key: "upload",
          type: "file",
          src: "hello.txt",
          fileName: "hello.txt",
          contentType: "text/plain",
          data: "aGVsbG8=",
        },
        { key: "off", type: "text", value: "x", disabled: true },
      ],
    },
  },
  {
    name: "binary",
    input: {
      mode: "file",
      file: {
        fileName: "data.bin",
        contentType: "application/octet-stream",
        data: "ABEi",
      },
    },
    expected: {
      mode: "file",
      file: {
        fileName: "data.bin",
        contentType: "application/octet-stream",
        data: "ABEi",
      },
    },
  },
];

/* Load static/app.js in a small VM context. Only the history code runs;
   DOM and network calls are replaced with tiny stubs. */
function createApp() {
  const context = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    document: {
      addEventListener() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
    },
  });
  vm.runInContext(source, context, { filename: "static/app.js" });
  vm.runInContext(`
    globalThis.__mp = { state, resolveBodyForHistory, recordHistory, openHistoryEntry };
    api = async (path, options = {}) => globalThis.__stubApi(path, options);
    saveCollection = async () => true;
    renderTree = () => {};
    hideModal = () => {};
    toast = () => {};
    setRequestFilter = () => {};
    openTab = async (item) => { state.selected = item; };
  `, context);
  return context;
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

async function copyCase(context, itemCase, { collectionExists }) {
  const { state, resolveBodyForHistory, recordHistory, openHistoryEntry } = context.__mp;
  let postedEntry = null;

  context.__stubApi = async (url, options = {}) => {
    if (url === "/api/history" && options.method === "POST") {
      postedEntry = { id: "h1", ...JSON.parse(options.body) };
      return postedEntry;
    }
    if (url.startsWith("/api/collections/")) {
      if (collectionExists) return { info: { name: "Original" }, item: [] };
      throw new Error("Collection not found");
    }
    throw new Error(`Unexpected API call: ${url}`);
  };

  state.activeCollection = {
    id: "empty-col",
    name: "Empty",
    raw: { info: { name: "Empty" }, item: [] },
  };
  state.collectionCache = {};
  state.history = [];
  state.runtimeVars = {};
  state.tabs = [];
  state.activeTabId = null;

  const node = {
    name: `${itemCase.name} request`,
    path: [`${itemCase.name} request`],
    item: {
      name: `${itemCase.name} request`,
      request: {
        method: "POST",
        url: { raw: `http://example.test/${itemCase.name}` },
        body: itemCase.input,
        settings: { timeoutMs: 1200, followRedirects: false, verifySsl: false },
      },
    },
  };
  const resolved = resolveBodyForHistory(node.item.request.body, VAR);
  assert.deepEqual(plain(resolved), itemCase.expected);

  const result = {
    name: node.name,
    path: node.path,
    method: "POST",
    url: `http://example.test/${itemCase.name}`,
    status: 200,
    statusText: "OK",
    timeMs: 5,
    error: "",
    request: { headers: { "X-Test": "1" }, body: "preview" },
  };
  Object.defineProperty(result, "historyRequestBody", { value: resolved, enumerable: false });

  await recordHistory(node, result);
  assert.ok(postedEntry, "history entry was sent to the server");
  assert.deepEqual(plain(postedEntry.requestBody), itemCase.expected);
  assert.deepEqual(plain(postedEntry.settings), { timeoutMs: 1200, followRedirects: false, verifySsl: false, sendCookies: true });

  await openHistoryEntry(postedEntry);

  const copied = state.activeCollection.raw.item[0];
  assert.equal(copied.name, node.name);
  assert.equal(copied.request.method, "POST");
  assert.equal(copied.request.url.raw, `http://example.test/${itemCase.name}`);
  assert.deepEqual(plain(copied.request.body), itemCase.expected);
  assert.deepEqual(plain(copied.request.settings), { timeoutMs: 1200, followRedirects: false, verifySsl: false, sendCookies: true });
}

test("resolveBodyForHistory keeps every body type and resolves variables", () => {
  const context = createApp();
  for (const itemCase of CASES) {
    const resolved = context.__mp.resolveBodyForHistory(itemCase.input, VAR);
    assert.deepEqual(plain(resolved), itemCase.expected, itemCase.name);
  }
});

test("history copy keeps body type and fields when the collection is gone", async () => {
  for (const itemCase of CASES) {
    const context = createApp();
    await copyCase(context, itemCase, { collectionExists: false });
  }
});

test("history copy keeps body type and fields when the request is gone", async () => {
  for (const itemCase of CASES) {
    const context = createApp();
    await copyCase(context, itemCase, { collectionExists: true });
  }
});
