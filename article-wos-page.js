(() => {
  "use strict";

  const advancedRoute = /^\/wos\/woscc\/advanced-search\/?$/;
  const resultsRoute = /^\/wos\/woscc\/summary\//;
  const titleLinkSelector = '[data-ta="summary-record-title-link"][href*="/full-record/"]';
  const isAdvanced = () => advancedRoute.test(location.pathname);
  const visible = element => element.getClientRects().length > 0;
  const send = type => chrome.runtime.sendMessage({ type }).catch(() => null);
  const compact = text => text.replace(/\s+/gu, "").toLowerCase();

  async function waitFor(read, isCurrent, timeout) {
    const deadline = Date.now() + timeout;
    while (isCurrent() && Date.now() < deadline) {
      const result = read();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 125));
    }
    return null;
  }

  function searchForm() {
    const section = document.querySelector("app-search-advanced");
    const editor = section?.querySelector("textarea#advancedSearchInputArea");
    const button = section?.querySelector('button[data-ta="run-search"]');
    if (!editor || !button || !visible(editor) || !visible(button) || editor.disabled || editor.readOnly) return null;
    return { editor, button };
  }

  async function openUniqueRecord(query) {
    const prefix = compact(query);
    const record = await waitFor(() => {
      if (!resultsRoute.test(location.pathname)) return null;
      const resultTitle = compact(document.title);
      if (!resultTitle.startsWith(prefix) || !/^[–—-]1[–—-]/u.test(resultTitle.slice(prefix.length))) return null;
      const links = [...document.querySelectorAll(titleLinkSelector)].filter(visible);
      return links.length === 1 ? links[0] : null;
    }, () => isAdvanced() || resultsRoute.test(location.pathname), 10_000);
    if (record?.isConnected) record.click();
  }

  async function search() {
    if (!isAdvanced()) return;
    const doi = new URLSearchParams(location.hash.slice(1)).get("cc-doi");
    const external = /^10\.\d{4,9}\/[-A-Z0-9._;()/:+%]{1,240}$/i.test(doi || "");
    const query = external ? 'DO="' + doi + '"' : await send("article-wos-claim");
    if (external) history.replaceState(history.state, "", location.pathname + location.search);
    if (!query) return;

    let edited = false;
    let submitted = false;
    const watch = new AbortController();
    document.addEventListener("input", event => {
      if (event.isTrusted && event.target instanceof HTMLTextAreaElement) edited = true;
    }, { capture: true, signal: watch.signal });
    const isCurrent = () => isAdvanced() && !edited;
    try {
      const form = await waitFor(searchForm, isCurrent, 20_000);
      if (!form) return;

      const { editor } = form;
      editor.value = query;
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      const button = await waitFor(() => {
        const current = searchForm();
        return current?.editor === editor && !current.button.disabled
          && current.button.getAttribute("aria-disabled") !== "true" ? current.button : null;
      }, isCurrent, 4_000);
      if (!button || editor.value !== query) return;

      watch.abort();
      button.click();
      submitted = true;
      if (!external) void send("article-wos-finished");
      if (query.startsWith('DO="')) await openUniqueRecord(query);
      return;
    } finally {
      watch.abort();
      if (!external && !submitted) void send(isCurrent() ? "article-wos-fallback" : "article-wos-finished");
    }
  }

  void search().catch(() => {});
})();
