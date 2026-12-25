import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(root, "static", "app.js"), "utf8");

function createApp(withDom = false) {
  const elements = new Map();
  const context = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    Date,
    document: {
      addEventListener() {},
      querySelector(selector) {
        if (!withDom) return null;
        if (!elements.has(selector)) {
          elements.set(selector, {
            value: "",
            hidden: false,
            disabled: false,
            textContent: "",
            innerHTML: "",
            classList: { add() {}, remove() {}, toggle() {} },
          });
        }
        return elements.get(selector);
      },
      querySelectorAll() { return []; },
    },
  });
  vm.runInContext(source, context, { filename: "static/app.js" });
  vm.runInContext(`
    globalThis.__mp = {
      state, collectVarsFor, runnerVars, findFolderByNamePath,
      loadRunnerNodes, renderResultDetail, runnerCollection,
      runnerEnvironment, runnerCookieScopeId,
      startRun,
    };
  `, context);
  return Object.assign(context.__mp, { __context: context });
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function sampleCollection() {
  return {
    id: "c1",
    name: "Demo",
    raw: {
      info: { name: "Demo" },
      variable: [{ key: "base", value: "https://demo.test" }],
      item: [
        { name: "Top", request: { method: "GET", url: "https://demo.test/top" } },
        {
          name: "Users",
          item: [
            { name: "List", request: { method: "GET", url: "https://demo.test/users" } },
            {
              name: "Admin",
              item: [{ name: "Delete", request: { method: "DELETE", url: "https://demo.test/users/1" } }],
            },
          ],
        },
      ],
    },
  };
}

test("collectVarsFor uses the given collection and environment, not the active ones", () => {
  const { state, collectVarsFor } = createApp();
  const collection = sampleCollection();
  const env = { id: "e1", values: [{ key: "base", value: "https://env.test" }, { key: "token", value: "abc" }] };
  state.activeCollection = { id: "other", raw: { variable: [{ key: "base", value: "https://active.test" }] } };
  state.activeEnvId = "other-env";
  state.environments = [env];

  const vars = collectVarsFor(null, collection, env);
  assert.equal(vars.base, "https://env.test");
  assert.equal(vars.token, "abc");
  assert.equal(state.activeCollection.raw.variable[0].value, "https://active.test");

  const rowVars = { token: "row-value" };
  assert.equal(collectVarsFor(rowVars, collection, env).token, "row-value");
});

test("runner scope helpers resolve the picked collection, environment and cookie jar", () => {
  const { state, runnerCollection, runnerEnvironment, runnerCookieScopeId, runnerVars } = createApp();
  const collection = sampleCollection();
  const env = { id: "env-2", values: [{ key: "token", value: "run-token" }] };
  state.collections = [{ id: "c1", name: "Demo", requestCount: 3 }];
  state.environments = [env];
  state.activeCollection = collection;
  state.activeEnvId = "";
  state.runnerCollection = collection;
  state.runnerEnvId = env.id;

  assert.equal(runnerCollection().id, "c1");
  assert.equal(runnerEnvironment(), env);
  assert.equal(runnerCookieScopeId(), "env-2");
  assert.equal(runnerVars().base, "https://demo.test");
  assert.equal(runnerVars().token, "run-token");

  state.runnerEnvId = "";
  assert.equal(runnerEnvironment(), null);
  assert.equal(runnerCookieScopeId(), "__global__");
});

test("loadRunnerNodes limits requests to the chosen folder and restores the full list", () => {
  const { state, findFolderByNamePath, loadRunnerNodes } = createApp();
  const collection = sampleCollection();
  state.collections = [{ id: "c1", name: "Demo", requestCount: 3 }];
  state.runnerCollection = collection;
  state.runnerEnvId = "";

  const folder = findFolderByNamePath(collection.raw.item, ["Users"]);
  assert.equal(folder.name, "Users");
  assert.equal(findFolderByNamePath(collection.raw.item, ["Users", "Admin"]).name, "Admin");
  assert.equal(findFolderByNamePath(collection.raw.item, ["Missing"]), null);

  state.runnerFolder = { namePath: ["Users"], label: "Users" };
  loadRunnerNodes();
  assert.deepEqual(plain(state.runnerNodes.map((node) => node.name)), ["List", "Delete"]);
  assert.deepEqual(plain(state.runnerNodes[0].path), ["Users", "List"]);
  assert.deepEqual(plain(state.runnerNodes[1].path), ["Users", "Admin", "Delete"]);
  assert.equal(state.runnerSelected.size, 2);

  state.runnerFolder = null;
  loadRunnerNodes();
  assert.deepEqual(plain(state.runnerNodes.map((node) => node.name)), ["Top", "List", "Delete"]);
});

test("result view selects which expanded detail blocks are rendered", () => {
  const { renderResultDetail } = createApp();
  const result = {
    name: "List",
    path: ["Users", "List"],
    method: "GET",
    url: "https://demo.test/users",
    status: 200,
    statusText: "OK",
    timeMs: 12,
    size: 4,
    body: '{"ok":true}',
    tests: [{ name: "is ok", passed: true, error: null }],
    logs: ["hello"],
    headers: [["Content-Type", "application/json"]],
    request: { method: "GET", url: "https://demo.test/users", headers: { Accept: "application/json" }, body: "" },
  };

  const all = renderResultDetail(result, "all");
  assert.match(all, /Test results/);
  assert.match(all, /Request<\/h4>/);
  assert.match(all, /Response headers/);
  assert.match(all, /Logs/);
  assert.match(all, /Response body/);
  assert.match(all, /Content-Type/);

  const response = renderResultDetail(result, "response");
  assert.match(response, /Response body/);
  assert.doesNotMatch(response, /Test results/);
  assert.doesNotMatch(response, /Response headers/);
  assert.doesNotMatch(response, /Accept/);

  const noHeaders = renderResultDetail(result, "no-headers");
  assert.match(noHeaders, /Test results/);
  assert.match(noHeaders, /Response body/);
  assert.doesNotMatch(noHeaders, /Response headers/);
  assert.doesNotMatch(noHeaders, /Content-Type/);
  assert.doesNotMatch(noHeaders, /Accept/);
});

test("stopping during a request skips the next inter-request delay", async () => {
  const app = createApp(true);
  const { state, __context: context, startRun } = app;
  let delayWaits = 0;
  let executed = 0;
  Object.assign(context, {
    runnerDelayMs: () => 5000,
    waitRunnerDelay: async () => { delayWaits += 1; },
    runnerCollection: () => null,
    runnerEnvironment: () => null,
    runnerCookieScopeId: () => "global",
    runnerSecrets: () => [],
    executeNode: async (node) => {
      executed += 1;
      state.runnerStop = true;
      return { name: node.name, tests: [], error: null };
    },
    showRunnerStart() {},
    appendRunnerRow() {},
    showRunnerResult() {},
    setRunnerProgress() {},
    recordHistory: async () => {},
    saveRunReport: async () => {},
    summarize: () => ({ passed: 0, failed: 0 }),
    loadCookies() {},
    renderResult() {},
  });

  await startRun([
    { node: { name: "First" }, rowVars: {} },
    { node: { name: "Second" }, rowVars: {} },
  ]);

  assert.equal(executed, 1);
  assert.equal(delayWaits, 0);
  assert.equal(state.runResults.length, 1);
});
