"use strict";

(() => {
  const reader = CCPdfReader;
  const api = chrome.declarativeNetRequest;
  const ruleId = 21501;
  const navigations = new Map();
  const pdfTabKey = tabId => "pdfTab:" + tabId;
  const webUrls = ["http://*/*", "https://*/*"];
  const frames = { urls: webUrls, types: ["main_frame", "sub_frame"] };
  let queue = Promise.resolve();

  async function sync() {
    if (api) {
      const rules = await api.getDynamicRules();
      if (rules.some(rule => rule.id === ruleId)) await api.updateDynamicRules({ removeRuleIds: [ruleId] });
    }
    const { [reader.enabledKey]: preference } = await chrome.storage.local.get(reader.enabledKey);
    return { enabled: preference === true, supported: true };
  }

  function schedule(task = sync) {
    const operation = queue.then(task);
    queue = operation.catch(() => {});
    return operation;
  }

  function reconcile() {
    void schedule().catch(error => console.warn("PDF reader rule could not be updated", error));
  }

  function updateEmbed(tabId, frameId, viewerUrl, navigation) {
    return schedule(async () => {
      const key = reader.embedKey(tabId);
      const { [key]: stored } = await chrome.storage.session.get(key);
      const viewers = stored && typeof stored === "object" ? stored : {};
      const entireTab = frameId === undefined || (frameId === 0 && !viewerUrl);
      const prior = entireTab ? Object.values(viewers) : [viewers[frameId]];
      const ruleIds = prior.map(record => record?.ruleId).filter(Number.isInteger);
      if (ruleIds.length) await api?.updateSessionRules({ removeRuleIds: ruleIds }).catch(() => {});
      if (entireTab) {
        if (stored) await chrome.storage.session.remove(key);
        return;
      }
      if (viewerUrl) {
        const ruleId = navigation?.referrer && await replayReferrer(tabId, navigation).catch(() => undefined);
        viewers[frameId] = { url: viewerUrl, ruleId: ruleId || null };
      } else if (Object.hasOwn(viewers, frameId)) {
        delete viewers[frameId];
      } else {
        return;
      }
      if (Object.keys(viewers).length) await chrome.storage.session.set({ [key]: viewers });
      else await chrome.storage.session.remove(key);
    });
  }

  chrome.webRequest?.onBeforeRequest.addListener(({ tabId, frameId }) => {
    if (tabId < 0) return;
    if (frameId === 0) {
      navigations.delete(tabId);
      void chrome.storage.session.remove(pdfTabKey(tabId)).catch(() => {});
    } else {
      navigations.get(tabId)?.delete(frameId);
    }
    void updateEmbed(tabId, frameId).catch(() => {});
  }, frames);

  // Reuse the original PDF navigation's Referer in the tab that requested it.
  // Publishers can return an HTML verification page when the Referer is absent.
  chrome.webRequest?.onBeforeSendHeaders.addListener(details => {
    if (details.tabId < 0 || details.method !== "GET") return;
    const referrer = reader.onlineUrl(details.requestHeaders?.find(header => header.name.toLowerCase() === "referer")?.value);
    const accept = details.requestHeaders?.find(header => header.name.toLowerCase() === "accept")?.value;
    if (!referrer && !accept) return;
    if (!navigations.has(details.tabId)) navigations.set(details.tabId, new Map());
    navigations.get(details.tabId).set(details.frameId, { url: details.url, referrer: referrer?.href, accept });
  }, frames, ["requestHeaders", "extraHeaders"]);

  chrome.webRequest?.onHeadersReceived.addListener(details => {
    if (details.statusCode >= 300 && details.statusCode < 400) return;
    const type = details.responseHeaders?.find(header => header.name.toLowerCase() === "content-type")?.value;
    if (type?.split(";")[0].trim().toLowerCase() !== reader.mimeType) {
      navigations.get(details.tabId)?.delete(details.frameId);
      return;
    }
    // Match the browser's cached representation only when the publisher varies it by Accept.
    const request = navigations.get(details.tabId)?.get(details.frameId);
    if (request) request.varyAccept = details.responseHeaders?.some(header =>
      header.name.toLowerCase() === "vary" && header.value?.split(",").some(name => name.trim().toLowerCase() === "accept"));
    if (details.tabId >= 0 && details.frameId === 0) {
      void chrome.storage.session.set({ [pdfTabKey(details.tabId)]: details.url }).catch(() => {});
    }
  }, frames, ["responseHeaders"]);

  async function replayReferrer(tabId, { url, referrer }) {
    if (!api) return;
    const occupiedIds = new Set((await api.getSessionRules()).map(rule => rule.id));
    let id = 21600;
    while (occupiedIds.has(id)) id++;
    const target = new URL(url);
    // Long signed query strings can exceed the browser's rule size limit.
    const scope = target.href.length <= 1500 ? target.href : target.origin + target.pathname + "?";
    await api.updateSessionRules({
      addRules: [{
        id, priority: 1,
        action: { type: "modifyHeaders", requestHeaders: [{ header: "referer", operation: "set", value: referrer }] },
        condition: {
          urlFilter: "|" + scope + (target.href === scope ? "|" : ""), isUrlFilterCaseSensitive: true,
          initiatorDomains: [target.hostname], tabIds: [tabId], resourceTypes: ["xmlhttprequest"],
        },
      }],
    });
    return id;
  }

  async function registerEmbed(sender, manual) {
    const source = reader.onlineUrl(sender.url);
    if (!source || !Number.isInteger(sender.tab?.id) || !Number.isInteger(sender.frameId)) return { ok: false };
    const { [reader.enabledKey]: preference } = await chrome.storage.local.get(reader.enabledKey);
    if (!manual && preference !== true) return { ok: false };
    const original = new URL(source);
    original.hash = "";
    const frames = navigations.get(sender.tab.id);
    const request = frames?.get(sender.frameId);
    frames?.delete(sender.frameId);
    const navigation = !sender.tab.incognito && request?.url === original.href ? request : null;
    const token = crypto.randomUUID();
    const viewer = new URL(reader.viewerUrl(source.href));
    viewer.searchParams.set("inline", token);
    await updateEmbed(sender.tab.id, sender.frameId, viewer.href.split("#")[0], navigation);
    return { ok: true, url: viewer.href, accept: navigation?.varyAccept ? navigation.accept : undefined };
  }

  async function redirect(sender) {
    if (sender.frameId !== 0 || !sender.tab?.id || !reader.isExtensionPage(sender.url, reader.bridgePath)) return null;
    const bridge = new URL(sender.url);
    const separator = bridge.search.indexOf(":");
    if (separator < 0) return null;
    const { pdfAutoOpenToken: token } = await chrome.storage.local.get("pdfAutoOpenToken");
    if (bridge.search.slice(1, separator) !== token) return null;
    const source = reader.onlineUrl(bridge.search.slice(separator + 1) + bridge.hash);
    if (source) {
      await schedule();
      await chrome.tabs.update(sender.tab.id, { url: source.href });
    }
    return null;
  }

  async function openLocalPdf(tabId, source) {
    if (!await chrome.extension.isAllowedFileSchemeAccess()) return;
    const tab = await chrome.tabs.get(tabId);
    if (tab.url !== source.href || (tab.pendingUrl && tab.pendingUrl !== tab.url)) return;
    await chrome.tabs.update(tabId, { url: reader.viewerUrl(source.href) });
  }

  async function openInBrowser(tabId, source) {
    if (!source || !Number.isInteger(tabId)) return { ok: false };
    await chrome.tabs.update(tabId, { url: reader.browserUrl(source) });
    return { ok: true };
  }

  async function currentPdfKind(tab) {
    if (!Number.isInteger(tab?.id) || (tab.pendingUrl && tab.pendingUrl !== tab.url)) return null;
    const local = reader.localPdfUrl(tab.url);
    if (!tab.url || local) {
      const allowed = await chrome.extension.isAllowedFileSchemeAccess();
      if (!allowed) return "picker";
      return local ? "local" : null;
    }
    const source = reader.onlineUrl(tab.url);
    if (!source) return null;
    source.hash = "";
    const key = pdfTabKey(tab.id);
    if ((await chrome.storage.session.get(key))[key] === source.href) return "online";
    const [page] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => document.contentType,
    }).catch(() => []);
    const isPdf = page?.result ? page.result === reader.mimeType : reader.hasPdfExtension(source);
    return isPdf ? "online" : null;
  }

  async function handle(message, sender) {
    const { type } = message;
    if (type === "pdf-embed-register") return registerEmbed(sender, message.manual === true);
    if (type === "pdf-embed-check") return { ok: sender.frameId !== 0 && await reader.isViewerSender(sender) };
    if (type === "pdf-redirect") return { url: await redirect(sender) };
    if ((type === "pdf-current-page" || type === "pdf-open-current") && sender.url === chrome.runtime.getURL("popup.html")) {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id !== message.tabId || tab?.url !== message.url) return { ok: false };
      const kind = await currentPdfKind(tab);
      if (type === "pdf-current-page") return { kind };
      if (!kind || kind !== message.kind) return { ok: false };
      if (kind === "picker") {
        await chrome.tabs.create({ url: reader.viewerUrl(), openerTabId: tab.id });
      } else if (kind === "local" || !await chrome.tabs.sendMessage(tab.id, { type: "pdf-embed-manual" }).catch(() => false)) {
        await chrome.tabs.update(tab.id, { url: reader.viewerUrl(tab.url) });
      }
      return { ok: true };
    }
    if (type === "pdf-auto-setting" && reader.isExtensionPage(sender.url, "setting.html")) {
      return { ok: true, ...await schedule() };
    }
    if (type === "pdf-open-in-browser" && await reader.isViewerSender(sender)) {
      const current = new URL(sender.url);
      const value = current.searchParams.get("src");
      const source = reader.onlineUrl(value) || reader.localPdfUrl(value);
      if (source && current.hash) source.hash = current.hash;
      return openInBrowser(sender.tab?.id, source);
    }
    return { ok: false };
  }

  const messages = new Set(["pdf-redirect", "pdf-current-page", "pdf-open-current", "pdf-auto-setting", "pdf-open-in-browser", "pdf-embed-register", "pdf-embed-check"]);
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (!messages.has(message?.type)) return false;
    void handle(message, sender).then(reply, () => reply({ ok: false }));
    return true;
  });

  chrome.tabs.onUpdated.addListener((tabId, { url }) => {
    const source = reader.localPdfUrl(url);
    if (source && !reader.isLocalBrowserUrl(source)) void openLocalPdf(tabId, source).catch(() => {});
  });

  chrome.tabs.onRemoved.addListener(tabId => {
    navigations.delete(tabId);
    void chrome.storage.session.remove(pdfTabKey(tabId)).catch(() => {});
    void updateEmbed(tabId).catch(() => {});
  });
  chrome.runtime.onInstalled.addListener(reconcile);
  chrome.runtime.onStartup.addListener(reconcile);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[reader.enabledKey]) reconcile();
  });
})();
