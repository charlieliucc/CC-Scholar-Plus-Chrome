"use strict";

globalThis.CCExcerptPage = (() => {
  const model = CCExcerptModel;
  const anchor = CCExcerptAnchor;
  const highlightName = "cc-scholar-excerpt";
  let source;
  let entries = [];
  let revision = 0;
  let renderTimer;
  let jump;
  let jumpTimer;
  let noticeTimer;
  let notice;

  const observer = new MutationObserver(() => {
    if (source !== model.source(location.href)) void load();
    else scheduleRender();
  });

  function request(type, data = {}) {
    return chrome.runtime.sendMessage({ type, source, ...data });
  }

  function showNotice(text) {
    notice ??= document.createElement("div");
    notice.id = "cc-excerpt-notice";
    notice.setAttribute("role", "status");
    notice.textContent = text;
    if (!notice.isConnected) document.documentElement.append(notice);
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => notice.remove(), 4000);
  }

  function finishJump() {
    clearTimeout(jumpTimer);
    jump = null;
    void request("excerpt-jump-finished").catch(() => {});
  }

  function render() {
    if (source !== model.source(location.href)) {
      void load();
      return;
    }
    if (!entries.length || !document.body) {
      CSS.highlights?.delete(highlightName);
      return;
    }
    const documentText = anchor.index(document.body);
    const highlights = [];
    for (const { id, quote } of entries) {
      const range = anchor.restore(documentText, quote);
      if (!range) continue;
      highlights.push(range);
      if (jump === id) {
        finishJump();
        const parent = range.startContainer.parentElement;
        parent?.scrollIntoView({ block: "center" });
        const rect = range.getClientRects()[0];
        if (rect && (rect.top < 72 || rect.top > innerHeight - 72)) scrollBy(0, rect.top - innerHeight / 2);
      }
    }
    if (CSS.highlights) {
      if (highlights.length) CSS.highlights.set(highlightName, new Highlight(...highlights));
      else CSS.highlights.delete(highlightName);
    }
  }

  function scheduleRender() {
    if (!entries.length) return;
    clearTimeout(renderTimer);
    renderTimer = setTimeout(render, 140);
  }

  async function load() {
    const current = model.source(location.href);
    if (source !== current) {
      source = current;
      entries = [];
      clearTimeout(jumpTimer);
      jump = null;
      CSS.highlights?.delete(highlightName);
      observer.disconnect();
    }
    if (!current) return;
    const token = ++revision;
    try {
      const result = await request("excerpt-page");
      if (!result?.ok || token !== revision || current !== model.source(location.href)) return;
      entries = result.entries;
      if (result.jump && result.jump !== jump) {
        jump = result.jump;
        clearTimeout(jumpTimer);
        jumpTimer = setTimeout(() => {
          if (jump) showNotice("暂未定位到原文。摘录仍可在阅读页查看。");
          finishJump();
        }, 3500);
      }
      observer.disconnect();
      if (entries.length && document.body) {
        observer.observe(document.body, { childList: true, characterData: true, subtree: true,
          attributes: true, attributeFilter: ["hidden", "aria-hidden", "class"] });
      }
      render();
    } catch {
      // The content script may outlive an extension reload.
    }
  }

  async function save(range, text) {
    if (!range || !document.body || !document.body.contains(range.commonAncestorContainer) || !range.startContainer.isConnected) {
      return "请重新选中文字。";
    }
    if (text.length > model.limit) return "选中的文字过长，请分段摘录。";
    const current = model.source(location.href);
    const quote = anchor.describe(anchor.index(document.body), range);
    if (!current || !model.validQuote(quote)) return "此处无法摘录，请重新选择正文。";
    try {
      const doi = document.querySelector("meta:is([name='citation_doi' i], [name='prism.doi' i], [name='dc.identifier.doi' i])")?.content;
      const result = await request("excerpt-save", { source: current, title: document.title, doi, quote, text });
      if (!result?.ok) return "保存失败，请重试。";
      void load();
      return "";
    } catch {
      return "保存失败，请重试。";
    }
  }

  function connect() {
    chrome.runtime.onMessage.addListener(message => {
      if (message?.type === "excerpts-changed") void load();
    });
    window.addEventListener("hashchange", () => void load());
    window.addEventListener("popstate", () => void load());
    window.navigation?.addEventListener("currententrychange", () => void load());
    void load();
  }

  return { connect, save };
})();
