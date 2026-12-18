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

/* Create an app instance with a fake fetch that answers OAuth routes. */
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
      state, oauthFields, oauthFingerprint, oauthIsConfigured, oauthGrantType,
      oauthResolveAuth, applyAuth, buildRequest, buildSnippet,
      prepareRequestAuth, oauthEnsureToken, oauthRefreshToken, oauthClearToken,
      oauthStatusRequest, oauthCachedToken, rememberOAuthToken, executeNode,
      secretValuesFor, maskText, collectionExportPayload, collectVarsFor,
    };
  `, context);
  return { ...context.__mp, calls };
}

function flowAuth(extra = []) {
  return {
    type: "oauth2",
    oauth2: [
      { key: "grantType", value: "client_credentials" },
      { key: "accessTokenUrl", value: "https://auth.test/token" },
      { key: "clientId", value: "client-1" },
      { key: "clientSecret", value: "super-secret" },
      ...extra,
    ],
  };
}

function sampleItem(auth = flowAuth(), body = null) {
  const request = { method: "GET", url: "https://api.test/items", auth };
  if (body) request.body = body;
  return { name: "List items", request };
}

function sampleCollection(item) {
  return { id: "c1", name: "Demo", raw: { info: { name: "Demo" }, item: [item] } };
}

test("OAuth fingerprint ignores secret fields and changes with the config", () => {
  const { oauthFingerprint, oauthIsConfigured, oauthGrantType } = createApp();
  const a = flowAuth();
  const b = flowAuth([{ key: "clientSecret", value: "other-secret" }]);
  assert.equal(oauthFingerprint(a), oauthFingerprint(b));

  const c = flowAuth([{ key: "clientId", value: "client-2" }]);
  assert.notEqual(oauthFingerprint(a), oauthFingerprint(c));

  assert.equal(oauthGrantType(a), "client_credentials");
  assert.equal(oauthIsConfigured(a), true);

  const staticAuth = flowAuth([{ key: "accessToken", value: "manual-token" }]);
  assert.equal(oauthIsConfigured(staticAuth), false);
});

test("static OAuth access token is sent and resolves variables", () => {
  const { applyAuth, buildRequest, state } = createApp();
  const item = sampleItem({
    type: "oauth2",
    oauth2: [{ key: "accessToken", value: "{{tok}}" }],
  });
  state.activeCollection = sampleCollection(item);
  const req = buildRequest(item, { tok: "abc-123" }, { oauthToken: true });
  assert.equal(req.headers.Authorization, "Bearer abc-123");

  const headers = {};
  applyAuth({ type: "oauth2", oauth2: [{ key: "accessToken", value: "fixed-token" }] }, headers, {}, "https://x.test");
  assert.equal(headers.Authorization, "Bearer fixed-token");
});

test("flow token is fetched once, cached, and added to the request", async () => {
  const { state, prepareRequestAuth, buildRequest, calls } = createApp({
    "/api/oauth/ensure": { accessToken: "flow-token-1", tokenType: "Bearer", expiresAt: Math.floor(Date.now() / 1000) + 3600 },
  });
  const item = sampleItem();
  state.activeCollection = sampleCollection(item);
  state.activeEnvId = "env-1";

  await prepareRequestAuth(item.request.auth, null, {});
  const req = buildRequest(item, {}, { oauthToken: true });
  assert.equal(req.headers.Authorization, "Bearer flow-token-1");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/oauth/ensure");
  assert.equal(calls[0].body.scopeId, "env-1");

  await prepareRequestAuth(item.request.auth, null, {});
  assert.equal(calls.length, 1, "a valid cached token must not call ensure again");
});

test("expired cached token is fetched again and global scope is used without an environment", async () => {
  const { state, prepareRequestAuth, calls } = createApp({
    "/api/oauth/ensure": { accessToken: "short-token", tokenType: "Bearer", expiresAt: Math.floor(Date.now() / 1000) - 5 },
  });
  const item = sampleItem();
  state.activeCollection = sampleCollection(item);
  state.activeEnvId = null;

  await prepareRequestAuth(item.request.auth, null, {});
  await prepareRequestAuth(item.request.auth, null, {});
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.scopeId, "__global__");
});

test("missing sign-in gives a clear error", async () => {
  const { prepareRequestAuth } = createApp({
    "/api/oauth/ensure": () => ({ status: 401, data: { error: "Authorization required. Get a token first." } }),
  });
  await assert.rejects(
    () => prepareRequestAuth(flowAuth(), null, {}),
    /Open the Auth tab and press Authorize or Get token/,
  );
});

test("refresh exchanges the token and clear removes the cached token", async () => {
  let ensured = 0;
  const { state, prepareRequestAuth, oauthRefreshToken, oauthClearToken, buildRequest, calls } = createApp({
    "/api/oauth/ensure": () => ({ accessToken: ensured++ === 0 ? "old-token" : "new-token", tokenType: "Bearer", expiresAt: Math.floor(Date.now() / 1000) + 3600 }),
    "/api/oauth/refresh": { ok: true },
    "/api/oauth/clear": { ok: true },
  });
  const item = sampleItem();
  state.activeCollection = sampleCollection(item);

  await prepareRequestAuth(item.request.auth, null, {});
  assert.equal(buildRequest(item, {}, { oauthToken: true }).headers.Authorization, "Bearer old-token");

  await oauthRefreshToken(item.request.auth, null, {});
  assert.deepEqual(calls.map((c) => c.url), ["/api/oauth/ensure", "/api/oauth/refresh", "/api/oauth/ensure"]);
  assert.equal(buildRequest(item, {}, { oauthToken: true }).headers.Authorization, "Bearer new-token");

  await oauthClearToken(item.request.auth, null, {});
  assert.equal(state.oauthTokens.size, 0);
  assert.equal(calls[calls.length - 1].url, "/api/oauth/clear");
  assert.equal(buildRequest(item, {}, { oauthToken: true }).headers.Authorization, "Bearer <access-token>");
});

test("code snippets use a token placeholder with a comment for OAuth flows", () => {
  const { state, buildSnippet, buildRequest } = createApp();
  const item = sampleItem();
  state.activeCollection = sampleCollection(item);

  const curl = buildSnippet(item, "curl");
  assert.match(curl, /# Replace <access-token> with a real OAuth 2 access token\./);
  assert.match(curl, /Authorization: Bearer <access-token>/);

  const js = buildSnippet(item, "js");
  assert.match(js, /\/\/ Replace <access-token> with a real OAuth 2 access token\./);

  const py = buildSnippet(item, "python");
  assert.match(py, /# Replace <access-token> with a real OAuth 2 access token\./);

  assert.equal(buildRequest(item, {}, { oauthToken: true }).headers.Authorization, "Bearer <access-token>");
});

test("OAuth secrets and cached tokens are masked in reports and history text", () => {
  const { state, rememberOAuthToken, secretValuesFor, maskText } = createApp();
  const item = sampleItem(flowAuth([
    { key: "password", value: "user-password" },
  ]));
  state.activeCollection = sampleCollection(item);
  state.activeCollection.raw.auth = { type: "oauth2", oauth2: [{ key: "accessToken", value: "collection-token" }] };
  rememberOAuthToken(flowAuth(), { accessToken: "cached-token", expiresAt: 0 });

  const secrets = secretValuesFor(state.activeCollection, null);
  assert.ok(secrets.includes("super-secret"));
  assert.ok(secrets.includes("user-password"));
  assert.ok(secrets.includes("collection-token"));
  assert.ok(secrets.includes("cached-token"));

  const masked = maskText("Bearer cached-token secret=super-secret pass=user-password", secrets);
  assert.equal(masked, "Bearer [secret] secret=[secret] pass=[secret]");
});

test("executeNode adds the OAuth token header and stops when sign-in is missing", async () => {
  const auth = flowAuth();
  const item = sampleItem(auth);
  const executeResult = { status: 200, statusText: "OK", headers: [], body: "{}", timeMs: 3, size: 2 };
  const { state, executeNode, calls } = createApp({
    "/api/oauth/ensure": { accessToken: "live-token", tokenType: "Bearer", expiresAt: Math.floor(Date.now() / 1000) + 3600 },
    "/api/execute": executeResult,
  });
  state.activeCollection = sampleCollection(item);

  const result = await executeNode({ item, name: "List items" });
  const executeCall = calls.find((c) => c.url === "/api/execute");
  assert.equal(executeCall.body.headers.Authorization, "Bearer live-token");
  assert.equal(result.status, 200);
  assert.equal(result.error, null);

  const failing = createApp({
    "/api/oauth/ensure": () => ({ status: 401, data: { error: "Authorization required. Get a token first." } }),
    "/api/execute": executeResult,
  });
  failing.state.activeCollection = sampleCollection(item);
  const failed = await failing.executeNode({ item, name: "List items" });
  assert.equal(failed.status, null);
  assert.match(failed.error, /Open the Auth tab and press Authorize or Get token/);
  assert.equal(failing.calls.some((c) => c.url === "/api/execute"), false);
});

test("collection export clears OAuth client secret, password and access tokens", () => {
  const { collectionExportPayload } = createApp();
  const request = sampleItem(flowAuth([
    { key: "password", value: "user-password" },
    { key: "accessToken", value: "manual-token" },
  ]));
  const folder = {
    name: "Folder",
    auth: flowAuth(),
    item: [request],
  };
  const raw = {
    info: { name: "Demo" },
    auth: flowAuth(),
    variable: [{ key: "secretVar", value: "hidden", secret: true }],
    item: [folder],
  };
  const exported = collectionExportPayload("Demo", raw);
  const values = (auth) => Object.fromEntries((auth?.oauth2 || []).map((f) => [f.key, f.value]));

  const rootAuth = values(exported.auth);
  assert.equal(rootAuth.clientSecret, "");
  assert.equal(rootAuth.clientId, "client-1");
  assert.equal(rootAuth.accessTokenUrl, "https://auth.test/token");

  const folderAuth = values(exported.item[0].auth);
  assert.equal(folderAuth.clientSecret, "");

  const requestAuth = values(exported.item[0].item[0].request.auth);
  assert.equal(requestAuth.clientSecret, "");
  assert.equal(requestAuth.password, "");
  assert.equal(requestAuth.accessToken, "");

  assert.equal(exported.variable[0].value, "");

  // The live collection must stay unchanged.
  assert.equal(raw.item[0].item[0].request.auth.oauth2.find((f) => f.key === "clientSecret").value, "super-secret");
});
