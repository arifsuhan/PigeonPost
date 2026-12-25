/* Mini Postman — client-side collection runner, pm shim, and reports. */
"use strict";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const HISTORY_LIMIT = 50;
const REPORT_LIMIT = 10;
const MERMAID_DEFAULT_SOURCE = [
  "sequenceDiagram",
  "    participant C as Client",
  "    participant API as API Gateway",
  "    participant DB as Database",
  "",
  "    C->>+API: GET /users/123",
  "    API->>+DB: SELECT * FROM users WHERE id = 123",
  "    DB-->>-API: User record (JSON)",
  "    API-->>-C: 200 OK (User payload)",
].join("\n");
const TEST_MATRIX_LAYOUT_KEY = "mp-testmatrix-layout";
const TEST_MATRIX_SAVED_KEY = "mp-testmatrix-saved";
const TEST_MATRIX_RULES_KEY = "mp-testmatrix-rules";
const SETTINGS_KEY = "mp-settings";
const SETTINGS_FEATURE_DEFS = [
  { id: "run", label: "Run collection", selectors: ["#runCollectionBtn", "#moreRunBtn"] },
  { id: "testdata", label: "Test data", selectors: ["#testDataBtn"] },
  { id: "testflow", label: "Test Flow", selectors: ["#testFlowBtn"] },
  { id: "testmatrix", label: "Test Matrix", selectors: ["#testMatrixBtn"] },
  { id: "history", label: "History", selectors: ["#historyBtn"] },
  { id: "diff", label: "Check Diff", selectors: ["#diffMoreBtn"] },
  { id: "proxy", label: "Proxy", selectors: ["#proxyBtn"] },
  { id: "export", label: "Export", selectors: ["#exportBtn"] },
  { id: "shortcuts", label: "Keyboard shortcuts", selectors: ["#shortcutsBtn"] },
  { id: "chat", label: "AI chat when no request is open", selectors: ["#chatPane"] },
];

function defaultSettings() {
  return {
    defaults: {
      responseTab: "body",
      responseView: "pretty",
      responseSide: "bottom",
    },
    features: {
      run: true, testdata: true, testflow: true, testmatrix: true, history: true,
      diff: true, proxy: true, export: true, shortcuts: true, chat: true,
    },
    llmUi: {
      source: "cloud",
      cloudProvider: "claude",
      localProvider: "ollama",
      localMode: "connect",
    },
    animation: {
      stepDelay: 900,
      replayDelay: 450,
      repeatDelay: 1400,
      playMode: "loop",
      flowSpeed: 0.6,
      boxSpeed: 1.6,
      line: true,
      box: true,
      text: true,
      activeColor: "#f59e0b",
      doneColor: "#3fb950",
      boxColor: "#38bdf8",
    },
    llm: {
      ollama: { baseUrl: "http://127.0.0.1:11434", cliCommand: "ollama serve", model: "", connected: false, models: [] },
      llamacpp: { baseUrl: "http://127.0.0.1:8080", cliCommand: "llama-server -m /models/model.gguf", model: "", connected: false, models: [] },
      claude: { baseUrl: "https://api.anthropic.com", apiKey: "", model: "claude-sonnet-4-5", connected: false, models: [] },
      gemini: { baseUrl: "https://generativelanguage.googleapis.com", apiKey: "", model: "gemini-2.5-flash", connected: false, models: [] },
    },
  };
}

function loadStoredSettings() {
  const base = defaultSettings();
  let stored = null;
  try {
    if (typeof localStorage !== "undefined") {
      stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "null");
    }
  } catch { stored = null; }
  const hasStored = !!stored && typeof stored === "object";
  if (hasStored) {
    const defaults = stored.defaults || {};
    if (["body", "headers", "tests", "logs"].includes(defaults.responseTab)) base.defaults.responseTab = defaults.responseTab;
    if (["pretty", "raw"].includes(defaults.responseView)) base.defaults.responseView = defaults.responseView;
    if (["bottom", "right"].includes(defaults.responseSide)) base.defaults.responseSide = defaults.responseSide;
    for (const def of SETTINGS_FEATURE_DEFS) {
      const value = stored.features?.[def.id];
      if (typeof value === "boolean") base.features[def.id] = value;
    }
    const ui = stored.llmUi || {};
    if (["cloud", "local"].includes(ui.source)) base.llmUi.source = ui.source;
    if (["claude", "gemini"].includes(ui.cloudProvider)) base.llmUi.cloudProvider = ui.cloudProvider;
    if (["ollama", "llamacpp"].includes(ui.localProvider)) base.llmUi.localProvider = ui.localProvider;
    if (["connect", "server"].includes(ui.localMode)) base.llmUi.localMode = ui.localMode;
    const anim = stored.animation || {};
    const animRange = (value, min, max, fallback, round) => {
      const num = Number(value);
      if (!Number.isFinite(num)) return fallback;
      const clamped = Math.min(max, Math.max(min, num));
      return round ? Math.round(clamped) : clamped;
    };
    base.animation.stepDelay = animRange(anim.stepDelay, 100, 10000, base.animation.stepDelay, true);
    base.animation.replayDelay = animRange(anim.replayDelay, 50, 5000, base.animation.replayDelay, true);
    base.animation.repeatDelay = animRange(anim.repeatDelay, 0, 10000, base.animation.repeatDelay, true);
    if (["once", "loop"].includes(anim.playMode)) base.animation.playMode = anim.playMode;
    base.animation.flowSpeed = animRange(anim.flowSpeed, 0.1, 5, base.animation.flowSpeed, false);
    base.animation.boxSpeed = animRange(anim.boxSpeed, 0.3, 8, base.animation.boxSpeed, false);
    for (const key of ["line", "box", "text"]) {
      if (typeof anim[key] === "boolean") base.animation[key] = anim[key];
    }
    for (const key of ["activeColor", "doneColor", "boxColor"]) {
      if (typeof anim[key] === "string" && /^#[0-9a-f]{6}$/i.test(anim[key])) base.animation[key] = anim[key];
    }
    for (const provider of Object.keys(base.llm)) {
      const saved = stored.llm?.[provider];
      if (!saved || typeof saved !== "object") continue;
      for (const key of Object.keys(base.llm[provider])) {
        if (key === "connected") {
          if (typeof saved.connected === "boolean") base.llm[provider].connected = saved.connected;
        } else if (key === "models") {
          if (Array.isArray(saved.models)) base.llm[provider].models = saved.models.map(String);
        } else if (typeof saved[key] === "string") {
          base.llm[provider][key] = saved[key];
        }
      }
    }
  }
  if (!hasStored) {
    try {
      if (typeof localStorage !== "undefined" && localStorage.getItem("mp-response-side") === "right") {
        base.defaults.responseSide = "right";
      }
    } catch { /* storage unavailable */ }
  }
  return base;
}

function saveSettings() {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
  } catch { /* storage unavailable */ }
}

/* ------------------------------------------------------------------ */
/* State                                                              */
/* ------------------------------------------------------------------ */
const state = {
  collections: [],        // summaries from /api/collections
  activeCollection: null, // { id, name, raw }
  environments: [],
  activeEnvId: null,
  selected: null,         // Postman request item
  runtimeVars: {},        // values set by scripts during a run
  lastResult: null,
  lastResultItem: null,       // request that lastResult belongs to
  runResults: [],
  editingEnvId: null,
  saveTimer: null,
  pendingSaveCol: null,    // collection waiting for the auto-save timer
  collapsedFolders: new Set(), // "folder/subfolder" keys
  requestMode: "manual",      // new-request modal tab
  moveRequest: null,          // request being moved to another folder
  requestFilter: "",          // sidebar text filter for the collection tree
  dragNode: null,             // tree request or folder being dragged
  dragPosition: null,         // "before" | "after" | "inside"
  history: [],                // recent sent requests, newest first
  reports: [],                // saved run report summaries
  reportView: null,           // saved run shown in the report window (null = live results)
  datasets: [],               // saved test datasets
  matrices: [],               // saved test matrices
  datasetDraft: null,
  datasetCollectionRaw: null, // raw collection linked to the open dataset
  datasetCollectionId: "",
  datasetSourceToken: 0,
  testData: {
    tabOpen: false,
    view: "request", // "request" | "tab"
  },
  flow: {
    tabOpen: false,
    view: "request", // "request" | "tab"
  },
  testMatrix: {
    tabOpen: false,
    view: "request", // "request" | "tab"
    layout: "side", // "side" | "bottom"
    source: MERMAID_DEFAULT_SOURCE,
    renderedSource: "",
    savedId: null,
    tableMode: "matrix", // "matrix" | "decision"
    tables: [],
    decisionSelection: null,
    ruleSettings: defaultTestMatrixRuleSettings(),
    zoom: 1,
    animate: false,
  },
  matrixDraft: null,
  matrixCollectionRaw: null,  // raw collection linked to the open matrix
  collectionCache: {},        // id -> raw collection (shared by tabs)
  runnerNodes: [],            // requests listed in the run window
  runnerSelected: new Set(),  // indexes of the ticked requests
  runnerRunning: false,
  runnerDone: false,          // the last run ended; the Run button closes the window
  runnerStop: false,          // Stop pressed: end the run after the current request
  runnerDelayCancel: null,    // wakes the wait between requests when Stop is pressed
  runnerLastCases: [],        // cases of the last run: { node, rowNumber, rowVars, repeatNumber }
  runnerDatasetMode: "none",  // "none" | "same" | "each"
  runnerDatasetId: "",        // dataset for "same" mode (empty = none)
  runnerRepeats: new Map(),   // node index -> times to run (default 1)
  runnerItemDatasets: new Map(), // node index -> dataset id for "each" mode
  runnerCollection: null,     // { id, name, raw } picked in the run window
  runnerEnvId: "",            // environment picked in the run window ("" = none)
  runnerFolder: null,         // folder scope picked from a folder's "..." menu
  runnerResultView: "all",    // expanded detail view: all | response | response-tests | no-headers
  tabs: [],                   // open requests: { id, collectionId, collectionName, item }
  activeTabId: null,
  tabSeq: 0,
  curlImportTarget: null,     // folder target for the next cURL import: { folderPath, label } | null
  scopeTarget: null,          // collection or folder being edited in scopeModal
  scopeTargetIsCollection: false, // show the collection variables rows
  scopeDraft: null,           // { auth, event, variable } draft for that scope
  settings: loadStoredSettings(),
  chat: { messages: [], running: false, controller: null },
  responseRaw: false,         // response Body shows the exact text
  responseSearch: "",         // response Body search text
  responseMatchIndex: 0,      // current search match
  responseMatches: 0,         // total search matches
  cookies: [],                // cookies for the active env scope
  oauthTokens: new Map(),     // fingerprint -> { accessToken, expiresAt, tokenType }
  codeLang: "curl",           // snippet language in the Code tab
  diffLeftRequest: null,      // request picked on the left side of Check Diff
  diffRightRequest: null,     // request picked on the right side of Check Diff
  diffLive: new Map(),        // request item -> live responses from "Run live"
  diffRunning: false,         // a "Run live" request is in progress
  diffManualLeft: "",         // pasted text on the left Check Diff side
  diffManualRight: "",        // pasted text on the right Check Diff side
  proxy: {
    running: false,
    host: "127.0.0.1",
    port: 8080,
    config: null,
    error: "",
    caReady: false,
    captures: [],
    captureLimit: 1000,
    droppedCaptures: 0,
    selected: new Set(),
    pending: [],
    knownPending: new Set(),
    pendingKey: "",
    pendingDraft: null,
    editorKey: "",
    detailId: null,
    detail: null,
    pollTimer: null,
    saving: false,
    tabOpen: false,
    view: "request", // "request" | "proxy" | "docked"
    search: "",
    filterMethod: "",
    filterStatus: "",
    filterFlag: "",
  },
};

/* ------------------------------------------------------------------ */
/* Utilities                                                          */
/* ------------------------------------------------------------------ */
function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function confirmRowRemoval(label) {
  return window.confirm(`Remove this ${label}? This cannot be undone.`);
}

/* Syntax highlighting -------------------------------------------------- */
const VAR_TOKEN = /(\{\{[^{}\n]*\}\})/g;

/* Escape text and colour every {{variable}} inside it. */
function highlightVars(text) {
  return String(text ?? "")
    .split(VAR_TOKEN)
    .map((part, index) => (index % 2
      ? `<span class="j-var">${esc(part)}</span>`
      : esc(part)))
    .join("");
}

function highlightJson(text) {
  const source = String(text ?? "");
  const token = /(\{\{[^{}\n]*\}\})|("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b|([{}\[\],])/g;
  let html = "";
  let last = 0;
  let match;
  while ((match = token.exec(source))) {
    html += esc(source.slice(last, match.index));
    if (match[1]) {
      html += `<span class="j-var">${esc(match[1])}</span>`;
    } else if (match[2]) {
      html += `<span class="${match[3] ? "j-key" : "j-str"}">${highlightVars(match[2])}</span>`;
      if (match[3]) html += `<span class="j-punc">${esc(match[3])}</span>`;
    } else if (match[4]) {
      html += `<span class="j-num">${esc(match[4])}</span>`;
    } else if (match[5]) {
      html += `<span class="j-bool">${esc(match[5])}</span>`;
    } else {
      html += `<span class="j-punc">${esc(match[6])}</span>`;
    }
    last = match.index + match[0].length;
  }
  return html + highlightVars(source.slice(last));
}

const SCRIPT_KEYWORDS = new Set([
  "const", "let", "var", "function", "return", "if", "else", "for", "while",
  "do", "switch", "case", "break", "continue", "new", "async", "await", "try",
  "catch", "finally", "throw", "typeof", "instanceof", "of", "in", "this",
  "true", "false", "null", "undefined",
]);

/* Colour a Tests or Pre-request script: comments, strings, keywords and {{variables}}. */
const MERMAID_KEYWORDS = new Set([
  "sequenceDiagram", "flowchart", "graph", "classDiagram", "stateDiagram", "stateDiagram-v2",
  "erDiagram", "gantt", "pie", "journey", "mindmap", "timeline", "gitGraph", "quadrantChart",
  "requirementDiagram", "C4Context", "architecture-beta", "block-beta", "participant", "actor",
  "as", "note", "loop", "alt", "else", "opt", "par", "and", "critical", "break", "rect",
  "activate", "deactivate", "autonumber", "title", "section", "end", "left", "right", "of",
  "over", "class", "state", "direction", "subgraph", "click", "style", "linkStyle", "classDef",
]);

/* Colour Mermaid syntax: comments, strings, arrows, keywords, numbers and {{variables}}. */
function highlightMermaid(text) {
  const source = String(text ?? "");
  const token = /(%%[^\n]*)|("(?:\\.|[^"\\])*")|(<<-->>|-->>|->>|-->|->|--x|-x|--\)|-\)|==>|-\.->|---|--|==)|(\{\{[^{}\n]*\}\})|\b([A-Za-z][\w-]*)\b|(\b\d+(?:\.\d+)?\b)/g;
  let html = "";
  let last = 0;
  let match;
  while ((match = token.exec(source))) {
    html += esc(source.slice(last, match.index));
    if (match[1]) {
      html += `<span class="j-com">${esc(match[1])}</span>`;
    } else if (match[2]) {
      html += `<span class="j-str">${highlightVars(match[2])}</span>`;
    } else if (match[3]) {
      html += `<span class="j-cmd">${esc(match[3])}</span>`;
    } else if (match[4]) {
      html += `<span class="j-var">${esc(match[4])}</span>`;
    } else if (match[5]) {
      const word = match[5];
      html += MERMAID_KEYWORDS.has(word)
        ? `<span class="j-kw">${esc(word)}</span>`
        : esc(word);
    } else if (match[6]) {
      html += `<span class="j-num">${esc(match[6])}</span>`;
    }
    last = match.index + match[0].length;
  }
  return html + esc(source.slice(last));
}

function highlightScript(text) {
  const source = String(text ?? "");
  let html = "";
  let i = 0;

  while (i < source.length) {
    const ch = source[i];
    const pair = source.slice(i, i + 2);

    if (pair === "//") {
      const end = source.indexOf("\n", i);
      const stop = end === -1 ? source.length : end;
      html += `<span class="j-com">${esc(source.slice(i, stop))}</span>`;
      i = stop;
      continue;
    }

    if (pair === "/*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end === -1 ? source.length : end + 2;
      html += `<span class="j-com">${esc(source.slice(i, stop))}</span>`;
      i = stop;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < source.length && source[j] !== ch) {
        if (source[j] === "\\") j += 1;
        j += 1;
      }
      const stop = j < source.length ? j + 1 : source.length;
      html += `<span class="j-str">${highlightVars(source.slice(i, stop))}</span>`;
      i = stop;
      continue;
    }

    if (pair === "{{") {
      const end = source.indexOf("}}", i + 2);
      const stop = end === -1 ? source.length : end + 2;
      html += `<span class="j-var">${esc(source.slice(i, stop))}</span>`;
      i = stop;
      continue;
    }

    if (/[0-9]/.test(ch)) {
      let j = i;
      while (j < source.length && /[\d.]/.test(source[j])) j += 1;
      html += `<span class="j-num">${esc(source.slice(i, j))}</span>`;
      i = j;
      continue;
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let j = i;
      while (j < source.length && /[\w$]/.test(source[j])) j += 1;
      const word = source.slice(i, j);
      let cls = "";
      if (SCRIPT_KEYWORDS.has(word)) cls = "j-kw";
      else if (source[j] === "(") cls = "j-fn";
      html += cls ? `<span class="${cls}">${esc(word)}</span>` : esc(word);
      i = j;
      continue;
    }

    if ("{}[](),;:.".includes(ch)) {
      html += `<span class="j-punc">${esc(ch)}</span>`;
      i += 1;
      continue;
    }

    html += esc(ch);
    i += 1;
  }

  return html;
}

function highlightCurl(text) {
  const source = String(text ?? "");
  let html = "";
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let j = i + 1;
      while (j < source.length && source[j] !== quote) {
        if (source[j] === "\\") j += 1;
        j += 1;
      }
      const end = j < source.length ? j + 1 : source.length;
      html += `<span class="j-str">${esc(source.slice(i, end))}</span>`;
      i = end;
      continue;
    }
    if (/\s/.test(ch)) { html += esc(ch); i += 1; continue; }
    let j = i;
    while (j < source.length && !/\s/.test(source[j])) j += 1;
    const word = source.slice(i, j);
    let cls = "";
    if (word === "curl") cls = "j-cmd";
    else if (/^https?:\/\//.test(word)) cls = "j-url";
    else if (word.startsWith("-")) cls = "j-flag";
    html += cls ? `<span class="${cls}">${esc(word)}</span>` : esc(word);
    i = j;
  }
  return html;
}

const STARTER_TESTS = `pm.test("Status is 2xx", () => {
  pm.expect(pm.response.code).to.be.within(200, 299);
});

pm.test("Responds within 2 seconds", () => {
  pm.expect(pm.response.responseTime).to.be.below(2000);
});

pm.test("Body is present", () => {
  pm.expect(pm.response.text().length).to.be.above(0);
});`;

function toast(message, isError = false) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.toggle("error", isError);
  el.hidden = false;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => { el.hidden = true; }, 3500);
}

function formatBytes(n) {
  if (!n) return "0 B";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function showModal(id) { $("#" + id).hidden = false; }
function hideModal(id) { $("#" + id).hidden = true; }

function isProxyStandalone() {
  return document.documentElement.classList.contains("proxy-standalone");
}

function isTestDataStandalone() {
  return document.documentElement.classList.contains("testdata-standalone");
}

function isFlowStandalone() {
  return document.documentElement.classList.contains("flow-standalone");
}

function isTestMatrixStandalone() {
  return document.documentElement.classList.contains("testmatrix-standalone");
}

function testDataModalOpen() {
  const panel = $("#testDataModal");
  return !!(panel && !panel.hidden && state.testData.tabOpen && state.testData.view === "tab");
}

function flowModalOpen() {
  const panel = $("#testFlowModal");
  return !!(panel && !panel.hidden && state.flow.tabOpen && state.flow.view === "tab");
}

function testMatrixModalOpen() {
  const panel = $("#testMatrixModal");
  return !!(panel && !panel.hidden && state.testMatrix.tabOpen && state.testMatrix.view === "tab");
}

/* Tool tabs placed inside the workspace, below the open-tabs strip. */
function isWorkspaceTabPanel(modal) {
  if (!modal || !modal.closest(".request-pane")) return false;
  return modal.id === "testDataModal" || modal.id === "testFlowModal" || modal.id === "testMatrixModal";
}

/* Close a modal from a user click. The run window stays open during a run. */
function closeModal(id) {
  if (id === "runnerModal" && state.runnerRunning) return;
  if (id === "proxyModal") {
    closeProxyTab();
    return;
  }
  if (id === "testDataModal") {
    closeTestDataTab();
    return;
  }
  if (id === "testFlowModal") {
    closeFlowTab();
    return;
  }
  if (id === "testMatrixModal") {
    closeTestMatrixTab();
    return;
  }
  hideModal(id);
}

/* True when any modal is open. Keyboard shortcuts stay off while it is. */
function anyModalOpen() {
  return $$(".modal").some((modal) => !modal.hidden && !isWorkspaceTabPanel(modal));
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

/* ------------------------------------------------------------------ */
/* Environments & variables                                           */
/* ------------------------------------------------------------------ */
function activeEnvironment() {
  return state.environments.find((env) => env.id === state.activeEnvId) || null;
}

function activeCookieScopeId() {
  return state.activeEnvId || "__global__";
}

async function loadCookies() {
  const scopeId = activeCookieScopeId();
  const label = $("#cookieScopeLabel");
  if (label) {
    const env = activeEnvironment();
    label.textContent = env ? `Environment: ${env.name}` : "Global (no environment)";
  }
  try {
    const data = await api(`/api/cookies?scopeId=${encodeURIComponent(scopeId)}`);
    state.cookies = Array.isArray(data.cookies) ? data.cookies : [];
  } catch (err) {
    state.cookies = [];
    toast(err.message, true);
  }
  renderCookies();
}

function renderCookies() {
  const list = $("#cookieJarList");
  if (!list) return;
  if (!state.cookies.length) {
    list.innerHTML = '<p class="empty">No cookies for this scope.</p>';
    return;
  }
  list.innerHTML = state.cookies.map((c) => {
    const meta = [c.domain || "", c.path || "/", c.secure ? "Secure" : "", c.httpOnly ? "HttpOnly" : ""]
      .filter(Boolean).join(" · ");
    const exp = (typeof c.expires === "number" && c.expires > 0)
      ? new Date(c.expires * 1000).toLocaleString()
      : "Session";
    return `<div class="cookie-row">
      <div class="cookie-row-main">
        <span class="cookie-name">${esc(c.name)}</span>
        <span class="cookie-value" title="${esc(c.value)}">${esc(c.value)}</span>
      </div>
      <div class="cookie-row-meta">
        <span>${esc(meta)}</span>
        <span>Expires: ${esc(exp)}</span>
      </div>
    </div>`;
  }).join("");
}

async function clearCookies() {
  const scopeId = activeCookieScopeId();
  if (!confirm("Clear all cookies for this scope?")) return;
  try {
    await api(`/api/cookies?scopeId=${encodeURIComponent(scopeId)}`, { method: "DELETE" });
    state.cookies = [];
    renderCookies();
    toast("Cookies cleared.");
  } catch (err) {
    toast(err.message, true);
  }
}

/* Variables for one request: collection, environment, dataset row, then runtime.
   A dataset row overrides the environment; scripts can still set runtime values.
   collectVarsFor lets the runner use a different collection/environment than the
   one currently selected in the main window. */
function collectVarsFor(rowVars = null, collection = null, env = null) {
  const vars = {};
  for (const v of collection?.raw?.variable || []) {
    if (v && v.key) vars[v.key] = v.value;
  }
  for (const v of env?.values || []) {
    if (v && v.key && v.enabled !== false) vars[v.key] = v.value;
  }
  if (rowVars) Object.assign(vars, rowVars);
  Object.assign(vars, state.runtimeVars);
  return vars;
}

function collectVars(rowVars = null) {
  return collectVarsFor(rowVars, state.activeCollection, activeEnvironment());
}

/* Collection / environment chosen inside the run window. */
function runnerCollection() {
  return state.runnerCollection || state.activeCollection || null;
}

function runnerEnvironment() {
  if (!state.runnerEnvId) return null;
  return state.environments.find((env) => env.id === state.runnerEnvId) || null;
}

function runnerVars(rowVars = null) {
  return collectVarsFor(rowVars, runnerCollection(), runnerEnvironment());
}

function runnerCookieScopeId() {
  return runnerEnvironment()?.id || "__global__";
}

const SECRET_MASK = "[secret]";

/* A variable is secret when it has secret: true, or Postman type "secret". */
function isSecretVar(entry) {
  return Boolean(entry && (entry.secret === true || entry.type === "secret"));
}

/* OAuth 2 secret fields (secret, password, token) on any scope or request. */
function collectOAuthSecrets(node, vars, out) {
  if (!node || typeof node !== "object") return;
  for (const auth of [node.auth, node.request?.auth]) {
    if (auth?.type !== "oauth2") continue;
    for (const key of ["clientSecret", "password", "accessToken"]) {
      const raw = String(authFieldValue(auth, "oauth2", key) ?? "");
      if (!raw || /^\{\{[^{}]+\}\}$/.test(raw)) continue;
      const resolved = resolveVars(raw, vars || {});
      if (raw.length >= 3) out.add(raw);
      if (resolved.length >= 3) out.add(resolved);
    }
  }
  for (const child of node.item || []) collectOAuthSecrets(child, vars, out);
}

/* Current values of secret variables, OAuth secrets and cached OAuth tokens. */
function secretValuesFor(collection = null, env = null) {
  const keys = new Set();
  for (const entry of collection?.raw?.variable || []) {
    if (entry?.key && isSecretVar(entry)) keys.add(entry.key);
  }
  for (const entry of env?.values || []) {
    if (entry?.key && entry.enabled !== false && isSecretVar(entry)) keys.add(entry.key);
  }
  const values = new Set();
  const vars = collectVarsFor(null, collection, env);
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(vars, key)) continue;
    const value = String(vars[key] ?? "");
    if (value.length >= 3) values.add(value);
  }
  if (collection?.raw) collectOAuthSecrets(collection.raw, vars, values);
  for (const token of state.oauthTokens?.values?.() || []) {
    if (token?.accessToken && String(token.accessToken).length >= 3) values.add(String(token.accessToken));
  }
  return [...values].sort((a, b) => b.length - a.length);
}

function secretValues() {
  return secretValuesFor(state.activeCollection, activeEnvironment());
}

function runnerSecrets() {
  return secretValuesFor(runnerCollection(), runnerEnvironment());
}

function maskText(text, secrets = secretValues()) {
  if (typeof text !== "string" || !text || !secrets.length) return text;
  let out = text;
  for (const secret of secrets) out = out.split(secret).join(SECRET_MASK);
  return out;
}

/* Deep copy with secret values replaced by the mask. */
function maskDeep(value, secrets = secretValues()) {
  if (!secrets.length || value === null || value === undefined) return value;
  if (typeof value === "string") return maskText(value, secrets);
  if (Array.isArray(value)) return value.map((item) => maskDeep(item, secrets));
  if (typeof value === "object") {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = maskDeep(item, secrets);
    return out;
  }
  return value;
}

function resolveVars(value, vars) {
  if (typeof value !== "string") return value;
  return value.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (match, name) => {
    const key = name.trim();
    return Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match;
  });
}

/* ------------------------------------------------------------------ */
/* Collection loading & tree                                          */
/* ------------------------------------------------------------------ */
async function loadCollections() {
  state.collections = await api("/api/collections");
  renderCollectionList();
}

function renderCollectionSelect() {
  const select = $("#collectionSelect");
  if (!select) return;
  select.innerHTML = '<option value="">No collection</option>';
  for (const col of state.collections) {
    const option = document.createElement("option");
    option.value = col.id;
    option.textContent = `${col.name} (${col.requestCount})`;
    select.appendChild(option);
  }
  select.value = state.activeCollection?.id || "";
}

function renderCollectionList() {
  renderCollectionSelect();
  const list = $("#collectionList");
  list.innerHTML = "";

  const col = state.activeCollection;
  if (!col) {
    const hint = document.createElement("p");
    hint.className = "empty";
    hint.textContent = "No collection selected. Pick one from the Collection dropdown above.";
    list.appendChild(hint);
    return;
  }

  const row = document.createElement("div");
  row.className = "collection-item active";

  const label = document.createElement("div");
  label.className = "collection-btn active";
  label.innerHTML =
    `<span class="collection-name">${esc(col.name)}</span>` +
    `<span class="count">${countRequests(col.raw?.item || [])}</span>`;

  const rename = document.createElement("button");
  rename.type = "button";
  rename.className = "collection-edit";
  rename.title = `Rename collection "${col.name}"`;
  rename.setAttribute("aria-label", `Rename collection ${col.name}`);
  rename.innerHTML = "&#9998;";
  rename.addEventListener("click", renameCollection);

  const del = document.createElement("button");
  del.type = "button";
  del.className = "collection-delete";
  del.title = `Delete collection "${col.name}"`;
  del.setAttribute("aria-label", `Delete collection ${col.name}`);
  del.innerHTML = "&#10005;";
  del.addEventListener("click", () => deleteCollection(col.id, col.name));

  const menu = buildItemMenu(`collection "${col.name}"`, [
    { label: "Run collection", run: () => openRunner() },
    { label: "Import cURL\u2026", run: () => openImportModal(null) },
    { label: "Export as cURL", run: () => exportCollectionCurl(col) },
    { label: "Rename collection", run: renameCollection },
    { label: "Delete collection", danger: true, run: () => deleteCollection(col.id, col.name) },
  ]);

  row.append(label, rename, del, menu);
  list.appendChild(row);
}

async function renameCollection() {
  const col = state.activeCollection;
  if (!col) return;
  const name = window.prompt("Rename collection", col.name);
  if (name === null) return;
  const next = name.trim();
  if (!next || next === col.name) return;
  const raw = col.raw || {};
  raw.info = raw.info || {};
  raw.info.name = next;
  try {
    await api(`/api/collections/${col.id}`, {
      method: "PUT",
      body: JSON.stringify({ collection: raw }),
    });
    col.name = next;
    state.tabs.forEach((tab) => {
      if (tab.collectionId === col.id) tab.collectionName = next;
    });
    await loadCollections();
    renderTabs();
    renderCollectionList();
    toast(`Renamed collection to "${next}"`);
  } catch (err) {
    toast(err.message, true);
  }
}

async function deleteCollection(id, name) {
  if (!window.confirm(`Delete collection "${name}"? This removes it from this app and cannot be undone.`)) return;
  try {
    await api(`/api/collections/${id}`, { method: "DELETE" });
    delete state.collectionCache[id];
    state.tabs = state.tabs.filter((tab) => tab.collectionId !== id);
    if (state.activeCollection?.id === id) {
      state.activeCollection = null;
      state.selected = null;
      state.activeTabId = null;
      setRequestFilter("");
      clearEditor();
      renderTree();
      renderTabs();
    } else {
      renderTabs();
    }
    await loadCollections();
    toast(`Deleted "${name}"`);
  } catch (err) {
    toast(err.message, true);
  }
}

async function collectionRaw(id) {
  if (id && state.collectionCache[id]) return state.collectionCache[id];
  const raw = await api(`/api/collections/${id}`);
  state.collectionCache[id] = raw;
  return raw;
}

async function selectCollection(id) {
  try {
    const raw = await collectionRaw(id);
    const summary = state.collections.find((c) => c.id === id);
    state.activeCollection = { id, name: summary?.name || raw.info?.name || "Collection", raw };
    state.selected = null;
    state.activeTabId = null;
    setRequestFilter("");
    renderCollectionList();
    renderTree();
    renderTabs();
    clearEditor();
    if (!state.saveTimer) setSaveStatus("", "");
  } catch (err) {
    toast(err.message, true);
  }
}

function setRequestFilter(value) {
  state.requestFilter = value;
  const input = $("#treeSearch");
  if (input) input.value = value;
}

function requestMatches(item, query) {
  return (item.name || "Request").toLowerCase().includes(query);
}

function folderHasMatch(folder, query) {
  return (folder.item || []).some((child) =>
    Array.isArray(child.item)
      ? folderHasMatch(child, query)
      : (child.request ? requestMatches(child, query) : false));
}

/* Path keys of every folder in the tree, in render order. */
function collectFolderKeys(items, path = [], out = []) {
  for (const item of items || []) {
    if (!Array.isArray(item.item)) continue;
    const next = [...path, item.name || "Folder"];
    out.push(next.join("/"));
    collectFolderKeys(item.item, next, out);
  }
  return out;
}

function renderTree() {
  const tree = $("#collectionTree");
  tree.innerHTML = "";
  const searchWrap = $("#treeSearchWrap");
  if (searchWrap) searchWrap.hidden = !state.activeCollection;
  if (!state.activeCollection) {
    tree.innerHTML = '<p class="empty">Import a collection, or create one with <b>+ Collection</b>.</p>';
    return;
  }

  const actions = document.createElement("div");
  actions.className = "tree-actions";

  const requestBtn = document.createElement("button");
  requestBtn.type = "button";
  requestBtn.className = "btn small ghost";
  requestBtn.textContent = "+ Request";
  requestBtn.title = "Create a request manually or from cURL";
  requestBtn.addEventListener("click", openRequestModal);

  const folderBtn = document.createElement("button");
  folderBtn.type = "button";
  folderBtn.className = "btn small ghost";
  folderBtn.textContent = "+ Folder";
  folderBtn.title = "Create a folder in this collection";
  folderBtn.addEventListener("click", () => createFolder(null));

  const settingsBtn = document.createElement("button");
  settingsBtn.type = "button";
  settingsBtn.className = "btn small ghost";
  settingsBtn.textContent = "Settings";
  settingsBtn.title = "Collection auth, variables and shared scripts";
  settingsBtn.addEventListener("click", () => openScopeSettings(
    state.activeCollection.raw, `Collection: ${state.activeCollection.name || "Collection"}`,
  ));

  actions.append(requestBtn, folderBtn, settingsBtn);
  tree.appendChild(actions);

  const items = state.activeCollection.raw.item || [];
  if (!items.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "No requests yet. Create one, or add a folder to organise them.";
    tree.appendChild(empty);
    return;
  }

  const folderKeys = collectFolderKeys(items);
  if (folderKeys.length) {
    const foldActions = document.createElement("div");
    foldActions.className = "tree-actions tree-actions-fold";
    const expandBtn = document.createElement("button");
    expandBtn.type = "button";
    expandBtn.className = "btn small ghost";
    expandBtn.textContent = "Expand all";
    expandBtn.title = "Open every folder in this collection";
    expandBtn.addEventListener("click", () => {
      state.collapsedFolders.clear();
      renderTree();
    });
    const collapseBtn = document.createElement("button");
    collapseBtn.type = "button";
    collapseBtn.className = "btn small ghost";
    collapseBtn.textContent = "Collapse all";
    collapseBtn.title = "Close every folder in this collection";
    collapseBtn.addEventListener("click", () => {
      state.collapsedFolders.clear();
      for (const key of folderKeys) state.collapsedFolders.add(key);
      renderTree();
    });
    foldActions.append(expandBtn, collapseBtn);
    tree.appendChild(foldActions);
  }

  const query = state.requestFilter.trim().toLowerCase();
  renderItems(items, 0, tree, [], query);
  if (query && !tree.querySelector(".tree-row")) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = `No requests match "${state.requestFilter.trim()}".`;
    tree.appendChild(empty);
  }
}

function countRequests(items) {
  let total = 0;
  for (const item of items || []) {
    if (Array.isArray(item.item)) total += countRequests(item.item);
    else if (item.request) total += 1;
  }
  return total;
}

function renderItems(items, depth, container, path, query = "") {
  for (const item of items) {
    if (Array.isArray(item.item)) {
      if (query && !folderHasMatch(item, query)) continue;
      renderFolder(item, depth, container, [...path, item.name || "Folder"], query);
    } else if (item.request) {
      if (query && !requestMatches(item, query)) continue;
      const method = (item.request.method || "GET").toUpperCase();
      const rowWrap = document.createElement("div");
      rowWrap.className = "tree-row" + (state.selected === item ? " active" : "");

      const btn = document.createElement("button");
      btn.className = "request-item" + (state.selected === item ? " active" : "");
      btn.style.paddingLeft = `${10 + depth * 16}px`;
      btn.title = [...path, item.name || "Request"].join(" / ");
      btn.innerHTML =
        `<span class="method m-${esc(method)}">${esc(method)}</span>` +
        `<span class="req-name">${esc(item.name || "Request")}</span>`;
      btn.addEventListener("click", () => openTab(item));
      rowWrap.appendChild(btn);
      rowWrap.appendChild(buildItemMenu(`request "${item.name || "Request"}"`, [
        { label: "Rename request", run: () => renameRequest(item) },
        { label: "Duplicate request", run: () => duplicateRequest(item) },
        { label: "Move to folder\u2026", run: () => openMoveRequest(item) },
        { label: "Export as cURL", run: () => exportRequestCurl(item) },
        { label: "Delete request", danger: true, run: () => deleteRequest(item) },
      ]));
      if (!query) wireTreeDrag(rowWrap, rowWrap, item, "request");
      container.appendChild(rowWrap);
    }
  }
}

function renderFolder(folder, depth, container, path, query = "") {
  const key = path.join("/");
  const collapsed = !query && state.collapsedFolders.has(key);
  const children = folder.item || [];

  const wrap = document.createElement("div");
  wrap.className = "folder";

  const head = document.createElement("div");
  head.className = "folder-head";

  const row = document.createElement("button");
  row.type = "button";
  row.className = "folder-row";
  row.style.paddingLeft = `${8 + depth * 16}px`;
  row.setAttribute("aria-expanded", String(!collapsed));
  row.title = collapsed ? "Expand folder" : "Collapse folder";
  row.innerHTML =
    `<span class="chevron">${collapsed ? "\u25B8" : "\u25BE"}</span>` +
    `<span class="folder-label">${esc(folder.name || "Folder")}</span>` +
    `<span class="folder-count">${countRequests(children)}</span>`;
  row.addEventListener("click", () => {
    if (collapsed) state.collapsedFolders.delete(key);
    else state.collapsedFolders.add(key);
    renderTree();
  });
  head.appendChild(row);

  const add = document.createElement("button");
  add.type = "button";
  add.className = "folder-add";
  add.textContent = "+";
  add.title = `Add a folder inside "${folder.name || "Folder"}"`;
  add.setAttribute("aria-label", `Add a folder inside ${folder.name || "Folder"}`);
  add.addEventListener("click", (event) => {
    event.stopPropagation();
    createFolder(folder);
  });
  head.appendChild(add);
  head.appendChild(buildItemMenu(`folder "${folder.name || "Folder"}"`, [
    {
      label: "Run folder",
      run: () => openRunner({
        namePath: path,
        label: folder.name || "Folder",
        collectionId: state.activeCollection?.id,
      }),
    },
    { label: "Rename folder", run: () => renameFolder(folder) },
    { label: "Import cURL\u2026", run: () => openImportModal({ folderPath: folderIndexPath(state.activeCollection?.raw?.item || [], folder), label: folder.name || "Folder" }) },
    { label: "Export as cURL", run: () => exportFolderCurl(folder) },
    { label: "Folder settings\u2026", run: () => openScopeSettings(folder, `Folder: ${folder.name || "Folder"}`) },
    { label: "Delete folder", danger: true, run: () => deleteFolder(folder) },
  ]));
  wrap.appendChild(head);
  if (!query) wireTreeDrag(head, head, folder, "folder");

  if (!collapsed) {
    const kids = document.createElement("div");
    kids.className = "folder-children";
    renderItems(children, depth + 1, kids, path, query);
    wrap.appendChild(kids);
    if (!query) wireFolderSpaceDrop(kids, head, folder);
  }

  container.appendChild(wrap);
}

/* Row actions: the “…” menu on every request and folder ------------- */
function closeRowMenus() {
  $$(".row-menu").forEach((menu) => { menu.hidden = true; });
}

function buildItemMenu(label, actions) {
  const wrap = document.createElement("div");
  wrap.className = "row-menu-wrap";

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "row-more";
  btn.innerHTML = "&#8943;";
  btn.title = `More actions for ${label}`;
  btn.setAttribute("aria-label", `More actions for ${label}`);
  btn.setAttribute("aria-haspopup", "true");

  const menu = document.createElement("div");
  menu.className = "row-menu";
  menu.hidden = true;

  for (const action of actions) {
    const itemBtn = document.createElement("button");
    itemBtn.type = "button";
    itemBtn.className = "menu-item" + (action.danger ? " danger" : "");
    itemBtn.textContent = action.label;
    itemBtn.addEventListener("click", () => {
      menu.hidden = true;
      action.run();
    });
    menu.appendChild(itemBtn);
  }

  btn.addEventListener("click", (event) => {
    event.stopPropagation();
    const open = menu.hidden;
    closeRowMenus();
    if (!open) { btn.setAttribute("aria-expanded", "false"); return; }

    menu.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    // Fixed placement keeps the menu visible inside the scrolling tree.
    const rect = btn.getBoundingClientRect();
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const top = rect.bottom + 4 + height > window.innerHeight - 8
      ? Math.max(8, rect.top - height - 4)
      : rect.bottom + 4;
    menu.style.top = `${top}px`;
    menu.style.left = `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`;
  });

  wrap.append(btn, menu);
  return wrap;
}

function removeNodeFromTree(items, target) {
  for (let index = 0; index < items.length; index += 1) {
    if (items[index] === target) { items.splice(index, 1); return true; }
    if (Array.isArray(items[index].item) && removeNodeFromTree(items[index].item, target)) return true;
  }
  return false;
}

function requestsInNode(node) {
  const out = [];
  const walk = (items) => {
    for (const item of items || []) {
      if (Array.isArray(item.item)) walk(item.item);
      else if (item.request) out.push(item);
    }
  };
  walk(node.item || []);
  return out;
}

function findParentArray(items, target) {
  for (const item of items || []) {
    if (item === target) return items;
    if (Array.isArray(item.item)) {
      const found = findParentArray(item.item, target);
      if (found) return found;
    }
  }
  return null;
}

function findIndexPath(items, target, trail = []) {
  const list = items || [];
  for (let index = 0; index < list.length; index += 1) {
    const item = list[index];
    if (item === target) return trail;
    if (Array.isArray(item.item)) {
      const found = findIndexPath(item.item, target, [...trail, index]);
      if (found) return found;
    }
  }
  return null;
}

function renameRequest(item) {
  const current = item.name || "Request";
  const name = window.prompt("Rename request", current);
  if (name === null) return;
  const next = name.trim();
  if (!next || next === current) return;
  item.name = next;
  renderTree();
  renderTabs();
  markDirty();
  toast(`Renamed request to "${next}"`);
}

/* Rename a folder. Collapsed folder keys use folder names, so keep them in sync. */
function renameFolder(folder) {
  const current = folder.name || "Folder";
  const name = window.prompt("Rename folder", current);
  if (name === null) return;
  const next = name.trim();
  if (!next || next === current) return;
  const root = state.activeCollection?.raw?.item || [];
  const oldPath = folderNamePath(root, folder);
  const oldPrefix = oldPath ? oldPath.join("/") : "";
  folder.name = next;
  if (oldPrefix) {
    const newPrefix = [...oldPath.slice(0, -1), next].join("/");
    const keys = new Set();
    for (const key of state.collapsedFolders) {
      if (key === oldPrefix) keys.add(newPrefix);
      else if (key.startsWith(`${oldPrefix}/`)) keys.add(newPrefix + key.slice(oldPrefix.length));
      else keys.add(key);
    }
    state.collapsedFolders = keys;
  }
  renderTree();
  markDirty();
  toast(`Renamed folder to "${next}"`);
}

function duplicateRequest(item) {
  const parent = findParentArray(state.activeCollection?.raw?.item || [], item);
  if (!parent) { toast("Request not found", true); return; }
  const copy = JSON.parse(JSON.stringify(item));
  const base = (item.name || "Request").replace(/ copy( \d+)?$/, "");
  const names = new Set(parent.map((node) => node.name));
  let name = `${base} copy`;
  let count = 2;
  while (names.has(name)) { name = `${base} copy ${count}`; count += 1; }
  copy.name = name;
  parent.splice(parent.indexOf(item) + 1, 0, copy);
  renderTree();
  renderCollectionList();
  markDirty();
  toast(`Duplicated request "${name}"`);
}

function populateMoveFolders(currentPath) {
  const select = $("#moveFolder");
  select.innerHTML = '<option value="[]">Root (top level)</option>';
  const skip = currentPath.join(",");
  for (const folder of collectFolders(state.activeCollection?.raw?.item || [])) {
    if (folder.path.join(",") === skip) continue;
    const option = document.createElement("option");
    option.value = JSON.stringify(folder.path);
    option.textContent = `${"\u2014 ".repeat(folder.depth)}${folder.label}`;
    select.appendChild(option);
  }
}

function openMoveRequest(item) {
  if (!state.activeCollection) return;
  const root = state.activeCollection.raw.item || [];
  const currentPath = findIndexPath(root, item) || [];
  $("#moveRequestHint").textContent = `Request "${item.name || "Request"}". Pick the folder to move it into.`;
  state.moveRequest = item;
  populateMoveFolders(currentPath);
  showModal("moveModal");
}

function moveRequestToFolder() {
  const item = state.moveRequest;
  if (!item) return;
  const root = state.activeCollection?.raw?.item || [];
  let destPath = [];
  try { destPath = JSON.parse($("#moveFolder").value || "[]"); } catch { destPath = []; }
  const destItems = itemsAtPath(root, destPath);
  if (!destItems) { toast("That folder no longer exists", true); return; }
  const parent = findParentArray(root, item);
  if (!parent) { toast("Request not found", true); return; }
  const currentPath = findIndexPath(root, item) || [];
  hideModal("moveModal");
  if (currentPath.join(",") === destPath.join(",")) {
    toast("Request is already in this folder");
    return;
  }
  parent.splice(parent.indexOf(item), 1);
  destItems.push(item);
  const folder = destPath.length ? itemsAtPath(root, destPath.slice(0, -1))?.[destPath[destPath.length - 1]] : null;
  const trail = folder ? folderNamePath(root, folder) : null;
  if (trail) state.collapsedFolders.delete(trail.join("/"));
  state.moveRequest = null;
  renderTree();
  markDirty();
  toast(`Moved request "${item.name || "Request"}"`);
}

function deleteRequest(item) {
  const items = state.activeCollection?.raw?.item || [];
  const name = item.name || "Request";
  if (!window.confirm(`Delete request "${name}"? This cannot be undone.`)) return;
  if (!removeNodeFromTree(items, item)) { toast("Request not found", true); return; }
  const openIds = state.tabs.filter((tab) => tab.item === item).map((tab) => tab.id);
  if (openIds.length) closeTabs(openIds);
  renderTree();
  renderCollectionList();
  markDirty();
  toast(`Deleted request "${name}"`);
}

function deleteFolder(folder) {
  const items = state.activeCollection?.raw?.item || [];
  const name = folder.name || "Folder";
  const count = requestsInNode(folder).length;
  const detail = count ? ` It holds ${count} request${count === 1 ? "" : "s"}.` : "";
  if (!window.confirm(`Delete folder "${name}"?${detail} This cannot be undone.`)) return;
  if (!removeNodeFromTree(items, folder)) { toast("Folder not found", true); return; }
  const removed = new Set(requestsInNode(folder));
  const openIds = state.tabs.filter((tab) => removed.has(tab.item)).map((tab) => tab.id);
  if (openIds.length) closeTabs(openIds);
  renderTree();
  renderCollectionList();
  markDirty();
  toast(`Deleted folder "${name}"`);
}

/* Open request tabs -------------------------------------------------- */
function scrollActiveTabIntoView() {
  const strip = $("#openTabs");
  const active = strip?.querySelector(".open-tab.active");
  if (!strip || !active) return;
  const left = active.offsetLeft;
  const right = left + active.offsetWidth;
  if (left < strip.scrollLeft) strip.scrollLeft = Math.max(0, left - 8);
  else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth + 8;
}

function renderTabs() {
  const strip = $("#openTabs");
  if (!strip) return;
  strip.innerHTML = "";

  if (!state.tabs.length && !state.proxy.tabOpen && !state.testData.tabOpen && !state.flow.tabOpen && !state.testMatrix.tabOpen) {
    const empty = document.createElement("span");
    empty.className = "tabs-empty";
    empty.textContent = "No open requests";
    strip.appendChild(empty);
  }

  const testDataActive = state.testData.tabOpen && state.testData.view === "tab";
  const flowActive = state.flow.tabOpen && state.flow.view === "tab";
  const testMatrixActive = state.testMatrix.tabOpen && state.testMatrix.view === "tab";
  for (const tab of state.tabs) {
    const el = document.createElement("div");
    el.className = "open-tab" + (tab.id === state.activeTabId && !testDataActive && !flowActive && !testMatrixActive ? " active" : "");
    el.title = `${tab.collectionName} / ${tab.item.name || "Request"}`;

    const label = document.createElement("button");
    label.type = "button";
    label.className = "open-tab-label";
    label.textContent = tab.item.name || "Request";
    label.addEventListener("click", () => activateTab(tab.id));

    const close = document.createElement("button");
    close.type = "button";
    close.className = "open-tab-close";
    close.innerHTML = "&#10005;";
    close.title = "Close tab";
    close.setAttribute("aria-label", `Close tab ${tab.item.name || "Request"}`);
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      closeTabs([tab.id]);
    });

    el.append(label, close);
    strip.appendChild(el);
  }

  if (state.proxy.tabOpen) {
    const el = document.createElement("div");
    const view = state.proxy.view;
    el.className = "open-tab proxy-tab" +
      (view === "proxy" ? " active" : "") +
      (view === "docked" ? " docked" : "");
    el.title = "Proxy";

    const label = document.createElement("button");
    label.type = "button";
    label.className = "open-tab-label";
    label.textContent = "Proxy";
    label.addEventListener("click", () => setProxyView("proxy"));

    const close = document.createElement("button");
    close.type = "button";
    close.className = "open-tab-close";
    close.innerHTML = "&#10005;";
    close.title = "Close Proxy tab";
    close.setAttribute("aria-label", "Close Proxy tab");
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      closeProxyTab();
    });

    el.append(label, close);
    strip.appendChild(el);
  }

  if (state.testData.tabOpen) {
    const el = document.createElement("div");
    const active = state.testData.view === "tab";
    el.className = "open-tab dataset-tab" + (active ? " active" : "");
    el.title = "Test data";

    const label = document.createElement("button");
    label.type = "button";
    label.className = "open-tab-label";
    label.textContent = "Test data";
    label.addEventListener("click", () => setTestDataView());

    const close = document.createElement("button");
    close.type = "button";
    close.className = "open-tab-close";
    close.innerHTML = "&#10005;";
    close.title = "Close Test data tab";
    close.setAttribute("aria-label", "Close Test data tab");
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      closeTestDataTab();
    });

    el.append(label, close);
    strip.appendChild(el);
  }

  if (state.flow.tabOpen) {
    const el = document.createElement("div");
    const active = state.flow.view === "tab";
    el.className = "open-tab flow-tab" + (active ? " active" : "");
    el.title = "Test Flow";

    const label = document.createElement("button");
    label.type = "button";
    label.className = "open-tab-label";
    label.textContent = "Test Flow";
    label.addEventListener("click", () => setFlowView());

    const close = document.createElement("button");
    close.type = "button";
    close.className = "open-tab-close";
    close.innerHTML = "&#10005;";
    close.title = "Close Test Flow tab";
    close.setAttribute("aria-label", "Close Test Flow tab");
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      closeFlowTab();
    });

    el.append(label, close);
    strip.appendChild(el);
  }

  if (state.testMatrix.tabOpen) {
    const el = document.createElement("div");
    const active = state.testMatrix.view === "tab";
    el.className = "open-tab testmatrix-tab" + (active ? " active" : "");
    el.title = "Test Matrix";

    const label = document.createElement("button");
    label.type = "button";
    label.className = "open-tab-label";
    label.textContent = "Test Matrix";
    label.addEventListener("click", () => setTestMatrixView());

    const close = document.createElement("button");
    close.type = "button";
    close.className = "open-tab-close";
    close.innerHTML = "&#10005;";
    close.title = "Close Test Matrix tab";
    close.setAttribute("aria-label", "Close Test Matrix tab");
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      closeTestMatrixTab();
    });

    el.append(label, close);
    strip.appendChild(el);
  }

  const moreBtn = $("#tabMoreBtn");
  if (moreBtn) moreBtn.disabled = !state.tabs.length;
  const othersBtn = $("#closeOtherTabsBtn");
  const allBtn = $("#closeAllTabsBtn");
  if (othersBtn) othersBtn.disabled = state.tabs.length < 2;
  if (allBtn) allBtn.disabled = !state.tabs.length;

  scrollActiveTabIntoView();
  renderChatVisibility();
}

async function openTab(item) {
  if (!state.activeCollection) return;
  const existing = state.tabs.find(
    (tab) => tab.item === item && tab.collectionId === state.activeCollection.id,
  );
  if (existing) { await activateTab(existing.id); return; }

  state.tabSeq += 1;
  const tab = {
    id: state.tabSeq,
    collectionId: state.activeCollection.id,
    collectionName: state.activeCollection.name,
    item,
  };
  state.tabs.push(tab);
  await activateTab(tab.id);
}

async function activateTab(id) {
  const tab = state.tabs.find((entry) => entry.id === id);
  if (!tab) return;
  if (state.activeCollection?.id !== tab.collectionId) {
    await selectCollection(tab.collectionId);
  }
  if (state.proxy.view === "proxy") {
    state.proxy.view = "request";
    applyProxyViewLayout();
  }
  if (state.testData.tabOpen && state.testData.view === "tab") {
    state.testData.view = "request";
    applyTestDataViewLayout();
  }
  if (state.flow.tabOpen && state.flow.view === "tab") {
    state.flow.view = "request";
    applyFlowViewLayout();
  }
  if (state.testMatrix.tabOpen && state.testMatrix.view === "tab") {
    state.testMatrix.view = "request";
    applyTestMatrixViewLayout();
  }
  state.activeTabId = tab.id;
  state.selected = tab.item;
  renderCollectionList();
  renderTree();
  renderTabs();
  loadRequestIntoEditor(tab.item);
  if (!state.saveTimer) setSaveStatus("Saved", "");
}

function switchOpenTab(delta) {
  if (state.tabs.length < 2) return;
  const index = state.tabs.findIndex((tab) => tab.id === state.activeTabId);
  const start = index < 0 ? 0 : index;
  const next = (start + delta + state.tabs.length) % state.tabs.length;
  activateTab(state.tabs[next].id);
}

function closeTabs(ids) {
  const doomed = new Set(ids);
  if (!doomed.size) return;
  const activeClosed = state.tabs.some((tab) => tab.id === state.activeTabId && doomed.has(tab.id));
  state.tabs = state.tabs.filter((tab) => !doomed.has(tab.id));

  if (!activeClosed) { renderTabs(); return; }

  state.activeTabId = null;
  state.selected = null;
  clearEditor();
  renderTree();
  renderTabs();

  const next = state.tabs[state.tabs.length - 1];
  if (next) activateTab(next.id);
}

function closeOtherTabs() {
  const active = state.tabs.find((tab) => tab.id === state.activeTabId);
  if (!active) return;
  closeTabs(state.tabs.filter((tab) => tab.id !== active.id).map((tab) => tab.id));
}

function closeAllTabs() {
  closeTabs(state.tabs.map((tab) => tab.id));
}

function flattenRequests(items, path = []) {
  const out = [];
  for (const item of items || []) {
    const nextPath = [...path, item.name || "Request"];
    if (Array.isArray(item.item)) {
      out.push(...flattenRequests(item.item, nextPath));
    } else if (item.request) {
      out.push({ item, path: nextPath, name: item.name || "Request" });
    }
  }
  return out;
}

function itemsAtPath(rootItems, indexes) {
  let items = rootItems;
  for (const index of indexes) {
    const node = items?.[index];
    if (!node || !Array.isArray(node.item)) return null;
    items = node.item;
  }
  return items;
}

function folderIndexPath(items, target, trail = []) {
  for (let index = 0; index < (items || []).length; index += 1) {
    const node = items[index];
    if (!Array.isArray(node?.item)) continue;
    const next = [...trail, index];
    if (node === target) return next;
    const found = folderIndexPath(node.item, target, next);
    if (found) return found;
  }
  return null;
}

function collectFolders(items, path = [], depth = 0, out = []) {
  (items || []).forEach((item, index) => {
    if (!Array.isArray(item.item)) return;
    const nextPath = [...path, index];
    out.push({ label: item.name || "Folder", path: nextPath, depth });
    collectFolders(item.item, nextPath, depth + 1, out);
  });
  return out;
}

function folderNamePath(items, target, trail = []) {
  for (const item of items || []) {
    if (!Array.isArray(item.item)) continue;
    const next = [...trail, item.name || "Folder"];
    if (item === target) return next;
    const found = folderNamePath(item.item, target, next);
    if (found) return found;
  }
  return null;
}

/* Drag and drop: move requests and folders before, after or inside each other. */
function treeContainsNode(node, target) {
  if (node === target) return true;
  return (node?.item || []).some((child) => treeContainsNode(child, target));
}

/* Move dragNode relative to targetNode. position: "before" | "after" | "inside".
   A folder cannot go into itself or into one of its own folders. */
function moveTreeNode(root, dragNode, targetNode, position) {
  if (!root || !dragNode || !targetNode || dragNode === targetNode) return false;
  if (Array.isArray(dragNode.item) && treeContainsNode(dragNode, targetNode)) return false;
  const rootItems = root.item || (root.item = []);
  const from = findParentArray(rootItems, dragNode);
  if (!from) return false;
  let destItems;
  if (position === "inside") {
    if (!Array.isArray(targetNode.item)) return false;
    destItems = targetNode.item;
  } else {
    destItems = findParentArray(rootItems, targetNode);
    if (!destItems) return false;
  }
  from.splice(from.indexOf(dragNode), 1);
  if (position === "inside") {
    destItems.push(dragNode);
  } else {
    const targetIndex = destItems.indexOf(targetNode);
    destItems.splice(position === "before" ? targetIndex : targetIndex + 1, 0, dragNode);
  }
  return true;
}

/* Put a node at the end of the collection root list. */
function moveTreeNodeToRoot(root, dragNode) {
  if (!root || !dragNode) return false;
  const rootItems = root.item || (root.item = []);
  const from = findParentArray(rootItems, dragNode);
  if (!from) return false;
  if (from === rootItems && rootItems[rootItems.length - 1] === dragNode) return false;
  from.splice(from.indexOf(dragNode), 1);
  rootItems.push(dragNode);
  return true;
}

function canDropNode(dragNode, targetNode, position) {
  if (!dragNode || !targetNode || dragNode === targetNode) return false;
  if (Array.isArray(dragNode.item) && treeContainsNode(dragNode, targetNode)) return false;
  if (position === "inside" && !Array.isArray(targetNode.item)) return false;
  return true;
}

function dropPositionFor(kind, clientY, el) {
  const rect = el.getBoundingClientRect();
  const ratio = rect.height ? (clientY - rect.top) / rect.height : 0;
  if (kind === "folder") {
    if (ratio < 0.28) return "before";
    if (ratio > 0.72) return "after";
    return "inside";
  }
  return ratio < 0.5 ? "before" : "after";
}

function clearDropMarks() {
  $$(".drop-before, .drop-after, .drop-inside").forEach((el) => {
    el.classList.remove("drop-before", "drop-after", "drop-inside");
  });
}

function setDropMark(el, position) {
  el.classList.remove("drop-before", "drop-after", "drop-inside");
  if (position) el.classList.add(position === "inside" ? "drop-inside" : `drop-${position}`);
}

function finishTreeDrag() {
  state.dragNode = null;
  state.dragPosition = null;
  clearDropMarks();
  $$(".dragging").forEach((el) => el.classList.remove("dragging"));
  const tree = $("#collectionTree");
  if (tree) tree.classList.remove("drop-root");
}

function wireTreeDrag(markEl, dragEl, node, kind) {
  dragEl.draggable = true;
  dragEl.addEventListener("dragstart", (event) => {
    if (state.requestFilter.trim()) { event.preventDefault(); return; }
    state.dragNode = node;
    clearDropMarks();
    markEl.classList.add("dragging");
    event.dataTransfer.effectAllowed = "move";
    try { event.dataTransfer.setData("text/plain", node.name || "item"); } catch { /* ignore */ }
    event.stopPropagation();
  });
  dragEl.addEventListener("dragend", finishTreeDrag);
  markEl.addEventListener("dragover", (event) => {
    const dragNode = state.dragNode;
    if (!dragNode) return;
    const position = dropPositionFor(kind, event.clientY, dragEl);
    if (!canDropNode(dragNode, node, position)) { setDropMark(markEl, null); return; }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    state.dragPosition = position;
    setDropMark(markEl, position);
  });
  markEl.addEventListener("dragleave", (event) => {
    if (event.relatedTarget && markEl.contains(event.relatedTarget)) return;
    setDropMark(markEl, null);
  });
  markEl.addEventListener("drop", (event) => {
    if (!state.dragNode) return;
    event.preventDefault();
    event.stopPropagation();
    const dragNode = state.dragNode;
    const position = dropPositionFor(kind, event.clientY, dragEl);
    const root = state.activeCollection?.raw;
    const ok = canDropNode(dragNode, node, position) && moveTreeNode(root, dragNode, node, position);
    if (ok) {
      const name = dragNode.name || "Item";
      finishTreeDrag();
      renderTree();
      markDirty();
      toast(`Moved "${name}"`);
    } else {
      finishTreeDrag();
    }
  });
}

/* Drop into the open space of a folder: add the item at the end of the folder. */
function wireFolderSpaceDrop(zoneEl, headEl, folder) {
  zoneEl.addEventListener("dragover", (event) => {
    const dragNode = state.dragNode;
    if (!dragNode || !canDropNode(dragNode, folder, "inside")) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    setDropMark(headEl, "inside");
  });
  zoneEl.addEventListener("drop", (event) => {
    if (!state.dragNode) return;
    event.preventDefault();
    event.stopPropagation();
    const dragNode = state.dragNode;
    const root = state.activeCollection?.raw;
    const ok = canDropNode(dragNode, folder, "inside") && moveTreeNode(root, dragNode, folder, "inside");
    if (ok) {
      const name = dragNode.name || "Item";
      finishTreeDrag();
      renderTree();
      markDirty();
      toast(`Moved "${name}"`);
    } else {
      finishTreeDrag();
    }
  });
}

/* ------------------------------------------------------------------ */
/* Creating collections, folders and requests                         */
/* ------------------------------------------------------------------ */
async function createCollection() {
  const name = (window.prompt("New collection name") || "").trim();
  if (!name) return;
  try {
    const result = await api("/api/import", {
      method: "POST",
      body: JSON.stringify({
        collection: {
          info: {
            name,
            schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
          },
          item: [],
        },
      }),
    });
    await loadCollections();
    await selectCollection(result.id);
    toast(`Created collection "${result.name}"`);
  } catch (err) {
    toast(err.message, true);
  }
}

function createFolder(parent) {
  if (!state.activeCollection) return;
  const label = parent ? `New subfolder in "${parent.name || "Folder"}"` : "New folder name";
  const name = (window.prompt(label) || "").trim();
  if (!name) return;

  const target = parent || state.activeCollection.raw;
  if (!Array.isArray(target.item)) target.item = [];
  target.item.push({ name, item: [] });

  if (parent) {
    const trail = folderNamePath(state.activeCollection.raw.item || [], parent);
    if (trail) state.collapsedFolders.delete(trail.join("/"));
  }
  renderTree();
  markDirty();
  toast(`Folder "${name}" created`);
}

function openRequestModal() {
  if (!state.activeCollection) {
    toast("Select or create a collection first", true);
    return;
  }
  $("#newReqName").value = "";
  $("#newReqMethod").value = "GET";
  $("#newReqUrl").value = "";
  $("#newReqHeaders").value = "";
  $("#newReqBody").value = "";
  $("#newReqCurl").value = "";
  populateFolderSelect();
  setRequestMode("manual");
  showModal("requestModal");
}

function populateFolderSelect() {
  const select = $("#newReqFolder");
  select.innerHTML = '<option value="[]">Root (top level)</option>';
  for (const folder of collectFolders(state.activeCollection?.raw?.item || [])) {
    const option = document.createElement("option");
    option.value = JSON.stringify(folder.path);
    option.textContent = `${"\u2014 ".repeat(folder.depth)}${folder.label}`;
    select.appendChild(option);
  }
}

function setRequestMode(mode) {
  state.requestMode = mode === "curl" ? "curl" : "manual";
  $$("#newReqTabs .tab").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.nrmode === state.requestMode);
  });
  $$("[data-nrpanel]").forEach((panel) => {
    panel.classList.toggle("active", panel.dataset.nrpanel === state.requestMode);
  });
}

function parseHeaderText(text) {
  const headers = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const index = trimmed.indexOf(":");
    if (index <= 0) continue;
    headers.push({ key: trimmed.slice(0, index).trim(), value: trimmed.slice(index + 1).trim() });
  }
  return headers;
}

function addHeaderEntry(headers, raw) {
  const text = String(raw || "");
  const index = text.indexOf(":");
  if (index <= 0) return;
  const key = text.slice(0, index).trim();
  const value = text.slice(index + 1).trim();
  if (key) headers.push({ key, value });
}

function shellSplit(input) {
  const text = String(input || "").replace(/\\\r?\n/g, " ");
  const tokens = [];
  let current = "";
  let quote = null;
  let started = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote === "'") {
      if (ch === "'") { quote = null; continue; }
      current += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') { quote = null; continue; }
      if (ch === "\\" && ['"', "\\", "$", "`"].includes(text[i + 1])) {
        current += text[i + 1];
        i += 1;
        continue;
      }
      current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; started = true; continue; }
    if (ch === "\\") {
      const next = text[i + 1];
      if (next === undefined) break;
      if (next === "\n") { i += 1; continue; }
      if (next === "\r" && text[i + 2] === "\n") { i += 2; continue; }
      current += next;
      i += 1;
      started = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (started) { tokens.push(current); current = ""; started = false; }
      continue;
    }
    current += ch;
    started = true;
  }
  if (quote) throw new Error("Unclosed quote in the cURL command");
  if (started) tokens.push(current);
  return tokens;
}

function basicAuthValue(credentials) {
  try {
    return `Basic ${btoa(unescape(encodeURIComponent(credentials)))}`;
  } catch {
    return `Basic ${btoa(credentials)}`;
  }
}

const CURL_VALUE_OPTIONS = new Set([
  "-X", "--request", "-H", "--header", "-d", "--data", "--data-raw", "--data-binary",
  "--data-ascii", "--data-urlencode", "--json", "-u", "--user", "--url", "-A", "--user-agent",
  "-b", "--cookie", "-e", "--referer", "-F", "--form", "--form-string", "--oauth2-bearer",
  "-m", "--max-time",
]);

/* Split pasted text into separate cURL commands. Ignores # comments. */
function splitCurlCommands(input) {
  const text = String(input || "");
  const commands = [];
  let current = "";
  let quote = null;
  const push = () => {
    const trimmed = current.trim().replace(/^\$\s+/, "");
    if (trimmed && /^curl(?:\s|$)/i.test(trimmed)) commands.push(trimmed);
    current = "";
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote === "'") {
      current += ch;
      if (ch === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      current += ch;
      if (ch === "\\" && i + 1 < text.length) { current += text[i + 1]; i += 1; continue; }
      if (ch === '"') quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; current += ch; continue; }
    if (ch === "\\") {
      const next = text[i + 1];
      if (next === undefined) { current += ch; continue; }
      if (next === "\n" || (next === "\r" && text[i + 2] === "\n")) {
        current += " ";
        i += next === "\r" ? 2 : 1;
        continue;
      }
      current += ch + next;
      i += 1;
      continue;
    }
    if (ch === "#" && (current.trim() === "" || /\s$/.test(current))) {
      while (i < text.length && text[i] !== "\n") i += 1;
      current += " ";
      continue;
    }
    if (ch === "\n" || ch === "\r" || ch === ";" || (ch === "&" && text[i + 1] === "&")) {
      if (ch === "&") i += 1;
      push();
      continue;
    }
    current += ch;
  }
  push();
  return commands;
}

function parseCurl(input) {
  const text = String(input || "").trim().replace(/^\$\s+/, "");
  if (!text) throw new Error("Paste a cURL command first");
  if (!/^curl(\s|$)/i.test(text)) throw new Error("Command must start with curl");

  let tokens = shellSplit(text);
  tokens.shift();
  // Accept --option=value as --option value for value options.
  const splitTokens = [];
  for (const token of tokens) {
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      if (eq > 2 && CURL_VALUE_OPTIONS.has(token.slice(0, eq))) {
        splitTokens.push(token.slice(0, eq), token.slice(eq + 1));
        continue;
      }
    }
    splitTokens.push(token);
  }
  tokens = splitTokens;

  let method = "";
  let url = "";
  let body = "";
  let forms = [];
  let followRedirects = false;
  let verifySsl = true;
  let timeoutMs = DEFAULT_REQUEST_SETTINGS.timeoutMs;
  const headers = [];
  const valueAfter = (index) => tokens[index + 1] ?? "";
  const hasHeader = (name) => headers.some((header) => header.key.toLowerCase() === name.toLowerCase());
  const addDefaultHeader = (name, value) => {
    if (!hasHeader(name)) headers.push({ key: name, value });
  };
  const addBody = (value) => { body = body ? `${body}&${value}` : value; };

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];

    if (token === "-X" || token === "--request") { method = valueAfter(i); i += 1; continue; }
    if (/^-X./.test(token)) { method = token.slice(2); continue; }
    if (token === "-H" || token === "--header") { addHeaderEntry(headers, valueAfter(i)); i += 1; continue; }
    if (token === "--json") {
      addBody(valueAfter(i));
      i += 1;
      addDefaultHeader("Content-Type", "application/json");
      addDefaultHeader("Accept", "application/json");
      continue;
    }
    if (["-d", "--data", "--data-raw", "--data-binary", "--data-ascii"].includes(token)) {
      addBody(valueAfter(i));
      i += 1;
      continue;
    }
    if (token === "--data-urlencode") {
      let value = valueAfter(i);
      i += 1;
      const eq = value.indexOf("=");
      if (eq >= 0) {
        const left = value.slice(0, eq);
        const right = value.slice(eq + 1);
        value = `${left}=${encodeURIComponent(right)}`;
      } else {
        value = encodeURIComponent(value);
      }
      addBody(value);
      continue;
    }
    if (token === "-u" || token === "--user") {
      addDefaultHeader("Authorization", basicAuthValue(valueAfter(i)));
      i += 1;
      continue;
    }
    if (token === "--oauth2-bearer") {
      addDefaultHeader("Authorization", `Bearer ${valueAfter(i)}`);
      i += 1;
      continue;
    }
    if (token === "--url") { url = valueAfter(i); i += 1; continue; }
    if (token === "-A" || token === "--user-agent") { addHeaderEntry(headers, `User-Agent: ${valueAfter(i)}`); i += 1; continue; }
    if (token === "-b" || token === "--cookie") { addHeaderEntry(headers, `Cookie: ${valueAfter(i)}`); i += 1; continue; }
    if (token === "-e" || token === "--referer") { addHeaderEntry(headers, `Referer: ${valueAfter(i)}`); i += 1; continue; }
    if (token === "-F" || token === "--form" || token === "--form-string") {
      const value = valueAfter(i);
      i += 1;
      const eq = value.indexOf("=");
      if (eq > 0) {
        const key = value.slice(0, eq);
        let rawValue = value.slice(eq + 1);
        if (token !== "--form-string" && rawValue.startsWith("@")) {
          let contentType = "";
          const semi = rawValue.indexOf(";");
          if (semi >= 0) {
            const meta = rawValue.slice(semi + 1);
            rawValue = rawValue.slice(0, semi);
            const typeMatch = /(?:^|;)\s*type=([^;]+)/i.exec(meta);
            if (typeMatch) contentType = typeMatch[1].trim();
          }
          const src = rawValue.slice(1);
          const field = { key, type: "file", src, fileName: src.split(/[\\/]/).pop() || "file" };
          if (contentType) field.contentType = contentType;
          forms.push(field);
        } else {
          forms.push({ key, type: "text", value: rawValue });
        }
      }
      continue;
    }
    if (token === "-I" || token === "--head") { method = "HEAD"; continue; }
    if (token === "-L" || token === "--location") { followRedirects = true; continue; }
    if (token === "-k" || token === "--insecure") { verifySsl = false; continue; }
    if (token === "--compressed") { addDefaultHeader("Accept-Encoding", "gzip, deflate, br"); continue; }
    if (token === "-m" || token === "--max-time") {
      const seconds = Number(valueAfter(i));
      i += 1;
      if (Number.isFinite(seconds) && seconds > 0) {
        timeoutMs = Math.min(300000, Math.max(100, Math.round(seconds * 1000)));
      }
      continue;
    }
    if (token === "-G" || token === "--get") { method = "GET"; continue; }
    if (token.startsWith("-")) continue;
    if (!url) url = token;
  }

  if (!url) throw new Error("No URL found in the cURL command");

  let bodyMode = "none";
  const urlencoded = [];
  const contentType = headers.find((header) => header.key.toLowerCase() === "content-type")?.value || "";
  if (forms.length) {
    bodyMode = "formdata";
  } else if (body) {
    if (/application\/x-www-form-urlencoded/i.test(contentType)) {
      bodyMode = "urlencoded";
      for (const pair of body.split("&")) {
        if (!pair) continue;
        const eq = pair.indexOf("=");
        const rawKey = eq >= 0 ? pair.slice(0, eq) : pair;
        const rawValue = eq >= 0 ? pair.slice(eq + 1) : "";
        let key = rawKey;
        let value = rawValue;
        try { key = decodeURIComponent(rawKey.replace(/\+/g, " ")); } catch { /* keep raw */ }
        try { value = decodeURIComponent(rawValue.replace(/\+/g, " ")); } catch { /* keep raw */ }
        urlencoded.push({ key, value });
      }
    } else {
      bodyMode = "raw";
    }
  }

  return {
    method: (method || (body || forms.length ? "POST" : "GET")).toUpperCase(),
    url,
    headers,
    body,
    bodyMode,
    formdata: forms,
    urlencoded,
    settings: { timeoutMs, followRedirects, verifySsl },
  };
}

/* Turn one parsed cURL spec into a request item. */
function itemFromSpec(spec, fallbackName = "") {
  const name = fallbackName || deriveRequestName(spec.url, spec.method);
  const request = {
    method: (spec.method || "GET").toUpperCase(),
    header: (spec.headers || []).filter((header) => header.key),
    url: spec.url,
  };
  if (spec.bodyMode === "formdata" && spec.formdata?.length) {
    request.body = { mode: "formdata", formdata: spec.formdata };
  } else if (spec.bodyMode === "urlencoded" && spec.urlencoded?.length) {
    request.body = { mode: "urlencoded", urlencoded: spec.urlencoded };
  } else if (spec.body) {
    request.body = { mode: "raw", raw: spec.body };
  }
  if (spec.settings) {
    request.settings = normalizeRequestSettings({ ...DEFAULT_REQUEST_SETTINGS, ...spec.settings });
  }
  return {
    name,
    request,
    event: [{ listen: "test", script: { type: "text/javascript", exec: STARTER_TESTS.split("\n") } }],
  };
}

function deriveRequestName(url, method) {
  try {
    const clean = String(url).split("?")[0].replace(/\/$/, "");
    const segment = clean.split("/").filter(Boolean).pop();
    if (segment && !segment.includes("{{")) return segment;
  } catch { /* fall through */ }
  return `${(method || "GET").toUpperCase()} request`;
}

function createRequestFromModal() {
  if (!state.activeCollection) return;

  let spec;
  if (state.requestMode === "curl") {
    try {
      spec = parseCurl($("#newReqCurl").value);
    } catch (err) {
      toast(err.message, true);
      return;
    }
  } else {
    spec = {
      method: $("#newReqMethod").value,
      url: $("#newReqUrl").value.trim(),
      headers: parseHeaderText($("#newReqHeaders").value),
      body: $("#newReqBody").value,
    };
  }

  if (!spec.url) { toast("A request URL is required", true); return; }
  if (!/^https?:\/\//i.test(spec.url) && !spec.url.includes("{{")) {
    toast("URL must start with http:// or https://, or use a {{variable}}", true);
    return;
  }

  let folderPath = [];
  try {
    folderPath = JSON.parse($("#newReqFolder").value || "[]");
  } catch { folderPath = []; }

  const items = itemsAtPath(state.activeCollection.raw.item || [], folderPath);
  if (!items) { toast("That folder no longer exists", true); return; }

  const name = $("#newReqName").value.trim() || deriveRequestName(spec.url, spec.method);
  const item = itemFromSpec(spec, name);
  items.push(item);

  hideModal("requestModal");
  renderTree();
  openTab(item);
  markDirty();
  toast(`Request "${name}" created`);
}

/* ------------------------------------------------------------------ */
/* Editor                                                             */
/* ------------------------------------------------------------------ */
function rawUrl(url) {
  if (!url) return "";
  if (typeof url === "string") return url;
  if (url.raw) return url.raw;
  const host = Array.isArray(url.host) ? url.host.join(".") : url.host || "";
  const path = Array.isArray(url.path) ? url.path.join("/") : url.path || "";
  const protocol = url.protocol ? `${url.protocol}://` : "";
  let full = protocol + host + (path ? `/${path}` : "");
  const query = (url.query || []).filter((q) => !q.disabled && q.key);
  if (query.length) {
    full += "?" + query
      .map((q) => `${encodeURIComponent(q.key)}=${encodeURIComponent(q.value ?? "")}`)
      .join("&");
  }
  return full;
}

/* Query params: parsed from the URL and written back to it. */
function encodeQueryPart(value) {
  return encodeURIComponent(String(value ?? ""))
    .replace(/%7B%7B/gi, "{{")
    .replace(/%7D%7D/gi, "}}");
}

function decodeQueryPart(value) {
  const text = String(value ?? "").replace(/\+/g, " ");
  try { return decodeURIComponent(text); } catch { return text; }
}

function splitUrlQuery(url) {
  const text = String(url ?? "");
  let hash = "";
  let beforeHash = text;
  const hashIndex = text.indexOf("#");
  if (hashIndex >= 0) {
    hash = text.slice(hashIndex);
    beforeHash = text.slice(0, hashIndex);
  }
  const queryIndex = beforeHash.indexOf("?");
  if (queryIndex < 0) return { base: beforeHash, query: "", hash };
  return { base: beforeHash.slice(0, queryIndex), query: beforeHash.slice(queryIndex + 1), hash };
}

function parseQueryParams(url) {
  const { query } = splitUrlQuery(url);
  if (!query) return [];
  return query.split("&").filter((part) => part !== "").map((part) => {
    const eq = part.indexOf("=");
    const key = eq >= 0 ? part.slice(0, eq) : part;
    const value = eq >= 0 ? part.slice(eq + 1) : "";
    return { key: decodeQueryPart(key), value: decodeQueryPart(value), disabled: false };
  });
}

function buildUrlWithParams(url, params) {
  const { base, hash } = splitUrlQuery(url);
  const query = (params || [])
    .filter((param) => !param.disabled && (param.key || param.value))
    .map((param) => `${encodeQueryPart(param.key)}=${encodeQueryPart(param.value)}`)
    .join("&");
  return `${base}${query ? `?${query}` : ""}${hash}`;
}

function readRequestParams(item) {
  const url = item?.request?.url;
  if (url && typeof url === "object" && Array.isArray(url.query) && url.query.length) {
    return url.query.map((entry) => ({
      key: entry?.key ?? "",
      value: entry?.value ?? "",
      disabled: Boolean(entry?.disabled),
    }));
  }
  return parseQueryParams(rawUrl(url));
}

/* Save params back to the URL. Disabled rows are kept in the URL object query. */
function writeRequestParams(item, params) {
  const req = item.request = item.request || {};
  const full = buildUrlWithParams(rawUrl(req.url), params);
  const query = params.map((param) => {
    const entry = { key: param.key ?? "", value: param.value ?? "" };
    if (param.disabled) entry.disabled = true;
    return entry;
  });
  if (req.url && typeof req.url === "object") {
    req.url.raw = full;
    req.url.query = query;
  } else {
    req.url = { raw: full, query };
  }
  return full;
}

function rawLanguageOf(spec) {
  const lang = String(spec?.options?.raw?.language || "json").toLowerCase();
  return RAW_LANGS.has(lang) ? lang : "json";
}

function bodyModeOf(spec) {
  if (!spec || !spec.mode || spec.mode === "none") return "none";
  if (BODY_MODES.has(spec.mode)) return spec.mode;
  return "none";
}

function ensureBody(item, mode) {
  item.request = item.request || {};
  const body = item.request.body && typeof item.request.body === "object" ? item.request.body : {};
  body.mode = mode;
  if (mode === "raw" && typeof body.raw !== "string") body.raw = "";
  if (mode === "urlencoded" && !Array.isArray(body.urlencoded)) body.urlencoded = [];
  if (mode === "formdata" && !Array.isArray(body.formdata)) body.formdata = [];
  if (mode === "file" && (!body.file || typeof body.file !== "object")) body.file = {};
  if (mode === "raw") {
    body.options = body.options || {};
    body.options.raw = body.options.raw || {};
    if (!RAW_LANGS.has(String(body.options.raw.language || "").toLowerCase())) {
      body.options.raw.language = "json";
    }
  }
  item.request.body = body;
  return body;
}

function setRawLanguage(item, lang) {
  const body = ensureBody(item, "raw");
  body.options = body.options || {};
  body.options.raw = { ...(body.options.raw || {}), language: RAW_LANGS.has(lang) ? lang : "json" };
}

function getScript(item, listen) {
  const event = (item.event || []).find((e) => e.listen === listen);
  if (!event) return "";
  const exec = event.script?.exec;
  return Array.isArray(exec) ? exec.join("\n") : "";
}

function setScript(item, listen, code) {
  item.event = item.event || [];
  let event = item.event.find((e) => e.listen === listen);
  if (!event) {
    event = { listen, script: { type: "text/javascript", exec: [] } };
    item.event.push(event);
  }
  event.script = event.script || {};
  event.script.exec = code.split("\n");
}

const AUTH_TYPES = new Set(["bearer", "basic", "apikey", "oauth2"]);
const RAW_LANGS = new Set(["json", "text", "xml", "html", "javascript"]);
const BODY_MODES = new Set(["none", "raw", "urlencoded", "formdata", "file"]);
const PRIVATE_NETWORK_SETTING_KEY = "mp-allow-private-network";
const DEFAULT_REQUEST_SETTINGS = Object.freeze({ timeoutMs: 30000, followRedirects: true, verifySsl: true, sendCookies: true });
const CODE_LANGS = new Set(["curl", "js", "python"]);

function privateNetworkTargetsAllowed() {
  try {
    return localStorage.getItem(PRIVATE_NETWORK_SETTING_KEY) === "true";
  } catch {
    return false;
  }
}

function savePrivateNetworkTargetsAllowed(enabled) {
  try {
    localStorage.setItem(PRIVATE_NETWORK_SETTING_KEY, enabled ? "true" : "false");
  } catch {
    toast("Could not save the private-network setting", true);
  }
}

/* Request options: timeout in ms, follow redirects, verify SSL, send cookies. */
function normalizeRequestSettings(settings) {
  const src = settings && typeof settings === "object" ? settings : {};
  const timeout = Number(src.timeoutMs);
  const timeoutMs = Number.isFinite(timeout) && timeout >= 100 && timeout <= 300000
    ? Math.round(timeout)
    : DEFAULT_REQUEST_SETTINGS.timeoutMs;
  return {
    timeoutMs,
    followRedirects: src.followRedirects !== false,
    verifySsl: src.verifySsl !== false,
    sendCookies: src.sendCookies !== false,
  };
}

function requestSettings(item) {
  return normalizeRequestSettings(item?.request?.settings);
}

/* Dataset linked to one request in the request editor (empty = no dataset). */
function requestDatasetId(item) {
  const id = item?.request?.datasetId;
  return typeof id === "string" ? id.trim() : "";
}

function renderRequestDataset(item) {
  const select = $("#reqDatasetSelect");
  if (!select) return;
  const linked = item ? requestDatasetId(item) : "";
  select.innerHTML = datasetOptionsHtml(linked);
  select.value = state.datasets.some((dataset) => dataset.id === linked) ? linked : "";
}

function writeRequestDataset(datasetId) {
  if (!state.selected) return;
  const item = state.selected;
  item.request = item.request || {};
  if (datasetId && state.datasets.some((dataset) => dataset.id === datasetId)) {
    item.request.datasetId = datasetId;
  } else {
    delete item.request.datasetId;
  }
  markDirty();
}

function renderRequestSettings(item) {
  const settings = item ? requestSettings(item) : DEFAULT_REQUEST_SETTINGS;
  const timeout = $("#reqTimeout");
  if (timeout) timeout.value = String(settings.timeoutMs);
  const follow = $("#reqFollowRedirects");
  if (follow) follow.checked = settings.followRedirects;
  const verify = $("#reqVerifySsl");
  if (verify) verify.checked = settings.verifySsl;
  const sendCookies = $("#reqSendCookies");
  if (sendCookies) sendCookies.checked = settings.sendCookies;
  const allowPrivateNetwork = $("#reqAllowPrivateNetwork");
  if (allowPrivateNetwork) allowPrivateNetwork.checked = privateNetworkTargetsAllowed();
}

function writeRequestSettings(patch) {
  if (!state.selected) return;
  const item = state.selected;
  item.request = item.request || {};
  item.request.settings = normalizeRequestSettings({ ...requestSettings(item), ...patch });
  markDirty();
}

/* Collection -> folders -> request. Used for auth and script inheritance. */
function findScopeAncestors(target, items, trail = []) {
  for (const node of items || []) {
    if (node === target) return trail;
    if (Array.isArray(node.item)) {
      const found = findScopeAncestors(target, node.item, [...trail, node]);
      if (found) return found;
    }
  }
  return null;
}

function requestScopeChain(item) {
  const root = state.activeCollection?.raw;
  if (!root || !item) return item ? [item] : [];
  const ancestors = item === root ? [] : findScopeAncestors(item, root.item || [], []);
  if (!ancestors) return [item];
  return [root, ...ancestors, item];
}

/* Nearest auth wins. Request "noauth" turns off collection/folder auth. */
function effectiveAuth(item) {
  const own = item?.request?.auth;
  if (own?.type) {
    if (AUTH_TYPES.has(own.type)) return own;
    if (own.type === "noauth" || own.type === "none") return null;
  }
  const chain = requestScopeChain(item).filter((scope) => scope && scope !== item);
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const auth = chain[index].auth;
    if (!auth?.type) continue;
    if (AUTH_TYPES.has(auth.type)) return auth;
    if (auth.type === "noauth" || auth.type === "none") return null;
  }
  return null;
}

/* Pre-request: collection -> folder -> request. Tests: request -> folder -> collection. */
function inheritedScripts(item, listen) {
  const chain = requestScopeChain(item);
  const ordered = listen === "prerequest" ? chain : [...chain].reverse();
  return ordered.map((scope) => getScript(scope, listen)).filter((code) => code.trim());
}

function fillAuthFields(auth, type, fields, note, onWrite, onRerender = null) {
  const field = (scope, key, label, { secret = false, placeholder = "" } = {}) => `
    <label class="auth-field">
      <span class="field-label">${esc(label)}</span>
      <input data-auth-key="${esc(key)}" type="${secret ? "password" : "text"}"
        value="${esc(authFieldValue(auth, scope, key))}" placeholder="${esc(placeholder)}"
        spellcheck="false" autocomplete="off" />
    </label>`;

  if (type === "bearer") {
    fields.innerHTML = field("bearer", "token", "Token", { secret: true, placeholder: "{{token}}" });
    note.textContent = "Sends Authorization: Bearer <token>.";
  } else if (type === "basic") {
    fields.innerHTML = field("basic", "username", "Username") +
      field("basic", "password", "Password", { secret: true });
    note.textContent = "Sends Authorization: Basic <username:password>.";
  } else if (type === "apikey") {
    fields.innerHTML = field("apikey", "key", "Key", { placeholder: "X-API-Key" }) +
      field("apikey", "value", "Value", { secret: true }) +
      `<label class="auth-field">
        <span class="field-label">Add to</span>
        <select data-auth-key="in">
          <option value="header">Header</option>
          <option value="query">Query params</option>
        </select>
      </label>`;
    const select = fields.querySelector("[data-auth-key='in']");
    if (select) select.value = authFieldValue(auth, "apikey", "in") === "query" ? "query" : "header";
    note.textContent = "Adds the key to a request header or to the URL query.";
  } else if (type === "oauth2") {
    const grant = oauthGrantType(auth) || "authorization_code";
    const isCode = grant === "authorization_code";
    const isPassword = grant === "password";
    const pkceRaw = String(authFieldValue(auth, "oauth2", "usePkce") ?? "true").toLowerCase();
    const usePkce = !["false", "0", "no"].includes(pkceRaw);
    const clientAuth = authFieldValue(auth, "oauth2", "clientAuth") === "header" ? "header" : "body";
    const defaultRedirect = typeof location !== "undefined" && location.origin
      ? `${location.origin}/oauth/callback`
      : "";
    fields.innerHTML = `
      <div class="oauth-grid">
        <label class="auth-field">
          <span class="field-label">Grant type</span>
          <select data-auth-key="grantType">
            <option value="authorization_code">Authorization Code</option>
            <option value="client_credentials">Client Credentials</option>
            <option value="password">Password</option>
          </select>
        </label>
        ${field("oauth2", "accessTokenUrl", "Access token URL", { placeholder: "https://auth.example.com/oauth/token" })}
        ${isCode ? field("oauth2", "authUrl", "Authorization URL", { placeholder: "https://auth.example.com/oauth/authorize" }) : ""}
        ${field("oauth2", "clientId", "Client ID")}
        ${field("oauth2", "clientSecret", "Client secret", { secret: true })}
        ${field("oauth2", "scope", "Scope", { placeholder: "read write" })}
        ${isCode ? field("oauth2", "redirectUri", "Redirect URI", { placeholder: defaultRedirect || "http://127.0.0.1:5000/oauth/callback" }) : ""}
        ${isCode ? `<label class="auth-check"><input type="checkbox" data-auth-key="usePkce" ${usePkce ? "checked" : ""} /><span>Use PKCE (S256)</span></label>` : ""}
        <label class="auth-field">
          <span class="field-label">Client authentication</span>
          <select data-auth-key="clientAuth">
            <option value="body">Send in request body</option>
            <option value="header">Send as Basic auth header</option>
          </select>
        </label>
        ${isPassword ? field("oauth2", "username", "Username") : ""}
        ${isPassword ? field("oauth2", "password", "Password", { secret: true }) : ""}
        ${field("oauth2", "accessToken", "Static access token (optional)", { secret: true, placeholder: "Leave empty to use the OAuth 2 flow" })}
      </div>
      <div class="oauth-panel">
        <div class="oauth-status-line">
          <span class="field-label">Access token</span>
          <span class="meta oauth-status" data-oauth-status>Checking token…</span>
        </div>
        <div class="oauth-actions">
          ${isCode
            ? '<button class="btn small primary" type="button" data-oauth-action="authorize">Authorize</button>'
            : '<button class="btn small primary" type="button" data-oauth-action="grant">Get token</button>'}
          <button class="btn small ghost" type="button" data-oauth-action="refresh">Refresh token</button>
          <button class="btn small ghost danger" type="button" data-oauth-action="clear">Clear token</button>
        </div>
        <p class="hint oauth-message" data-oauth-message></p>
      </div>`;
    const grantSelect = fields.querySelector("[data-auth-key='grantType']");
    if (grantSelect) grantSelect.value = grant;
    const clientAuthSelect = fields.querySelector("[data-auth-key='clientAuth']");
    if (clientAuthSelect) clientAuthSelect.value = clientAuth;
    note.textContent = "Gets an OAuth 2 access token and sends it in the Authorization header. A static access token turns the flow off.";
  } else {
    fields.innerHTML = '<p class="hint">No auth is added to this request.</p>';
    note.textContent = "";
  }

  fields.querySelectorAll("[data-auth-key]").forEach((input) => {
    const isCheck = input.type === "checkbox";
    const isSelect = input.tagName === "SELECT";
    const eventName = isCheck || isSelect ? "change" : "input";
    input.addEventListener(eventName, () => {
      onWrite(input.dataset.authKey, isCheck ? String(input.checked) : input.value);
      if (type === "oauth2" && input.dataset.authKey === "grantType" && typeof onRerender === "function") {
        onRerender();
      }
    });
  });
  if (type === "oauth2") {
    fields.querySelectorAll("[data-oauth-action]").forEach((button) => {
      button.addEventListener("click", () => {
        runOAuthAction(button.dataset.oauthAction, auth, fields);
      });
    });
    fields.querySelectorAll("[data-auth-key]").forEach((input) => {
      if (input.dataset.authKey === "grantType" || input.tagName === "SELECT" || input.type === "checkbox") return;
      input.addEventListener("change", () => refreshOAuthStatusUi(fields, auth));
    });
    refreshOAuthStatusUi(fields, auth);
  }
}

function authFieldValue(auth, scope, key) {
  const entry = (auth?.[scope] || []).find((field) => field && field.key === key);
  return entry ? entry.value ?? "" : "";
}

function setAuthFieldValue(auth, scope, key, value) {
  if (!Array.isArray(auth[scope])) auth[scope] = [];
  const entry = auth[scope].find((field) => field && field.key === key);
  if (entry) entry.value = value;
  else auth[scope].push({ key, value });
}

/* ------------------------------------------------------------------ */
/* OAuth 2.0                                                          */
/* ------------------------------------------------------------------ */
const OAUTH_FINGERPRINT_KEYS = [
  "authUrl", "accessTokenUrl", "clientAuth", "clientId", "grantType",
  "redirectUri", "scope", "usePkce",
];

function oauthFields(auth) {
  const out = {};
  for (const field of auth?.oauth2 || []) {
    if (field && field.key) out[field.key] = field.value == null ? "" : String(field.value);
  }
  return out;
}

/* Must match the backend key so cached tokens line up. */
function oauthFingerprint(auth) {
  const fields = oauthFields(auth);
  const pairs = OAUTH_FINGERPRINT_KEYS.map((key) => [key, fields[key] ?? ""]);
  pairs.sort((a, b) => {
    if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
    if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
    return 0;
  });
  return JSON.stringify(pairs);
}

function oauthGrantType(auth) {
  return String(oauthFields(auth).grantType || "authorization_code");
}

/* A flow is configured when there is no manual token and the grant needs an endpoint. */
function oauthIsConfigured(auth) {
  if (auth?.type !== "oauth2") return false;
  const fields = oauthFields(auth);
  if (fields.accessToken) return false;
  const grant = fields.grantType || "authorization_code";
  if (grant === "client_credentials" || grant === "password") return Boolean(fields.accessTokenUrl);
  return Boolean(fields.authUrl && fields.accessTokenUrl);
}

function oauthScopeId(scopeId = null) {
  return scopeId || state.activeEnvId || "__global__";
}

/* Fill {{variables}} in OAuth fields before the request goes to the server. */
function oauthResolveAuth(auth, vars = null) {
  if (auth?.type !== "oauth2") return auth;
  const oauth2 = (auth.oauth2 || []).map((field) => ({
    ...field,
    value: field?.value == null ? "" : resolveVars(String(field.value), vars || {}),
  }));
  return { ...auth, oauth2 };
}

function rememberOAuthToken(auth, result) {
  if (!result?.accessToken) return;
  state.oauthTokens.set(oauthFingerprint(auth), {
    accessToken: result.accessToken,
    expiresAt: Number(result.expiresAt) || 0,
    tokenType: result.tokenType || "Bearer",
  });
}

function oauthCachedToken(auth, vars = null) {
  const cached = state.oauthTokens.get(oauthFingerprint(oauthResolveAuth(auth, vars)));
  if (!cached?.accessToken) return null;
  if (cached.expiresAt && cached.expiresAt * 1000 <= Date.now() + 30000) return null;
  return cached;
}

async function oauthStatusRequest(auth, scopeId = null, vars = null) {
  const resolved = oauthResolveAuth(auth, vars);
  return api("/api/oauth/status", {
    method: "POST",
    body: JSON.stringify({ auth: resolved, scopeId: oauthScopeId(scopeId) }),
  });
}

async function fetchOAuthToken(auth, scopeId = null, vars = null) {
  const resolved = oauthResolveAuth(auth, vars);
  let result;
  try {
    result = await api("/api/oauth/ensure", {
      method: "POST",
      body: JSON.stringify({ auth: resolved, scopeId: oauthScopeId(scopeId) }),
    });
  } catch (err) {
    const message = err?.message || String(err);
    if (/Authorization required/i.test(message)) {
      throw new Error("OAuth 2 sign-in is needed. Open the Auth tab and press Authorize or Get token.");
    }
    throw err;
  }
  rememberOAuthToken(resolved, result);
  return result;
}

/* Return a usable flow token, refreshing or fetching one when needed. */
async function oauthEnsureToken(auth, scopeId = null, vars = null) {
  if (!oauthIsConfigured(auth)) return null;
  const cached = oauthCachedToken(auth, vars);
  if (cached) return cached.accessToken;
  const result = await fetchOAuthToken(auth, scopeId, vars);
  return result?.accessToken || null;
}

async function prepareRequestAuth(auth, scopeId = null, vars = null) {
  if (auth?.type !== "oauth2" || !oauthIsConfigured(auth)) return;
  const token = await oauthEnsureToken(auth, scopeId, vars);
  if (!token) throw new Error("OAuth 2 token is missing. Open the Auth tab and get a token.");
}

async function oauthRefreshToken(auth, scopeId = null, vars = null) {
  const resolved = oauthResolveAuth(auth, vars);
  await api("/api/oauth/refresh", {
    method: "POST",
    body: JSON.stringify({ auth: resolved, scopeId: oauthScopeId(scopeId) }),
  });
  state.oauthTokens.delete(oauthFingerprint(resolved));
  return fetchOAuthToken(auth, scopeId, vars);
}

async function oauthGrantToken(auth, scopeId = null, vars = null) {
  const resolved = oauthResolveAuth(auth, vars);
  await api("/api/oauth/grant", {
    method: "POST",
    body: JSON.stringify({ auth: resolved, grantType: oauthGrantType(resolved), scopeId: oauthScopeId(scopeId) }),
  });
  state.oauthTokens.delete(oauthFingerprint(resolved));
  return fetchOAuthToken(auth, scopeId, vars);
}

async function oauthClearToken(auth, scopeId = null, vars = null) {
  const resolved = oauthResolveAuth(auth, vars);
  stopOAuthAuthorizePoll();
  await api("/api/oauth/clear", {
    method: "POST",
    body: JSON.stringify({ auth: resolved, scopeId: oauthScopeId(scopeId) }),
  });
  state.oauthTokens.delete(oauthFingerprint(resolved));
}

let oauthAuthorizePoll = null;

function clearOAuthAuthorizePoll() {
  if (!oauthAuthorizePoll) return;
  clearInterval(oauthAuthorizePoll.timer);
  oauthAuthorizePoll = null;
}

function stopOAuthAuthorizePoll(reason = "Sign-in was cancelled.") {
  if (!oauthAuthorizePoll) return;
  const poll = oauthAuthorizePoll;
  clearOAuthAuthorizePoll();
  if (typeof poll.reject === "function") poll.reject(new Error(reason));
}

/* Open the provider sign-in page and wait for the callback to store a token. */
async function oauthAuthorizeStart(auth, scopeId = null, vars = null, onUpdate = null) {
  stopOAuthAuthorizePoll();
  // Open the window first so the browser keeps the click's pop-up permission.
  let popup = null;
  try {
    popup = window.open("about:blank", "mp-oauth", "width=520,height=720");
  } catch {
    popup = null;
  }
  if (!popup) {
    throw new Error("The sign-in window was blocked. Allow pop-ups for this page, then try again.");
  }
  const resolved = oauthResolveAuth(auth, vars);
  try {
    const before = await oauthStatusRequest(auth, scopeId, vars);
    const info = await api("/api/oauth/authorize-url", {
      method: "POST",
      body: JSON.stringify({ auth: resolved, scopeId: oauthScopeId(scopeId) }),
    });
    if (!info?.url) throw new Error("Could not build the authorization URL.");
    popup.location.href = info.url;
    return await oauthWaitForToken(popup, auth, scopeId, vars, resolved, before, onUpdate);
  } catch (err) {
    try { popup.close(); } catch { /* already closed */ }
    throw err;
  }
}

async function oauthWaitForToken(popup, auth, scopeId, vars, resolved, before, onUpdate) {
  if (typeof onUpdate === "function") onUpdate("Waiting for sign-in in the browser…");
  const startedAt = Date.now();
  const beforeObtained = Number(before?.obtainedAt || 0);
  return new Promise((resolve, reject) => {
    const poll = { timer: null, reject };
    poll.timer = setInterval(async () => {
      if (oauthAuthorizePoll !== poll) {
        clearInterval(poll.timer);
        reject(new Error("Sign-in was cancelled."));
        return;
      }
      if (Date.now() - startedAt > 300000) {
        clearOAuthAuthorizePoll();
        reject(new Error("Sign-in timed out. Try again."));
        return;
      }
      try {
        const status = await oauthStatusRequest(auth, scopeId, vars);
        if (status?.hasToken && !status.expired && Number(status.obtainedAt || 0) !== beforeObtained) {
          clearOAuthAuthorizePoll();
          state.oauthTokens.delete(oauthFingerprint(resolved));
          try {
            await fetchOAuthToken(auth, scopeId, vars);
          } catch { /* the token is still stored on the server */ }
          resolve(status);
          return;
        }
        if (popup?.closed && Date.now() - startedAt > 3000) {
          clearOAuthAuthorizePoll();
          reject(new Error("The sign-in window closed before a token arrived."));
        }
      } catch { /* keep polling */ }
    }, 1000);
    oauthAuthorizePoll = poll;
  });
}

function oauthStatusText(info) {
  if (!info?.hasToken) return "No token yet.";
  const preview = info.accessTokenPreview || "token";
  if (info.expired) {
    return `Token expired (${preview}).${info.hasRefreshToken ? " Press Refresh token." : " Get a new token."}`;
  }
  let left = "";
  if (info.expiresAt && Number(info.expiresAt) > 0) {
    const seconds = Math.max(0, Math.round(Number(info.expiresAt) - Date.now() / 1000));
    left = ` · expires in ${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  }
  return `Token ready · ${preview}${left}`;
}

let oauthStatusSeq = 0;

async function refreshOAuthStatusUi(fields, auth) {
  const statusEl = fields.querySelector("[data-oauth-status]");
  if (!statusEl) return;
  const seq = ++oauthStatusSeq;
  statusEl.textContent = "Checking token…";
  try {
    const info = await oauthStatusRequest(auth, null, collectVars());
    if (seq !== oauthStatusSeq) return;
    statusEl.textContent = oauthStatusText(info);
  } catch (err) {
    if (seq !== oauthStatusSeq) return;
    statusEl.textContent = `Token check failed: ${err?.message || String(err)}`;
  }
}

async function runOAuthAction(action, auth, fields) {
  const statusEl = fields.querySelector("[data-oauth-status]");
  const msgEl = fields.querySelector("[data-oauth-message]");
  const buttons = [...fields.querySelectorAll("[data-oauth-action]")];
  const setMsg = (text, error = false) => {
    if (!msgEl) return;
    msgEl.textContent = text;
    msgEl.classList.toggle("error-text", Boolean(error));
  };
  buttons.forEach((btn) => { btn.disabled = true; });
  if (statusEl) statusEl.textContent = action === "authorize" ? "Waiting for sign-in…" : "Working…";
  setMsg("");
  try {
    const vars = collectVars();
    if (action === "authorize") {
      await oauthAuthorizeStart(auth, null, vars, (text) => {
        if (statusEl) statusEl.textContent = text;
      });
      setMsg("Sign-in complete. Token saved.");
    } else if (action === "grant") {
      await oauthGrantToken(auth, null, vars);
      setMsg("Token received.");
    } else if (action === "refresh") {
      await oauthRefreshToken(auth, null, vars);
      setMsg("Token refreshed.");
    } else if (action === "clear") {
      await oauthClearToken(auth, null, vars);
      setMsg("Token cleared.");
    }
  } catch (err) {
    setMsg(err?.message || String(err), true);
  } finally {
    buttons.forEach((btn) => { btn.disabled = false; });
  }
  await refreshOAuthStatusUi(fields, auth);
}

/* Show the auth fields for the open request. Values use the Postman auth shape. */
function renderAuthEditor(item) {
  stopOAuthAuthorizePoll();
  const auth = item?.request?.auth;
  let type = "inherit";
  if (auth?.type === "noauth" || auth?.type === "none") type = "none";
  else if (AUTH_TYPES.has(auth?.type)) type = auth.type;
  $("#authType").value = type;
  const fields = $("#authFields");
  const note = $("#authNote");

  if (!item) {
    fields.innerHTML = '<p class="hint">Open a request to edit its auth.</p>';
    note.textContent = "";
    return;
  }
  if (type === "inherit") {
    const inherited = effectiveAuth(item);
    fields.innerHTML = inherited
      ? `<p class="hint">Uses <b>${esc(inherited.type)}</b> auth from a collection or folder. Pick a type here to override it.</p>`
      : '<p class="hint">No auth. Auth from the collection or folder applies when one is set.</p>';
    note.textContent = inherited ? "Inherited auth" : "";
    return;
  }
  if (type === "none") {
    fields.innerHTML = '<p class="hint">This request turns auth off, even if a collection or folder sets auth.</p>';
    note.textContent = "No auth is added to this request.";
    return;
  }
  item.request = item.request || {};
  const own = item.request.auth = item.request.auth || { type };
  own.type = type;
  fillAuthFields(own, type, fields, note, writeAuthField, () => {
    if (state.selected === item) renderAuthEditor(state.selected);
  });
}

function writeAuthField(key, value) {
  const item = state.selected;
  const type = $("#authType").value;
  if (!item || !AUTH_TYPES.has(type)) return;
  item.request = item.request || {};
  const auth = item.request.auth = item.request.auth || {};
  auth.type = type;
  setAuthFieldValue(auth, type, key, value);
  markDirty();
}

/* Collection variables: save only rows with a name; values stay as typed. */
function normalizeCollectionVars(variables) {
  const out = [];
  for (const entry of Array.isArray(variables) ? variables : []) {
    const key = String(entry?.key ?? "").trim();
    if (!key) continue;
    const item = { key, value: String(entry?.value ?? "") };
    if (isSecretVar(entry)) item.secret = true;
    out.push(item);
  }
  return out;
}

/* Wire the Secret tick of a variable row: the value field becomes a password field. */
function wireSecretToggle(row, secret) {
  const box = row.querySelector(".e-secret");
  const valueInput = row.querySelector(".e-value");
  box.checked = Boolean(secret);
  valueInput.type = secret ? "password" : "text";
  box.addEventListener("change", () => {
    valueInput.type = box.checked ? "password" : "text";
  });
}

function addScopeVarRow(key = "", value = "", secret = false) {
  const wrap = $("#scopeVarRows");
  if (!wrap) return;
  const row = document.createElement("div");
  row.className = "env-row scope-var-row";
  row.innerHTML =
    '<input class="e-key" placeholder="name" spellcheck="false" />' +
    '<input class="e-value" placeholder="value" spellcheck="false" />' +
    '<label class="secret-toggle" title="Hide this value in the editor, exports, history and reports"><input type="checkbox" class="e-secret" />Secret</label>' +
    '<button class="remove" title="Remove variable" type="button">&#10005;</button>';
  row.querySelector(".e-key").value = key;
  row.querySelector(".e-value").value = value;
  wireSecretToggle(row, secret);
  row.querySelector(".remove").addEventListener("click", () => {
    if (confirmRowRemoval("variable")) row.remove();
  });
  wrap.appendChild(row);
}

function renderScopeVarRows(variables) {
  const wrap = $("#scopeVarRows");
  if (!wrap) return;
  wrap.innerHTML = "";
  for (const entry of Array.isArray(variables) ? variables : []) {
    addScopeVarRow(entry?.key ?? "", entry?.value ?? "", isSecretVar(entry));
  }
}

function collectScopeVarRows() {
  return $$("#scopeVarRows .scope-var-row").map((row) => {
    const entry = {
      key: row.querySelector(".e-key").value.trim(),
      value: row.querySelector(".e-value").value,
    };
    if (row.querySelector(".e-secret")?.checked) entry.secret = true;
    return entry;
  });
}

/* Collection and folder auth/script settings. */
function openScopeSettings(target, title) {
  if (!target) return;
  state.scopeTarget = target;
  state.scopeTargetIsCollection = target === state.activeCollection?.raw;
  state.scopeDraft = {
    auth: JSON.parse(JSON.stringify(target.auth || {})),
    event: JSON.parse(JSON.stringify(target.event || [])),
    variable: JSON.parse(JSON.stringify(target.variable || [])),
  };
  $("#scopeTitle").textContent = title || "Settings";
  const type = AUTH_TYPES.has(state.scopeDraft.auth?.type) ? state.scopeDraft.auth.type : "none";
  $("#scopeAuthType").value = type;
  renderScopeAuthFields();
  const varsSection = $("#scopeVarsSection");
  if (varsSection) varsSection.hidden = !state.scopeTargetIsCollection;
  if (state.scopeTargetIsCollection) renderScopeVarRows(state.scopeDraft.variable);
  $("#scopePre").value = getScript(state.scopeDraft, "prerequest");
  $("#scopeTests").value = getScript(state.scopeDraft, "test");
  showModal("scopeModal");
}

function renderScopeAuthFields() {
  const draft = state.scopeDraft;
  if (!draft) return;
  const type = $("#scopeAuthType").value;
  const fields = $("#scopeAuthFields");
  const note = $("#scopeAuthNote");
  if (type === "none") {
    fields.innerHTML = "<p class=\"hint\">No auth is set at this level. A folder without auth still uses collection auth.<\/p>";
    note.textContent = draft.auth?.type === "noauth" ? "Explicitly no auth" : "No auth set";
    return;
  }
  draft.auth = draft.auth && AUTH_TYPES.has(draft.auth.type) ? draft.auth : { type };
  draft.auth.type = type;
  if (!Array.isArray(draft.auth[type])) draft.auth[type] = [];
  fillAuthFields(draft.auth, type, fields, note, (key, value) => {
    setAuthFieldValue(draft.auth, type, key, value);
  }, () => {
    if (state.scopeDraft === draft) renderScopeAuthFields();
  });
}

function saveScopeSettings() {
  const target = state.scopeTarget;
  const draft = state.scopeDraft;
  if (!target || !draft) return;
  const type = $("#scopeAuthType").value;
  const hadAuth = Boolean(target.auth && target.auth.type);
  if (type === "none") {
    if (hadAuth) draft.auth = { type: "noauth" };
    else draft.auth = null;
  } else if (draft.auth?.type !== type) {
    draft.auth = { type };
  }
  if (draft.auth && (draft.auth.type || Object.keys(draft.auth).length)) target.auth = draft.auth;
  else delete target.auth;
  setScript(draft, "prerequest", $("#scopePre").value);
  setScript(draft, "test", $("#scopeTests").value);
  target.event = draft.event;
  if (state.scopeTargetIsCollection) {
    target.variable = normalizeCollectionVars(collectScopeVarRows());
  }
  state.scopeTarget = null;
  state.scopeTargetIsCollection = false;
  state.scopeDraft = null;
  hideModal("scopeModal");
  markDirty();
  if (state.selected) {
    renderAuthEditor(state.selected);
    renderCurl();
  }
  toast("Settings saved");
}

function loadRequestIntoEditor(item) {
  const req = item.request || {};
  $("#methodSelect").value = (req.method || "GET").toUpperCase();
  $("#urlInput").value = rawUrl(req.url);
  renderHeaderRows(req.header || []);
  renderParamsRows();
  renderAuthEditor(item);
  renderBodyEditor(req.body);
  renderRequestSettings(item);
  renderRequestDataset(item);
  $("#testsInput").value = getScript(item, "test");
  $("#preInput").value = getScript(item, "prerequest");
  syncBodyHighlight();
  syncUrlHighlight();
  syncTestsHighlight();
  syncPreHighlight();
  renderExamples();
  updateSaveExampleButton();
  renderCurl();
}

function clearEditor() {
  $("#methodSelect").value = "GET";
  $("#urlInput").value = "";
  $("#headerRows").innerHTML = "";
  $("#paramsRows").innerHTML = "";
  renderAuthEditor(null);
  renderBodyEditor(null);
  renderRequestSettings(null);
  renderRequestDataset(null);
  $("#testsInput").value = "";
  $("#preInput").value = "";
  state.lastResult = null;
  state.lastResultItem = null;
  renderExamples();
  updateSaveExampleButton();
  resetResponseTools();
  $("#responseHeaders").innerHTML = "";
  $("#testResults").innerHTML = "";
  $("#consoleLogs").textContent = "";
  $("#statusChip").textContent = "No response";
  $("#statusChip").className = "status-chip muted";
  $("#timeLabel").textContent = "";
  $("#sizeLabel").textContent = "";
  syncBodyHighlight();
  syncUrlHighlight();
  syncTestsHighlight();
  syncPreHighlight();
  renderCurl();
}

/* ---------------- Query params tab ---------------- */
function renderParamsRows() {
  const wrap = $("#paramsRows");
  if (!wrap) return;
  wrap.innerHTML = "";
  if (!state.selected) return;
  for (const param of readRequestParams(state.selected)) addParamRow(param.key, param.value, param.disabled);
}

function addParamRow(key = "", value = "", disabled = false) {
  const wrap = $("#paramsRows");
  if (!wrap) return;
  const row = document.createElement("div");
  row.className = "header-row param-row";
  row.innerHTML =
    '<input type="checkbox" class="h-check" title="Send this param" />' +
    '<input class="h-key" placeholder="Key" spellcheck="false" />' +
    '<input class="h-value" placeholder="Value" spellcheck="false" />' +
    '<button class="remove" title="Remove param" type="button">&#10005;</button>';
  row.querySelector(".h-check").checked = !disabled;
  row.querySelector(".h-key").value = key;
  row.querySelector(".h-value").value = value;
  row.querySelector(".h-check").addEventListener("change", syncParamsFromRows);
  row.querySelector(".remove").addEventListener("click", () => {
    if (!confirmRowRemoval("query parameter")) return;
    row.remove();
    syncParamsFromRows();
  });
  row.querySelectorAll("input:not(.h-check)").forEach((input) => input.addEventListener("input", syncParamsFromRows));
  wrap.appendChild(row);
}

function syncParamsFromRows() {
  if (!state.selected) return;
  const params = $$("#paramsRows .param-row").map((row) => ({
    key: row.querySelector(".h-key").value,
    value: row.querySelector(".h-value").value,
    disabled: !row.querySelector(".h-check").checked,
  }));
  const full = writeRequestParams(state.selected, params);
  const input = $("#urlInput");
  if (input && input.value !== full) input.value = full;
  syncUrlHighlight();
  markDirty();
}

/* ---------------- Body editor ---------------- */
function updateBodyEditorVisibility() {
  const mode = $("#bodyType")?.value || "none";
  const showRaw = mode === "raw";
  const rawWrap = $("#bodyRawWrap");
  if (rawWrap) rawWrap.hidden = !showRaw;
  const langWrap = $("#bodyRawLangWrap");
  if (langWrap) langWrap.hidden = !showRaw;
  const formatBtn = $("#formatBodyBtn");
  if (formatBtn) formatBtn.hidden = !showRaw;
  const wraps = { urlencoded: "#bodyUrlencodedWrap", formdata: "#bodyFormdataWrap", file: "#bodyFileWrap", none: "#bodyNoneWrap" };
  for (const [key, selector] of Object.entries(wraps)) {
    const el = $(selector);
    if (el) el.hidden = mode !== key;
  }
}

function renderBodyEditor(spec) {
  if (!$("#bodyType")) return;
  const mode = bodyModeOf(spec);
  $("#bodyType").value = mode;
  $("#bodyRawLang").value = rawLanguageOf(spec);
  $("#bodyInput").value = mode === "raw" ? spec?.raw || "" : "";
  renderBodyFieldRows("urlencoded", mode === "urlencoded" ? spec?.urlencoded || [] : []);
  renderBodyFieldRows("formdata", mode === "formdata" ? spec?.formdata || [] : []);
  renderBinaryFileField(mode === "file" ? spec?.file || {} : {});
  $("#bodyFormatNote").textContent = mode === "raw" ? "Raw body" : "";
  updateBodyEditorVisibility();
  syncBodyHighlight();
}

function renderBinaryFileField(file) {
  const note = $("#bodyFileNote");
  const clear = $("#bodyFileClearBtn");
  if (!note) return;
  const name = file?.fileName || file?.src || "";
  note.textContent = name ? `${name}${file?.data ? "" : " (not saved in this browser)"}` : "No file chosen";
  if (clear) clear.hidden = !name;
  const input = $("#bodyFileInput");
  if (input) input.value = "";
}

function readFileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || "");
      resolve(text.includes(",") ? text.slice(text.indexOf(",") + 1) : text);
    };
    reader.onerror = () => reject(reader.error || new Error("File read failed"));
    reader.readAsDataURL(file);
  });
}

function renderBodyFieldRows(kind, fields) {
  const wrap = $(kind === "urlencoded" ? "#urlencodedRows" : "#formdataRows");
  if (!wrap) return;
  wrap.innerHTML = "";
  for (const field of fields || []) addBodyFieldRow(kind, field);
}

function addBodyFieldRow(kind, field = {}) {
  const wrap = $(kind === "urlencoded" ? "#urlencodedRows" : "#formdataRows");
  if (!wrap) return;
  const isFormdata = kind === "formdata";
  const type = field.type === "file" ? "file" : "text";
  const row = document.createElement("div");
  row.className = "header-row body-field-row";
  row.dataset.kind = kind;
  row._file = {
    src: field.src || "",
    fileName: field.fileName || "",
    contentType: field.contentType || "",
    data: field.data || "",
  };
  const typeSelect = isFormdata
    ? `<select class="bf-type" title="Field type"><option value="text">Text</option><option value="file">File</option></select>`
    : "";
  const fileWrap = isFormdata
    ? `<span class="bf-file-wrap" hidden><button class="btn small ghost bf-choose" type="button">Choose file</button>` +
      `<input class="bf-file" type="file" hidden /><span class="bf-file-name"></span></span>`
    : "";
  row.innerHTML =
    '<input type="checkbox" class="bf-check" title="Send this field" />' +
    '<input class="bf-key" placeholder="Key" spellcheck="false" />' +
    typeSelect +
    '<input class="bf-value" placeholder="Value" spellcheck="false" />' +
    fileWrap +
    '<button class="remove" title="Remove field" type="button">&#10005;</button>';
  row.querySelector(".bf-check").checked = !field.disabled;
  row.querySelector(".bf-key").value = field.key || "";
  if (isFormdata) {
    const select = row.querySelector(".bf-type");
    select.value = type;
    const valueInput = row.querySelector(".bf-value");
    const fileBox = row.querySelector(".bf-file-wrap");
    const fileName = row.querySelector(".bf-file-name");
    const fileInput = row.querySelector(".bf-file");
    const applyTypeView = () => {
      const isFile = select.value === "file";
      valueInput.hidden = isFile;
      fileBox.hidden = !isFile;
      const name = row._file.fileName || row._file.src || "";
      fileName.textContent = name || "No file chosen";
    };
    valueInput.value = field.value ?? "";
    if (type === "file") fileInput.dataset.loaded = "1";
    applyTypeView();
    select.addEventListener("change", () => {
      applyTypeView();
      syncBodyFields(kind);
    });
    row.querySelector(".bf-choose").addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", async () => {
      const picked = fileInput.files?.[0];
      if (!picked) return;
      try {
        const data = await readFileBase64(picked);
        row._file = { src: picked.name, fileName: picked.name, contentType: picked.type || "", data };
        fileName.textContent = picked.name;
        syncBodyFields(kind);
      } catch (err) {
        toast(err.message || "File read failed", true);
      }
    });
  } else {
    row.querySelector(".bf-value").value = field.value ?? "";
  }
  row.querySelector(".bf-check").addEventListener("change", () => syncBodyFields(kind));
  row.querySelectorAll(".bf-key, .bf-value").forEach((input) => input.addEventListener("input", () => syncBodyFields(kind)));
  row.querySelector(".remove").addEventListener("click", () => {
    if (!confirmRowRemoval("body field")) return;
    row.remove();
    syncBodyFields(kind);
  });
  wrap.appendChild(row);
}

function collectBodyFieldRows(kind) {
  const selector = kind === "urlencoded" ? "#urlencodedRows .body-field-row" : "#formdataRows .body-field-row";
  return $$(selector).map((row) => {
    const key = row.querySelector(".bf-key").value;
    const out = { key, type: kind === "formdata" ? row.querySelector(".bf-type").value : "text" };
    if (!row.querySelector(".bf-check").checked) out.disabled = true;
    if (kind === "formdata" && out.type === "file") {
      const f = row._file || {};
      if (f.src) out.src = f.src;
      if (f.fileName) out.fileName = f.fileName;
      if (f.contentType) out.contentType = f.contentType;
      if (f.data) out.data = f.data;
    } else {
      out.value = row.querySelector(".bf-value").value;
    }
    return out;
  });
}

function syncBodyFields(kind) {
  if (!state.selected) return;
  const body = ensureBody(state.selected, kind);
  body[kind] = collectBodyFieldRows(kind);
  markDirty();
}

/* One number per line, joined with a newline: "1\n2\n3". */
function lineNumbers(count) {
  let text = "";
  for (let i = 1; i <= count; i += 1) text += (i === 1 ? "" : "\n") + i;
  return text;
}

/* Keep the gutter numbers in step with an editor, and scroll them together. */
function syncGutter(gutterId, value, scrollTop) {
  const gutter = $(gutterId);
  if (!gutter) return;
  const count = String(value ?? "").split("\n").length;
  if (gutter.dataset.count !== String(count)) {
    gutter.textContent = lineNumbers(count);
    gutter.dataset.count = String(count);
  }
  gutter.scrollTop = scrollTop;
}

function syncBodyHighlight() {
  const input = $("#bodyInput");
  const highlight = $("#bodyHighlight");
  if (!input || !highlight) return;
  highlight.innerHTML = highlightJson(input.value) || " ";
  highlight.scrollTop = input.scrollTop;
  highlight.scrollLeft = input.scrollLeft;
  syncGutter("#bodyGutter", input.value, input.scrollTop);
}

function syncUrlHighlight() {
  const input = $("#urlInput");
  const highlight = $("#urlHighlight");
  if (!input || !highlight) return;
  highlight.innerHTML = highlightVars(input.value) || " ";
  highlight.scrollLeft = input.scrollLeft;
}

function syncScriptHighlight(inputId, highlightId, gutterId) {
  const input = $(inputId);
  const highlight = $(highlightId);
  if (!input || !highlight) return;
  highlight.innerHTML = highlightScript(input.value) || " ";
  highlight.scrollTop = input.scrollTop;
  highlight.scrollLeft = input.scrollLeft;
  syncGutter(gutterId, input.value, input.scrollTop);
}

function syncTestMatrixHighlight() {
  const input = $("#testMatrixInput");
  const highlight = $("#testMatrixHighlight");
  if (!input || !highlight) return;
  highlight.innerHTML = highlightMermaid(input.value) || " ";
  highlight.scrollTop = input.scrollTop;
  highlight.scrollLeft = input.scrollLeft;
  syncGutter("#testMatrixGutter", input.value, input.scrollTop);
}

function syncTestsHighlight() { syncScriptHighlight("#testsInput", "#testsHighlight", "#testsGutter"); }
function syncPreHighlight() { syncScriptHighlight("#preInput", "#preHighlight", "#preGutter"); }

function writeBodyValue(value) {
  if (!state.selected) return;
  const body = ensureBody(state.selected, "raw");
  body.raw = value;
  markDirty();
}

function beautifyBody() {
  if (!state.selected) { toast("Select a request first", true); return; }
  const value = $("#bodyInput").value.trim();
  if (!value) { toast("Body is empty", true); return; }
  try {
    const pretty = JSON.stringify(JSON.parse(value), null, 2);
    $("#bodyInput").value = pretty;
    syncBodyHighlight();
    writeBodyValue(pretty);
    toast("Body beautified");
  } catch {
    toast("Body is not valid JSON", true);
  }
}

function insertStarterTests() {
  if (!state.selected) { toast("Select a request first", true); return; }
  const input = $("#testsInput");
  if (input.value.trim() && !window.confirm("Replace the current test script with the starter tests?")) return;
  input.value = STARTER_TESTS;
  syncTestsHighlight();
  setScript(state.selected, "test", STARTER_TESTS);
  markDirty();
  toast("Starter tests inserted");
}

function renderHeaderRows(headers) {
  const wrap = $("#headerRows");
  wrap.innerHTML = "";
  for (const header of headers) addHeaderRow(header.key || "", header.value || "", header.disabled);
}

function numberHeaderRows() {
  $$("#headerRows .header-row").forEach((row, index) => {
    const badge = row.querySelector(".row-index");
    if (badge) badge.textContent = String(index + 1);
  });
}

function addHeaderRow(key = "", value = "", disabled = false) {
  const row = document.createElement("div");
  row.className = "header-row";
  row.innerHTML =
    '<span class="row-index" aria-hidden="true"></span>' +
    '<input class="h-key" placeholder="Header" spellcheck="false" />' +
    '<input class="h-value" placeholder="Value" spellcheck="false" />' +
    '<button class="remove" title="Remove header" type="button">&#10005;</button>';
  row.querySelector(".h-key").value = key;
  row.querySelector(".h-value").value = value;
  row.dataset.disabled = disabled ? "1" : "";
  row.querySelector(".remove").addEventListener("click", () => {
    if (!confirmRowRemoval("header")) return;
    row.remove();
    numberHeaderRows();
    syncHeaders();
  });
  row.querySelectorAll("input").forEach((input) => input.addEventListener("input", syncHeaders));
  $("#headerRows").appendChild(row);
  numberHeaderRows();
}

function syncHeaders() {
  if (!state.selected) return;
  state.selected.request.header = $$("#headerRows .header-row").map((row) => {
    const header = {
      key: row.querySelector(".h-key").value,
      value: row.querySelector(".h-value").value,
    };
    if (row.dataset.disabled) header.disabled = true;
    return header;
  });
  markDirty();
}

function setSaveStatus(text, kind = "") {
  const el = $("#saveStatus");
  if (!el) return;
  el.textContent = text;
  el.className = "save-status" + (kind ? ` ${kind}` : "");
}

function cancelPendingSave() {
  clearTimeout(state.saveTimer);
  state.saveTimer = null;
  state.pendingSaveCol = null;
}

function markDirty() {
  renderCurl();
  cancelPendingSave();
  const col = state.activeCollection;
  if (!col) return;
  state.pendingSaveCol = col;
  setSaveStatus("Unsaved", "dirty");
  state.saveTimer = setTimeout(() => {
    cancelPendingSave();
    setSaveStatus("Saving…", "saving");
    saveCollection(col);
  }, 700);
}

/* Send a pending auto-save when the page closes or reloads. keepalive lets
   the request finish after the page is gone. */
function flushPendingSave() {
  const col = state.pendingSaveCol;
  if (!state.saveTimer || !col) return;
  cancelPendingSave();
  fetch(`/api/collections/${col.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ collection: col.raw }),
    keepalive: true,
  }).catch(() => {});
}

async function saveCollection(col = state.activeCollection) {
  if (!col) return false;
  if (state.activeCollection?.id === col.id) setSaveStatus("Saving…", "saving");
  try {
    await api(`/api/collections/${col.id}`, {
      method: "PUT",
      body: JSON.stringify({ collection: col.raw }),
    });
    if (state.activeCollection?.id === col.id) setSaveStatus("Saved", "saved");
    return true;
  } catch (err) {
    if (state.activeCollection?.id === col.id) setSaveStatus("Save failed", "error");
    toast(`Save failed: ${err.message}`, true);
    return false;
  }
}

async function saveCurrentRequest() {
  if (!state.selected) {
    toast("Open a request first", true);
    return;
  }
  cancelPendingSave();
  const name = state.selected.name || "Request";
  const ok = await saveCollection(state.activeCollection);
  if (ok) toast(`Saved "${name}"`);
}

/* ------------------------------------------------------------------ */
/* Saved examples                                                     */
/* ------------------------------------------------------------------ */
function exampleList(item) {
  return Array.isArray(item?.examples) ? item.examples : [];
}

/* Copy one response onto the request item as a saved example. */
function createExample(item, result, name) {
  const list = Array.isArray(item.examples) ? item.examples : (item.examples = []);
  const requested = String(name || "").trim();
  let label = requested || `Example ${list.length + 1}`;
  const used = new Set(list.map((example) => example.name));
  if (used.has(label)) {
    let count = 2;
    while (used.has(`${label} (${count})`)) count += 1;
    label = `${label} (${count})`;
  }
  const example = {
    id: `ex-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: label,
    savedAt: Date.now(),
    status: result?.status ?? null,
    statusText: result?.statusText || "",
    timeMs: Number(result?.timeMs) || 0,
    headers: Array.isArray(result?.headers)
      ? result.headers.map(([key, value]) => [String(key), String(value)])
      : [],
    body: typeof result?.body === "string" ? result.body : "",
  };
  list.push(example);
  return example;
}

function deleteExample(item, id) {
  if (!item || !Array.isArray(item.examples)) return false;
  const next = item.examples.filter((example) => example.id !== id);
  if (next.length === item.examples.length) return false;
  item.examples = next;
  return true;
}

function formatExampleTime(at) {
  const date = new Date(Number(at) || 0);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
}

function updateSaveExampleButton() {
  const btn = $("#saveExampleBtn");
  if (!btn) return;
  const result = state.lastResult;
  btn.disabled = !(
    state.selected && result && state.lastResultItem === state.selected &&
    !result.error && result.status !== null && result.status !== undefined
  );
  updateDiffButton();
}

function saveExampleFromResponse() {
  const item = state.selected;
  const result = state.lastResult;
  if (!item || !result || state.lastResultItem !== item) {
    toast("Send the request first", true);
    return;
  }
  if (result.error || result.status === null || result.status === undefined) {
    toast("An example needs a response", true);
    return;
  }
  const suggested = `Example ${exampleList(item).length + 1}`;
  const name = window.prompt("Example name", suggested);
  if (name === null) return;
  const example = createExample(item, result, name);
  renderExamples();
  markDirty();
  toast(`Saved example "${example.name}"`);
}

function deleteExampleFromItem(item, id) {
  if (!deleteExample(item, id)) return;
  renderExamples();
  markDirty();
  toast("Example deleted");
}

function renderExamples() {
  updateDiffButton();
  const wrap = $("#examplesWrap");
  if (!wrap) return;
  const item = state.selected;
  if (!item) {
    wrap.innerHTML = '<p class="empty">Open a request to see its examples.</p>';
    return;
  }
  const examples = exampleList(item);
  if (!examples.length) {
    wrap.innerHTML = '<p class="empty">No examples yet. Send the request, then press <b>Save example</b> above the response.</p>';
    return;
  }
  wrap.innerHTML = "";
  examples.forEach((example, index) => {
    const card = document.createElement("section");
    card.className = "example-card";
    const ok = example.status !== null && example.status !== undefined;
    const statusText = ok ? `${example.status} ${example.statusText || ""}`.trim() : "No status";
    const header = document.createElement("div");
    header.className = "example-head";
    header.innerHTML =
      `<span class="example-name">${esc(example.name || `Example ${index + 1}`)}</span>` +
      `<span class="status-chip ${ok ? (example.status < 400 ? "ok" : "bad") : "muted"}">${esc(statusText)}</span>` +
      `<span class="meta example-time">${esc(formatExampleTime(example.savedAt))}${example.timeMs ? ` \u00b7 ${example.timeMs} ms` : ""}</span>`;
    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn small ghost danger example-delete";
    del.textContent = "Delete";
    del.title = `Delete example "${example.name || ""}"`;
    del.addEventListener("click", () => deleteExampleFromItem(item, example.id));
    header.appendChild(del);
    card.appendChild(header);

    const body = String(example.body ?? "");
    const pre = document.createElement("pre");
    pre.className = "example-body";
    pre.innerHTML = body ? highlightJson(prettyBody(body)) : '<span class="meta">Empty body</span>';
    card.appendChild(pre);

    if (example.headers?.length) {
      const details = document.createElement("details");
      details.className = "example-headers";
      const summary = document.createElement("summary");
      summary.textContent = `Headers (${example.headers.length})`;
      details.appendChild(summary);
      const table = document.createElement("div");
      table.innerHTML = renderHeaderTable(example.headers);
      details.appendChild(table);
      card.appendChild(details);
    }
    wrap.appendChild(card);
  });
}

/* ------------------------------------------------------------------ */
/* Check Diff                                                         */
/* ------------------------------------------------------------------ */
const DIFF_CURRENT_ID = "__current";
const DIFF_MANUAL_ID = "__manual";
const DIFF_MAX_ROWS = 1000;

/* A pasted block of text that is compared instead of a response. */
function diffManualSource(id, label, text) {
  return {
    id,
    label,
    manual: true,
    status: null,
    statusText: "",
    timeMs: 0,
    headers: [],
    body: typeof text === "string" ? text : "",
  };
}

/* One comparable response from a result or an example. */
function diffSource(id, label, result) {
  if (!result || result.error || result.status === null || result.status === undefined) return null;
  return {
    id,
    label,
    status: result.status,
    statusText: result.statusText || "",
    timeMs: Number(result.timeMs) || 0,
    headers: Array.isArray(result.headers) ? result.headers : [],
    body: typeof result.body === "string" ? result.body : "",
  };
}

function diffCurrentResponse(item = state.selected) {
  if (!item || !state.lastResult || state.lastResultItem !== item) return null;
  return diffSource(DIFF_CURRENT_ID, "Current response", state.lastResult);
}

/* Live responses from "Run live" for one request, newest last. */
function diffLiveSources(item = state.selected) {
  if (!item) return [];
  const list = state.diffLive.get(item);
  return Array.isArray(list) ? list : [];
}

/* Responses that can be compared for one request: saved examples, the open
   response when it is this request, then live responses from "Run live". */
function diffSources(item = state.selected) {
  const sources = [];
  for (const example of exampleList(item)) {
    sources.push({
      id: example.id,
      label: example.name || "Example",
      status: example.status ?? null,
      statusText: example.statusText || "",
      timeMs: Number(example.timeMs) || 0,
      headers: Array.isArray(example.headers) ? example.headers : [],
      body: typeof example.body === "string" ? example.body : "",
    });
  }
  const current = diffCurrentResponse(item);
  if (current) sources.push(current);
  sources.push(...diffLiveSources(item));
  return sources;
}

/* All requests in the active collection with their folder path. */
function diffRequestNodes() {
  return flattenRequests(state.activeCollection?.raw?.item || []);
}

function updateDiffButton() {
  const btn = $("#diffResponseBtn");
  if (!btn) return;
  btn.disabled = diffSources().length < 2;
}

function splitDiffLines(text) {
  if (!text) return [];
  return String(text).replace(/\r\n?/g, "\n").split("\n");
}

/* Pair each removed line with the next added line as one changed row. */
function simplifyDiffRows(rows) {
  const out = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (row.type === "del" && rows[i + 1]?.type === "add") {
      out.push({ type: "change", left: row.left, right: rows[i + 1].right, leftNo: row.leftNo, rightNo: rows[i + 1].rightNo });
      i += 1;
    } else if (row.type === "add" && rows[i + 1]?.type === "del") {
      out.push({ type: "change", left: rows[i + 1].left, right: row.right, leftNo: rows[i + 1].leftNo, rightNo: row.rightNo });
      i += 1;
    } else {
      out.push(row);
    }
  }
  return out;
}

/* Line diff with LCS. Very large inputs use a positional diff instead. */
function diffLines(leftText, rightText) {
  const a = splitDiffLines(leftText);
  const b = splitDiffLines(rightText);
  const n = a.length;
  const m = b.length;
  if (n * m > 2000000) {
    const rows = [];
    const max = Math.max(n, m);
    for (let i = 0; i < max; i += 1) {
      const l = i < n ? a[i] : null;
      const r = i < m ? b[i] : null;
      if (l === r) rows.push({ type: "same", left: l, right: r, leftNo: i + 1, rightNo: i + 1 });
      else if (l === null) rows.push({ type: "add", left: null, right: r, leftNo: null, rightNo: i + 1 });
      else if (r === null) rows.push({ type: "del", left: l, right: null, leftNo: i + 1, rightNo: null });
      else rows.push({ type: "change", left: l, right: r, leftNo: i + 1, rightNo: i + 1 });
    }
    return simplifyDiffRows(rows);
  }
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const raw = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      raw.push({ type: "same", left: a[i], right: b[j], leftNo: i + 1, rightNo: j + 1 });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      raw.push({ type: "del", left: a[i], right: null, leftNo: i + 1, rightNo: null });
      i += 1;
    } else {
      raw.push({ type: "add", left: null, right: b[j], leftNo: null, rightNo: j + 1 });
      j += 1;
    }
  }
  while (i < n) { raw.push({ type: "del", left: a[i], right: null, leftNo: i + 1, rightNo: null }); i += 1; }
  while (j < m) { raw.push({ type: "add", left: null, right: b[j], leftNo: null, rightNo: j + 1 }); j += 1; }
  return simplifyDiffRows(raw);
}

function diffResponseBodies(left, right) {
  const rows = diffLines(prettyBody(left.body || ""), prettyBody(right.body || ""));
  const stats = { changed: 0, added: 0, removed: 0 };
  for (const row of rows) {
    if (row.type === "change") stats.changed += 1;
    else if (row.type === "add") stats.added += 1;
    else if (row.type === "del") stats.removed += 1;
  }
  return { rows, stats };
}

function diffHeaderMap(headers) {
  const map = new Map();
  for (const pair of headers || []) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    map.set(String(pair[0]).toLowerCase(), { key: String(pair[0]), value: String(pair[1]) });
  }
  return map;
}

/* Header rows that differ: added, removed or changed values. */
function diffHeaders(leftHeaders, rightHeaders) {
  const a = diffHeaderMap(leftHeaders);
  const b = diffHeaderMap(rightHeaders);
  const keys = [...new Set([...a.keys(), ...b.keys()])].sort();
  const rows = [];
  for (const key of keys) {
    const left = a.get(key);
    const right = b.get(key);
    if (left && right && left.value === right.value) continue;
    if (left && right) rows.push({ type: "change", key: left.key, left: left.value, right: right.value });
    else if (left) rows.push({ type: "removed", key: left.key, left: left.value, right: "" });
    else rows.push({ type: "added", key: right.key, left: "", right: right.value });
  }
  return rows;
}

function diffStatusText(response) {
  if (response.status === null || response.status === undefined) return "No status";
  return `${response.status} ${response.statusText || ""}`.trim();
}

function diffRowHtml(row) {
  const leftMark = row.type === "del" || row.type === "change" ? "- " : "  ";
  const rightMark = row.type === "add" || row.type === "change" ? "+ " : "  ";
  const leftText = row.left === null ? "" : leftMark + row.left;
  const rightText = row.right === null ? "" : rightMark + row.right;
  const leftClass = row.type === "change" || row.type === "del" ? " diff-left-changed" : "";
  const rightClass = row.type === "change" || row.type === "add" ? " diff-right-changed" : "";
  return `<tr class="diff-row diff-${row.type}">
    <td class="diff-no">${row.leftNo ?? ""}</td><td class="diff-cell${leftClass}">${esc(leftText)}</td>
    <td class="diff-no">${row.rightNo ?? ""}</td><td class="diff-cell${rightClass}">${esc(rightText)}</td>
  </tr>`;
}

function selectedDiffResponse(id, item) {
  const source = diffSources(item).find((entry) => entry.id === id);
  return source ? maskDeep(source) : null;
}

/* Method, URL, headers and body that the request would send right now. */
function diffRequestInfo(item) {
  const req = item?.request || {};
  let built = null;
  try { built = buildRequest(item, collectVars()); } catch { built = null; }
  const method = built?.method || String(req.method || "GET").toUpperCase();
  const url = built?.url || rawUrl(req.url);
  const headers = built ? Object.entries(built.headers || {}) : [];
  const body = built ? String(built.previewBody || built.body || "") : "";
  return maskDeep({ method, url, headers, body });
}

function diffHeaderTableHtml(rows, leftLabel, rightLabel) {
  if (!rows.length) return "";
  return `<table class="diff-headers">
    <thead><tr><th>Header</th><th>${esc(leftLabel)}</th><th>${esc(rightLabel)}</th></tr></thead>
    <tbody>${rows.map((row) => `<tr class="diff-${row.type}">
      <td class="hv">${esc(row.key)}</td>
      <td>${row.left ? esc(row.left) : '<span class="meta">—</span>'}</td>
      <td>${row.right ? esc(row.right) : '<span class="meta">—</span>'}</td>
    </tr>`).join("")}</tbody>
  </table>`;
}

function diffBodyTableHtml(rows, leftLabel, rightLabel) {
  const shown = rows.slice(0, DIFF_MAX_ROWS);
  const truncated = rows.length > shown.length
    ? `<p class="hint diff-truncated">Showing the first ${DIFF_MAX_ROWS} lines of ${rows.length}. The counts above cover all lines.</p>`
    : "";
  return `<table class="diff-table">
    <colgroup><col style="width:44px" /><col /><col style="width:44px" /><col /></colgroup>
    <thead><tr><th class="diff-no"></th><th>${esc(leftLabel)}</th><th class="diff-no"></th><th>${esc(rightLabel)}</th></tr></thead>
    <tbody>${shown.map(diffRowHtml).join("")}</tbody>
  </table>${truncated}`;
}

function diffBodyStatsHtml(stats) {
  return `${stats.changed} changed, ${stats.added} added, ${stats.removed} removed lines`;
}

function renderDiff() {
  const wrap = $("#diffBody");
  const meta = $("#diffMeta");
  const summary = $("#diffSummary");
  if (!wrap || !meta || !summary) return;
  const leftItem = state.diffLeftRequest || state.selected;
  const rightItem = state.diffRightRequest || leftItem;
  const leftSel = $("#diffLeftSelect");
  const rightSel = $("#diffRightSelect");
  const leftValue = leftSel?.value || "";
  const rightValue = rightSel?.value || "";
  const leftManual = leftValue === DIFF_MANUAL_ID;
  const rightManual = rightValue === DIFF_MANUAL_ID;
  const left = leftManual
    ? diffManualSource(DIFF_MANUAL_ID, "Manual text", state.diffManualLeft)
    : (leftValue ? selectedDiffResponse(leftValue, leftItem) : null);
  const right = rightManual
    ? diffManualSource(DIFF_MANUAL_ID, "Manual text", state.diffManualRight)
    : (rightValue ? selectedDiffResponse(rightValue, rightItem) : null);
  if (!left || !right) {
    const which = !left && !right ? "both sides" : (!left ? "the left side" : "the right side");
    wrap.innerHTML = `<p class="empty">No response for ${which}. Pick a saved example or current response, press <b>Run … live</b>, or pick <b>Manual text</b> and paste text.</p>`;
    meta.innerHTML = "";
    summary.textContent = "";
    return;
  }

  /* Manual text: compare only the pasted text on both sides. */
  if (leftManual || rightManual) {
    const manualDiff = diffResponseBodies(left, right);
    const manualStats = manualDiff.stats;
    const manualChanged = manualStats.changed + manualStats.added + manualStats.removed > 0;
    const leftLabel = leftManual ? "Manual text" : left.label;
    const rightLabel = rightManual ? "Manual text" : right.label;
    summary.textContent = manualChanged
      ? `Text: ${diffBodyStatsHtml(manualStats)}`
      : (manualDiff.rows.length ? "Texts are identical" : "Both sides are empty");
    meta.innerHTML = `<div class="diff-line"><span class="field-label">Compare</span><span class="meta">${esc(leftLabel)} → ${esc(rightLabel)}</span><span class="meta">${manualChanged ? "changed" : "same"}</span></div>`;
    if (!manualChanged) {
      wrap.innerHTML = manualDiff.rows.length
        ? `<p class="diff-same">Texts are identical (${manualDiff.rows.length} line${manualDiff.rows.length === 1 ? "" : "s"}).</p>`
        : '<p class="empty">Both sides are empty.</p>';
      return;
    }
    wrap.innerHTML = diffBodyTableHtml(manualDiff.rows, `Left: ${leftLabel}`, `Right: ${rightLabel}`);
    return;
  }

  const leftReq = diffRequestInfo(leftItem);
  const rightReq = diffRequestInfo(rightItem);
  const methodChanged = leftReq.method !== rightReq.method;
  const urlChanged = leftReq.url !== rightReq.url;
  const reqHeaderRows = diffHeaders(leftReq.headers, rightReq.headers);
  const reqBodyDiff = diffResponseBodies(leftReq, rightReq);
  const reqStats = reqBodyDiff.stats;
  const reqBodyChanged = reqStats.changed + reqStats.added + reqStats.removed > 0;
  const reqChanged = methodChanged || urlChanged || reqHeaderRows.length > 0 || reqBodyChanged;

  const statusText = `${diffStatusText(left)} → ${diffStatusText(right)}`;
  const statusChanged = left.status !== right.status || (left.statusText || "") !== (right.statusText || "");
  const headerRows = diffHeaders(left.headers, right.headers);
  const bodyDiff = diffResponseBodies(left, right);
  const { stats } = bodyDiff;
  const bodyChanged = stats.changed + stats.added + stats.removed > 0;

  const parts = [];
  parts.push(reqChanged ? "Request differs" : "Request is identical");
  parts.push(statusChanged ? `Status changed: ${statusText}` : `Status is the same: ${diffStatusText(left)}`);
  parts.push(headerRows.length ? `${headerRows.length} header difference${headerRows.length === 1 ? "" : "s"}` : "Headers are identical");
  parts.push(bodyChanged ? `Body: ${diffBodyStatsHtml(stats)}` : "Bodies are identical");
  summary.textContent = parts.join(" · ");

  const reqParts = [];
  reqParts.push(methodChanged ? `method ${leftReq.method} → ${rightReq.method}` : `method ${leftReq.method}`);
  reqParts.push(urlChanged ? "URL changed" : "URL same");
  if (reqHeaderRows.length) reqParts.push(`${reqHeaderRows.length} header difference${reqHeaderRows.length === 1 ? "" : "s"}`);
  if (reqBodyChanged) reqParts.push(`body: ${diffBodyStatsHtml(reqStats)}`);
  const reqHtml = `
    <div class="diff-section">
      <div class="diff-line"><span class="field-label">Request</span>${reqParts.join(" · ")}<span class="meta">${reqChanged ? "changed" : "same"}</span></div>
      ${reqChanged ? `
        <div class="diff-url-line"><span class="meta">${esc(leftReq.method)} ${esc(leftReq.url)}</span><span class="diff-arrow">→</span><span class="meta">${esc(rightReq.method)} ${esc(rightReq.url)}</span></div>
        ${diffHeaderTableHtml(reqHeaderRows, `Left: ${leftReq.method} ${leftItem?.name || ""}`, `Right: ${rightReq.method} ${rightItem?.name || ""}`)}
        ${reqBodyChanged ? diffBodyTableHtml(reqBodyDiff.rows, "Left request body", "Right request body") : ""}` : ""}
    </div>`;

  const statusChip = (text, changed) => `<span class="status-chip ${changed ? "muted" : "ok"}">${esc(text)}</span>`;
  meta.innerHTML = `
    ${reqHtml}
    <div class="diff-line"><span class="field-label">Status</span>${statusChip(diffStatusText(left), statusChanged)}<span class="diff-arrow">→</span>${statusChip(diffStatusText(right), statusChanged)}<span class="meta">${statusChanged ? "changed" : "same"}</span></div>
    <div class="diff-line"><span class="field-label">Time</span><span class="meta">${left.timeMs} ms → ${right.timeMs} ms</span></div>
    ${diffHeaderTableHtml(headerRows, `Left: ${left.label}`, `Right: ${right.label}`)}`;

  if (!bodyChanged) {
    wrap.innerHTML = bodyDiff.rows.length
      ? `<p class="diff-same">Bodies are identical (${bodyDiff.rows.length} line${bodyDiff.rows.length === 1 ? "" : "s"}).</p>`
      : '<p class="empty">Both bodies are empty.</p>';
    return;
  }
  wrap.innerHTML = diffBodyTableHtml(bodyDiff.rows, `Left: ${left.label}`, `Right: ${right.label}`);
}

/* Fill a request picker. Requests are stored by index in the flat list. */
function fillDiffRequestSelect(select, item) {
  if (!select) return;
  const nodes = diffRequestNodes();
  if (!nodes.length) {
    select.innerHTML = '<option value="">No requests</option>';
    return;
  }
  select.innerHTML = nodes
    .map((node, index) => `<option value="${index}">${esc(node.path.join(" / "))}</option>`)
    .join("");
  const index = nodes.findIndex((node) => node.item === item);
  select.value = String(index >= 0 ? index : 0);
}

/* Fill one response picker. side "left" starts on saved examples; "right"
   starts on the newest live response, then the current response. The last
   option is "Manual text" so the user can paste any text and diff it. */
function fillDiffSourceSelect(select, item, preferredId = null, side = "right") {
  if (!select) return [];
  const sources = diffSources(item);
  const manualOpt = `<option value="${DIFF_MANUAL_ID}">Manual text (paste)…</option>`;
  if (!sources.length) {
    select.innerHTML = `<option value="">No responses — run live or save an example</option>${manualOpt}`;
    select.value = preferredId === DIFF_MANUAL_ID ? DIFF_MANUAL_ID : "";
    return sources;
  }
  select.innerHTML = sources
    .map((source) => `<option value="${esc(source.id)}">${esc(source.label)}</option>`)
    .join("") + manualOpt;
  const has = (id) => id && (id === DIFF_MANUAL_ID || sources.some((source) => source.id === id));
  let pick = has(preferredId) ? preferredId : null;
  if (!pick) {
    if (side === "left") {
      const example = sources.find((source) => source.id !== DIFF_CURRENT_ID && !source.id.startsWith("live-"));
      pick = (example || sources[0]).id;
    } else {
      const live = diffLiveSources(item);
      if (live.length) pick = live[live.length - 1].id;
      else if (has(DIFF_CURRENT_ID)) pick = DIFF_CURRENT_ID;
      else pick = sources[sources.length - 1].id;
    }
  }
  select.value = pick;
  return sources;
}

/* Show or hide the manual paste box on each side. */
function syncDiffManualFields() {
  const leftSel = $("#diffLeftSelect");
  const rightSel = $("#diffRightSelect");
  const leftField = $("#diffLeftManualField");
  const rightField = $("#diffRightManualField");
  if (leftField && leftSel) leftField.hidden = leftSel.value !== DIFF_MANUAL_ID;
  if (rightField && rightSel) rightField.hidden = rightSel.value !== DIFF_MANUAL_ID;
  const leftArea = $("#diffLeftManual");
  const rightArea = $("#diffRightManual");
  if (leftArea && leftArea.value !== state.diffManualLeft) leftArea.value = state.diffManualLeft;
  if (rightArea && rightArea.value !== state.diffManualRight) rightArea.value = state.diffManualRight;
}

/* Show Check Diff for two requests. rightId picks the starting right response. */
function prepareDiff(leftItem, rightItem = leftItem, rightId = null) {
  state.diffLeftRequest = leftItem;
  state.diffRightRequest = rightItem;
  fillDiffRequestSelect($("#diffLeftRequestSelect"), leftItem);
  fillDiffRequestSelect($("#diffRightRequestSelect"), rightItem);
  fillDiffSourceSelect($("#diffLeftSelect"), leftItem, null, "left");
  fillDiffSourceSelect($("#diffRightSelect"), rightItem, rightId, "right");
  const status = $("#diffRunStatus");
  if (status) status.textContent = "";
  syncDiffManualFields();
  renderDiff();
}

function openDiffFor(item) {
  if (!item) {
    toast("Open or select a request first", true);
    return;
  }
  prepareDiff(item);
  showModal("diffModal");
}

/* Diff button beside Save example: compare the open request. */
function openDiff() {
  const item = state.selected;
  if (!item) return;
  if (diffSources(item).length < 2) {
    toast("Save an example first, then compare it with a new response", true);
    return;
  }
  openDiffFor(item);
}

/* More menu: pick any two requests in the active collection and diff them. */
function openDiffFromMore() {
  const nodes = diffRequestNodes();
  if (!nodes.length) {
    toast("Select a collection with requests first", true);
    return;
  }
  const current = nodes.find((node) => node.item === state.selected);
  openDiffFor(current ? current.item : nodes[0].item);
}

async function runDiffLive(side = "right") {
  if (state.diffRunning) return;
  const isLeft = side === "left";
  const item = isLeft ? state.diffLeftRequest : state.diffRightRequest;
  if (!item) {
    toast("Pick a request first", true);
    return;
  }
  const btn = $(isLeft ? "#diffLeftRunBtn" : "#diffRightRunBtn");
  const status = $("#diffRunStatus");
  const label = isLeft ? "Run left live" : "Run right live";
  state.diffRunning = true;
  if (btn) { btn.disabled = true; btn.textContent = "Running…"; }
  if (status) status.textContent = "";
  const found = diffRequestNodes().find((node) => node.item === item);
  const node = found || { item, name: item.name || "Request", path: [item.name || "Request"] };
  state.runtimeVars = {};
  try {
    const result = await executeNode(node);
    if (result.error || result.status === null || result.status === undefined) {
      const message = maskText(result.error || "No response");
      if (status) status.textContent = `Run failed: ${message}`;
      toast(`Run failed: ${message}`, true);
      return;
    }
    result.finishedAt = result.finishedAt || new Date().toISOString();
    const list = diffLiveSources(item);
    const at = new Date(result.finishedAt);
    const stamp = Number.isNaN(at.getTime()) ? "" : at.toLocaleTimeString([], { hour12: false });
    const liveLabel = `Live ${list.length + 1}${stamp ? ` (${stamp})` : ""}`;
    const source = diffSource(`live-${Date.now().toString(36)}-${list.length}`, liveLabel, result);
    if (!source) {
      const message = maskText(result.error || "No response");
      if (status) status.textContent = `Run failed: ${message}`;
      toast(`Run failed: ${message}`, true);
      return;
    }
    list.push(source);
    state.diffLive.set(item, list);
    await recordHistory(node, result);
    fillDiffSourceSelect($(isLeft ? "#diffLeftSelect" : "#diffRightSelect"), item, source.id, side);
    renderDiff();
    if (status) status.textContent = `${isLeft ? "Left" : "Right"}: ${`${result.status} ${result.statusText || ""}`.trim()}`;
    toast(`Live response added to the ${isLeft ? "left" : "right"} side.`);
  } catch (err) {
    const message = maskText(err.message || String(err));
    if (status) status.textContent = `Run failed: ${message}`;
    toast(`Run failed: ${message}`, true);
  } finally {
    state.diffRunning = false;
    if (btn) { btn.disabled = false; btn.textContent = label; }
  }
}

function changeDiffRequest(side, event) {
  const node = diffRequestNodes()[Number(event.target.value)];
  if (!node) return;
  const item = node.item;
  if (side === "left") {
    state.diffLeftRequest = item;
    fillDiffSourceSelect($("#diffLeftSelect"), item, null, "left");
  } else {
    state.diffRightRequest = item;
    fillDiffSourceSelect($("#diffRightSelect"), item, null, "right");
  }
  syncDiffManualFields();
  renderDiff();
}

function swapDiff() {
  const leftReqSel = $("#diffLeftRequestSelect");
  const rightReqSel = $("#diffRightRequestSelect");
  const leftSel = $("#diffLeftSelect");
  const rightSel = $("#diffRightSelect");
  const leftItem = state.diffLeftRequest;
  const rightItem = state.diffRightRequest;
  const leftSource = leftSel?.value;
  const rightSource = rightSel?.value;
  state.diffLeftRequest = rightItem;
  state.diffRightRequest = leftItem;
  if (leftReqSel && rightReqSel) {
    const leftIndex = leftReqSel.value;
    leftReqSel.value = rightReqSel.value;
    rightReqSel.value = leftIndex;
  }
  fillDiffSourceSelect(leftSel, rightItem, rightSource, "left");
  fillDiffSourceSelect(rightSel, leftItem, leftSource, "right");
  const leftText = state.diffManualLeft;
  state.diffManualLeft = state.diffManualRight;
  state.diffManualRight = leftText;
  syncDiffManualFields();
  renderDiff();
}

/* ------------------------------------------------------------------ */
/* Request building                                                   */
/* ------------------------------------------------------------------ */
function authValue(scope, key) {
  return (scope || []).find((entry) => entry.key === key)?.value;
}

function applyAuth(auth, headers, vars, url, opts = {}) {
  if (!auth || !auth.type) return url;

  if (auth.type === "bearer") {
    const token = resolveVars(authValue(auth.bearer, "token") || "", vars);
    if (token) headers.Authorization = `Bearer ${token}`;
  } else if (auth.type === "basic") {
    const user = resolveVars(authValue(auth.basic, "username") || "", vars);
    const pass = resolveVars(authValue(auth.basic, "password") || "", vars);
    headers.Authorization = `Basic ${btoa(`${user}:${pass}`)}`;
  } else if (auth.type === "apikey") {
    const key = authValue(auth.apikey, "key");
    const value = resolveVars(authValue(auth.apikey, "value") || "", vars);
    const location = authValue(auth.apikey, "in") || "header";
    if (!key) return url;
    if (location === "query") {
      const sep = url.includes("?") ? "&" : "?";
      return `${url}${sep}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
    }
    headers[key] = value;
  } else if (auth.type === "oauth2" && auth.oauth2) {
    const resolved = oauthResolveAuth(auth, vars);
    const manual = String(oauthFields(resolved).accessToken || "").trim();
    let token = manual;
    let tokenType = "Bearer";
    if (!token && opts.oauthToken) {
      const cached = state.oauthTokens.get(oauthFingerprint(resolved));
      if (cached?.accessToken) {
        token = cached.accessToken;
        tokenType = cached.tokenType || "Bearer";
      }
    }
    if (!token && oauthIsConfigured(resolved)) token = "<access-token>";
    if (token) headers.Authorization = `${tokenType} ${token}`;
  }
  return url;
}

function resolveHeaders(entries, vars) {
  const headers = {};
  if (Array.isArray(entries)) {
    for (const header of entries) {
      if (!header || header.disabled) continue;
      const key = String(header.key ?? "").trim();
      if (!key) continue;
      const value = resolveVars(String(header.value ?? ""), vars)
        .replace(/\s*[\r\n]+\s*/g, " ")
        .trim();
      headers[key] = value;
    }
  } else if (entries && typeof entries === "object") {
    for (const [rawKey, rawValue] of Object.entries(entries)) {
      const key = String(rawKey ?? "").trim();
      if (!key) continue;
      headers[key] = resolveVars(String(rawValue ?? ""), vars).replace(/\s*[\r\n]+\s*/g, " ").trim();
    }
  }
  return headers;
}

function hasHeader(headers, name) {
  const lower = name.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === lower);
}

function removeHeader(headers, name) {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) delete headers[key];
  }
}

/* Non-blank dataset field value for a body param key, else undefined. */
function datasetRowValue(rowVars, key) {
  if (!rowVars || !Object.prototype.hasOwnProperty.call(rowVars, key)) return undefined;
  const value = String(rowVars[key] ?? "");
  return value === "" ? undefined : value;
}

/* Dataset fields replace values of matching keys in a raw body. Raw JSON keeps
   its shape. Plain text uses the field named "body" for the whole body. */
function applyDatasetRawBody(body, rowVars) {
  if (!rowVars) return body;
  let parsed;
  let isJson = false;
  try { parsed = JSON.parse(body); isJson = true; } catch { isJson = false; }
  if (isJson && parsed && typeof parsed === "object") {
    const applyToObject = (obj) => {
      for (const [field, rawValue] of Object.entries(rowVars)) {
        if (field.startsWith("headers_")) continue;
        if (!Object.prototype.hasOwnProperty.call(obj, field)) continue;
        const value = String(rawValue ?? "");
        if (value === "") continue;
        const old = obj[field];
        if (typeof old === "number" && value.trim() !== "" && !Number.isNaN(Number(value))) obj[field] = Number(value);
        else if (typeof old === "boolean" && (value === "true" || value === "false")) obj[field] = value === "true";
        else obj[field] = value;
      }
    };
    if (Array.isArray(parsed)) {
      for (const entry of parsed) {
        if (entry && typeof entry === "object" && !Array.isArray(entry)) applyToObject(entry);
      }
    } else {
      applyToObject(parsed);
    }
    return JSON.stringify(parsed);
  }
  const rawOverride = datasetRowValue(rowVars, "body");
  return rawOverride !== undefined ? rawOverride : body;
}

function resolveRequestBody(spec, vars, rowVars = null) {
  const mode = bodyModeOf(spec);
  if (mode === "raw") {
    const body = applyDatasetRawBody(resolveVars(spec.raw || "", vars), rowVars);
    return { body, bodyMode: "raw", formData: null, file: null, previewBody: body };
  }
  if (mode === "urlencoded") {
    const parts = (spec.urlencoded || [])
      .filter((field) => field && !field.disabled && field.key)
      .map((field) => {
        const key = resolveVars(String(field.key), vars);
        const override = datasetRowValue(rowVars, key);
        const value = override !== undefined ? override : resolveVars(String(field.value ?? ""), vars);
        return `${encodeQueryPart(key)}=${encodeQueryPart(value)}`;
      });
    const body = parts.join("&");
    return { body, bodyMode: "urlencoded", formData: null, file: null, previewBody: body };
  }
  if (mode === "formdata") {
    const formData = (spec.formdata || [])
      .filter((field) => field && !field.disabled && field.key)
      .map((field) => {
        const key = resolveVars(String(field.key), vars);
        if (field.type === "file") {
          const rawName = field.fileName || field.src || "file";
          return {
            key,
            type: "file",
            fileName: String(rawName).split(/[\\/]/).pop() || "file",
            contentType: field.contentType || "application/octet-stream",
            data: field.data || "",
          };
        }
        const override = datasetRowValue(rowVars, key);
        const value = override !== undefined ? override : resolveVars(String(field.value ?? ""), vars);
        return { key, type: "text", value };
      });
    const previewBody = formData
      .map((field) => field.type === "file" ? `${field.key}=@${field.fileName}` : `${field.key}=${field.value}`)
      .join("\n");
    return { body: null, bodyMode: "formdata", formData, file: null, previewBody };
  }
  if (mode === "file") {
    const specFile = spec.file || {};
    const rawName = specFile.fileName || specFile.src || "file";
    const fileName = String(rawName).split(/[\\/]/).pop() || "file";
    const file = {
      fileName,
      contentType: specFile.contentType || "application/octet-stream",
      data: specFile.data || "",
    };
    return { body: null, bodyMode: "file", formData: null, file, previewBody: `@${fileName}` };
  }
  return { body: null, bodyMode: "none", formData: null, file: null, previewBody: "" };
}

/* Postman-shaped body for a history entry, with variables resolved but the
   original body type, fields and disabled flags kept. */
function resolveBodyForHistory(spec, vars) {
  const mode = bodyModeOf(spec);
  if (mode === "raw") {
    return {
      mode: "raw",
      raw: resolveVars(spec.raw || "", vars),
      options: { raw: { language: rawLanguageOf(spec) } },
    };
  }
  if (mode === "urlencoded") {
    return {
      mode: "urlencoded",
      urlencoded: (spec.urlencoded || []).map((field) => {
        const out = {
          key: resolveVars(String(field?.key ?? ""), vars),
          value: resolveVars(String(field?.value ?? ""), vars),
        };
        if (field?.disabled) out.disabled = true;
        return out;
      }),
    };
  }
  if (mode === "formdata") {
    return {
      mode: "formdata",
      formdata: (spec.formdata || []).map((field) => {
        const type = field?.type === "file" ? "file" : "text";
        const out = { key: resolveVars(String(field?.key ?? ""), vars), type };
        if (field?.disabled) out.disabled = true;
        if (type === "file") {
          for (const key of ["src", "fileName", "contentType", "data"]) {
            if (field?.[key]) out[key] = field[key];
          }
        } else {
          out.value = resolveVars(String(field?.value ?? ""), vars);
        }
        return out;
      }),
    };
  }
  if (mode === "file") {
    const file = spec.file || {};
    const out = {};
    for (const key of ["src", "fileName", "contentType", "data"]) {
      if (file[key]) out[key] = file[key];
    }
    return { mode: "file", file: out };
  }
  return null;
}

function finalizeRequest(method, url, headers, parts, settings = null) {
  if (parts.bodyMode === "urlencoded" && !hasHeader(headers, "Content-Type")) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
  } else if (parts.bodyMode === "formdata") {
    // requests sets the multipart boundary itself.
    removeHeader(headers, "Content-Type");
  } else if (parts.bodyMode === "file" && !hasHeader(headers, "Content-Type")) {
    headers["Content-Type"] = parts.file?.contentType || "application/octet-stream";
  }
  return { method, url, headers, ...parts, settings: normalizeRequestSettings(settings) };
}

function buildRequest(item, vars, opts = {}) {
  const req = item.request || {};
  const requestUrl = req.url;

  let url = rawUrl(requestUrl);
  if (requestUrl && typeof requestUrl === "object") {
    for (const variable of requestUrl.variable || []) {
      if (!variable.key) continue;
      const value = resolveVars(String(variable.value ?? ""), vars);
      url = url.split(`:${variable.key}`).join(value);
    }
  }
  url = resolveVars(url, vars);

  const headers = resolveHeaders(req.header, vars);
  url = applyAuth(effectiveAuth(item), headers, vars, url, opts);
  const parts = resolveRequestBody(req.body, vars, opts.rowVars);
  const built = finalizeRequest((req.method || "GET").toUpperCase(), url, headers, parts, requestSettings(item));
  /* Dataset row fields named headers_{key} replace the value of the header with that key. */
  applyDatasetHeaders(built.headers, opts.rowVars);
  return built;
}

function applyDatasetHeaders(headers, rowVars) {
  if (!headers || !rowVars) return headers;
  for (const [field, rawValue] of Object.entries(rowVars)) {
    if (!field.startsWith("headers_")) continue;
    const name = field.slice("headers_".length).trim().toLowerCase();
    if (!name) continue;
    const value = String(rawValue ?? "").replace(/\s*[\r\n]+\s*/g, " ").trim();
    if (!value) continue;
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === name) headers[key] = value;
    }
  }
  return headers;
}

/* Build a request from a pm.sendRequest spec (string URL or object). */
function buildAdHocRequest(spec, vars, defaultAuth, defaultSettings = null) {
  if (typeof spec === "string") {
    const headers = {};
    const url = applyAuth(defaultAuth, headers, vars, resolveVars(spec, vars), { oauthToken: true });
    return finalizeRequest("GET", url, headers, resolveRequestBody(null, vars), defaultSettings);
  }
  const req = spec && typeof spec === "object" && spec.request ? spec.request : (spec || {});
  const method = String(req.method || "GET").toUpperCase();
  let url = "";
  const specUrl = req.url;
  if (typeof specUrl === "string") {
    url = resolveVars(specUrl, vars);
  } else if (specUrl && typeof specUrl === "object") {
    url = rawUrl(specUrl);
    for (const variable of specUrl.variable || []) {
      if (!variable.key) continue;
      url = url.split(`:${variable.key}`).join(resolveVars(String(variable.value ?? ""), vars));
    }
    url = resolveVars(url, vars);
  } else if (specUrl) {
    url = resolveVars(String(specUrl), vars);
  }
  const headers = resolveHeaders(req.header ?? req.headers, vars);
  const auth = req.auth?.type ? req.auth : defaultAuth;
  url = applyAuth(auth, headers, vars, url, { oauthToken: true });
  let specBody = req.body;
  if (typeof specBody === "string") specBody = { mode: "raw", raw: specBody };
  else if (specBody && typeof specBody === "object" && !specBody.mode) {
    specBody = typeof specBody.raw === "string" ? { mode: "raw", raw: specBody.raw } : null;
  }
  const parts = resolveRequestBody(specBody, vars);
  return finalizeRequest(method, url, headers, parts, req.settings || defaultSettings);
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function curlSeconds(timeoutMs) {
  return String(Number((Number(timeoutMs) / 1000).toFixed(3)));
}

function buildCurlForRequest(req) {
  const settings = req.settings || DEFAULT_REQUEST_SETTINGS;
  const lines = [
    `curl --request ${req.method}`,
    `  --url ${shellQuote(req.url)}`,
    `  --max-time ${curlSeconds(settings.timeoutMs)}`,
  ];
  if (settings.followRedirects) lines.push("  --location");
  if (!settings.verifySsl) lines.push("  --insecure");
  for (const [key, value] of Object.entries(req.headers)) {
    lines.push(`  --header ${shellQuote(`${key}: ${value}`)}`);
  }
  if (req.bodyMode === "raw" || req.bodyMode === "urlencoded") {
    if (req.body) lines.push(`  --data-raw ${shellQuote(req.body)}`);
  } else if (req.bodyMode === "formdata") {
    for (const field of req.formData || []) {
      lines.push(`  --form ${shellQuote(field.type === "file" ? `${field.key}=@${field.fileName}` : `${field.key}=${field.value}`)}`);
    }
  } else if (req.bodyMode === "file") {
    lines.push(`  --data-binary ${shellQuote(`@${req.file?.fileName || "file"}`)}`);
  }
  return lines.join(" \\\n");
}

function buildCurl(item) {
  return buildCurlForRequest(buildRequest(item, collectVars()));
}

function buildJsFetch(req) {
  const lines = [];
  if (req.bodyMode === "formdata") {
    lines.push("const formData = new FormData();");
    for (const field of req.formData || []) {
      if (field.type === "file") {
        lines.push(`// File field ${JSON.stringify(field.key)} (${field.fileName}): load the file, then append it`);
        lines.push(`// formData.append(${JSON.stringify(field.key)}, fileBlob, ${JSON.stringify(field.fileName)});`);
      } else {
        lines.push(`formData.append(${JSON.stringify(field.key)}, ${JSON.stringify(field.value)});`);
      }
    }
    lines.push("");
  }
  const headerEntries = Object.entries(req.headers);
  lines.push(`const response = await fetch(${JSON.stringify(req.url)}, {`);
  lines.push(`  method: ${JSON.stringify(req.method)},`);
  if (headerEntries.length) {
    lines.push("  headers: {");
    for (const [key, value] of headerEntries) {
      lines.push(`    ${JSON.stringify(key)}: ${JSON.stringify(value)},`);
    }
    lines.push("  },");
  }
  if (req.bodyMode === "formdata") {
    lines.push("  body: formData,");
  } else if ((req.bodyMode === "raw" || req.bodyMode === "urlencoded") && req.body) {
    lines.push(`  body: ${JSON.stringify(req.body)},`);
  } else if (req.bodyMode === "file") {
    lines.push(`  // Binary file: ${req.file?.fileName || "file"} (${req.file?.contentType || "application/octet-stream"})`);
    lines.push("  // Set fileBytes to an ArrayBuffer, Blob or typed array of the file.");
    lines.push("  body: fileBytes,");
  }
  lines.push("});");
  lines.push("const text = await response.text();");
  lines.push("console.log(response.status, text);");
  return lines.join("\n");
}

function pyString(value) {
  return JSON.stringify(String(value ?? ""));
}

function buildPythonRequests(req) {
  const headerEntries = Object.entries(req.headers);
  const lines = ["import requests", "", `url = ${pyString(req.url)}`];
  if (headerEntries.length) {
    lines.push("headers = {");
    for (const [key, value] of headerEntries) {
      lines.push(`    ${pyString(key)}: ${pyString(value)},`);
    }
    lines.push("}");
  }
  lines.push("");
  const args = [pyString(req.method), "url"];
  if (headerEntries.length) args.push("headers=headers");
  if (req.bodyMode === "formdata") {
    const textFields = (req.formData || []).filter((field) => field.type !== "file");
    const fileFields = (req.formData || []).filter((field) => field.type === "file");
    if (textFields.length) {
      lines.push("data = {");
      for (const field of textFields) lines.push(`    ${pyString(field.key)}: ${pyString(field.value)},`);
      lines.push("}");
      args.push("data=data");
    }
    if (fileFields.length) {
      lines.push("# Close the files after the call.");
      lines.push("files = {");
      for (const field of fileFields) {
        lines.push(`    ${pyString(field.key)}: open(${pyString(field.fileName)}, "rb"),`);
      }
      lines.push("}");
      args.push("files=files");
    }
    if (textFields.length || fileFields.length) lines.push("");
  } else if ((req.bodyMode === "raw" || req.bodyMode === "urlencoded") && req.body) {
    args.push(`data=${pyString(req.body)}`);
  } else if (req.bodyMode === "file") {
    lines.push(`# Binary file: ${req.file?.fileName || "file"} (${req.file?.contentType || "application/octet-stream"}). Close the file after the call.`);
    args.push(`data=open(${pyString(req.file?.fileName || "file")}, "rb")`);
  }
  lines.push(`response = requests.request(${args.join(", ")})`);
  lines.push("print(response.status_code)");
  lines.push("print(response.text)");
  return lines.join("\n");
}

function currentCodeLang() {
  return CODE_LANGS.has(state.codeLang) ? state.codeLang : "curl";
}

function buildSnippet(item, lang = currentCodeLang()) {
  const language = CODE_LANGS.has(lang) ? lang : "curl";
  const req = buildRequest(item, collectVars());
  let code;
  if (language === "js") code = buildJsFetch(req);
  else if (language === "python") code = buildPythonRequests(req);
  else code = buildCurlForRequest(req);
  if (code.includes("<access-token>")) {
    const comment = language === "js" ? "//" : "#";
    code = `${comment} Replace <access-token> with a real OAuth 2 access token.\n${code}`;
  }
  return code;
}

function renderCurl() {
  const output = $("#curlOutput");
  const label = $("#curlEnvLabel");
  const copy = $("#copyCurlBtn");
  const langSelect = $("#codeLang");
  if (!output) return;

  const lang = currentCodeLang();
  if (langSelect) langSelect.value = lang;
  const env = activeEnvironment();
  if (label) label.textContent = env ? `Environment: ${env.name}` : "No environment";

  const gutter = $("#curlGutter");

  if (!state.selected) {
    output.textContent = "Select a request to see its code.";
    if (gutter) gutter.textContent = "1";
    if (copy) copy.disabled = true;
    return;
  }
  const code = buildSnippet(state.selected, lang);
  output.innerHTML = lang === "curl" ? highlightCurl(code) : highlightScript(code);
  if (gutter) gutter.textContent = lineNumbers(code.split("\n").length);
  if (copy) copy.disabled = false;
}

async function copyCurl() {
  if (!state.selected) return;
  const lang = currentCodeLang();
  const text = buildSnippet(state.selected, lang);
  const names = { curl: "cURL command", js: "JavaScript snippet", python: "Python snippet" };
  try {
    await navigator.clipboard.writeText(text);
    toast(`${names[lang]} copied to clipboard`);
  } catch {
    toast("Clipboard unavailable — select the text and copy it manually", true);
  }
}

/* ------------------------------------------------------------------ */
/* pm shim: assertions, response helpers, JSON schema                 */
/* ------------------------------------------------------------------ */
function typeOf(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function formatValue(value) {
  try { return JSON.stringify(value); } catch { return String(value); }
}

function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function expect(actual) {
  let negate = false;
  const reset = () => { negate = false; };
  const assert = (condition, message) => {
    if (negate ? condition : !condition) {
      throw new Error(`expected ${formatValue(actual)} ${negate ? "not " : ""}to ${message}`);
    }
    reset();
    return chain;
  };

  const chain = {
    get to() { return chain; },
    get be() { return chain; },
    get been() { return chain; },
    get is() { return chain; },
    get that() { return chain; },
    get which() { return chain; },
    get and() { return chain; },
    get has() { return chain; },
    get have() { return chain; },
    get with() { return chain; },
    get not() { negate = !negate; return chain; },
  };

  chain.equal = (value) => assert(actual === value, `equal ${formatValue(value)}`);
  chain.equals = chain.equal;
  chain.eql = (value) => assert(deepEqual(actual, value), `deep equal ${formatValue(value)}`);
  chain.a = (type) => assert(typeOf(actual) === type, `be a ${type}`);
  chain.an = chain.a;
  chain.include = (value) =>
    assert(
      (typeof actual === "string" || Array.isArray(actual)) && actual.includes(value),
      `include ${formatValue(value)}`,
    );
  chain.contain = chain.include;
  chain.property = (name, value) => {
    const exists = actual !== null && actual !== undefined && name in Object(actual);
    return value === undefined
      ? assert(exists, `have property ${name}`)
      : assert(exists && deepEqual(actual[name], value), `have property ${name} = ${formatValue(value)}`);
  };
  chain.lengthOf = (n) => assert(actual != null && actual.length === n, `have length ${n}`);
  chain.below = (n) => assert(actual < n, `be below ${n}`);
  chain.lessThan = chain.below;
  chain.above = (n) => assert(actual > n, `be above ${n}`);
  chain.greaterThan = chain.above;
  chain.within = (low, high) => assert(actual >= low && actual <= high, `be within ${low}..${high}`);
  chain.match = (regex) => assert(regex.test(String(actual)), `match ${regex}`);
  chain.oneOf = (list) => assert(list.some((entry) => deepEqual(entry, actual)), `be one of ${formatValue(list)}`);

  Object.defineProperties(chain, {
    true: { get: () => assert(actual === true, "be true") },
    false: { get: () => assert(actual === false, "be false") },
    null: { get: () => assert(actual === null, "be null") },
    undefined: { get: () => assert(actual === undefined, "be undefined") },
    ok: { get: () => assert(Boolean(actual), "be truthy") },
    empty: {
      get: () => assert(
        actual == null ||
        (typeof actual === "string" && actual.length === 0) ||
        (Array.isArray(actual) && actual.length === 0) ||
        (typeof actual === "object" && Object.keys(actual).length === 0),
        "be empty",
      ),
    },
  });

  return chain;
}

function validateSchema(value, schema, path, errors) {
  if (!schema || typeof schema !== "object") return;

  if (schema.type) {
    const expected = schema.type === "integer" ? "number" : schema.type;
    if (typeOf(value) !== expected) {
      errors.push(`${path}: expected ${schema.type}`);
      return;
    }
    if (schema.type === "integer" && !Number.isInteger(value)) {
      errors.push(`${path}: expected integer`);
    }
  }
  if (schema.enum && !schema.enum.some((option) => deepEqual(option, value))) {
    errors.push(`${path}: value not in enum`);
  }
  if (schema.required && value && typeof value === "object") {
    for (const key of schema.required) {
      if (!(key in value)) errors.push(`${path}: missing required "${key}"`);
    }
  }
  if (schema.properties && value && typeof value === "object") {
    for (const [key, subSchema] of Object.entries(schema.properties)) {
      if (key in value) validateSchema(value[key], subSchema, `${path}.${key}`, errors);
    }
  }
  if (schema.items && Array.isArray(value)) {
    value.forEach((entry, index) => validateSchema(entry, schema.items, `${path}[${index}]`, errors));
  }
  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum) errors.push(`${path}: below minimum`);
    if (typeof schema.maximum === "number" && value > schema.maximum) errors.push(`${path}: above maximum`);
  }
}

function makeResponse(response) {
  const bodyText = response.body ?? "";
  let parsed = false;
  let jsonValue;

  const headers = {
    get: (name) => {
      const pair = response.headers.find(([key]) => key.toLowerCase() === name.toLowerCase());
      return pair ? pair[1] : undefined;
    },
    has: (name) => response.headers.some(([key]) => key.toLowerCase() === name.toLowerCase()),
    all: () => response.headers.map(([key, value]) => ({ key, value })),
  };

  const json = () => {
    if (!parsed) { jsonValue = JSON.parse(bodyText); parsed = true; }
    return jsonValue;
  };

  return {
    code: response.status,
    status: response.statusText,
    responseTime: response.timeMs,
    responseSize: response.size,
    headers,
    text: () => bodyText,
    json,
    to: {
      have: {
        status(code) {
          if (response.status !== code) throw new Error(`expected status ${code} but got ${response.status}`);
        },
        header(name) {
          if (!headers.has(name)) throw new Error(`expected header "${name}"`);
        },
        body(text) {
          if (!bodyText.includes(text)) throw new Error(`expected body to include "${text}"`);
        },
        jsonSchema(schema) {
          const errors = [];
          validateSchema(json(), schema, "$", errors);
          if (errors.length) throw new Error(errors.join("; "));
        },
      },
    },
  };
}

/* Apply script environment changes to a copy of an environment's value rows. */
function applyEnvironmentOps(values, operations) {
  const out = (Array.isArray(values) ? values : []).map((entry) => ({ ...entry }));
  for (const change of operations || []) {
    if (!change) continue;
    if (change.op === "clear") {
      out.length = 0;
      continue;
    }
    const key = String(change.key ?? "").trim();
    if (!key) continue;
    const index = out.findIndex((entry) => entry && String(entry.key) === key);
    if (change.op === "set") {
      if (index >= 0) out[index] = { ...out[index], key, value: change.value, enabled: true };
      else out.push({ key, value: change.value, enabled: true });
    } else if (change.op === "unset" && index >= 0) {
      out.splice(index, 1);
    }
  }
  return out;
}

function uniqueEnvironmentName(base = "Script environment") {
  const names = new Set(state.environments.map((env) => String(env.name || "").toLowerCase()));
  if (!names.has(base.toLowerCase())) return base;
  let index = 2;
  while (names.has(`${base} ${index}`.toLowerCase())) index += 1;
  return `${base} ${index}`;
}

/* Save pm.environment changes to the selected environment. Create one if none is selected. */
async function persistEnvironmentChanges(targetEnv, operations, { runner = false } = {}) {
  if (!Array.isArray(operations) || !operations.length) return null;
  const existing = targetEnv && targetEnv.id ? targetEnv : null;
  const values = applyEnvironmentOps(existing?.values || [], operations);
  const name = existing ? (existing.name || "Untitled environment") : uniqueEnvironmentName();
  const payload = { name, values };
  if (existing) payload.id = existing.id;
  let saved;
  try {
    saved = await api("/api/environments", { method: "POST", body: JSON.stringify(payload) });
  } catch (err) {
    toast(`Environment save failed: ${err.message}`, true);
    return null;
  }
  let stored = state.environments.find((entry) => entry.id === saved.id);
  if (stored) {
    stored.name = saved.name || name;
    stored.values = Array.isArray(saved.values) ? saved.values : values;
  } else {
    stored = { id: saved.id, name: saved.name || name, values: Array.isArray(saved.values) ? saved.values : values };
    state.environments.push(stored);
  }
  if (runner) {
    state.runnerEnvId = stored.id;
    if ($("#runnerEnvSelect")) populateRunnerScopes();
  } else {
    state.activeEnvId = stored.id;
  }
  renderEnvSelect();
  return stored;
}

function createPm({ response, request, vars, runtimeVars, results, pending = [], item = null, cookieScopeId = null, envChanges = null }) {
  const requestCookieScope = cookieScopeId || activeCookieScopeId();
  const recordEnv = (op, key, value) => {
    if (envChanges) envChanges.push(value === undefined ? { op, key: String(key ?? "") } : { op, key: String(key ?? ""), value });
  };
  const runtimeEnvironment = {
    get: (key) => vars[key],
    has: (key) => key in vars,
    set: (key, value) => { vars[key] = value; runtimeVars[key] = value; },
    unset: (key) => { delete vars[key]; delete runtimeVars[key]; },
    clear: () => {
      for (const key of Object.keys(vars)) delete vars[key];
      for (const key of Object.keys(runtimeVars)) delete runtimeVars[key];
    },
    toObject: () => ({ ...vars }),
  };
  const environment = {
    ...runtimeEnvironment,
    set: (key, value) => {
      vars[key] = value;
      runtimeVars[key] = value;
      recordEnv("set", key, value);
    },
    unset: (key) => {
      delete vars[key];
      delete runtimeVars[key];
      recordEnv("unset", key);
    },
    clear: () => {
      runtimeEnvironment.clear();
      recordEnv("clear", "");
    },
  };

  return {
    environment,
    variables: runtimeEnvironment,
    globals: runtimeEnvironment,
    collectionVariables: {
      get: (key) => vars[key],
      set: (key, value) => { vars[key] = value; runtimeVars[key] = value; },
    },
    request: {
      url: request.url,
      method: request.method,
      headers: Object.entries(request.headers).map(([key, value]) => ({ key, value })),
    },
    response: response ? makeResponse(response) : undefined,
    expect,
    test(name, fn) {
      const entry = { name: name || "unnamed test", passed: true, error: null };
      results.push(entry);
      try {
        const outcome = fn();
        if (outcome && typeof outcome.then === "function") {
          return outcome.catch((err) => {
            entry.passed = false;
            entry.error = err.message || String(err);
          });
        }
      } catch (err) {
        entry.passed = false;
        entry.error = err.message || String(err);
      }
      return undefined;
    },
    sendRequest(spec, callback) {
      const run = (async () => {
        const fallbackAuth = item ? effectiveAuth(item) : null;
        const specReq = spec && typeof spec === "object" && spec.request ? spec.request : (spec || {});
        const specAuth = typeof specReq === "object" && specReq.auth?.type ? specReq.auth : fallbackAuth;
        await prepareRequestAuth(specAuth, requestCookieScope, vars);
        const built = buildAdHocRequest(spec, vars, fallbackAuth, request?.settings || null);
        if (!/^https?:\/\//i.test(built.url)) {
          throw new Error("pm.sendRequest URL must start with http:// or https://");
        }
        const raw = await api("/api/execute", {
          method: "POST",
          body: JSON.stringify({
            method: built.method,
            url: built.url,
            headers: built.headers,
            body: built.body,
            bodyMode: built.bodyMode,
            formData: built.formData,
            file: built.file,
            timeoutMs: built.settings.timeoutMs,
            followRedirects: built.settings.followRedirects,
            verifySsl: built.settings.verifySsl,
            sendCookies: built.settings.sendCookies !== false,
            allowPrivateNetwork: privateNetworkTargetsAllowed(),
            cookieScopeId: requestCookieScope,
          }),
        });
        return makeResponse(raw);
      })();
      const wrapped = run.then(
        (pmResponse) => {
          if (typeof callback === "function") callback(null, pmResponse);
          return pmResponse;
        },
        (err) => {
          if (typeof callback === "function") { callback(err, null); return null; }
          throw err;
        },
      );
      pending.push(wrapped);
      return wrapped;
    },
  };
}

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

async function runScript(code, pm, logs, pending = []) {
  if (!code || !code.trim()) return;
  const consoleShim = {
    log: (...args) => logs.push(args.map((value) => formatValue(value)).join(" ")),
    info: (...args) => logs.push(args.map((value) => formatValue(value)).join(" ")),
    warn: (...args) => logs.push(`[warn] ${args.map((value) => formatValue(value)).join(" ")}`),
    error: (...args) => logs.push(`[error] ${args.map((value) => formatValue(value)).join(" ")}`),
  };
  const fn = new AsyncFunction("pm", "console", code);
  await fn(pm, consoleShim);
  while (pending.length) {
    const batch = pending.splice(0, pending.length);
    await Promise.all(batch);
  }
}

/* ------------------------------------------------------------------ */
/* Execution                                                          */
/* ------------------------------------------------------------------ */
/* context (optional) carries the collection/environment chosen in the run window,
   so a run can target a different scope than the main editor. */
async function executeNode(node, rowVars = null, context = null) {
  const collection = context?.collection !== undefined ? context.collection : state.activeCollection;
  const env = context?.env !== undefined ? context.env : activeEnvironment();
  const vars = collectVarsFor(rowVars, collection, env);
  const cookieScope = context?.cookieScopeId ?? activeCookieScopeId();
  const logs = [];
  const tests = [];
  const item = node.item;
  const envChanges = [];
  const isRunner = Boolean(context && Object.prototype.hasOwnProperty.call(context, "env"));

  // 0. OAuth 2 token: get, refresh or fetch one before building the request.
  let oauthError = null;
  try {
    await prepareRequestAuth(effectiveAuth(item), cookieScope, vars);
  } catch (err) {
    oauthError = err?.message || String(err);
  }

  // 1. Pre-request scripts: collection -> folders -> request
  const preCode = inheritedScripts(item, "prerequest").join("\n\n");
  if (!oauthError && preCode.trim()) {
    const descriptor = buildRequest(item, vars, { oauthToken: true, rowVars });
    const pending = [];
    try {
      await runScript(preCode, createPm({
        response: null,
        request: descriptor,
        vars,
        runtimeVars: state.runtimeVars,
        results: tests,
        pending,
        item,
        cookieScopeId: cookieScope,
        envChanges,
      }), logs, pending);
    } catch (err) {
      tests.push({ name: "pre-request script", passed: false, error: err.message || String(err) });
    }
  }

  // Pre-request scripts can change variables used by the OAuth fields.
  if (!oauthError) {
    try {
      await prepareRequestAuth(effectiveAuth(item), cookieScope, vars);
    } catch (err) {
      oauthError = err?.message || String(err);
    }
  }

  // 2. Build and send
  const request = buildRequest(item, vars, { oauthToken: true, rowVars });
  const historyRequestBody = resolveBodyForHistory(item.request?.body, vars);
  let response = null;
  let error = null;
  if (oauthError) {
    error = oauthError;
  } else {
    try {
      response = await api("/api/execute", {
        method: "POST",
        body: JSON.stringify({
          method: request.method,
          url: request.url,
          headers: request.headers,
          body: request.body,
          bodyMode: request.bodyMode,
          formData: request.formData,
          file: request.file,
          timeoutMs: request.settings.timeoutMs,
          followRedirects: request.settings.followRedirects,
          verifySsl: request.settings.verifySsl,
          sendCookies: request.settings.sendCookies !== false,
          allowPrivateNetwork: privateNetworkTargetsAllowed(),
          cookieScopeId: cookieScope,
        }),
      });
    } catch (err) {
      error = err.message;
    }
  }

  // 3. Test scripts: request -> folders -> collection
  const testCode = inheritedScripts(item, "test").join("\n\n");
  if (response && testCode.trim()) {
    const pending = [];
    try {
      await runScript(testCode, createPm({
        response,
        request,
        vars,
        runtimeVars: state.runtimeVars,
        results: tests,
        pending,
        item,
        cookieScopeId: cookieScope,
        envChanges,
      }), logs, pending);
    } catch (err) {
      tests.push({ name: "test script", passed: false, error: err.message || String(err) });
    }
  }

  if (envChanges.length) {
    await persistEnvironmentChanges(env, envChanges, { runner: isRunner });
  }

  const result = {
    name: node.name,
    path: node.path,
    method: request.method,
    url: request.url,
    request: {
      method: request.method,
      url: request.url,
      headers: request.headers,
      body: request.previewBody || "",
      bodyMode: request.bodyMode,
    },
    status: response ? response.status : null,
    statusText: response ? response.statusText : "",
    timeMs: response ? response.timeMs : 0,
    size: response ? response.size : 0,
    headers: response ? response.headers : [],
    body: response ? response.body : "",
    error,
    tests,
    logs,
  };
  // Saved run reports call JSON.stringify; this stays out of them.
  Object.defineProperty(result, "historyRequestBody", { value: historyRequestBody, enumerable: false });
  return result;
}

async function sendCurrent() {
  if (!state.selected) {
    toast("Select a request first", true);
    return;
  }
  const button = $("#sendBtn");
  button.disabled = true;
  button.textContent = "Sending…";
  state.runtimeVars = {};
  try {
    const node = { item: state.selected, name: state.selected.name };
    const result = await executeNode(node);
    state.lastResultItem = state.selected;
    renderResult(result);
    await recordHistory(node, result);
    loadCookies();
  } finally {
    button.disabled = false;
    button.textContent = "Send";
  }
}

/* ------------------------------------------------------------------ */
/* Request history                                                    */
/* ------------------------------------------------------------------ */
async function loadHistory() {
  try {
    const items = await api("/api/history");
    state.history = Array.isArray(items) ? items : [];
  } catch (err) {
    toast(err.message, true);
  }
}

function requestPathFor(node, result) {
  if (node.path?.length) return node.path;
  const found = flattenRequests(state.activeCollection?.raw?.item || []).find((entry) => entry.item === node.item);
  return found ? found.path : [result.name || node.name || "Request"];
}

/* Save one sent request to the server history (best effort). */
async function recordHistory(node, result, secrets = null) {
  const col = state.activeCollection;
  secrets = secrets || secretValues();
  const entry = {
    at: Date.now(),
    name: result.name || node.name || "Request",
    collectionId: col?.id || "",
    collectionName: col?.name || "",
    path: requestPathFor(node, result),
    method: result.method,
    url: maskText(result.url, secrets),
    status: result.status,
    statusText: result.statusText || "",
    timeMs: result.timeMs || 0,
    error: maskText(result.error || "", secrets),
    headers: maskDeep(result.request?.headers || {}, secrets),
    body: maskText(result.request?.body || "", secrets),
    requestBody: maskDeep(result.historyRequestBody || null, secrets),
    settings: requestSettings(node.item),
  };
  try {
    const saved = await api("/api/history", { method: "POST", body: JSON.stringify(entry) });
    state.history = [saved, ...state.history].slice(0, HISTORY_LIMIT);
  } catch { /* history is a convenience; a failed save must not break a request */ }
}

async function openHistory() {
  await loadHistory();
  renderHistory();
  showModal("historyModal");
}

function formatHistoryTime(at) {
  return new Date(at).toLocaleString();
}

function renderHistory() {
  const list = $("#historyList");
  if (!list) return;
  const clearBtn = $("#clearHistoryBtn");
  if (clearBtn) clearBtn.disabled = !state.history.length;
  if (!state.history.length) {
    list.innerHTML = '<p class="empty">No requests sent yet.</p>';
    return;
  }
  list.innerHTML = state.history.map((entry, index) => {
    const ok = !entry.error && entry.status !== null && entry.status !== undefined;
    const status = ok ? entry.status : "Error";
    const sub = [entry.name, entry.collectionName].filter(Boolean).join(" · ");
    const when = formatHistoryTime(entry.at);
    return `<button class="history-row" type="button" data-index="${index}">
      <span class="method m-${esc(entry.method)}">${esc(entry.method)}</span>
      <span class="history-main">
        <span class="history-url">${esc(maskText(entry.url || ""))}</span>
        <span class="history-sub">${esc(sub)}</span>
      </span>
      <span class="history-status ${ok && entry.status < 400 ? "ok" : "bad"}">${esc(status)}</span>
      <span class="history-time">${entry.timeMs} ms</span>
      <span class="history-when">${esc(when)}</span>
    </button>`;
  }).join("");
  list.querySelectorAll(".history-row").forEach((row) => {
    row.addEventListener("click", () => openHistoryEntry(state.history[Number(row.dataset.index)]));
  });
}

/* Open the original request, or copy it into the active collection. */
async function openHistoryEntry(entry) {
  if (!entry) return;
  if (entry.collectionId && entry.path?.length) {
    try {
      const raw = await collectionRaw(entry.collectionId);
      const wanted = entry.path.join("/");
      const node = flattenRequests(raw.item || []).find((item) => item.path.join("/") === wanted);
      if (node) {
        await selectCollection(entry.collectionId);
        await openTab(node.item);
        hideModal("historyModal");
        return;
      }
    } catch { /* collection is gone; copy the request below */ }
  }
  if (!state.activeCollection) {
    toast("Pick a collection first to reopen this request", true);
    return;
  }
  const request = {
    method: entry.method || "GET",
    header: Object.entries(entry.headers || {}).map(([key, value]) => ({ key, value })),
    url: { raw: entry.url || "" },
  };
  if (entry.settings && typeof entry.settings === "object") {
    request.settings = normalizeRequestSettings(entry.settings);
  }
  const savedBody = entry.requestBody && typeof entry.requestBody === "object" ? entry.requestBody : null;
  if (savedBody?.mode) {
    if (savedBody.mode !== "none") request.body = JSON.parse(JSON.stringify(savedBody));
  } else if (entry.body) {
    request.body = { mode: "raw", raw: entry.body };
  }
  const item = {
    name: entry.name || "Request",
    request,
  };
  if (!Array.isArray(state.activeCollection.raw.item)) state.activeCollection.raw.item = [];
  state.activeCollection.raw.item.push(item);
  cancelPendingSave();
  await saveCollection(state.activeCollection);
  setRequestFilter("");
  renderTree();
  await openTab(item);
  hideModal("historyModal");
  toast(`Opened "${item.name}" from history`);
}

async function clearHistory() {
  if (!state.history.length) return;
  if (!window.confirm("Clear all request history?")) return;
  try {
    await api("/api/history", { method: "DELETE" });
    state.history = [];
    renderHistory();
    toast("History cleared");
  } catch (err) {
    toast(err.message, true);
  }
}

/* ------------------------------------------------------------------ */
/* Run collection window: pick requests, then run with live progress   */
/* ------------------------------------------------------------------ */
function runnerSelectedIndexes() {
  return (state.runnerNodes || []).map((_, index) => index).filter((index) => state.runnerSelected.has(index));
}

function runnerClock(date) {
  return `${date.toLocaleTimeString([], { hour12: false })}.${String(date.getMilliseconds()).padStart(3, "0")}`;
}

const RUNNER_REPEAT_MAX = 100;

function runnerDataset() {
  return state.datasets.find((dataset) => dataset.id === state.runnerDatasetId) || null;
}

function runnerRepeatFor(index) {
  const times = Number(state.runnerRepeats.get(index));
  return Number.isFinite(times) ? Math.min(RUNNER_REPEAT_MAX, Math.max(1, Math.round(times))) : 1;
}

/* Dataset for one request: none, the shared dataset, or the request's own pick.
   In "each" mode a request without an explicit pick uses its linked dataset. */
function runnerDatasetForNode(index) {
  if (state.runnerDatasetMode === "same") return runnerDataset();
  if (state.runnerDatasetMode === "each") {
    const id = state.runnerItemDatasets.has(index)
      ? state.runnerItemDatasets.get(index)
      : requestDatasetId(state.runnerNodes[index]?.item);
    return state.datasets.find((dataset) => dataset.id === id) || null;
  }
  return null;
}

function rowVarsFrom(dataset, row) {
  const vars = {};
  const keys = dataset.fields?.length ? dataset.fields : Object.keys(row || {});
  for (const key of keys) {
    if (key) vars[key] = String(row?.[key] ?? "");
  }
  return vars;
}

/* Saved test matrix for one collection and dataset, if any. */
function matrixForRun(collectionId, datasetId) {
  if (!collectionId || !datasetId) return null;
  return state.matrices.find((matrix) => matrix.collectionId === collectionId && matrix.datasetId === datasetId) || null;
}

function matrixCellFor(matrix, node, rowIndex) {
  if (!matrix || !node || rowIndex === null || rowIndex === undefined) return "";
  const key = `${(node.path || [node.name || "Request"]).join(" / ")}::${rowIndex}`;
  return String((matrix.cells || {})[key] ?? "").trim();
}

/* Check one matrix cell against a response. A 3-digit number checks the status
   code. Other text must appear in the response body. Empty cells do nothing. */
function matrixCheck(cell, result) {
  const expected = String(cell ?? "").trim();
  if (!expected) return null;
  const failed = Boolean(result?.error) || result?.status === null || result?.status === undefined;
  if (/^\d{3}$/.test(expected)) {
    const want = Number(expected);
    if (failed) {
      return {
        name: `Matrix: status ${expected}`,
        passed: false,
        error: result?.error || `no response (expected status ${expected})`,
      };
    }
    const ok = Number(result.status) === want;
    return {
      name: `Matrix: status ${expected}`,
      passed: ok,
      error: ok ? null : `expected status ${expected} but got ${result.status}`,
    };
  }
  if (failed) {
    return {
      name: `Matrix: body includes "${expected}"`,
      passed: false,
      error: result?.error || "no response",
    };
  }
  const ok = String(result?.body ?? "").includes(expected);
  return {
    name: `Matrix: body includes "${expected}"`,
    passed: ok,
    error: ok ? null : `expected body to include "${expected}"`,
  };
}

/* Cases for the picked requests: repeat count, then dataset rows (if any).
   Without a dataset a repeat makes one case; with a dataset each repeat runs all rows. */
function runnerCases() {
  const cases = [];
  for (const nodeIndex of runnerSelectedIndexes()) {
    const node = state.runnerNodes[nodeIndex];
    const repeat = runnerRepeatFor(nodeIndex);
    const dataset = runnerDatasetForNode(nodeIndex);
    for (let r = 1; r <= repeat; r += 1) {
      const repeatNumber = repeat > 1 ? r : null;
      if (dataset) {
        (dataset.rows || []).forEach((row, rowIndex) => {
          const matrix = matrixForRun(runnerCollection()?.id, dataset.id);
          cases.push({
            node,
            repeatNumber,
            rowNumber: rowIndex + 1,
            datasetId: dataset.id,
            matrixCell: matrixCellFor(matrix, node, rowIndex),
            rowVars: { ...rowVarsFrom(dataset, row) },
          });
        });
      } else {
        cases.push({ node, repeatNumber, rowNumber: null, rowVars: null });
      }
    }
  }
  return cases;
}

function runnerCaseCount() {
  return runnerSelectedIndexes().reduce((sum, index) => {
    const dataset = runnerDatasetForNode(index);
    const rowCount = dataset ? (dataset.rows || []).length : 1;
    return sum + runnerRepeatFor(index) * rowCount;
  }, 0);
}

function datasetOptionsHtml(selectedId) {
  let html = '<option value="">No dataset</option>';
  for (const dataset of state.datasets) {
    html += `<option value="${esc(dataset.id)}"${dataset.id === selectedId ? " selected" : ""}>` +
      `${esc(dataset.name)} (${dataset.rows?.length ?? 0} rows)</option>`;
  }
  return html;
}

function populateRunnerDatasets() {
  const select = $("#runnerDataset");
  if (select) {
    if (!state.datasets.some((dataset) => dataset.id === state.runnerDatasetId)) state.runnerDatasetId = "";
    select.innerHTML = datasetOptionsHtml(state.runnerDatasetId);
    select.value = state.runnerDatasetId;
  }
  const modeSelect = $("#runnerDatasetMode");
  if (modeSelect) modeSelect.value = state.runnerDatasetMode;
  const wrap = $("#runnerDatasetWrap");
  if (wrap) wrap.hidden = state.runnerDatasetMode !== "same";
}

function updateRunnerFooter() {
  const total = state.runnerNodes.length;
  const picked = state.runnerSelected.size;
  const caseCount = runnerCaseCount();
  const expanded = runnerSelectedIndexes().some(
    (index) => runnerRepeatFor(index) > 1 || runnerDatasetForNode(index),
  );
  const countLabel = $("#runnerCount");
  if (countLabel) {
    countLabel.textContent = `${picked} of ${total} selected` +
      (expanded ? ` · ${caseCount} case${caseCount === 1 ? "" : "s"}` : "");
  }
  const allBtn = $("#runnerSelectAllBtn");
  if (allBtn) allBtn.textContent = total > 0 && picked === total ? "Clear all" : "Select all";
  const runBtn = $("#runnerRunBtn");
  if (runBtn && !state.runnerRunning && !state.runnerDone) {
    runBtn.disabled = caseCount === 0;
    const unit = expanded ? "case" : "request";
    runBtn.textContent = caseCount ? `Run ${caseCount} ${unit}${caseCount === 1 ? "" : "s"}` : "Run";
  }
  updateRunnerMatrixNote();
}

/* Tell the user which saved matrix cells the runner will check. */
function updateRunnerMatrixNote() {
  const note = $("#runnerMatrixNote");
  if (!note) return;
  const found = new Map();
  for (const index of runnerSelectedIndexes()) {
    const dataset = runnerDatasetForNode(index);
    if (!dataset) continue;
    const matrix = matrixForRun(runnerCollection()?.id, dataset.id);
    if (matrix && !found.has(matrix.id)) found.set(matrix.id, matrix);
  }
  const matrices = [...found.values()];
  if (!matrices.length) {
    note.hidden = true;
    note.textContent = "";
    return;
  }
  const cells = matrices.reduce((sum, matrix) => sum + Object.keys(matrix.cells || {}).length, 0);
  const names = matrices.map((matrix) => `"${matrix.name}"`).join(", ");
  note.textContent = `Test flow ${names} applies to this run (${cells} saved cell${cells === 1 ? "" : "s"}). ` +
    "A cell with a 3-digit number checks the status code; other text must be in the response body.";
  note.hidden = false;
}

/* Find a folder by its chain of names inside a collection. */
function findFolderByNamePath(items, names) {
  let level = items || [];
  let folder = null;
  for (const name of names || []) {
    folder = level.find((item) => Array.isArray(item.item) && (item.name || "Folder") === name);
    if (!folder) return null;
    level = folder.item;
  }
  return folder;
}

function runnerCollectionOptions() {
  return state.collections.map((col) =>
    `<option value="${esc(col.id)}">${esc(col.name)} (${col.requestCount || 0})</option>`,
  ).join("");
}

function runnerEnvOptions() {
  return `<option value="">No environment</option>` + state.environments.map((env) =>
    `<option value="${esc(env.id)}">${esc(env.name)}</option>`,
  ).join("");
}

function populateRunnerScopes() {
  const colSelect = $("#runnerCollectionSelect");
  if (colSelect) {
    colSelect.innerHTML = runnerCollectionOptions();
    colSelect.value = state.runnerCollection?.id || "";
  }
  const envSelect = $("#runnerEnvSelect");
  if (envSelect) {
    envSelect.innerHTML = runnerEnvOptions();
    envSelect.value = state.runnerEnvId || "";
  }
  const viewSelect = $("#runnerResultView");
  if (viewSelect) viewSelect.value = state.runnerResultView;
  const title = $("#runnerTitle");
  if (title) {
    title.textContent = state.runnerFolder?.label
      ? `Run folder: ${state.runnerFolder.label}`
      : "Run collection";
  }
}

/* Rebuild the request list from the selected collection (and folder, if scoped). */
function loadRunnerNodes() {
  const items = runnerCollection()?.raw?.item || [];
  let nodes = flattenRequests(items);
  if (state.runnerFolder) {
    const folder = findFolderByNamePath(items, state.runnerFolder.namePath);
    if (folder) {
      nodes = flattenRequests(folder.item || [], state.runnerFolder.namePath);
    } else {
      state.runnerFolder = null; // that folder is not in this collection
      populateRunnerScopes();
    }
  }
  state.runnerNodes = nodes;
  state.runnerSelected = new Set(nodes.map((_, index) => index));
  state.runnerRepeats = new Map();
  state.runnerItemDatasets = new Map();
  /* Linked datasets start selected for "each" mode. */
  nodes.forEach((node, index) => {
    const id = requestDatasetId(node.item);
    if (id && state.datasets.some((dataset) => dataset.id === id)) {
      state.runnerItemDatasets.set(index, id);
    }
  });
  const label = $("#runnerProgressLabel");
  if (label) label.textContent = `0 / ${nodes.length}`;
  renderRunnerList();
}

/* Switch the run window to another collection, keeping the dataset settings. */
async function changeRunnerCollection(id) {
  if (state.runnerRunning) return;
  const previous = state.runnerCollection;
  const previousFolder = state.runnerFolder;
  state.runnerCollection = null;
  state.runnerFolder = null;
  if (id) {
    try {
      const raw = await collectionRaw(id);
      const summary = state.collections.find((col) => col.id === id);
      state.runnerCollection = { id, name: summary?.name || raw.info?.name || "Collection", raw };
    } catch (err) {
      state.runnerCollection = previous;
      state.runnerFolder = previousFolder;
      toast(err.message, true);
      populateRunnerScopes();
      return;
    }
  }
  populateRunnerScopes();
  loadRunnerNodes();
}

function runnerDetail(result) {
  return renderResultDetail(result, state.runnerResultView, runnerSecrets());
}

function renderRunnerList() {
  const list = $("#runnerList");
  if (!list) return;
      const each = state.runnerDatasetMode === "each";
  list.innerHTML = state.runnerNodes.map((node, index) => {
    const method = String(node.item.request?.method || "GET").toUpperCase();
    const folder = node.path.slice(0, -1).join(" / ");
    const pickedDataset = state.runnerItemDatasets.has(index)
      ? state.runnerItemDatasets.get(index)
      : requestDatasetId(node.item);
    const datasetSelect = each
      ? `<select class="runner-item-dataset" data-index="${index}" title="Dataset for this request">` +
        `${datasetOptionsHtml(pickedDataset || "")}</select>`
      : "";
    return `<div class="runner-item">
      <input type="checkbox" class="runner-check" id="runnerCheck${index}" data-index="${index}" ${state.runnerSelected.has(index) ? "checked" : ""} />
      <label class="runner-name" for="runnerCheck${index}">
        <span class="m m-${esc(method)}">${esc(method)}</span>
        <span>${esc(node.name)}</span>
      </label>
      <label class="runner-repeat-wrap" title="Times to run this request">
        <span class="field-label">Times</span>
        <input class="runner-repeat" type="number" min="1" max="${RUNNER_REPEAT_MAX}" step="1" value="${runnerRepeatFor(index)}" data-index="${index}" />
      </label>
      ${datasetSelect}
      <span class="path">${esc(folder)}</span>
    </div>`;
  }).join("");
  list.querySelectorAll(".runner-check").forEach((input) => {
    input.addEventListener("change", () => {
      const index = Number(input.dataset.index);
      if (input.checked) state.runnerSelected.add(index);
      else state.runnerSelected.delete(index);
      updateRunnerFooter();
    });
  });
  list.querySelectorAll(".runner-repeat").forEach((input) => {
    input.addEventListener("change", () => {
      const index = Number(input.dataset.index);
      const times = Number(input.value);
      const clean = Number.isFinite(times) ? Math.min(RUNNER_REPEAT_MAX, Math.max(1, Math.round(times))) : 1;
      input.value = clean;
      state.runnerRepeats.set(index, clean);
      updateRunnerFooter();
    });
  });
  list.querySelectorAll(".runner-item-dataset").forEach((select) => {
    select.addEventListener("change", () => {
      const index = Number(select.dataset.index);
      state.runnerItemDatasets.set(index, select.value);
      updateRunnerFooter();
    });
  });
  updateRunnerFooter();
}

/* scope can be set from a folder's "..." menu: { namePath, label, collectionId }. */
async function openRunner(scope = null) {
  if (state.runnerRunning) {
    toast("A run is already in progress", true);
    return;
  }
  state.runnerFolder = scope?.namePath
    ? { namePath: [...scope.namePath], label: scope.label || scope.namePath[scope.namePath.length - 1] || "Folder" }
    : null;
  const collectionId = scope?.collectionId || state.activeCollection?.id || "";
  if (!collectionId) {
    toast("Import and select a collection first", true);
    return;
  }
  let collection = null;
  try {
    const raw = await collectionRaw(collectionId);
    const summary = state.collections.find((col) => col.id === collectionId);
    collection = {
      id: collectionId,
      name: summary?.name || raw.info?.name || "Collection",
      raw,
    };
  } catch (err) {
    toast(err.message, true);
    return;
  }
  state.runnerCollection = collection;
  state.runnerEnvId = state.activeEnvId || "";
  if (!flattenRequests(collection.raw.item).length) {
    toast("Collection has no requests", true);
    return;
  }

  await loadTestData();
  state.runnerDatasetMode = "none";
  state.runnerDatasetId = "";
  state.runnerRepeats = new Map();
  state.runnerItemDatasets = new Map();
  populateRunnerDatasets();
  state.runnerDone = false;
  state.runnerStop = false;
  state.runnerLastCases = [];
  $("#runnerSelect").hidden = false;
  $("#runnerProgress").hidden = true;
  $("#runnerProgress").classList.remove("runner-finished");
  $("#runnerLiveReport").innerHTML = "";
  $("#runnerResultsBar").hidden = true;
  $("#runnerSub").hidden = false;
  $("#runnerCurrent").hidden = false;
  $("#runnerCurrent").innerHTML = '<p class="hint">Waiting to start…</p>';
  $("#runnerBar").style.width = "0%";
  $("#runnerExportBtn").disabled = true;
  $("#runnerSub").textContent = "Current request";
  $("#runnerRetryBtn").hidden = true;
  $("#runnerBackBtn").hidden = true;
  $("#runnerCloseBtn").hidden = false;
  populateRunnerScopes();
  loadRunnerNodes();
  showModal("runnerModal");
}

function setRunnerProgress(done, total) {
  $("#runnerBar").style.width = `${total ? Math.round((done / total) * 100) : 0}%`;
  $("#runnerProgressLabel").textContent = `${done} / ${total}`;
}

function showRunnerStart(node, startedAt, index, total, entry = null) {
  const request = node.item.request || {};
  const method = String(request.method || "GET").toUpperCase();
  let url = request.url?.raw || "";
  try { url = buildRequest(node.item, runnerVars(entry?.rowVars)).url; } catch { /* show the raw URL */ }
  const caseLabel = caseSummaryText(entry) ? ` · ${caseSummaryText(entry)}` : "";
  $("#runnerCurrent").innerHTML = `
    <div class="runner-line">
      <span class="status-chip muted">Running ${index} of ${total}${esc(caseLabel)}</span>
      <span class="m m-${esc(method)}">${esc(method)}</span>
      <span class="runner-url">${esc(maskText(url))}</span>
    </div>
    <div class="runner-line meta">Start ${esc(runnerClock(startedAt))} · waiting for the response…</div>`;
}

/* Status line, start / finish times and the response body of one request. */
function runnerHeadHtml(result) {
  const secrets = runnerSecrets();
  const ok = !result.error && result.status !== null;
  const status = ok ? `${result.status} ${result.statusText || ""}`.trim() : "Error";
  const startedAt = result.startedAt ? new Date(result.startedAt) : null;
  const finishedAt = result.finishedAt ? new Date(result.finishedAt) : null;
  const times = startedAt && finishedAt
    ? `Start ${esc(runnerClock(startedAt))} · Finish ${esc(runnerClock(finishedAt))} · ${finishedAt - startedAt} ms`
    : "";
  return `
    <div class="runner-line">
      <span class="status-chip ${ok ? "ok" : "bad"}">${esc(status)}</span>
      <span class="m m-${esc(result.method)}">${esc(result.method)}</span>
      <span class="runner-url">${esc(maskText(result.url || "", secrets))}</span>
    </div>
    ${times ? `<div class="runner-line meta">${times}${result.error ? ` · ${esc(maskText(result.error, secrets))}` : ""}</div>` : ""}`;
}

function showRunnerResult(result) {
  $("#runnerSub").textContent = "Current request";
  $("#runnerCurrent").innerHTML = `${runnerHeadHtml(result)}
    ${result.body ? `<pre>${esc(prettyBody(result.body))}</pre>` : '<p class="hint">No response body.</p>'}`;
}

/* Full details of a finished request: tests, request, headers, body, logs. */
function showRunnerDetail(result) {
  $("#runnerSub").textContent = "Response details";
  $("#runnerCurrent").innerHTML = `${runnerHeadHtml(result)}${runnerDetail(result)}`;
}

/* Case label parts: dataset row and repeat number when they apply. */
function caseSummaryText(result) {
  if (!result) return "";
  const parts = [];
  if (result.caseRow) parts.push(`Row ${result.caseRow}`);
  if (result.caseRepeat) parts.push(`Repeat ${result.caseRepeat}`);
  return parts.join(" · ");
}

function caseTagHtml(result) {
  const text = caseSummaryText(result);
  return text ? ` <span class="case-tag">${esc(text)}</span>` : "";
}

function caseVarsText(result) {
  return Object.entries(result.caseVars || {}).map(([key, value]) => `${key}=${value}`).join(", ");
}

function appendRunnerRow(result, index) {
  const wrap = $("#runnerLiveReport");
  if (!wrap.querySelector("table")) {
    wrap.innerHTML = `<table class="report-table">
      <thead><tr><th class="expand"></th><th>#</th><th>Request</th><th>Status</th><th>Time</th><th>Tests</th><th>Result</th></tr></thead>
      <tbody></tbody></table>`;
  }
  const resultsBar = $("#runnerResultsBar");
  if (resultsBar) resultsBar.hidden = false;
  const total = result.tests.length;
  const passed = result.tests.filter((test) => test.passed).length;
  const good = !isFailedResult(result);
  const row = document.createElement("tr");
  row.className = "runner-row";
  row.dataset.index = String(state.runResults.length - 1);
  row.tabIndex = 0;
  row.title = "Click to see all request and response details";
  row.innerHTML = `
    <td class="expand"><span class="row-caret">&#9656;</span></td>
    <td class="num">${index}</td>
    <td>${esc(result.path?.join(" / ") || result.name)}${caseTagHtml(result)}</td>
    <td class="num">${esc(result.error ? "Error" : result.status ?? "-")}</td>
    <td class="num">${result.timeMs} ms</td>
    <td class="num">${total ? `${passed}/${total}` : "-"}</td>
    <td>${good ? '<span class="badge pass">passed</span>' : '<span class="badge fail">failed</span>'}</td>`;
  const toggle = () => {
    const detail = row.nextElementSibling;
    if (detail) setDetailRowOpen(row, detail.hidden);
  };
  row.addEventListener("click", toggle);
  row.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggle(); }
  });
  const detail = document.createElement("tr");
  detail.className = "runner-detail";
  detail.dataset.index = String(state.runResults.length - 1);
  detail.hidden = true;
  detail.innerHTML = `<td colspan="7">${runnerDetail(result)}</td>`;
  const body = wrap.querySelector("tbody");
  body.appendChild(row);
  body.appendChild(detail);
  wrap.scrollTop = wrap.scrollHeight;
}

/* Open or close every detail row in the runner results list. */
function setAllRunnerDetails(open) {
  $$("#runnerLiveReport .runner-row").forEach((row) => setDetailRowOpen(row, open));
}

/* Re-render expanded rows after the "Show" selection changes. */
function refreshRunnerDetails() {
  const secrets = runnerSecrets();
  $$("#runnerLiveReport .runner-detail").forEach((detail) => {
    const result = state.runResults[Number(detail.dataset.index)];
    if (result) detail.innerHTML = `<td colspan="7">${renderResultDetail(result, state.runnerResultView, secrets)}</td>`;
  });
  const current = state.lastResult;
  if (current && !$("#runnerCurrent")?.hidden && $("#runnerSub")?.textContent === "Response details") {
    $("#runnerCurrent").innerHTML = `${runnerHeadHtml(current)}${renderResultDetail(current, state.runnerResultView, secrets)}`;
  }
}

const RUNNER_DELAY_DEFAULT = 250;
const RUNNER_DELAY_MAX = 5000;

/* Wait time between requests, in ms. Empty or bad input uses the default. */
function runnerDelayMs() {
  const input = $("#runnerDelay");
  const raw = input ? Number(input.value) : NaN;
  if (!Number.isFinite(raw)) return RUNNER_DELAY_DEFAULT;
  return Math.min(RUNNER_DELAY_MAX, Math.max(0, Math.round(raw)));
}

/* Wait between requests. Stop wakes it up at once. */
function waitRunnerDelay(ms) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      state.runnerDelayCancel = null;
      resolve();
    };
    const timer = setTimeout(done, ms);
    state.runnerDelayCancel = done;
  });
}

function isFailedResult(result) {
  return Boolean(result.error) || (result.tests || []).some((test) => !test.passed);
}

/* Cases of the last run whose result failed, in the same order as the results. */
function failedRunnerCases() {
  const cases = state.runnerLastCases || [];
  return cases.filter((_, index) => {
    const result = state.runResults[index];
    return result ? isFailedResult(result) : false;
  });
}

/* Run the given cases, or build cases from the picked requests and dataset. */
async function startRun(cases, keepVars = false) {
  const picked = cases || runnerCases();
  if (!picked.length) {
    if (runnerSelectedIndexes().length) toast("A picked dataset has no rows", true);
    return;
  }
  const total = picked.length;
  const delay = runnerDelayMs();
  $("#runnerDelay").value = delay;
  state.runnerRunning = true;
  state.runnerDone = false;
  state.runnerStop = false;
  state.runnerLastCases = picked;
  if (!keepVars) state.runtimeVars = {};
  state.runResults = [];
  state.lastResultItem = null;

  $("#runnerSelect").hidden = true;
  $("#runnerProgress").hidden = false;
  $("#runnerProgress").classList.remove("runner-finished");
  $("#runnerLiveReport").innerHTML = "";
  $("#runnerResultsBar").hidden = true;
  $("#runnerSub").hidden = false;
  $("#runnerCurrent").hidden = false;
  $("#runnerCurrent").innerHTML = '<p class="hint">Starting…</p>';
  setRunnerProgress(0, total);
  const runBtn = $("#runnerRunBtn");
  runBtn.disabled = true;
  runBtn.textContent = "Running…";
  const stopBtn = $("#runnerStopBtn");
  stopBtn.hidden = false;
  stopBtn.disabled = false;
  stopBtn.textContent = "Stop";
  $("#runnerRetryBtn").hidden = true;
  $("#runnerBackBtn").hidden = true;
  $("#runnerCloseBtn").hidden = true;
  $("#runnerCloseX").hidden = true;
  $("#runnerExportBtn").disabled = true;
  const runStartedAt = Date.now();

  for (let index = 0; index < picked.length; index += 1) {
    if (state.runnerStop) break;
    if (index > 0) {
      await waitRunnerDelay(delay);
      if (state.runnerStop) break;
    }
    const entry = picked[index];
    const node = entry.node;
    const startedAt = new Date();
    showRunnerStart(node, startedAt, index + 1, total, entry);
    let result;
    try {
      const context = {
        collection: runnerCollection(),
        env: runnerEnvironment(),
        cookieScopeId: runnerCookieScopeId(),
      };
      result = await executeNode(node, entry.rowVars, context);
    } catch (err) {
      result = {
        name: node.name, path: node.path, method: "GET", url: "", status: null, statusText: "",
        timeMs: 0, headers: [], body: "", tests: [], logs: [], error: err.message || String(err),
      };
    }
    if (entry.rowNumber) {
      result.caseRow = entry.rowNumber;
      result.caseVars = entry.rowVars;
    }
    if (entry.repeatNumber) result.caseRepeat = entry.repeatNumber;
    if (entry.matrixCell) {
      const check = matrixCheck(entry.matrixCell, result);
      if (check) result.tests.push(check);
    }
    const finishedAt = new Date();
    result.startedAt = startedAt.toISOString();
    result.finishedAt = finishedAt.toISOString();
    state.runResults.push(result);
    appendRunnerRow(result, index + 1);
    showRunnerResult(result);
    setRunnerProgress(index + 1, total);
    await recordHistory(node, result, runnerSecrets());
  }

  const finished = state.runResults.length;
  const stopped = state.runnerStop && finished < total;
  const failedCases = failedRunnerCases();
  state.runnerStop = false;
  stopBtn.hidden = true;
  await saveRunReport();
  state.runnerRunning = false;
  state.runnerDone = true;
  const summary = summarize(state.runResults);
  const seconds = ((Date.now() - runStartedAt) / 1000).toFixed(1);
  $("#runnerProgressLabel").textContent =
    `${finished} / ${total}${stopped ? " · stopped" : ""} · ${seconds}s · ${summary.passed} passed, ${summary.failed} failed`;
  // After the run, the expandable result rows hold all request and response details.
  $("#runnerProgress").classList.add("runner-finished");
  $("#runnerSub").hidden = true;
  $("#runnerCurrent").hidden = true;
  if (state.runResults.length) renderResult(state.runResults[state.runResults.length - 1]);
  $("#runnerExportBtn").disabled = state.runResults.length === 0;
  $("#runnerCloseX").hidden = false;
  runBtn.disabled = false;
  runBtn.textContent = "Close";
  $("#runnerBackBtn").hidden = false;
  const retryBtn = $("#runnerRetryBtn");
  retryBtn.textContent = `Retry ${failedCases.length} failed`;
  retryBtn.hidden = failedCases.length === 0;
  loadCookies();
  if (stopped) toast("Run stopped. Finished requests are in the results.", true);
}

/* Go from the finished run back to the request selection, choices kept. */
function backToRunnerSelect() {
  if (state.runnerRunning) return;
  state.runnerDone = false;
  state.runnerStop = false;
  $("#runnerProgress").hidden = true;
  $("#runnerProgress").classList.remove("runner-finished");
  $("#runnerSelect").hidden = false;
  $("#runnerSub").hidden = false;
  $("#runnerCurrent").hidden = false;
  $("#runnerBackBtn").hidden = true;
  $("#runnerRetryBtn").hidden = true;
  $("#runnerCloseBtn").hidden = false;
  $("#runnerCloseX").hidden = false;
  renderRunnerList();
}

function wireRunner() {
  $("#runCollectionBtn").addEventListener("click", () => openRunner());
  $("#moreRunBtn")?.addEventListener("click", () => openRunner());
  $("#runnerCloseBtn").addEventListener("click", () => closeModal("runnerModal"));
  $("#runnerCollectionSelect")?.addEventListener("change", (event) => {
    if (state.runnerRunning) return;
    changeRunnerCollection(event.target.value);
  });
  $("#runnerEnvSelect")?.addEventListener("change", (event) => {
    if (state.runnerRunning) return;
    state.runnerEnvId = event.target.value;
    updateRunnerFooter();
  });
  $("#runnerResultView")?.addEventListener("change", (event) => {
    state.runnerResultView = event.target.value;
    refreshRunnerDetails();
  });
  $("#runnerExportBtn").addEventListener("click", () => {
    hideModal("runnerModal");
    openReport();
  });
  $("#runnerSelectAllBtn").addEventListener("click", () => {
    if (state.runnerRunning) return;
    const total = state.runnerNodes.length;
    state.runnerSelected = state.runnerSelected.size === total
      ? new Set()
      : new Set(state.runnerNodes.map((_, index) => index));
    renderRunnerList();
  });
  $("#runnerRunBtn").addEventListener("click", () => {
    if (state.runnerRunning) return;
    if (state.runnerDone) { hideModal("runnerModal"); return; }
    startRun();
  });
  $("#runnerBackBtn").addEventListener("click", backToRunnerSelect);
  $("#runnerExpandAllBtn").addEventListener("click", () => setAllRunnerDetails(true));
  $("#runnerCollapseAllBtn").addEventListener("click", () => setAllRunnerDetails(false));
  $("#runnerStopBtn").addEventListener("click", () => {
    if (!state.runnerRunning || state.runnerStop) return;
    state.runnerStop = true;
    if (state.runnerDelayCancel) state.runnerDelayCancel();
    const stopBtn = $("#runnerStopBtn");
    stopBtn.disabled = true;
    stopBtn.textContent = "Stopping…";
  });
  $("#runnerDatasetMode").addEventListener("change", (event) => {
    if (state.runnerRunning) return;
    state.runnerDatasetMode = event.target.value;
    $("#runnerDatasetWrap").hidden = state.runnerDatasetMode !== "same";
    renderRunnerList();
  });
  $("#runnerDataset").addEventListener("change", (event) => {
    if (state.runnerRunning) return;
    state.runnerDatasetId = event.target.value;
    updateRunnerFooter();
  });
  $("#runnerRetryBtn").addEventListener("click", () => {
    if (state.runnerRunning) return;
    const cases = failedRunnerCases();
    if (!cases.length) {
      toast("No failed requests to retry", true);
      return;
    }
    startRun(cases, true);
  });
}

/* ------------------------------------------------------------------ */
/* Result rendering                                                   */
/* ------------------------------------------------------------------ */
function prettyBody(text) {
  if (!text) return "";
  try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; }
}

/* ---------------- Response Body tools ---------------- */
function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function responseBodyText(result = state.lastResult) {
  if (!result) return "";
  if (result.error) return result.error;
  const raw = String(result.body ?? "");
  if (state.responseRaw) return raw;
  return prettyBody(raw);
}

function resetResponseTools() {
  state.responseRaw = state.settings?.defaults?.responseView === "raw";
  state.responseSearch = "";
  state.responseMatchIndex = 0;
  state.responseMatches = 0;
  const search = $("#respSearch");
  if (search) search.value = "";
}

function updateResponseToolbar() {
  const result = state.lastResult;
  const query = state.responseSearch;
  const total = state.responseMatches;
  const count = $("#respSearchCount");
  if (count) count.textContent = query ? (total ? `${state.responseMatchIndex + 1} of ${total}` : "No matches") : "";
  const prev = $("#respPrevBtn");
  const next = $("#respNextBtn");
  if (prev) prev.disabled = !total;
  if (next) next.disabled = !total;
  const copy = $("#respCopyBtn");
  const save = $("#respSaveBtn");
  if (copy) copy.disabled = !result;
  if (save) save.disabled = !result;
  const pretty = $("#respPrettyBtn");
  const raw = $("#respRawBtn");
  if (pretty) pretty.classList.toggle("active", !state.responseRaw);
  if (raw) raw.classList.toggle("active", state.responseRaw);
}

/* Wrap search matches in <mark> inside the coloured HTML. */
function markSearchMatches(bodyEl, query) {
  if (!query) return 0;
  const nodes = [];
  const walker = document.createTreeWalker(bodyEl, 4);
  let node = walker.nextNode();
  while (node) {
    nodes.push(node);
    node = walker.nextNode();
  }
  const full = nodes.map((entry) => entry.nodeValue || "").join("");
  const regex = new RegExp(escapeRegExp(query), "gi");
  const matches = [];
  let match;
  while ((match = regex.exec(full))) matches.push({ start: match.index, end: match.index + match[0].length });
  if (!matches.length) return 0;
  if (state.responseMatchIndex >= matches.length) state.responseMatchIndex = 0;
  let offset = 0;
  for (const textNode of nodes) {
    const value = textNode.nodeValue || "";
    const nodeStart = offset;
    const nodeEnd = offset + value.length;
    offset = nodeEnd;
    const hits = [];
    matches.forEach((entry, index) => {
      const start = Math.max(entry.start, nodeStart);
      const end = Math.min(entry.end, nodeEnd);
      if (start < end) hits.push({ start: start - nodeStart, end: end - nodeStart, index });
    });
    if (!hits.length) continue;
    const fragment = document.createDocumentFragment();
    let pos = 0;
    for (const hit of hits) {
      if (hit.start > pos) fragment.appendChild(document.createTextNode(value.slice(pos, hit.start)));
      const mark = document.createElement("mark");
      mark.className = "search-hit" + (hit.index === state.responseMatchIndex ? " current" : "");
      mark.textContent = value.slice(hit.start, hit.end);
      fragment.appendChild(mark);
      pos = hit.end;
    }
    if (pos < value.length) fragment.appendChild(document.createTextNode(value.slice(pos)));
    textNode.parentNode.replaceChild(fragment, textNode);
  }
  return matches.length;
}

function renderResponseBody() {
  const bodyEl = $("#responseBody");
  if (!bodyEl) return;
  const result = state.lastResult;
  if (!result) {
    state.responseMatches = 0;
    bodyEl.textContent = "";
    updateResponseToolbar();
    return;
  }
  const text = responseBodyText(result);
  if (state.responseRaw || result.error) bodyEl.textContent = text;
  else bodyEl.innerHTML = highlightJson(text);
  state.responseMatches = state.responseSearch ? markSearchMatches(bodyEl, state.responseSearch) : 0;
  const current = bodyEl.querySelector("mark.search-hit.current");
  if (current && typeof current.scrollIntoView === "function") {
    current.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  updateResponseToolbar();
}

function stepResponseMatch(delta) {
  if (!state.responseMatches) return;
  state.responseMatchIndex = (state.responseMatchIndex + delta + state.responseMatches) % state.responseMatches;
  renderResponseBody();
}

function responseContentType(result) {
  const pair = (result?.headers || []).find(([key]) => String(key).toLowerCase() === "content-type");
  return pair ? String(pair[1]) : "";
}

async function copyResponseBody() {
  const result = state.lastResult;
  if (!result) return;
  try {
    await navigator.clipboard.writeText(responseBodyText(result));
    toast("Response body copied");
  } catch {
    toast("Clipboard unavailable — select the text and copy it manually", true);
  }
}

function saveResponseBody() {
  const result = state.lastResult;
  if (!result) return;
  const type = responseContentType(result);
  const lower = type.toLowerCase();
  let ext = ".txt";
  if (lower.includes("json")) ext = ".json";
  else if (lower.includes("html")) ext = ".html";
  else if (lower.includes("xml")) ext = ".xml";
  else if (lower.includes("javascript")) ext = ".js";
  else if (lower.includes("css")) ext = ".css";
  download(`response${ext}`, responseBodyText(result), type || "text/plain");
}

function renderResult(result) {
  state.lastResult = result;
  const chip = $("#statusChip");
  if (result.error || result.status === null) {
    chip.textContent = "Error";
    chip.className = "status-chip bad";
  } else {
    chip.textContent = `${result.status} ${result.statusText || ""}`.trim();
    chip.className = "status-chip " + (result.status < 400 ? "ok" : "bad");
  }
  $("#timeLabel").textContent = `${result.timeMs} ms`;
  $("#sizeLabel").textContent = formatBytes(result.size);

  resetResponseTools();
  renderResponseBody();
  $("#responseHeaders").innerHTML = renderHeaderTable(result.headers);
  $("#testResults").innerHTML = renderTestList(result.tests);
  $("#consoleLogs").textContent = result.logs.length ? result.logs.join("\n") : "(no logs)";

  const savedTab = state.settings?.defaults?.responseTab;
  activateResponseTab(["body", "headers", "tests", "logs"].includes(savedTab) ? savedTab : "body");
  $("#exportReportBtn").disabled = false;
  updateSaveExampleButton();
}

function renderHeaderTable(headers) {
  if (!headers || !headers.length) return '<p class="empty">No response headers</p>';
  const rows = headers
    .map(([key, value]) => `<tr><td>${esc(key)}</td><td class="hv">${esc(value)}</td></tr>`)
    .join("");
  return `<table class="header-table">${rows}</table>`;
}

/* Small key/value list used inside the expanded run/report detail cards. */
function renderDetailHeaders(headers) {
  if (!headers || !headers.length) return '<p class="empty">No headers</p>';
  return `<dl class="detail-headers">${headers.map(([key, value]) =>
    `<div class="detail-header-row"><dt>${esc(key)}</dt><dd>${esc(value)}</dd></div>`,
  ).join("")}</dl>`;
}

function renderTestList(tests) {
  if (!tests || !tests.length) return '<p class="empty">No tests for this request.</p>';
  return tests.map((test) => `<div class="test-row"><div class="test-name">` +
    `<span class="badge ${test.passed ? "pass" : "fail"}">${test.passed ? "PASS" : "FAIL"}</span>` +
    `<span>${esc(test.name)}</span></div>` +
    (test.error ? `<div class="test-error">${esc(test.error)}</div>` : "") +
    `</div>`).join("");
}

function activateResponseTab(name) {
  const map = { body: "#responseBodyPanel", headers: "#responseHeaders", tests: "#testResults", logs: "#consoleLogs" };
  $$("#responseTabs .tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.rtab === name));
  Object.entries(map).forEach(([key, selector]) => {
    $(selector).classList.toggle("active", key === name);
  });
}

/* ------------------------------------------------------------------ */
/* Report                                                             */
/* ------------------------------------------------------------------ */
function summarize(results) {
  let passed = 0;
  let failed = 0;
  let errors = 0;
  let duration = 0;
  for (const result of results) {
    duration += result.timeMs || 0;
    if (result.error) errors += 1;
    for (const test of result.tests) {
      if (test.passed) passed += 1;
      else failed += 1;
    }
  }
  return { total: results.length, passed, failed, errors, duration };
}

function resultStatus(result) {
  return result.error ? "ERROR" : (result.status ?? "-");
}

function renderRequestDetail(result, showHeaders = true) {
  const headRows = showHeaders
    ? Object.entries(result.request?.headers || {})
      .map(([key, value]) => `<div class="detail-header-row"><dt>${esc(key)}</dt><dd>${esc(value)}</dd></div>`)
      .join("")
    : "";
  const body = result.request?.body;
  return `
    <div class="detail-request-line"><span class="method m-${esc(result.method || "GET")}">${esc(result.method || "GET")}</span><span class="detail-url">${esc(result.url || "")}</span></div>
    ${showHeaders ? (headRows ? `<dl class="detail-headers">${headRows}</dl>` : '<p class="empty">No request headers</p>') : ""}
    ${body ? `<pre class="detail-body">${esc(body)}</pre>` : ""}`;
}

/* Which detail blocks a runner result shows. The report window always uses "all". */
const RUNNER_VIEWS = {
  all: { tests: true, request: true, headers: true, logs: true, body: true },
  response: { tests: false, request: false, headers: false, logs: false, body: true },
  "response-tests": { tests: true, request: false, headers: false, logs: false, body: true },
  "no-headers": { tests: true, request: true, headers: false, logs: true, body: true },
};

function renderResultDetail(result, view = "all", secrets = null) {
  result = maskDeep(result, secrets || secretValues());
  const show = RUNNER_VIEWS[view] || RUNNER_VIEWS.all;
  const body = result.error
    ? `<pre class="detail-body detail-error">${esc(result.error)}</pre>`
    : `<pre class="detail-body">${esc(prettyBody(result.body))}</pre>`;
  const logs = result.logs?.length ? result.logs.join("\n") : "(no logs)";
  const caseVars = caseVarsText(result);
  const caseLabel = caseSummaryText(result);
  const caseLine = caseLabel
    ? `<div class="detail-case">${esc(caseLabel)}${caseVars ? `<span class="detail-case-vars">${esc(caseVars)}</span>` : ""}</div>`
    : "";
  const status = resultStatus(result);
  const statusClass = result.error || result.status >= 400 ? "fail" : "pass";
  return `
    <div class="result-detail">
      <div class="detail-summary">
        <div class="detail-summary-main">
          <span class="method m-${esc(result.method || "GET")}">${esc(result.method || "GET")}</span>
          <span class="detail-title">${esc(result.path?.join(" / ") || result.name || "Request")}</span>
          <span class="badge ${statusClass}">${esc(status)}</span>
        </div>
        <div class="detail-summary-meta">
          ${result.status != null ? `<span>${esc(`${result.status} ${result.statusText || ""}`.trim())}</span>` : ""}
          <span>${result.timeMs} ms</span>
          <span>${formatBytes(result.size)}</span>
        </div>
      </div>
      ${caseLine}
      <div class="detail-summary-url">${esc(result.url || "")}</div>
      <div class="detail-grid">
        ${show.tests ? `<section class="detail-block">
          <h4>Test results</h4>
          ${renderTestList(result.tests)}
        </section>` : ""}
        ${show.request ? `<section class="detail-block">
          <h4>Request</h4>
          ${renderRequestDetail(result, show.headers)}
        </section>` : ""}
        ${show.headers ? `<section class="detail-block">
          <h4>Response headers</h4>
          ${renderDetailHeaders(result.headers)}
        </section>` : ""}
        ${show.logs ? `<section class="detail-block">
          <h4>Logs</h4>
          <pre class="detail-body detail-logs">${esc(logs)}</pre>
        </section>` : ""}
      </div>
      ${show.body ? `<section class="detail-block detail-block-wide">
        <h4>Response body</h4>
        ${body}
      </section>` : ""}
    </div>`;
}

/* Open or close the detail row below a report or runner row. */
function setDetailRowOpen(row, open) {
  const detail = row.nextElementSibling;
  if (!detail) return;
  if (!detail.classList.contains("report-detail") && !detail.classList.contains("runner-detail")) return;
  detail.hidden = !open;
  row.classList.toggle("open", open);
  const caret = row.querySelector(".row-caret");
  if (caret) caret.innerHTML = open ? "&#9662;" : "&#9656;";
}

function renderReport(results) {
  results = maskDeep(results);
  const summary = summarize(results);
  $("#reportSummary").innerHTML = `
    <div class="summary-card"><div class="num">${summary.total}</div><div class="lbl">Requests</div></div>
    <div class="summary-card pass"><div class="num">${summary.passed}</div><div class="lbl">Tests passed</div></div>
    <div class="summary-card fail"><div class="num">${summary.failed}</div><div class="lbl">Tests failed</div></div>
    <div class="summary-card"><div class="num">${summary.errors}</div><div class="lbl">Request errors</div></div>
    <div class="summary-card"><div class="num">${summary.duration} ms</div><div class="lbl">Total time</div></div>`;

  const rows = results.map((result, index) => {
    const total = result.tests.length;
    const passCount = result.tests.filter((test) => test.passed).length;
    const status = resultStatus(result);
    return `<tr class="report-row" data-index="${index}" tabindex="0" title="Click to see test results and response">
      <td class="expand"><span class="row-caret">&#9656;</span></td>
      <td>${esc(result.path?.join(" / ") || result.name)}${caseTagHtml(result)}</td>
      <td class="num ${"m-" + result.method}">${esc(result.method)}</td>
      <td class="num">${esc(status)}</td>
      <td class="num">${result.timeMs} ms</td>
      <td class="num">${total ? `${passCount}/${total}` : "-"}</td>
      <td>${result.error || passCount !== total ? '<span class="badge fail">failed</span>' : '<span class="badge pass">passed</span>'}</td>
    </tr>
    <tr class="report-detail" hidden><td colspan="7">${renderResultDetail(result)}</td></tr>`;
  }).join("");

  $("#reportTable").innerHTML = `
    <table class="report-table">
      <thead><tr><th class="expand"></th><th>Request</th><th>Method</th><th>Status</th><th>Time</th><th>Tests</th><th>Result</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;

  $$("#reportTable .report-row").forEach((row) => {
    const toggle = () => {
      const detail = row.nextElementSibling;
      if (!detail) return;
      setDetailRowOpen(row, detail.hidden);
    };
    row.addEventListener("click", toggle);
    row.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggle(); }
    });
  });
}

function currentReportSource() {
  return state.runResults.length ? state.runResults : (state.lastResult ? [state.lastResult] : []);
}

/* Results shown in the report window: a saved run, or the live results. */
function reportResults() {
  return maskDeep(state.reportView?.results || currentReportSource());
}

function syncReportButton() {
  $("#exportReportBtn").disabled = !currentReportSource().length && !state.reports.length;
}

async function loadReports() {
  try {
    const items = await api("/api/reports");
    state.reports = Array.isArray(items) ? items : [];
  } catch (err) {
    toast(err.message, true);
  }
  syncReportButton();
}

/* Save a collection run so it can be opened again later (best effort). */
async function saveRunReport() {
  if (!state.runResults.length) return;
  const col = state.activeCollection;
  try {
    const saved = await api("/api/reports", {
      method: "POST",
      body: JSON.stringify({
        at: Date.now(),
        collectionId: col?.id || "",
        collectionName: col?.name || "Collection",
        results: maskDeep(state.runResults, runnerSecrets()),
      }),
    });
    state.reports = [saved, ...state.reports].slice(0, REPORT_LIMIT);
  } catch { /* the report window still shows the live results */ }
}

function renderReportList() {
  const list = $("#reportList");
  if (!list) return;
  const live = currentReportSource();
  let html = `<button class="dataset-item${state.reportView === null ? " active" : ""}" type="button" data-live="1">
      <span>Latest</span><span class="count">${live.length}</span>
    </button>`;
  if (!state.reports.length) {
    html += '<p class="empty">No saved runs yet.</p>';
  } else {
    for (const report of state.reports) {
      const when = new Date(report.at);
      const clock = when.toLocaleTimeString([], { hour12: false });
      const active = state.reportView?.id === report.id ? " active" : "";
      const label = `${report.collectionName || "Collection"} · ${clock}`;
      html += `<button class="dataset-item${active}" type="button" data-report="${esc(report.id)}" title="${esc(`${label} — ${when.toLocaleString()}`)}">
        <span>${esc(label)}</span>
        <span class="count">${report.summary?.total ?? 0}</span>
      </button>`;
    }
  }
  list.innerHTML = html;
  $("[data-live]", list).addEventListener("click", () => {
    state.reportView = null;
    renderReportList();
    renderReport(currentReportSource());
  });
  list.querySelectorAll("[data-report]").forEach((btn) => {
    btn.addEventListener("click", () => openSavedReport(btn.dataset.report));
  });
}

async function openSavedReport(id) {
  try {
    const saved = await api(`/api/reports/${id}`);
    state.reportView = saved;
    renderReportList();
    renderReport(saved.results || []);
  } catch (err) {
    await loadReports();
    if (state.reportView?.id === id) {
      state.reportView = null;
      renderReport(currentReportSource());
    }
    renderReportList();
    toast(err.message, true);
  }
}

/* Open the report window: live results if any, else the newest saved run. */
async function openReport() {
  state.reportView = null;
  await loadReports();
  const live = currentReportSource();
  if (!live.length && !state.reports.length) {
    toast("Run a request or a collection first", true);
    return;
  }
  if (live.length) {
    renderReportList();
    renderReport(live);
  } else {
    await openSavedReport(state.reports[0].id);
    if (!state.reportView) renderReport([]);
  }
  showModal("reportModal");
}

function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}

function exportJson() {
  const results = reportResults();
  if (!results.length) return;
  download("postman-report.json", JSON.stringify({ summary: summarize(results), results }, null, 2), "application/json");
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function exportCsv() {
  const results = reportResults();
  if (!results.length) return;
  const rows = [["Request", "Case", "Method", "URL", "Status", "Time (ms)", "Tests passed", "Tests failed", "Result", "Error"]];
  for (const result of results) {
    const passed = result.tests.filter((test) => test.passed).length;
    rows.push([
      result.path?.join(" / ") || result.name || "",
      caseSummaryText(result),
      result.method || "",
      result.url || "",
      resultStatus(result),
      result.timeMs ?? 0,
      passed,
      result.tests.length - passed,
      isFailedResult(result) ? "failed" : "passed",
      result.error || "",
    ]);
  }
  const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  download("postman-report.csv", csv, "text/csv");
}

function exportResultDetail(result) {
  const tests = result.tests.map((test) =>
    `<li class="${test.passed ? "pass" : "fail"}">${test.passed ? "PASS" : "FAIL"} — ${esc(test.name)}${test.error ? `<div class="err">${esc(test.error)}</div>` : ""}</li>`
  ).join("");
  const resHeaders = (result.headers || [])
    .map(([key, value]) => `<tr><td>${esc(key)}</td><td>${esc(value)}</td></tr>`)
    .join("");
  const reqHeaders = Object.entries(result.request?.headers || {})
    .map(([key, value]) => `<tr><td>${esc(key)}</td><td>${esc(value)}</td></tr>`)
    .join("");
  const logs = result.logs?.length ? result.logs.join("\n") : "";
  return `
    ${result.error ? `<pre class="err">${esc(result.error)}</pre>` : ""}
    <h4>Test results</h4>
    ${tests ? `<ul>${tests}</ul>` : "<p>No tests.</p>"}
    <h4>Request</h4>
    <p class="path">${esc(result.method)} ${esc(result.url)}</p>
    ${reqHeaders ? `<table>${reqHeaders}</table>` : "<p>No request headers.</p>"}
    ${result.request?.body ? `<pre>${esc(result.request.body)}</pre>` : ""}
    <h4>Response headers</h4>
    ${resHeaders ? `<table>${resHeaders}</table>` : "<p>No response headers.</p>"}
    <h4>Response body</h4>
    <pre>${esc(prettyBody(result.body))}</pre>
    ${logs ? `<h4>Logs</h4><pre>${esc(logs)}</pre>` : ""}`;
}

/* Build the exported HTML report. Every request has a details block
   with all request and response details, and Expand / Collapse all buttons. */
function buildReportHtml(results, when = new Date()) {
  const summary = summarize(results);
  const rows = results.map((result) => {
    const total = result.tests.length;
    const passCount = result.tests.filter((test) => test.passed).length;
    const status = result.error ? "ERROR" : result.status;
    const cls = result.error || passCount !== total ? "fail" : "pass";
    const path = esc(result.path?.join(" / ") || result.name || "");
    return `<details class="req" open>
      <summary>
        <span class="req-title">${esc(result.method)} ${esc(result.url)}</span>
        <span class="req-status ${cls}">${esc(status ?? "-")} · ${result.timeMs} ms · ${formatBytes(result.size)}</span>
        <span class="path">${path}${caseSummaryText(result) ? ` · ${esc(caseSummaryText(result))}` : ""}</span>
      </summary>
      <div class="req-body">${exportResultDetail(result)}</div>
    </details>`;
  }).join("");

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>API test report</title>
  <style>
    body{font-family:system-ui,sans-serif;background:#12141a;color:#e6e8ee;padding:32px;max-width:960px;margin:auto}
    h1{margin:0 0 4px}.meta{color:#8b93a7;margin-bottom:16px}
    .cards{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:16px}
    .card{background:#1f232d;border:1px solid #2a2f3a;border-radius:8px;padding:12px 16px;min-width:110px}
    .card b{display:block;font-size:22px}.card span{color:#8b93a7;font-size:11px;text-transform:uppercase}
    .pass{color:#3fb950}.fail{color:#f85149}
    .toolbar{display:flex;gap:8px;margin-bottom:16px}
    .toolbar button{background:#1f232d;color:#e6e8ee;border:1px solid #2a2f3a;border-radius:6px;padding:5px 10px;cursor:pointer;font-size:12px}
    .toolbar button:hover{background:#2a2f3a}
    .req{border-top:1px solid #2a2f3a}
    .req>summary{cursor:pointer;padding:14px 0;display:flex;gap:10px;flex-wrap:wrap;align-items:baseline;list-style:none}
    .req>summary::-webkit-details-marker{display:none}
    .req>summary::before{content:"\\25B8";color:#8b93a7;font-size:11px}
    .req[open]>summary::before{content:"\\25BE"}
    .req-title{font-size:14px;font-weight:600}
    .req-status{font-size:12px;font-weight:400}
    .req-body{padding:0 0 14px 14px}
    .path{color:#8b93a7;font-size:12px;margin:4px 0}
    ul{padding-left:18px;font-size:13px}.err{color:#f85149;font-size:12px;white-space:pre-wrap}
    pre{background:#0e1016;padding:10px;border-radius:6px;overflow:auto;font-size:12px;white-space:pre-wrap;word-break:break-word}
    h4{margin:14px 0 6px;font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#8b93a7}
    table{width:100%;border-collapse:collapse;font-family:ui-monospace,SFMono-Regular,monospace;font-size:11px}
    td{padding:3px 6px;border-bottom:1px solid #2a2f3a;vertical-align:top;word-break:break-word}
    td:first-child{color:#79c0ff;width:32%}
  </style></head><body>
  <h1>API test report</h1>
  <div class="meta">${when.toLocaleString()}</div>
  <div class="cards">
    <div class="card"><b>${summary.total}</b><span>Requests</span></div>
    <div class="card"><b class="pass">${summary.passed}</b><span>Tests passed</span></div>
    <div class="card"><b class="fail">${summary.failed}</b><span>Tests failed</span></div>
    <div class="card"><b>${summary.errors}</b><span>Request errors</span></div>
    <div class="card"><b>${summary.duration} ms</b><span>Total time</span></div>
  </div>
  <div class="toolbar">
    <button type="button" onclick="setAllReports(true)">Expand all</button>
    <button type="button" onclick="setAllReports(false)">Collapse all</button>
  </div>
  ${rows}
  <script>
    function setAllReports(open) {
      document.querySelectorAll("details.req").forEach(function (item) { item.open = open; });
    }
  </script>
  </body></html>`;
}

function exportHtml() {
  const results = reportResults();
  if (!results.length) return;
  download("postman-report.html", buildReportHtml(results), "text/html");
}

/* ------------------------------------------------------------------ */
/* Environment editor                                                 */
/* ------------------------------------------------------------------ */
function renderEnvRows(values) {
  const wrap = $("#envRows");
  wrap.innerHTML = "";
  for (const entry of values) addEnvRow(entry.key || "", entry.value ?? "", isSecretVar(entry));
}

function addEnvRow(key = "", value = "", secret = false) {
  const row = document.createElement("div");
  row.className = "env-row";
  row.innerHTML =
    '<input class="e-key" placeholder="key" spellcheck="false" />' +
    '<input class="e-value" placeholder="value" spellcheck="false" />' +
    '<label class="secret-toggle" title="Hide this value in the editor, exports, history and reports"><input type="checkbox" class="e-secret" />Secret</label>' +
    '<button class="remove" title="Remove" type="button">&#10005;</button>';
  row.querySelector(".e-key").value = key;
  row.querySelector(".e-value").value = value;
  wireSecretToggle(row, secret);
  row.querySelector(".remove").addEventListener("click", () => {
    if (confirmRowRemoval("environment variable")) row.remove();
  });
  $("#envRows").appendChild(row);
}

function openEnvEditor() {
  const env = activeEnvironment();
  state.editingEnvId = env ? env.id : null;
  $("#envName").value = env ? env.name : "";
  renderEnvRows(env ? env.values : [{ key: "baseUrl", value: "" }]);
  $("#deleteEnvBtn").hidden = !env;
  showModal("envModal");
}

async function deleteEnvironment() {
  const env = state.environments.find((entry) => entry.id === state.editingEnvId);
  if (!env) return;
  if (!window.confirm(`Delete environment "${env.name}"? Variables in it will no longer resolve.`)) return;
  try {
    await api(`/api/environments/${env.id}`, { method: "DELETE" });
    state.editingEnvId = null;
    if (state.activeEnvId === env.id) state.activeEnvId = null;
    await loadEnvironments();
    renderCurl();
    loadCookies();
    hideModal("envModal");
    toast(`Deleted environment "${env.name}"`);
  } catch (err) {
    toast(err.message, true);
  }
}

async function saveEnvironment() {
  const name = $("#envName").value.trim();
  if (!name) { toast("Environment name is required", true); return; }
  const values = $$("#envRows .env-row").map((row) => {
    const entry = {
      key: row.querySelector(".e-key").value.trim(),
      value: row.querySelector(".e-value").value,
      enabled: true,
    };
    if (row.querySelector(".e-secret")?.checked) entry.secret = true;
    return entry;
  }).filter((entry) => entry.key);

  try {
    const saved = await api("/api/environments", {
      method: "POST",
      body: JSON.stringify({ id: state.editingEnvId, name, values }),
    });
    await loadEnvironments();
    state.activeEnvId = saved.id;
    renderEnvSelect();
    renderCurl();
    loadCookies();
    hideModal("envModal");
    toast(`Environment "${saved.name}" saved`);
  } catch (err) {
    toast(err.message, true);
  }
}

async function loadEnvironments() {
  state.environments = await api("/api/environments");
  if (state.activeEnvId && !state.environments.some((env) => env.id === state.activeEnvId)) {
    state.activeEnvId = null;
  }
  renderEnvSelect();
}

function safeFileName(name, fallback) {
  const clean = String(name || "").trim().replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "");
  return clean || fallback;
}

const OAUTH_SECRET_KEYS = new Set(["clientSecret", "password", "accessToken"]);

function scrubAuthSecrets(auth) {
  if (!auth || auth.type !== "oauth2" || !Array.isArray(auth.oauth2)) return;
  for (const field of auth.oauth2) {
    if (field && OAUTH_SECRET_KEYS.has(field.key)) field.value = "";
  }
}

function scrubNodeAuthSecrets(node) {
  if (!node || typeof node !== "object") return;
  scrubAuthSecrets(node.auth);
  scrubAuthSecrets(node.request?.auth);
  for (const child of node.item || []) scrubNodeAuthSecrets(child);
}

function collectionExportPayload(name, raw) {
  const data = JSON.parse(JSON.stringify(raw || {}));
  data.info = data.info || {};
  data.info.name = name;
  data.info.schema = data.info.schema || "https://schema.getpostman.com/json/collection/v2.1.0/collection.json";
  if (Array.isArray(data.variable)) {
    data.variable = data.variable.map((entry) => (isSecretVar(entry) ? { ...entry, value: "", secret: true } : entry));
  }
  scrubNodeAuthSecrets(data);
  return data;
}

function environmentExportPayload(env) {
  return {
    name: env.name,
    values: (env.values || []).map((entry) => {
      const secret = isSecretVar(entry);
      return {
        key: entry.key,
        value: secret ? "" : entry.value,
        enabled: entry.enabled !== false,
        type: secret ? "secret" : (entry.type && entry.type !== "secret" ? entry.type : "default"),
      };
    }),
    _postman_variable_scope: "environment",
    _postman_exported_at: new Date().toISOString(),
    _postman_exported_using: "Mini Postman",
  };
}

function exportItemHtml(kind, id, name) {
  return `<label class="export-item"><input type="checkbox" data-kind="${kind}" value="${esc(id)}" /><span>${esc(name)}</span></label>`;
}

function openExportModal() {
  const colList = $("#exportCollectionList");
  const envList = $("#exportEnvironmentList");

  colList.innerHTML = state.collections.length
    ? state.collections.map((col) => exportItemHtml("collection", col.id, col.name)).join("")
    : '<p class="empty">No collections</p>';
  envList.innerHTML = state.environments.length
    ? state.environments.map((env) => exportItemHtml("environment", env.id, env.name)).join("")
    : '<p class="empty">No environments</p>';

  const check = (list, id) => {
    if (!id) return;
    const box = $$("input[type=checkbox]", list).find((input) => input.value === id);
    if (box) box.checked = true;
  };
  check(colList, state.activeCollection?.id);
  check(envList, state.activeEnvId);
  const openCurlBtn = $("#exportOpenCurlBtn");
  if (openCurlBtn) openCurlBtn.disabled = !state.selected;
  syncExportButtons();
  showModal("exportModal");
}

function exportBoxes(kind) {
  return $$(`#export${kind}List input[type=checkbox]`);
}

function syncExportButtons() {
  ["Collection", "Environment"].forEach((kind) => {
    const btn = $(`#exportAll${kind}sBtn`);
    const boxes = exportBoxes(kind);
    if (!btn) return;
    const allOn = boxes.length > 0 && boxes.every((box) => box.checked);
    btn.textContent = allOn ? "Clear" : "Select all";
    btn.disabled = boxes.length === 0;
  });
}

function toggleExportAll(kind) {
  const boxes = exportBoxes(kind);
  const allOn = boxes.length > 0 && boxes.every((box) => box.checked);
  boxes.forEach((box) => { box.checked = !allOn; });
  syncExportButtons();
}

async function exportSelected() {
  const colIds = exportBoxes("Collection").filter((box) => box.checked).map((box) => box.value);
  const envIds = exportBoxes("Environment").filter((box) => box.checked).map((box) => box.value);
  if (!colIds.length && !envIds.length) {
    toast("Select at least one collection or environment", true);
    return;
  }

  const files = [];
  try {
    for (const id of colIds) {
      const summary = state.collections.find((col) => col.id === id);
      const name = summary?.name || "Collection";
      const raw = await collectionRaw(id);
      files.push({
        name: `${safeFileName(name, "collection")}.postman_collection.json`,
        data: collectionExportPayload(name, raw),
      });
    }
  } catch (err) {
    toast(err.message, true);
    return;
  }
  for (const id of envIds) {
    const env = state.environments.find((entry) => entry.id === id);
    if (!env) continue;
    files.push({
      name: `${safeFileName(env.name, "environment")}.postman_environment.json`,
      data: environmentExportPayload(env),
    });
  }

  hideModal("exportModal");
  files.forEach((file, index) => {
    setTimeout(() => download(file.name, JSON.stringify(file.data, null, 2), "application/json"), index * 400);
  });
  toast(`Exported ${files.length} file${files.length === 1 ? "" : "s"}`);
}

/* Export one or more requests as a shell script of cURL commands. */
function curlScriptFor(title, entries) {
  const lines = ["#!/usr/bin/env bash", `# ${title}`, "# Exported from Mini Postman", ""];
  for (const entry of entries) {
    lines.push(`# --- ${(entry.path || [entry.name || "Request"]).join(" / ")} ---`);
    let command = "";
    try {
      command = buildCurl(entry.item);
    } catch (err) {
      lines.push(`# Skipped: ${err.message}`);
      lines.push("");
      continue;
    }
    if (command.includes("<access-token>")) {
      lines.push("# Replace <access-token> with a real OAuth 2 access token.");
    }
    lines.push(command, "");
  }
  return lines.join("\n");
}

function exportCurlEntries(title, entries) {
  if (!entries.length) { toast("No requests to export", true); return; }
  const script = curlScriptFor(title, entries);
  download(`${safeFileName(title, "curl")}.sh`, script, "application/x-sh");
  toast(`Exported ${entries.length} request${entries.length === 1 ? "" : "s"} as cURL`);
}

function exportRequestCurl(item) {
  if (!item) { toast("Open a request first", true); return; }
  const name = item.name || "Request";
  exportCurlEntries(name, [{ item, name, path: [name] }]);
}

function exportFolderCurl(folder) {
  if (!folder) return;
  const name = folder.name || "Folder";
  exportCurlEntries(name, flattenRequests(folder.item || [], [name]));
}

function exportCollectionCurl(col = state.activeCollection) {
  if (!col) { toast("Select a collection first", true); return; }
  exportCurlEntries(col.name || "Collection", flattenRequests(col.raw?.item || [], []));
}

/* Full screen for the Tests and Pre-request editors ---------------- */
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") exitEditorFullscreen();
});

function exitEditorFullscreen() {
  $$(".tab-panel.fullscreen").forEach((panel) => panel.classList.remove("fullscreen"));
  ["#fullscreenTestsBtn", "#fullscreenPreBtn"].forEach((selector) => {
    const btn = $(selector);
    if (btn) btn.textContent = "Full screen";
  });
}

function toggleEditorFullscreen(panelName, btn) {
  const panel = $(`.tab-panel[data-panel="${panelName}"]`);
  if (!panel) return;
  const open = !panel.classList.contains("fullscreen");
  exitEditorFullscreen();
  if (!open) return;
  panel.classList.add("fullscreen");
  btn.textContent = "Exit full screen";
  const area = $("textarea", panel);
  if (area) area.focus();
}

function renderEnvSelect() {
  const select = $("#envSelect");
  if (!select) {
    renderCurl();
    return;
  }
  select.innerHTML = '<option value="">No environment</option>';
  for (const env of state.environments) {
    const option = document.createElement("option");
    option.value = env.id;
    option.textContent = env.name;
    select.appendChild(option);
  }
  select.value = state.activeEnvId || "";
  renderCurl();
}

/* ------------------------------------------------------------------ */
/* Import                                                             */
/* ------------------------------------------------------------------ */
async function importFile(file) {
  const text = await file.text();
  return importText(text, file.name);
}

async function importText(text, name = "") {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) { toast("Paste text to import first", true); return false; }
  let data = null;
  try { data = JSON.parse(trimmed); } catch { data = null; }

  if (data && Array.isArray(data.values)) { await importEnvironmentData(data); return true; }
  if (data && (Array.isArray(data.item) || (data.info && !data.openapi && !data.swagger && !data.paths))) { await importCollectionData(data); return true; }
  // OpenAPI/Swagger (JSON or YAML) or any spec the server can convert.
  if (data && (data.openapi || data.swagger || (data.paths && data.info))) {
    await importSpecData(data, name);
    return true;
  }
  const commands = splitCurlCommands(trimmed);
  if (commands.length) return importCurlCommands(commands);
  // Not JSON we recognise - try sending as spec text (YAML OpenAPI etc.)
  await importSpecText(trimmed, name);
  return true;
}

function openImportModal(target = null) {
  state.curlImportTarget = target;
  $("#importPaste").value = "";
  const note = $("#importCurlTargetNote");
  if (note) {
    note.hidden = !target?.label;
    note.textContent = target?.label ? `cURL requests are added inside "${target.label}".` : "";
  }
  showModal("importModal");
  setTimeout(() => { const area = $("#importPaste"); if (area) area.focus(); }, 0);
}

async function ensureCurlImportCollection() {
  if (state.activeCollection) return true;
  const base = "cURL import";
  const names = new Set(state.collections.map((col) => col.name));
  let name = base;
  let index = 2;
  while (names.has(name)) { name = `${base} ${index}`; index += 1; }
  try {
    const result = await api("/api/import", {
      method: "POST",
      body: JSON.stringify({
        collection: {
          info: { name, schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
          item: [],
        },
      }),
    });
    await loadCollections();
    await selectCollection(result.id);
    return true;
  } catch (err) {
    toast(err.message, true);
    return false;
  }
}

async function importCurlCommands(commands) {
  const list = Array.isArray(commands) ? commands : splitCurlCommands(commands);
  if (!list.length) { toast("No cURL commands found", true); return false; }
  const specs = [];
  for (let index = 0; index < list.length; index += 1) {
    try {
      specs.push(parseCurl(list[index]));
    } catch (err) {
      toast(`cURL ${index + 1}: ${err.message}`, true);
      return false;
    }
  }
  for (const spec of specs) {
    if (!/^https?:\/\//i.test(spec.url) && !spec.url.includes("{{")) {
      toast("URL must start with http:// or https://, or use a {{variable}}", true);
      return false;
    }
  }
  if (!(await ensureCurlImportCollection())) return false;

  const rootItems = state.activeCollection.raw.item || (state.activeCollection.raw.item = []);
  let container = rootItems;
  const target = state.curlImportTarget;
  if (target?.folderPath?.length) {
    const found = itemsAtPath(rootItems, target.folderPath);
    if (!found) { toast("That folder no longer exists", true); return false; }
    container = found;
  }
  if (state.requestFilter) {
    state.requestFilter = "";
    const search = $("#treeSearch");
    if (search) search.value = "";
  }

  const created = [];
  for (const spec of specs) {
    const item = itemFromSpec(spec);
    container.push(item);
    created.push(item);
  }
  renderTree();
  markDirty();
  if (created.length) openTab(created[created.length - 1]);
  toast(`Imported ${created.length} cURL request${created.length === 1 ? "" : "s"}`);
  return true;
}

async function importSpecData(data, name) {
  try {
    const result = await api("/api/import", {
      method: "POST",
      body: JSON.stringify({ collection: data, name: name || "" }),
    });
    await loadCollections();
    await selectCollection(result.id);
    toast(`Imported "${result.name}" (${result.requestCount} requests)`);
  } catch (err) {
    toast(err.message, true);
  }
}

async function importSpecText(text, name) {
  try {
    const result = await api("/api/import", {
      method: "POST",
      body: JSON.stringify({ specText: text, name: name || "" }),
    });
    await loadCollections();
    await selectCollection(result.id);
    toast(`Imported "${result.name}" (${result.requestCount} requests)`);
  } catch (err) {
    toast(err.message, true);
  }
}

async function importCollectionData(data) {
  try {
    const result = await api("/api/import", {
      method: "POST",
      body: JSON.stringify({ collection: data }),
    });
    await loadCollections();
    await selectCollection(result.id);
    toast(`Imported "${result.name}" (${result.requestCount} requests)`);
  } catch (err) {
    toast(err.message, true);
  }
}

async function importEnvironmentData(data) {
  try {
    const values = (Array.isArray(data.values) ? data.values : []).map((entry) => {
      const out = {
        key: entry?.key ?? "",
        value: entry?.value ?? "",
        enabled: entry?.enabled !== false,
      };
      if (isSecretVar(entry)) out.secret = true;
      return out;
    });
    const saved = await api("/api/environments", {
      method: "POST",
      body: JSON.stringify({ name: data.name || "Imported environment", values }),
    });
    await loadEnvironments();
    state.activeEnvId = saved.id;
    renderEnvSelect();
    toast(`Imported environment "${saved.name}"`);
  } catch (err) {
    toast(err.message, true);
  }
}

/* ------------------------------------------------------------------ */
/* Test data                                                          */
/* ------------------------------------------------------------------ */
/* Python script template for the current fields, with loop count n (default 1). */
function datasetScriptTemplate(fields, count = 1) {
  const list = (Array.isArray(fields) && fields.length ? fields : ["field1"])
    .map((field, index) => String(field ?? "").trim() || `field${index + 1}`);
  const n = Math.max(1, Math.trunc(Number(count)) || 1);
  const entries = list
    .map((field) => `        ${JSON.stringify(field)}: "",  # static text or xeger("[A-Z]{3}")`)
    .join("\n");
  return `# Python script. One row per loop.\n# Use a static value or xeger(pattern) for a Python xeger value.\nn = ${n}\nrows = []\nfor i in range(n):\n    rows.append({\n${entries}\n    })\n`;
}

function isLegacyDatasetScript(script) {
  return typeof script === "string" && /^\s*return\s*\[/.test(script);
}

function populateDatasetRegexField(fields, wanted) {
  const select = $("#datasetRegexField");
  if (!select) return;
  const names = (Array.isArray(fields) ? fields : [])
    .map((field, index) => String(field ?? "").trim() || `field${index + 1}`);
  if (!names.length) names.push("field1");
  select.innerHTML = "";
  for (const name of names) {
    const option = document.createElement("option");
    option.value = name;
    option.textContent = name;
    select.appendChild(option);
  }
  select.value = names.includes(wanted) ? wanted : names[0];
}

function syncDatasetRegexField() {
  const draft = state.datasetDraft;
  if (!draft) return;
  populateDatasetRegexField(draft.fields, draft.config?.regexField || document.querySelector("#datasetRegexField")?.value || "");
}

function syncDatasetRulePattern() {
  const row = $("#datasetRulePatternRow");
  if (row) row.hidden = $("#datasetRule")?.value !== "custom";
}
const FIRST_NAMES = ["Ada", "Grace", "Alan", "Katherine", "Linus", "Margaret", "Dennis", "Barbara"];
const LAST_NAMES = ["Lovelace", "Hopper", "Turing", "Johnson", "Torvalds", "Hamilton", "Ritchie", "Liskov"];
const WORDS = ["alpha", "bravo", "cobalt", "delta", "ember", "forest", "glacier", "harbor", "indigo", "jasper"];

function randomOf(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function randomUuid() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = Math.floor(Math.random() * 16);
    const v = ch === "x" ? r : ((r & 0x3) | 0x8);
    return v.toString(16);
  });
}

function ruleValue(rule, index) {
  const first = randomOf(FIRST_NAMES);
  const last = randomOf(LAST_NAMES);
  switch (rule) {
    case "fullName": return `${first} ${last}`;
    case "firstName": return first;
    case "email": return `${first}.${last}${index + 1}@example.com`.toLowerCase();
    case "username": return `${first.toLowerCase()}${index + 1}`;
    case "phone": return `+1-555-${100 + ((index * 37) % 900)}-${1000 + Math.floor(Math.random() * 9000)}`;
    case "uuid": return randomUuid();
    case "integer": return String(Math.floor(Math.random() * 1000));
    case "decimal": return (Math.random() * 100).toFixed(2);
    case "boolean": return Math.random() < 0.5 ? "true" : "false";
    case "date": return new Date(Date.now() + index * 86400000).toISOString().slice(0, 10);
    case "word": return randomOf(WORDS);
    case "sentence": return `${randomOf(WORDS)} ${randomOf(WORDS)} ${randomOf(WORDS)}.`;
    case "url": return `https://example.com/${randomOf(WORDS)}/${index + 1}`;
    default: return "";
  }
}

/* Body params of a request become dataset field labels. Raw JSON uses its keys; other raw text uses "body". */
function datasetBodyParamKeys(requestItem) {
  const request = requestItem?.request && typeof requestItem.request === "object" ? requestItem.request : requestItem || {};
  const body = request.body && typeof request.body === "object" ? request.body : {};
  const mode = body.mode || "none";
  const keys = [];
  const add = (key) => {
    const name = String(key ?? "").trim();
    if (name && !keys.includes(name)) keys.push(name);
  };
  if (mode === "urlencoded" || mode === "formdata") {
    for (const field of Array.isArray(body[mode]) ? body[mode] : []) add(field?.key);
  } else if (mode === "raw") {
    const raw = typeof body.raw === "string" ? body.raw.trim() : "";
    if (!raw) return keys;
    let parsed;
    let isJson = true;
    try { parsed = JSON.parse(raw); } catch { isJson = false; }
    if (isJson && parsed && typeof parsed === "object") {
      const rows = Array.isArray(parsed)
        ? parsed.filter((entry) => entry && typeof entry === "object" && !Array.isArray(entry))
        : [parsed];
      const before = keys.length;
      for (const row of rows) for (const key of Object.keys(row)) add(key);
      if (keys.length === before) add("body");
    } else {
      add("body");
    }
  }
  return keys;
}

function datasetHeaderKeys(requestItem) {
  const request = requestItem?.request && typeof requestItem.request === "object" ? requestItem.request : requestItem || {};
  const headers = Array.isArray(request.header) ? request.header : [];
  const keys = [];
  for (const header of headers) {
    const key = String(header?.key ?? "").trim();
    if (!key) continue;
    const label = `headers_${key}`;
    if (!keys.includes(label)) keys.push(label);
  }
  return keys;
}

/* Build dataset fields and rows from a request. previousRows keeps values for fields that stay. */
function datasetFieldsFromRequest(requestItem, includeHeaders, previousRows = null) {
  const fields = datasetBodyParamKeys(requestItem);
  if (includeHeaders) {
    for (const label of datasetHeaderKeys(requestItem)) {
      if (!fields.includes(label)) fields.push(label);
    }
  }
  const rows = previousRows?.length
    ? previousRows.map((row) => Object.fromEntries(fields.map((field) => [field, row[field] ?? ""])))
    : [Object.fromEntries(fields.map((field) => [field, ""]))];
  return { fields, rows };
}

async function loadTestData() {
  try {
    const data = await api("/api/testdata");
    state.datasets = data.datasets || [];
    state.matrices = data.matrices || [];
  } catch (err) {
    toast(err.message, true);
  }
  renderDatasetList();
  renderMatrixList();
  populateMatrixSelects();
  renderRequestDataset(state.selected);
}

function renderDatasetList() {
  const list = $("#datasetList");
  if (!list) return;
  list.innerHTML = "";
  if (!state.datasets.length) {
    list.innerHTML = '<p class="empty">No datasets yet.</p>';
    return;
  }
  for (const dataset of state.datasets) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "dataset-item" + (dataset.id === state.datasetDraft?.id ? " active" : "");
    btn.innerHTML = `<span>${esc(dataset.name)}</span><span class="count">${dataset.rows?.length ?? 0}</span>`;
    btn.addEventListener("click", () => selectDataset(dataset.id));
    list.appendChild(btn);
  }
}

function newDataset() {
  state.datasetDraft = {
    id: null,
    name: "New dataset",
    mode: "manual",
    config: {},
    fields: ["field1"],
    rows: [{ field1: "" }],
  };
  renderDatasetEditor();
}

function selectDataset(id) {
  const dataset = state.datasets.find((entry) => entry.id === id);
  if (!dataset) return;
  state.datasetDraft = JSON.parse(JSON.stringify(dataset));
  renderDatasetEditor();
}

function applyTestDataViewLayout() {
  const panel = $("#testDataModal");
  if (!panel) return;
  if (isTestDataStandalone()) {
    if (panel.parentElement !== document.body) document.body.appendChild(panel);
    panel.hidden = false;
    return;
  }
  const view = state.testData.tabOpen ? state.testData.view : "request";
  const workspace = $(".workspace");
  const requestPane = $(".request-pane");
  const openTabs = $(".open-tabs");
  if (workspace) workspace.classList.toggle("testdata-tab-view", view === "tab");
  panel.hidden = view !== "tab";
  if (view === "tab" && requestPane && openTabs) {
    if (panel.parentElement !== requestPane || panel.previousElementSibling !== openTabs) {
      requestPane.insertBefore(panel, openTabs.nextSibling);
    }
  } else if (panel.parentElement !== document.body) {
    document.body.appendChild(panel);
  }
}

function renderTestDataView() {
  applyTestDataViewLayout();
  if (!isTestDataStandalone()) renderTabs();
}

function setTestDataView() {
  if (!state.testData.tabOpen) return;
  state.testData.view = "tab";
  if (state.proxy.tabOpen && state.proxy.view === "proxy") {
    state.proxy.view = "request";
    applyProxyViewLayout();
  }
  if (state.flow.tabOpen && state.flow.view === "tab") {
    state.flow.view = "request";
    applyFlowViewLayout();
  }
  if (state.testMatrix.tabOpen && state.testMatrix.view === "tab") {
    state.testMatrix.view = "request";
    applyTestMatrixViewLayout();
  }
  renderTestDataView();
}

function closeTestDataTab() {
  const td = state.testData;
  td.tabOpen = false;
  td.view = "request";
  if (isTestDataStandalone()) {
    hideModal("testDataModal");
    window.close();
    setTimeout(() => {
      if (!window.closed) window.location.href = window.location.pathname;
    }, 150);
    return;
  }
  applyTestDataViewLayout();
  renderTabs();
}

function clearStandaloneParams(url) {
  for (const key of ["proxy", "testdata", "flow", "testmatrix"]) url.searchParams.delete(key);
  return url;
}

function openTestDataWindow() {
  const url = clearStandaloneParams(new URL(window.location.href));
  url.searchParams.set("testdata", "1");
  const tab = window.open(url.toString(), "_blank");
  if (!tab) {
    toast("The browser blocked the new tab. Allow pop-ups for this site.", true);
    return;
  }
  if (!isTestDataStandalone()) closeTestDataTab();
}

async function openTestData() {
  if (state.testData.tabOpen && state.datasetDraft) {
    setTestDataView();
    return;
  }
  if (!state.datasets.length) await loadTestData();
  if (state.datasets.length) selectDataset(state.datasets[0].id);
  else newDataset();
  state.testData.tabOpen = true;
  state.testData.view = "tab";
  if (state.proxy.tabOpen && state.proxy.view === "proxy") {
    state.proxy.view = "request";
    applyProxyViewLayout();
  }
  if (state.flow.tabOpen && state.flow.view === "tab") {
    state.flow.view = "request";
    applyFlowViewLayout();
  }
  if (state.testMatrix.tabOpen && state.testMatrix.view === "tab") {
    state.testMatrix.view = "request";
    applyTestMatrixViewLayout();
  }
  renderTestDataView();
}

function syncDatasetConfigVisibility() {
  const mode = $("#datasetMode").value;
  $$("[data-ds-config]").forEach((panel) => {
    panel.hidden = panel.dataset.dsConfig !== mode;
  });
}

function renderDatasetEditor() {
  const draft = state.datasetDraft;
  if (!draft) return;
  $("#datasetName").value = draft.name || "";
  $("#datasetMode").value = draft.mode || "manual";
  const config = draft.config || {};
  const autoScript = config.scriptAuto === true || !config.script || isLegacyDatasetScript(config.script);
  $("#datasetScriptCount").value = String(config.scriptCount ?? 1);
  $("#datasetScript").value = autoScript ? datasetScriptTemplate(draft.fields, config.scriptCount ?? 1) : config.script;
  $("#datasetRegex").value = config.pattern ?? "[\\w.+-]+@[\\w-]+\\.[\\w.]+";
  $("#datasetRegexCount").value = String(config.regexCount ?? 5);
  $("#datasetRuleField").value = config.ruleField ?? "email";
  $("#datasetRule").value = config.rule ?? "email";
  $("#datasetRulePattern").value = config.rulePattern ?? "";
  $("#datasetRuleCount").value = String(config.count ?? 5);
  $("#datasetIncludeHeaders").checked = Boolean(config.includeHeaders);
  $("#deleteDatasetBtn").hidden = !draft.id;
  syncDatasetConfigVisibility();
  syncDatasetRulePattern();
  populateDatasetSource();
  renderDatasetGrid();
  populateDatasetRegexField(draft.fields, config.regexField);
  renderDatasetList();
}

function populateDatasetSource() {
  const select = $("#datasetCollection");
  const draft = state.datasetDraft;
  if (!select || !draft) return;
  draft.config = draft.config || {};
  const savedId = draft.config.collectionId || "";
  const collectionId = state.collections.some((col) => col.id === savedId) ? savedId : "";
  select.innerHTML = '<option value="">No collection</option>';
  for (const col of state.collections) {
    const option = document.createElement("option");
    option.value = col.id;
    option.textContent = `${col.name} (${col.requestCount ?? 0})`;
    select.appendChild(option);
  }
  select.value = collectionId;
  if (collectionId && state.datasetCollectionId === collectionId && state.datasetCollectionRaw) {
    renderDatasetRequestSelect();
  } else if (collectionId) {
    loadDatasetCollection(collectionId);
  } else {
    state.datasetSourceToken += 1;
    state.datasetCollectionId = "";
    state.datasetCollectionRaw = null;
    renderDatasetRequestSelect();
  }
}

async function loadDatasetCollection(id) {
  const token = ++state.datasetSourceToken;
  state.datasetCollectionId = id || "";
  state.datasetCollectionRaw = null;
  if (!id) { renderDatasetRequestSelect(); return; }
  try {
    const raw = await collectionRaw(id);
    if (token !== state.datasetSourceToken) return;
    state.datasetCollectionRaw = raw;
  } catch (err) {
    if (token !== state.datasetSourceToken) return;
    toast(err.message, true);
  }
  renderDatasetRequestSelect();
}

function renderDatasetRequestSelect() {
  const select = $("#datasetRequest");
  const draft = state.datasetDraft;
  if (!select || !draft) return;
  const wanted = draft.config?.requestKey || "";
  const requests = flattenRequests(state.datasetCollectionRaw?.item || []);
  select.innerHTML = '<option value="">Choose a request</option>';
  for (const node of requests) {
    const option = document.createElement("option");
    option.value = node.path.join(" / ");
    option.textContent = node.path.join(" / ");
    select.appendChild(option);
  }
  select.value = requests.some((node) => node.path.join(" / ") === wanted) ? wanted : "";
}

function changeDatasetCollection() {
  if (!state.datasetDraft) return;
  const id = $("#datasetCollection")?.value || "";
  state.datasetDraft.config = { ...(state.datasetDraft.config || {}), collectionId: id, requestKey: "" };
  loadDatasetCollection(id);
}

function applyDatasetRequest() {
  const draft = collectDatasetDraft();
  if (!draft) return;
  const key = $("#datasetRequest")?.value || "";
  const includeHeaders = Boolean($("#datasetIncludeHeaders")?.checked);
  draft.config = { ...draft.config, requestKey: key, includeHeaders };
  if (!key) {
    state.datasetDraft = draft;
    renderDatasetEditor();
    return;
  }
  const node = flattenRequests(state.datasetCollectionRaw?.item || []).find((entry) => entry.path.join(" / ") === key);
  if (!node) {
    state.datasetDraft = draft;
    toast("Request not found", true);
    return;
  }
  const built = datasetFieldsFromRequest(node.item, includeHeaders, null);
  if (!built.fields.length) {
    state.datasetDraft = draft;
    renderDatasetEditor();
    toast("No body params found for this request. Add fields by hand.", true);
    return;
  }
  draft.fields = built.fields;
  draft.rows = built.rows;
  state.datasetDraft = draft;
  renderDatasetEditor();
  toast(`Filled ${built.fields.length} field${built.fields.length === 1 ? "" : "s"} from ${node.name}`);
}

function applyDatasetHeadersToggle() {
  const draft = collectDatasetDraft();
  if (!draft) return;
  const key = $("#datasetRequest")?.value || "";
  const includeHeaders = Boolean($("#datasetIncludeHeaders")?.checked);
  draft.config = { ...draft.config, includeHeaders, requestKey: key };
  const node = key
    ? flattenRequests(state.datasetCollectionRaw?.item || []).find((entry) => entry.path.join(" / ") === key)
    : null;
  if (!node) {
    state.datasetDraft = draft;
    return;
  }
  const built = datasetFieldsFromRequest(node.item, includeHeaders, draft.rows.length ? draft.rows : null);
  if (!built.fields.length) {
    state.datasetDraft = draft;
    return;
  }
  draft.fields = built.fields;
  draft.rows = built.rows;
  state.datasetDraft = draft;
  renderDatasetEditor();
}

function renderDatasetGrid() {
  const wrap = $("#datasetGrid");
  const draft = state.datasetDraft;
  if (!wrap || !draft) return;
  if (!draft.fields.length) draft.fields = ["field1"];
  wrap.innerHTML = "";

  const table = document.createElement("table");
  table.className = "dataset-table";

  const headRow = document.createElement("tr");
  const idxHead = document.createElement("th");
  idxHead.className = "idx";
  headRow.appendChild(idxHead);

  draft.fields.forEach((field, index) => {
    const th = document.createElement("th");
    const head = document.createElement("div");
    head.className = "df-head";
    const input = document.createElement("input");
    input.className = "df-name";
    input.value = field;
    input.spellcheck = false;
    input.title = "Field name";
    input.addEventListener("change", () => renameDatasetField(index));
    head.appendChild(input);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove df-remove";
    remove.title = "Remove field";
    remove.innerHTML = "&#10005;";
    remove.addEventListener("click", () => removeDatasetField(index));
    head.appendChild(remove);
    th.appendChild(head);
    headRow.appendChild(th);
  });
  const actionsHead = document.createElement("th");
  actionsHead.className = "actions";
  headRow.appendChild(actionsHead);
  const thead = document.createElement("thead");
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  draft.rows.forEach((row, rowIndex) => {
    const tr = document.createElement("tr");
    const idx = document.createElement("td");
    idx.className = "idx";
    idx.textContent = String(rowIndex + 1);
    tr.appendChild(idx);

    draft.fields.forEach((field) => {
      const td = document.createElement("td");
      const input = document.createElement("input");
      input.className = "df-cell";
      input.value = row[field] ?? "";
      input.spellcheck = false;
      td.appendChild(input);
      tr.appendChild(td);
    });

    const actions = document.createElement("td");
    actions.className = "actions";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove";
    remove.innerHTML = "&#10005;";
    remove.title = "Remove row";
    remove.addEventListener("click", () => {
      if (!confirmRowRemoval("dataset row")) return;
      const snapshot = readDatasetGrid();
      snapshot.rows.splice(rowIndex, 1);
      Object.assign(state.datasetDraft, snapshot);
      renderDatasetGrid();
    });
    actions.appendChild(remove);
    tr.appendChild(actions);
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  wrap.appendChild(table);

  $("#datasetCount").textContent = `${draft.fields.length} field${draft.fields.length === 1 ? "" : "s"} · ${draft.rows.length} row${draft.rows.length === 1 ? "" : "s"}`;
  syncDatasetRegexField();
}

function readDatasetGrid() {
  const fields = $$("#datasetGrid .df-name").map((input, index) => input.value.trim() || `field${index + 1}`);
  const rows = $$("#datasetGrid tbody tr").map((tr) => {
    const cells = $$(".df-cell", tr);
    const row = {};
    fields.forEach((field, index) => { row[field] = cells[index]?.value ?? ""; });
    return row;
  });
  return { fields, rows };
}

function renameDatasetField(index) {
  const draft = state.datasetDraft;
  if (!draft) return;
  const oldFields = draft.fields.slice();
  const fields = $$("#datasetGrid .df-name").map((input, i) => input.value.trim() || `field${i + 1}`);
  const values = $$("#datasetGrid tbody tr").map((tr) => $$(".df-cell", tr).map((cell) => cell.value));
  const rows = values.map((cells) => {
    const row = {};
    fields.forEach((field, i) => { row[field] = cells[i] ?? ""; });
    return row;
  });
  draft.fields = fields;
  draft.rows = rows.length ? rows : [Object.fromEntries(fields.map((field) => [field, ""]))];
  if (oldFields[index] && oldFields[index] !== fields[index]) toast(`Renamed ${oldFields[index]} to ${fields[index]}`);
  renderDatasetGrid();
}

function collectDatasetConfig() {
  return {
    collectionId: $("#datasetCollection")?.value || "",
    requestKey: $("#datasetRequest")?.value || "",
    includeHeaders: Boolean($("#datasetIncludeHeaders")?.checked),
    script: $("#datasetScript").value,
    scriptAuto: state.datasetDraft?.config?.scriptAuto === true || !state.datasetDraft?.config?.script || isLegacyDatasetScript(state.datasetDraft?.config?.script),
    scriptCount: Math.max(1, Number($("#datasetScriptCount")?.value) || 1),
    pattern: $("#datasetRegex").value,
    regexField: $("#datasetRegexField")?.value || "",
    regexCount: Math.max(1, Number($("#datasetRegexCount")?.value) || 5),
    ruleField: $("#datasetRuleField").value.trim() || "value",
    rule: $("#datasetRule").value,
    rulePattern: $("#datasetRulePattern").value,
    count: Number($("#datasetRuleCount").value) || 5,
  };
}

function collectDatasetDraft() {
  const draft = state.datasetDraft;
  if (!draft) return null;
  const grid = readDatasetGrid();
  return {
    ...draft,
    name: $("#datasetName").value.trim() || "Untitled dataset",
    mode: $("#datasetMode").value,
    config: collectDatasetConfig(),
    fields: grid.fields.length ? grid.fields : draft.fields,
    rows: grid.fields.length ? grid.rows : draft.rows,
  };
}

/* Add a Rule field or update its values. Other fields and their rows stay. */
function mergeRuleValues(fields, rows, field, values) {
  const name = String(field ?? "").trim() || "value";
  const nextFields = fields.includes(name) ? fields.slice() : [...fields, name];
  const nextRows = rows.map((row) => Object.fromEntries(nextFields.map((key) => [key, row?.[key] ?? ""])));
  while (nextRows.length < values.length) {
    nextRows.push(Object.fromEntries(nextFields.map((key) => [key, ""])));
  }
  values.forEach((value, index) => {
    if (nextRows[index]) nextRows[index][name] = value;
  });
  return { fields: nextFields, rows: nextRows };
}

async function generateDatasetValues() {
  const draft = collectDatasetDraft();
  if (!draft) return;
  state.datasetDraft = draft;

  try {
    if (draft.mode === "script") {
      const result = await api("/api/testdata/generate", {
        method: "POST",
        body: JSON.stringify({
          mode: "script",
          fields: draft.fields,
          rows: draft.rows,
          config: draft.config,
        }),
      });
      draft.fields = result.fields;
      draft.rows = result.rows;
    } else if (draft.mode === "regex") {
      if (!draft.config.pattern) throw new Error("Regex pattern is required");
      if (!draft.config.regexField) throw new Error("Pick a field name");
      const result = await api("/api/testdata/generate", {
        method: "POST",
        body: JSON.stringify({
          mode: "regex",
          fields: draft.fields,
          rows: draft.rows,
          config: draft.config,
        }),
      });
      draft.fields = result.fields;
      draft.rows = result.rows;
    } else if (draft.mode === "rule") {
      if (draft.config.rule === "custom") {
        if (!draft.config.rulePattern) throw new Error("Custom rule pattern is required");
        const result = await api("/api/testdata/generate", {
          method: "POST",
          body: JSON.stringify({
            mode: "rule",
            fields: draft.fields,
            rows: draft.rows,
            config: draft.config,
          }),
        });
        draft.fields = result.fields;
        draft.rows = result.rows;
      } else {
        const count = Math.min(Math.max(Number(draft.config.count) || 1, 1), 500);
        const values = Array.from({ length: count }, (_, index) => ruleValue(draft.config.rule, index));
        const merged = mergeRuleValues(draft.fields, draft.rows, draft.config.ruleField, values);
        draft.fields = merged.fields;
        draft.rows = merged.rows;
      }
    } else if (!draft.rows.length) {
      draft.rows = [Object.fromEntries(draft.fields.map((field) => [field, ""]))];
    }

    renderDatasetEditor();
    toast(`Generated ${draft.rows.length} row${draft.rows.length === 1 ? "" : "s"}`);
  } catch (err) {
    toast(err.message, true);
  }
}

function addDatasetField() {
  const draft = collectDatasetDraft();
  if (!draft) return;
  let number = draft.fields.length + 1;
  let name = `field${number}`;
  while (draft.fields.includes(name)) { number += 1; name = `field${number}`; }
  draft.fields = [...draft.fields, name];
  draft.rows = draft.rows.length
    ? draft.rows.map((row) => ({ ...row, [name]: "" }))
    : [Object.fromEntries(draft.fields.map((field) => [field, ""]))];
  state.datasetDraft = draft;
  renderDatasetEditor();
}

function removeDatasetField(index) {
  const draft = collectDatasetDraft();
  if (!draft) return;
  if (draft.fields.length <= 1) { toast("A dataset needs at least one field", true); return; }
  if (!confirmRowRemoval("dataset field and its values")) return;
  const removed = draft.fields[index];
  draft.fields = draft.fields.filter((_, fieldIndex) => fieldIndex !== index);
  draft.rows = draft.rows.map((row) => {
    const next = { ...row };
    delete next[removed];
    return next;
  });
  state.datasetDraft = draft;
  renderDatasetEditor();
}

function addDatasetRow() {
  const draft = collectDatasetDraft();
  if (!draft) return;
  draft.rows = [...draft.rows, Object.fromEntries(draft.fields.map((field) => [field, ""]))];
  state.datasetDraft = draft;
  renderDatasetEditor();
}

async function saveDataset() {
  const draft = collectDatasetDraft();
  if (!draft) return;
  if (!draft.fields.length) { toast("Add at least one field", true); return; }
  try {
    const saved = await api("/api/testdata/datasets", {
      method: "POST",
      body: JSON.stringify({
        id: draft.id,
        name: draft.name,
        mode: draft.mode,
        fields: draft.fields,
        rows: draft.rows,
        config: draft.config,
      }),
    });
    await loadTestData();
    selectDataset(saved.id);
    toast(`Saved dataset "${saved.name}"`);
  } catch (err) {
    toast(err.message, true);
  }
}

async function deleteDataset() {
  const draft = state.datasetDraft;
  if (!draft?.id) return;
  if (!window.confirm(`Delete dataset "${draft.name}"? Matrices using it are removed too.`)) return;
  try {
    await api(`/api/testdata/datasets/${draft.id}`, { method: "DELETE" });
    await loadTestData();
    if (state.datasets.length) selectDataset(state.datasets[0].id);
    else newDataset();
    toast(`Deleted dataset "${draft.name}"`);
  } catch (err) {
    toast(err.message, true);
  }
}

/* ------------------------------------------------------------------ */
/* Test Flow (saved matrix of APIs and test data cases)               */
/* ------------------------------------------------------------------ */
/* Hide the other tool tabs so only one fills the workspace. */
function hideOtherToolViews(except) {
  if (except !== "proxy" && state.proxy.tabOpen && state.proxy.view === "proxy") {
    state.proxy.view = "request";
    applyProxyViewLayout();
  }
  if (except !== "testdata" && state.testData.tabOpen && state.testData.view === "tab") {
    state.testData.view = "request";
    applyTestDataViewLayout();
  }
  if (except !== "flow" && state.flow.tabOpen && state.flow.view === "tab") {
    state.flow.view = "request";
    applyFlowViewLayout();
  }
  if (except !== "testmatrix" && state.testMatrix.tabOpen && state.testMatrix.view === "tab") {
    state.testMatrix.view = "request";
    applyTestMatrixViewLayout();
  }
}

function renderMatrixList() {
  const list = $("#matrixList");
  if (!list) return;
  list.innerHTML = "";
  if (!state.matrices.length) {
    list.innerHTML = '<p class="empty">No flows yet.</p>';
    return;
  }
  for (const matrix of state.matrices) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "dataset-item" + (matrix.id === state.matrixDraft?.id ? " active" : "");
    btn.innerHTML = `<span>${esc(matrix.name)}</span><span class="count">${Object.keys(matrix.cells || {}).length}</span>`;
    btn.addEventListener("click", () => selectMatrix(matrix.id));
    list.appendChild(btn);
  }
}

function populateMatrixSelects() {
  const collectionSelect = $("#matrixCollection");
  const datasetSelect = $("#matrixDataset");
  if (!collectionSelect || !datasetSelect) return;

  const collectionId = state.matrixDraft?.collectionId || state.activeCollection?.id || "";
  collectionSelect.innerHTML = '<option value="">Choose a collection</option>';
  for (const col of state.collections) {
    const option = document.createElement("option");
    option.value = col.id;
    option.textContent = `${col.name} (${col.requestCount})`;
    collectionSelect.appendChild(option);
  }
  collectionSelect.value = state.collections.some((col) => col.id === collectionId) ? collectionId : "";

  const datasetId = state.matrixDraft?.datasetId || state.datasets[0]?.id || "";
  datasetSelect.innerHTML = '<option value="">Choose test data</option>';
  for (const dataset of state.datasets) {
    const option = document.createElement("option");
    option.value = dataset.id;
    option.textContent = `${dataset.name} (${dataset.rows?.length ?? 0} rows)`;
    datasetSelect.appendChild(option);
  }
  datasetSelect.value = state.datasets.some((dataset) => dataset.id === datasetId) ? datasetId : "";
}

function currentMatrixDataset() {
  return state.datasets.find((dataset) => dataset.id === state.matrixDraft?.datasetId) || null;
}

function newMatrix() {
  state.matrixCollectionRaw = null;
  state.matrixDraft = {
    id: null,
    name: "New flow",
    collectionId: state.activeCollection?.id || state.collections[0]?.id || "",
    datasetId: state.datasets[0]?.id || "",
    cells: {},
  };
  renderMatrixEditor();
  loadMatrixCollection(state.matrixDraft.collectionId);
}

function selectMatrix(id) {
  const matrix = state.matrices.find((entry) => entry.id === id);
  if (!matrix) return;
  state.matrixCollectionRaw = null;
  state.matrixDraft = {
    id: matrix.id,
    name: matrix.name,
    collectionId: matrix.collectionId,
    datasetId: matrix.datasetId,
    cells: { ...(matrix.cells || {}) },
  };
  renderMatrixEditor();
  loadMatrixCollection(matrix.collectionId);
}

function applyFlowViewLayout() {
  const panel = $("#testFlowModal");
  if (!panel) return;
  if (isFlowStandalone()) {
    if (panel.parentElement !== document.body) document.body.appendChild(panel);
    panel.hidden = false;
    return;
  }
  const view = state.flow.tabOpen ? state.flow.view : "request";
  const workspace = $(".workspace");
  const requestPane = $(".request-pane");
  const openTabs = $(".open-tabs");
  if (workspace) workspace.classList.toggle("flow-tab-view", view === "tab");
  panel.hidden = view !== "tab";
  if (view === "tab" && requestPane && openTabs) {
    if (panel.parentElement !== requestPane || panel.previousElementSibling !== openTabs) {
      requestPane.insertBefore(panel, openTabs.nextSibling);
    }
  } else if (panel.parentElement !== document.body) {
    document.body.appendChild(panel);
  }
}

function renderFlowView() {
  applyFlowViewLayout();
  if (!isFlowStandalone()) renderTabs();
}

function setFlowView() {
  if (!state.flow.tabOpen) return;
  state.flow.view = "tab";
  hideOtherToolViews("flow");
  renderFlowView();
}

function closeFlowTab() {
  state.flow.tabOpen = false;
  state.flow.view = "request";
  if (isFlowStandalone()) {
    hideModal("testFlowModal");
    window.close();
    setTimeout(() => {
      if (!window.closed) window.location.href = window.location.pathname;
    }, 150);
    return;
  }
  applyFlowViewLayout();
  renderTabs();
}

function openFlowWindow() {
  const url = clearStandaloneParams(new URL(window.location.href));
  url.searchParams.set("flow", "1");
  const tab = window.open(url.toString(), "_blank");
  if (!tab) {
    toast("The browser blocked the new tab. Allow pop-ups for this site.", true);
    return;
  }
  if (!isFlowStandalone()) closeFlowTab();
}

async function openTestFlow() {
  if (!state.datasets.length && !state.matrices.length) await loadTestData();
  if (state.flow.tabOpen && state.matrixDraft) {
    setFlowView();
    return;
  }
  if (state.matrices.length) selectMatrix(state.matrices[0].id);
  else newMatrix();
  state.flow.tabOpen = true;
  state.flow.view = "tab";
  hideOtherToolViews("flow");
  renderFlowView();
}

function renderMatrixEditor() {
  const draft = state.matrixDraft;
  if (!draft) return;
  $("#matrixName").value = draft.name || "";
  $("#deleteMatrixBtn").hidden = !draft.id;
  populateMatrixSelects();
  renderMatrixList();
  renderMatrixTable();
}

async function loadMatrixCollection(id) {
  state.matrixCollectionRaw = null;
  if (!id) { renderMatrixTable(); return; }
  try {
    state.matrixCollectionRaw = await api(`/api/collections/${id}`);
  } catch (err) {
    toast(err.message, true);
  }
  renderMatrixTable();
}

function renderMatrixTable() {
  const wrap = $("#matrixGrid");
  const info = $("#matrixInfo");
  const draft = state.matrixDraft;
  if (!wrap) return;
  if (!draft) { wrap.innerHTML = '<p class="empty">Create a flow to get started.</p>'; return; }

  const collection = state.matrixCollectionRaw;
  if (!collection) {
    wrap.innerHTML = '<p class="empty">Select an imported collection to link its APIs.</p>';
    if (info) info.textContent = "Select a collection and test data";
    return;
  }

  const requests = flattenRequests(collection.item);
  if (!requests.length) {
    wrap.innerHTML = '<p class="empty">That collection has no requests.</p>';
    if (info) info.textContent = "No APIs in this collection";
    return;
  }

  const dataset = currentMatrixDataset();
  if (!dataset) {
    wrap.innerHTML = '<p class="empty">Generate or save test data to add case columns.</p>';
    if (info) info.textContent = "Select test data";
    return;
  }

  wrap.innerHTML = "";
  const table = document.createElement("table");
  table.className = "matrix-table";

  const headRow = document.createElement("tr");
  const apiHead = document.createElement("th");
  apiHead.className = "api-col";
  apiHead.textContent = "API";
  headRow.appendChild(apiHead);

  (dataset.rows || []).forEach((row, index) => {
    const th = document.createElement("th");
    const title = document.createElement("div");
    title.className = "case-title";
    title.textContent = `Case ${index + 1}`;
    const summary = document.createElement("div");
    summary.className = "case-summary";
    summary.textContent = Object.entries(row)
      .slice(0, 2)
      .map(([key, value]) => `${key}=${value}`)
      .join(" · ") || "—";
    th.append(title, summary);
    headRow.appendChild(th);
  });

  const thead = document.createElement("thead");
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  for (const node of requests) {
    const tr = document.createElement("tr");
    const method = (node.item.request?.method || "GET").toUpperCase();
    const apiKey = node.path.join(" / ");

    const apiCell = document.createElement("td");
    apiCell.className = "api-col";
    apiCell.innerHTML = `<span class="method m-${esc(method)}">${esc(method)}</span><span class="api-name">${esc(apiKey)}</span>`;
    tr.appendChild(apiCell);

    (dataset.rows || []).forEach((_, caseIndex) => {
      const td = document.createElement("td");
      const input = document.createElement("input");
      input.className = "mx-cell";
      input.dataset.api = apiKey;
      input.dataset.case = String(caseIndex);
      input.placeholder = "—";
      input.spellcheck = false;
      input.value = draft.cells[`${apiKey}::${caseIndex}`] || "";
      td.appendChild(input);
      tr.appendChild(td);
    });

    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  wrap.appendChild(table);

  if (info) info.textContent = `${requests.length} API${requests.length === 1 ? "" : "s"} × ${dataset.rows.length} case${dataset.rows.length === 1 ? "" : "s"}`;
}

function collectMatrixCells() {
  const cells = {};
  $$("#matrixGrid .mx-cell").forEach((input) => {
    const value = input.value.trim();
    if (value) cells[`${input.dataset.api}::${input.dataset.case}`] = value;
  });
  return cells;
}

function collectMatrixDraft() {
  const draft = state.matrixDraft;
  if (!draft) return null;
  const hasTable = Boolean($("#matrixGrid .matrix-table"));
  return {
    ...draft,
    name: $("#matrixName").value.trim() || "Untitled matrix",
    collectionId: $("#matrixCollection").value,
    datasetId: $("#matrixDataset").value,
    cells: hasTable ? collectMatrixCells() : draft.cells,
  };
}

async function saveMatrix() {
  const draft = collectMatrixDraft();
  if (!draft) return;
  if (!draft.collectionId) { toast("Choose a collection for the flow", true); return; }
  if (!draft.datasetId) { toast("Choose test data for the flow", true); return; }
  try {
    const saved = await api("/api/testdata/matrices", {
      method: "POST",
      body: JSON.stringify({
        id: draft.id,
        name: draft.name,
        collectionId: draft.collectionId,
        datasetId: draft.datasetId,
        cells: draft.cells,
      }),
    });
    state.matrixDraft = { ...draft, id: saved.id };
    await loadTestData();
    selectMatrix(saved.id);
    toast(`Saved flow "${saved.name}"`);
  } catch (err) {
    toast(err.message, true);
  }
}

async function deleteMatrix() {
  const draft = state.matrixDraft;
  if (!draft?.id) return;
  if (!window.confirm(`Delete flow "${draft.name}"?`)) return;
  try {
    await api(`/api/testdata/matrices/${draft.id}`, { method: "DELETE" });
    await loadTestData();
    if (state.matrices.length) selectMatrix(state.matrices[0].id);
    else newMatrix();
    toast(`Deleted flow "${draft.name}"`);
  } catch (err) {
    toast(err.message, true);
  }
}

/* ------------------------------------------------------------------ */
/* Test Matrix (Mermaid diagram)                                      */
/* ------------------------------------------------------------------ */
let mermaidRenderSeq = 0;
let mermaidRenderTimer = null;

const MERMAID_FLOW_ARROW = String.raw`(?:<-->|<==>|<?-{2,}>|<?={2,}>|<?-\.-+>|-{3,}|={3,}|-\.-|~{3,}|-{2,}[ox]|[ox]-{2,}|x-{2,}|-{2,}|={2,})`;
const MERMAID_FLOW_EDGE_RE = new RegExp(
  [
    MERMAID_FLOW_ARROW + String.raw`\s*\|([^|]*)\|\s*`,
    String.raw`<?(?:-{2,}|={2,}|-\.)\s+([^\n]*?)\s+(?:-{2,}>|={2,}>|\.-+>|-{2,}[ox]|={2,}[ox]|[ox]-{2,}|x-{2,}|\.-|~{3,})\s*`,
    MERMAID_FLOW_ARROW + String.raw`\s*`,
  ].join("|"),
  "g",
);
const MERMAID_FLOW_SHAPES = [
  [/^\(\(\((.*)\)\)\)$/s, "Double circle"],
  [/^\(\((.*)\)\)$/s, "Circle"],
  [/^\[\((.*)\)\]$/s, "Cylinder"],
  [/^\[\[(.*)\]\]$/s, "Subroutine"],
  [/^\[\/(.*)\/\]$/s, "Parallelogram"],
  [/^\[\\(.*)\\\]$/s, "Parallelogram"],
  [/^\[\/(.*)\\\]$/s, "Trapezoid"],
  [/^\[\\(.*)\/\]$/s, "Trapezoid"],
  [/^\[(.*)\]$/s, "Rectangle"],
  [/^\((.*)\)$/s, "Rounded"],
  [/^\{\{(.*)\}\}$/s, "Hexagon"],
  [/^\{(.*)\}$/s, "Decision"],
  [/^>(.*)\]$/s, "Asymmetric"],
];

function mermaidCleanText(text) {
  let s = String(text ?? "").trim();
  s = s.replace(/^"(.*)"$/s, "$1").replace(/^'(.*)'$/s, "$1");
  s = s.replace(/<br\s*\/?>/gi, " ");
  s = s.replace(/<[^>]*>/g, "");
  s = s.replace(/#(\w+);/g, (match, name) => {
    const map = { quot: '"', amp: "&", lt: "<", gt: ">", nbsp: " " };
    return Object.prototype.hasOwnProperty.call(map, name) ? map[name] : match;
  });
  return s.replace(/\s+/g, " ").trim();
}

function splitMermaidTopLevel(text, sep) {
  const out = [];
  let depth = 0;
  let quote = "";
  let cur = "";
  for (const ch of String(text ?? "")) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if ("([{".includes(ch)) depth += 1;
    else if (")}]".includes(ch)) depth = Math.max(0, depth - 1);
    if (ch === sep && depth === 0) {
      out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}

function mermaidSourceLines(source) {
  const raw = String(source ?? "").replace(/\r\n/g, "\n").split("\n");
  let start = 0;
  while (start < raw.length && !raw[start].trim()) start += 1;
  if (raw[start] && raw[start].trim() === "---") {
    let end = start + 1;
    while (end < raw.length && raw[end].trim() !== "---") end += 1;
    if (end < raw.length) start = end + 1;
  }
  return raw.slice(start);
}

function parseMermaidFlowNodeToken(text) {
  let t = String(text ?? "").trim();
  if (!t) return null;
  t = t.replace(/:::[\w-]+\s*$/, "").trim();
  const idMatch = t.match(/^([\p{L}\p{N}_@.-]+)/u);
  if (!idMatch) return null;
  const id = idMatch[1];
  const rest = t.slice(id.length).trim();
  if (rest.startsWith("@{") && rest.endsWith("}")) {
    const inner = rest.slice(2, -1);
    const labelMatch = inner.match(/label\s*:\s*("([^"]*)"|'([^']*)'|[^,}]+)/i);
    const shapeMatch = inner.match(/shape\s*:\s*([\w-]+)/i);
    const label = labelMatch ? mermaidCleanText(labelMatch[2] ?? labelMatch[3] ?? labelMatch[1]) : id;
    return { id, label: label || id, shape: shapeMatch ? shapeMatch[1] : "Default" };
  }
  if (rest) {
    for (const [re, shape] of MERMAID_FLOW_SHAPES) {
      const m = rest.match(re);
      if (m) return { id, label: mermaidCleanText(m[1]) || id, shape };
    }
  }
  return { id, label: id, shape: "Default" };
}

function parseMermaidFlowData(lines) {
  const nodes = new Map();
  const edges = [];
  const addNode = (raw) => {
    const node = parseMermaidFlowNodeToken(raw);
    if (!node) return null;
    const prev = nodes.get(node.id);
    if (!prev) {
      nodes.set(node.id, { ...node });
    } else {
      if (node.label && node.label !== node.id) prev.label = node.label;
      if (node.shape !== "Default") prev.shape = node.shape;
    }
    return node;
  };
  const parseList = (text) => splitMermaidTopLevel(text, "&").map(addNode).filter(Boolean);
  for (const line of lines) {
    for (const statement of splitMermaidTopLevel(line, ";")) {
      const stmt = statement.trim();
      if (!stmt) continue;
      if (/^(%%|flowchart\b|graph\b|subgraph\b|end\b|classDef\b|class\b|style\b|linkStyle\b|click\b|direction\b|accTitle\b|accDescr\b)/i.test(stmt)) continue;
      MERMAID_FLOW_EDGE_RE.lastIndex = 0;
      const parts = [];
      const labels = [];
      let last = 0;
      let m;
      while ((m = MERMAID_FLOW_EDGE_RE.exec(stmt))) {
        if (m[0].length === 0) {
          MERMAID_FLOW_EDGE_RE.lastIndex += 1;
          continue;
        }
        parts.push(stmt.slice(last, m.index).trim());
        labels.push((m[1] ?? m[2] ?? "").trim());
        last = MERMAID_FLOW_EDGE_RE.lastIndex;
      }
      parts.push(stmt.slice(last).trim());
      if (parts.length === 1) {
        for (const piece of splitMermaidTopLevel(parts[0], "&")) addNode(piece);
        continue;
      }
      const lists = parts.map(parseList);
      for (let i = 0; i < lists.length - 1; i += 1) {
        for (const from of lists[i]) {
          for (const to of lists[i + 1]) {
            edges.push([from.id, to.id, mermaidCleanText(labels[i] || "")]);
          }
        }
      }
    }
  }
  return { nodes, edges };
}

function parseMermaidFlow(lines) {
  const { nodes, edges } = parseMermaidFlowData(lines);
  const labelOf = (id) => {
    const node = nodes.get(id);
    return node && node.label ? node.label : id;
  };
  const tables = [];
  if (nodes.size) {
    tables.push({
      title: "Nodes",
      columns: ["ID", "Label", "Shape"],
      rows: [...nodes.values()].map((n) => [n.id, n.label, n.shape]),
    });
  }
  if (edges.length) {
    tables.push({
      title: "Connections",
      columns: ["From", "To", "Label"],
      rows: edges.map(([from, to, label]) => [labelOf(from), labelOf(to), label]),
    });
  }
  return tables;
}

const MERMAID_ID_PALETTE = [
  "#1d4ed8", "#be185d", "#15803d", "#b45309", "#6d28d9",
  "#0e7490", "#b91c1c", "#4d7c0f", "#a21caf", "#0369a1",
];

function mermaidColorMap(ids) {
  const map = {};
  let index = 0;
  for (const id of ids) {
    if (!id || Object.prototype.hasOwnProperty.call(map, id)) continue;
    map[id] = MERMAID_ID_PALETTE[index % MERMAID_ID_PALETTE.length];
    index += 1;
  }
  return map;
}

function mermaidSequenceMessage(line) {
  const m = line.match(/^([\p{L}\p{N}_@.]+)\s*(<<-->>|<<->>|-->>|->>|-->|->|--x|-x|--\)|-\))\s*([+-]?)([\p{L}\p{N}_@.]+)\s*:\s*(.*)$/u);
  if (!m) return null;
  return {
    from: m[1],
    to: m[4],
    arrow: m[2],
    activation: m[3] || "",
    text: mermaidCleanText(m[5]),
  };
}

function parseMermaidSequenceEntries(lines) {
  const participants = new Map();
  const entries = [];
  const notes = [];
  const addParticipant = (id, alias) => {
    const key = String(id ?? "").trim();
    if (!key) return;
    const prev = participants.get(key);
    const label = alias ? mermaidCleanText(alias) : (prev ? prev.label : key);
    participants.set(key, { id: key, label: label || key });
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("%%") || /^sequenceDiagram\b/i.test(line)) continue;
    let m = line.match(/^(?:create\s+)?(?:participant|actor)\s+(.+?)(?:\s+as\s+(.+))?$/i);
    if (m) {
      addParticipant(m[1].trim(), m[2]);
      continue;
    }
    m = line.match(/^note\s+(?:over|left of|right of)\s+([^:]+):\s*(.*)$/i);
    if (m) {
      notes.push([m[1].split(",").map((s) => s.trim()).join(", "), mermaidCleanText(m[2])]);
      continue;
    }
    const entry = mermaidSequenceMessage(line);
    if (entry) {
      addParticipant(entry.from);
      addParticipant(entry.to);
      entries.push(entry);
    }
  }
  return { participants, entries, notes };
}

function buildMermaidFlowDecisionTable(lines, options = {}) {
  const { nodes, edges } = parseMermaidFlowData(lines);
  return buildFlowDecisionTable(nodes, edges, options);
}

function buildFlowDecisionTable(nodes, edges, options = {}) {
  if (!nodes.size) return [];
  const outgoing = new Map();
  const incoming = new Map();
  for (const id of nodes.keys()) {
    outgoing.set(id, []);
    incoming.set(id, 0);
  }
  for (const [from, to, label] of edges) {
    if (!outgoing.has(from) || !outgoing.has(to)) continue;
    outgoing.get(from).push({ from, to, label });
    incoming.set(to, incoming.get(to) + 1);
  }
  const labelOf = (id) => {
    const node = nodes.get(id);
    return node && node.label ? node.label : id;
  };
  const resultOf = (id) => {
    const node = nodes.get(id);
    return node && (node.resultLabel || node.label) ? (node.resultLabel || node.label) : id;
  };
  const decisionIds = [...nodes.keys()].filter((id) => {
    const outs = outgoing.get(id) || [];
    if (!outs.length) return false;
    const targets = new Set(outs.map((edge) => edge.to));
    if (targets.size > 1) return true;
    return nodes.get(id).shape === "Decision";
  });
  const decisionSet = new Set(decisionIds);
  const starts = [...nodes.keys()].filter((id) => (incoming.get(id) || 0) === 0);
  const roots = starts.length ? starts : [[...nodes.keys()][0]];
  const paths = [];
  const walk = (id, steps, onPath) => {
    if (paths.length >= 500) return;
    const outs = outgoing.get(id) || [];
    if (!outs.length) {
      if (steps.length) paths.push(steps);
      return;
    }
    for (const edge of outs) {
      if (paths.length >= 500) return;
      const nextSteps = [...steps, edge];
      if (onPath.has(edge.to)) {
        paths.push(nextSteps);
        continue;
      }
      const nextPath = new Set(onPath);
      nextPath.add(edge.to);
      walk(edge.to, nextSteps, nextPath);
    }
  };
  for (const root of roots) {
    if (paths.length >= 500) break;
    walk(root, [], new Set([root]));
  }
  if (!paths.length) return [];
  const branchText = (edge) => mermaidCleanText(edge.label || "") || resultOf(edge.to);
  const used = new Set();
  for (const steps of paths) {
    for (const edge of steps) {
      used.add(edge.from);
      used.add(edge.to);
    }
  }
  const stepIds = [...nodes.keys()].filter((id) => used.has(id) && (outgoing.get(id) || []).length > 0);
  const retryMode = Boolean(options.retryIncrement && Number(options.retryAttempts) > 0);
  const attempts = retryMode ? Math.min(Math.max(Math.round(Number(options.retryAttempts)), 1), 10) : 0;
  const cellMode = options.cellValue === "message" ? "message" : "fixed";
  const fixedText = options.fixedText !== undefined ? String(options.fixedText) : "Yes";
  const stepValue = (id) => {
    if (cellMode === "message") {
      const node = nodes.get(id);
      return node && (node.resultLabel || node.label) ? (node.resultLabel || node.label) : id;
    }
    return fixedText;
  };
  const rows = [];
  for (const steps of paths) {
    const pathNodes = [steps[0].from, ...steps.map((edge) => edge.to)];
    const cells = stepIds.map((id) => {
      if (decisionSet.has(id)) {
        const step = steps.find((edge) => edge.from === id);
        return step ? branchText(step) : "—";
      }
      return pathNodes.includes(id) ? stepValue(id) : "—";
    });
    const baseRow = [...cells, resultOf(pathNodes[pathNodes.length - 1])];
    if (!retryMode) {
      rows.push(baseRow);
      continue;
    }
    const inRetry = pathNodes.some((id) => nodes.get(id)?.retry);
    rows.push(["—", ...baseRow]);
    if (inRetry) {
      for (let i = 1; i <= attempts; i += 1) rows.push([String(i), ...baseRow]);
    }
  }
  const columns = [...(retryMode ? ["Retry"] : []), ...stepIds.map(labelOf), "Result"];
  const resultColumn = columns.length - 1;
  const retryColumn = retryMode ? 0 : -1;
  const decisionColumns = stepIds
    .map((id, index) => (decisionSet.has(id) ? index + (retryMode ? 1 : 0) : -1))
    .filter((index) => index >= 0);
  const headerColors = columns.map((_, index) => {
    const stepIndex = index - (retryMode ? 1 : 0);
    if (stepIndex < 0 || stepIndex >= stepIds.length) return null;
    const node = nodes.get(stepIds[stepIndex]);
    return node && node.color ? node.color : MERMAID_ID_PALETTE[stepIndex % MERMAID_ID_PALETTE.length];
  });
  return [{
    title: "Decision Table",
    columns,
    rows,
    retryColumn,
    resultColumn,
    decisionColumns,
    headerColors,
  }];
}

function mermaidSequenceFlowData(lines, participants, options = {}) {
  const flows = [];
  collectMermaidSequenceFlows(parseMermaidSequenceFlowTree(lines), [], [], flows, 500);
  const nodes = new Map();
  const edges = [];
  const edgeKeys = new Set();
  const addEdge = (from, to, label) => {
    if (!from || !to) return;
    const key = `${from}\u0000${to}\u0000${label || ""}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push([from, to, label || ""]);
  };
  const labelOf = (id) => {
    const participant = participants.get(id);
    return participant && participant.label ? participant.label : id;
  };
  const colors = mermaidParticipantColors(participants);
  const entryIds = new Map();
  let entrySeq = 0;
  const titleMode = options.columnTitle || "both";
  const entryNode = (entry) => {
    if (entryIds.has(entry)) return entryIds.get(entry);
    entrySeq += 1;
    const id = `step${entrySeq}`;
    entryIds.set(entry, id);
    const fromLabel = labelOf(entry.from);
    const toLabel = labelOf(entry.to);
    const resultLabel = entry.text ? entry.text : `${fromLabel} → ${toLabel}`;
    let label = resultLabel;
    if (entry.text && titleMode === "both") label = `${fromLabel}: ${entry.text}`;
    else if (entry.text && titleMode === "participant") label = fromLabel;
    nodes.set(id, {
      id,
      label,
      resultLabel,
      shape: "Default",
      retry: Boolean(entry.retry),
      color: colors[entry.from] || null,
    });
    return id;
  };
  const altIds = new Map();
  const decisionNode = (decision) => {
    const id = `alt${decision.blockId}`;
    if (!nodes.has(id)) {
      altIds.set(decision.blockId, id);
      const label = altIds.size === 1 ? "Alt" : `Alt ${altIds.size}`;
      nodes.set(id, { id, label, shape: "Decision" });
    }
    return id;
  };
  for (const flow of flows) {
    const decisions = flow.decisions || [];
    let prev = null;
    let pendingLabel = "";
    let dIndex = 0;
    for (let i = 0; i < flow.entries.length; i += 1) {
      while (dIndex < decisions.length && decisions[dIndex].at <= i) {
        const decision = decisions[dIndex];
        dIndex += 1;
        const id = decisionNode(decision);
        if (prev) addEdge(prev, id, pendingLabel);
        prev = id;
        pendingLabel = decision.condition || "";
      }
      const id = entryNode(flow.entries[i]);
      if (prev) addEdge(prev, id, pendingLabel);
      prev = id;
      pendingLabel = "";
    }
    while (dIndex < decisions.length) {
      const decision = decisions[dIndex];
      dIndex += 1;
      const id = decisionNode(decision);
      if (prev) addEdge(prev, id, pendingLabel);
      prev = id;
      pendingLabel = decision.condition || "";
    }
  }
  return { nodes, edges };
}

function mermaidSequenceHasRetryLoop(lines) {
  return lines.some((raw) => {
    const line = raw.trim();
    return /^loop\b/i.test(line) && /retry|retries/i.test(line);
  });
}

function buildMermaidSequenceDecisionTable(lines, participants, options = {}) {
  const flows = [];
  collectMermaidSequenceFlows(parseMermaidSequenceFlowTree(lines), [], [], flows, 500);
  if (!flows.length) return [];
  const ids = [...participants.keys()];
  if (!ids.length) return [];
  const labelOf = (id) => {
    const participant = participants.get(id);
    return participant && participant.label ? participant.label : id;
  };
  const titleOf = (id) => {
    const label = labelOf(id);
    if (options.columnTitle === "participant") return id;
    if (options.columnTitle === "both") return label === id ? label : `${label} (${id})`;
    return label;
  };
  const colors = mermaidParticipantColors(participants);
  const colorFor = (id) => colors[id] || colors[labelOf(id)] || null;
  const firstId = ids[0];
  const others = ids.slice(1);
  const firstTitle = titleOf(firstId);
  const inOut = options.inOut === true;
  const cellMode = options.cellValue === "message" ? "message" : "fixed";
  const fixedText = options.fixedText !== undefined ? String(options.fixedText) : "Yes";
  const retryMode = options.retryIncrement !== false && mermaidSequenceHasRetryLoop(lines);
  const attempts = retryMode ? mermaidSequenceRetryAttempts(lines) : 0;
  const caseMode = options.caseMessage === true;
  const caseValueOf = (flow) => {
    const conditions = (flow.decisions || [])
      .map((decision) => String(decision.condition || "").trim())
      .filter(Boolean);
    if (!conditions.length) return "—";
    if (conditions.length === 1) return conditions[0];
    return conditions.map((condition, index) => `${index + 1}. ${condition}`).join("\n");
  };
  const isResponseArrow = (arrow) => /^(?:<<)?--/.test(String(arrow || ""));
  const valueOf = (texts) => {
    if (!texts || !texts.length) return "—";
    return cellMode === "message" ? texts.join("\n") : fixedText;
  };
  const columns = [];
  const headerColors = [];
  const columnRoles = [];
  const addColumn = (title, color, role) => {
    columns.push(title);
    headerColors.push(color || null);
    columnRoles.push(role);
  };
  if (inOut) {
    addColumn(firstTitle, colorFor(firstId), "state");
    for (const id of others) addColumn(`${titleOf(id)}: IN`, colorFor(id), "value");
    for (const id of [...others].reverse()) addColumn(`${titleOf(id)}: Out`, colorFor(id), "value");
    if (retryMode) addColumn("Retry", null, "retry");
    if (caseMode) addColumn("Alt and Else Message", null, "value");
    addColumn(`${firstTitle} IN`, colorFor(firstId), "result");
  } else {
    addColumn(firstTitle, colorFor(firstId), "state");
    for (const id of others) addColumn(titleOf(id), colorFor(id), "value");
    if (retryMode) addColumn("Retry", null, "retry");
    if (caseMode) addColumn("Alt and Else Message", null, "value");
    addColumn("Flow", null, "flow");
  }
  const rows = [];
  flows.forEach((flow, flowIndex) => {
    const flowId = `F${flowIndex + 1}`;
    const inMap = new Map(others.map((id) => [id, []]));
    const outMap = new Map(others.map((id) => [id, []]));
    for (const entry of flow.entries) {
      const text = entry.text ? entry.text : `${labelOf(entry.from)} → ${labelOf(entry.to)}`;
      if (isResponseArrow(entry.arrow)) {
        if (outMap.has(entry.from)) outMap.get(entry.from).push(text);
      } else if (inMap.has(entry.to)) {
        inMap.get(entry.to).push(text);
      }
    }
    const retryEntries = flow.entries.some((entry) => entry.retry);
    const retryDecisions = (flow.decisions || []).filter((decision) => decision.retry);
    const retrySplit = (flow.decisions || []).some((decision) => decision.retrySplit);
    const failureBranch = retryDecisions.some((decision) => decision.failureBranch)
      || flow.entries.some((entry) => entry.retry && MERMAID_RETRY_FAILURE_RE.test(entry.text || ""));
    const hasRetry = retryEntries && (!retrySplit || failureBranch);
    const inCells = others.map((id) => valueOf(inMap.get(id)));
    const outCells = others.map((id) => valueOf(outMap.get(id)));
    const caseValue = caseValueOf(flow);
    const baseRows = inOut
      ? [["Start", ...inCells, ...[...others].reverse().map((id) => valueOf(outMap.get(id))), "End"]]
      : [
        ["Start", ...inCells, flowId],
        [`${flowId} Completed`, ...outCells, `${flowId} return`],
      ];
    const retryValues = ["—"];
    if (retryMode && hasRetry) {
      for (let i = 1; i <= attempts; i += 1) retryValues.push(String(i));
    }
    for (const retryValue of retryValues) {
      for (const baseRow of baseRows) {
        const row = baseRow.slice();
        if (retryMode) row.splice(row.length - 1, 0, retryValue);
        if (caseMode) row.splice(row.length - 1, 0, caseValue);
        rows.push(row);
      }
    }
  });
  return [{
    title: "Decision Table",
    columns,
    rows,
    retryColumn: retryMode ? columns.indexOf("Retry") : -1,
    resultColumn: columns.length - 1,
    decisionColumns: [],
    headerColors,
    columnRoles,
    multiline: true,
  }];
}

function buildMermaidDecisionTable(source, settings) {
  const options = { ...defaultTestMatrixRuleSettings(), ...(settings || {}) };
  const lines = mermaidSourceLines(source);
  const first = lines.map((l) => l.trim()).find((l) => l && !l.startsWith("%%")) || "";
  const type = first.toLowerCase();
  if (/^(flowchart|graph)\b/.test(type)) return buildMermaidFlowDecisionTable(lines, options);
  if (!/^sequencediagram\b/.test(type)) return [];
  const { participants } = parseMermaidSequenceEntries(lines);
  if (!participants.size) return [];
  return buildMermaidSequenceDecisionTable(lines, participants, options);
}

function defaultTestMatrixRuleSettings() {
  return {
    editDecision: true,
    retryIncrement: true,
    inOut: false,
    caseMessage: false,
    columnTitle: "label",
    cellValue: "message",
    fixedText: "Yes",
  };
}

function readTestMatrixRuleSettings() {
  const base = defaultTestMatrixRuleSettings();
  try {
    const stored = JSON.parse(localStorage.getItem(TEST_MATRIX_RULES_KEY) || "null");
    if (stored && typeof stored === "object") {
      const hasInOut = Object.prototype.hasOwnProperty.call(stored, "inOut");
      for (const key of Object.keys(base)) {
        if (typeof base[key] === "boolean" && typeof stored[key] === "boolean") base[key] = stored[key];
        if (key === "columnTitle" && hasInOut && ["both", "label", "participant"].includes(stored[key])) base[key] = stored[key];
        if (key === "cellValue" && hasInOut && ["message", "fixed"].includes(stored[key])) base[key] = stored[key];
        if (key === "fixedText" && hasInOut && typeof stored[key] === "string") base[key] = stored[key];
      }
    }
  } catch { /* storage unavailable */ }
  return base;
}

function writeTestMatrixRuleSettings(settings) {
  try { localStorage.setItem(TEST_MATRIX_RULES_KEY, JSON.stringify(settings)); } catch { /* storage unavailable */ }
}

function mermaidSequenceRetryAttempts(lines) {
  let count = 0;
  for (const raw of lines) {
    const line = raw.trim();
    if (!/retry|retries/i.test(line)) continue;
    const m = line.match(/(\d+)\s*(?:x|times|retries|retry|attempts|attempt)\b/i)
      || line.match(/(?:retry|retries|max|up to)\s*[:=]?\s*(\d+)\b/i);
    const value = m ? Number(m[1]) : 1;
    if (Number.isFinite(value) && value > 0) count = Math.max(count, value);
  }
  return Math.min(Math.max(count, 1), 10);
}

function mermaidParticipantColors(participants) {
  const colors = {};
  let index = 0;
  for (const participant of participants.values()) {
    const color = MERMAID_ID_PALETTE[index % MERMAID_ID_PALETTE.length];
    index += 1;
    colors[participant.id] = color;
    if (participant.label) colors[participant.label] = color;
  }
  return colors;
}

function parseMermaidSequence(lines) {
  const { participants, entries, notes } = parseMermaidSequenceEntries(lines);
  const labelOf = (id) => {
    const participant = participants.get(id);
    return participant && participant.label ? participant.label : id;
  };
  const messages = entries.map((entry, index) => [
    String(index + 1), labelOf(entry.from), labelOf(entry.to), entry.text,
  ]);
  const colors = mermaidParticipantColors(participants);
  const noteRows = notes.map(([who, text]) => [
    who.split(",").map((id) => labelOf(id.trim())).join(", "), text,
  ]);
  const tables = [];
  if (participants.size) {
    tables.push({
      title: "Participants",
      columns: ["ID", "Label"],
      rows: [...participants.values()].map((p) => [p.id, p.label]),
      idColumns: [0],
      colors,
    });
  }
  if (messages.length) {
    tables.push({ title: "Messages", columns: ["#", "From", "To", "Message"], rows: messages, idColumns: [1, 2], colors });
  }
  if (noteRows.length) {
    tables.push({ title: "Notes", columns: ["Who", "Note"], rows: noteRows, idColumns: [0], colors });
  }
  return tables;
}

/* Sequence flow tree: alt/else blocks hold branches, other blocks stay linear. */
const MERMAID_RETRY_FAILURE_RE = /retry|timeout|timed out|fail|error|exception|unavailable|refused|reset|abort|cancel/i;

function mermaidSequenceBranchFails(branch) {
  const hasFailure = (items) => items.some((item) => {
    if (item.branches) return item.branches.some((child) => MERMAID_RETRY_FAILURE_RE.test(child.condition || "") || hasFailure(child.items));
    return MERMAID_RETRY_FAILURE_RE.test(item.text || "");
  });
  return MERMAID_RETRY_FAILURE_RE.test(branch.condition || "") || hasFailure(branch.items);
}

function markMermaidSequenceRetrySplits(items) {
  for (const item of items) {
    if (!item.branches) continue;
    item.retryFailureSplit = Boolean(item.retry) && item.branches.some(mermaidSequenceBranchFails);
    for (const branch of item.branches) markMermaidSequenceRetrySplits(branch.items);
  }
}

function parseMermaidSequenceFlowTree(lines) {
  const rootItems = [];
  const stack = [{ items: rootItems, block: null, retry: false }];
  let blockSeq = 0;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("%%") || /^sequenceDiagram\b/i.test(line)) continue;
    let m = line.match(/^alt\b\s*(.*)$/i);
    if (m) {
      blockSeq += 1;
      const condition = mermaidCleanText(m[1] || "alt") || "alt";
      const block = { id: blockSeq, label: condition, branches: [{ condition, items: [] }], retry: stack[stack.length - 1].retry };
      stack[stack.length - 1].items.push(block);
      stack.push({ items: block.branches[0].items, block, retry: stack[stack.length - 1].retry });
      continue;
    }
    m = line.match(/^else\b\s*(.*)$/i);
    if (m && stack.length > 1) {
      const top = stack[stack.length - 1];
      if (top.block) {
        const branch = { condition: mermaidCleanText(m[1] || "else") || "else", items: [] };
        top.block.branches.push(branch);
        top.items = branch.items;
      }
      continue;
    }
    if (/^(?:opt|loop|par|critical|break|rect|box)\b/i.test(line)) {
      const retry = stack[stack.length - 1].retry || (/^loop\b/i.test(line) && /retry|retries/i.test(line));
      stack.push({ items: stack[stack.length - 1].items, block: null, retry });
      continue;
    }
    if (/^end\b/i.test(line)) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const entry = mermaidSequenceMessage(line);
    if (entry) {
      if (stack[stack.length - 1].retry || /retry|retries/i.test(entry.text)) entry.retry = true;
      stack[stack.length - 1].items.push(entry);
    }
  }
  markMermaidSequenceRetrySplits(rootItems);
  return rootItems;
}

function collectMermaidSequenceFlows(items, entries, conditions, out, limit, decisions = []) {
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item.branches) {
      const rest = items.slice(i + 1);
      for (const branch of item.branches) {
        if (out.length >= limit) return;
        const nextConditions = branch.condition ? [...conditions, branch.condition] : conditions;
        const nextDecisions = [...decisions, {
          blockId: item.id,
          label: item.label || "Alt",
          condition: branch.condition || "",
          at: entries.length,
          retry: Boolean(item.retry),
          retrySplit: Boolean(item.retryFailureSplit),
          failureBranch: mermaidSequenceBranchFails(branch),
        }];
        collectMermaidSequenceFlows(branch.items.concat(rest), entries, nextConditions, out, limit, nextDecisions);
      }
      return;
    }
    entries = entries.concat(item);
  }
  if (entries.length) out.push({ entries, conditions, decisions });
}

function parseMermaidClass(lines) {
  const classes = new Map();
  const relations = [];
  const members = [];
  let current = null;
  const addClass = (name, label) => {
    const key = String(name ?? "").trim();
    if (!key) return;
    const prev = classes.get(key);
    const nextLabel = label ? mermaidCleanText(label) : (prev ? prev.label : key);
    classes.set(key, { name: key, label: nextLabel || key });
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("%%") || /^classDiagram\b/i.test(line)) continue;
    if (/^(?:direction|namespace|note|click|link|style|cssClass|classDef)\b/i.test(line)) continue;
    if (line === "}" || line.startsWith("}")) {
      current = null;
      continue;
    }
    if (current) {
      members.push([current, line]);
      continue;
    }
    let m = line.match(/^class\s+([\p{L}\p{N}_~.-]+)\s*(?:\[\s*"?([^"\]]*)"?\s*\])?\s*(\{)?\s*$/u);
    if (m) {
      addClass(m[1], m[2]);
      if (line.includes("{")) current = m[1];
      continue;
    }
    m = line.match(/^([\p{L}\p{N}_~.-]+)\s*(<\|--|--\|>|<\|\.\.|\.\.\|>|\*--|--\*|o--|--o|<-->|-->|<--|\.\.>|<\.\.|\.\.|--)\s*([\p{L}\p{N}_~.-]+)\s*(?::\s*(.*))?$/u);
    if (m) {
      addClass(m[1]);
      addClass(m[3]);
      relations.push([m[1], m[2], m[3], mermaidCleanText(m[4] || "")]);
      continue;
    }
    m = line.match(/^([\p{L}\p{N}_~.-]+)\s*:\s*(.+)$/u);
    if (m) {
      addClass(m[1]);
      members.push([m[1], m[2]]);
    }
  }
  const labelOf = (name) => {
    const cls = classes.get(name);
    return cls && cls.label ? cls.label : name;
  };
  const tables = [];
  if (classes.size) {
    tables.push({ title: "Classes", columns: ["Name", "Label"], rows: [...classes.values()].map((c) => [c.name, c.label]) });
  }
  if (relations.length) {
    tables.push({
      title: "Relationships",
      columns: ["From", "Relation", "To", "Label"],
      rows: relations.map(([from, rel, to, label]) => [labelOf(from), rel, labelOf(to), label]),
    });
  }
  if (members.length) {
    tables.push({
      title: "Members",
      columns: ["Class", "Member"],
      rows: members.map(([cls, mem]) => [labelOf(cls), mermaidCleanText(mem)]),
    });
  }
  return tables;
}

function parseMermaidState(lines) {
  const states = new Map();
  const transitions = [];
  const addState = (id, desc) => {
    const key = String(id ?? "").trim().replace(/^"(.*)"$/s, "$1");
    if (!key) return;
    const prev = states.get(key);
    const nextDesc = desc !== undefined ? mermaidCleanText(desc) : (prev ? prev.desc : "");
    states.set(key, { id: key, desc: nextDesc || (prev ? prev.desc : "") });
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("%%") || /^stateDiagram(?:-v2)?\b/i.test(line)) continue;
    if (/^(?:classDef|class|style|direction|note|end)\b/i.test(line)) continue;
    if (line === "}" || line.startsWith("}")) continue;
    let m = line.match(/^state\s+"(.+)"\s+as\s+([\p{L}\p{N}_@.-]+)\s*(\{)?$/u);
    if (m) {
      addState(m[2], m[1]);
      continue;
    }
    m = line.match(/^state\s+([\p{L}\p{N}_@.-]+)\s*(?:as\s+.+)?(\{)?$/u);
    if (m) {
      addState(m[1]);
      continue;
    }
    m = line.match(/^(\[\*\]|[\p{L}\p{N}_@.*-]+)\s*-->\s*(\[\*\]|[\p{L}\p{N}_@.*-]+)\s*(?::\s*(.*))?$/u);
    if (m) {
      addState(m[1]);
      addState(m[2]);
      transitions.push([m[1], m[2], mermaidCleanText(m[3] || "")]);
      continue;
    }
    m = line.match(/^([\p{L}\p{N}_@.*-]+)\s*:\s*(.+)$/u);
    if (m) addState(m[1], m[2]);
  }
  const labelOf = (id) => {
    const stateEntry = states.get(id);
    return stateEntry && stateEntry.desc ? stateEntry.desc : id;
  };
  const tables = [];
  if (states.size) {
    tables.push({ title: "States", columns: ["State", "Description"], rows: [...states.values()].map((s) => [s.id, s.desc]) });
  }
  if (transitions.length) {
    tables.push({
      title: "Transitions",
      columns: ["From", "To", "Label"],
      rows: transitions.map(([from, to, label]) => [labelOf(from), labelOf(to), label]),
    });
  }
  return tables;
}

function parseMermaidER(lines) {
  const entities = new Map();
  const relations = [];
  let current = null;
  const addEntity = (name) => {
    const key = String(name ?? "").trim();
    if (!key) return;
    if (!entities.has(key)) entities.set(key, []);
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("%%") || /^erDiagram\b/i.test(line)) continue;
    if (line === "}" || line.startsWith("}")) {
      current = null;
      continue;
    }
    let m;
    if (current) {
      m = line.match(/^([\p{L}\p{N}_-]+)\s+([\p{L}\p{N}_-]+)\s*(.*)$/u);
      if (m) {
        const rest = m[3];
        const keys = (rest.match(/\b(?:PK|FK|UK)\b/g) || []).join(", ");
        const comment = rest.match(/"([^"]*)"/);
        entities.get(current).push([m[1], m[2], keys, comment ? comment[1] : ""]);
      }
      continue;
    }
    m = line.match(/^([\p{L}\p{N}_-]+)\s*\{\s*$/u);
    if (m) {
      addEntity(m[1]);
      current = m[1];
      continue;
    }
    m = line.match(/^([\p{L}\p{N}_-]+)\s+([|}o]{2}(?:--|\.\.)[|{o]{2})\s+([\p{L}\p{N}_-]+)\s*:\s*(.*)$/u);
    if (m) {
      addEntity(m[1]);
      addEntity(m[3]);
      relations.push([m[1], m[2], m[3], mermaidCleanText(m[4])]);
    }
  }
  const entityRows = [];
  for (const [name, attrs] of entities) {
    if (!attrs.length) entityRows.push([name, "", "", "", ""]);
    else for (const [type, attr, keys, comment] of attrs) entityRows.push([name, attr, type, keys, comment]);
  }
  const tables = [];
  if (entityRows.length) {
    tables.push({ title: "Entities", columns: ["Entity", "Attribute", "Type", "Keys", "Comment"], rows: entityRows });
  }
  if (relations.length) {
    tables.push({ title: "Relationships", columns: ["From", "Cardinality", "To", "Label"], rows: relations });
  }
  return tables;
}

function parseMermaidPie(lines) {
  const rows = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("%%") || /^pie\b/i.test(line) || /^(?:title|showData)\b/i.test(line)) continue;
    const m = line.match(/^"?(.*?)"?\s*:\s*([\d.]+)\s*$/);
    if (m) rows.push([mermaidCleanText(m[1]), m[2]]);
  }
  return rows.length ? [{ title: "Sections", columns: ["Label", "Value"], rows }] : [];
}

function parseMermaidGantt(lines) {
  const rows = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("%%")) continue;
    if (/^(?:gantt|title|dateFormat|axisFormat|excludes|includes|todayMarker|section|tickInterval|weekday|weekend)\b/i.test(line)) continue;
    const idx = line.indexOf(":");
    if (idx > 0) rows.push([mermaidCleanText(line.slice(0, idx)), mermaidCleanText(line.slice(idx + 1))]);
  }
  return rows.length ? [{ title: "Tasks", columns: ["Task", "Details"], rows }] : [];
}

function parseMermaidGeneric(lines) {
  const rows = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("%%")) continue;
    rows.push([String(rows.length + 1), line]);
  }
  return rows.length ? [{ title: "Lines", columns: ["No.", "Content"], rows }] : [];
}

function buildMermaidMatrix(source) {
  const lines = mermaidSourceLines(source);
  const first = lines.map((l) => l.trim()).find((l) => l && !l.startsWith("%%")) || "";
  const type = first.toLowerCase();
  if (/^(flowchart|graph)\b/.test(type)) return parseMermaidFlow(lines);
  if (/^sequencediagram\b/.test(type)) return parseMermaidSequence(lines);
  if (/^classdiagram\b/.test(type)) return parseMermaidClass(lines);
  if (/^statediagram/.test(type)) return parseMermaidState(lines);
  if (/^erdiagram\b/.test(type)) return parseMermaidER(lines);
  if (/^pie\b/.test(type)) return parseMermaidPie(lines);
  if (/^gantt\b/.test(type)) return parseMermaidGantt(lines);
  return parseMermaidGeneric(lines);
}

function appendMermaidIdCell(td, text, colors) {
  const parts = String(text ?? "").split(",").map((part) => part.trim()).filter(Boolean);
  parts.forEach((part, index) => {
    if (index) td.appendChild(document.createTextNode(", "));
    const color = colors && colors[part];
    if (color) {
      const chip = document.createElement("span");
      chip.className = "mermaid-id-chip";
      chip.style.background = color;
      chip.textContent = part;
      td.appendChild(chip);
    } else {
      td.appendChild(document.createTextNode(part));
    }
  });
}

function syncTestMatrixRulesPanel() {
  const panel = $("#testMatrixRulesPanel");
  if (!panel) return;
  const settings = state.testMatrix.ruleSettings || defaultTestMatrixRuleSettings();
  for (const control of panel.querySelectorAll("[data-rule]")) {
    const key = control.dataset.rule;
    if (control.type === "checkbox") control.checked = settings[key] !== false;
    else if (control.tagName === "SELECT") {
      const fallback = key === "columnTitle" ? "both" : "fixed";
      control.value = settings[key] || fallback;
    } else {
      control.value = settings[key] ?? "";
    }
  }
  const fixedWrap = $("#testMatrixFixedTextWrap");
  if (fixedWrap) fixedWrap.hidden = settings.cellValue !== "fixed";
}

function renderMermaidTables(tables, show, emptyText) {
  const wrap = $("#testMatrixTableWrap");
  const host = $("#testMatrixTable");
  if (!wrap || !host) return;
  state.testMatrix.tables = tables;
  const exportBtn = $("#testMatrixExportCsvBtn");
  if (exportBtn) exportBtn.disabled = !tables.length;
  const messagesBtn = $("#testMatrixExportMessagesCsvBtn");
  const hasMessages = state.testMatrix.tableMode === "matrix" && tables.some((table) => table.title === "Messages");
  if (messagesBtn) {
    messagesBtn.hidden = !hasMessages;
    messagesBtn.disabled = !hasMessages;
  }
  host.innerHTML = "";
  if (!tables.length) {
    const p = document.createElement("p");
    p.className = "empty";
    p.textContent = emptyText;
    host.appendChild(p);
  } else {
    for (const table of tables) {
      const section = document.createElement("div");
      section.className = "matrix-diagram-table-section";
      const title = document.createElement("h4");
      title.className = "matrix-diagram-table-title";
      title.textContent = table.title;
      section.appendChild(title);
      const tableEl = document.createElement("table");
      if (state.testMatrix.tableMode === "decision") tableEl.classList.add("matrix-decision-table");
      const ruleSettings = state.testMatrix.ruleSettings || defaultTestMatrixRuleSettings();
      const editable = !table.readOnly
        && state.testMatrix.tableMode === "decision"
        && ruleSettings.editDecision !== false;
      if (editable) tableEl.classList.add("matrix-rules-table");
      const thead = document.createElement("thead");
      const headRow = document.createElement("tr");
      table.columns.forEach((col, colIndex) => {
        const th = document.createElement("th");
        th.scope = "col";
        const color = table.headerColors && table.headerColors[colIndex];
        if (color && state.testMatrix.tableMode === "decision") {
          th.style.borderTop = `3px solid ${color}`;
          th.textContent = col;
        } else if (color) {
          const chip = document.createElement("span");
          chip.className = "mermaid-id-chip";
          chip.style.background = color;
          chip.textContent = col;
          th.appendChild(chip);
        } else {
          th.textContent = col;
        }
        if (editable) {
          th.contentEditable = "true";
          th.spellcheck = false;
          th.title = "Click to edit this column title";
          th.addEventListener("input", () => {
            table.columns[colIndex] = (th.innerText || "").replace(/\r?\n/g, " ").trim();
          });
        }
        headRow.appendChild(th);
      });
      thead.appendChild(headRow);
      tableEl.appendChild(thead);
      const tbody = document.createElement("tbody");
      for (const row of table.rows) {
        const tr = document.createElement("tr");
        for (let i = 0; i < table.columns.length; i += 1) {
          const td = document.createElement("td");
          const value = row[i] ?? "";
          if (table.idColumns && table.idColumns.includes(i) && table.colors) {
            appendMermaidIdCell(td, value, table.colors);
          } else {
            td.textContent = value;
          }
          if (table.multiline) td.classList.add("matrix-cell-lines");
          if (state.testMatrix.tableMode === "decision") {
            if (value === "—" || value === "") {
              td.classList.add("matrix-cell-empty");
            } else {
              const role = Array.isArray(table.columnRoles) ? table.columnRoles[i] : "";
              if (role === "state") td.classList.add("matrix-cell-decision");
              else if (role === "result" || role === "flow") td.classList.add("matrix-cell-result");
              else if (role === "retry") td.classList.add("matrix-cell-retry");
              else if (role === "value") td.classList.add("matrix-cell-value");
              else if (i === table.resultColumn) td.classList.add("matrix-cell-result");
              else if (i === table.retryColumn) td.classList.add("matrix-cell-retry");
              else if (Array.isArray(table.decisionColumns) && table.decisionColumns.includes(i)) td.classList.add("matrix-cell-decision");
              else td.classList.add("matrix-cell-value");
            }
          }
          if (editable) {
            td.contentEditable = "true";
            td.spellcheck = false;
            td.title = "Click to edit this cell before CSV export";
            td.addEventListener("input", () => {
              row[i] = td.innerText.replace(/\r?\n/g, " ").trim();
            });
          }
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
      tableEl.appendChild(tbody);
      section.appendChild(tableEl);
      host.appendChild(section);
    }
  }
  const rulesPanel = $("#testMatrixRulesPanel");
  if (rulesPanel) {
    const showSettings = state.testMatrix.tableMode === "decision";
    rulesPanel.hidden = !showSettings;
    if (showSettings) syncTestMatrixRulesPanel();
  }
  if (show !== false) wrap.hidden = false;
}

function exportMermaidTableCsv(onlyMessages) {
  const allTables = state.testMatrix.tables || [];
  const tables = onlyMessages ? allTables.filter((table) => table.title === "Messages") : allTables;
  if (!tables.length) {
    toast(onlyMessages ? "No Messages section to export" : "No table to export", true);
    return;
  }
  const lines = [];
  tables.forEach((table, tableIndex) => {
    if (tableIndex) lines.push("");
    if (tables.length > 1) lines.push(csvCell(table.title || "Table"));
    lines.push(table.columns.map(csvCell).join(","));
    for (const row of table.rows) {
      lines.push(table.columns.map((_, colIndex) => csvCell(row[colIndex] ?? "")).join(","));
    }
  });
  const fallback = onlyMessages
    ? "messages"
    : state.testMatrix.tableMode === "decision" ? "decision-table" : "pair-wise";
  const name = ($("#testMatrixName")?.value || "").trim() || fallback;
  const base = name.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, "-") || fallback;
  const filename = onlyMessages
    ? (base === "messages" ? "messages.csv" : `${base}-messages.csv`)
    : `${base}.csv`;
  download(filename, `\ufeff${lines.join("\r\n")}`, "text/csv;charset=utf-8");
  toast(`Exported ${filename}`);
}

function hideMermaidTable() {
  const wrap = $("#testMatrixTableWrap");
  if (wrap) wrap.hidden = true;
  const rulesPanel = $("#testMatrixRulesPanel");
  if (rulesPanel) rulesPanel.hidden = true;
  state.testMatrix.tableMode = "";
  $("#testMatrixMatrixBtn")?.setAttribute("aria-pressed", "false");
  $("#testMatrixDecisionBtn")?.setAttribute("aria-pressed", "false");
}

function toggleMermaidTable(mode, render) {
  const wrap = $("#testMatrixTableWrap");
  if (wrap && !wrap.hidden && state.testMatrix.tableMode === mode) {
    hideMermaidTable();
    return;
  }
  render(true);
}

function setMermaidTableMode(mode) {
  state.testMatrix.tableMode = mode;
  const labels = { matrix: "Pair Wise", decision: "Decision Table" };
  const tableLabel = $("#testMatrixTableLabel");
  if (tableLabel) tableLabel.textContent = labels[mode] || "Pair Wise";
  $("#testMatrixMatrixBtn")?.setAttribute("aria-pressed", String(mode === "matrix"));
  $("#testMatrixDecisionBtn")?.setAttribute("aria-pressed", String(mode === "decision"));
}

function renderMermaidMatrix(show) {
  const input = $("#testMatrixInput");
  if (!input) return;
  setMermaidTableMode("matrix");
  renderMermaidTables(buildMermaidMatrix(input.value), show, "No rows to show. Write Mermaid syntax and press Pair Wise.");
}

function renderMermaidDecisionTable(show) {
  const input = $("#testMatrixInput");
  if (!input) return;
  setMermaidTableMode("decision");
  renderMermaidTables(
    buildMermaidDecisionTable(input.value, state.testMatrix.ruleSettings),
    show,
    "No decisions found. Use a sequenceDiagram with messages or a flowchart.",
  );
}

function addDecisionRow() {
  if (state.testMatrix.tableMode !== "decision") return;
  const table = (state.testMatrix.tables || [])[0];
  if (!table) return;
  table.rows = table.rows || [];
  table.rows.push(table.columns.map(() => ""));
  state.testMatrix.decisionSelection = { row: table.rows.length - 1, col: -1 };
  renderMermaidTables(state.testMatrix.tables, true);
  const host = $("#testMatrixTable");
  const rows = host ? host.querySelectorAll("tbody tr") : [];
  const lastRow = rows[rows.length - 1];
  if (lastRow && typeof lastRow.scrollIntoView === "function") {
    lastRow.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}

function addDecisionColumn() {
  if (state.testMatrix.tableMode !== "decision") return;
  const table = (state.testMatrix.tables || [])[0];
  if (!table) return;
  const names = new Set(table.columns);
  let index = 1;
  while (names.has(`Column ${index}`)) index += 1;
  const title = `Column ${index}`;
  const resultIndex = table.resultColumn === table.columns.length - 1
    ? table.resultColumn
    : table.columns.length;
  table.columns.splice(resultIndex, 0, title);
  if (table.headerColors) table.headerColors.splice(resultIndex, 0, null);
  if (Array.isArray(table.columnRoles)) table.columnRoles.splice(resultIndex, 0, "value");
  for (const row of table.rows) row.splice(resultIndex, 0, "");
  if (typeof table.resultColumn === "number" && resultIndex <= table.resultColumn) table.resultColumn += 1;
  if (Array.isArray(table.decisionColumns)) {
    table.decisionColumns = table.decisionColumns.map((col) => (col >= resultIndex ? col + 1 : col));
  }
  state.testMatrix.decisionSelection = { row: -1, col: resultIndex };
  renderMermaidTables(state.testMatrix.tables, true);
}

function removeDecisionRow() {
  if (state.testMatrix.tableMode !== "decision") return;
  const table = (state.testMatrix.tables || [])[0];
  if (!table || !table.rows || !table.rows.length) return;
  if (!confirmRowRemoval("decision table row")) return;
  const selected = state.testMatrix.decisionSelection;
  const index = selected && selected.row >= 0 && selected.row < table.rows.length
    ? selected.row
    : table.rows.length - 1;
  table.rows.splice(index, 1);
  state.testMatrix.decisionSelection = { row: -1, col: selected ? selected.col : -1 };
  renderMermaidTables(state.testMatrix.tables, true);
}

function removeDecisionColumn() {
  if (state.testMatrix.tableMode !== "decision") return;
  const table = (state.testMatrix.tables || [])[0];
  if (!table || !table.columns || !table.columns.length) return;
  if (!confirmRowRemoval("decision table column")) return;
  const selected = state.testMatrix.decisionSelection;
  const index = selected && selected.col >= 0 && selected.col < table.columns.length
    ? selected.col
    : table.columns.length - 1;
  table.columns.splice(index, 1);
  if (table.headerColors) table.headerColors.splice(index, 1);
  if (Array.isArray(table.columnRoles)) table.columnRoles.splice(index, 1);
  for (const row of table.rows) row.splice(index, 1);
  if (table.retryColumn === index) table.retryColumn = -1;
  else if (table.retryColumn > index) table.retryColumn -= 1;
  if (Array.isArray(table.decisionColumns)) {
    table.decisionColumns = table.decisionColumns
      .filter((col) => col !== index)
      .map((col) => (col > index ? col - 1 : col));
  }
  if (table.resultColumn === index) table.resultColumn = table.columns.length - 1;
  else if (table.resultColumn > index) table.resultColumn -= 1;
  state.testMatrix.decisionSelection = { row: selected ? selected.row : -1, col: -1 };
  renderMermaidTables(state.testMatrix.tables, true);
}

function syncMermaidPaneVisibility() {
  const body = $("#testMatrixBody");
  const sourceWrap = $("#testMatrixSourceWrap");
  const previewWrap = $("#testMatrixPreviewWrap");
  if (!body || !sourceWrap || !previewWrap) return;
  body.classList.toggle("hide-source", sourceWrap.hidden);
  body.classList.toggle("hide-preview", previewWrap.hidden);
  body.hidden = sourceWrap.hidden && previewWrap.hidden;
  if (sourceWrap.hidden || previewWrap.hidden) {
    body.style.gridTemplateColumns = "";
    body.style.gridTemplateRows = "";
  }
  const diagramBtn = $("#testMatrixDiagramBtn");
  if (diagramBtn) {
    diagramBtn.setAttribute("aria-pressed", String(!sourceWrap.hidden));
    diagramBtn.title = sourceWrap.hidden ? "Show the Mermaid syntax" : "Hide the Mermaid syntax";
  }
  const renderBtn = $("#testMatrixRenderBtn");
  if (renderBtn) {
    renderBtn.setAttribute("aria-pressed", String(!previewWrap.hidden));
    renderBtn.title = previewWrap.hidden ? "Show and render the diagram" : "Render the diagram. Click again to hide it.";
  }
}

function applyMermaidLayout(layout, persist = true) {
  const m = state.testMatrix;
  m.layout = layout === "bottom" ? "bottom" : "side";
  const body = $("#testMatrixBody");
  if (body) {
    body.classList.toggle("side", m.layout === "side");
    body.classList.toggle("bottom", m.layout === "bottom");
    body.style.gridTemplateColumns = "";
    body.style.gridTemplateRows = "";
  }
  const btn = $("#testMatrixLayoutBtn");
  if (btn) {
    const target = m.layout === "bottom" ? "Side" : "Bottom";
    const title = `Show the rendered diagram at the ${target.toLowerCase()}`;
    btn.textContent = target;
    btn.title = title;
    btn.setAttribute("aria-label", title);
  }
  if (persist) {
    try { localStorage.setItem(TEST_MATRIX_LAYOUT_KEY, m.layout); } catch { /* storage unavailable */ }
  }
}

function showMermaidMessage(text) {
  const preview = $("#testMatrixPreview");
  if (!preview) return;
  preview.innerHTML = "";
  const p = document.createElement("p");
  p.className = "empty";
  p.textContent = text;
  preview.appendChild(p);
}

function hideMermaidError() {
  const pop = $("#testMatrixError");
  const text = $("#testMatrixErrorText");
  if (pop) pop.hidden = true;
  if (text) text.textContent = "";
}

function showMermaidError(message) {
  const pop = $("#testMatrixError");
  const text = $("#testMatrixErrorText");
  if (!pop || !text) return;
  let clean = String(message || "").replace(/\r?\n+/g, " ").replace(/\s+/g, " ").trim();
  clean = clean.replace(/mermaid\s+version\s+[\d.]+/ig, "").trim();
  if (!clean || /^syntax error in text/i.test(clean)) {
    clean = "Syntax error in Mermaid. Check the line and try again.";
  }
  if (clean.length > 240) clean = `${clean.slice(0, 237)}...`;
  text.textContent = clean;
  pop.hidden = false;
}

const MERMAID_ZOOM_MIN = 0.25;
const MERMAID_ZOOM_MAX = 4;
const MERMAID_ZOOM_STEP = 0.25;

function mermaidZoomValue() {
  const value = Number(state.testMatrix.zoom);
  if (!Number.isFinite(value)) return 1;
  return Math.min(MERMAID_ZOOM_MAX, Math.max(MERMAID_ZOOM_MIN, Math.round(value * 100) / 100));
}

let mermaidAnimateTimer = null;

function mermaidAnimationConfig() {
  return state.settings?.animation || defaultSettings().animation;
}

function applyMermaidAnimateSettings() {
  const cfg = mermaidAnimationConfig();
  const preview = $("#testMatrixPreview");
  if (!preview) return;
  preview.style.setProperty("--mp-anim-active", cfg.activeColor);
  preview.style.setProperty("--mp-anim-done", cfg.doneColor);
  preview.style.setProperty("--mp-anim-box", cfg.boxColor);
  preview.style.setProperty("--mp-anim-flow-speed", `${cfg.flowSpeed}s`);
  preview.style.setProperty("--mp-anim-box-speed", `${cfg.boxSpeed}s`);
  preview.classList.toggle("anim-no-line", !cfg.line);
  preview.classList.toggle("anim-no-box", !cfg.box);
  preview.classList.toggle("anim-no-text", !cfg.text);
}

function onMermaidAnimationSettingsChanged() {
  applyMermaidAnimateSettings();
  if (state.testMatrix.animate) startMermaidAnimation();
}

function clearMermaidAnimationClasses() {
  const preview = $("#testMatrixPreview");
  if (!preview) return;
  preview.querySelectorAll(".matrix-step-active, .matrix-step-done, .matrix-box-active").forEach((el) => {
    el.classList.remove("matrix-step-active", "matrix-step-done", "matrix-box-active");
  });
}

function stopMermaidAnimation() {
  clearTimeout(mermaidAnimateTimer);
  mermaidAnimateTimer = null;
  clearMermaidAnimationClasses();
}

function buildMermaidAnimationPlan(source) {
  const lines = mermaidSourceLines(source);
  const first = lines.map((l) => l.trim()).find((l) => l && !l.startsWith("%%")) || "";
  const type = first.toLowerCase();
  if (/^sequencediagram\b/.test(type)) {
    const tree = parseMermaidSequenceFlowTree(lines);
    let counter = 0;
    const numberItems = (items) => {
      for (const item of items) {
        if (item.branches) {
          for (const branch of item.branches) numberItems(branch.items);
        } else {
          item.__step = counter;
          counter += 1;
        }
      }
    };
    numberItems(tree);
    const flows = [];
    collectMermaidSequenceFlows(tree, [], [], flows, 500);
    if (!flows.length) return null;
    if (flows.length === 1) return flows[0].entries.map((entry) => ({ index: entry.__step, replay: false }));
    let prefixLen = flows[0].entries.length;
    for (let i = 1; i < flows.length; i += 1) {
      let j = 0;
      while (j < prefixLen && j < flows[i].entries.length && flows[i].entries[j] === flows[0].entries[j]) j += 1;
      prefixLen = j;
    }
    const prefix = flows[0].entries.slice(0, prefixLen).map((entry) => entry.__step);
    const plan = [...prefix.map((step) => ({ index: step, replay: false }))];
    for (const flow of flows) {
      const rest = flow.entries.slice(prefixLen).map((entry) => entry.__step);
      if (!rest.length) continue;
      if (prefix.length) plan.push({ index: prefix[prefix.length - 1], replay: true });
      for (const step of rest) plan.push({ index: step, replay: false });
    }
    return plan;
  }
  if (/^(flowchart|graph)\b/.test(type)) {
    const { edges } = parseMermaidFlowData(lines);
    return edges.map((_, index) => ({ index, replay: false }));
  }
  return null;
}

function mermaidStepElementGroups(svg, source) {
  const lines = mermaidSourceLines(source);
  const first = lines.map((l) => l.trim()).find((l) => l && !l.startsWith("%%")) || "";
  if (/^sequencediagram\b/i.test(first)) {
    const marks = [...svg.querySelectorAll(".messageLine0, .messageLine1")];
    const texts = [...svg.querySelectorAll(".messageText")];
    return marks.map((mark, index) => (texts[index] ? [mark, texts[index]] : [mark]));
  }
  const edges = [...svg.querySelectorAll(".edgePath, .relationshipLine, .transition")];
  if (edges.length) {
    return edges.map((group) => {
      const inner = [...group.querySelectorAll("path")];
      return inner.length ? inner : [group];
    });
  }
  return [...svg.querySelectorAll("path")].map((path) => [path]);
}

function mermaidStepBoxes(svg, source) {
  const lines = mermaidSourceLines(source);
  const first = lines.map((l) => l.trim()).find((l) => l && !l.startsWith("%%")) || "";
  if (/^sequencediagram\b/i.test(first)) {
    const marks = [...svg.querySelectorAll(".messageLine0, .messageLine1")];
    const { participants, entries } = parseMermaidSequenceEntries(lines);
    const labelOf = (id) => {
      const participant = participants.get(id);
      return participant && participant.label ? participant.label : id;
    };
    const boxes = [...svg.querySelectorAll(".actor-top")];
    return marks.map((mark, index) => {
      const to = mark.getAttribute("data-to") || entries[index]?.to || "";
      const target = boxes.find((box) => box.getAttribute("name") === to)
        || boxes.find((box) => (box.textContent || "").trim() === labelOf(to));
      return target ? [target] : [];
    });
  }
  if (/^(flowchart|graph)\b/.test(first)) {
    const { nodes, edges } = parseMermaidFlowData(lines);
    const nodeEls = [...svg.querySelectorAll(".node")];
    return edges.map(([, to]) => {
      const node = nodes.get(to);
      const label = node && node.label ? node.label : to;
      const group = nodeEls.find((el) => {
        const id = el.getAttribute("id") || "";
        return id.split("-").includes(to) || (el.textContent || "").trim().includes(label);
      });
      if (!group) return [];
      const shapes = [...group.querySelectorAll("rect, polygon, circle, ellipse")]
        .filter((shape) => !shape.closest(".label"));
      return shapes.length ? shapes : [group];
    });
  }
  return [];
}

function startMermaidAnimation() {
  stopMermaidAnimation();
  const preview = $("#testMatrixPreview");
  const svg = preview?.querySelector("svg");
  if (!preview || !svg) return;
  const source = $("#testMatrixInput")?.value || state.testMatrix.source || "";
  const groups = mermaidStepElementGroups(svg, source);
  if (!groups.length) return;
  const boxGroups = mermaidStepBoxes(svg, source);
  const parsed = buildMermaidAnimationPlan(source);
  const timeline = parsed || groups.map((_, index) => ({ index, replay: false }));
  const steps = timeline.filter((step) => step && step.index >= 0 && step.index < groups.length);
  if (!steps.length) return;
  const cfg = mermaidAnimationConfig();
  let pos = 0;
  let currentEls = [];
  let currentBoxes = [];
  let previousReplay = false;
  const tick = () => {
    if (!state.testMatrix.animate) return;
    for (const el of currentEls) {
      el.classList.remove("matrix-step-active");
      if (!previousReplay) el.classList.add("matrix-step-done");
    }
    for (const el of currentBoxes) el.classList.remove("matrix-box-active");
    currentBoxes = [];
    if (pos >= steps.length) {
      if (cfg.playMode === "once") {
        state.testMatrix.animate = false;
        const animateBtn = $("#testMatrixAnimateBtn");
        if (animateBtn) {
          animateBtn.setAttribute("aria-pressed", "false");
          animateBtn.title = "Animate the diagram flow";
        }
        mermaidAnimateTimer = null;
        return;
      }
      mermaidAnimateTimer = setTimeout(() => {
        if (!state.testMatrix.animate) return;
        clearMermaidAnimationClasses();
        pos = 0;
        currentEls = [];
        currentBoxes = [];
        previousReplay = false;
        tick();
      }, cfg.repeatDelay);
      return;
    }
    const step = steps[pos];
    pos += 1;
    previousReplay = Boolean(step.replay);
    currentEls = groups[step.index];
    for (const el of currentEls) {
      el.classList.remove("matrix-step-done");
      el.classList.add("matrix-step-active");
    }
    currentBoxes = boxGroups[step.index] || [];
    for (const el of currentBoxes) el.classList.add("matrix-box-active");
    mermaidAnimateTimer = setTimeout(tick, step.replay ? cfg.replayDelay : cfg.stepDelay);
  };
  tick();
}

function applyMermaidAnimate() {
  const on = Boolean(state.testMatrix.animate);
  const preview = $("#testMatrixPreview");
  if (preview) preview.classList.toggle("mermaid-animate", on);
  applyMermaidAnimateSettings();
  const btn = $("#testMatrixAnimateBtn");
  if (btn) {
    btn.setAttribute("aria-pressed", String(on));
    btn.title = on ? "Stop the diagram animation" : "Animate the diagram flow";
  }
  if (on) startMermaidAnimation();
  else stopMermaidAnimation();
}

function applyMermaidZoom() {
  const zoom = mermaidZoomValue();
  state.testMatrix.zoom = zoom;
  const label = $("#testMatrixZoomLabel");
  if (label) label.textContent = `${Math.round(zoom * 100)}%`;
  const preview = $("#testMatrixPreview");
  const svg = preview?.querySelector("svg");
  if (!svg) return;
  if (!svg.dataset.baseWidth || !svg.dataset.baseHeight) {
    const box = svg.viewBox && svg.viewBox.baseVal;
    let width = box && box.width ? box.width : parseFloat(svg.getAttribute("width"));
    let height = box && box.height ? box.height : parseFloat(svg.getAttribute("height"));
    if ((!Number.isFinite(width) || !Number.isFinite(height)) && typeof svg.getBoundingClientRect === "function") {
      const rect = svg.getBoundingClientRect();
      width = Number.isFinite(width) && width ? width : rect.width;
      height = Number.isFinite(height) && height ? height : rect.height;
    }
    if (!Number.isFinite(width) || !Number.isFinite(height) || !width || !height) return;
    svg.dataset.baseWidth = String(width);
    svg.dataset.baseHeight = String(height);
  }
  svg.style.maxWidth = "none";
  svg.style.width = `${Number(svg.dataset.baseWidth) * zoom}px`;
  svg.style.height = `${Number(svg.dataset.baseHeight) * zoom}px`;
  svg.style.display = "block";
  svg.style.margin = "0 auto";
}

function setMermaidZoom(value) {
  state.testMatrix.zoom = value;
  applyMermaidZoom();
}

async function renderMermaidDiagram() {
  const input = $("#testMatrixInput");
  const preview = $("#testMatrixPreview");
  if (!input || !preview) return;
  const source = input.value.trim();
  state.testMatrix.source = input.value;
  const previewWrap = $("#testMatrixPreviewWrap");
  if (previewWrap && previewWrap.hidden) return;
  state.testMatrix.renderedSource = input.value;
  const seq = ++mermaidRenderSeq;
  if (!source) {
    hideMermaidError();
    showMermaidMessage("Write Mermaid syntax and press Render.");
    return;
  }
  if (!window.mermaid || typeof window.mermaid.render !== "function") {
    showMermaidError("The Mermaid library did not load. Reload the page and try again.");
    showMermaidMessage("The Mermaid library did not load. Reload the page and try again.");
    return;
  }
  try {
    window.mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      theme: currentTheme() === "light" ? "default" : "dark",
    });
    const id = `mpMermaid${seq}`;
    const result = await window.mermaid.render(id, source);
    if (seq !== mermaidRenderSeq) return;
    preview.innerHTML = result && result.svg ? result.svg : "";
    hideMermaidError();
    if (result && typeof result.bindFunctions === "function") result.bindFunctions(preview);
    applyMermaidZoom();
    applyMermaidAnimate();
  } catch (err) {
    if (seq !== mermaidRenderSeq) return;
    showMermaidMessage("Diagram not rendered. Fix the syntax and try again.");
    showMermaidError(err?.message || "Mermaid could not render this syntax.");
  }
}

function applyTestMatrixViewLayout() {
  const panel = $("#testMatrixModal");
  if (!panel) return;
  if (isTestMatrixStandalone()) {
    if (panel.parentElement !== document.body) document.body.appendChild(panel);
    panel.hidden = false;
    return;
  }
  const view = state.testMatrix.tabOpen ? state.testMatrix.view : "request";
  const workspace = $(".workspace");
  const requestPane = $(".request-pane");
  const openTabs = $(".open-tabs");
  if (workspace) workspace.classList.toggle("testmatrix-tab-view", view === "tab");
  panel.hidden = view !== "tab";
  if (view === "tab" && requestPane && openTabs) {
    if (panel.parentElement !== requestPane || panel.previousElementSibling !== openTabs) {
      requestPane.insertBefore(panel, openTabs.nextSibling);
    }
  } else if (panel.parentElement !== document.body) {
    document.body.appendChild(panel);
  }
}

function renderTestMatrixView() {
  applyTestMatrixViewLayout();
  if (!isTestMatrixStandalone()) renderTabs();
}

function setTestMatrixView() {
  if (!state.testMatrix.tabOpen) return;
  state.testMatrix.view = "tab";
  hideOtherToolViews("testmatrix");
  renderTestMatrixView();
  if (state.testMatrix.source.trim()) renderMermaidDiagram();
}

function closeTestMatrixTab() {
  state.testMatrix.tabOpen = false;
  state.testMatrix.view = "request";
  if (isTestMatrixStandalone()) {
    hideModal("testMatrixModal");
    window.close();
    setTimeout(() => {
      if (!window.closed) window.location.href = window.location.pathname;
    }, 150);
    return;
  }
  applyTestMatrixViewLayout();
  renderTabs();
}

function openTestMatrixWindow() {
  const url = clearStandaloneParams(new URL(window.location.href));
  url.searchParams.set("testmatrix", "1");
  const tab = window.open(url.toString(), "_blank");
  if (!tab) {
    toast("The browser blocked the new tab. Allow pop-ups for this site.", true);
    return;
  }
  if (!isTestMatrixStandalone()) closeTestMatrixTab();
}

function readSavedTestMatrices() {
  try {
    const raw = JSON.parse(localStorage.getItem(TEST_MATRIX_SAVED_KEY) || "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((item) => item && typeof item.source === "string")
      .map((item) => ({
        id: String(item.id || ""),
        name: String(item.name || "").trim() || "Untitled matrix",
        source: item.source,
      }))
      .filter((item) => item.id);
  } catch {
    return [];
  }
}

function writeSavedTestMatrices(list) {
  try { localStorage.setItem(TEST_MATRIX_SAVED_KEY, JSON.stringify(list)); } catch { /* storage unavailable */ }
}

function renderTestMatrixSelect() {
  const select = $("#testMatrixSelect");
  if (!select) return;
  const saved = readSavedTestMatrices();
  select.innerHTML = "";
  const defaultOption = document.createElement("option");
  defaultOption.value = "";
  defaultOption.textContent = "Default";
  select.appendChild(defaultOption);
  for (const item of saved) {
    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = item.name;
    select.appendChild(option);
  }
  const active = saved.some((item) => item.id === state.testMatrix.savedId) ? state.testMatrix.savedId : "";
  select.value = active;
}

function syncTestMatrixTools() {
  const nameInput = $("#testMatrixName");
  if (nameInput) {
    const saved = readSavedTestMatrices().find((item) => item.id === state.testMatrix.savedId);
    if (saved) nameInput.value = saved.name;
  }
  renderTestMatrixSelect();
}

function refreshTestMatrixTable() {
  const tableWrap = $("#testMatrixTableWrap");
  if (!tableWrap || tableWrap.hidden) return;
  if (state.testMatrix.tableMode === "decision") renderMermaidDecisionTable(false);
  else renderMermaidMatrix(false);
}

function saveTestMatrix() {
  const input = $("#testMatrixInput");
  const nameInput = $("#testMatrixName");
  if (!input) return;
  const source = input.value;
  if (!source.trim()) { toast("Write Mermaid syntax first", true); return; }
  const saved = readSavedTestMatrices();
  const existing = saved.find((item) => item.id === state.testMatrix.savedId);
  const name = (nameInput?.value || "").trim() || existing?.name || `Matrix ${saved.length + 1}`;
  if (existing) {
    existing.name = name;
    existing.source = source;
  } else {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    saved.push({ id, name, source });
    state.testMatrix.savedId = id;
  }
  state.testMatrix.source = source;
  if (nameInput) nameInput.value = name;
  writeSavedTestMatrices(saved);
  renderTestMatrixSelect();
  toast(`Saved matrix "${name}"`);
}

function loadSavedTestMatrix(id) {
  const saved = readSavedTestMatrices().find((item) => item.id === id);
  if (!saved) return;
  const input = $("#testMatrixInput");
  state.testMatrix.savedId = saved.id;
  state.testMatrix.source = saved.source;
  state.testMatrix.renderedSource = "";
  if (input) input.value = saved.source;
  syncTestMatrixHighlight();
  const nameInput = $("#testMatrixName");
  if (nameInput) nameInput.value = saved.name;
  renderTestMatrixSelect();
  renderMermaidDiagram();
  refreshTestMatrixTable();
  toast(`Loaded matrix "${saved.name}"`);
}

function loadDefaultTestMatrix() {
  const input = $("#testMatrixInput");
  const nameInput = $("#testMatrixName");
  state.testMatrix.savedId = null;
  state.testMatrix.source = MERMAID_DEFAULT_SOURCE;
  state.testMatrix.renderedSource = "";
  if (input) input.value = MERMAID_DEFAULT_SOURCE;
  syncTestMatrixHighlight();
  if (nameInput) nameInput.value = "";
  renderTestMatrixSelect();
  renderMermaidDiagram();
  refreshTestMatrixTable();
}

function newTestMatrix() {
  loadDefaultTestMatrix();
}

function openTestMatrix() {
  state.testMatrix.tabOpen = true;
  state.testMatrix.view = "tab";
  hideOtherToolViews("testmatrix");
  const input = $("#testMatrixInput");
  if (input) input.value = state.testMatrix.source || MERMAID_DEFAULT_SOURCE;
  state.testMatrix.source = input ? input.value : MERMAID_DEFAULT_SOURCE;
  syncTestMatrixHighlight();
  syncTestMatrixTools();
  renderTestMatrixView();
  renderMermaidDiagram();
}

function wireMermaidResize() {
  const body = $("#testMatrixBody");
  const splitter = $("#testMatrixSplitter");
  const sourceWrap = $("#testMatrixSourceWrap");
  if (body && splitter && sourceWrap) {
    let dragging = false;
    let horizontal = false;
    let startPos = 0;
    let startSize = 0;
    splitter.addEventListener("pointerdown", (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault();
      dragging = true;
      horizontal = body.classList.contains("bottom");
      startPos = horizontal ? event.clientY : event.clientX;
      const rect = sourceWrap.getBoundingClientRect();
      startSize = horizontal ? rect.height : rect.width;
      splitter.classList.add("dragging");
      splitter.setPointerCapture?.(event.pointerId);
    });
    splitter.addEventListener("pointermove", (event) => {
      if (!dragging) return;
      const rect = body.getBoundingClientRect();
      const total = horizontal ? rect.height : rect.width;
      const pos = horizontal ? event.clientY : event.clientX;
      const min = 140;
      const max = Math.max(min, total - min - 10);
      const next = Math.min(max, Math.max(min, startSize + (pos - startPos)));
      if (horizontal) body.style.gridTemplateRows = `${Math.round(next)}px 10px minmax(0, 1fr)`;
      else body.style.gridTemplateColumns = `${Math.round(next)}px 10px minmax(0, 1fr)`;
    });
    const end = (event) => {
      if (!dragging) return;
      dragging = false;
      splitter.classList.remove("dragging");
      splitter.releasePointerCapture?.(event.pointerId);
    };
    splitter.addEventListener("pointerup", end);
    splitter.addEventListener("pointercancel", end);
  }
  const tableWrap = $("#testMatrixTableWrap");
  const tableResizer = $("#testMatrixTableResizer");
  if (tableWrap && tableResizer) {
    let dragging = false;
    let startY = 0;
    let startHeight = 0;
    tableResizer.addEventListener("pointerdown", (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault();
      dragging = true;
      startY = event.clientY;
      startHeight = tableWrap.getBoundingClientRect().height;
      tableResizer.classList.add("dragging");
      tableResizer.setPointerCapture?.(event.pointerId);
    });
    tableResizer.addEventListener("pointermove", (event) => {
      if (!dragging) return;
      const max = Math.max(140, Math.round(window.innerHeight * 0.8));
      const next = Math.min(max, Math.max(120, startHeight - (event.clientY - startY)));
      tableWrap.style.maxHeight = "none";
      tableWrap.style.flex = "0 0 auto";
      tableWrap.style.height = `${Math.round(next)}px`;
    });
    const end = (event) => {
      if (!dragging) return;
      dragging = false;
      tableResizer.classList.remove("dragging");
      tableResizer.releasePointerCapture?.(event.pointerId);
    };
    tableResizer.addEventListener("pointerup", end);
    tableResizer.addEventListener("pointercancel", end);
  }
}

function wireTestMatrixTool() {
  let stored = null;
  try { stored = localStorage.getItem(TEST_MATRIX_LAYOUT_KEY); } catch { /* storage unavailable */ }
  applyMermaidLayout(stored === "bottom" ? "bottom" : "side", false);
  state.testMatrix.ruleSettings = readTestMatrixRuleSettings();
  syncTestMatrixRulesPanel();
  const input = $("#testMatrixInput");
  if (input) input.value = state.testMatrix.source;
  syncTestMatrixHighlight();

  syncMermaidPaneVisibility();
  syncTestMatrixTools();
  applyMermaidAnimate();
  wireMermaidResize();
  $("#testMatrixRulesPanel")?.addEventListener("change", (event) => {
    const control = event.target;
    if (!control || !control.dataset || !control.dataset.rule) return;
    const key = control.dataset.rule;
    state.testMatrix.ruleSettings[key] = control.type === "checkbox" ? control.checked : control.value;
    writeTestMatrixRuleSettings(state.testMatrix.ruleSettings);
    syncTestMatrixRulesPanel();
    if (key === "editDecision") {
      if (state.testMatrix.tableMode === "decision") renderMermaidTables(state.testMatrix.tables || [], true);
      return;
    }
    refreshTestMatrixTable();
  });
  $("#testMatrixAddRowBtn")?.addEventListener("click", addDecisionRow);
  $("#testMatrixAddColumnBtn")?.addEventListener("click", addDecisionColumn);
  $("#testMatrixRemoveRowBtn")?.addEventListener("click", removeDecisionRow);
  $("#testMatrixRemoveColumnBtn")?.addEventListener("click", removeDecisionColumn);
  $("#testMatrixTable")?.addEventListener("click", (event) => {
    const cell = event.target.closest && event.target.closest("td, th");
    if (!cell) return;
    const row = cell.closest("tr");
    const rowIndex = row && row.parentElement && row.parentElement.tagName === "TBODY"
      ? [...row.parentElement.children].indexOf(row)
      : -1;
    state.testMatrix.decisionSelection = { row: rowIndex, col: cell.cellIndex };
  });
  $("#testMatrixLayoutBtn")?.addEventListener("click", () => {
    applyMermaidLayout(state.testMatrix.layout === "side" ? "bottom" : "side");
  });
  $("#testMatrixDiagramBtn")?.addEventListener("click", () => {
    const sourceWrap = $("#testMatrixSourceWrap");
    if (!sourceWrap) return;
    sourceWrap.hidden = !sourceWrap.hidden;
    syncMermaidPaneVisibility();
  });
  $("#testMatrixMatrixBtn")?.addEventListener("click", () => toggleMermaidTable("matrix", renderMermaidMatrix));
  $("#testMatrixDecisionBtn")?.addEventListener("click", () => toggleMermaidTable("decision", renderMermaidDecisionTable));
  $("#testMatrixExportCsvBtn")?.addEventListener("click", () => exportMermaidTableCsv(false));
  $("#testMatrixExportMessagesCsvBtn")?.addEventListener("click", () => exportMermaidTableCsv(true));
  $("#testMatrixAnimateBtn")?.addEventListener("click", () => {
    state.testMatrix.animate = !state.testMatrix.animate;
    applyMermaidAnimate();
  });
  $("#testMatrixSettingsBtn")?.addEventListener("click", () => {
    openSettings();
    setTimeout(() => {
      const section = $("#settingsAnimationSection");
      if (section) section.scrollIntoView({ block: "start", behavior: "smooth" });
    }, 0);
    setTimeout(() => $("#settingAnimStepDelay")?.focus(), 50);
  });
  $("#testMatrixSaveBtn")?.addEventListener("click", saveTestMatrix);
  $("#testMatrixSelect")?.addEventListener("change", (event) => {
    const id = event.target.value;
    if (id) loadSavedTestMatrix(id);
    else loadDefaultTestMatrix();
  });
  $("#testMatrixNewBtn")?.addEventListener("click", newTestMatrix);
  $("#testMatrixName")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") saveTestMatrix();
  });
  $("#testMatrixRenderBtn")?.addEventListener("click", () => {
    const previewWrap = $("#testMatrixPreviewWrap");
    const currentInput = $("#testMatrixInput");
    if (!previewWrap || !currentInput) return;
    if (previewWrap.hidden) {
      previewWrap.hidden = false;
      syncMermaidPaneVisibility();
      renderMermaidDiagram();
      return;
    }
    if (currentInput.value !== state.testMatrix.renderedSource) {
      renderMermaidDiagram();
      return;
    }
    previewWrap.hidden = true;
    syncMermaidPaneVisibility();
  });
  $("#testMatrixOpenTabBtn")?.addEventListener("click", openTestMatrixWindow);
  $("#testMatrixZoomOutBtn")?.addEventListener("click", () => {
    setMermaidZoom(mermaidZoomValue() - MERMAID_ZOOM_STEP);
  });
  $("#testMatrixZoomInBtn")?.addEventListener("click", () => {
    setMermaidZoom(mermaidZoomValue() + MERMAID_ZOOM_STEP);
  });
  $("#testMatrixZoomResetBtn")?.addEventListener("click", () => {
    setMermaidZoom(1);
    state.testMatrix.animate = false;
    applyMermaidAnimate();
  });
  $("#testMatrixErrorClose")?.addEventListener("click", hideMermaidError);
  $("#testMatrixPreview")?.addEventListener("wheel", (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    setMermaidZoom(mermaidZoomValue() + (event.deltaY < 0 ? 0.1 : -0.1));
  }, { passive: false });
  input?.addEventListener("input", (event) => {
    state.testMatrix.source = event.target.value;
    syncTestMatrixHighlight();
    clearTimeout(mermaidRenderTimer);
    mermaidRenderTimer = setTimeout(() => {
      renderMermaidDiagram();
      refreshTestMatrixTable();
    }, 300);
  });
  input?.addEventListener("scroll", syncTestMatrixHighlight);
}

/* ------------------------------------------------------------------ */
/* Proxy capture window                                               */
/* ------------------------------------------------------------------ */
const PROXY_CONFIG_KEY = "mp-proxy-config";
const PROXY_CONFIG_VERSION_KEY = "mp-proxy-config-version";
const PROXY_POLL_MS = 1000;

function proxyModalOpen() {
  const modal = $("#proxyModal");
  return !!(modal && !modal.hidden);
}

function proxyPendingKey(item) {
  return `${item.id}:${item.phase}`;
}

function proxyStatusBucket(capture) {
  if (capture.status === null || capture.status === undefined) return capture.error ? "error" : "pending";
  const code = Number(capture.status);
  if (!Number.isFinite(code)) return "pending";
  if (code >= 500) return "5xx";
  if (code >= 400) return "4xx";
  if (code >= 300) return "3xx";
  if (code >= 200) return "2xx";
  return "other";
}

function proxyMatchesFlag(capture, flag) {
  if (!flag) return true;
  if (flag === "binary") return Boolean(capture.binary);
  if (flag === "truncated") return Boolean(capture.truncated);
  return Boolean(capture.flags && capture.flags[flag]);
}

function proxyCaptureMatchesFilters(capture, filters) {
  const method = filters.filterMethod;
  if (method && String(capture.method || "").toUpperCase() !== method) return false;
  if (filters.filterStatus) {
    if (filters.filterStatus === "error") {
      if (!capture.error) return false;
    } else if (proxyStatusBucket(capture) !== filters.filterStatus) {
      return false;
    }
  }
  if (!proxyMatchesFlag(capture, filters.filterFlag)) return false;
  const query = String(filters.search || "").trim().toLowerCase();
  if (!query) return true;
  const flags = [];
  if (capture.flags?.mock) flags.push("mock");
  if (capture.flags?.requestEdited) flags.push("request edited req edited");
  if (capture.flags?.responseEdited) flags.push("response edited resp edited");
  if (capture.flags?.aborted) flags.push("aborted abort");
  if (capture.flags?.timedOut) flags.push("timed out timeout");
  if (capture.binary) flags.push("binary");
  if (capture.truncated) flags.push("cut truncated");
  const haystack = [
    capture.method, capture.url, capture.host, capture.path,
    capture.status, capture.statusText, capture.error, capture.mockTarget,
    flags.join(" "),
  ].filter((part) => part !== null && part !== undefined).join(" ").toLowerCase();
  return query.split(/\s+/).every((part) => haystack.includes(part));
}

function proxyFilteredCaptures() {
  const p = state.proxy;
  const filters = {
    search: p.search,
    filterMethod: p.filterMethod,
    filterStatus: p.filterStatus,
    filterFlag: p.filterFlag,
  };
  return p.captures.filter((capture) => proxyCaptureMatchesFilters(capture, filters));
}

function proxyFiltersActive() {
  const p = state.proxy;
  return Boolean(String(p.search || "").trim() || p.filterMethod || p.filterStatus || p.filterFlag);
}

function updateProxyFilterReset() {
  const btn = $("#proxyFilterResetBtn");
  if (btn) btn.hidden = !proxyFiltersActive();
}

function resetProxyFilters({ render = true } = {}) {
  const p = state.proxy;
  p.search = "";
  p.filterMethod = "";
  p.filterStatus = "";
  p.filterFlag = "";
  const fields = {
    proxySearchInput: "",
    proxyFilterMethod: "",
    proxyFilterStatus: "",
    proxyFilterFlag: "",
  };
  for (const [id, value] of Object.entries(fields)) {
    const field = $("#" + id);
    if (field) field.value = value;
  }
  updateProxyFilterReset();
  if (render) {
    renderProxyCaptures();
    updateProxyButtons();
  }
}

function applyProxyFilters() {
  updateProxyFilterReset();
  renderProxyCaptures();
  updateProxyButtons();
}

function proxyHeadersText(pairs) {
  return (pairs || []).map(([key, value]) => `${key}: ${value}`).join("\n");
}

function proxyTextToHeaders(text) {
  const out = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const at = line.indexOf(":");
    if (at <= 0) throw new Error(`Header line must be "Key: Value": ${line}`);
    out.push([line.slice(0, at).trim(), line.slice(at + 1).trim()]);
  }
  return out;
}

function proxyDraftFromPending(item) {
  if (item.phase === "request") {
    return {
      phase: "request",
      method: item.method || "GET",
      url: item.url || "",
      headers: proxyHeadersText(item.headers),
      body: item.body || "",
    };
  }
  return {
    phase: "response",
    status: String(item.status ?? ""),
    responseHeaders: proxyHeadersText(item.responseHeaders),
    responseBody: item.responseBody || "",
  };
}

function proxyMethodOptions(current) {
  const methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
  const value = String(current || "GET").toUpperCase();
  if (!methods.includes(value)) methods.unshift(value);
  return methods.map((method) =>
    `<option value="${esc(method)}"${method === value ? " selected" : ""}>${esc(method)}</option>`
  ).join("");
}

function proxyPreview(text, limit = 50000) {
  const value = String(text ?? "");
  if (value.length <= limit) return value;
  return `${value.slice(0, limit)}\n… (preview cut at ${limit} characters)`;
}

function proxyBodyBlock(info) {
  if (!info) return '<p class="hint">No body</p>';
  if (info.bodyBinary) {
    return `<p class="hint">Binary body (${Number(info.bodySize) || 0} bytes). It is not shown.</p>`;
  }
  const body = info.body || "";
  const cut = info.bodyTruncated ? '<p class="hint">Body was cut at 2 MB.</p>' : "";
  if (!body) return `${cut || '<p class="hint">Empty body</p>'}`;
  return `<pre class="proxy-pre">${esc(proxyPreview(body))}</pre>${cut}`;
}

function loadProxyConfig() {
  try {
    const raw = localStorage.getItem(PROXY_CONFIG_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object") return null;
    if (localStorage.getItem(PROXY_CONFIG_VERSION_KEY) !== "2") {
      if (data.host === "0.0.0.0") data.host = "127.0.0.1";
      localStorage.setItem(PROXY_CONFIG_KEY, JSON.stringify(data));
      localStorage.setItem(PROXY_CONFIG_VERSION_KEY, "2");
    }
    return data;
  } catch {
    return null;
  }
}

function proxyFormConfig() {
  return {
    host: ($("#proxyHost")?.value || "127.0.0.1").trim(),
    port: Number($("#proxyPort")?.value),
    mockEnabled: !!$("#proxyMockEnabled")?.checked,
    mockTarget: ($("#proxyMockTarget")?.value || "").trim(),
    breakRequest: !!$("#proxyBreakRequest")?.checked,
    breakResponse: !!$("#proxyBreakResponse")?.checked,
  };
}

function saveProxyConfigFromInputs() {
  try {
    localStorage.setItem(PROXY_CONFIG_KEY, JSON.stringify(proxyFormConfig()));
    localStorage.setItem(PROXY_CONFIG_VERSION_KEY, "2");
  } catch { /* storage unavailable */ }
}

function applyProxyConfig(config) {
  const cfg = config || {};
  const host = $("#proxyHost");
  const port = $("#proxyPort");
  const mockEnabled = $("#proxyMockEnabled");
  const mockTarget = $("#proxyMockTarget");
  const breakRequest = $("#proxyBreakRequest");
  const breakResponse = $("#proxyBreakResponse");
  if (host) host.value = cfg.host || "127.0.0.1";
  if (port) port.value = cfg.port || 8080;
  if (mockEnabled) mockEnabled.checked = !!cfg.mockEnabled;
  if (mockTarget) mockTarget.value = cfg.mockTarget || "";
  if (breakRequest) breakRequest.checked = !!cfg.breakRequest;
  if (breakResponse) breakResponse.checked = !!cfg.breakResponse;
  updateProxyClientHint();
}

function updateProxyClientHint() {
  const hint = $("#proxyClientHint");
  if (!hint) return;
  const host = ($("#proxyHost")?.value || "127.0.0.1").trim();
  const port = Number($("#proxyPort")?.value) || 8080;
  const shown = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host;
  const hostPart = shown.includes(":") && !shown.startsWith("[") ? `[${shown}]` : shown;
  hint.textContent = `http://${hostPart}:${port}`;
}

function ensureProxyCollectionName() {
  const input = $("#proxyCollectionName");
  if (!input || input.value.trim()) return;
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  input.value = `Proxy Captures ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

function applyProxyStatus(status, { notify = true } = {}) {
  const p = state.proxy;
  p.running = !!status.running;
  p.host = status.host || p.host;
  p.port = status.port || p.port;
  p.caReady = !!status.caReady;
  p.error = status.error || "";
  p.captureLimit = Number(status.captureLimit) || p.captureLimit;
  p.droppedCaptures = Number(status.droppedCaptures) || 0;
  if (status.config) p.config = status.config;
  p.captures = Array.isArray(status.captures) ? status.captures : [];
  const pending = Array.isArray(status.pending) ? status.pending : [];
  const keys = pending.map(proxyPendingKey);
  const newOnes = notify ? pending.filter((item) => !p.knownPending.has(proxyPendingKey(item))) : [];
  p.pending = pending;
  p.knownPending = new Set(keys);
  if (newOnes.length) {
    const first = newOnes[0];
    const extra = newOnes.length > 1 ? ` (+${newOnes.length - 1} more)` : "";
    const where = proxyModalOpen() ? "" : " Open More → Proxy.";
    toast(`Proxy ${first.phase} breakpoint waiting: ${first.method} ${first.url}${extra}.${where}`);
  }

  const ids = new Set(p.captures.map((item) => item.id));
  p.selected = new Set([...p.selected].filter((id) => ids.has(id)));
  if (p.detailId && !ids.has(p.detailId)) {
    p.detailId = null;
    p.detail = null;
  }
  if (!pending.length) {
    p.pendingKey = "";
    p.pendingDraft = null;
    p.editorKey = "";
  } else if (!p.pendingKey || !keys.includes(p.pendingKey)) {
    p.pendingKey = keys[0];
    p.pendingDraft = proxyDraftFromPending(pending[0]);
    p.editorKey = "";
  } else if (!p.pendingDraft) {
    const current = pending.find((item) => proxyPendingKey(item) === p.pendingKey) || pending[0];
    p.pendingDraft = proxyDraftFromPending(current);
    p.editorKey = "";
  }
}

function updateProxyButtons() {
  const p = state.proxy;
  const filtered = proxyFilteredCaptures();
  const filtering = proxyFiltersActive();
  const count = $("#proxyCaptureCount");
  if (count) {
    const visibleCount = p.captures.length
      ? `${filtering ? `${filtered.length} of ${p.captures.length}` : p.captures.length} captured · ${p.selected.size} selected`
      : "0";
    const droppedCount = p.droppedCaptures
      ? ` · ${p.droppedCaptures.toLocaleString()} older capture${p.droppedCaptures === 1 ? "" : "s"} dropped (newest ${p.captureLimit.toLocaleString()} kept)`
      : "";
    count.textContent = `${visibleCount}${droppedCount}`;
  }
  const allSelected = filtered.length > 0 && filtered.every((item) => p.selected.has(item.id));
  const selectAll = $("#proxySelectAllBtn");
  if (selectAll) {
    selectAll.textContent = allSelected ? "Clear selection" : "Select all";
    selectAll.disabled = !filtered.length;
  }
  const clearBtn = $("#proxyClearBtn");
  if (clearBtn) clearBtn.disabled = p.running || !p.captures.length || p.pending.length > 0;
  const saveBtn = $("#proxySaveBtn");
  if (saveBtn) {
    saveBtn.disabled = p.running || p.saving || !p.selected.size;
    saveBtn.textContent = p.saving ? "Saving…" : "Save selected";
  }
}

function renderProxyPendingEditor(pending) {
  const editor = $("#proxyPendingEditor");
  if (!editor) return;
  const draft = state.proxy.pendingDraft || proxyDraftFromPending(pending);
  if (pending.phase === "request") {
    const bodyDisabled = pending.bodyBinary || pending.bodyTruncated;
    const bodyNote = pending.bodyBinary
      ? '<p class="hint">Binary body. It cannot be edited or saved.</p>'
      : pending.bodyTruncated
        ? '<p class="hint">Body was cut at 2 MB and cannot be edited.</p>'
        : "";
    editor.innerHTML = `
      <div class="proxy-editor-head">
        <span class="field-label">Request</span>
        <span class="meta">${esc(pending.method)} ${esc(pending.url)}</span>
      </div>
      <div class="proxy-editor-row">
        <label class="field proxy-editor-method">
          <span class="field-label">Method</span>
          <select id="proxyEditMethod">${proxyMethodOptions(draft.method)}</select>
        </label>
        <label class="field proxy-editor-url">
          <span class="field-label">URL</span>
          <input id="proxyEditUrl" type="text" spellcheck="false" autocomplete="off" value="${esc(draft.url)}" />
        </label>
      </div>
      <label class="field">
        <span class="field-label">Headers — one per line, Key: Value</span>
        <textarea id="proxyEditHeaders" class="code mini" spellcheck="false">${esc(draft.headers)}</textarea>
      </label>
      <label class="field">
        <span class="field-label">Body</span>
        <textarea id="proxyEditBody" class="code mini" spellcheck="false" ${bodyDisabled ? "disabled" : ""}>${esc(draft.body)}</textarea>
      </label>
      ${bodyNote}
      <div class="proxy-editor-actions">
        <button id="proxyContinueBtn" class="btn primary" type="button">Continue</button>
        <button id="proxyAbortBtn" class="btn ghost danger" type="button">Abort</button>
      </div>`;
  } else {
    const bodyDisabled = pending.responseBodyBinary || pending.responseBodyTruncated;
    const bodyNote = pending.responseBodyBinary
      ? '<p class="hint">Binary response body. It cannot be edited.</p>'
      : pending.responseBodyTruncated
        ? '<p class="hint">Response body was cut at 2 MB and cannot be edited.</p>'
        : "";
    editor.innerHTML = `
      <div class="proxy-editor-head">
        <span class="field-label">Response</span>
        <span class="meta">${esc(pending.method)} ${esc(pending.url)}</span>
      </div>
      <label class="field proxy-editor-method">
        <span class="field-label">Status code</span>
        <input id="proxyEditStatus" type="number" min="100" max="599" step="1" value="${esc(draft.status)}" />
      </label>
      <label class="field">
        <span class="field-label">Headers — one per line, Key: Value</span>
        <textarea id="proxyEditResponseHeaders" class="code mini" spellcheck="false">${esc(draft.responseHeaders)}</textarea>
      </label>
      <label class="field">
        <span class="field-label">Body</span>
        <textarea id="proxyEditResponseBody" class="code mini" spellcheck="false" ${bodyDisabled ? "disabled" : ""}>${esc(draft.responseBody)}</textarea>
      </label>
      ${bodyNote}
      <div class="proxy-editor-actions">
        <button id="proxyContinueBtn" class="btn primary" type="button">Continue</button>
        <button id="proxyAbortBtn" class="btn ghost danger" type="button">Abort</button>
      </div>`;
  }

  const sync = () => {
    const target = state.proxy.pendingDraft;
    if (!target) return;
    if (pending.phase === "request") {
      target.method = $("#proxyEditMethod")?.value || "GET";
      target.url = $("#proxyEditUrl")?.value || "";
      target.headers = $("#proxyEditHeaders")?.value || "";
      target.body = $("#proxyEditBody")?.value || "";
    } else {
      target.status = $("#proxyEditStatus")?.value || "";
      target.responseHeaders = $("#proxyEditResponseHeaders")?.value || "";
      target.responseBody = $("#proxyEditResponseBody")?.value || "";
    }
  };
  const fields = pending.phase === "request"
    ? ["#proxyEditMethod", "#proxyEditUrl", "#proxyEditHeaders", "#proxyEditBody"]
    : ["#proxyEditStatus", "#proxyEditResponseHeaders", "#proxyEditResponseBody"];
  fields.forEach((selector) => {
    const el = $(selector);
    if (!el) return;
    el.addEventListener("input", sync);
    el.addEventListener("change", sync);
  });
  $("#proxyContinueBtn")?.addEventListener("click", continueProxyBreakpoint);
  $("#proxyAbortBtn")?.addEventListener("click", abortProxyBreakpoint);
}

function renderProxyPending() {
  const wrap = $("#proxyPendingWrap");
  if (!wrap) return;
  const p = state.proxy;
  if (!p.pending.length) {
    wrap.hidden = true;
    const list = $("#proxyPendingList");
    if (list) list.innerHTML = "";
    const editor = $("#proxyPendingEditor");
    if (editor) editor.innerHTML = "";
    p.editorKey = "";
    return;
  }
  wrap.hidden = false;
  const count = $("#proxyPendingCount");
  if (count) count.textContent = `${p.pending.length} waiting`;
  const list = $("#proxyPendingList");
  if (list) {
    list.innerHTML = "";
    p.pending.forEach((item) => {
      const key = proxyPendingKey(item);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "proxy-pending-item" + (key === p.pendingKey ? " active" : "");
      btn.innerHTML =
        `<span class="proxy-phase">${item.phase === "request" ? "Request" : "Response"}</span>` +
        `<span class="proxy-pending-url">${esc(item.method)} ${esc(item.url)}</span>`;
      btn.addEventListener("click", () => selectProxyPending(item));
      list.appendChild(btn);
    });
  }
  const current = p.pending.find((item) => proxyPendingKey(item) === p.pendingKey) || p.pending[0];
  if (proxyPendingKey(current) !== p.pendingKey || !p.pendingDraft) {
    p.pendingKey = proxyPendingKey(current);
    p.pendingDraft = proxyDraftFromPending(current);
    p.editorKey = "";
  }
  if (p.editorKey !== p.pendingKey) {
    p.editorKey = p.pendingKey;
    renderProxyPendingEditor(current);
  }
}

function selectProxyPending(item) {
  const p = state.proxy;
  const key = proxyPendingKey(item);
  if (p.pendingKey === key) return;
  p.pendingKey = key;
  p.pendingDraft = proxyDraftFromPending(item);
  p.editorKey = "";
  renderProxyPending();
}

async function continueProxyBreakpoint() {
  const p = state.proxy;
  const pending = p.pending.find((item) => proxyPendingKey(item) === p.pendingKey);
  const draft = p.pendingDraft;
  if (!pending || !draft) return;
  let payload;
  try {
    if (pending.phase === "request") {
      payload = {
        method: String(draft.method || "GET").trim(),
        url: String(draft.url || "").trim(),
        headers: proxyTextToHeaders(draft.headers),
      };
      if (!pending.bodyBinary && !pending.bodyTruncated) payload.body = draft.body;
    } else {
      const status = Number(draft.status);
      if (!Number.isInteger(status)) throw new Error("Status must be a number from 100 to 599");
      payload = { status, headers: proxyTextToHeaders(draft.responseHeaders) };
      if (!pending.responseBodyBinary && !pending.responseBodyTruncated) payload.body = draft.responseBody;
    }
  } catch (err) {
    toast(err.message, true);
    return;
  }
  try {
    await api(`/api/proxy/breakpoints/${pending.id}/continue`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    p.pendingKey = "";
    p.pendingDraft = null;
    p.editorKey = "";
    await refreshProxyStatus({ notify: false });
  } catch (err) {
    toast(err.message, true);
    await refreshProxyStatus({ notify: false });
  }
}

async function abortProxyBreakpoint() {
  const p = state.proxy;
  const pending = p.pending.find((item) => proxyPendingKey(item) === p.pendingKey);
  if (!pending) return;
  try {
    await api(`/api/proxy/breakpoints/${pending.id}/abort`, { method: "POST" });
    p.pendingKey = "";
    p.pendingDraft = null;
    p.editorKey = "";
    await refreshProxyStatus({ notify: false });
  } catch (err) {
    toast(err.message, true);
    await refreshProxyStatus({ notify: false });
  }
}

function renderProxyDetail() {
  const wrap = $("#proxyDetail");
  if (!wrap) return;
  const detail = state.proxy.detail;
  if (!detail) {
    wrap.hidden = true;
    wrap.innerHTML = "";
    return;
  }
  wrap.hidden = false;
  const req = detail.request || {};
  const resp = detail.response;
  const reqStatus = resp
    ? `<div class="proxy-detail-line">
         <span class="proxy-http-status ${resp.status < 400 ? "ok" : "bad"}">${esc(resp.status)} ${esc(resp.statusText || "")}</span>
         <span class="meta">${Number(detail.durationMs) || 0} ms</span>
       </div>
       <div class="proxy-detail-label">Headers</div>
       <pre class="proxy-pre">${esc(proxyHeadersText(resp.headers) || "(none)")}</pre>
       <div class="proxy-detail-label">Body</div>
       ${proxyBodyBlock(resp)}`
    : `<p class="hint">${esc(detail.error || "No response")}</p>`;
  wrap.innerHTML = `
    <div class="proxy-detail-head">
      <span class="field-label">Call details</span>
      <button id="proxyDetailCloseBtn" class="icon-btn" type="button" title="Close details" aria-label="Close details">✕</button>
    </div>
    <div class="proxy-detail-grid">
      <section class="proxy-detail-section">
        <h4>Request</h4>
        <div class="proxy-detail-line">
          <span class="method m-${esc(req.method || detail.method)}">${esc(req.method || detail.method)}</span>
          <code>${esc(req.url || detail.url)}</code>
        </div>
        <div class="proxy-detail-label">Headers</div>
        <pre class="proxy-pre">${esc(proxyHeadersText(req.headers) || "(none)")}</pre>
        <div class="proxy-detail-label">Body</div>
        ${proxyBodyBlock(req)}
      </section>
      <section class="proxy-detail-section">
        <h4>Response</h4>
        ${reqStatus}
      </section>
    </div>`;
  $("#proxyDetailCloseBtn")?.addEventListener("click", () => {
    state.proxy.detailId = null;
    state.proxy.detail = null;
    renderProxyCaptures();
  });
}

function renderProxyCaptures() {
  const wrap = $("#proxyCaptureTable");
  if (!wrap) return;
  const p = state.proxy;
  if (!p.captures.length) {
    wrap.innerHTML = '<p class="empty proxy-empty">No captured calls yet. Start the proxy and send traffic through it.</p>';
    renderProxyDetail();
    return;
  }
  const visible = proxyFilteredCaptures();
  if (!visible.length) {
    wrap.innerHTML = '<p class="empty proxy-empty">No captured calls match the current search or filters.</p>';
    renderProxyDetail();
    return;
  }
  const rows = visible.map((capture) => {
    const flags = [];
    if (capture.flags?.mock) flags.push("mock");
    if (capture.flags?.requestEdited) flags.push("req edited");
    if (capture.flags?.responseEdited) flags.push("resp edited");
    if (capture.flags?.aborted) flags.push("aborted");
    if (capture.flags?.timedOut) flags.push("timeout");
    if (capture.binary) flags.push("binary");
    if (capture.truncated) flags.push("cut");
    const status = capture.status ?? (capture.error ? "Error" : "…");
    const statusClass = capture.error || (capture.status && capture.status >= 400)
      ? "bad"
      : capture.status ? "ok" : "muted";
    const active = p.detailId === capture.id ? " active" : "";
    return `<tr class="proxy-row${active}" data-id="${esc(capture.id)}">
      <td><input type="checkbox" class="proxy-row-check" data-id="${esc(capture.id)}" ${p.selected.has(capture.id) ? "checked" : ""} aria-label="Select captured call" title="Select this call" /></td>
      <td><span class="method m-${esc(capture.method)}">${esc(capture.method)}</span></td>
      <td>
        <div class="proxy-url" title="${esc(capture.url)}">${esc(capture.url)}</div>
        ${flags.length ? `<div class="proxy-flags">${flags.map((flag) => `<span>${esc(flag)}</span>`).join("")}</div>` : ""}
      </td>
      <td><span class="proxy-http-status ${statusClass}">${esc(status)}</span></td>
      <td class="proxy-duration">${Number(capture.durationMs) || 0} ms</td>
    </tr>`;
  }).join("");
  wrap.innerHTML = `<table class="proxy-table">
    <thead><tr><th class="proxy-check-col"></th><th>Method</th><th>URL</th><th>Status</th><th>Time</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
  wrap.querySelectorAll(".proxy-row-check").forEach((box) => {
    box.addEventListener("change", () => {
      const id = box.dataset.id;
      if (box.checked) p.selected.add(id);
      else p.selected.delete(id);
      updateProxyButtons();
    });
  });
  wrap.querySelectorAll(".proxy-row").forEach((row) => {
    row.addEventListener("click", (event) => {
      if (event.target.closest("input")) return;
      openProxyDetail(row.dataset.id);
    });
  });
  renderProxyDetail();
}

async function openProxyDetail(id) {
  try {
    state.proxy.detail = await api(`/api/proxy/captures/${id}`);
    state.proxy.detailId = id;
    renderProxyCaptures();
  } catch (err) {
    toast(err.message, true);
  }
}

function renderProxy() {
  if (!proxyModalOpen()) return;
  const p = state.proxy;
  const hostInput = $("#proxyHost");
  const portInput = $("#proxyPort");
  if (hostInput) hostInput.disabled = p.running;
  if (portInput) portInput.disabled = p.running;
  const toggle = $("#proxyToggleBtn");
  if (toggle) {
    toggle.textContent = p.running ? "Stop" : "Start";
    toggle.classList.toggle("primary", !p.running);
    toggle.classList.toggle("ghost", p.running);
  }
  const status = $("#proxyStatus");
  if (status) {
    status.textContent = p.running
      ? `Running on ${p.host}:${p.port}`
      : (p.error ? `Stopped · ${p.error}` : "Stopped");
    status.classList.toggle("running", p.running);
    status.classList.toggle("stopped", !p.running);
    status.title = p.error || "";
  }
  updateProxyClientHint();
  const caNote = $("#proxyCaNote");
  if (caNote) {
    caNote.textContent = p.caReady
      ? "CA ready. Trust it on the client for HTTPS capture."
      : "HTTPS: start the proxy, download the CA certificate, then trust it on the client.";
  }
  const downloadBtn = $("#proxyDownloadCaBtn");
  if (downloadBtn) downloadBtn.disabled = !p.caReady;
  const resetBtn = $("#proxyResetCaBtn");
  if (resetBtn) resetBtn.disabled = p.running;
  updateProxyButtons();
  updateProxyFilterReset();
  renderProxyPending();
  renderProxyCaptures();
}

function startProxyPolling() {
  if (state.proxy.pollTimer) return;
  state.proxy.pollTimer = setInterval(() => {
    refreshProxyStatus({ notify: true });
  }, PROXY_POLL_MS);
}

function stopProxyPolling() {
  if (state.proxy.pollTimer) {
    clearInterval(state.proxy.pollTimer);
    state.proxy.pollTimer = null;
  }
}

async function refreshProxyStatus({ notify = true } = {}) {
  try {
    const status = await api("/api/proxy/status");
    applyProxyStatus(status, { notify });
    if (proxyModalOpen()) renderProxy();
    if (!status.running) stopProxyPolling();
    else if (!state.proxy.pollTimer) startProxyPolling();
  } catch (err) {
    const status = $("#proxyStatus");
    if (status && proxyModalOpen()) {
      status.textContent = `Status check failed: ${err.message}`;
      status.classList.remove("running");
      status.classList.add("stopped");
    }
  }
}

function applyProxyViewLayout() {
  const p = state.proxy;
  const panel = $("#proxyModal");
  if (!panel) return;
  if (isProxyStandalone()) {
    if (panel.parentElement !== document.body) document.body.appendChild(panel);
    panel.hidden = false;
    return;
  }
  const view = p.tabOpen ? p.view : "request";
  const layout = $(".layout");
  const workspace = $(".workspace");
  const requestPane = $(".request-pane");
  const openTabs = $(".open-tabs");
  if (layout) layout.classList.toggle("proxy-open", view === "docked");
  if (workspace) workspace.classList.toggle("proxy-tab-view", view === "proxy");
  panel.hidden = view === "request";
  if (view === "proxy" && requestPane && openTabs) {
    if (panel.parentElement !== requestPane || panel.previousElementSibling !== openTabs) {
      requestPane.insertBefore(panel, openTabs.nextSibling);
    }
  } else if (layout && workspace) {
    if (panel.parentElement !== layout || panel.previousElementSibling !== workspace) {
      layout.appendChild(panel);
    }
  }
  const modeBtn = $("#proxyModeBtn");
  if (modeBtn) {
    const docked = view === "docked";
    modeBtn.textContent = docked ? "Show as tab" : "Show beside request";
    modeBtn.title = docked
      ? "Show Proxy as a tab in this window"
      : "Show Proxy beside the request in this window";
  }
}

function renderProxyView() {
  applyProxyViewLayout();
  if (!isProxyStandalone()) renderTabs();
}

function setProxyView(view) {
  const p = state.proxy;
  if (!p.tabOpen) return;
  p.view = view === "docked" ? "docked" : "proxy";
  p.open = true;
  if (p.view === "proxy") hideOtherToolViews("proxy");
  applyProxyViewLayout();
  renderTabs();
  if (proxyModalOpen()) renderProxy();
}

function closeProxyTab() {
  const p = state.proxy;
  p.tabOpen = false;
  p.open = false;
  p.view = "request";
  stopProxyPolling();
  if (isProxyStandalone()) {
    hideModal("proxyModal");
    window.close();
    setTimeout(() => {
      if (!window.closed) window.location.href = window.location.pathname;
    }, 150);
    return;
  }
  applyProxyViewLayout();
  renderTabs();
}

function openProxyWindow() {
  const url = clearStandaloneParams(new URL(window.location.href));
  url.searchParams.set("proxy", "1");
  const tab = window.open(url.toString(), "_blank");
  if (!tab) {
    toast("The browser blocked the new tab. Allow pop-ups for this site.", true);
    return;
  }
  if (!isProxyStandalone()) closeProxyTab();
}

async function openProxy() {
  const wasOpen = state.proxy.tabOpen;
  state.proxy.tabOpen = true;
  state.proxy.open = true;
  state.proxy.view = "proxy";
  hideOtherToolViews("proxy");
  state.proxy.pendingKey = "";
  state.proxy.pendingDraft = null;
  state.proxy.editorKey = "";
  state.proxy.detailId = null;
  state.proxy.detail = null;
  if (!wasOpen) resetProxyFilters({ render: false });
  renderProxyView();
  try {
    const status = await api("/api/proxy/status");
    applyProxyStatus(status, { notify: false });
    if (status.running) {
      applyProxyConfig(status.config || {});
    } else {
      const saved = loadProxyConfig();
      applyProxyConfig(saved || status.config || {});
    }
    state.proxy.knownPending = new Set(state.proxy.pending.map(proxyPendingKey));
    ensureProxyCollectionName();
    renderProxy();
    if (status.running) startProxyPolling();
    else stopProxyPolling();
  } catch (err) {
    toast(err.message, true);
  }
}

async function toggleProxy() {
  const p = state.proxy;
  if (p.running) {
    try {
      const status = await api("/api/proxy/stop", { method: "POST" });
      applyProxyStatus(status, { notify: false });
      stopProxyPolling();
      renderProxy();
      toast("Proxy stopped. Select calls and save them.");
    } catch (err) {
      toast(err.message, true);
    }
    return;
  }
  const config = proxyFormConfig();
  saveProxyConfigFromInputs();
  if (p.captures.length && !window.confirm("Start a new capture session? Captured calls from the last session will be cleared.")) return;
  try {
    const status = await api("/api/proxy/start", { method: "POST", body: JSON.stringify(config) });
    applyProxyStatus(status, { notify: false });
    applyProxyConfig(status.config || config);
    p.selected.clear();
    p.detailId = null;
    p.detail = null;
    p.pendingKey = "";
    p.pendingDraft = null;
    p.editorKey = "";
    p.knownPending = new Set(p.pending.map(proxyPendingKey));
    resetProxyFilters({ render: false });
    ensureProxyCollectionName();
    renderProxy();
    startProxyPolling();
    toast(`Proxy started on ${status.host}:${status.port}`);
  } catch (err) {
    toast(err.message, true);
    renderProxy();
  }
}

async function syncProxyConfig() {
  saveProxyConfigFromInputs();
  updateProxyClientHint();
  if (!state.proxy.running) return;
  const config = proxyFormConfig();
  try {
    const status = await api("/api/proxy/config", {
      method: "POST",
      body: JSON.stringify({
        mockEnabled: config.mockEnabled,
        mockTarget: config.mockTarget,
        breakRequest: config.breakRequest,
        breakResponse: config.breakResponse,
      }),
    });
    applyProxyStatus(status, { notify: false });
    if (status.config && document.activeElement !== $("#proxyMockTarget")) {
      $("#proxyMockTarget").value = status.config.mockTarget || "";
    }
    renderProxy();
  } catch (err) {
    toast(err.message, true);
    await refreshProxyStatus({ notify: false });
  }
}

function toggleProxySelectAll() {
  const p = state.proxy;
  const visible = proxyFilteredCaptures();
  if (!visible.length) return;
  const all = visible.every((item) => p.selected.has(item.id));
  for (const item of visible) {
    if (all) p.selected.delete(item.id);
    else p.selected.add(item.id);
  }
  updateProxyButtons();
  renderProxyCaptures();
}

async function clearProxyCaptures() {
  if (!state.proxy.captures.length) return;
  if (!window.confirm("Clear all captured calls?")) return;
  try {
    const status = await api("/api/proxy/captures/clear", { method: "POST" });
    state.proxy.selected.clear();
    state.proxy.detailId = null;
    state.proxy.detail = null;
    applyProxyStatus(status, { notify: false });
    renderProxy();
    toast("Captured calls cleared");
  } catch (err) {
    toast(err.message, true);
  }
}

async function downloadProxyCa() {
  if (!state.proxy.caReady) {
    toast("Start the proxy first to create the CA certificate.", true);
    return;
  }
  try {
    const res = await fetch("/api/proxy/ca");
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Could not download the CA certificate");
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "mitmproxy-ca-cert.pem";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    toast(err.message, true);
  }
}

async function resetProxyCa() {
  if (!window.confirm("Reset the CA certificate? Clients must trust the new CA after the next Start.")) return;
  try {
    const status = await api("/api/proxy/ca/reset", { method: "POST" });
    applyProxyStatus(status, { notify: false });
    renderProxy();
    toast("CA certificate reset. Start the proxy to create a new one.");
  } catch (err) {
    toast(err.message, true);
  }
}

async function saveProxyCollection() {
  const p = state.proxy;
  if (p.running) {
    toast("Stop the proxy before saving", true);
    return;
  }
  const name = ($("#proxyCollectionName")?.value || "").trim();
  if (!name) {
    toast("Enter a collection name", true);
    return;
  }
  if (!p.selected.size) {
    toast("Select at least one captured call", true);
    return;
  }
  p.saving = true;
  updateProxyButtons();
  try {
    const result = await api("/api/proxy/save-collection", {
      method: "POST",
      body: JSON.stringify({ name, captureIds: [...p.selected] }),
    });
    p.saving = false;
    p.selected.clear();
    const input = $("#proxyCollectionName");
    if (input) input.value = "";
    await loadCollections();
    await selectCollection(result.id);
    closeModal("proxyModal");
    stopProxyPolling();
    toast(`Saved ${result.requestCount} request${result.requestCount === 1 ? "" : "s"} to "${result.name}"`);
  } catch (err) {
    p.saving = false;
    updateProxyButtons();
    toast(err.message, true);
  }
}

function wireProxy() {
  $("#proxyBtn")?.addEventListener("click", openProxy);
  $("#proxyModeBtn")?.addEventListener("click", () => {
    setProxyView(state.proxy.view === "docked" ? "proxy" : "docked");
  });
  $("#proxyOpenTabBtn")?.addEventListener("click", openProxyWindow);
  $("#proxyCloseBtn")?.addEventListener("click", closeProxyTab);
  $("#proxySearchInput")?.addEventListener("input", (event) => {
    state.proxy.search = event.target.value;
    applyProxyFilters();
  });
  $("#proxyFilterMethod")?.addEventListener("change", (event) => {
    state.proxy.filterMethod = event.target.value;
    applyProxyFilters();
  });
  $("#proxyFilterStatus")?.addEventListener("change", (event) => {
    state.proxy.filterStatus = event.target.value;
    applyProxyFilters();
  });
  $("#proxyFilterFlag")?.addEventListener("change", (event) => {
    state.proxy.filterFlag = event.target.value;
    applyProxyFilters();
  });
  $("#proxyFilterResetBtn")?.addEventListener("click", () => resetProxyFilters());
  $("#proxyToggleBtn")?.addEventListener("click", toggleProxy);
  $("#proxySelectAllBtn")?.addEventListener("click", toggleProxySelectAll);
  $("#proxyClearBtn")?.addEventListener("click", clearProxyCaptures);
  $("#proxySaveBtn")?.addEventListener("click", saveProxyCollection);
  $("#proxyDownloadCaBtn")?.addEventListener("click", downloadProxyCa);
  $("#proxyResetCaBtn")?.addEventListener("click", resetProxyCa);
  $("#proxyHost")?.addEventListener("input", () => { updateProxyClientHint(); saveProxyConfigFromInputs(); });
  $("#proxyPort")?.addEventListener("input", () => { updateProxyClientHint(); saveProxyConfigFromInputs(); });
  $("#proxyMockTarget")?.addEventListener("input", () => { saveProxyConfigFromInputs(); });
  $("#proxyMockTarget")?.addEventListener("change", syncProxyConfig);
  $("#proxyMockEnabled")?.addEventListener("change", syncProxyConfig);
  $("#proxyBreakRequest")?.addEventListener("change", syncProxyConfig);
  $("#proxyBreakResponse")?.addEventListener("change", syncProxyConfig);
}

/* ------------------------------------------------------------------ */
/* Settings                                                           */
/* ------------------------------------------------------------------ */
const SETTINGS_PROVIDER_UI = {
  ollama: { label: "Ollama", modelInput: "", listId: "" },
  llamacpp: { label: "llama.cpp", modelInput: "", listId: "" },
  claude: { label: "Claude", modelInput: "settingClaudeModel", listId: "claudeModelList" },
  gemini: { label: "Gemini", modelInput: "settingGeminiModel", listId: "geminiModelList" },
};

function fillModelDatalist(listId, models) {
  if (!listId) return;
  const list = $("#" + listId);
  if (!list) return;
  list.innerHTML = "";
  for (const model of models || []) {
    const option = document.createElement("option");
    option.value = model;
    list.appendChild(option);
  }
}

function applyFeatureVisibility() {
  for (const def of SETTINGS_FEATURE_DEFS) {
    const hidden = state.settings.features[def.id] === false;
    for (const selector of def.selectors) {
      const el = $(selector);
      if (!el) continue;
      el.classList.toggle("feature-hidden", hidden);
      if (hidden) el.setAttribute("aria-hidden", "true");
      else el.removeAttribute("aria-hidden");
    }
  }
}

function renderSettingsFeatureList() {
  const host = $("#settingsFeatureList");
  if (!host) return;
  host.innerHTML = "";
  for (const def of SETTINGS_FEATURE_DEFS) {
    const label = document.createElement("label");
    label.className = "setting-check settings-feature";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = state.settings.features[def.id] !== false;
    input.addEventListener("change", () => {
      state.settings.features[def.id] = input.checked;
      saveSettings();
      applyFeatureVisibility();
      renderChatVisibility();
      renderChatModels();
    });
    const span = document.createElement("span");
    span.textContent = def.label;
    label.append(input, span);
    host.appendChild(label);
  }
}

function updateSettingsStatus(provider, message = "") {
  const el = $("#" + provider + "Status");
  if (!el) return;
  if (message) {
    el.textContent = message;
    el.dataset.state = "busy";
    return;
  }
  const cfg = state.settings.llm[provider];
  el.textContent = cfg.connected ? `Connected${cfg.model ? " · " + cfg.model : ""}` : "Not connected";
  el.dataset.state = cfg.connected ? "ok" : "";
}

function ipPortFromBaseUrl(url) {
  return String(url || "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
}

function baseUrlFromIpPort(value, fallback) {
  const raw = String(value || "").trim().replace(/\/+$/, "");
  if (!raw) return fallback;
  return /^https?:\/\//i.test(raw) ? raw : "http://" + raw;
}

function renderSettingsLlmVisibility() {
  const ui = state.settings.llmUi;
  const source = ui.source === "local" ? "local" : "cloud";
  const cloudPanel = $("#settingsCloudPanel");
  const localPanel = $("#settingsLocalPanel");
  if (cloudPanel) cloudPanel.hidden = source !== "cloud";
  if (localPanel) localPanel.hidden = source !== "local";
  const cloudField = $("#settingCloudProviderField");
  const localField = $("#settingLocalProviderField");
  if (cloudField) cloudField.hidden = source !== "cloud";
  if (localField) localField.hidden = source !== "local";
  for (const block of $$("[data-cloud-provider]")) {
    block.hidden = source !== "cloud" || block.dataset.cloudProvider !== ui.cloudProvider;
  }
  for (const block of $$("[data-local-provider]")) {
    block.hidden = source !== "local" || block.dataset.localProvider !== ui.localProvider;
  }
  const serverMode = ui.localMode === "server";
  for (const el of $$(".local-connect-only")) el.hidden = serverMode;
  for (const el of $$(".local-server-only")) el.hidden = !serverMode;
}

function readSettingsInputs() {
  const llm = state.settings.llm;
  const value = (id, fallback = "") => {
    const el = $("#" + id);
    return el ? el.value.trim() : fallback;
  };
  llm.ollama.baseUrl = baseUrlFromIpPort(value("settingOllamaUrl", ""), "http://127.0.0.1:11434");
  llm.ollama.cliCommand = value("settingOllamaCli", llm.ollama.cliCommand) || "ollama serve";
  llm.llamacpp.baseUrl = baseUrlFromIpPort(value("settingLlamacppUrl", ""), "http://127.0.0.1:8080");
  llm.llamacpp.cliCommand = value("settingLlamacppCli", llm.llamacpp.cliCommand) || "llama-server -m /models/model.gguf";
  llm.claude.apiKey = value("settingClaudeKey", llm.claude.apiKey);
  llm.claude.model = value("settingClaudeModel", llm.claude.model);
  llm.claude.baseUrl = value("settingClaudeUrl", llm.claude.baseUrl) || "https://api.anthropic.com";
  llm.gemini.apiKey = value("settingGeminiKey", llm.gemini.apiKey);
  llm.gemini.model = value("settingGeminiModel", llm.gemini.model);
  llm.gemini.baseUrl = value("settingGeminiUrl", llm.gemini.baseUrl) || "https://generativelanguage.googleapis.com";
}

function renderSettingsModal() {
  const defaults = state.settings.defaults;
  const tabSelect = $("#settingResponseTab");
  if (tabSelect) tabSelect.value = defaults.responseTab;
  const viewSelect = $("#settingResponseView");
  if (viewSelect) viewSelect.value = defaults.responseView;
  const sideSelect = $("#settingResponseSide");
  if (sideSelect) sideSelect.value = defaults.responseSide;
  const anim = state.settings.animation;
  const setAnimValue = (id, val) => {
    const el = $("#" + id);
    if (el) el.value = String(val);
  };
  setAnimValue("settingAnimStepDelay", anim.stepDelay);
  setAnimValue("settingAnimReplayDelay", anim.replayDelay);
  setAnimValue("settingAnimRepeatDelay", anim.repeatDelay);
  setAnimValue("settingAnimPlayMode", anim.playMode);
  setAnimValue("settingAnimFlowSpeed", anim.flowSpeed);
  setAnimValue("settingAnimBoxSpeed", anim.boxSpeed);
  setAnimValue("settingAnimActiveColor", anim.activeColor);
  setAnimValue("settingAnimDoneColor", anim.doneColor);
  setAnimValue("settingAnimBoxColor", anim.boxColor);
  for (const key of ["line", "box", "text"]) {
    const id = "settingAnim" + key.charAt(0).toUpperCase() + key.slice(1);
    const el = $("#" + id);
    if (el) el.checked = Boolean(anim[key]);
  }
  const ui = state.settings.llmUi;
  const setSelect = (id, val) => { const el = $("#" + id); if (el) el.value = val; };
  setSelect("settingLlmSource", ui.source);
  setSelect("settingCloudProvider", ui.cloudProvider);
  setSelect("settingLocalProvider", ui.localProvider);
  setSelect("settingLocalMode", ui.localMode);
  renderSettingsFeatureList();
  const llm = state.settings.llm;
  const setValue = (id, val) => { const el = $("#" + id); if (el) el.value = val || ""; };
  setValue("settingOllamaUrl", ipPortFromBaseUrl(llm.ollama.baseUrl));
  setValue("settingOllamaCli", llm.ollama.cliCommand);
  setValue("settingLlamacppUrl", ipPortFromBaseUrl(llm.llamacpp.baseUrl));
  setValue("settingLlamacppCli", llm.llamacpp.cliCommand);
  setValue("settingClaudeKey", llm.claude.apiKey);
  setValue("settingClaudeModel", llm.claude.model);
  setValue("settingClaudeUrl", llm.claude.baseUrl);
  setValue("settingGeminiKey", llm.gemini.apiKey);
  setValue("settingGeminiModel", llm.gemini.model);
  setValue("settingGeminiUrl", llm.gemini.baseUrl);
  for (const provider of Object.keys(SETTINGS_PROVIDER_UI)) {
    fillModelDatalist(SETTINGS_PROVIDER_UI[provider].listId, llm[provider].models);
    updateSettingsStatus(provider);
  }
  renderSettingsLlmVisibility();
}

function openSettings() {
  renderSettingsModal();
  showModal("settingsModal");
}

async function connectSettingsProvider(provider) {
  readSettingsInputs();
  const cfg = state.settings.llm[provider];
  const btn = $("#" + provider + "ConnectBtn");
  if (btn) btn.disabled = true;
  updateSettingsStatus(provider, "Connecting…");
  try {
    const data = await api("/api/llm/connect", {
      method: "POST",
      body: JSON.stringify({
        provider,
        baseUrl: cfg.baseUrl,
        apiKey: cfg.apiKey || "",
        model: cfg.model || "",
        allowPrivateNetwork: privateNetworkTargetsAllowed(),
      }),
    });
    cfg.connected = true;
    cfg.models = Array.isArray(data.models) ? data.models.map(String) : [];
    if (!cfg.model && cfg.models.length) cfg.model = cfg.models[0];
    if (provider === "llamacpp" && !cfg.model) cfg.model = "local";
    const ui = SETTINGS_PROVIDER_UI[provider];
    const modelInput = ui && ui.modelInput ? $("#" + ui.modelInput) : null;
    if (modelInput) modelInput.value = cfg.model || "";
    fillModelDatalist(ui?.listId, cfg.models);
    saveSettings();
    updateSettingsStatus(provider);
    renderChatModels();
    if (provider === "llamacpp") await refreshLlamacppCacheModels();
    toast(data.message || `${ui?.label || provider} connected`);
    return true;
  } catch (err) {
    cfg.connected = false;
    saveSettings();
    updateSettingsStatus(provider);
    renderChatModels();
    toast(err.message, true);
    return false;
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function startSettingsLocalServer(provider) {
  readSettingsInputs();
  const cfg = state.settings.llm[provider];
  const btn = $("#" + provider + "StartBtn");
  if (btn) btn.disabled = true;
  updateSettingsStatus(provider, "Starting…");
  try {
    const data = await api("/api/llm/local/start", {
      method: "POST",
      body: JSON.stringify({
        provider,
        baseUrl: cfg.baseUrl,
        cliCommand: cfg.cliCommand || "",
      }),
    });
    toast(data.message || "Server started");
    await connectSettingsProvider(provider);
  } catch (err) {
    cfg.connected = false;
    saveSettings();
    updateSettingsStatus(provider);
    renderChatModels();
    toast(err.message, true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function stopSettingsLocalServer(provider) {
  readSettingsInputs();
  const cfg = state.settings.llm[provider];
  const btn = $("#" + provider + "StopBtn");
  if (btn) btn.disabled = true;
  try {
    const data = await api("/api/llm/local/stop", {
      method: "POST",
      body: JSON.stringify({ provider }),
    });
    cfg.connected = false;
    saveSettings();
    updateSettingsStatus(provider);
    renderChatModels();
    toast(data.message || "Server stopped");
  } catch (err) {
    updateSettingsStatus(provider);
    toast(err.message, true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* ------------------------------------------------------------------ */
/* Chat (shown when no request is open)                               */
/* ------------------------------------------------------------------ */
let llamacppCacheFetch = null;

async function refreshLlamacppCacheModels() {
  const cfg = state.settings.llm.llamacpp;
  const cliCommand = cfg.cliCommand || "llama serve";
  if (llamacppCacheFetch === cliCommand) return;
  llamacppCacheFetch = cliCommand;
  try {
    const data = await api("/api/llm/local/models", {
      method: "POST",
      body: JSON.stringify({ provider: "llamacpp", cliCommand }),
    });
    const models = Array.isArray(data.models) ? data.models.map(String).filter(Boolean) : [];
    if (models.length) {
      cfg.models = [...new Set([...models, ...(cfg.models || [])])];
      if (!cfg.model) cfg.model = models[0];
      saveSettings();
      updateSettingsStatus("llamacpp");
      renderChatModels();
    }
  } catch {
    llamacppCacheFetch = null;
  }
}

function availableChatModels() {
  const llm = state.settings.llm;
  const out = [];
  const add = (provider, label, cfg, apiKey) => {
    if (!cfg.connected) return;
    let models = Array.isArray(cfg.models) ? cfg.models.filter((m) => m) : [];
    if (!models.length && cfg.model) models = [cfg.model];
    if (!models.length && provider === "llamacpp") models = ["local"];
    for (const model of models) {
      out.push({ provider, model, baseUrl: cfg.baseUrl, apiKey, label: `${label} · ${model}` });
    }
  };
  add("ollama", "Ollama", llm.ollama, "");
  add("llamacpp", "llama.cpp", llm.llamacpp, "");
  add("claude", "Claude", llm.claude, llm.claude.apiKey);
  add("gemini", "Gemini", llm.gemini, llm.gemini.apiKey);
  return out;
}

function chatOptionValue(item) {
  return `${item.provider}|${item.model}`;
}

function setChatStatus(text) {
  const el = $("#chatStatus");
  if (el) el.textContent = text || "";
}

function updateChatButtons() {
  const send = $("#chatSendBtn");
  const stop = $("#chatStopBtn");
  const clear = $("#chatClearBtn");
  const select = $("#chatModelSelect");
  if (send) {
    send.hidden = state.chat.running;
    send.disabled = state.chat.running || !select || !select.value;
  }
  if (stop) stop.hidden = !state.chat.running;
  if (clear) clear.disabled = !state.chat.running && !state.chat.messages.length;
}

function renderChatModels() {
  const select = $("#chatModelSelect");
  if (!select) return;
  const options = availableChatModels();
  const previous = select.value;
  select.innerHTML = "";
  if (!options.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "No connected LLM";
    select.appendChild(option);
  }
  for (const item of options) {
    const option = document.createElement("option");
    option.value = chatOptionValue(item);
    option.textContent = item.label;
    select.appendChild(option);
  }
  if (options.some((item) => chatOptionValue(item) === previous)) select.value = previous;
  updateChatButtons();
}

function renderChatMessages() {
  const host = $("#chatMessages");
  if (!host) return;
  host.innerHTML = "";
  if (!state.chat.messages.length) {
    const p = document.createElement("p");
    p.className = "empty";
    p.textContent = "Write a prompt below and press Send. Connect an LLM in Settings first.";
    host.appendChild(p);
    return;
  }
  for (const msg of state.chat.messages) {
    const row = document.createElement("div");
    row.className = "chat-msg chat-msg-" + msg.role + (msg.error ? " chat-msg-error" : "") + (msg.stopped ? " chat-msg-stopped" : "");
    const role = document.createElement("span");
    role.className = "chat-role";
    role.textContent = msg.role === "user" ? "You" : (msg.label || "LLM");
    const text = document.createElement("div");
    text.className = "chat-text";
    text.textContent = msg.pending ? "Thinking…" : msg.content;
    row.append(role, text);
    host.appendChild(row);
  }
  host.scrollTop = host.scrollHeight;
}

function activeToolTabOpen() {
  return (state.proxy.tabOpen && state.proxy.view === "proxy")
    || (state.testData.tabOpen && state.testData.view === "tab")
    || (state.flow.tabOpen && state.flow.view === "tab")
    || (state.testMatrix.tabOpen && state.testMatrix.view === "tab");
}

function renderChatVisibility() {
  const pane = $("#chatPane");
  if (!pane) return;
  const enabled = state.settings.features.chat !== false;
  const show = enabled && !state.tabs.length && !activeToolTabOpen();
  const workspace = $(".workspace");
  if (workspace) workspace.classList.toggle("chat-view", show);
  pane.hidden = !show;
  pane.classList.toggle("feature-hidden", !enabled);
  if (show) {
    renderChatModels();
    renderChatMessages();
    if (state.settings.llm.llamacpp.connected) refreshLlamacppCacheModels();
  }
}

async function sendChat() {
  if (state.chat.running) return;
  const promptEl = $("#chatPrompt");
  const select = $("#chatModelSelect");
  if (!promptEl || !select) return;
  const text = promptEl.value.trim();
  if (!text) {
    toast("Write a prompt first", true);
    return;
  }
  const picked = availableChatModels().find((item) => chatOptionValue(item) === select.value);
  if (!picked) {
    toast("Connect an LLM in Settings first", true);
    openSettings();
    return;
  }
  const history = state.chat.messages
    .filter((msg) => (msg.role === "user" || msg.role === "assistant") && !msg.error && !msg.pending && !msg.stopped && msg.content.trim())
    .map((msg) => ({ role: msg.role, content: msg.content }));
  state.chat.messages.push({ role: "user", content: text });
  const assistant = {
    role: "assistant", content: "", pending: true, label: picked.label,
    provider: picked.provider, model: picked.model,
  };
  state.chat.messages.push(assistant);
  promptEl.value = "";
  state.chat.running = true;
  state.chat.controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  setChatStatus(`Running ${picked.label}…`);
  renderChatMessages();
  updateChatButtons();
  const messages = [...history, { role: "user", content: text }];
  try {
    const data = await api("/api/llm/chat", {
      method: "POST",
      signal: state.chat.controller?.signal,
      body: JSON.stringify({
        provider: picked.provider,
        model: picked.model,
        baseUrl: picked.baseUrl,
        apiKey: picked.apiKey || "",
        messages,
        timeoutSeconds: 300,
        allowPrivateNetwork: privateNetworkTargetsAllowed(),
      }),
    });
    assistant.content = data.text || "(empty reply)";
    assistant.pending = false;
    setChatStatus("Done");
  } catch (err) {
    assistant.pending = false;
    if (err && err.name === "AbortError") {
      assistant.content = "Stopped.";
      assistant.stopped = true;
      setChatStatus("Stopped");
    } else {
      assistant.content = err?.message || "LLM request failed";
      assistant.error = true;
      setChatStatus("Error");
    }
  } finally {
    state.chat.running = false;
    state.chat.controller = null;
    renderChatMessages();
    updateChatButtons();
  }
}

function stopChat() {
  if (state.chat.controller) state.chat.controller.abort();
}

function clearChat() {
  if (state.chat.running) stopChat();
  state.chat.messages = [];
  setChatStatus("");
  renderChatMessages();
  updateChatButtons();
}

function wireSettings() {
  $("#settingsBtn")?.addEventListener("click", openSettings);
  $("#chatSettingsBtn")?.addEventListener("click", openSettings);
  $("#settingResponseTab")?.addEventListener("change", (event) => {
    state.settings.defaults.responseTab = event.target.value;
    saveSettings();
  });
  $("#settingResponseView")?.addEventListener("change", (event) => {
    state.settings.defaults.responseView = event.target.value;
    saveSettings();
  });
  $("#settingResponseSide")?.addEventListener("change", (event) => {
    const side = event.target.value === "right" ? "right" : "bottom";
    state.settings.defaults.responseSide = side;
    saveSettings();
    applyResponseSide(side);
    try { localStorage.setItem("mp-response-side", side); } catch { /* storage unavailable */ }
  });
  const animNumberFields = [
    ["settingAnimStepDelay", "stepDelay", 100, 10000, true],
    ["settingAnimReplayDelay", "replayDelay", 50, 5000, true],
    ["settingAnimRepeatDelay", "repeatDelay", 0, 10000, true],
    ["settingAnimFlowSpeed", "flowSpeed", 0.1, 5, false],
    ["settingAnimBoxSpeed", "boxSpeed", 0.3, 8, false],
  ];
  for (const [id, key, min, max, round] of animNumberFields) {
    const el = $("#" + id);
    if (!el) continue;
    el.addEventListener("input", () => {
      const num = Number(el.value);
      if (!Number.isFinite(num)) return;
      const clamped = Math.min(max, Math.max(min, num));
      state.settings.animation[key] = round ? Math.round(clamped) : clamped;
      saveSettings();
      onMermaidAnimationSettingsChanged();
    });
    el.addEventListener("change", () => {
      el.value = String(state.settings.animation[key]);
    });
  }
  $("#settingAnimPlayMode")?.addEventListener("change", (event) => {
    state.settings.animation.playMode = event.target.value === "once" ? "once" : "loop";
    saveSettings();
    onMermaidAnimationSettingsChanged();
  });
  for (const [id, key] of [["settingAnimActiveColor", "activeColor"], ["settingAnimDoneColor", "doneColor"], ["settingAnimBoxColor", "boxColor"]]) {
    $("#" + id)?.addEventListener("input", (event) => {
      if (!/^#[0-9a-f]{6}$/i.test(event.target.value)) return;
      state.settings.animation[key] = event.target.value;
      saveSettings();
      onMermaidAnimationSettingsChanged();
    });
  }
  for (const [id, key] of [["settingAnimLine", "line"], ["settingAnimBox", "box"], ["settingAnimText", "text"]]) {
    $("#" + id)?.addEventListener("change", (event) => {
      state.settings.animation[key] = Boolean(event.target.checked);
      saveSettings();
      onMermaidAnimationSettingsChanged();
    });
  }
  $("#settingLlmSource")?.addEventListener("change", (event) => {
    readSettingsInputs();
    state.settings.llmUi.source = event.target.value === "local" ? "local" : "cloud";
    saveSettings();
    renderSettingsLlmVisibility();
  });
  $("#settingCloudProvider")?.addEventListener("change", (event) => {
    readSettingsInputs();
    state.settings.llmUi.cloudProvider = event.target.value === "gemini" ? "gemini" : "claude";
    saveSettings();
    renderSettingsLlmVisibility();
  });
  $("#settingLocalProvider")?.addEventListener("change", (event) => {
    readSettingsInputs();
    state.settings.llmUi.localProvider = event.target.value === "llamacpp" ? "llamacpp" : "ollama";
    saveSettings();
    renderSettingsLlmVisibility();
  });
  $("#settingLocalMode")?.addEventListener("change", (event) => {
    readSettingsInputs();
    state.settings.llmUi.localMode = event.target.value === "server" ? "server" : "connect";
    saveSettings();
    renderSettingsLlmVisibility();
  });
  for (const id of [
    "settingOllamaUrl", "settingOllamaCli",
    "settingLlamacppUrl", "settingLlamacppCli",
    "settingClaudeKey", "settingClaudeModel", "settingClaudeUrl",
    "settingGeminiKey", "settingGeminiModel", "settingGeminiUrl",
  ]) {
    $("#" + id)?.addEventListener("input", () => {
      readSettingsInputs();
      if (id === "settingLlamacppCli") llamacppCacheFetch = null;
      saveSettings();
      renderChatModels();
    });
  }
  for (const provider of Object.keys(SETTINGS_PROVIDER_UI)) {
    $("#" + provider + "ConnectBtn")?.addEventListener("click", () => connectSettingsProvider(provider));
  }
  for (const provider of ["ollama", "llamacpp"]) {
    $("#" + provider + "StartBtn")?.addEventListener("click", () => startSettingsLocalServer(provider));
    $("#" + provider + "StopBtn")?.addEventListener("click", () => stopSettingsLocalServer(provider));
  }
}

function wireChat() {
  $("#chatSendBtn")?.addEventListener("click", sendChat);
  $("#chatStopBtn")?.addEventListener("click", stopChat);
  $("#chatClearBtn")?.addEventListener("click", clearChat);
  $("#chatModelSelect")?.addEventListener("change", updateChatButtons);
  $("#chatPrompt")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      sendChat();
    }
  });
}

/* ------------------------------------------------------------------ */
/* Wiring                                                             */
/* ------------------------------------------------------------------ */
function wireTabs() {
  $$("#requestTabs .tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      exitEditorFullscreen();
      $$("#requestTabs .tab").forEach((other) => other.classList.toggle("active", other === tab));
      $$(".tab-panel").forEach((panel) => panel.classList.toggle("active", panel.dataset.panel === tab.dataset.tab));
    });
  });

  $$("#responseTabs .tab").forEach((tab) => {
    tab.addEventListener("click", () => activateResponseTab(tab.dataset.rtab));
  });
}

function wireResponseTools() {
  $("#respPrettyBtn").addEventListener("click", () => {
    state.responseRaw = false;
    renderResponseBody();
  });
  $("#respRawBtn").addEventListener("click", () => {
    state.responseRaw = true;
    renderResponseBody();
  });
  $("#respSearch").addEventListener("input", () => {
    state.responseSearch = $("#respSearch").value;
    state.responseMatchIndex = 0;
    renderResponseBody();
  });
  $("#respSearch").addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    stepResponseMatch(event.shiftKey ? -1 : 1);
  });
  $("#respPrevBtn").addEventListener("click", () => stepResponseMatch(-1));
  $("#respNextBtn").addEventListener("click", () => stepResponseMatch(1));
  $("#respCopyBtn").addEventListener("click", copyResponseBody);
  $("#respSaveBtn").addEventListener("click", saveResponseBody);
}

function wireEditor() {
  $("#saveExampleBtn").addEventListener("click", saveExampleFromResponse);
  $("#diffResponseBtn").addEventListener("click", openDiff);
  $("#diffLeftSelect").addEventListener("change", () => { syncDiffManualFields(); renderDiff(); });
  $("#diffRightSelect").addEventListener("change", () => { syncDiffManualFields(); renderDiff(); });
  $("#diffLeftManual").addEventListener("input", (event) => {
    state.diffManualLeft = event.target.value;
    renderDiff();
  });
  $("#diffRightManual").addEventListener("input", (event) => {
    state.diffManualRight = event.target.value;
    renderDiff();
  });
  $("#diffSwapBtn").addEventListener("click", swapDiff);
  $("#diffLeftRunBtn").addEventListener("click", () => runDiffLive("left"));
  $("#diffRightRunBtn").addEventListener("click", () => runDiffLive("right"));
  $("#diffLeftRequestSelect").addEventListener("change", (event) => changeDiffRequest("left", event));
  $("#diffRightRequestSelect").addEventListener("change", (event) => changeDiffRequest("right", event));
  $("#addScopeVarBtn").addEventListener("click", () => {
    addScopeVarRow();
    const rows = $$("#scopeVarRows .scope-var-row");
    rows[rows.length - 1]?.querySelector(".e-key")?.focus();
  });
  $("#reqTimeout").addEventListener("input", () => {
    if (!state.selected) return;
    const value = Number($("#reqTimeout").value);
    if (!Number.isFinite(value) || value < 100 || value > 300000) return;
    writeRequestSettings({ timeoutMs: Math.round(value) });
  });
  $("#reqTimeout").addEventListener("change", () => {
    if (!state.selected) return;
    const value = Number($("#reqTimeout").value);
    if (!Number.isFinite(value) || value < 100 || value > 300000) {
      toast("Timeout must be from 100 to 300000 ms", true);
      renderRequestSettings(state.selected);
      return;
    }
    writeRequestSettings({ timeoutMs: Math.round(value) });
    renderRequestSettings(state.selected);
  });
  $("#reqFollowRedirects").addEventListener("change", () => {
    writeRequestSettings({ followRedirects: $("#reqFollowRedirects").checked });
  });
  $("#reqVerifySsl").addEventListener("change", () => {
    writeRequestSettings({ verifySsl: $("#reqVerifySsl").checked });
  });
  $("#reqSendCookies").addEventListener("change", () => {
    writeRequestSettings({ sendCookies: $("#reqSendCookies").checked });
  });
  $("#reqAllowPrivateNetwork").addEventListener("change", () => {
    savePrivateNetworkTargetsAllowed($("#reqAllowPrivateNetwork").checked);
  });
  $("#reqDatasetSelect")?.addEventListener("change", (event) => {
    writeRequestDataset(event.target.value);
  });
  $("#refreshCookiesBtn").addEventListener("click", () => loadCookies());
  $("#clearCookiesBtn").addEventListener("click", clearCookies);
  $("#codeLang").addEventListener("change", () => {
    const value = $("#codeLang").value;
    state.codeLang = CODE_LANGS.has(value) ? value : "curl";
    try { localStorage.setItem("mp-code-lang", state.codeLang); } catch { /* storage unavailable */ }
    renderCurl();
  });
  $("#methodSelect").addEventListener("change", () => {
    if (!state.selected) return;
    state.selected.request.method = $("#methodSelect").value;
    markDirty();
  });

  $("#urlInput").addEventListener("input", () => {
    syncUrlHighlight();
    if (!state.selected) return;
    const value = $("#urlInput").value;
    if (typeof state.selected.request.url === "object" && state.selected.request.url) {
      state.selected.request.url.raw = value;
      state.selected.request.url.query = parseQueryParams(value).map((param) => ({ key: param.key, value: param.value }));
    } else {
      state.selected.request.url = value;
    }
    renderParamsRows();
    markDirty();
  });

  $("#bodyInput").addEventListener("input", () => {
    syncBodyHighlight();
    writeBodyValue($("#bodyInput").value);
  });

  $("#bodyInput").addEventListener("scroll", () => {
    const input = $("#bodyInput");
    const highlight = $("#bodyHighlight");
    if (highlight) {
      highlight.scrollTop = input.scrollTop;
      highlight.scrollLeft = input.scrollLeft;
    }
    syncGutter("#bodyGutter", input.value, input.scrollTop);
  });

  $("#urlInput").addEventListener("scroll", () => {
    const highlight = $("#urlHighlight");
    if (highlight) highlight.scrollLeft = $("#urlInput").scrollLeft;
  });

  $("#testsInput").addEventListener("input", () => {
    syncTestsHighlight();
    if (!state.selected) return;
    setScript(state.selected, "test", $("#testsInput").value);
    markDirty();
  });

  $("#testsInput").addEventListener("scroll", syncTestsHighlight);

  $("#preInput").addEventListener("input", () => {
    syncPreHighlight();
    if (!state.selected) return;
    setScript(state.selected, "prerequest", $("#preInput").value);
    markDirty();
  });

  $("#preInput").addEventListener("scroll", syncPreHighlight);

  $("#addHeaderBtn").addEventListener("click", () => addHeaderRow());

  $("#addParamBtn").addEventListener("click", () => {
    addParamRow();
    const rows = $$("#paramsRows .param-row");
    rows[rows.length - 1]?.querySelector(".h-key")?.focus();
  });

  $("#bodyType").addEventListener("change", () => {
    if (!state.selected) return;
    const mode = $("#bodyType").value;
    if (mode === "none") {
      state.selected.request.body = { ...(state.selected.request.body || {}), mode: "none" };
      renderBodyEditor(state.selected.request.body);
    } else {
      ensureBody(state.selected, mode);
      renderBodyEditor(state.selected.request.body);
    }
    markDirty();
  });

  $("#bodyRawLang").addEventListener("change", () => {
    if (!state.selected) return;
    setRawLanguage(state.selected, $("#bodyRawLang").value);
    markDirty();
  });

  $("#addUrlencodedBtn").addEventListener("click", () => {
    if (!state.selected) return;
    ensureBody(state.selected, "urlencoded");
    addBodyFieldRow("urlencoded", {});
    syncBodyFields("urlencoded");
    const rows = $$("#urlencodedRows .body-field-row");
    rows[rows.length - 1]?.querySelector(".bf-key")?.focus();
  });

  $("#addFormdataBtn").addEventListener("click", () => {
    if (!state.selected) return;
    ensureBody(state.selected, "formdata");
    addBodyFieldRow("formdata", {});
    syncBodyFields("formdata");
    const rows = $$("#formdataRows .body-field-row");
    rows[rows.length - 1]?.querySelector(".bf-key")?.focus();
  });

  $("#bodyFileChooseBtn").addEventListener("click", () => $("#bodyFileInput").click());
  $("#bodyFileInput").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file || !state.selected) return;
    try {
      const data = await readFileBase64(file);
      const body = ensureBody(state.selected, "file");
      body.file = { src: file.name, fileName: file.name, contentType: file.type || "", data };
      renderBinaryFileField(body.file);
      markDirty();
    } catch (err) {
      toast(err.message || "File read failed", true);
    }
  });
  $("#bodyFileClearBtn").addEventListener("click", () => {
    if (!state.selected) return;
    const body = ensureBody(state.selected, "file");
    body.file = {};
    renderBinaryFileField(body.file);
    markDirty();
  });

  $("#scopeAuthType").addEventListener("change", () => {
    const draft = state.scopeDraft;
    if (!draft) return;
    const type = $("#scopeAuthType").value;
    if (type === "none") {
      draft.auth = { type: "noauth" };
    } else {
      if (!draft.auth || !AUTH_TYPES.has(draft.auth.type)) draft.auth = {};
      draft.auth.type = type;
      if (!Array.isArray(draft.auth[type])) draft.auth[type] = [];
    }
    renderScopeAuthFields();
  });

  $("#saveScopeBtn").addEventListener("click", saveScopeSettings);

  $("#authType").addEventListener("change", () => {
    const item = state.selected;
    if (!item) return;
    const type = $("#authType").value;
    item.request = item.request || {};
    if (type === "inherit") {
      if (item.request.auth) delete item.request.auth;
    } else if (type === "none") {
      if (item.request.auth) item.request.auth.type = "noauth";
      else item.request.auth = { type: "noauth" };
    } else {
      const auth = item.request.auth = item.request.auth || {};
      auth.type = type;
      if (!Array.isArray(auth[type])) auth[type] = [];
    }
    renderAuthEditor(item);
    markDirty();
  });
}

function currentTheme() {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const btn = $("#themeToggleBtn");
  if (btn) {
    btn.textContent = theme === "light" ? "Dark" : "Light";
    btn.title = theme === "light" ? "Switch to dark mode" : "Switch to light mode";
  }
}

function currentResponseSide() {
  return document.body.dataset.responseSide === "right" ? "right" : "bottom";
}

/* Place the response pane at the bottom (default) or on the right side. */
function applyResponseSide(side) {
  const workspace = $(".workspace");
  if (workspace) workspace.classList.toggle("split-right", side === "right");
  document.body.dataset.responseSide = side;
  const btn = $("#responseLayoutBtn");
  if (btn) {
    const label = side === "right" ? "Bottom" : "Right";
    const title = side === "right" ? "Move the response to the bottom" : "Move the response to the right side";
    btn.textContent = label;
    btn.title = title;
    btn.setAttribute("aria-label", title);
  }
  updateWorkspaceResizer();
}

function wireResponseSide() {
  const savedSide = state.settings?.defaults?.responseSide === "right" ? "right" : "bottom";
  applyResponseSide(savedSide);
  const btn = $("#responseLayoutBtn");
  if (!btn) return;
  btn.addEventListener("click", () => {
    const next = currentResponseSide() === "right" ? "bottom" : "right";
    applyResponseSide(next);
    if (state.settings?.defaults) state.settings.defaults.responseSide = next;
    saveSettings();
    const select = $("#settingResponseSide");
    if (select) select.value = next;
    try { localStorage.setItem("mp-response-side", next); } catch { /* storage unavailable */ }
  });
}

/* Drag handle between the request and response panes. */
const WORKSPACE_HANDLE_PX = 8;
const WORKSPACE_MIN_PANE_PX = 150;
const WORKSPACE_SPLIT_MIN = 20;
const WORKSPACE_SPLIT_MAX = 80;
const WORKSPACE_SPLIT_DEFAULTS = { bottom: 45, right: 55 };
const WORKSPACE_SPLIT_KEYS = { bottom: "mp-request-height", right: "mp-request-width" };

function workspaceEffectiveSplit() {
  return currentResponseSide() === "right" && window.innerWidth > 860 ? "right" : "bottom";
}

function clampWorkspaceSplit(value, mode) {
  const fallback = WORKSPACE_SPLIT_DEFAULTS[mode] || 45;
  if (value === null || value === undefined || value === "") return fallback;
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(WORKSPACE_SPLIT_MIN, Math.min(WORKSPACE_SPLIT_MAX, Math.round(num * 10) / 10));
}

function readWorkspaceSplit(mode) {
  try {
    return clampWorkspaceSplit(localStorage.getItem(WORKSPACE_SPLIT_KEYS[mode]), mode);
  } catch { /* storage unavailable */
    return WORKSPACE_SPLIT_DEFAULTS[mode];
  }
}

function applyWorkspaceSplit(mode, value) {
  const workspace = $(".workspace");
  const clamped = clampWorkspaceSplit(value, mode);
  if (workspace) workspace.style.setProperty(mode === "right" ? "--request-width" : "--request-height", `${clamped}%`);
  updateWorkspaceResizer();
  return clamped;
}

function updateWorkspaceResizer() {
  const workspace = $(".workspace");
  const resizer = $("#workspaceResizer");
  if (!workspace || !resizer) return;
  const mode = workspaceEffectiveSplit();
  const variable = mode === "right" ? "--request-width" : "--request-height";
  const value = parseFloat(workspace.style.getPropertyValue(variable)) || WORKSPACE_SPLIT_DEFAULTS[mode];
  resizer.setAttribute("aria-orientation", mode === "right" ? "vertical" : "horizontal");
  resizer.setAttribute("aria-valuemin", String(WORKSPACE_SPLIT_MIN));
  resizer.setAttribute("aria-valuemax", String(WORKSPACE_SPLIT_MAX));
  resizer.setAttribute("aria-valuenow", String(value));
  resizer.title = "Drag to resize the request and response panes. Double-click to reset.";
}

function wireWorkspaceResize() {
  const workspace = $(".workspace");
  const resizer = $("#workspaceResizer");
  if (!workspace || !resizer) return;
  applyWorkspaceSplit("bottom", readWorkspaceSplit("bottom"));
  applyWorkspaceSplit("right", readWorkspaceSplit("right"));

  const save = (mode, value) => {
    try { localStorage.setItem(WORKSPACE_SPLIT_KEYS[mode], String(value)); } catch { /* storage unavailable */ }
  };
  let dragging = false;
  let dragMode = "bottom";
  const start = (event) => {
    if (event.button && event.button !== 0) return;
    dragMode = workspaceEffectiveSplit();
    dragging = true;
    event.preventDefault();
    resizer.classList.add("dragging");
    document.body.classList.add("workspace-resizing");
    document.body.style.cursor = dragMode === "right" ? "col-resize" : "row-resize";
    try { resizer.setPointerCapture(event.pointerId); } catch { /* pointer capture unavailable */ }
  };
  const move = (event) => {
    if (!dragging) return;
    const rect = workspace.getBoundingClientRect();
    const isWidth = dragMode === "right";
    const total = isWidth ? rect.width : rect.height;
    if (total <= 0) return;
    const min = Math.min(WORKSPACE_MIN_PANE_PX, total * 0.25);
    const max = Math.max(min, total - WORKSPACE_HANDLE_PX - min);
    const pointer = (isWidth ? event.clientX - rect.left : event.clientY - rect.top) - WORKSPACE_HANDLE_PX / 2;
    const sizePx = Math.max(min, Math.min(max, pointer));
    const percent = applyWorkspaceSplit(dragMode, (sizePx / total) * 100);
    save(dragMode, percent);
  };
  const end = () => {
    if (!dragging) return;
    dragging = false;
    resizer.classList.remove("dragging");
    document.body.classList.remove("workspace-resizing");
    document.body.style.cursor = "";
  };
  resizer.addEventListener("pointerdown", start);
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", end);
  document.addEventListener("pointercancel", end);
  window.addEventListener("blur", end);
  resizer.addEventListener("dblclick", () => {
    const mode = workspaceEffectiveSplit();
    const value = applyWorkspaceSplit(mode, WORKSPACE_SPLIT_DEFAULTS[mode]);
    save(mode, value);
  });
  resizer.addEventListener("keydown", (event) => {
    const mode = workspaceEffectiveSplit();
    const isWidth = mode === "right";
    let delta = 0;
    if (isWidth && event.key === "ArrowLeft") delta = -2;
    else if (isWidth && event.key === "ArrowRight") delta = 2;
    else if (!isWidth && event.key === "ArrowUp") delta = -2;
    else if (!isWidth && event.key === "ArrowDown") delta = 2;
    if (!delta) return;
    event.preventDefault();
    const variable = isWidth ? "--request-width" : "--request-height";
    const current = parseFloat(workspace.style.getPropertyValue(variable)) || WORKSPACE_SPLIT_DEFAULTS[mode];
    const value = applyWorkspaceSplit(mode, current + delta);
    save(mode, value);
  });
  window.addEventListener("resize", updateWorkspaceResizer);
}

function wireTheme() {
  applyTheme(currentTheme());
  $("#themeToggleBtn").addEventListener("click", () => {
    const next = currentTheme() === "light" ? "dark" : "light";
    applyTheme(next);
    try { localStorage.setItem("mp-theme", next); } catch { /* storage unavailable */ }
    if (testMatrixModalOpen()) renderMermaidDiagram();
  });
}

function wireTabMenu() {
  const btn = $("#tabMoreBtn");
  const menu = $("#tabMoreMenu");
  if (!btn || !menu) return;
  const close = () => {
    menu.hidden = true;
    btn.setAttribute("aria-expanded", "false");
  };
  btn.addEventListener("click", (event) => {
    event.stopPropagation();
    const open = menu.hidden;
    menu.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
  });
  menu.addEventListener("click", (event) => {
    if (event.target.closest(".menu-item")) close();
  });
  document.addEventListener("click", (event) => {
    if (!menu.hidden && !event.target.closest(".more-wrap")) close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
  });
}

function closeMoreMenu() {
  const menu = $("#moreMenu");
  const btn = $("#moreBtn");
  if (!menu || !btn) return;
  menu.hidden = true;
  btn.setAttribute("aria-expanded", "false");
}

function wireMoreMenu() {
  const btn = $("#moreBtn");
  const menu = $("#moreMenu");
  if (!btn || !menu) return;

  btn.addEventListener("click", (event) => {
    event.stopPropagation();
    const open = menu.hidden;
    menu.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
  });
  menu.addEventListener("click", (event) => {
    if (event.target.closest(".menu-item")) closeMoreMenu();
  });
  document.addEventListener("click", (event) => {
    if (!menu.hidden && !event.target.closest(".more-wrap")) closeMoreMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeMoreMenu();
  });
}

/* ---------------- Sidebar resize and collapse ---------------- */
const SIDEBAR_MIN = 180;
const SIDEBAR_MAX = 520;

function clampSidebarWidth(width) {
  const value = Number(width);
  if (!Number.isFinite(value)) return 290;
  return Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.round(value)));
}

function applySidebarWidth(width) {
  const clamped = clampSidebarWidth(width);
  document.documentElement.style.setProperty("--sidebar-width", `${clamped}px`);
  const resizer = $("#sidebarResizer");
  if (resizer) {
    resizer.setAttribute("aria-valuenow", String(clamped));
    resizer.setAttribute("aria-valuemin", String(SIDEBAR_MIN));
    resizer.setAttribute("aria-valuemax", String(SIDEBAR_MAX));
  }
  return clamped;
}

function currentSidebarWidth() {
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue("--sidebar-width");
    const value = parseFloat(raw);
    if (Number.isFinite(value) && value > 0) return value;
  } catch { /* fall through */ }
  return 290;
}

function applySidebarCollapsed(collapsed) {
  const layout = $(".layout");
  if (layout) layout.classList.toggle("sidebar-collapsed", collapsed);
  const btn = $("#sidebarToggleBtn");
  if (btn) {
    btn.setAttribute("aria-pressed", String(collapsed));
    btn.title = collapsed ? "Show sidebar (Ctrl+B)" : "Hide sidebar (Ctrl+B)";
  }
}

function toggleSidebar() {
  const layout = $(".layout");
  if (!layout) return;
  const next = !layout.classList.contains("sidebar-collapsed");
  applySidebarCollapsed(next);
  try { localStorage.setItem("mp-sidebar-collapsed", next ? "1" : "0"); } catch { /* storage unavailable */ }
}

function wireSidebarResize() {
  let stored = null;
  let collapsed = false;
  try {
    stored = localStorage.getItem("mp-sidebar-width");
    collapsed = localStorage.getItem("mp-sidebar-collapsed") === "1";
  } catch { /* storage unavailable */ }
  applySidebarWidth(stored || 290);
  applySidebarCollapsed(collapsed);

  const resizer = $("#sidebarResizer");
  const layout = $(".layout");
  if (!resizer || !layout) return;
  let dragging = false;
  const start = (event) => {
    if (layout.classList.contains("sidebar-collapsed")) return;
    if (event.button && event.button !== 0) return;
    dragging = true;
    event.preventDefault();
    resizer.classList.add("dragging");
    document.body.classList.add("sidebar-resizing");
  };
  const move = (event) => {
    if (!dragging) return;
    const left = layout.getBoundingClientRect().left;
    const width = applySidebarWidth(event.clientX - left);
    try { localStorage.setItem("mp-sidebar-width", String(width)); } catch { /* storage unavailable */ }
  };
  const end = () => {
    if (!dragging) return;
    dragging = false;
    resizer.classList.remove("dragging");
    document.body.classList.remove("sidebar-resizing");
  };
  resizer.addEventListener("pointerdown", start);
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", end);
  document.addEventListener("pointercancel", end);
  window.addEventListener("blur", end);
  resizer.addEventListener("dblclick", () => {
    const width = applySidebarWidth(290);
    try { localStorage.setItem("mp-sidebar-width", String(width)); } catch { /* storage unavailable */ }
  });
  resizer.addEventListener("keydown", (event) => {
    if (layout.classList.contains("sidebar-collapsed")) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const delta = event.key === "ArrowLeft" ? -16 : 16;
    const width = applySidebarWidth(currentSidebarWidth() + delta);
    try { localStorage.setItem("mp-sidebar-width", String(width)); } catch { /* storage unavailable */ }
  });
}

/* Ctrl/Cmd+Enter sends; Ctrl/Cmd+S saves; Ctrl/Cmd+K focuses the URL;
   Ctrl/Cmd+B toggles the sidebar; Alt+] / Alt+[ switch tabs; Esc closes a window. */
function wireShortcuts() {
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && anyModalOpen()) {
      const open = $$(".modal").filter((modal) => !modal.hidden && !isWorkspaceTabPanel(modal)).pop();
      if (open) closeModal(open.id);
      return;
    }
    if (event.key === "Escape" && testDataModalOpen()) {
      closeModal("testDataModal");
      return;
    }
    if (event.key === "Escape" && flowModalOpen()) {
      closeModal("testFlowModal");
      return;
    }
    if (event.key === "Escape" && testMatrixModalOpen()) {
      closeModal("testMatrixModal");
      return;
    }
    if (event.key === "Escape" && proxyModalOpen()) {
      closeModal("proxyModal");
      return;
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      if (anyModalOpen()) return;
      if (event.key === "]" || event.code === "BracketRight") {
        event.preventDefault();
        switchOpenTab(1);
      } else if (event.key === "[" || event.code === "BracketLeft") {
        event.preventDefault();
        switchOpenTab(-1);
      }
      return;
    }
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    if (anyModalOpen()) return;
    const key = event.key.toLowerCase();
    if (key === "enter") {
      event.preventDefault();
      if (!$("#sendBtn").disabled) sendCurrent();
    } else if (key === "s") {
      event.preventDefault();
      saveCurrentRequest();
    } else if (key === "k") {
      event.preventDefault();
      const input = $("#urlInput");
      if (input) { input.focus(); input.select(); }
    } else if (key === "b") {
      event.preventDefault();
      toggleSidebar();
    }
  });
}

function init() {
  try {
    const savedLang = localStorage.getItem("mp-code-lang");
    if (CODE_LANGS.has(savedLang)) state.codeLang = savedLang;
  } catch { /* storage unavailable */ }
  wireTabs();
  wireEditor();
  wireResponseTools();
  wireTheme();
  wireResponseSide();
  wireSidebarResize();
  wireWorkspaceResize();
  wireShortcuts();
  wireProxy();
  wireTestMatrixTool();
  setSaveStatus("");
  window.addEventListener("pagehide", flushPendingSave);
  window.addEventListener("beforeunload", flushPendingSave);

  $("#sendBtn").addEventListener("click", sendCurrent);
  $("#saveBtn").addEventListener("click", saveCurrentRequest);

  $("#tabsLeftBtn").addEventListener("click", () => {
    $("#openTabs").scrollBy({ left: -180, behavior: "smooth" });
  });
  $("#tabsRightBtn").addEventListener("click", () => {
    $("#openTabs").scrollBy({ left: 180, behavior: "smooth" });
  });
  wireTabMenu();
  $("#closeOtherTabsBtn").addEventListener("click", closeOtherTabs);
  $("#closeAllTabsBtn").addEventListener("click", closeAllTabs);

  const tree = $("#collectionTree");
  tree.addEventListener("dragover", (event) => {
    if (!state.dragNode || !state.activeCollection || state.requestFilter.trim()) return;
    if (event.target.closest(".tree-row, .folder-head")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    tree.classList.add("drop-root");
  });
  tree.addEventListener("dragleave", (event) => {
    if (event.relatedTarget && tree.contains(event.relatedTarget)) return;
    tree.classList.remove("drop-root");
  });
  tree.addEventListener("drop", (event) => {
    tree.classList.remove("drop-root");
    const dragNode = state.dragNode;
    if (!dragNode || !state.activeCollection) return;
    if (event.target.closest(".tree-row, .folder-head")) return;
    event.preventDefault();
    const name = dragNode.name || "Item";
    const ok = moveTreeNodeToRoot(state.activeCollection.raw, dragNode);
    finishTreeDrag();
    if (!ok) return;
    renderTree();
    markDirty();
    toast(`Moved "${name}"`);
  });
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".row-menu-wrap")) closeRowMenus();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeRowMenus();
  });
  document.addEventListener("scroll", closeRowMenus, true);
  wireRunner();
  $("#exportReportBtn").addEventListener("click", openReport);
  $("#exportJsonBtn").addEventListener("click", exportJson);
  $("#exportHtmlBtn").addEventListener("click", exportHtml);
  $("#exportCsvBtn").addEventListener("click", exportCsv);

  $("#treeSearch").addEventListener("input", (event) => {
    state.requestFilter = event.target.value;
    renderTree();
  });

  $("#importBtn").addEventListener("click", () => openImportModal(null));
  $("#importChooseFileBtn").addEventListener("click", () => $("#importFile").click());
  $("#importPasteBtn").addEventListener("click", async () => {
    if (await importText($("#importPaste").value, "")) hideModal("importModal");
  });
  $("#importFile").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (file && await importFile(file)) hideModal("importModal");
  });

  $("#newCollectionBtn").addEventListener("click", createCollection);
  $("#createRequestBtn").addEventListener("click", createRequestFromModal);
  $$("#newReqTabs .tab").forEach((tab) => {
    tab.addEventListener("click", () => setRequestMode(tab.dataset.nrmode));
  });

  $("#collectionSelect").addEventListener("change", (event) => {
    const id = event.target.value;
    if (id) { selectCollection(id); return; }
    state.activeCollection = null;
    state.selected = null;
    state.activeTabId = null;
    setRequestFilter("");
    renderCollectionList();
    renderTree();
    renderTabs();
    clearEditor();
  });

  $("#formatBodyBtn").addEventListener("click", beautifyBody);
  $("#starterTestsBtn").addEventListener("click", insertStarterTests);

  wireMoreMenu();
  $("#sidebarToggleBtn").addEventListener("click", toggleSidebar);
  $("#shortcutsBtn").addEventListener("click", () => showModal("shortcutsModal"));
  $("#testDataBtn").addEventListener("click", openTestData);
  $("#testDataOpenTabBtn")?.addEventListener("click", openTestDataWindow);
  $("#testFlowBtn").addEventListener("click", openTestFlow);
  $("#testFlowOpenTabBtn")?.addEventListener("click", openFlowWindow);
  $("#testMatrixBtn").addEventListener("click", openTestMatrix);
  $("#historyBtn").addEventListener("click", openHistory);
  $("#diffMoreBtn").addEventListener("click", openDiffFromMore);
  $("#clearHistoryBtn").addEventListener("click", clearHistory);
  $("#exportBtn").addEventListener("click", openExportModal);
  $("#exportAllCollectionsBtn").addEventListener("click", () => toggleExportAll("Collection"));
  $("#exportAllEnvironmentsBtn").addEventListener("click", () => toggleExportAll("Environment"));
  $("#exportCollectionList").addEventListener("change", syncExportButtons);
  $("#exportEnvironmentList").addEventListener("change", syncExportButtons);
  $("#exportSelectedBtn").addEventListener("click", exportSelected);
  $("#exportOpenCurlBtn").addEventListener("click", () => {
    if (!state.selected) { toast("Open a request first", true); return; }
    exportRequestCurl(state.selected);
    hideModal("exportModal");
  });
  $("#exportCollectionCurlBtn").addEventListener("click", () => {
    exportCollectionCurl();
    hideModal("exportModal");
  });
  $("#moveRequestBtn").addEventListener("click", moveRequestToFolder);

  $("#fullscreenTestsBtn").addEventListener("click", () => toggleEditorFullscreen("tests", $("#fullscreenTestsBtn")));
  $("#fullscreenPreBtn").addEventListener("click", () => toggleEditorFullscreen("prerequest", $("#fullscreenPreBtn")));
  $("#newDatasetBtn").addEventListener("click", newDataset);
  $("#datasetMode").addEventListener("change", () => {
    if (!state.datasetDraft) return;
    state.datasetDraft.mode = $("#datasetMode").value;
    syncDatasetConfigVisibility();
  });
  $("#datasetScript")?.addEventListener("input", (event) => {
    if (!state.datasetDraft) return;
    state.datasetDraft.config = { ...(state.datasetDraft.config || {}), script: event.target.value, scriptAuto: false };
  });
  $("#datasetScriptCount")?.addEventListener("change", () => {
    const draft = collectDatasetDraft();
    if (!draft) return;
    draft.config.scriptCount = Math.max(1, Number($("#datasetScriptCount").value) || 1);
    if (draft.config.scriptAuto) draft.config.script = "";
    state.datasetDraft = draft;
    renderDatasetEditor();
  });
  $("#datasetScriptResetBtn")?.addEventListener("click", () => {
    const draft = collectDatasetDraft();
    if (!draft) return;
    draft.config.scriptAuto = true;
    draft.config.script = "";
    state.datasetDraft = draft;
    renderDatasetEditor();
  });
  $("#datasetRule")?.addEventListener("change", syncDatasetRulePattern);
  $("#generateDatasetBtn").addEventListener("click", generateDatasetValues);
  $("#addDatasetFieldBtn").addEventListener("click", addDatasetField);
  $("#addDatasetRowBtn").addEventListener("click", addDatasetRow);
  $("#datasetCollection").addEventListener("change", changeDatasetCollection);
  $("#datasetRequest").addEventListener("change", applyDatasetRequest);
  $("#datasetIncludeHeaders").addEventListener("change", applyDatasetHeadersToggle);
  $("#saveDatasetBtn").addEventListener("click", saveDataset);
  $("#deleteDatasetBtn").addEventListener("click", deleteDataset);

  $("#newMatrixBtn").addEventListener("click", newMatrix);
  $("#matrixCollection").addEventListener("change", (event) => {
    if (!state.matrixDraft) return;
    state.matrixDraft.collectionId = event.target.value;
    loadMatrixCollection(event.target.value);
  });
  $("#matrixDataset").addEventListener("change", (event) => {
    if (!state.matrixDraft) return;
    if ($("#matrixGrid .matrix-table")) state.matrixDraft.cells = collectMatrixCells();
    state.matrixDraft.datasetId = event.target.value;
    renderMatrixTable();
  });
  $("#buildMatrixBtn").addEventListener("click", () => {
    if (!state.matrixDraft) return;
    if ($("#matrixGrid .matrix-table")) state.matrixDraft.cells = collectMatrixCells();
    renderMatrixTable();
  });
  $("#saveMatrixBtn").addEventListener("click", saveMatrix);
  $("#deleteMatrixBtn").addEventListener("click", deleteMatrix);

  $("#editEnvBtn").addEventListener("click", openEnvEditor);
  $("#addEnvVarBtn").addEventListener("click", () => addEnvRow());
  $("#saveEnvBtn").addEventListener("click", saveEnvironment);
  $("#deleteEnvBtn").addEventListener("click", deleteEnvironment);
  $("#copyCurlBtn").addEventListener("click", copyCurl);
  $("#envSelect").addEventListener("change", (event) => {
    state.activeEnvId = event.target.value || null;
    renderCurl();
    loadCookies();
  });

  $$("[data-close]").forEach((button) => {
    button.addEventListener("click", () => closeModal(button.dataset.close));
  });
  $$(".modal").forEach((modal) => {
    modal.addEventListener("click", (event) => {
      if (event.target === modal && !isWorkspaceTabPanel(modal) && modal.id !== "proxyModal") closeModal(modal.id);
    });
  });

  wireSettings();

  if (isTestDataStandalone()) {
    loadCollections()
      .then(() => loadTestData())
      .then(() => openTestData())
      .catch((err) => toast(err.message, true));
    return;
  }

  if (isFlowStandalone()) {
    loadCollections()
      .then(() => loadTestData())
      .then(() => openTestFlow())
      .catch((err) => toast(err.message, true));
    return;
  }

  if (isTestMatrixStandalone()) {
    openTestMatrix();
    return;
  }

  if (isProxyStandalone()) {
    openProxy();
    return;
  }

  wireChat();
  applyFeatureVisibility();
  renderChatVisibility();

  loadCollections()
    .then(() => loadEnvironments())
    .then(() => loadTestData())
    .then(() => loadReports())
    .then(() => loadCookies())
    .then(() => {
      if (state.collections.length) selectCollection(state.collections[0].id);
    })
    .catch((err) => toast(err.message, true));
}

document.addEventListener("DOMContentLoaded", init);