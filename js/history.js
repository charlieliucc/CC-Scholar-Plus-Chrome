"use strict";

const save = document.getElementById("save");
const exportButton = document.getElementById("export");
const message = document.getElementById("message");
const historyList = document.getElementById("history");
const detailPane = document.getElementById("record-detail");
const splitLayout = matchMedia("(min-width: 56rem)");
let detailKey;
let renderedDetail;
let currentSummary;
const empty = document.getElementById("empty");
const sourceFilter = document.getElementById("source");
const sourceShortLabel = document.getElementById("source-short-label");
const filterSummary = document.getElementById("filter-summary");
const clearFilters = document.getElementById("clear-filters");
const shortSourceLabels = {
  wos: "WoS",
  tandfonline: "Taylor & Francis",
  wiley: "Wiley",
};
const searchInput = document.getElementById("history-search");
const projectFilter = document.getElementById("project-filter");
const dateFrom = document.getElementById("date-from");
const dateTo = document.getElementById("date-to");
const snapshotFilter = document.getElementById("snapshot-filter");
const historyTab = document.getElementById("history-tab");
const historyUrl = new URL(location.href);
snapshotFilter.checked = historyUrl.searchParams.get("snapshots") === "1";
historyTab.href = historyUrl.href;
const favorites = document.getElementById("favorites");
const filterButton = document.getElementById("filter");
const selectRecords = document.getElementById("select-records");
const selectAll = document.getElementById("select-all");
const selectionBar = document.getElementById("selection-bar");
const selectionCount = document.getElementById("selection-count");
const deleteSelected = document.getElementById("delete-selected");
const deleteDialog = document.getElementById("delete-confirmation");
const deleteCommit = document.getElementById("delete-commit");
const deleteCancel = document.getElementById("delete-cancel");
const deleteStatus = document.getElementById("delete-status");
const selectedRecords = new Set();
let selecting = false;
let keysToDelete = [];
const annotation = document.getElementById("annotation");
const recordProject = document.getElementById("record-project");
const recordNote = document.getElementById("record-note");
const annotationStatus = document.getElementById("annotation-status");
const annotationSave = document.getElementById("annotation-save");
const groupStates = { day: new Map(), week: new Map() };
const matchingStates = new Map();
const openRecords = new Set();
const groupNodes = new Map();
const recordNodes = new Map();
const dayLabel = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric" });
const fullDayLabel = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric" });
const weekday = new Intl.DateTimeFormat("zh-CN", { weekday: "short" });
let grouping = "day";
let loadRevision = 0;
let statusTimeout;
let editingKey;
let viewChanged = false;
const publisherOptions = document.createElement("optgroup");
publisherOptions.label = "出版商网站";
for (const [site, { label }] of Object.entries(CCSearchHistory.sites)) {
  const option = new Option(label, site);
  if (Object.hasOwn(CCSearchHistory.publishers, site)) publisherOptions.append(option);
  else sourceFilter.add(option);
}
sourceFilter.append(publisherOptions);
sourceFilter.add(new Option("手动记录", "manual"));
sourceFilter.add(new Option("网页", "web"));
const localDate = new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: "short" });
const localTime = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
const numberFormat = new Intl.NumberFormat();
let records = [];
let snapshotsByRecord = new Map();
let snapshotsUnavailable = false;

function notify(text, error = false) {
  clearTimeout(statusTimeout);
  message.textContent = text;
  message.hidden = !text;
  message.toggleAttribute("data-error", error);
  if (text && !error) statusTimeout = setTimeout(() => notify(""), 2200);
}

function element(tag, text, className) {
  const result = document.createElement(tag);
  if (text) result.textContent = text;
  if (className) result.className = className;
  return result;
}

async function copyText(text, confirmation = "已复制检索式") {
  try {
    await navigator.clipboard.writeText(text);
    notify(confirmation);
    return true;
  } catch {
    notify("复制失败，可从导出的 JSON 中查看。", true);
    return false;
  }
}

function filterText(record) {
  if (record.site === "web" || record.site === "manual") return "";
  if (record.filterLabels?.length) return record.filterLabels.join("；");
  if (!Array.isArray(record.filters)) return Array.isArray(record.filterLabels) ? "" : "筛选条件未读取到";
  return record.filters.map(filter => {
    const values = Array.isArray(filter?.value) ? filter.value.join(" / ") : filter?.value;
    return [filter?.index, values].filter(Boolean).join(" · ");
  }).join("；");
}

function formatSets(sets, prefix = "") {
  return (sets ?? []).flatMap(set => {
    const label = prefix + set.reference;
    const filters = filterText(set);
    return [
      label + "  " + (set.queryText || "集合定义未读取到") + (set.queryText && filters ? "  [" + filters + "]" : ""),
      ...formatSets(set.sets, label + " / "),
    ];
  });
}

function resultCountText(record) {
  if (record.site === "web" || record.site === "manual") return "";
  if (!Number.isSafeInteger(record.resultCount)) return "结果数未读取到";
  const count = numberFormat.format(record.resultCount);
  return record.site === "labs" ? "已加载 " + count + " 条" : count + " 个结果";
}

function sourceName(record) {
  return CCSearchHistory.sites[record.site ?? "wos"]?.label ?? record.database;
}

function formatSavedAt(value) {
  const date = new Date(value);
  return localDate.format(date) + ", " + localTime.format(date);
}

function copySnapshot(record) {
  if (record.site === "web") return [record.queryText, formatSavedAt(record.savedAt), record.url].join("\n");
  if (record.site === "manual") return [record.queryText, record.pageTitle, formatSavedAt(record.savedAt), record.url].filter(Boolean).join("\n");
  const { editions, timespan, options } = record.scope ?? {};
  const scope = [
    sourceName(record),
    Array.isArray(editions) && editions.length ? editions.join(" / ") : "",
    timespan?.start || timespan?.end ? [timespan.start, timespan.end].filter(Boolean).join(" – ") : "",
    options?.lemmatize === "Off" ? "精确检索" : "",
  ].filter(Boolean).join(" · ");

  return [
    record.queryText,
    scope,
    "筛选  " + (filterText(record) || "无"),
    ...formatSets(record.sets),
    "结果  " + resultCountText(record),
    "保存于  " + formatSavedAt(record.savedAt),
    ...(record.project ? ["项目  " + record.project] : []),
    ...(record.note ? ["备注  " + record.note] : []),
    record.url,
  ].join("\n");
}

function dateKey(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((value, index) =>
    String(value).padStart(index ? 2 : 4, "0")).join("-");
}

function shiftedDate(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12);
}

function startOfWeek(date) {
  return shiftedDate(date, -((date.getDay() + 6) % 7));
}

function groupTitle(date, now) {
  const displayDate = value => (value.getFullYear() === now.getFullYear() ? dayLabel : fullDayLabel).format(value);
  const key = dateKey(date);
  if (grouping === "day") {
    if (key === dateKey(now)) return "今天 · " + displayDate(date);
    if (key === dateKey(shiftedDate(now, -1))) return "昨天 · " + displayDate(date);
    return displayDate(date) + " " + weekday.format(date);
  }
  const currentWeek = startOfWeek(now);
  const end = shiftedDate(date, 6);
  const prefix = key === dateKey(currentWeek) ? "本周 · "
    : key === dateKey(shiftedDate(currentWeek, -7)) ? "上周 · " : "";
  const ending = date.getFullYear() === end.getFullYear() && date.getMonth() === end.getMonth()
    ? end.getDate() + "日" : displayDate(end);
  return prefix + displayDate(date) + "–" + ending;
}

function annotate(key, record) {
  editingKey = key;
  recordProject.value = record.project ?? "";
  recordNote.value = record.note ?? "";
  annotationStatus.hidden = true;
  annotation.showModal();
}

function action(text, handler, className = "") {
  const button = element("button", text, className);
  button.type = "button";
  button.onclick = handler;
  return button;
}

function resultLink(label, url) {
  const link = element("a", label);
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

async function replayLabs(button, query) {
  button.disabled = true;
  notify("正在打开 Scholar Labs…");
  try {
    const result = await chrome.runtime.sendMessage({ type: "replay-labs-history", query });
    if (!result?.ok) throw new Error("Could not open Scholar Labs");
  } catch {
    notify("无法打开 Scholar Labs。可复制检索式后手动重搜。", true);
  } finally {
    button.disabled = false;
  }
}

function makeCopyButton(record) {
  const copy = action("", async () => {
    if (!await copyText(record.site === "web" ? record.url : record.queryText,
      record.site === "web" ? "已复制网页链接" : "已复制检索式")) return;
    copy.dataset.copied = "";
    setTimeout(() => delete copy.dataset.copied, 850);
  }, "quick-copy");
  copy.title = record.site === "web" ? "复制网页链接" : "复制检索式";
  copy.setAttribute("aria-label", copy.title);
  copy.innerHTML = '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>';
  return copy;
}

function makeFavoriteButton(key, record) {
  const favorite = record.favorite === true;
  let pending = false;
  const button = action("", async () => {
    if (pending) return;
    pending = true;
    try {
      const response = await chrome.runtime.sendMessage({ type: "favorite-search", key, favorite: !favorite });
      if (!response?.ok) throw new Error("Could not update favorite");
      await load();
    } catch {
      notify("无法更新收藏，请重试。", true);
    } finally {
      pending = false;
    }
  }, "quick-favorite");
  button.title = favorite ? "取消收藏" : "收藏检索记录";
  button.setAttribute("aria-label", "收藏检索记录");
  button.setAttribute("aria-pressed", String(favorite));
  button.innerHTML = '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M6 6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v14l-6-4-6 4z"/></svg>';
  return button;
}

function toggleRecordSelection(key, checked) {
  if (checked) selectedRecords.add(key);
  else selectedRecords.delete(key);
  updateSelection(filteredRecords());
}

function appendRecordMetadata(target, key, record) {
  const source = sourceName(record);
  if (source) target.append(element("span", source));
  const count = resultCountText(record);
  if (count) target.append(element("span", count, "result-count"));
  if (record.project) {
    const project = element("span", record.project, "summary-project");
    project.title = record.project;
    target.append(project);
  }
  if (snapshotsByRecord.has(key)) target.append(element("span", "有快照", "summary-snapshot"));
}

function renderRecord(key, record, showFilters) {
  const item = element("li", "", "entry");
  item.dataset.key = key;
  const disclosure = element("details");
  disclosure.open = !splitLayout.matches && !selecting && openRecords.has(key);
  const summary = element("summary", "", "entry-summary");
  const date = new Date(record.savedAt);
  const time = element("time", localTime.format(date), "entry-time");
  time.dateTime = record.savedAt;
  if (grouping === "week") time.append(element("span", dayLabel.format(date), "entry-date"));

  const content = element("span", "", "entry-content");
  const query = element("span", record.queryText, "query-preview");
  const meta = element("span", "", "summary-line");
  appendRecordMetadata(meta, key, record);
  content.append(query, meta);
  const filters = filterText(record);
  if (showFilters && record.site !== "web" && record.site !== "manual") {
    content.append(element("span", filters || "无已保存筛选条件", "filter-preview"));
  }
  const arrow = element("span", "", "chevron");
  arrow.setAttribute("aria-hidden", "true");
  summary.append(time, content, arrow);
  summary.onclick = event => {
    event.preventDefault();
    if (selecting) {
      toggleRecordSelection(key, !selectedRecords.has(key));
      return;
    }
    if (splitLayout.matches) {
      detailKey = key;
      renderRecordDetail();
      if (event.detail === 0) detailPane.querySelector("h2")?.focus();
      return;
    }
    const selection = document.getSelection();
    if (disclosure.open && event.detail && selection && !selection.isCollapsed && query.contains(selection.anchorNode)) return;
    disclosure.open = !disclosure.open;
    if (disclosure.open) openRecords.add(key);
    else openRecords.delete(key);
  };

  disclosure.append(summary);
  if (!splitLayout.matches) disclosure.append(renderRecordBody(key, record, filters));
  const select = element("input");
  select.type = "checkbox";
  select.setAttribute("aria-label", "选择 " + record.queryText.replace(/\s+/gu, " ").slice(0, 100));
  select.onchange = () => toggleRecordSelection(key, select.checked);
  const tools = element("div", "", "entry-tools");
  tools.append(makeFavoriteButton(key, record), makeCopyButton(record));
  select.hidden = !selecting;
  tools.hidden = selecting;
  item.append(select, disclosure, tools);
  return item;
}

function renderRecordBody(key, record, filters) {
  const body = element("div", "", "record-body");
  if (record.queryCapture === "as-typed") body.append(element("p", "站点输入式", "record-info"));
  if (record.site === "manual" && record.pageTitle) body.append(element("p", record.pageTitle, "record-info"));
  if (filters) body.append(element("p", filters, "record-info"));
  if (record.sets?.length) {
    const sets = element("details", "", "record-info");
    sets.append(element("summary", "检索集合"), element("p", formatSets(record.sets).join("\n"), "query"));
    body.append(sets);
  }
  if (record.note) body.append(element("p", record.note, "record-info query"));

  const actions = element("div", "", "record-actions");
  const url = URL.parse(record.url);
  if (url && ["http:", "https:"].includes(url.protocol)) {
    const labsEntry = record.site === "labs" && CCSearchHistory.scholarSearch(url)?.queryId === null;
    const label = record.site === "labs" ? (labsEntry ? "打开 Scholar Labs" : "打开原会话")
      : record.site === "web" || record.site === "manual" ? "打开原网页" : "打开原结果";
    actions.append(resultLink(label, url));
  }
  const snapshot = snapshotsByRecord.get(key);
  if (snapshot) {
    actions.append(resultLink("查看快照", "web-snapshot.html?id=" + encodeURIComponent(snapshot.id)));
  }
  const replay = CCSearchHistory.replayUrl(record);
  if (replay) actions.append(resultLink("重新检索", replay));
  if (record.site === "labs" && record.queryText.trim()) {
    const originalQuery = typeof record.labsOriginalQuery === "string" && record.labsOriginalQuery.trim()
      ? record.labsOriginalQuery : record.queryText.trim().split("\n", 1)[0];
    const replayButton = action("用原问题重新检索", () => void replayLabs(replayButton, originalQuery));
    actions.append(replayButton);
  }
  if (record.site !== "web") {
    actions.append(action("复制检索记录", () => void copyText(copySnapshot(record), "已复制检索记录")));
  }
  actions.append(action("项目与备注", () => annotate(key, record)));
  const remove = action("删除", () => confirmDelete([key]), "delete-record");
  actions.append(remove);
  body.append(actions);
  return body;
}

function renderRecordDetail() {
  const hadFocus = detailPane.contains(document.activeElement);
  currentSummary?.removeAttribute("aria-current");
  currentSummary?.removeAttribute("aria-controls");
  currentSummary = undefined;
  if (!splitLayout.matches || selecting || !recordNodes.size) {
    detailPane.hidden = true;
    detailPane.replaceChildren();
    renderedDetail = undefined;
    if (hadFocus && !selecting) {
      const summary = recordNodes.get(detailKey)?.node.querySelector(".entry-summary");
      (summary ?? searchInput).focus({ preventScroll: true });
    }
    return;
  }

  let entry = recordNodes.get(detailKey);
  if (!entry?.node.getClientRects().length) {
    detailKey = historyList.querySelector(".time-group > details[open] .entry")?.dataset.key;
    entry = recordNodes.get(detailKey);
  }
  detailPane.hidden = false;
  currentSummary = entry?.node.querySelector(".entry-summary");
  currentSummary?.setAttribute("aria-current", "true");
  currentSummary?.setAttribute("aria-controls", detailPane.id);
  if (entry === renderedDetail && detailPane.hasChildNodes()) return;

  renderedDetail = entry;
  if (!entry) {
    detailPane.replaceChildren(element("p", "展开日期并选择一条记录。", "detail-empty"));
    if (hadFocus) historyList.focus({ preventScroll: true });
    return;
  }
  const { record } = entry;
  const heading = element("h2", record.queryText, "detail-query");
  heading.tabIndex = -1;
  const metadata = element("p", "", "summary-line");
  appendRecordMetadata(metadata, detailKey, record);
  const time = element("time", formatSavedAt(record.savedAt), "detail-time");
  time.dateTime = record.savedAt;
  detailPane.replaceChildren(time, heading, metadata, renderRecordBody(detailKey, record, filterText(record)));
  detailPane.scrollTop = 0;
  if (hadFocus) heading.focus({ preventScroll: true });
}

detailPane.addEventListener("keydown", event => {
  if (event.key !== "Escape" || !currentSummary) return;
  event.preventDefault();
  currentSummary.focus({ preventScroll: true });
});


function syncChildren(parent, children) {
  let cursor = parent.firstElementChild;
  for (const child of children) {
    if (child === cursor) cursor = cursor.nextElementSibling;
    else parent.insertBefore(child, cursor);
  }
  while (cursor) {
    const next = cursor.nextElementSibling;
    cursor.remove();
    cursor = next;
  }
}

function favoritesOnly() {
  return favorites.getAttribute("aria-pressed") === "true";
}

function hasActiveFilters() {
  return Boolean(snapshotFilter.checked || favoritesOnly() || searchInput.value.trim()
    || sourceFilter.value || projectFilter.value || dateFrom.value || dateTo.value);
}

function makeGroup(id) {
  const root = element("li", "", "time-group");
  root.dataset.group = id;
  const details = element("details");
  const summary = element("summary");
  const arrow = element("span", "", "chevron");
  arrow.setAttribute("aria-hidden", "true");
  const title = element("span");
  const count = element("span", "", "group-count");
  const rows = element("ol", "", "group-rows");
  summary.append(arrow, title, count);
  summary.onclick = event => {
    event.preventDefault();
    details.open = !details.open;
    const states = hasActiveFilters() ? matchingStates : groupStates[grouping];
    states.set(id, details.open);
    renderRecordDetail();
  };
  details.append(summary, rows);
  root.append(details);
  return { root, details, title, count, rows, summary };
}

function normalized(text) {
  return String(text ?? "").normalize("NFKC").toLocaleLowerCase().replace(/\s+/gu, " ").trim();
}

function filterDateRange() {
  const from = dateFrom.value;
  const to = dateTo.value;
  return from && to && from > to ? [to, from] : [from, to];
}

function filteredRecords() {
  const terms = normalized(searchInput.value).split(" ").filter(Boolean);
  const source = sourceFilter.value;
  const project = projectFilter.value;
  const [lower, upper] = filterDateRange();
  const onlyFavorites = favoritesOnly();
  return records.filter(([key, record]) => {
    if (snapshotFilter.checked && !snapshotsByRecord.has(key)) return false;
    if (onlyFavorites && record.favorite !== true) return false;
    if (source && (record.site ?? "wos") !== source) return false;
    if (project && (project === "none" ? Boolean(record.project) : "name:" + record.project !== project)) return false;
    const day = lower || upper ? dateKey(new Date(record.savedAt)) : "";
    if ((lower && day < lower) || (upper && day > upper)) return false;
    if (!terms.length) return true;
    const haystack = normalized([record.queryText, filterText(record), sourceName(record), record.project, record.note,
      record.pageTitle, record.site === "web" || record.site === "manual" ? record.url : null,
      ...formatSets(record.sets)].filter(Boolean).join("\n"));
    return terms.every(term => haystack.includes(term));
  });
}

function updateProjectOptions() {
  const previous = projectFilter.value;
  const projects = [...new Set(records.map(([, record]) => record.project).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "zh-CN"));
  projectFilter.replaceChildren(new Option("全部项目", ""), new Option("未归类", "none"),
    ...projects.map(name => new Option(name, "name:" + name)));
  projectFilter.value = [...projectFilter.options].some(option => option.value === previous) ? previous : "";
  document.getElementById("project-names").replaceChildren(...projects.map(name => new Option(name)));
}

async function load() {
  const revision = ++loadRevision;
  const keys = chrome.storage.local.getKeys ? await chrome.storage.local.getKeys() : null;
  const [storage, snapshots] = await Promise.all([
    chrome.storage.local.get(keys ? keys.filter(key => key.startsWith("search:")) : null),
    CCWebSnapshots.list().catch(() => null),
  ]);
  if (revision !== loadRevision) return;
  snapshotsUnavailable = snapshots === null;
  if (snapshots) {
    const newest = new Map();
    for (const snapshot of snapshots) {
      const previous = newest.get(snapshot.recordKey);
      if (!previous || previous.capturedAt < snapshot.capturedAt) newest.set(snapshot.recordKey, snapshot);
    }
    snapshotsByRecord = newest;
  }
  records = Object.entries(storage).filter(([key, value]) => key.startsWith("search:") && value && !value.deleted
    && typeof value.queryText === "string" && Number.isFinite(Date.parse(value.savedAt)))
    .sort(([, a], [, b]) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
  updateProjectOptions();
  renderList();
}

function recordSearchKey(record) {
  return JSON.stringify([record.site ?? "wos", normalized(record.queryText)]);
}

function scrollAnchor() {
  if (!historyList.scrollTop) return null;
  const top = historyList.getBoundingClientRect().top;
  for (const node of historyList.querySelectorAll(".time-group > details > summary, .entry > details > summary")) {
    if (!node.getClientRects().length || node.getBoundingClientRect().bottom <= top) continue;
    const entry = node.closest("[data-key]");
    const id = entry?.dataset.key ?? node.closest("[data-group]").dataset.group;
    return { id, entry: Boolean(entry), top: node.getBoundingClientRect().top };
  }
  return null;
}

function renderFilterSummary(count) {
  const source = sourceFilter.selectedOptions[0];
  sourceShortLabel.textContent = shortSourceLabels[source.value] ?? source.text;
  sourceFilter.title = source.text;

  const [from, to] = filterDateRange();
  const parts = [];
  if (projectFilter.value) parts.push("项目 " + projectFilter.selectedOptions[0].text);
  if (from && to) parts.push(from === to ? from : from + " 至 " + to);
  else if (from) parts.push(from + " 起");
  else if (to) parts.push("截至 " + to);
  clearFilters.disabled = parts.length === 0;
  if (snapshotFilter.checked) parts.unshift("有快照");
  filterButton.classList.toggle("has-filters", parts.length > 0);
  filterSummary.hidden = !hasActiveFilters();
  const summary = [...parts, numberFormat.format(count) + " 条匹配"].join(" · ");
  if (filterSummary.textContent !== summary) filterSummary.textContent = summary;
}

function emptyHistoryText() {
  if (snapshotFilter.checked) {
    if (snapshotsUnavailable) return "暂时无法读取网页快照。";
    if (!records.some(([key]) => snapshotsByRecord.has(key))) return "暂无网页快照。";
    return "没有符合筛选条件的网页快照。";
  }
  if (favoritesOnly() && !records.some(([, record]) => record.favorite === true)) return "暂无收藏的检索记录。";
  return records.length ? "没有符合筛选条件的记录。" : "暂无检索记录。";
}

function renderList({ resetScroll = false } = {}) {
  const anchor = resetScroll ? null : scrollAnchor();
  const active = document.activeElement;
  const focusedKey = active?.closest("[data-key]")?.dataset.key;
  const focusedGroup = active?.closest("[data-group]")?.dataset.group;
  const now = new Date();
  const visible = filteredRecords();
  const groups = new Map();
  for (const [key, record] of visible) {
    const date = new Date(record.savedAt);
    const start = grouping === "day" ? date : startOfWeek(date);
    const id = grouping + ":" + dateKey(start);
    if (!groups.has(id)) groups.set(id, { date: start, rows: [] });
    groups.get(id).rows.push([key, record]);
  }

  const searching = Boolean(searchInput.value.trim());
  const states = hasActiveFilters() ? matchingStates : groupStates[grouping];
  if (!searching) {
    if (grouping === "day") {
      for (const date of [now, shiftedDate(now, -1)]) {
        const id = "day:" + dateKey(date);
        if (groups.has(id) && !states.has(id)) states.set(id, true);
      }
    }
    const latest = groups.keys().next().value;
    if (latest && ![...groups.keys()].some(id => states.has(id))) states.set(latest, true);
  }
  const roots = [];
  const visibleKeys = new Set();
  for (const [id, { date, rows }] of groups) {
    let group = groupNodes.get(id);
    if (!group) {
      group = makeGroup(id);
      groupNodes.set(id, group);
    }
    group.title.textContent = groupTitle(date, now);
    group.count.textContent = numberFormat.format(rows.length) + " 条记录";
    group.details.open = states.get(id) ?? searching;
    const sameSearch = new Map();
    for (const [, record] of rows) {
      const key = recordSearchKey(record);
      sameSearch.set(key, (sameSearch.get(key) ?? 0) + 1);
    }
    syncChildren(group.rows, rows.map(([key, record]) => {
      visibleKeys.add(key);
      const showFilters = sameSearch.get(recordSearchKey(record)) > 1;
      const signature = JSON.stringify([grouping, showFilters, selecting, splitLayout.matches, record, snapshotsByRecord.get(key)?.id]);
      let entry = recordNodes.get(key);
      if (entry?.signature !== signature) {
        entry = { signature, record, node: renderRecord(key, record, showFilters) };
        recordNodes.set(key, entry);
      }
      return entry.node;
    }));
    roots.push(group.root);
  }
  syncChildren(historyList, roots);
  for (const id of groupNodes.keys()) if (!groups.has(id)) groupNodes.delete(id);
  for (const key of recordNodes.keys()) if (!visibleKeys.has(key)) recordNodes.delete(key);

  empty.hidden = visible.length > 0;
  if (!visible.length) empty.textContent = emptyHistoryText();
  exportButton.disabled = visible.length === 0;
  updateSelection(visible);
  renderRecordDetail();
  renderFilterSummary(visible.length);
  if (resetScroll) historyList.scrollTop = 0;
  if (anchor) {
    const node = anchor.entry ? recordNodes.get(anchor.id)?.node.querySelector("summary") : groupNodes.get(anchor.id)?.summary;
    if (node?.getClientRects().length) historyList.scrollTop += node.getBoundingClientRect().top - anchor.top;
  }
  if (!active?.isConnected && focusedGroup) {
    const favoriteHadFocus = active.classList.contains("quick-favorite");
    const entry = recordNodes.get(focusedKey)?.node.querySelector(favoriteHadFocus ? ".quick-favorite" : "summary");
    const fallback = visible.length ? historyList : favoritesOnly() ? favorites : searchInput;
    (entry?.getClientRects().length ? entry : groupNodes.get(focusedGroup)?.summary ?? fallback)
      .focus({ preventScroll: true });
  }
}

function updateSelection(visible) {
  const validKeys = new Set(visible.map(([key]) => key));
  for (const key of selectedRecords) {
    if (!validKeys.has(key)) selectedRecords.delete(key);
  }
  for (const [key, entry] of recordNodes) {
    entry.node.firstElementChild.checked = selectedRecords.has(key);
  }
  selectRecords.disabled = !selecting && !visible.length;
  selectRecords.textContent = selecting ? "完成" : "选择";
  selectRecords.setAttribute("aria-pressed", String(selecting));
  selectionBar.hidden = !selecting;
  historyList.classList.toggle("is-selecting", selecting);
  selectAll.disabled = !visible.length;
  selectAll.textContent = visible.length && visible.length === selectedRecords.size ? "取消全选"
    : hasActiveFilters() ? "全选筛选结果" : "全选记录";
  selectionCount.textContent = "已选 " + numberFormat.format(selectedRecords.size) + " 条";
  deleteSelected.disabled = !selectedRecords.size;
}

splitLayout.addEventListener("change", () => renderList());

selectRecords.onclick = () => {
  selecting = !selecting;
  if (!selecting) selectedRecords.clear();
  renderList();
};
selectAll.onclick = () => {
  const visible = filteredRecords();
  if (visible.length === selectedRecords.size) selectedRecords.clear();
  else for (const [key] of visible) selectedRecords.add(key);
  updateSelection(visible);
};
function confirmDelete(keys) {
  keysToDelete = keys;
  const hasSnapshots = keysToDelete.some(key => snapshotsByRecord.has(key));
  const description = keysToDelete.length === 1
    ? "确定删除这条记录？"
    : "确定删除这 " + numberFormat.format(keysToDelete.length) + " 条记录？";
  const favoriteCount = keysToDelete.filter(key => recordNodes.get(key)?.record.favorite === true).length;
  document.getElementById("delete-description").textContent = description
    + (favoriteCount ? "其中收藏 " + numberFormat.format(favoriteCount) + " 条。" : "")
    + (hasSnapshots ? "关联的网页快照也会删除。" : "");
  deleteStatus.hidden = true;
  deleteDialog.showModal();
}
deleteSelected.onclick = () => confirmDelete([...selectedRecords]);
deleteCancel.onclick = () => deleteDialog.close();
deleteDialog.addEventListener("cancel", event => {
  if (deleteCommit.disabled) event.preventDefault();
});
document.getElementById("delete-form").onsubmit = async event => {
  event.preventDefault();
  deleteCommit.disabled = deleteCancel.disabled = true;
  deleteStatus.hidden = true;
  try {
    const response = await chrome.runtime.sendMessage({ type: "delete-searches", keys: keysToDelete });
    if (!response?.ok) throw new Error("Could not delete searches");
    selecting = false;
    selectedRecords.clear();
    deleteDialog.close();
    await load();
    (selectRecords.disabled ? searchInput : selectRecords).focus({ preventScroll: true });
    notify("已删除 " + numberFormat.format(response.count) + " 条记录");
  } catch {
    deleteStatus.textContent = "删除失败，请重试。";
    deleteStatus.hidden = false;
  } finally {
    deleteCommit.disabled = deleteCancel.disabled = false;
  }
};

function changeFilters() {
  matchingStates.clear();
  renderList({ resetScroll: true });
}

favorites.onclick = () => {
  favorites.setAttribute("aria-pressed", String(!favoritesOnly()));
  changeFilters();
};
for (const control of [sourceFilter, projectFilter, dateFrom, dateTo]) control.addEventListener("change", changeFilters);
snapshotFilter.addEventListener("change", () => {
  if (snapshotFilter.checked) historyUrl.searchParams.set("snapshots", "1");
  else historyUrl.searchParams.delete("snapshots");
  window.history.replaceState(window.history.state, "", historyUrl);
  historyTab.href = historyUrl.href;
  changeFilters();
});
searchInput.addEventListener("input", changeFilters);
clearFilters.onclick = () => {
  projectFilter.value = dateFrom.value = dateTo.value = "";
  changeFilters();
  document.getElementById("filter-options").hidePopover();
  filterButton.focus({ preventScroll: true });
};
for (const input of document.querySelectorAll('[name="grouping"]')) {
  input.addEventListener("change", () => {
    if (!input.checked) return;
    viewChanged = true;
    grouping = input.value;
    renderList({ resetScroll: true });
    void chrome.storage.local.set({ [CCSearchHistory.groupingKey]: grouping })
      .catch(() => notify("无法记住分组方式。", true));
  });
}

document.getElementById("annotation-cancel").onclick = () => annotation.close();
annotation.addEventListener("cancel", event => {
  if (annotationSave.disabled) event.preventDefault();
});
document.getElementById("annotation-form").onsubmit = async event => {
  event.preventDefault();
  annotationSave.disabled = true;
  document.getElementById("annotation-cancel").disabled = true;
  annotationStatus.hidden = true;
  try {
    const response = await chrome.runtime.sendMessage({
      type: "annotate-search", key: editingKey, project: recordProject.value, note: recordNote.value,
    });
    if (!response?.ok) throw new Error("Could not update search");
    annotation.close();
    await load();
    notify("已保存项目与备注");
  } catch {
    annotationStatus.textContent = "保存失败，请重试。";
    annotationStatus.hidden = false;
  } finally {
    annotationSave.disabled = false;
    document.getElementById("annotation-cancel").disabled = false;
  }
};

CCSearchSaveUI.connect(save, { notify, onSaved: load });
void chrome.tabs.getCurrent().then(tab => {
  historyTab.hidden = Boolean(tab);
  save.hidden = Boolean(tab);
});

function csvCell(value) {
  const text = String(value ?? "");
  // Prevent spreadsheet software from treating a captured query or note as a formula.
  const safe = /^[\t\r\n]|^[\s\uFEFF]*[=+\-@＝＋－＠]/u.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function csvHistory(searches) {
  const columns = ["来源", "数据库", "检索式", "检索式类型", "筛选条件", "检索范围", "检索集合",
    "保存时间", "结果数", "结果数类型", "项目", "备注", "结果链接", "页面标题", "收藏"];
  const rows = searches.map(record => [
    sourceName(record), record.database, record.queryText,
    record.queryCapture === "manual" ? "手动记录" : record.queryCapture === "as-typed" ? "站点输入式"
      : (record.queryCapture === "exact" || record.query ? "执行检索式" : "页面记录"),
    filterText(record), record.scope ? JSON.stringify(record.scope) : "",
    formatSets(record.sets).join("\n"), formatSavedAt(record.savedAt),
    Number.isSafeInteger(record.resultCount) ? record.resultCount : "",
    record.site === "labs" ? "已加载条数" : "", record.project, record.note, record.url, record.pageTitle,
    record.favorite === true ? "是" : "否",
  ]);
  return "\uFEFF" + [columns, ...rows].map(row => row.map(csvCell).join(",")).join("\r\n");
}

function exportHistory(format) {
  const searches = filteredRecords().map(([, record]) => record);
  const contents = format === "csv" ? csvHistory(searches) : JSON.stringify({ schema: 1, searches }, null, 2);
  const file = new Blob([contents], { type: format === "csv" ? "text/csv;charset=utf-8" : "application/json" });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = "search-history-" + dateKey(new Date()) + "." + format;
  document.body.append(link);
  link.click();
  link.remove();
  document.getElementById("export-options").hidePopover();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

document.getElementById("export-csv").onclick = () => exportHistory("csv");
document.getElementById("export-json").onclick = () => exportHistory("json");
const snapshotUpdates = new BroadcastChannel("cc-web-snapshots");
snapshotUpdates.onmessage = () => void load().catch(() => notify("搜索历史读取失败。", true));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && Object.keys(changes).some(key => key.startsWith("search:"))) {
    void load().catch(() => notify("搜索历史读取失败。", true));
  }
});

(async () => {
  const values = await chrome.storage.local.get(CCSearchHistory.groupingKey);
  if (!viewChanged) grouping = values[CCSearchHistory.groupingKey] === "week" ? "week" : "day";
  document.querySelector('[name="grouping"][value="' + grouping + '"]').checked = true;
  await load();
})().catch(() => notify("搜索历史读取失败。", true));
