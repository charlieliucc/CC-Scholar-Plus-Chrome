"use strict";

globalThis.CCMirrorBackground = (() => {
  const { storageKey, autoPublisherKey, autoMirrorKey, originPattern, publisherOrigin, normalizePublisher, normalizeSettings, siteRule, definitions, manualChoices, official, mirrorSearchSite } = CCSitePage;
  const id = "academic-mirror-sites";
  const wosRecordsId = "academic-mirror-wos-records";
  const js = [
    "js/site-page.js", "js/search-history.js", "js/mirror-page.js", "js/database-history.js", "js/scholar-history.js", "js/journal-preferences.js",
    "js/article-links.js", "js/content.js", "js/jcr-data.js", "js/cnki-core.js", "js/journal-sources.js", "js/journal-labels.js",
  ];
  const css = ["css/journal-labels.css", "css/content.css"];
  const popupPage = chrome.runtime.getURL("popup.html");
  const optionsPage = chrome.runtime.getURL("setting.html");
  const builtInMatches = chrome.runtime.getManifest().content_scripts
    .filter(script => script.js?.includes("js/journal-labels.js")).flatMap(script => script.matches);
  const probes = new Set();
  let queue = Promise.resolve();

  async function load() {
    return normalizeSettings((await chrome.storage.local.get(storageKey))[storageKey]);
  }

  async function authorized(pattern) {
    return Boolean(pattern && await chrome.permissions.contains({ origins: [pattern] }));
  }

  async function reconcileScript(script) {
    const [known] = await chrome.scripting.getRegisteredContentScripts({ ids: [script.id] });
    if (!script.matches.length) {
      if (known) await chrome.scripting.unregisterContentScripts({ ids: [script.id] });
      return;
    }
    if (!known) await chrome.scripting.registerContentScripts([script]);
    else if (["matches", "excludeMatches", "js", "css", "world", "runAt"].some(key => {
      const actual = key === "matches" ? known.matches?.slice().sort() : known[key];
      return JSON.stringify(actual) !== JSON.stringify(script[key]);
    })) await chrome.scripting.updateContentScripts([script]);
  }

  async function reconcile(settings) {
    const entries = Object.entries(settings).filter(([origin, rule]) =>
      rule.enabled !== false && !official(URL.parse(origin)));
    const patterns = entries.map(([origin, rule]) => originPattern(origin, rule.subdomains));
    const allowed = await Promise.all(patterns.map(authorized));
    const matches = [...new Set(patterns.filter((_, i) => allowed[i]))].sort();
    const wosMatches = [...new Set(patterns.filter((_, i) => allowed[i] && entries[i][1] === "wos")
      .map(pattern => pattern.slice(0, -1) + "wos/*"))].sort();
    await reconcileScript({ id, matches, excludeMatches: builtInMatches, js, css, runAt: "document_idle", world: "ISOLATED" });
    await reconcileScript({ id: wosRecordsId, matches: wosMatches, excludeMatches: builtInMatches,
      js: ["js/records.js"], runAt: "document_start", world: "MAIN" });
  }

  function enqueue(operation) {
    const next = queue.then(operation);
    queue = next.catch(() => {});
    return next;
  }

  function sync() {
    void enqueue(async () => reconcile(await load())).catch(() => {});
  }

  chrome.runtime.onInstalled.addListener(sync);
  chrome.runtime.onStartup.addListener(sync);
  chrome.permissions.onAdded.addListener(sync);
  chrome.permissions.onRemoved.addListener(sync);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[storageKey]) sync();
  });

  async function save(settings, previous) {
    try {
      await reconcile(settings);
      await chrome.storage.local.set({ [storageKey]: settings });
    } catch (error) {
      await reconcile(previous);
      throw error;
    }
  }

  async function inject(tabId, origin) {
    const target = { tabId };
    try {
      const [page] = await chrome.scripting.executeScript({
        target,
        func: expected => location.origin === expected ? Boolean(globalThis.CCMirrorPage) : null,
        args: [origin],
      });
      if (page?.result === false) {
        const documentTarget = { tabId, documentIds: [page.documentId] };
        await chrome.scripting.insertCSS({ target: documentTarget, files: css });
        await chrome.scripting.executeScript({ target: documentTarget, files: js });
      }
      return page?.result == null;
    } catch {
      return true;
    }
  }

  async function discoverySettings(url) {
    const values = await chrome.storage.local.get([storageKey, autoPublisherKey, autoMirrorKey]);
    const mirror = values[autoMirrorKey] !== false;
    const publisher = url.protocol === "https:" && values[autoPublisherKey] !== false;
    if (!mirror && !publisher) return null;
    const settings = normalizeSettings(values[storageKey]);
    return siteRule(settings, url) === undefined ? { settings, mirror, publisher } : null;
  }

  async function discoverSite(tab) {
    const url = URL.parse(tab?.url);
    if (tab?.id == null || !tab.active || tab.status !== "complete" || !originPattern(url?.href)
      || official(url) || publisherOrigin(url.href) !== url.origin) return;
    const key = tab.id + "|" + url.href;
    if (probes.has(key)) return;
    probes.add(key);
    try {
      const config = await discoverySettings(url);
      if (!config) return;
      const target = { tabId: tab.id };
      await chrome.scripting.executeScript({ target, files: ["js/site-page.js", "js/search-history.js"] });
      const [page] = await chrome.scripting.executeScript({
        target,
        func: async (expected, mirror, publisher) => {
          const inspect = () => location.href === expected ? {
            choice: mirror ? CCSitePage.detectKnownMirror() : "",
            publication: publisher && Boolean(CCSitePage.publicationMetadata()?.automatic),
          } : null;
          let result = inspect();
          // Some mirrors render the search panel after the initial document load.
          if (mirror && result && !result.choice && !result.publication) {
            await new Promise(resolve => setTimeout(resolve, 700));
            result = inspect();
          }
          return result;
        },
        args: [url.href, config.mirror, config.publisher],
      });
      if (!page?.result?.choice && !page?.result?.publication) return;
      await enqueue(async () => {
        const latest = await discoverySettings(url);
        const current = await chrome.tabs.get(tab.id);
        if (!latest || current.url !== url.href || !await authorized(originPattern(url.href))) return;
        const choice = latest.mirror && page.result.choice;
        const rule = choice && Object.hasOwn(manualChoices, choice) ? choice
          : latest.publisher && page.result.publication ? { type: "publisher", enabled: true, subdomains: false, paths: [] } : null;
        if (rule === null) return;
        await save({ ...latest.settings, [url.origin]: rule }, latest.settings);
        await inject(tab.id, url.origin);
      });
    } finally {
      probes.delete(key);
    }
  }

  chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
    if ((changeInfo.status === "complete" || changeInfo.url) && tab.active) void discoverSite(tab).catch(() => {});
  });
  chrome.tabs.onActivated.addListener(({ tabId }) => {
    void chrome.tabs.get(tabId).then(discoverSite).catch(() => {});
  });

  const removedOrigin = { type: "publisher", enabled: false, subdomains: false, paths: [], removed: true };

  async function changeSiteMirror({ origin, originalOrigin, originalSite, site }) {
    if (!origin || publisherOrigin(origin) !== origin || official(URL.parse(origin))
      || (site !== null && (typeof site !== "string" || (site && !Object.hasOwn(manualChoices, site))))
      || (site === null && origin !== originalOrigin)) {
      return { ok: false, reason: "镜像地址或原站无效，内置站点无需添加。" };
    }
    const previous = await load();
    if (originalOrigin && (!Object.hasOwn(previous, originalOrigin)
      || typeof previous[originalOrigin] !== "string" || previous[originalOrigin] !== originalSite)) {
      return { ok: false, reason: "该镜像已变更，请重新打开编辑。" };
    }
    const existing = previous[origin];
    const canBind = existing?.type === "publisher" && existing.enabled && !existing.subdomains && !existing.paths.length && !existing.articlePaths && !existing.selectors;
    if (origin !== originalOrigin && Object.hasOwn(previous, origin) && !existing?.removed && !canBind) {
      return { ok: false, reason: "此域名已有规则，请编辑现有规则。" };
    }
    if (site !== null && !await authorized(originPattern(origin))) {
      return { ok: false, reason: "浏览器尚未允许扩展访问该镜像。" };
    }
    const settings = { ...previous };
    if (originalOrigin && (site === null || origin !== originalOrigin)) settings[originalOrigin] = removedOrigin;
    if (site !== null) settings[origin] = site;
    await save(settings, previous);
    if (site !== null) {
      const tabs = await chrome.tabs.query({ url: originPattern(origin) }).catch(() => []);
      await Promise.all(tabs.filter(tab => tab.id != null && URL.parse(tab.url)?.origin === origin)
        .map(tab => inject(tab.id, origin)));
    }
    return { ok: true };
  }

  async function change(message) {
    const { tabId, origin, enable, manual, publisher } = message;
    if (!Number.isInteger(tabId) || URL.parse(origin)?.origin !== origin
      || !originPattern(origin) || official(URL.parse(origin)) || typeof manual !== "string"
      || (manual && !Object.hasOwn(manualChoices, manual))) return { ok: false };
    const target = { tabId };
    const tab = await chrome.tabs.get(tabId);
    const tabUrl = URL.parse(tab.url);
    const observedOrigin = tabUrl ? tabUrl.origin : (await chrome.scripting.executeScript({
      target, func: () => location.origin,
    }))[0]?.result;
    if (observedOrigin !== origin) return { ok: false };
    const settings = await load();
    const previous = { ...settings };
    const saved = settings[origin];
    if (enable && !await authorized(originPattern(origin))) return { ok: false };
    if (saved?.type === "publisher" && (!enable || publisher)) {
      settings[origin] = { ...saved, enabled: enable };
    }
    else if (enable && publisher && publisherOrigin(origin) === origin) {
      settings[origin] = { type: "publisher", enabled: true, subdomains: false, paths: [] };
    } else if (enable) settings[origin] = manual;
    else if (typeof saved === "string") settings[origin] = removedOrigin;
    else delete settings[origin];
    await save(settings, previous);
    return { ok: true, refresh: enable && await inject(tabId, origin) };
  }

  async function changePublisher(message) {
    const { origin, originalOrigin, rule: input } = message;
    const rule = input === null ? null : normalizePublisher(input);
    if (!origin || publisherOrigin(origin) !== origin
      || (input !== null && !rule)) return { ok: false, reason: "站点规则无效。" };
    const settings = await load();
    if (originalOrigin && (settings[originalOrigin]?.type !== "publisher" || settings[originalOrigin].removed)) {
      return { ok: false, reason: "此规则已修改，请重新打开设置。" };
    }
    if (origin !== originalOrigin && Object.hasOwn(settings, origin)
      && settings[origin] !== "journal" && !settings[origin].removed) {
      return { ok: false, reason: "该域名已有站点设置。请编辑现有规则，或在站点弹窗停用镜像适配。" };
    }
    if (rule?.enabled && !await authorized(originPattern(origin, rule.subdomains))) {
      return { ok: false, reason: "浏览器尚未允许扩展访问该站点。" };
    }
    const previous = { ...settings };
    if (originalOrigin && (!rule || originalOrigin !== origin)) {
      settings[originalOrigin] = {
        type: "publisher", enabled: false, subdomains: settings[originalOrigin].subdomains, paths: [], removed: true,
      };
    }
    if (rule) settings[origin] = rule;
    await save(settings, previous);
    if (rule?.enabled) {
      const tabs = await chrome.tabs.query({ url: originPattern(origin, rule.subdomains) }).catch(() => []);
      await Promise.all(tabs.map(tab => {
        const url = URL.parse(tab.url);
        if (tab.id != null && !official(url) && siteRule(settings, url) === rule) return inject(tab.id, url.origin);
      }));
    }
    return { ok: true };
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    const senderPage = sender.url?.split(/[?#]/u)[0];
    if (message?.type === "set-mirror-site" && senderPage === popupPage) {
      void enqueue(() => change(message)).then(reply, () => reply({ ok: false }));
    } else if (message?.type === "set-site-mirror" && senderPage === optionsPage) {
      void enqueue(() => changeSiteMirror(message)).then(reply, () => reply({ ok: false }));
    } else if (message?.type === "save-picked-region" && sender.tab && sender.frameId === 0
      && sender.id === chrome.runtime.id && publisherOrigin(sender.url) === message.origin) {
      void enqueue(async () => {
        const origin = message.origin;
        const current = (await load())[origin];
        const existing = current?.type === "publisher" && !current.removed;
        const rule = existing ? { ...current } : { type: "publisher", enabled: true, paths: [], subdomains: false };
        if (!rule.enabled) return { ok: false, reason: "本站规则已停用，请在「全部网站规则」中启用。" };
        const picked = message.selectors;
        if (!picked || !normalizePublisher({ ...rule, selectors: picked })) return { ok: false };
        if (message.mode === "new" && (rule.selectors?.venue || rule.regions?.length)) {
          if (!picked.venue) return { ok: false, reason: "新增区域请先点选刊名。" };
          const { venue, anchor, issn, ...other } = picked;
          const region = { venue, ...(anchor && { anchor }), ...(issn && { issn }) };
          const regions = rule.regions || [];
          if (rule.selectors?.venue === venue) rule.selectors = { ...rule.selectors, ...region };
          else rule.regions = [...regions.filter(item => item.venue !== venue), region];
          if (Object.keys(other).length) rule.selectors = { ...rule.selectors, ...other };
        } else if (Number.isInteger(message.mode) && rule.regions?.[message.mode]) {
          rule.regions[message.mode] = { ...rule.regions[message.mode], ...picked };
        } else rule.selectors = { ...rule.selectors, ...picked };
        return changePublisher({ origin, originalOrigin: existing ? origin : "", rule });
      }).then(reply, () => reply({ ok: false }));
    } else if (message?.type === "set-custom-publisher" && senderPage === optionsPage) {
      void enqueue(() => changePublisher(message)).then(reply, () => reply({ ok: false }));
    } else return false;
    return true;
  });

  async function allows(sender, site, feature = "journal") {
    const url = URL.parse(sender.url);
    const sites = feature === "history" ? CCSearchHistory.sites : definitions;
    if (!sender.tab || sender.frameId !== 0 || !url || !Object.hasOwn(sites, site)) return false;
    const settings = await load();
    const rule = siteRule(settings, url);
    if (rule === undefined || rule.enabled === false) return false;
    const expected = rule.type === "publisher" ? "journal"
      : feature === "history" ? mirrorSearchSite(rule)
        : rule.startsWith("publisher:") ? "journal" : rule;
    return (rule === "" || expected === site) && await authorized(originPattern(url.origin));
  }

  return { allows };
})();
