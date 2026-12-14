/* Mini Postman — client-side collection runner, pm shim, and reports. */
"use strict";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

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
  runResults: [],
  editingEnvId: null,
  saveTimer: null,
  collapsedFolders: new Set(), // "folder/subfolder" keys
  requestMode: "manual",      // new-request modal tab
  moveRequest: null,          // request being moved to another folder
  datasets: [],               // saved test datasets
  matrices: [],               // saved test matrices
  datasetDraft: null,
  matrixDraft: null,
  matrixCollectionRaw: null,  // raw collection linked to the open matrix
  collectionCache: {},        // id -> raw collection (shared by tabs)
  runnerNodes: [],            // requests listed in the run window
  runnerSelected: new Set(),  // indexes of the ticked requests
  runnerRunning: false,
  tabs: [],                   // open requests: { id, collectionId, collectionName, item }
  activeTabId: null,
  tabSeq: 0,
};

/* ------------------------------------------------------------------ */
/* Utilities                                                          */
/* ------------------------------------------------------------------ */
function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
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

function collectVars() {
  const vars = {};
  for (const v of state.activeCollection?.raw?.variable || []) {
    if (v && v.key) vars[v.key] = v.value;
  }
  for (const v of activeEnvironment()?.values || []) {
    if (v && v.key && v.enabled !== false) vars[v.key] = v.value;
  }
  Object.assign(vars, state.runtimeVars);
  return vars;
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

  row.append(label, rename, del);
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
    renderCollectionList();
    renderTree();
    renderTabs();
    clearEditor();
  } catch (err) {
    toast(err.message, true);
  }
}

function renderTree() {
  const tree = $("#collectionTree");
  tree.innerHTML = "";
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

  actions.append(requestBtn, folderBtn);
  tree.appendChild(actions);

  const items = state.activeCollection.raw.item || [];
  if (!items.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "No requests yet. Create one, or add a folder to organise them.";
    tree.appendChild(empty);
    return;
  }
  renderItems(items, 0, tree, []);
}

function countRequests(items) {
  let total = 0;
  for (const item of items || []) {
    if (Array.isArray(item.item)) total += countRequests(item.item);
    else if (item.request) total += 1;
  }
  return total;
}

function renderItems(items, depth, container, path) {
  for (const item of items) {
    if (Array.isArray(item.item)) {
      renderFolder(item, depth, container, [...path, item.name || "Folder"]);
    } else if (item.request) {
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
        { label: "Delete request", danger: true, run: () => deleteRequest(item) },
      ]));
      container.appendChild(rowWrap);
    }
  }
}

function renderFolder(folder, depth, container, path) {
  const key = path.join("/");
  const collapsed = state.collapsedFolders.has(key);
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
    { label: "Delete folder", danger: true, run: () => deleteFolder(folder) },
  ]));
  wrap.appendChild(head);

  if (!collapsed) {
    const kids = document.createElement("div");
    kids.className = "folder-children";
    renderItems(children, depth + 1, kids, path);
    wrap.appendChild(kids);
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

  if (!state.tabs.length) {
    const empty = document.createElement("span");
    empty.className = "tabs-empty";
    empty.textContent = "No open requests";
    strip.appendChild(empty);
  }

  for (const tab of state.tabs) {
    const el = document.createElement("div");
    el.className = "open-tab" + (tab.id === state.activeTabId ? " active" : "");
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

  const moreBtn = $("#tabMoreBtn");
  if (moreBtn) moreBtn.disabled = !state.tabs.length;
  const othersBtn = $("#closeOtherTabsBtn");
  const allBtn = $("#closeAllTabsBtn");
  if (othersBtn) othersBtn.disabled = state.tabs.length < 2;
  if (allBtn) allBtn.disabled = !state.tabs.length;

  scrollActiveTabIntoView();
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
  state.activeTabId = tab.id;
  state.selected = tab.item;
  renderCollectionList();
  renderTree();
  renderTabs();
  loadRequestIntoEditor(tab.item);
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

function parseCurl(input) {
  const text = String(input || "").trim();
  if (!text) throw new Error("Paste a cURL command first");
  if (!/^curl(\s|$)/i.test(text)) throw new Error("Command must start with curl");

  const tokens = shellSplit(text);
  tokens.shift();

  let method = "";
  let url = "";
  let body = "";
  let user = "";
  const headers = [];
  const valueAfter = (index) => tokens[index + 1] ?? "";

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];

    if (token === "-X" || token === "--request") { method = valueAfter(i); i += 1; continue; }
    if (/^-X./.test(token)) { method = token.slice(2); continue; }
    if (token === "-H" || token === "--header") { addHeaderEntry(headers, valueAfter(i)); i += 1; continue; }
    if (["-d", "--data", "--data-raw", "--data-binary", "--data-ascii", "--data-urlencode", "--json"].includes(token)) {
      const value = valueAfter(i);
      i += 1;
      body = body ? `${body}&${value}` : value;
      continue;
    }
    if (token === "-u" || token === "--user") { user = valueAfter(i); i += 1; continue; }
    if (token === "--url") { url = valueAfter(i); i += 1; continue; }
    if (token === "-A" || token === "--user-agent") { addHeaderEntry(headers, `User-Agent: ${valueAfter(i)}`); i += 1; continue; }
    if (token === "-b" || token === "--cookie") { addHeaderEntry(headers, `Cookie: ${valueAfter(i)}`); i += 1; continue; }
    if (token === "-e" || token === "--referer") { addHeaderEntry(headers, `Referer: ${valueAfter(i)}`); i += 1; continue; }
    if (token === "-F" || token === "--form" || token === "--form-string") {
      throw new Error("multipart/form-data (-F) is not supported");
    }
    if (token === "-I" || token === "--head") { method = "HEAD"; continue; }
    if (token.startsWith("-")) continue;
    if (!url) url = token;
  }

  if (user) headers.push({ key: "Authorization", value: basicAuthValue(user) });
  if (!url) throw new Error("No URL found in the cURL command");

  return {
    method: (method || (body ? "POST" : "GET")).toUpperCase(),
    url,
    headers,
    body,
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
  const request = {
    method: (spec.method || "GET").toUpperCase(),
    header: (spec.headers || []).filter((header) => header.key),
    url: spec.url,
  };
  if (spec.body) request.body = { mode: "raw", raw: spec.body };

  const item = {
    name,
    request,
    event: [{ listen: "test", script: { type: "text/javascript", exec: STARTER_TESTS.split("\n") } }],
  };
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

function loadRequestIntoEditor(item) {
  const req = item.request || {};
  $("#methodSelect").value = (req.method || "GET").toUpperCase();
  $("#urlInput").value = rawUrl(req.url);
  renderHeaderRows(req.header || []);
  $("#bodyInput").value = req.body?.mode === "raw" ? req.body.raw || "" : "";
  $("#testsInput").value = getScript(item, "test");
  $("#preInput").value = getScript(item, "prerequest");
  syncBodyHighlight();
  syncUrlHighlight();
  syncTestsHighlight();
  syncPreHighlight();
  renderCurl();
}

function clearEditor() {
  $("#methodSelect").value = "GET";
  $("#urlInput").value = "";
  $("#headerRows").innerHTML = "";
  $("#bodyInput").value = "";
  $("#testsInput").value = "";
  $("#preInput").value = "";
  $("#responseBody").textContent = "";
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

function syncTestsHighlight() { syncScriptHighlight("#testsInput", "#testsHighlight", "#testsGutter"); }
function syncPreHighlight() { syncScriptHighlight("#preInput", "#preHighlight", "#preGutter"); }

function writeBodyValue(value) {
  if (!state.selected) return;
  state.selected.request.body = state.selected.request.body || { mode: "raw" };
  state.selected.request.body.mode = "raw";
  state.selected.request.body.raw = value;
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

function markDirty() {
  renderCurl();
  clearTimeout(state.saveTimer);
  const col = state.activeCollection;
  if (!col) return;
  state.saveTimer = setTimeout(() => saveCollection(col), 700);
}

async function saveCollection(col = state.activeCollection) {
  if (!col) return false;
  try {
    await api(`/api/collections/${col.id}`, {
      method: "PUT",
      body: JSON.stringify({ collection: col.raw }),
    });
    return true;
  } catch (err) {
    toast(`Save failed: ${err.message}`, true);
    return false;
  }
}

async function saveCurrentRequest() {
  if (!state.selected) {
    toast("Open a request first", true);
    return;
  }
  clearTimeout(state.saveTimer);
  const name = state.selected.name || "Request";
  const ok = await saveCollection(state.activeCollection);
  if (ok) toast(`Saved "${name}"`);
}

/* ------------------------------------------------------------------ */
/* Request building                                                   */
/* ------------------------------------------------------------------ */
function authValue(scope, key) {
  return (scope || []).find((entry) => entry.key === key)?.value;
}

function applyAuth(auth, headers, vars, url) {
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
    // Static access token configured on the request; full OAuth flow is out of scope.
    const token = resolveVars(authValue(auth.oauth2, "accessToken") || "", vars);
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  return url;
}

function buildRequest(item, vars) {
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

  const headers = {};
  for (const header of req.header || []) {
    if (!header || header.disabled) continue;
    const key = String(header.key ?? "").trim();
    if (!key) continue;
    const value = resolveVars(String(header.value ?? ""), vars)
      .replace(/\s*[\r\n]+\s*/g, " ")
      .trim();
    headers[key] = value;
  }

  url = applyAuth(req.auth, headers, vars, url);

  let body = null;
  const spec = req.body;
  if (spec?.mode === "raw" && spec.raw) {
    body = resolveVars(spec.raw, vars);
  } else if (spec?.mode === "urlencoded") {
    const parts = (spec.urlencoded || [])
      .filter((field) => !field.disabled && field.key)
      .map((field) =>
        `${encodeURIComponent(field.key)}=${encodeURIComponent(resolveVars(String(field.value ?? ""), vars))}`);
    if (parts.length) body = parts.join("&");
  }

  return { method: (req.method || "GET").toUpperCase(), url, headers, body };
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function buildCurl(item) {
  const req = buildRequest(item, collectVars());
  const lines = [`curl --request ${req.method}`, `  --url ${shellQuote(req.url)}`];
  for (const [key, value] of Object.entries(req.headers)) {
    lines.push(`  --header ${shellQuote(`${key}: ${value}`)}`);
  }
  if (req.body) lines.push(`  --data-raw ${shellQuote(req.body)}`);
  return lines.join(" \\\n");
}

function renderCurl() {
  const output = $("#curlOutput");
  const label = $("#curlEnvLabel");
  const copy = $("#copyCurlBtn");
  if (!output) return;

  const env = activeEnvironment();
  if (label) label.textContent = env ? `Environment: ${env.name}` : "No environment";

  const gutter = $("#curlGutter");

  if (!state.selected) {
    output.textContent = "Select a request to see its cURL command.";
    if (gutter) gutter.textContent = "1";
    if (copy) copy.disabled = true;
    return;
  }
  const command = buildCurl(state.selected);
  output.innerHTML = highlightCurl(command);
  if (gutter) gutter.textContent = lineNumbers(command.split("\n").length);
  if (copy) copy.disabled = false;
}

async function copyCurl() {
  if (!state.selected) return;
  const text = buildCurl(state.selected);
  try {
    await navigator.clipboard.writeText(text);
    toast("cURL copied to clipboard");
  } catch {
    toast("Clipboard unavailable — select the command and copy it manually", true);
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

function createPm({ response, request, vars, runtimeVars, results }) {
  const environment = {
    get: (key) => vars[key],
    has: (key) => key in vars,
    set: (key, value) => { vars[key] = value; runtimeVars[key] = value; },
    unset: (key) => { delete vars[key]; delete runtimeVars[key]; },
    clear: () => { for (const key of Object.keys(vars)) delete vars[key]; },
    toObject: () => ({ ...vars }),
  };

  return {
    environment,
    variables: environment,
    globals: environment,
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
    sendRequest() {
      throw new Error("pm.sendRequest is not supported in this build");
    },
  };
}

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

async function runScript(code, pm, logs) {
  if (!code || !code.trim()) return;
  const consoleShim = {
    log: (...args) => logs.push(args.map((value) => formatValue(value)).join(" ")),
    info: (...args) => logs.push(args.map((value) => formatValue(value)).join(" ")),
    warn: (...args) => logs.push(`[warn] ${args.map((value) => formatValue(value)).join(" ")}`),
    error: (...args) => logs.push(`[error] ${args.map((value) => formatValue(value)).join(" ")}`),
  };
  const fn = new AsyncFunction("pm", "console", code);
  await fn(pm, consoleShim);
}

/* ------------------------------------------------------------------ */
/* Execution                                                          */
/* ------------------------------------------------------------------ */
async function executeNode(node) {
  const vars = collectVars();
  const logs = [];
  const tests = [];
  const item = node.item;

  // 1. Pre-request script
  const preCode = getScript(item, "prerequest");
  if (preCode.trim()) {
    const descriptor = buildRequest(item, vars);
    try {
      await runScript(preCode, createPm({
        response: null,
        request: descriptor,
        vars,
        runtimeVars: state.runtimeVars,
        results: tests,
      }), logs);
    } catch (err) {
      tests.push({ name: "pre-request script", passed: false, error: err.message || String(err) });
    }
  }

  // 2. Build and send
  const request = buildRequest(item, vars);
  let response = null;
  let error = null;
  try {
    response = await api("/api/execute", {
      method: "POST",
      body: JSON.stringify({
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: request.body,
      }),
    });
  } catch (err) {
    error = err.message;
  }

  // 3. Test script
  const testCode = getScript(item, "test");
  if (response && testCode.trim()) {
    try {
      await runScript(testCode, createPm({
        response,
        request,
        vars,
        runtimeVars: state.runtimeVars,
        results: tests,
      }), logs);
    } catch (err) {
      tests.push({ name: "test script", passed: false, error: err.message || String(err) });
    }
  }

  return {
    name: node.name,
    path: node.path,
    method: request.method,
    url: request.url,
    request: {
      method: request.method,
      url: request.url,
      headers: request.headers,
      body: request.body,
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
    const result = await executeNode({ item: state.selected, name: state.selected.name });
    renderResult(result);
  } finally {
    button.disabled = false;
    button.textContent = "Send";
  }
}

/* ------------------------------------------------------------------ */
/* Run collection window: pick requests, then run with live progress   */
/* ------------------------------------------------------------------ */
function runnerSelection() {
  return (state.runnerNodes || []).filter((_, index) => state.runnerSelected.has(index));
}

function runnerClock(date) {
  return `${date.toLocaleTimeString([], { hour12: false })}.${String(date.getMilliseconds()).padStart(3, "0")}`;
}

function updateRunnerFooter() {
  const total = state.runnerNodes.length;
  const picked = state.runnerSelected.size;
  const countLabel = $("#runnerCount");
  if (countLabel) countLabel.textContent = `${picked} of ${total} selected`;
  const allBtn = $("#runnerSelectAllBtn");
  if (allBtn) allBtn.textContent = total > 0 && picked === total ? "Clear all" : "Select all";
  const runBtn = $("#runnerRunBtn");
  if (runBtn && !state.runnerRunning && !state.runnerDone) {
    runBtn.disabled = picked === 0;
    runBtn.textContent = picked ? `Run ${picked} request${picked === 1 ? "" : "s"}` : "Run";
  }
}

function renderRunnerList() {
  const list = $("#runnerList");
  if (!list) return;
  list.innerHTML = state.runnerNodes.map((node, index) => {
    const method = String(node.item.request?.method || "GET").toUpperCase();
    const folder = node.path.slice(0, -1).join(" / ");
    return `<label class="runner-item">
      <input type="checkbox" class="runner-check" data-index="${index}" ${state.runnerSelected.has(index) ? "checked" : ""} />
      <span class="m m-${esc(method)}">${esc(method)}</span>
      <span>${esc(node.name)}</span>
      <span class="path">${esc(folder)}</span>
    </label>`;
  }).join("");
  list.querySelectorAll(".runner-check").forEach((input) => {
    input.addEventListener("change", () => {
      const index = Number(input.dataset.index);
      if (input.checked) state.runnerSelected.add(index);
      else state.runnerSelected.delete(index);
      updateRunnerFooter();
    });
  });
  updateRunnerFooter();
}

function openRunner() {
  if (state.runnerRunning) {
    toast("A run is already in progress", true);
    return;
  }
  if (!state.activeCollection) {
    toast("Import and select a collection first", true);
    return;
  }
  const nodes = flattenRequests(state.activeCollection.raw.item);
  if (!nodes.length) {
    toast("Collection has no requests", true);
    return;
  }

  state.runnerNodes = nodes;
  state.runnerSelected = new Set(nodes.map((_, index) => index));
  state.runnerDone = false;
  $("#runnerSelect").hidden = false;
  $("#runnerProgress").hidden = true;
  $("#runnerLiveReport").innerHTML = "";
  $("#runnerCurrent").innerHTML = '<p class="hint">Waiting to start…</p>';
  $("#runnerBar").style.width = "0%";
  $("#runnerProgressLabel").textContent = `0 / ${nodes.length}`;
  $("#runnerExportBtn").disabled = true;
  $("#runnerSub").textContent = "Current request";
  const runBtn = $("#runnerRunBtn");
  runBtn.disabled = false;
  runBtn.textContent = "Run";
  renderRunnerList();
  showModal("runnerModal");
}

function setRunnerProgress(done, total) {
  $("#runnerBar").style.width = `${total ? Math.round((done / total) * 100) : 0}%`;
  $("#runnerProgressLabel").textContent = `${done} / ${total}`;
}

function showRunnerStart(node, startedAt, index, total) {
  const request = node.item.request || {};
  const method = String(request.method || "GET").toUpperCase();
  let url = request.url?.raw || "";
  try { url = buildRequest(node.item, collectVars()).url; } catch { /* show the raw URL */ }
  $("#runnerCurrent").innerHTML = `
    <div class="runner-line">
      <span class="status-chip muted">Running ${index} of ${total}</span>
      <span class="m m-${esc(method)}">${esc(method)}</span>
      <span class="runner-url">${esc(url)}</span>
    </div>
    <div class="runner-line meta">Start ${esc(runnerClock(startedAt))} · waiting for the response…</div>`;
}

/* Status line, start / finish times and the response body of one request. */
function runnerHeadHtml(result) {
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
      <span class="runner-url">${esc(result.url)}</span>
    </div>
    ${times ? `<div class="runner-line meta">${times}${result.error ? ` · ${esc(result.error)}` : ""}</div>` : ""}`;
}

function showRunnerResult(result) {
  $("#runnerSub").textContent = "Current request";
  $("#runnerCurrent").innerHTML = `${runnerHeadHtml(result)}
    ${result.body ? `<pre>${esc(prettyBody(result.body))}</pre>` : '<p class="hint">No response body.</p>'}`;
}

/* Full details of a finished request: tests, request, headers, body, logs. */
function showRunnerDetail(result) {
  $("#runnerSub").textContent = "Response details";
  $("#runnerCurrent").innerHTML = `${runnerHeadHtml(result)}${renderResultDetail(result)}`;
}

function appendRunnerRow(result, index) {
  const wrap = $("#runnerLiveReport");
  if (!wrap.querySelector("table")) {
    wrap.innerHTML = `<table class="report-table">
      <thead><tr><th>#</th><th>Request</th><th>Status</th><th>Time</th><th>Tests</th><th>Result</th></tr></thead>
      <tbody></tbody></table>`;
  }
  const total = result.tests.length;
  const passed = result.tests.filter((test) => test.passed).length;
  const good = !result.error && passed === total;
  const row = document.createElement("tr");
  row.className = "runner-row";
  row.dataset.index = String(state.runResults.length - 1);
  row.title = "Click to see the response details";
  row.innerHTML = `
    <td class="num">${index}</td>
    <td>${esc(result.path?.join(" / ") || result.name)}</td>
    <td class="num">${esc(result.error ? "Error" : result.status ?? "-")}</td>
    <td class="num">${result.timeMs} ms</td>
    <td class="num">${total ? `${passed}/${total}` : "-"}</td>
    <td>${good ? '<span class="badge pass">passed</span>' : '<span class="badge fail">failed</span>'}</td>`;
  row.addEventListener("click", () => {
    const result = state.runResults[Number(row.dataset.index)];
    if (!result) return;
    wrap.querySelectorAll(".runner-row.selected").forEach((other) => other.classList.remove("selected"));
    row.classList.add("selected");
    showRunnerDetail(result);
  });
  const body = wrap.querySelector("tbody");
  body.appendChild(row);
  wrap.scrollTop = wrap.scrollHeight;
}

async function startRun() {
  const picked = runnerSelection();
  if (!picked.length) return;
  const total = picked.length;
  state.runnerRunning = true;
  state.runnerDone = false;
  state.runtimeVars = {};
  state.runResults = [];

  $("#runnerSelect").hidden = true;
  $("#runnerProgress").hidden = false;
  $("#runnerLiveReport").innerHTML = "";
  $("#runnerCurrent").innerHTML = '<p class="hint">Starting…</p>';
  setRunnerProgress(0, total);
  const runBtn = $("#runnerRunBtn");
  runBtn.disabled = true;
  runBtn.textContent = "Running…";
  const runStartedAt = Date.now();

  for (let index = 0; index < picked.length; index += 1) {
    const node = picked[index];
    const startedAt = new Date();
    showRunnerStart(node, startedAt, index + 1, total);
    let result;
    try {
      result = await executeNode(node);
    } catch (err) {
      result = {
        name: node.name, path: node.path, method: "GET", url: "", status: null, statusText: "",
        timeMs: 0, headers: [], body: "", tests: [], logs: [], error: err.message || String(err),
      };
    }
    const finishedAt = new Date();
    result.startedAt = startedAt.toISOString();
    result.finishedAt = finishedAt.toISOString();
    state.runResults.push(result);
    appendRunnerRow(result, index + 1);
    showRunnerResult(result);
    setRunnerProgress(index + 1, total);
  }

  state.runnerRunning = false;
  state.runnerDone = true;
  const summary = summarize(state.runResults);
  const seconds = ((Date.now() - runStartedAt) / 1000).toFixed(1);
  $("#runnerProgressLabel").textContent =
    `${total} / ${total} · ${seconds}s · ${summary.passed} passed, ${summary.failed} failed`;
  if (state.runResults.length) renderResult(state.runResults[state.runResults.length - 1]);
  $("#runnerExportBtn").disabled = state.runResults.length === 0;
  runBtn.disabled = false;
  runBtn.textContent = "Close";
}

function wireRunner() {
  $("#runCollectionBtn").addEventListener("click", openRunner);
  $("#runnerCloseBtn").addEventListener("click", () => hideModal("runnerModal"));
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
}

/* ------------------------------------------------------------------ */
/* Result rendering                                                   */
/* ------------------------------------------------------------------ */
function prettyBody(text) {
  if (!text) return "";
  try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; }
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

  const bodyEl = $("#responseBody");
  if (result.error) bodyEl.textContent = result.error;
  else bodyEl.innerHTML = highlightJson(prettyBody(result.body));
  $("#responseHeaders").innerHTML = renderHeaderTable(result.headers);
  $("#testResults").innerHTML = renderTestList(result.tests);
  $("#consoleLogs").textContent = result.logs.length ? result.logs.join("\n") : "(no logs)";

  activateResponseTab(result.tests.length ? "tests" : "body");
  $("#exportReportBtn").disabled = false;
}

function renderHeaderTable(headers) {
  if (!headers || !headers.length) return '<p class="empty">No response headers</p>';
  const rows = headers
    .map(([key, value]) => `<tr><td>${esc(key)}</td><td class="hv">${esc(value)}</td></tr>`)
    .join("");
  return `<table class="header-table">${rows}</table>`;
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
  const map = { body: "#responseBody", headers: "#responseHeaders", tests: "#testResults", logs: "#consoleLogs" };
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

function renderRequestDetail(result) {
  const headRows = Object.entries(result.request?.headers || {})
    .map(([key, value]) => `<tr><td>${esc(key)}</td><td class="hv">${esc(value)}</td></tr>`)
    .join("");
  const body = result.request?.body;
  return `
    <div class="detail-meta"><span>${esc(result.method || "GET")}</span><span class="detail-url">${esc(result.url || "")}</span></div>
    ${headRows ? `<table class="header-table">${headRows}</table>` : '<p class="empty">No request headers</p>'}
    ${body ? `<pre class="detail-body">${esc(body)}</pre>` : ""}`;
}

function renderResultDetail(result) {
  const body = result.error
    ? `<pre class="detail-body detail-error">${esc(result.error)}</pre>`
    : `<pre class="detail-body">${esc(prettyBody(result.body))}</pre>`;
  const logs = result.logs?.length ? result.logs.join("\n") : "(no logs)";
  return `
    <div class="result-detail">
      <div class="detail-meta">
        <span class="badge ${result.error || result.status >= 400 ? "fail" : "pass"}">${esc(resultStatus(result))}</span>
        <span>${result.status != null ? esc(`${result.status} ${result.statusText || ""}`.trim()) : "No response"}</span>
        <span>${result.timeMs} ms</span>
        <span>${formatBytes(result.size)}</span>
      </div>
      <div class="detail-grid">
        <section class="detail-block">
          <h4>Test results</h4>
          ${renderTestList(result.tests)}
        </section>
        <section class="detail-block">
          <h4>Request</h4>
          ${renderRequestDetail(result)}
        </section>
      </div>
      <section class="detail-block">
        <h4>Response headers</h4>
        ${renderHeaderTable(result.headers)}
      </section>
      <section class="detail-block">
        <h4>Response body</h4>
        ${body}
      </section>
      <section class="detail-block">
        <h4>Logs</h4>
        <pre class="detail-body">${esc(logs)}</pre>
      </section>
    </div>`;
}

function renderReport(results) {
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
      <td>${esc(result.path?.join(" / ") || result.name)}</td>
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
      const open = detail.hidden;
      detail.hidden = !open;
      row.classList.toggle("open", open);
      row.querySelector(".row-caret").innerHTML = open ? "&#9662;" : "&#9656;";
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

/* Open the report window for the last run, or for the last sent request. */
function openReport() {
  const results = currentReportSource();
  if (!results.length) {
    toast("Run a request or a collection first", true);
    return;
  }
  renderReport(results);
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
  const results = currentReportSource();
  if (!results.length) return;
  download("postman-report.json", JSON.stringify({ summary: summarize(results), results }, null, 2), "application/json");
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

function exportHtml() {
  const results = currentReportSource();
  if (!results.length) return;
  const summary = summarize(results);
  const rows = results.map((result) => {
    const total = result.tests.length;
    const passCount = result.tests.filter((test) => test.passed).length;
    const status = result.error ? "ERROR" : result.status;
    return `<section class="req">
      <h3>${esc(result.method)} ${esc(result.url)} <span class="${result.error || passCount !== total ? "fail" : "pass"}">${esc(status ?? "-")} · ${result.timeMs} ms · ${formatBytes(result.size)}</span></h3>
      <p class="path">${esc(result.path?.join(" / ") || result.name)}</p>
      ${exportResultDetail(result)}
    </section>`;
  }).join("");

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>API test report</title>
  <style>
    body{font-family:system-ui,sans-serif;background:#12141a;color:#e6e8ee;padding:32px;max-width:960px;margin:auto}
    h1{margin:0 0 4px}.meta{color:#8b93a7;margin-bottom:24px}
    .cards{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:24px}
    .card{background:#1f232d;border:1px solid #2a2f3a;border-radius:8px;padding:12px 16px;min-width:110px}
    .card b{display:block;font-size:22px}.card span{color:#8b93a7;font-size:11px;text-transform:uppercase}
    .pass{color:#3fb950}.fail{color:#f85149}
    .req{border-top:1px solid #2a2f3a;padding:14px 0}.req h3{margin:0;font-size:14px;display:flex;gap:10px;flex-wrap:wrap}
    .req h3 span{font-weight:400;font-size:12px}.path{color:#8b93a7;font-size:12px;margin:4px 0}
    ul{padding-left:18px;font-size:13px}.err{color:#f85149;font-size:12px;white-space:pre-wrap}
    pre{background:#0e1016;padding:10px;border-radius:6px;overflow:auto;font-size:12px;white-space:pre-wrap;word-break:break-word}
    h4{margin:14px 0 6px;font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#8b93a7}
    table{width:100%;border-collapse:collapse;font-family:ui-monospace,SFMono-Regular,monospace;font-size:11px}
    td{padding:3px 6px;border-bottom:1px solid #2a2f3a;vertical-align:top;word-break:break-word}
    td:first-child{color:#79c0ff;width:32%}
  </style></head><body>
  <h1>API test report</h1>
  <div class="meta">${new Date().toLocaleString()}</div>
  <div class="cards">
    <div class="card"><b>${summary.total}</b><span>Requests</span></div>
    <div class="card"><b class="pass">${summary.passed}</b><span>Tests passed</span></div>
    <div class="card"><b class="fail">${summary.failed}</b><span>Tests failed</span></div>
    <div class="card"><b>${summary.errors}</b><span>Request errors</span></div>
    <div class="card"><b>${summary.duration} ms</b><span>Total time</span></div>
  </div>
  ${rows}
  </body></html>`;

  download("postman-report.html", html, "text/html");
}

/* ------------------------------------------------------------------ */
/* Environment editor                                                 */
/* ------------------------------------------------------------------ */
function renderEnvRows(values) {
  const wrap = $("#envRows");
  wrap.innerHTML = "";
  for (const entry of values) addEnvRow(entry.key || "", entry.value ?? "");
}

function addEnvRow(key = "", value = "") {
  const row = document.createElement("div");
  row.className = "env-row";
  row.innerHTML =
    '<input class="e-key" placeholder="key" spellcheck="false" />' +
    '<input class="e-value" placeholder="value" spellcheck="false" />' +
    '<button class="remove" title="Remove" type="button">&#10005;</button>';
  row.querySelector(".e-key").value = key;
  row.querySelector(".e-value").value = value;
  row.querySelector(".remove").addEventListener("click", () => row.remove());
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
    hideModal("envModal");
    toast(`Deleted environment "${env.name}"`);
  } catch (err) {
    toast(err.message, true);
  }
}

async function saveEnvironment() {
  const name = $("#envName").value.trim();
  if (!name) { toast("Environment name is required", true); return; }
  const values = $$("#envRows .env-row").map((row) => ({
    key: row.querySelector(".e-key").value.trim(),
    value: row.querySelector(".e-value").value,
    enabled: true,
  })).filter((entry) => entry.key);

  try {
    const saved = await api("/api/environments", {
      method: "POST",
      body: JSON.stringify({ id: state.editingEnvId, name, values }),
    });
    await loadEnvironments();
    state.activeEnvId = saved.id;
    renderEnvSelect();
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

function collectionExportPayload(name, raw) {
  const data = JSON.parse(JSON.stringify(raw || {}));
  data.info = data.info || {};
  data.info.name = name;
  data.info.schema = data.info.schema || "https://schema.getpostman.com/json/collection/v2.1.0/collection.json";
  return data;
}

function environmentExportPayload(env) {
  return {
    name: env.name,
    values: (env.values || []).map((entry) => ({
      key: entry.key,
      value: entry.value,
      enabled: entry.enabled !== false,
      type: "default",
    })),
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
  let data;
  try { data = JSON.parse(text); } catch { toast("That file is not valid JSON", true); return; }

  if (data && Array.isArray(data.values)) { await importEnvironmentData(data); return; }
  if (data && (Array.isArray(data.item) || data.info)) { await importCollectionData(data); return; }
  toast("Unrecognised file: expected a Postman collection or environment", true);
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
    const saved = await api("/api/environments", {
      method: "POST",
      body: JSON.stringify({ name: data.name || "Imported environment", values: data.values }),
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
const DEFAULT_DATASET_SCRIPT = 'return [\n  { name: "Ada", email: "ada@example.com" },\n  { name: "Grace", email: "grace@example.com" }\n];';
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

function openTestData() {
  if (state.datasets.length) selectDataset(state.datasets[0].id);
  else newDataset();
  showModal("testDataModal");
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
  $("#datasetScript").value = config.script ?? DEFAULT_DATASET_SCRIPT;
  $("#datasetRegex").value = config.pattern ?? "[\\w.+-]+@[\\w-]+\\.[\\w.]+";
  $("#datasetRegexFlags").value = config.flags ?? "g";
  $("#datasetRegexField").value = config.regexField ?? "email";
  $("#datasetSample").value = config.sample ?? "";
  $("#datasetRuleField").value = config.ruleField ?? "email";
  $("#datasetRule").value = config.rule ?? "email";
  $("#datasetRuleCount").value = String(config.count ?? 5);
  $("#deleteDatasetBtn").hidden = !draft.id;
  syncDatasetConfigVisibility();
  renderDatasetGrid();
  renderDatasetList();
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
    const input = document.createElement("input");
    input.className = "df-name";
    input.value = field;
    input.spellcheck = false;
    input.title = "Field name";
    input.addEventListener("change", () => renameDatasetField(index));
    th.appendChild(input);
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
    script: $("#datasetScript").value,
    pattern: $("#datasetRegex").value,
    flags: $("#datasetRegexFlags").value || "g",
    sample: $("#datasetSample").value,
    regexField: $("#datasetRegexField").value.trim() || "value",
    ruleField: $("#datasetRuleField").value.trim() || "value",
    rule: $("#datasetRule").value,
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

async function generateDatasetValues() {
  const draft = collectDatasetDraft();
  if (!draft) return;
  state.datasetDraft = draft;

  try {
    if (draft.mode === "script") {
      const fn = new AsyncFunction(draft.config.script || "");
      const result = await fn();
      if (!Array.isArray(result)) throw new Error("Script must return an array");
      const fields = [];
      for (const row of result) {
        if (!row || typeof row !== "object" || Array.isArray(row)) continue;
        for (const key of Object.keys(row)) if (!fields.includes(key)) fields.push(key);
      }
      if (!fields.length) throw new Error("Script returned no object rows");
      draft.fields = fields;
      draft.rows = result
        .filter((row) => row && typeof row === "object" && !Array.isArray(row))
        .map((row) => {
          const out = {};
          for (const field of fields) out[field] = row[field] == null ? "" : String(row[field]);
          return out;
        });
    } else if (draft.mode === "regex") {
      if (!draft.config.pattern) throw new Error("Regex pattern is required");
      if (!draft.config.sample) throw new Error("Add sample text to extract matches from");
      let flags = draft.config.flags || "g";
      if (!flags.includes("g")) flags += "g";
      const regex = new RegExp(draft.config.pattern, flags);
      const field = draft.config.regexField;
      const rows = Array.from(draft.config.sample.matchAll(regex), (match) => ({ [field]: match[0] }));
      if (!rows.length) throw new Error("No matches found in the sample text");
      draft.fields = [field];
      draft.rows = rows;
    } else if (draft.mode === "rule") {
      const count = Math.min(Math.max(Number(draft.config.count) || 1, 1), 500);
      const field = draft.config.ruleField;
      draft.fields = [field];
      draft.rows = Array.from({ length: count }, (_, index) => ({ [field]: ruleValue(draft.config.rule, index) }));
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
/* Test matrix                                                        */
/* ------------------------------------------------------------------ */
function renderMatrixList() {
  const list = $("#matrixList");
  if (!list) return;
  list.innerHTML = "";
  if (!state.matrices.length) {
    list.innerHTML = '<p class="empty">No matrices yet.</p>';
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
    name: "New matrix",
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

function openTestMatrix() {
  if (state.matrices.length) selectMatrix(state.matrices[0].id);
  else newMatrix();
  showModal("testMatrixModal");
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
  if (!draft) { wrap.innerHTML = '<p class="empty">Create a matrix to get started.</p>'; return; }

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
  if (!draft.collectionId) { toast("Choose a collection for the matrix", true); return; }
  if (!draft.datasetId) { toast("Choose test data for the matrix", true); return; }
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
    toast(`Saved matrix "${saved.name}"`);
  } catch (err) {
    toast(err.message, true);
  }
}

async function deleteMatrix() {
  const draft = state.matrixDraft;
  if (!draft?.id) return;
  if (!window.confirm(`Delete matrix "${draft.name}"?`)) return;
  try {
    await api(`/api/testdata/matrices/${draft.id}`, { method: "DELETE" });
    await loadTestData();
    if (state.matrices.length) selectMatrix(state.matrices[0].id);
    else newMatrix();
    toast(`Deleted matrix "${draft.name}"`);
  } catch (err) {
    toast(err.message, true);
  }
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

function wireEditor() {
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
    } else {
      state.selected.request.url = value;
    }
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
}

function wireResponseSide() {
  let stored = null;
  try { stored = localStorage.getItem("mp-response-side"); } catch { /* storage unavailable */ }
  applyResponseSide(stored === "right" ? "right" : "bottom");
  const btn = $("#responseLayoutBtn");
  if (!btn) return;
  btn.addEventListener("click", () => {
    const next = currentResponseSide() === "right" ? "bottom" : "right";
    applyResponseSide(next);
    try { localStorage.setItem("mp-response-side", next); } catch { /* storage unavailable */ }
  });
}

function wireTheme() {
  applyTheme(currentTheme());
  $("#themeToggleBtn").addEventListener("click", () => {
    const next = currentTheme() === "light" ? "dark" : "light";
    applyTheme(next);
    try { localStorage.setItem("mp-theme", next); } catch { /* storage unavailable */ }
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

function init() {
  wireTabs();
  wireEditor();
  wireTheme();
  wireResponseSide();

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

  $("#importBtn").addEventListener("click", () => $("#importFile").click());
  $("#importFile").addEventListener("change", (event) => {
    const file = event.target.files[0];
    if (file) importFile(file);
    event.target.value = "";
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
    renderCollectionList();
    renderTree();
    renderTabs();
    clearEditor();
  });

  $("#formatBodyBtn").addEventListener("click", beautifyBody);
  $("#starterTestsBtn").addEventListener("click", insertStarterTests);

  wireMoreMenu();
  $("#testDataBtn").addEventListener("click", openTestData);
  $("#testMatrixBtn").addEventListener("click", openTestMatrix);
  $("#exportBtn").addEventListener("click", openExportModal);
  $("#exportAllCollectionsBtn").addEventListener("click", () => toggleExportAll("Collection"));
  $("#exportAllEnvironmentsBtn").addEventListener("click", () => toggleExportAll("Environment"));
  $("#exportCollectionList").addEventListener("change", syncExportButtons);
  $("#exportEnvironmentList").addEventListener("change", syncExportButtons);
  $("#exportSelectedBtn").addEventListener("click", exportSelected);
  $("#moveRequestBtn").addEventListener("click", moveRequestToFolder);

  $("#fullscreenTestsBtn").addEventListener("click", () => toggleEditorFullscreen("tests", $("#fullscreenTestsBtn")));
  $("#fullscreenPreBtn").addEventListener("click", () => toggleEditorFullscreen("prerequest", $("#fullscreenPreBtn")));
  $("#newDatasetBtn").addEventListener("click", newDataset);
  $("#datasetMode").addEventListener("change", () => {
    if (!state.datasetDraft) return;
    state.datasetDraft.mode = $("#datasetMode").value;
    syncDatasetConfigVisibility();
  });
  $("#generateDatasetBtn").addEventListener("click", generateDatasetValues);
  $("#addDatasetFieldBtn").addEventListener("click", addDatasetField);
  $("#addDatasetRowBtn").addEventListener("click", addDatasetRow);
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
  });

  $$("[data-close]").forEach((button) => {
    button.addEventListener("click", () => hideModal(button.dataset.close));
  });
  $$(".modal").forEach((modal) => {
    modal.addEventListener("click", (event) => {
      if (event.target === modal) modal.hidden = true;
    });
  });

  loadCollections()
    .then(() => loadEnvironments())
    .then(() => loadTestData())
    .then(() => {
      if (state.collections.length) selectCollection(state.collections[0].id);
    })
    .catch((err) => toast(err.message, true));
}

document.addEventListener("DOMContentLoaded", init);