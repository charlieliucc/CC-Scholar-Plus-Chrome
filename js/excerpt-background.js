"use strict";

globalThis.CCExcerptBackground = (() => {
  const model = CCExcerptModel;
  const store = CCExcerptStore;
  const jumpKey = tabId => "excerptJump:" + tabId;
  const page = chrome.runtime.getURL("reading.html");

  function changed(source, fingerprint) {
    void chrome.runtime.sendMessage({ type: "excerpts-changed", source, fingerprint }).catch(() => {});
    if (fingerprint) return;
    void chrome.tabs.query({}).then(tabs => {
      for (const { id, url } of tabs) {
        if (model.source(url) && (!source || source === model.source(url))) {
          void chrome.tabs.sendMessage(id, { type: "excerpts-changed" }).catch(() => {});
        }
      }
    }).catch(() => {});
  }

  async function open(id) {
    const entry = await store.get(id);
    if (!entry) return { ok: false };
    if (entry.pdf) {
      await chrome.tabs.create({ url: CCPdfReader.viewerUrl(entry.source, entry.id) });
      return { ok: true };
    }
    const tab = await chrome.tabs.create({ url: "about:blank" });
    const key = jumpKey(tab.id);
    try {
      await chrome.storage.session.set({ [key]: { id, source: entry.source, expires: Date.now() + 30000 } });
      await chrome.tabs.update(tab.id, { url: entry.source });
      return { ok: true };
    } catch (error) {
      await chrome.storage.session.remove(key).catch(() => {});
      await chrome.tabs.remove(tab.id).catch(() => {});
      throw error;
    }
  }

  async function onMessage(message, sender) {
    const { type } = message;
    if (sender.url?.split(/[?#]/u)[0] === page) {
      if (type === "excerpt-library") return { ok: true, entries: await store.list() };
      if (!model.isId(message.id)) return { ok: false };
      if (type === "excerpt-open") return open(message.id);
      if (type === "excerpt-remove") {
        const removed = await store.remove(message.id);
        if (removed) changed(removed.source, removed.pdf?.fingerprint);
        return { ok: true };
      }
      return { ok: false };
    }

    if (await CCPdfReader.isViewerSender(sender)) {
      const params = new URL(sender.url).searchParams;
      if (type === "pdf-excerpt-load") {
        if (!model.isFingerprint(message.fingerprint)) return { ok: false };
        const id = params.get("excerpt");
        const [entries, target] = await Promise.all([store.forPdf(message.fingerprint),
          model.isId(id) ? store.get(id) : null]);
        return { ok: true, entries,
          target: target?.pdf ? { id: target.id, fingerprint: target.pdf.fingerprint } : null };
      }
      if (type === "pdf-excerpt-update") {
        if (!model.isId(message.id) || !model.isFingerprint(message.fingerprint)
            || !model.validPdfDetails(message.details)) return { ok: false };
        const entry = await store.updatePdf(message.id, message.fingerprint, message.details);
        if (entry) changed(entry.source, entry.pdf.fingerprint);
        return { ok: Boolean(entry) };
      }
      if (type !== "pdf-excerpt-save" || !model.validPdf(message.pdf)
          || (message.details !== undefined && !model.validPdfDetails(message.details))) return { ok: false };
      const entry = await store.save({
        id: crypto.randomUUID(), source: message.local === true ? null : model.source(params.get("src") ?? sender.tab?.url),
        title: typeof message.title === "string" ? message.title.slice(0, 1000) : "",
        text: message.text, pdf: message.pdf, details: message.details, createdAt: new Date().toISOString(),
      });
      changed(entry.source, entry.pdf.fingerprint);
      return { ok: true, entry };
    }

    const source = model.source(sender.url);
    const tabId = sender.tab?.id;
    if (!source || sender.frameId !== 0 || !Number.isInteger(tabId) || source !== message.source) return { ok: false };
    const key = jumpKey(tabId);
    if (type === "excerpt-page") {
      const [entries, items] = await Promise.all([store.forSource(source), chrome.storage.session.get(key)]);
      const jump = items[key];
      return { ok: true, entries, jump: jump?.source === source && jump.expires > Date.now() ? jump.id : null };
    }
    if (type === "excerpt-jump-finished") {
      await chrome.storage.session.remove(key);
      return { ok: true };
    }
    if (type !== "excerpt-save" || !model.validQuote(message.quote)) return { ok: false };
    const tab = await chrome.tabs.get(tabId);
    if (model.source(tab.url) !== source || tab.pendingUrl) return { ok: false };
    const entry = await store.save({
      id: crypto.randomUUID(), source, title: typeof message.title === "string" ? message.title.slice(0, 1000) : "",
      text: message.text, doi: model.doi(message.doi), quote: message.quote, createdAt: new Date().toISOString(),
    });
    changed(source);
    return { ok: true, entry };
  }

  const types = new Set(["excerpt-page", "excerpt-save", "excerpt-jump-finished", "excerpt-library", "excerpt-remove", "excerpt-open", "pdf-excerpt-load", "pdf-excerpt-save", "pdf-excerpt-update"]);
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (!types.has(message?.type)) return false;
    void onMessage(message, sender).then(reply, () => reply({ ok: false }));
    return true;
  });
  chrome.tabs.onRemoved.addListener(tabId => void chrome.storage.session.remove(jumpKey(tabId)).catch(() => {}));

  return { changed };
})();
