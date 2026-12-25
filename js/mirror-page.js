"use strict";

(() => {
  if (globalThis.CCMirrorPage) return;
  const { storageKey, normalizeSettings, siteRule, detect, mirrorSearchSite, manualChoices } = CCSitePage;
  let settings = {};
  let timer;
  let lastSaved;
  let journalStatus = null;
  const selectedRule = () => {
    const selected = siteRule(settings, location);
    return selected === "" ? CCSitePage.detectKnownMirror() : selected;
  };
  const current = () => {
    const selected = selectedRule();
    if (selected === undefined || selected.enabled === false) return null;
    const searchSite = mirrorSearchSite(selected);
    const address = new URL(location.href);
    const route = searchSite && (CCSearchHistory.publisherSearch(address, searchSite)
      ?? (CCSearchHistory.databaseSites.includes(searchSite) && CCSearchHistory.databaseSearch(address, searchSite)));
    if (route && globalThis.CCDatabaseResultPage?.(route, document)) {
      return selected.startsWith("publisher:")
        ? { site: "journal", kind: "results", publisher: manualChoices[selected], journalSite: selected, searchSite }
        : { site: selected, kind: "results" };
    }
    return detect(selected);
  };
  globalThis.CCMirrorPage = {
    current,
    originalSite() {
      const rule = selectedRule();
      return typeof rule === "string" ? rule : "";
    },
    setJournalStatus(status) { journalStatus = { url: location.href, status }; },
    journalStatus() { return journalStatus?.url === location.href ? journalStatus.status : null; },
  };

  function snapshot(site) {
    const url = new URL(location.href);
    if (site === "wos") return CCWosMirrorSnapshot();
    if (site === "scholar" || site === "labs") return CCScholarMirrorSnapshot(site);
    if (Object.hasOwn(CCSearchHistory.publishers, site)) {
      const route = CCSearchHistory.publisherSearch(url, site);
      if (route) return CCDatabaseResultPage(route, document);
    }
    if (!CCSearchHistory.databaseSites.includes(site)) return null;
    const route = CCSearchHistory.databaseSearch(url, site);
    const adapter = CCSearchHistory.sites[site];
    const params = url.searchParams;
    const queryFields = {
      pubmed: '#id_term, #search-form input[name="term"], #search-form input[name="query"]',
      jstor: 'input[name="Query"], input[name="query"], [data-testid="search-query"]',
      semantic: 'input[name="q"], [data-test-id="search-input"]',
    };
    const input = Object.hasOwn(queryFields, site) ? document.querySelector(queryFields[site]) : null;
    const visible = input && document.activeElement !== input && input.getClientRects().length;
    const query = (visible && (input.value ?? input.textContent)?.trim()) || route?.query
      || adapter.query.map(key => params.get(key)?.trim()).find(Boolean) || "";
    const filters = route?.filters ?? adapter.filters.flatMap(key => params.getAll(key).filter(Boolean).map(value => key + " · " + value));
    if (route) return CCDatabaseResultPage({ ...route, query, filters }, document);
    if (site === "pubmed") {
      for (const node of document.querySelectorAll(".selected-filters-list li, .filters-list input:checked")) {
        const label = (node.labels?.[0]?.textContent || node.textContent).replace(/\s+/g, " ").trim();
        if (label) filters.push(label);
      }
    }
    return CCDatabaseResultPage({ site, query, filters }, document);
  }

  async function save(mode) {
    const page = current();
    const site = page?.searchSite ?? page?.site;
    if (page?.kind !== "results" || !Object.hasOwn(CCSearchHistory.sites, site)) {
      return { ok: false, reason: "not-ready" };
    }
    const data = snapshot(site);
    if (!data?.queryText) return { ok: false, reason: "not-ready" };
    const message = { type: "save-mirror-search", mode, site, url: location.href, data };
    const signature = JSON.stringify([site, data]);
    if (mode === "auto" && lastSaved === signature) return { ok: true, skipped: true };
    const response = await chrome.runtime.sendMessage(message);
    if (mode === "auto" && response?.ok) lastSaved = signature;
    return response ?? { ok: false, reason: "storage" };
  }

  function schedule() {
    const selected = siteRule(settings, location);
    if (timer !== undefined || selected === undefined || selected.type === "publisher") return;
    timer = setTimeout(() => {
      timer = undefined;
      void save("auto").catch(() => {});
    }, 350);
  }

  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message?.type !== "save-current-search") return false;
    void save("manual").then(reply, () => reply({ ok: false, reason: "storage" }));
    return true;
  });

  function update(value) {
    settings = normalizeSettings(value);
    lastSaved = undefined;
    journalStatus = null;
    window.dispatchEvent(new Event("cc-mirror-updated"));
    schedule();
  }

  let loaded = false;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[storageKey]) {
      loaded = true;
      update(changes[storageKey].newValue);
    } else if (Object.keys(changes).some(key => key === "autoSave" || key.startsWith("autoSave:"))) {
      lastSaved = undefined;
      schedule();
    }
  });
  void chrome.storage.local.get(storageKey).then(values => {
    if (!loaded) update(values[storageKey]);
  }).catch(() => {});

  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ["checked", "aria-checked", "aria-selected", "hidden", "aria-hidden", "class", "data-test-id", "data-testid"],
  });
  document.addEventListener("change", schedule, true);
  document.addEventListener("load", event => {
    if (event.target instanceof HTMLIFrameElement) schedule();
  }, true);
  window.addEventListener("popstate", schedule);
  window.navigation?.addEventListener("navigatesuccess", schedule);
})();
