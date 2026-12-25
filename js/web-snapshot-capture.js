"use strict";

const snapshotCaptures = new Map();
const searchSnapshotJobs = new Map();
const searchSnapshotDelay = 1200;

function snapshotPageUrl(value) {
  const url = value && URL.parse(value);
  return url && ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url : null;
}

function cancelSearchSnapshot(tabId) {
  clearTimeout(searchSnapshotJobs.get(tabId)?.timer);
  searchSnapshotJobs.delete(tabId);
}

function scheduleSearchSnapshot(tabId, pageUrl, recordKey) {
  const url = snapshotPageUrl(pageUrl);
  if (!Number.isInteger(tabId) || !url || snapshotCaptures.get(tabId) === "manual") return;
  cancelSearchSnapshot(tabId);
  const job = { recordKey, url: url.href, attempts: 0 };
  searchSnapshotJobs.set(tabId, job);

  // Let the page settle after the last result update. A newer search in the
  // same tab supersedes this job, including a capture already in progress.
  const run = async () => {
    if (searchSnapshotJobs.get(tabId) !== job) return;
    job.attempts++;
    const result = await captureWebSnapshot(tabId, job);
    if (searchSnapshotJobs.get(tabId) !== job) return;
    if ((result.reason === "loading" || result.reason === "busy") && job.attempts < 6) {
      job.timer = setTimeout(run, searchSnapshotDelay);
    } else {
      searchSnapshotJobs.delete(tabId);
    }
  };
  job.timer = setTimeout(run, searchSnapshotDelay);
}

function searchSnapshotVersion(record) {
  if (!record || record.deleted) return "";
  return CCSearchHistory.hash(JSON.stringify([record.url, record.queryText, record.filterLabels]));
}

async function hasSearchSnapshot(recordKey, version) {
  const snapshots = await CCWebSnapshots.forRecord(recordKey);
  return snapshots.some(snapshot => snapshot.searchVersion === version);
}

async function captureWebSnapshot(tabId, job) {
  const { enabledKey, isEnabled, maxArchiveSize } = CCWebSnapshots;
  if (!Number.isInteger(tabId)) return { ok: false, reason: "page" };
  if (snapshotCaptures.has(tabId)) return { ok: false, reason: "busy" };
  if (!job) cancelSearchSnapshot(tabId);
  snapshotCaptures.set(tabId, job ? "automatic" : "manual");

  try {
    const stored = job ? await chrome.storage.local.get([enabledKey, job.recordKey]) : {};
    if (job && !isEnabled(stored[enabledKey])) return { ok: false, reason: "off" };
    const tab = await chrome.tabs.get(tabId);
    const url = snapshotPageUrl(tab.url);
    if (!url || (!job && !tab.active)) return { ok: false, reason: "page" };
    if (job && url.href !== job.url) return { ok: false, reason: "changed" };
    if (tab.status === "loading" || tab.pendingUrl) return { ok: false, reason: "loading" };
    const searchVersion = job ? searchSnapshotVersion(stored[job.recordKey]) : "";
    if (job && (!searchVersion || await hasSearchSnapshot(job.recordKey, searchVersion))) return { ok: true, skipped: true };
    const capturedAt = new Date().toISOString();
    const capture = await chrome.pageCapture.saveAsMHTML({ tabId });
    if (!capture?.size) return { ok: false, reason: "page" };
    if (capture.size > maxArchiveSize) return { ok: false, reason: "size" };
    // Chrome's Blob can be backed by a temporary file. Store independent bytes.
    const archive = new Blob([await capture.arrayBuffer()], { type: "multipart/related" });

    const current = await chrome.tabs.get(tabId);
    if (current.url !== tab.url || current.status === "loading" || current.pendingUrl) {
      return { ok: false, reason: "changed" };
    }

    // Ask the existing history adapter for the exact record key. Ordinary
    // pages can be captured even when there is no history adapter.
    const savedSearch = job ? null
      : await chrome.tabs.sendMessage(tabId, { type: "save-current-search" }, { frameId: 0 }).catch(() => null);
    return await enqueueHistory(async () => {
      const active = await chrome.tabs.get(tabId);
      if (active.url !== tab.url || active.status === "loading" || active.pendingUrl) {
        return { ok: false, reason: "changed" };
      }

      const matched = job?.recordKey ?? (savedSearch?.ok && typeof savedSearch.key === "string" ? savedSearch.key : null);
      const currentValues = await chrome.storage.local.get(job ? [enabledKey, matched] : matched ? [matched] : []);
      if (job && !isEnabled(currentValues[enabledKey])) return { ok: false, reason: "off" };
      const search = matched ? currentValues[matched] : null;
      if (job) {
        if (searchSnapshotJobs.get(tabId) !== job || searchSnapshotVersion(search) !== searchVersion
          || search.savedAt !== stored[job.recordKey].savedAt) return { ok: false, reason: "changed" };
        if (await hasSearchSnapshot(job.recordKey, searchVersion)) return { ok: true, skipped: true };
      }
      const id = crypto.randomUUID();
      const title = tab.title?.trim().slice(0, 500) || url.hostname;
      const recordKey = search && !search.deleted ? matched : "search:web:" + id;
      const fallback = recordKey !== matched;
      try {
        await CCWebSnapshots.add({
          id, recordKey, title, url: job ? search.url : url.href, capturedAt,
          ...(job ? { searchVersion } : {}),
        }, archive);
        if (fallback) {
          await chrome.storage.local.set({
            [recordKey]: {
              site: "web", database: "网页", queryText: title, url: url.href, savedAt: capturedAt, manual: true,
            },
          });
        }
      } catch (error) {
        if (fallback) await CCWebSnapshots.removeRecords([recordKey]).catch(() => {});
        return { ok: false, reason: /quota/i.test(error?.message ?? "") ? "quota" : "storage" };
      }
      const updates = new BroadcastChannel("cc-web-snapshots");
      updates.postMessage("updated");
      updates.close();
      return { ok: true };
    });
  } catch {
    return { ok: false, reason: "capture" };
  } finally {
    snapshotCaptures.delete(tabId);
  }
}
