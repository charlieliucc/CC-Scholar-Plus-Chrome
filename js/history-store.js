"use strict";

importScripts("site-page.js", "mirror-background.js");
importScripts("jcr-data.js", "cnki-core.js", "scholar-crossref.js", "jcr-store.js", "search-history.js");
importScripts("quick-search.js", "quick-search-background.js");
importScripts("article-links.js", "article-tab.js", "journal-preferences.js", "selection-search-settings.js", "selection-search-background.js", "reading-store.js");
importScripts("article-wos-background.js");
importScripts("pdf-reader-model.js", "pdf-reader-background.js");
importScripts("pdf-rename-model.js", "pdf-rename-background.js");
importScripts("excerpt-model.js", "excerpt-store.js", "excerpt-background.js");
importScripts("web-snapshot-store.js", "web-snapshot-capture.js", "settings-backup.js");

let queue = Promise.resolve();
const historyCleanupAlarm = "search-history-cleanup";
const dayMilliseconds = 24 * 60 * 60 * 1000;

function enqueueHistory(task) {
  const operation = queue.then(task);
  queue = operation.catch(() => {});
  return operation;
}

async function syncHistoryCleanup(runCleanup) {
  const { retentionKey, retentionDays } = CCSearchHistory;
  const days = (await chrome.storage.local.get(retentionKey))[retentionKey];
  if (!retentionDays.includes(days)) {
    await chrome.alarms.clear(historyCleanupAlarm);
    return;
  }
  if (!await chrome.alarms.get(historyCleanupAlarm)) {
    await chrome.alarms.create(historyCleanupAlarm, { periodInMinutes: 24 * 60 });
  }
  if (runCleanup) await removeHistoryRecords(await historyCleanupRecords(days, { keepFavorites: true }));
}

function scheduleHistoryCleanup(runCleanup = false) {
  void enqueueHistory(() => syncHistoryCleanup(runCleanup)).catch(error => {
    console.warn("Search history cleanup failed", error);
  });
}

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === historyCleanupAlarm) scheduleHistoryCleanup(true);
});
chrome.runtime.onStartup.addListener(() => scheduleHistoryCleanup(true));
chrome.runtime.onInstalled.addListener(() => scheduleHistoryCleanup(true));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && Object.hasOwn(changes, CCSearchHistory.retentionKey)) scheduleHistoryCleanup();
});
scheduleHistoryCleanup();

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const { type } = message ?? {};
  if (type === "article-citations") {
    if (sender.url !== chrome.runtime.getURL("popup.html")) return false;
    void articleCitationCount(message).then(reply, () => reply(null));
    return true;
  }
  if (type === "reading-save" || type === "reading-update" || type === "reading-remove") {
    if (!["popup.html", "reading.html"].some(page => sender.url === chrome.runtime.getURL(page))) return false;
    void enqueueHistory(async () => {
      if (type === "reading-save") {
        if (!Array.isArray(message.papers) || message.papers.length < 1 || message.papers.length > 100) return { ok: false };
        const papers = await Promise.all(message.papers.map(async input => {
          if (!Number.isInteger(input?.tabId)) return null;
          const tab = await chrome.tabs.get(input.tabId).catch(() => null);
          return tab?.url === input.url && !tab.pendingUrl ? input : null;
        }));
        return { ok: true, results: await CCReadingStore.save(papers, message.project) };
      }
      if (typeof message.key !== "string" || !message.key.startsWith(CCReadingStore.prefix)) return { ok: false };
      const ok = type === "reading-remove" ? await CCReadingStore.remove(message.key)
        : await CCReadingStore.update(message.key, message.patch || {});
      return { ok };
    }).then(reply, () => reply({ ok: false }));
    return true;
  }
  if (type === "capture-web-snapshot") {
    if (sender.url !== chrome.runtime.getURL("popup.html")) return false;
    void captureWebSnapshot(message.tabId).then(reply);
    return true;
  }
  if (type === "manual-search-page") {
    if (!isSearchSavePage(sender)) return false;
    void manualSearchPage(message.tabId).then(reply, () => reply({ ok: false, reason: "page" }));
    return true;
  }
  if (type === "export-journal-package") {
    const page = sender.url && URL.parse(sender.url);
    const originPath = page && page.protocol + "//" + page.host + page.pathname;
    if (originPath !== chrome.runtime.getURL("setting.html")) {
      return false;
    }
    void exportJournalPackage().then(result => reply(result),
      error => reply({ ok: false, error: error.message }));
    return true;
  }

  if (type === "restore-backup" || type === "reset-local" || type === "import-journal-package"
    || type === "preview-history-cleanup" || type === "clear-search-history") {
    const page = sender.url && URL.parse(sender.url);
    if (!page || page.protocol + "//" + page.host + page.pathname !== chrome.runtime.getURL("setting.html")) {
      return false;
    }
  } else if (type !== "save-search" && type !== "save-mirror-search" && type !== "save-manual-search"
    && type !== "delete-search" && type !== "delete-searches" && type !== "annotate-search" && type !== "favorite-search") {
    return false;
  }

  const operation = enqueueHistory(() => {
    if (type === "restore-backup") return navigator.locks.request(CCJcr.journalLock, () =>
      CCSettingsBackup.restore(message.backup, message.scope, message.confirmed, message.readingImpact));
    if (type === "import-journal-package") return CCSettingsBackup.importJournalPackage(message.file, message.selected);
    if (type === "reset-local") return navigator.locks.request(CCJcr.journalLock, () =>
      CCSettingsBackup.reset(message.scope, message.confirmed));
    if (type === "preview-history-cleanup" || type === "clear-search-history") {
      return manageHistoryCleanup(type, message);
    }
    if (type === "save-search") return save(message, sender);
    if (type === "save-mirror-search") return saveMirror(message, sender);
    if (type === "save-manual-search") return saveManualSearch(message, sender);
    if (type === "annotate-search") return annotate(message, sender);
    if (type === "favorite-search") return setFavorite(message, sender);
    return remove(type === "delete-searches" ? message.keys : [message.key], sender);
  });
  void operation.then(result => {
    if ((type === "save-search" || type === "save-mirror-search") && result.ok && result.key) {
      const pageUrl = type === "save-mirror-search" ? message.url : message.pageUrl ?? sender.tab?.url;
      scheduleSearchSnapshot(sender.tab?.id, pageUrl, result.key);
    }
    reply(result);
  }, () => reply({ ok: false, reason: "storage" }));
  return true;
});

async function articleCitationCount({ tabId, url, doi, title, original }) {
  if (!Number.isInteger(tabId) || typeof url !== "string" || typeof title !== "string"
    || typeof doi !== "string" || typeof original !== "string") return null;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const address = tab?.url === url && !tab.pendingUrl && URL.parse(url);
  if (!address || !["https:", "http:"].includes(address.protocol)) return null;
  const page = await CCArticleTab.probe(tabId, url, original);
  const article = page?.article;
  if (!article || article.title !== title || article.doi !== doi) return null;
  if (article.metrics?.hasCitations) return { metrics: article.metrics };
  const citations = await CCScholarCrossref.citations({ doi: article.doi, title: article.title,
    author: article.authors[0], year: article.year });
  const current = await chrome.tabs.get(tabId).catch(() => null);
  return current?.url === url && !current.pendingUrl ? citations : null;
}

async function exportJournalPackage() {
  const api = CCSettingsBackup;
  const data = await chrome.storage.local.get(api.journalDataKeys);
  const file = api.packJournalPackage(data);
  const content = JSON.stringify(file);
  if (new TextEncoder().encode(content).length > api.maxFileSize) {
    throw new Error("期刊数据包超过 12 MB。");
  }
  const filename = "cc-research-assistant-journals-" + file.createdAt.slice(0, 10) + ".json";
  return { ok: true, content, filename };
}

function historyEntryAccess(key, sender) {
  return sender.url === chrome.runtime.getURL("history.html")
    && typeof key === "string" && key.startsWith("search:");
}

async function annotate({ key, project, note }, sender) {
  if (!historyEntryAccess(key, sender) || typeof project !== "string" || typeof note !== "string"
    || project.length > CCSearchHistory.projectLimit || note.length > CCSearchHistory.noteLimit) return { ok: false };
  const record = (await chrome.storage.local.get(key))[key];
  if (!record || record.deleted) return { ok: false };
  await chrome.storage.local.set({ [key]: { ...record, project: project.trim(), note: note.trim() } });
  return { ok: true };
}

async function setFavorite({ key, favorite }, sender) {
  if (!historyEntryAccess(key, sender) || typeof favorite !== "boolean") return { ok: false };
  const record = (await chrome.storage.local.get(key))[key];
  if (!record || record.deleted) return { ok: false };
  if ((record.favorite === true) !== favorite) {
    await chrome.storage.local.set({ [key]: { ...record, favorite } });
  }
  return { ok: true };
}

async function remove(keys, sender) {
  if (!Array.isArray(keys) || !keys.length || keys.some(key => !historyEntryAccess(key, sender))) return { ok: false };
  const records = await chrome.storage.local.get([...new Set(keys)]);
  return { ok: true, count: await removeHistoryRecords(records) };
}

async function historyCleanupRecords(days, { keepFavorites = false } = {}) {
  const storage = chrome.storage.local;
  const cutoff = days === "all" ? Infinity : Date.now() - days * dayMilliseconds;
  const isHistoryKey = key => key.startsWith("search:");
  const records = storage.getKeys ? await storage.get((await storage.getKeys()).filter(isHistoryKey)) : await storage.get(null);
  return Object.fromEntries(Object.entries(records).filter(([key, record]) => isHistoryKey(key)
    && record && typeof record === "object" && !record.deleted
    && (!keepFavorites || record.favorite !== true)
    && (days === "all" || (typeof record.savedAt === "string" && Date.parse(record.savedAt) < cutoff))));
}

async function manageHistoryCleanup(type, { days, confirmed }) {
  if (days !== "all" && !CCSearchHistory.retentionDays.includes(days)) return { ok: false, reason: "invalid" };
  const preview = type === "preview-history-cleanup";
  if (!preview && confirmed !== true) return { ok: false, reason: "confirm" };
  const records = await historyCleanupRecords(days);
  if (preview) {
    const matches = Object.values(records);
    return { ok: true, count: matches.length, favoriteCount: matches.filter(record => record.favorite === true).length };
  }
  return { ok: true, count: await removeHistoryRecords(records) };
}

async function removeHistoryRecords(records) {
  const keys = Object.keys(records);
  if (!keys.length) return 0;
  const tombstones = {};
  for (const [key, record] of Object.entries(records)) {
    if (!record || record.deleted) continue;
    // Keep a tombstone so auto-save cannot recreate a deleted entry.
    tombstones[key] = ["proquest", "scopus"].includes(record.site) && Array.isArray(record.filterLabels)
      ? { deleted: true, filterSignature: CCSearchHistory.filterSignature(record.filterLabels) }
      : { deleted: true };
  }
  const count = Object.keys(tombstones).length;
  // Remove snapshots before hiding the record so a failed cleanup can be retried.
  await CCWebSnapshots.removeRecords(keys);
  if (count) await chrome.storage.local.set(tombstones);
  return count;
}

function isSearchSavePage(sender) {
  return ["history.html", "popup.html"].some(page => sender.url === chrome.runtime.getURL(page));
}

async function manualSearchPage(tabId) {
  const tab = Number.isInteger(tabId) ? await chrome.tabs.get(tabId).catch(() => null) : null;
  const url = tab?.url && URL.parse(tab.url);
  if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password || url.href.length > 32000) {
    return { ok: false, reason: "page" };
  }
  return { ok: true, title: tab.title?.trim().slice(0, 2000) || url.hostname, url: url.href };
}

async function saveManualSearch({ tabId, url, queryText }, sender) {
  if (!isSearchSavePage(sender)
    || typeof queryText !== "string" || !queryText.trim() || queryText.length > 18000) return { ok: false };
  const page = await manualSearchPage(tabId);
  if (!page.ok || page.url !== url) return { ok: false, reason: "changed" };
  const query = queryText.trim();
  const queryId = CCSearchHistory.hash(JSON.stringify([page.url, query]));
  const key = "search:manual:" + queryId;
  const stored = (await chrome.storage.local.get(key))[key];
  const previous = stored?.deleted ? null : stored;
  const record = {
    site: "manual",
    database: new URL(page.url).hostname,
    queryId,
    queryText: query,
    queryCapture: "manual",
    pageTitle: page.title,
    resultCount: null,
    url: page.url,
    favorite: previous?.favorite === true,
    savedAt: previous?.savedAt ?? new Date().toISOString(),
    manual: true,
    ...(previous?.project ? { project: previous.project } : {}),
    ...(previous?.note ? { note: previous.note } : {}),
  };
  if (JSON.stringify(record) !== JSON.stringify(previous)) await chrome.storage.local.set({ [key]: record });
  return { ok: true, key };
}

function pageSearch(page) {
  if (!page || page.protocol !== "https:") return null;
  if (page.hostname === "webofscience.clarivate.cn" || page.hostname === "webofscience.com"
    || page.hostname.endsWith(".webofscience.com")) {
    const queryId = page.pathname.match(/^\/wos\/[a-z\d-]+\/summary\/([\w:.-]+)/i)?.[1];
    return queryId ? { site: "wos", queryId } : null;
  }
  const scholar = CCSearchHistory.scholarSearch(page);
  return scholar || CCSearchHistory.databaseSearch(page) || CCSearchHistory.publisherSearch(page);
}

async function save({ data, mode, labsLocalId, labsOriginalQuery }, sender) {
  const documentUrl = sender.url ? new URL(sender.url) : null;
  const resultUrl = data?.url ? new URL(data.url) : null;
  // The extension message sender may still identify the URL that loaded the
  // document. In-place refinements update location without loading a new frame.
  const search = pageSearch(resultUrl);
  if (!search || !sender.tab || sender.frameId !== 0 || resultUrl?.origin !== documentUrl?.origin
    || !["manual", "auto"].includes(mode) || typeof data?.queryText !== "string"
    || !data.queryText.trim() || data.queryText.length > 18000) {
    return { ok: false, reason: "not-ready" };
  }

  if (CCSearchHistory.databaseSites.includes(search.site) || CCSearchHistory.publishers[search.site]) {
    return saveDatabase(search, data, mode);
  }
  const labs = search.site === "labs";
  const localId = labs && CCSearchHistory.labsLocalQueryId(labsLocalId);
  const validCount = Number.isSafeInteger(data.resultCount) && data.resultCount >= 0;
  if (search.queryId !== data.queryId || (!search.queryId && !localId)
    || (!validCount && !(labs && data.resultCount === null))) {
    return { ok: false, reason: "not-ready" };
  }

  // Labs 的结果是流式追加的，结果数不作为键的一部分，改在记录内更新。
  const prefix = "search:" + resultUrl.hostname + ":";
  const canonical = search.queryId ? prefix + search.queryId + ":" + (labs ? "0" : data.resultCount) : null;
  const provisional = localId && prefix + localId + ":0";
  const settings = ["autoSave", CCSearchHistory.settingKey(search.site)];
  const stored = await chrome.storage.local.get([...settings, ...[canonical, provisional].filter(Boolean)]);
  if (mode === "auto" && !CCSearchHistory.autoSaveEnabled(search.site, stored)) {
    return { ok: true, skipped: true };
  }

  // Preserve the local record key for notes and snapshots when Google supplies
  // its session URL. The index occupies the canonical key and is hidden from history.
  const index = labs && canonical && stored[canonical]?.deleted && stored[canonical].labsRecordKey;
  const indexId = typeof index === "string" && index.match(/^search:scholar\.google\.com:labs-local-([a-f0-9-]+):0$/)?.[1];
  const indexed = indexId && CCSearchHistory.labsLocalQueryId(indexId)
    ? (await chrome.storage.local.get(index))[index] : null;
  const local = provisional && stored[provisional];
  const adopt = canonical && !stored[canonical] && local
    && (local.deleted || (local.site === "labs" && !CCSearchHistory.scholarSearch(URL.parse(local.url))?.queryId));
  const key = (indexed && index) || (adopt && provisional) || canonical || provisional;
  const existing = indexed || stored[key];
  const links = adopt ? { [canonical]: { deleted: true, labsRecordKey: key } } : {};
  if (mode === "auto" && existing?.deleted) {
    if (adopt) await chrome.storage.local.set(links);
    return { ok: true, skipped: true };
  }
  const previous = existing?.deleted ? null : existing;
  let queryText = data.queryText;
  let originalQuery;
  if (labs && typeof labsOriginalQuery === "string" && labsOriginalQuery.trim()
    && (queryText === labsOriginalQuery || queryText.startsWith(labsOriginalQuery + "\n"))) {
    originalQuery = labsOriginalQuery;
  } else if (labs && typeof previous?.labsOriginalQuery === "string") {
    const normalized = previous.labsOriginalQuery.replace(/\s+/g, " ").trim();
    if (normalized && (queryText === normalized || queryText.startsWith(normalized + "\n"))) {
      originalQuery = previous.labsOriginalQuery;
      queryText = originalQuery + queryText.slice(normalized.length);
    }
  }
  const record = {
    ...data,
    queryId: search.queryId || previous?.queryId || localId,
    query: data.query ?? previous?.query ?? null,
    queryText: data.query ? queryText : (previous?.query ? previous.queryText : queryText),
    filters: data.filters ?? previous?.filters ?? null,
    filterLabels: data.filterLabels?.length ? data.filterLabels : (previous?.filterLabels ?? []),
    scope: { ...previous?.scope, ...data.scope },
    sets: data.sets?.length ? data.sets : (previous?.sets ?? []),
    resultCount: data.resultCount ?? previous?.resultCount ?? null,
    ...(originalQuery ? { labsOriginalQuery: originalQuery } : {}),
    url: !canonical && previous && CCSearchHistory.scholarSearch(URL.parse(previous.url))?.queryId
      ? previous.url : data.url,
    favorite: previous?.favorite === true,
    savedAt: previous?.savedAt ?? new Date().toISOString(),
    manual: mode === "manual" || Boolean(previous?.manual),
    ...(previous?.project ? { project: previous.project } : {}),
    ...(previous?.note ? { note: previous.note } : {}),
  };
  // A follow-up extends the session's query chain; the record moves to the top
  // of the history so the newest state is visible.
  if (previous && search.site === "labs" && previous.queryText !== record.queryText) {
    record.savedAt = new Date().toISOString();
  }
  if (JSON.stringify(record) !== JSON.stringify(previous)) {
    await chrome.storage.local.set({ ...links, [key]: record });
  }
  return { ok: true, key };
}

async function saveDatabase(route, data, mode) {
  const count = data.resultCount;
  if (count !== null && (!Number.isSafeInteger(count) || count < 0)) return { ok: false, reason: "not-ready" };
  const filterLabels = Array.isArray(data.filterLabels)
    ? data.filterLabels.filter(value => typeof value === "string").slice(0, 40).map(value => value.slice(0, 500))
    : [];
  const queryId = CCSearchHistory.databaseQueryId(route, data.queryText, filterLabels);
  const currentKey = "search:" + route.site + ":" + queryId;
  const legacyId = CCSearchHistory.databaseQueryId(route, data.queryText, filterLabels, true);
  const legacyKey = "search:" + route.site + ":" + legacyId;
  const preference = CCSearchHistory.settingKey(route.site);
  const settings = await chrome.storage.local.get([preference, currentKey, legacyKey]);
  const legacyRecord = settings[legacyKey];
  const signature = CCSearchHistory.filterSignature(filterLabels);
  const legacySignature = legacyRecord?.deleted ? legacyRecord.filterSignature
    : legacyRecord ? CCSearchHistory.filterSignature(legacyRecord.filterLabels ?? []) : undefined;
  const useLegacy = !settings[currentKey] && legacyRecord &&
    (legacySignature === signature || (legacyRecord.deleted && !legacySignature && mode === "auto"));
  const key = useLegacy ? legacyKey : currentKey;
  const stored = settings[key];
  if (mode === "auto" && (!settings[preference] || stored?.deleted)) return { ok: true, skipped: true };

  const previous = stored?.deleted ? null : stored;
  const exact = data.queryCapture === "exact" || previous?.queryCapture === "exact";
  const keepExact = previous?.queryCapture === "exact" && data.queryCapture !== "exact";
  const record = {
    site: route.site,
    database: CCSearchHistory.sites[route.site].label,
    queryId: useLegacy ? legacyId : queryId,
    queryText: keepExact ? previous.queryText : (data.queryCapture === "exact" ? data.queryText : (route.query || data.queryText)),
    queryCapture: exact ? "exact" : "as-typed",
    filterLabels,
    resultCount: count ?? previous?.resultCount ?? null,
    url: route.url,
    favorite: previous?.favorite === true,
    savedAt: previous?.savedAt ?? new Date().toISOString(),
    manual: mode === "manual" || Boolean(previous?.manual),
    ...(previous?.project ? { project: previous.project } : {}),
    ...(previous?.note ? { note: previous.note } : {}),
  };
  if (JSON.stringify(record) !== JSON.stringify(previous)) await chrome.storage.local.set({ [key]: record });
  return { ok: true, key };
}

async function saveMirror({ data, mode, site, url }, sender) {
  let address = URL.parse(url);
  const queryText = typeof data?.queryText === "string" ? data.queryText.trim() : "";
  const count = data?.resultCount;
  if (!address || address.username || address.password || address.origin !== URL.parse(sender.url)?.origin
    || !["manual", "auto"].includes(mode) || !Object.hasOwn(CCSearchHistory.sites, site)
    || !queryText || queryText.length > 18000 || (count !== null && (!Number.isSafeInteger(count) || count < 0))
    || !await CCMirrorBackground.allows(sender, site, "history")) return { ok: false, reason: "not-ready" };

  const filters = Array.isArray(data.filterLabels)
    ? [...new Set(data.filterLabels.filter(value => typeof value === "string").slice(0, 40)
      .map(value => value.trim().slice(0, 500)).filter(Boolean))].sort() : [];
  // Keep the actual mirror path and the search platform's recognized
  // parameters. Proxy login parameters, fragments and page numbers are transient.
  if (Object.hasOwn(CCSearchHistory.publishers, site)) {
    const search = CCSearchHistory.publisherSearch(address, site);
    if (!search) return { ok: false, reason: "not-ready" };
    address = new URL(search.url);
  } else {
    const params = CCSearchHistory.mirrorResultParams(site);
    for (const key of [...address.searchParams.keys()]) {
      if (!params.has(key)) address.searchParams.delete(key);
    }
  }
  address.hash = "";
  const session = site === "labs" ? address.pathname.match(/\/scholar_labs\/search\/session\/(\d+)\/?$/)?.[1] : "";
  const queryId = CCSearchHistory.hash(JSON.stringify([
    address.origin, session || (site === "labs" ? queryText.split("\n")[0] : queryText.replace(/\s+/g, " ")), filters,
  ]));
  const key = "search:mirror:" + site + ":" + queryId;
  const setting = CCSearchHistory.settingKey(site);
  const stored = await chrome.storage.local.get([key, "autoSave", setting]);
  const previous = stored[key]?.deleted ? null : stored[key];
  if (mode === "auto" && (stored[key]?.deleted || !CCSearchHistory.autoSaveEnabled(site, stored))) {
    return { ok: true, skipped: true };
  }
  const exact = data.queryCapture === "exact" || previous?.queryCapture === "exact";
  const record = {
    ...previous,
    site,
    database: CCSearchHistory.sites[site].label,
    queryId,
    queryText: !session && previous?.queryCapture === "exact" && data.queryCapture !== "exact" ? previous.queryText : queryText,
    queryCapture: exact ? "exact" : "as-typed",
    resultCount: count ?? previous?.resultCount ?? null,
    filterLabels: filters,
    url: address.href,
    savedAt: site === "labs" && previous?.queryText !== queryText ? new Date().toISOString() : previous?.savedAt ?? new Date().toISOString(),
    manual: mode === "manual" || Boolean(previous?.manual),
  };
  if (JSON.stringify(record) !== JSON.stringify(previous)) await chrome.storage.local.set({ [key]: record });
  return { ok: true, key };
}
