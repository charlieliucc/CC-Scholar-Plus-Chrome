(() => {
  "use strict";

  const formPages = new Map(Object.entries(CCQuickSearch.formSearches).map(([type, search]) =>
    [type, new URL(search.url)]));
  const labsEntryPath = /^\/scholar_labs\/search\/?$/;
  const labsSessionPath = /^\/scholar_labs\/search\/session\/(\d+)\/?$/;
  const labsOrigin = formPages.get("labs").origin;
  const labsRecoveryUrl = chrome.runtime.getURL("scholar-labs-recovery.html");
  let operations = Promise.resolve();

  function enqueue(operation) {
    const next = operations.then(operation);
    operations = next.catch(() => {});
    return next;
  }

  function pendingKey(tabId) {
    return "formQuickSearch:" + tabId;
  }

  const latestLabsKey = tabId => "latestLabsQuickSearch:" + tabId;
  const labsResultKey = tabId => "labsQuickSearchResult:" + tabId;
  const labsRecoveryKey = tabId => "labsQuickSearchRecovery:" + tabId;
  const labsTimeoutPrefix = "labsQuickSearchTimeout:";
  const labsTimeout = tabId => labsTimeoutPrefix + tabId;

  async function clearLabsPending(tabId) {
    await chrome.storage.session.remove(pendingKey(tabId));
    await chrome.alarms.clear(labsTimeout(tabId));
  }

  async function labsRequestTab(tabId, source, pending) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    const current = URL.parse(tab?.url);
    if (!current || current.origin !== source.origin || current.pathname !== source.pathname
      || current.search !== source.search || (current.hash && current.hash !== "#cc-search=" + pending.token)
      || (tab.pendingUrl && tab.pendingUrl !== tab.url)) return null;
    return tab;
  }

  async function openFormSearch({ type, query }, disposition) {
    const page = formPages.get(type);
    const labsMode = type === "labs" ? await CCQuickSearch.loadLabsMode() : null;
    const background = labsMode === "background";
    const [source] = disposition === "currentTab" || background
      ? await chrome.tabs.query({ active: true, lastFocusedWindow: true }) : [];
    const tab = !background && disposition === "currentTab"
      ? source
      : await chrome.tabs.create({
        url: "about:blank", active: !background && disposition !== "newBackgroundTab",
        ...(Number.isInteger(source?.windowId) ? { windowId: source.windowId } : {}),
      });
    if (tab?.id == null) return;

    // Keep the query in session storage. The fragment identifies the request.
    const token = crypto.randomUUID();
    const key = pendingKey(tab.id);
    const sourceTabId = background ? source?.id : undefined;
    const pending = {
      type, labsMode, token, query, expires: Date.now() + 75000,
      ...(background ? { disposition, sourceTabId, sourceUrl: source?.url } : {}),
    };
    const latestKey = background && disposition === "currentTab" && Number.isInteger(sourceTabId)
      ? latestLabsKey(sourceTabId) : null;
    try {
      if (labsMode) await chrome.storage.session.remove(labsRecoveryKey(tab.id));
      await chrome.storage.session.set({ [key]: pending, ...(latestKey ? { [latestKey]: token } : {}) });
      if (labsMode) await chrome.alarms.create(labsTimeout(tab.id), { when: pending.expires });
      await chrome.tabs.update(tab.id, { url: page.href + "#cc-search=" + token });
    } catch (error) {
      if (labsMode && await recoverLabs(tab.id, pending, "unavailable", tab.url)) return;
      await chrome.storage.session.remove(latestKey ? [key, latestKey] : key);
      if (labsMode) await chrome.alarms.clear(labsTimeout(tab.id));
      if (tab.id !== source?.id) await chrome.tabs.remove(tab.id).catch(() => {});
      throw error;
    }
  }

  async function startingTab(pending) {
    if (!Number.isInteger(pending.sourceTabId)) return null;
    const tab = await chrome.tabs.get(pending.sourceTabId).catch(() => null);
    return tab && !tab.pendingUrl && tab.url === pending.sourceUrl ? tab : null;
  }

  async function revealLabsTab(tabId, pending) {
    if (pending.disposition === "newBackgroundTab") return;
    const source = await startingTab(pending);
    if (!source?.active) return;
    if (pending.disposition === "currentTab") {
      const key = latestLabsKey(source.id);
      if ((await chrome.storage.session.get(key))[key] !== pending.token) return;
    }
    await chrome.tabs.update(tabId, { active: true }).catch(() => {});
  }

  async function recoverLabs(tabId, pending, reason, expectedUrl) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || (tab.pendingUrl || tab.url) !== expectedUrl) return false;
    const key = labsRecoveryKey(tabId);
    await chrome.storage.session.set({
      [key]: { token: pending.token, query: pending.query, reason },
    });
    try {
      await chrome.tabs.update(tabId, { url: labsRecoveryUrl + "#" + pending.token });
    } catch {
      await chrome.storage.session.remove(key);
      return false;
    }
    await clearLabsPending(tabId);
    await revealLabsTab(tabId, pending);
    return true;
  }

  async function finishLabsSession(tabId, page, pending, sessionId) {
    const tab = await labsRequestTab(tabId, page, pending);
    if (!tab) return { ok: false };
    const resultUrl = new URL("/scholar_labs/search/session/" + sessionId + page.search, labsOrigin);
    const source = await startingTab(pending);
    const latest = source && pending.disposition === "currentTab"
      ? (await chrome.storage.session.get(latestLabsKey(source.id)))[latestLabsKey(source.id)] : null;
    const replaceSource = latest === pending.token;
    const targetId = replaceSource ? source.id : tabId;
    const resultKey = labsResultKey(targetId);
    const currentKey = pendingKey(tabId);
    const activate = pending.disposition === "newForegroundTab";
    await chrome.storage.session.set({
      [resultKey]: { sessionId, query: pending.query, token: pending.token, expires: Date.now() + 180000 },
      ...(activate ? { [currentKey]: { ...pending, resultPath: resultUrl.pathname } } : {}),
    });
    try {
      await chrome.tabs.update(targetId, { url: resultUrl.href });
    } catch {
      await chrome.storage.session.remove(resultKey);
      return { ok: await recoverLabs(tabId, pending, "result", tab.url) };
    }
    if (!activate) await clearLabsPending(tabId);
    if (replaceSource) {
      await chrome.storage.session.remove(latestLabsKey(source.id));
      await chrome.tabs.remove(tabId).catch(() => {});
    }
    return { ok: true };
  }

  // Runs in the Scholar Labs page so it can observe the site's own fetch.
  function observeLabsPageSession(token, query) {
    const originalFetch = window.fetch;
    const normalize = text => text.replace(/\s+/g, " ").trim();
    const expectedQuestion = normalize(query);
    const timer = setTimeout(restoreFetch, 10000);

    function restoreFetch() {
      clearTimeout(timer);
      if (window.fetch === observeFetch) window.fetch = originalFetch;
    }

    async function readSessionId(response) {
      if (!response.ok || !response.body) return;
      const reader = response.clone().body.getReader();
      // The response starts with a 4-byte length and one UTF-8 JSON record.
      const header = new Uint8Array(4);
      let headerBytes = 0;
      let record;
      let recordBytes = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          let offset = 0;
          if (!record) {
            offset = Math.min(value.length, header.length - headerBytes);
            header.set(value.subarray(0, offset), headerBytes);
            headerBytes += offset;
            if (headerBytes < header.length) continue;
            const size = new DataView(header.buffer).getUint32(0);
            if (!size || size > 16384) return;
            record = new Uint8Array(size);
          }
          const chunk = value.subarray(offset, offset + record.length - recordBytes);
          record.set(chunk, recordBytes);
          recordBytes += chunk.length;
          if (recordBytes < record.length) continue;
          const { i } = JSON.parse(new TextDecoder().decode(record));
          if (typeof i === "string" && /^\d{1,24}$/.test(i)) {
            window.postMessage({ type: "cc-labs-page-session", token, sessionId: i }, location.origin);
          }
          return;
        }
      } finally {
        void reader.cancel().catch(() => {});
      }
    }

    function observeFetch(resource, options) {
      const result = Reflect.apply(originalFetch, this, arguments);
      const request = resource instanceof Request ? resource : null;
      const url = URL.parse(request?.url ?? resource, location.href);
      if (url?.origin !== location.origin || url.pathname !== "/scholar_labs/search/session_data"
        || (options?.method ?? request?.method)?.toUpperCase() !== "POST") return result;

      const body = options?.body;
      const question = typeof body === "string" ? new URLSearchParams(body).get("q")
        : body instanceof URLSearchParams || body instanceof FormData ? body.get("q") : null;
      if (typeof question === "string" && normalize(question) === expectedQuestion) {
        restoreFetch();
        void result.then(readSessionId).catch(() => {});
      }
      return result;
    }

    window.fetch = observeFetch;
  }

  async function searchDefault(text, disposition) {
    if (disposition === "newBackgroundTab") {
      const tab = await chrome.tabs.create({ url: "about:blank", active: false });
      return chrome.search.query({ text, tabId: tab.id });
    }
    return chrome.search.query({ text, disposition: disposition === "newForegroundTab" ? "NEW_TAB" : "CURRENT_TAB" });
  }

  chrome.omnibox.setDefaultSuggestion({ description: "地址栏快搜 · 输入指令或关键词" });
  chrome.omnibox.onInputEntered.addListener((text, disposition) => {
    void enqueue(async () => {
      const target = CCQuickSearch.resolve(text, await CCQuickSearch.load());
      if (!target) return;
      if (target.type) await openFormSearch(target, disposition);
      else if (target.searchText) await searchDefault(target.searchText, disposition);
      else if (disposition === "currentTab") await chrome.tabs.update({ url: target.url });
      else await chrome.tabs.create({ url: target.url, active: disposition !== "newBackgroundTab" });
    }).catch(error => console.warn("地址栏快搜无法打开结果", error));
  });

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type === "replay-labs-history") {
      if (sender.url !== chrome.runtime.getURL("history.html")) return false;
      const query = message.query;
      if (typeof query !== "string" || query.length > 18000 || !query.trim()) return false;
      void enqueue(() => openFormSearch({ type: "labs", query }, "newForegroundTab"))
        .then(() => reply({ ok: true }), () => reply({ ok: false }));
      return true;
    }

    const tabId = sender.tab?.id;
    const page = sender.url && URL.parse(sender.url);
    if (tabId == null || sender.frameId !== 0 || !page) return false;

    if (message?.type === "labs-quick-search-result") {
      const sessionId = page.origin === labsOrigin && labsSessionPath.exec(page.pathname)?.[1];
      if (!sessionId) return false;
      void enqueue(async () => {
        const key = labsResultKey(tabId);
        const { [key]: result } = await chrome.storage.session.get(key);
        if (result?.sessionId === sessionId) {
          await chrome.storage.session.remove(key);
          return result.expires > Date.now() ? { token: result.token, query: result.query } : null;
        }
        const request = pendingKey(tabId);
        const { [request]: pending } = await chrome.storage.session.get(request);
        if (pending?.labsMode !== "page" || !pending.submitted || pending.expires <= Date.now()) return null;
        await clearLabsPending(tabId);
        return { token: pending.token, query: pending.query };
      }).then(reply, () => reply(null));
      return true;
    }

    if (message?.type === "labs-quick-search-session") {
      if (page.origin !== labsOrigin || !labsEntryPath.test(page.pathname)) return false;
      void enqueue(async () => {
        const key = pendingKey(tabId);
        const { [key]: pending } = await chrome.storage.session.get(key);
        if (pending?.labsMode !== "background" || !pending.claimed || pending.resultPath
          || pending.token !== message.token) return { ok: false };
        if (pending.expires > Date.now() && typeof message.sessionId === "string" && /^\d+$/.test(message.sessionId)) {
          return finishLabsSession(tabId, page, pending, message.sessionId);
        }
        const reason = ["login", "timeout", "unavailable", "unconfirmed"].includes(message.reason)
          ? message.reason : "unconfirmed";
        const tab = await labsRequestTab(tabId, page, pending);
        return { ok: Boolean(tab && await recoverLabs(tabId, pending, reason, tab.url)) };
      }).then(reply, () => reply({ ok: false }));
      return true;
    }

    if (message?.type === "labs-quick-search-page") {
      if (page.origin !== labsOrigin || (!labsEntryPath.test(page.pathname) && !labsSessionPath.test(page.pathname))) return false;
      void enqueue(async () => {
        const key = pendingKey(tabId);
        const { [key]: pending } = await chrome.storage.session.get(key);
        if (pending?.labsMode !== "page" || pending.token !== message.token || !pending.claimed) return false;
        if (!await labsRequestTab(tabId, page, pending)) return false;
        if (message.state === "submitted") {
          if (pending.submitted || pending.expires <= Date.now() || !labsEntryPath.test(page.pathname)) return false;
          const expires = Date.now() + 60000;
          await chrome.storage.session.set({ [key]: { ...pending, expires, submitted: true } });
          await chrome.alarms.create(labsTimeout(tabId), { when: expires });
          await chrome.scripting.executeScript({
            target: { tabId, documentIds: [sender.documentId] },
            world: "MAIN",
            func: observeLabsPageSession,
            args: [pending.token, pending.query],
          }).catch(() => {});
        } else if (message.state === "done") {
          await clearLabsPending(tabId);
        } else {
          return false;
        }
        return true;
      }).then(reply, () => reply(false));
      return true;
    }

    const type = typeof message?.type === "string" && message.type.startsWith("quick-search-")
      ? message.type.slice("quick-search-".length) : "";
    const destination = formPages.get(type);
    if (!destination || page.origin !== destination.origin
      || (type === "labs" ? !labsEntryPath.test(page.pathname) : page.pathname !== destination.pathname)) return false;
    void enqueue(async () => {
      const key = pendingKey(tabId);
      const { [key]: pending } = await chrome.storage.session.get(key);
      if (!pending || pending.type !== type || pending.token !== message.token || pending.claimed) return null;
      if (pending.labsMode && pending.expires > Date.now()) {
        await chrome.storage.session.set({ [key]: { ...pending, claimed: true } });
      } else {
        await chrome.storage.session.remove(key);
      }
      return pending.expires > Date.now() ? pending : null;
    }).then(pending => {
      if (type !== "labs") return pending?.query ?? null;
      if (!pending) return null;
      return { mode: pending.labsMode, query: pending.query };
    }).then(reply, () => reply(null));
    return true;
  });

  chrome.tabs.onRemoved.addListener(tabId => {
    void enqueue(async () => {
      await chrome.storage.session.remove([pendingKey(tabId), latestLabsKey(tabId), labsResultKey(tabId), labsRecoveryKey(tabId)]);
      await chrome.alarms.clear(labsTimeout(tabId));
    }).catch(() => {});
  });

  chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
    if (change.status !== "complete" || !tab.url || tab.url === "about:blank") return;
    void enqueue(async () => {
      const key = pendingKey(tabId);
      const { [key]: pending } = await chrome.storage.session.get(key);
      if (!pending?.labsMode) return;
      const page = URL.parse(tab.url);
      if (page?.origin === "https://accounts.google.com") {
        if (await recoverLabs(tabId, pending, "login", tab.url)) return;
      }
      if (page?.origin === labsOrigin && labsEntryPath.test(page.pathname)) return;
      if (pending.labsMode === "page" && page?.origin === labsOrigin && labsSessionPath.test(page.pathname)) return;
      await clearLabsPending(tabId);
      if (page?.origin === labsOrigin && labsSessionPath.test(page.pathname)) await revealLabsTab(tabId, pending);
    }).catch(() => {});
  });

  chrome.alarms.onAlarm.addListener(alarm => {
    if (!alarm.name.startsWith(labsTimeoutPrefix)) return;
    const tabId = Number(alarm.name.slice(labsTimeoutPrefix.length));
    void enqueue(async () => {
      const key = pendingKey(tabId);
      const { [key]: pending } = await chrome.storage.session.get(key);
      if (!pending?.labsMode || pending.expires > Date.now()) return;
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      const destination = tab?.pendingUrl || tab?.url;
      const page = URL.parse(destination);
      if (page?.origin === labsOrigin && labsEntryPath.test(page.pathname)
        && (!page.hash || page.hash === "#cc-search=" + pending.token)
        && await recoverLabs(tabId, pending, pending.submitted ? "unconfirmed" : "timeout", destination)) return;
      await clearLabsPending(tabId);
    }).catch(() => {});
  });
})();
