import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(root, "static", "app.js"), "utf8");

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
    globalThis.__mp = { state, buildSnippet, buildCurl, buildCurlForRequest, buildRequest, requestSettings };
    collectVars = () => ({ baseUrl: "https://api.example.com", token: "secret", name: "Ada" });
  `, context);
  return context;
}

const RAW_ITEM = {
  name: "Create user",
  request: {
    method: "POST",
    url: "{{baseUrl}}/users?page=2",
    header: [
      { key: "Content-Type", value: "application/json" },
      { key: "X-Token", value: "{{token}}" },
    ],
    auth: { type: "bearer", bearer: [{ key: "token", value: "{{token}}" }] },
    body: { mode: "raw", raw: '{"name":"{{name}}"}' },
    settings: { timeoutMs: 5000, followRedirects: false, verifySsl: false },
  },
};

const FORMDATA_ITEM = {
  name: "Upload",
  request: {
    method: "POST",
    url: "{{baseUrl}}/users",
    header: [],
    body: {
      mode: "formdata",
      formdata: [
        { key: "name", type: "text", value: "Ada" },
        { key: "avatar", type: "file", src: "a.png", fileName: "a.png", contentType: "image/png", data: "" },
      ],
    },
  },
};

const BINARY_ITEM = {
  name: "Upload binary",
  request: {
    method: "PUT",
    url: "{{baseUrl}}/blob",
    header: [],
    body: {
      mode: "file",
      file: { fileName: "data.bin", contentType: "application/octet-stream", data: "ABEi" },
    },
  },
};

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

test("cURL, JavaScript and Python snippets include the request parts and settings", () => {
  const { buildSnippet } = createApp();

  const curl = buildSnippet(RAW_ITEM, "curl");
  assert.ok(curl.includes("curl --request POST"));
  assert.ok(curl.includes("https://api.example.com/users?page=2"));
  assert.ok(curl.includes("--max-time 5"));
  assert.ok(!curl.includes("--location"), "no --location when redirects are off");
  assert.ok(curl.includes("--insecure"), "no SSL check when verifySsl is off");
  assert.ok(curl.includes("Authorization: Bearer secret"));
  assert.ok(curl.includes("X-Token: secret"));
  assert.ok(curl.includes('{"name":"Ada"}'));

  const js = buildSnippet(RAW_ITEM, "js");
  assert.ok(js.includes('fetch("https://api.example.com/users?page=2"'));
  assert.ok(js.includes('method: "POST"'));
  assert.ok(js.includes('"Authorization": "Bearer secret"'));
  assert.ok(js.includes('"X-Token": "secret"'));
  assert.ok(js.includes(`body: ${JSON.stringify('{"name":"Ada"}')}`));

  const py = buildSnippet(RAW_ITEM, "python");
  assert.ok(py.includes("import requests"));
  assert.ok(py.includes('url = "https://api.example.com/users?page=2"'));
  assert.ok(py.includes('requests.request("POST", url'));
  assert.ok(py.includes('"Authorization": "Bearer secret",'));
  assert.ok(py.includes(`data=${JSON.stringify('{"name":"Ada"}')}`));
});

test("snippets cover form-data fields and files", () => {
  const { buildSnippet } = createApp();

  const curl = buildSnippet(FORMDATA_ITEM, "curl");
  assert.ok(curl.includes("--location"), "redirects follow by default");
  assert.ok(curl.includes("--max-time 30"));
  assert.ok(!curl.includes("--insecure"), "SSL check is on by default");
  assert.ok(curl.includes("--form 'name=Ada'"));
  assert.ok(curl.includes("--form 'avatar=@a.png'"));

  const js = buildSnippet(FORMDATA_ITEM, "js");
  assert.ok(js.includes('formData.append("name", "Ada")'));
  assert.ok(js.includes('formData.append("avatar", fileBlob, "a.png")'));
  assert.ok(js.includes("body: formData"));

  const py = buildSnippet(FORMDATA_ITEM, "python");
  assert.ok(py.includes('"name": "Ada",'));
  assert.ok(py.includes('open("a.png", "rb")'));
  assert.ok(py.includes("files=files"));
});

test("snippets cover binary file bodies", () => {
  const { buildSnippet } = createApp();

  const curl = buildSnippet(BINARY_ITEM, "curl");
  assert.ok(curl.includes("--data-binary '@data.bin'"));
  assert.ok(curl.includes("Content-Type: application/octet-stream"));

  const js = buildSnippet(BINARY_ITEM, "js");
  assert.ok(js.includes("Binary file: data.bin"));
  assert.ok(js.includes("body: fileBytes"));

  const py = buildSnippet(BINARY_ITEM, "python");
  assert.ok(py.includes('open("data.bin", "rb")'));
});

test("request settings use defaults when missing and keep saved values", () => {
  const { requestSettings, buildCurlForRequest, buildRequest, state } = createApp().__mp;
  assert.deepEqual(plain(requestSettings({})), { timeoutMs: 30000, followRedirects: true, verifySsl: true, sendCookies: true });
  assert.deepEqual(
    plain(requestSettings({ request: { settings: { timeoutMs: 1200, followRedirects: false, verifySsl: false, sendCookies: false } } })),
    { timeoutMs: 1200, followRedirects: false, verifySsl: false, sendCookies: false },
  );
  assert.deepEqual(
    plain(requestSettings({ request: { settings: { timeoutMs: 10, followRedirects: "no", verifySsl: 0, sendCookies: 0 } } })),
    { timeoutMs: 30000, followRedirects: true, verifySsl: true, sendCookies: true },
  );

  state.activeCollection = {
    raw: { variable: [{ key: "baseUrl", value: "https://api.example.com" }], item: [] },
  };
  state.collectionCache = {};
  state.runtimeVars = {};
  const built = buildRequest(RAW_ITEM, { baseUrl: "https://api.example.com", token: "secret", name: "Ada" });
  assert.deepEqual(plain(built.settings), { timeoutMs: 5000, followRedirects: false, verifySsl: false, sendCookies: true });
  const curl = buildCurlForRequest(built);
  assert.ok(curl.includes("--max-time 5"));
  assert.ok(!curl.includes("--location"));
  assert.ok(curl.includes("--insecure"));
});
