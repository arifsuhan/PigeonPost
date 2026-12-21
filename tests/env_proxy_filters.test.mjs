import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(root, "static", "app.js"), "utf8");

function jsonResponse(status, data) {
  return {
    ok: status < 400,
    status,
    json: async () => data,
  };
}

/* Create an app instance with fake API handlers for script execution and settings. */
function createApp(handlers = {}) {
  const calls = [];
  const fetch = async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ url, body });
    const handler = handlers[url];
    if (handler) {
      if (typeof handler !== "function") return jsonResponse(200, handler);
      const out = await handler(body, calls);
      return jsonResponse(out?.status || 200, out?.data ?? out ?? {});
    }
    return jsonResponse(404, { error: `No fake handler for ${url}` });
  };
  const context = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date,
    fetch,
    document: {
      addEventListener() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
    },
  });
  vm.runInContext(source, context, { filename: "static/app.js" });
  vm.runInContext(`
    globalThis.__mp = {
      state, executeNode, collectVars, applyEnvironmentOps,
      proxyFilteredCaptures, proxyCaptureMatchesFilters, proxyFiltersActive,
      proxyStatusBucket,
    };
  `, context);
  return { ...context.__mp, calls };
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

test("pre-request and test scripts save pm.environment changes to the active environment", async () => {
  const app = createApp({
    "/api/execute": {
      status: 200,
      statusText: "OK",
      headers: [["Content-Type", "application/json"]],
      body: '{"id":"u-9"}',
      timeMs: 5,
      size: 12,
    },
    "/api/environments": (body) => ({
      id: body.id || "env-auto",
      name: body.name,
      values: body.values,
    }),
  });
  const item = {
    name: "Users",
    event: [
      { listen: "prerequest", script: { type: "text/javascript", exec: ['pm.environment.set("pre", "one");'] } },
      {
        listen: "test",
        script: {
          type: "text/javascript",
          exec: [
            'pm.environment.set("userId", pm.response.json().id);',
            'pm.test("pre value is visible in tests", () => pm.expect(pm.environment.get("pre")).to.equal("one"));',
          ],
        },
      },
    ],
    request: { method: "GET", url: "{{baseUrl}}/users" },
  };
  app.state.activeCollection = {
    id: "c1",
    name: "Demo",
    raw: { info: { name: "Demo" }, variable: [], item: [item] },
  };
  app.state.environments = [
    { id: "env1", name: "Dev", values: [{ key: "baseUrl", value: "https://api.test", enabled: true }] },
  ];
  app.state.activeEnvId = "env1";
  app.state.runtimeVars = {};

  const result = await app.executeNode({ item, name: "Users", path: ["Users"] });
  assert.equal(result.tests.some((entry) => !entry.passed), false);

  const saves = app.calls.filter((call) => call.url === "/api/environments");
  assert.equal(saves.length, 1);
  assert.equal(saves[0].body.id, "env1");
  assert.deepEqual(
    plain(saves[0].body.values).map((entry) => [entry.key, entry.value]),
    [["baseUrl", "https://api.test"], ["pre", "one"], ["userId", "u-9"]],
  );
  assert.equal(app.collectVars().pre, "one");
  assert.equal(app.collectVars().userId, "u-9");
});

test("pm.environment.set creates an environment when none is selected", async () => {
  const app = createApp({
    "/api/execute": {
      status: 200,
      statusText: "OK",
      headers: [["Content-Type", "application/json"]],
      body: "{}",
      timeMs: 2,
      size: 2,
    },
    "/api/environments": (body) => ({
      id: body.id || "env-new",
      name: body.name,
      values: body.values,
    }),
  });
  const item = {
    name: "Create env",
    event: [
      { listen: "prerequest", script: { type: "text/javascript", exec: ['pm.environment.set("token", "abc");'] } },
    ],
    request: { method: "GET", url: "https://api.test/" },
  };
  app.state.activeCollection = { id: "c1", name: "Demo", raw: { info: { name: "Demo" }, variable: [], item: [item] } };
  app.state.environments = [];
  app.state.activeEnvId = null;
  app.state.runtimeVars = {};

  await app.executeNode({ item, name: "Create env", path: ["Create env"] });
  assert.equal(app.state.activeEnvId, "env-new");
  assert.equal(app.state.environments.length, 1);
  assert.equal(app.state.environments[0].name, "Script environment");
  assert.deepEqual(plain(app.state.environments[0].values), [{ key: "token", value: "abc", enabled: true }]);
});

test("proxy search, method, status and flag filters narrow captured calls", () => {
  const { state, proxyFilteredCaptures, proxyCaptureMatchesFilters, proxyFiltersActive } = createApp();
  state.proxy.captures = [
    { id: "1", method: "GET", url: "https://api.test/users", status: 200, statusText: "OK", flags: {}, binary: false, truncated: false },
    { id: "2", method: "POST", url: "https://api.test/orders", status: 404, statusText: "Not Found", flags: { mock: true }, binary: false, truncated: false },
    { id: "3", method: "GET", url: "https://api.test/secret.bin", status: 200, statusText: "OK", flags: {}, binary: true, truncated: false },
    { id: "4", method: "DELETE", url: "https://api.test/users/9", status: 502, statusText: "Bad Gateway", error: "Aborted", flags: { aborted: true }, binary: false, truncated: false },
    { id: "5", method: "GET", url: "https://api.test/slow", status: null, statusText: "", flags: {}, binary: false, truncated: false },
  ];
  const set = (filters) => {
    state.proxy.search = filters.search || "";
    state.proxy.filterMethod = filters.filterMethod || "";
    state.proxy.filterStatus = filters.filterStatus || "";
    state.proxy.filterFlag = filters.filterFlag || "";
    return proxyFilteredCaptures().map((item) => item.id);
  };

  assert.deepEqual(set({}), ["1", "2", "3", "4", "5"]);
  assert.equal(proxyFiltersActive(), false);
  assert.deepEqual(set({ search: "orders" }), ["2"]);
  assert.equal(proxyFiltersActive(), true);
  assert.deepEqual(set({ search: "post mock" }), ["2"]);
  assert.deepEqual(set({ search: "404" }), ["2"]);
  assert.deepEqual(set({ search: "aborted" }), ["4"]);
  assert.deepEqual(set({ filterMethod: "GET" }), ["1", "3", "5"]);
  assert.deepEqual(set({ filterStatus: "4xx" }), ["2"]);
  assert.deepEqual(set({ filterStatus: "5xx" }), ["4"]);
  assert.deepEqual(set({ filterStatus: "error" }), ["4"]);
  assert.deepEqual(set({ filterStatus: "pending" }), ["5"]);
  assert.deepEqual(set({ filterFlag: "mock" }), ["2"]);
  assert.deepEqual(set({ filterFlag: "binary" }), ["3"]);
  assert.deepEqual(set({ filterFlag: "aborted" }), ["4"]);
  assert.deepEqual(set({ search: "users", filterMethod: "GET", filterStatus: "2xx" }), ["1"]);

  assert.equal(proxyCaptureMatchesFilters(state.proxy.captures[0], { filterMethod: "", filterStatus: "", filterFlag: "", search: "" }), true);
});
