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
    btoa,
    atob,
    document: {
      addEventListener() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
    },
  });
  vm.runInContext(source, context, { filename: "static/app.js" });
  vm.runInContext(`
    globalThis.__mp = {
      state, parseCurl, splitCurlCommands, buildRequest, buildCurl,
      buildCurlForRequest, itemFromSpec, curlScriptFor, requestSettings,
    };
    collectVars = () => ({ baseUrl: "https://api.example.com", token: "secret", name: "Ada" });
  `, context);
  return context;
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function headersOf(request) {
  return plain(Object.fromEntries(
    Object.entries(request.headers).map(([key, value]) => [key.toLowerCase(), value]),
  ));
}

test("parseCurl reads --json, -L, -k, -m, --compressed and option=value forms", () => {
  const { parseCurl } = createApp();
  const spec = parseCurl(
    "curl --json '{\"a\":1}' https://api.test/users -L -k -m 5 --compressed",
  );
  assert.equal(spec.method, "POST");
  assert.equal(spec.url, "https://api.test/users");
  assert.equal(spec.bodyMode, "raw");
  assert.equal(spec.body, '{"a":1}');
  const headers = Object.fromEntries(spec.headers.map((h) => [h.key.toLowerCase(), h.value]));
  assert.equal(headers["content-type"], "application/json");
  assert.equal(headers.accept, "application/json");
  assert.equal(headers["accept-encoding"], "gzip, deflate, br");
  assert.deepEqual(plain(spec.settings), { timeoutMs: 5000, followRedirects: true, verifySsl: false });

  const other = parseCurl(
    "curl --request=DELETE --url=https://api.test/y --header='X-A: 1' --data-raw='a=1' https://ignored.test/",
  );
  assert.equal(other.method, "DELETE");
  assert.equal(other.url, "https://api.test/y");
  assert.equal(other.body, "a=1");
  assert.deepEqual(plain(other.headers), [{ key: "X-A", value: "1" }]);
  assert.deepEqual(plain(other.settings), { timeoutMs: 30000, followRedirects: false, verifySsl: true });
});

test("parseCurl reads -u, --oauth2-bearer, -F, --form-string and --data-urlencode", () => {
  const { parseCurl } = createApp();

  const basic = parseCurl("curl -u ada:secret https://api.test/me");
  assert.match(basic.headers.find((h) => h.key === "Authorization").value, /^Basic /);
  assert.equal(
    basic.headers.find((h) => h.key === "Authorization").value,
    `Basic ${btoa("ada:secret")}`,
  );

  const bearer = parseCurl("curl --oauth2-bearer tok https://api.test/me");
  assert.equal(bearer.headers.find((h) => h.key === "Authorization").value, "Bearer tok");

  const form = parseCurl(
    "curl https://api.test/upload -F 'name=Ada' -F 'avatar=@a.png;type=image/png' --form-string 'x=@literal'",
  );
  assert.equal(form.method, "POST");
  assert.equal(form.bodyMode, "formdata");
  assert.equal(form.formdata.length, 3);
  assert.deepEqual(plain(form.formdata[0]), { key: "name", type: "text", value: "Ada" });
  assert.deepEqual(plain(form.formdata[1]), {
    key: "avatar",
    type: "file",
    src: "a.png",
    fileName: "a.png",
    contentType: "image/png",
  });
  assert.deepEqual(plain(form.formdata[2]), { key: "x", type: "text", value: "@literal" });

  const encoded = parseCurl("curl https://api.test/search --data-urlencode 'q=a b'");
  assert.equal(encoded.body, "q=a%20b");
  assert.equal(encoded.bodyMode, "raw");
});

test("parseCurl handles line continuations, quoted bodies and multiple data flags", () => {
  const { parseCurl } = createApp();
  const spec = parseCurl(`curl 'https://api.test/items' \\
  --header 'Content-Type: application/json' \\
  --header 'X-One: 1' \\
  -d '{"a":1}' \\
  -d '{"b":2}'`);
  assert.equal(spec.method, "POST");
  assert.equal(spec.url, "https://api.test/items");
  assert.equal(spec.body, '{"a":1}&{"b":2}');
  assert.equal(spec.headers.length, 2);

  const head = parseCurl("curl -I https://api.test/ping");
  assert.equal(head.method, "HEAD");
  assert.equal(head.bodyMode, "none");

  const missing = () => parseCurl("curl -X POST");
  assert.throws(missing, /No URL found/);
  const wrong = () => parseCurl("wget https://api.test/");
  assert.throws(wrong, /Command must start with curl/);
});

test("splitCurlCommands splits comments, semicolons, && and script files", () => {
  const { splitCurlCommands } = createApp();
  const script = `#!/usr/bin/env bash
# --- Users / List ---
curl --request GET \\
  --url 'https://a.test/x?y=1;z=2' \\
  --header 'X-A: one'

# --- Users / Create ---
curl --request POST --url 'https://b.test/y' --data-raw '{"a":1}'
`;
  const commands = splitCurlCommands(script);
  assert.equal(commands.length, 2);
  assert.match(commands[0], /^curl --request GET/);
  assert.match(commands[1], /^curl --request POST/);

  const inline = splitCurlCommands(
    "curl https://a.test/ -H 'X: a;b'; curl https://b.test/ && curl https://c.test/",
  );
  assert.equal(inline.length, 3);
  assert.equal(splitCurlCommands("not a curl command").length, 0);
});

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

const FORM_ITEM = {
  name: "Form",
  request: {
    method: "POST",
    url: "{{baseUrl}}/form",
    header: [],
    body: {
      mode: "formdata",
      formdata: [
        { key: "name", type: "text", value: "Ada" },
        { key: "note", type: "text", value: "a b" },
      ],
    },
  },
};

const URLENCODED_ITEM = {
  name: "Login",
  request: {
    method: "POST",
    url: "{{baseUrl}}/login",
    header: [],
    body: {
      mode: "urlencoded",
      urlencoded: [
        { key: "user", value: "Ada Lovelace" },
        { key: "note", value: "a&b" },
      ],
    },
  },
};

function roundTrip(item) {
  const { buildRequest, buildCurl, parseCurl, itemFromSpec } = createApp();
  const vars = { baseUrl: "https://api.example.com", token: "secret", name: "Ada" };
  const original = buildRequest(item, vars);
  const command = buildCurl(item);
  const importedItem = itemFromSpec(parseCurl(command));
  const imported = buildRequest(importedItem, vars);
  return { original, imported, importedItem };
}

function comparable(request) {
  return {
    method: request.method,
    url: request.url,
    headers: headersOf(request),
    bodyMode: request.bodyMode,
    body: request.body,
    settings: plain(request.settings),
  };
}

test("round-trip export and import keeps method, URL, headers, body and settings", () => {
  for (const item of [RAW_ITEM, FORM_ITEM, URLENCODED_ITEM]) {
    const { original, imported } = roundTrip(item);
    assert.deepEqual(comparable(imported), comparable(original), item.name);
  }
  const { importedItem } = roundTrip(RAW_ITEM);
  assert.equal(importedItem.request.settings.timeoutMs, 5000);
  assert.equal(importedItem.request.settings.followRedirects, false);
  assert.equal(importedItem.request.settings.verifySsl, false);
});

test("curlScriptFor writes one commented .sh with a runnable command per request", () => {
  const { curlScriptFor, splitCurlCommands, parseCurl } = createApp();
  const entries = [
    { item: RAW_ITEM, name: "Create user", path: ["Users", "Create user"] },
    { item: FORM_ITEM, name: "Form", path: ["Users", "Form"] },
  ];
  const script = curlScriptFor("Users", entries);
  assert.match(script, /^#!\/usr\/bin\/env bash\n# Users\n/);
  assert.ok(script.includes("# --- Users / Create user ---"));
  assert.ok(script.includes("# --- Users / Form ---"));
  const commands = splitCurlCommands(script);
  assert.equal(commands.length, 2);
  for (const command of commands) parseCurl(command);
});
