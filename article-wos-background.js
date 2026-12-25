(() => {
  "use strict";

  const advancedPath = "/wos/woscc/advanced-search";
  const internationalHost = "www.webofscience.com";
  const chinaHost = "webofscience.clarivate.cn";
  const hosts = [internationalHost, "webofscience.com", chinaHost];
  const hostPatterns = ["https://*.webofscience.com/wos/*", `https://${chinaHost}/wos/*`];
  const searchPage = chrome.runtime.getURL("article-wos-search.html");

  function searchKey(tabId) {
    return "articleWosSearch:" + tabId;
  }

  function isSearchPage(raw, allowResults) {
    const url = URL.parse(raw);
    return url?.protocol === "https:"
      && hosts.includes(url.hostname)
      && (/^\/wos\/woscc\/advanced-search\/?$/.test(url.pathname)
        || (allowResults && url.pathname.startsWith("/wos/woscc/summary/")));
  }

  async function advancedSearchUrl() {
    const tabs = await chrome.tabs.query({ currentWindow: true, url: hostPatterns });
    tabs.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
    const hasChinaSession = URL.parse(tabs[0]?.url)?.hostname === chinaHost;
    const useChina = tabs.length ? hasChinaSession : /^zh-(?:CN|Hans)(?:-|$)/i.test(chrome.i18n.getUILanguage());
    return `https://${useChina ? chinaHost : internationalHost}${advancedPath}`;
  }

  async function openSearch(doi, titleQuery) {
    const doiQuery = doi && !/["\\]/.test(doi) ? `DO="${doi}"` : "";
    const query = doiQuery || titleQuery;
    if (!query) return false;
    const job = {
      query,
      fallback: [doiQuery, titleQuery].filter(Boolean).join(" OR "),
      expiresAt: Date.now() + 120_000,
    };
    const destination = await advancedSearchUrl();
    const { id: tabId } = await chrome.tabs.create({ url: "about:blank", active: false });
    const key = searchKey(tabId);
    try {
      await chrome.storage.session.set({ [key]: job });
      await chrome.tabs.update(tabId, { url: destination, active: true });
      return true;
    } catch {
      await Promise.allSettled([chrome.storage.session.remove(key), chrome.tabs.remove(tabId)]);
      return false;
    }
  }

  async function searchJob(type, sender) {
    const tabId = sender.tab.id;
    const key = searchKey(tabId);
    const { [key]: job } = await chrome.storage.session.get(key);
    if (!job || job.expiresAt < Date.now()) {
      await chrome.storage.session.remove(key);
      return null;
    }
    if (type === "article-wos-claim") {
      if (job.documentId) return null;
      await chrome.storage.session.set({ [key]: { ...job, documentId: sender.documentId } });
      return job.query;
    }
    if (job.documentId !== sender.documentId) return null;
    if (type === "article-wos-fallback") {
      const tab = await chrome.tabs.get(tabId);
      if (tab.url === sender.url && (!tab.pendingUrl || tab.pendingUrl === sender.url)) {
        await chrome.tabs.update(tabId, { url: searchPage });
      }
    } else {
      await chrome.storage.session.remove(key);
    }
    return null;
  }

  chrome.tabs.onRemoved.addListener(tabId => {
    void chrome.storage.session.remove(searchKey(tabId)).catch(() => {});
  });

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type === "article-wos-open" && sender.url === chrome.runtime.getURL("popup.html")) {
      const doi = CCArticleLinks.normalize(message.doi);
      if (!doi || typeof message.query !== "string" || !/^TI="[^"\r\n]+"$/.test(message.query)) return false;
      void openSearch(doi, message.query).then(reply, () => reply(false));
      return true;
    }
    if (message?.type === "springer-reference-wos-open" || message?.type === "pdf-reference-wos-open") {
      if (sender.tab?.id == null) return false;
      const url = URL.parse(sender.url);
      if (message.type === "springer-reference-wos-open") {
        if (sender.frameId !== 0 || url?.origin !== "https://link.springer.com"
            || !/^\/(?:article|chapter)\//.test(url.pathname)) return false;
      } else if (!CCPdfReader.isExtensionPage(sender.url, CCPdfReader.viewerPath)) return false;
      const doi = CCArticleLinks.normalize(message.doi);
      const title = typeof message.title === "string"
        ? message.title.replace(/["\\]/g, "").replace(/\s+/g, " ").trim() : "";
      const titleQuery = title && title.length <= 1000 ? `TI="${title}"` : "";
      void openSearch(doi, titleQuery).then(reply, () => reply(false));
      return true;
    }
    if (message?.type === "article-wos-query" && sender.url === searchPage && sender.tab?.id != null) {
      const key = searchKey(sender.tab.id);
      void chrome.storage.session.get(key).then(data => reply(data[key]?.fallback || ""), () => reply(""));
      return true;
    }
    if (["article-wos-claim", "article-wos-fallback", "article-wos-finished"].includes(message?.type)
      && sender.frameId === 0 && sender.tab?.id != null && sender.documentId && isSearchPage(sender.url, message.type === "article-wos-finished")) {
      void searchJob(message.type, sender).then(reply, () => reply(null));
      return true;
    }
    return false;
  });
})();
