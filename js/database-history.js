(() => {
  "use strict";

  const { databaseSearch, databaseSite, publisherSearch, publisherSite, settingKey } = CCSearchHistory;
  const searchRoute = url => databaseSearch(url) ?? publisherSearch(url);
  const compact = value => typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "";
  const countPattern = /(?:^|\b)(\d+(?:[,\u00a0\u202f， ]\d{3})*)\s*(?:search\s+)?(?:results?|documents?|articles?|records?|papers?|hits)\b|(?:共(?:找到|检索到)?|找到|检索到)\s*(\d+(?:[,\u00a0\u202f， ]\d{3})*)\s*(?:条|项|篇|个)|(\d+(?:[,\u00a0\u202f， ]\d{3})*)\s*[个個條条项項篇]\s*(?:检索|檢索)?(?:结果|結果|文献|文獻|记录|記錄)/iu;
  const zeroPattern = /\bno (?:(?:search )?(?:results?|documents?|articles?|records?|papers?|hits)|matches to your query could be found)\b|未找到|未檢索到|没有(?:检索)?结果|沒有(?:檢索)?結果|没有找到|没有检索到/i;
  let timer;
  let stored;
  let enabled = false;

  function shownText(root, selector) {
    for (const node of root.querySelectorAll(selector)) {
      if (!node.getClientRects().length || node.closest("[hidden], [aria-hidden=true]")) continue;
      const text = compact(node.textContent);
      if (text) return text;
    }
    return "";
  }

  function fieldValue(root, selector) {
    for (const field of root.querySelectorAll(selector)) {
      if (field === root.activeElement || !field.getClientRects().length) continue;
      const value = compact(field.value);
      if (value) return value;
    }
    return "";
  }

  function countFrom(text) {
    const match = text.match(countPattern);
    const range = text.match(/\b\d+\s*(?:[-–]\s*\d+)?\s+of\s+([\d,]+)\b|\bresults?\s*\(([\d,]+)\)/i);
    const digits = match?.[1] || match?.[2] || match?.[3] || range?.[1] || range?.[2] || (/^\d+(?:[,， ]\d{3})*$/u.test(text) ? text : "");
    const number = digits ? Number(digits.replace(/\D/g, "")) : zeroPattern.test(text) ? 0 : null;
    return Number.isSafeInteger(number) ? number : null;
  }

  function resultPage(route, root) {
    const get = selector => shownText(root, selector);
    const read = selector => fieldValue(root, selector);
    const headings = 'main h1, main h2, [role="main"] h1, [role="main"] h2';
    const filters = [...route.filters];
    let queryText = route.query;
    let amount = "";
    let exact = false;
    let ready = false;
    switch (route.site) {
      case "pubmed":
        amount = get(".results-amount .value, .no-results, #search-results .results-amount");
        ready = Boolean(amount || root.querySelector("main .search-results, #search-results, .search-results-chunk"));
        break;
      case "scopus": {
        const executed = read("textarea#advancedQueryTextArea") || get("#advancedQueryTextArea:not(textarea), [data-testid=advanced-query]");
        queryText = executed || queryText || read('input[id^="autosuggest-"][id$="-input"], input[name=query]');
        exact = Boolean(executed);
        amount = get('[data-testid="label-search-results-header"], [data-testid="search-results-count"], [data-testid="no-results"], .no-results');
        const field = root.querySelector('[data-testid="select-search-within"]')?.selectedOptions?.[0];
        if (!exact && field?.textContent.trim()) filters.push("检索字段 · " + compact(field.textContent));
        for (const item of root.querySelectorAll(
          '[data-testid="applied-filters"] [data-testid="filter-chip"], [data-testid="applied-filter"], [data-testid="selected-filters"] [data-testid="filter-chip"], [data-testid="scopus-refine"] input:checked',
        )) {
          if (!item.getClientRects().length || item.closest("[hidden], [aria-hidden=true]")) continue;
          const label = compact(item.labels?.[0]?.textContent || item.textContent);
          if (label) filters.push(label);
        }
        ready = Boolean(amount || root.querySelector('[data-testid="search-results-list"], [data-testid="no-results"]'));
        break;
      }
      case "proquest":
        queryText ||= read("textarea#searchTerm, input#searchTerm");
        amount = get("#pqResultsCount, [data-testid=results-count], .no-results");
        for (const item of root.querySelectorAll('#applied-filters li .applied, input[id^="filterCheckbox_"]:checked')) {
          const label = compact(item.labels?.[0]?.textContent || item.textContent).replace(/\s*\(page updates automatically.*$/i, "");
          if (label) filters.push(label);
        }
        ready = Boolean(amount || root.querySelector("#results-list, #resultsList"));
        break;
      case "jstor":
        amount = get('[data-testid="total-results"], [data-testid="search-results-count"], .results-count, .search-results-count, .no-results')
          || [...root.querySelectorAll(headings)].map(node => compact(node.textContent)).find(text => countFrom(text) !== null) || "";
        ready = Boolean(countFrom(amount) !== null || root.querySelector("[data-testid=search-results], #search-results, .search-results"));
        break;
      case "cnki": {
        queryText ||= read("#txt_SearchText, input.search-input, input[name=txt_SearchText]");
        const stated = get(".search-condition .condition-text, .search-condition-text");
        if (stated) queryText = stated;
        const applied = get(".search-condition .filter-text, .selected-conditions, .refine-selected");
        if (applied) filters.push(applied);
        const field = root.querySelector("#DBFieldList")?.selectedOptions?.[0];
        if (field?.textContent.trim()) filters.push("检索字段 · " + compact(field.textContent));
        const frame = root.querySelector("iframe#grid, iframe[name=iframeResult], iframe[src*='/grid']");
        let resultRoot = root;
        try { resultRoot = frame?.contentDocument || root; } catch { /* Keep the top document. */ }
        amount = shownText(resultRoot, ".pagerTitleCell, .total-records, .record-count, .no-result, .no-results");
        ready = Boolean(amount || resultRoot.querySelector(".result-table-list, .result-table, #gridTable"));
        break;
      }
      case "semantic":
        amount = get('[data-test-id="search-result-count"], [data-test-id="result-count"], [data-testid="search-results-count"], .search-results-count, .no-results')
          || [...root.querySelectorAll(headings)].map(node => compact(node.textContent)).find(text => countFrom(text) !== null) || "";
        ready = Boolean(countFrom(amount) !== null || root.querySelector('[data-test-id="paper-row"], [data-selenium-selector="search-result"], .cl-paper-row'));
        break;
      case "dblp":
        amount = get(".search-results-count, #completesearch-publs .count, #no-hits");
        ready = countFrom(amount) !== null || Boolean(get(".publ-list .entry, #completesearch-authors li, #completesearch-venues li"));
        break;
      case "connected":
        if (route.id) {
          queryText = get(".origin-paper-title + div h5, .navbar-paper-title");
          ready = Boolean(queryText && (get(".origin-paper-title, .bad-graph-text") || root.querySelector("#maingraph .nodes circle")));
        } else {
          amount = get(".search-container .results-counter")
            || [...root.querySelectorAll(".search-container p")].filter(node => node.getClientRects().length)
              .map(node => compact(node.textContent))
              .find(text => /^No results found\b/i.test(text)) || "";
          ready = countFrom(amount) !== null || Boolean(get(".search-container .search-result-component"));
        }
        break;
      default: {
        if (/^(?:just a moment[.!…]*|client challenge|access denied|let's confirm you are human|service unavailable|page not found|ieee xplore\s*[-–]\s*unable to load page)$/i.test(root.title.trim())) break;
        const zero = '[data-testid="no-results"], [data-test="no-results"], .no-results, .search-no-results';
        amount = get(route.count) || get(zero)
          || [...root.querySelectorAll(headings)].filter(node => node.getClientRects().length)
            .map(node => compact(node.textContent)).find(text => countFrom(text) !== null) || "";
        ready = countFrom(amount) !== null || [...root.querySelectorAll(route.results)]
          .some(node => node.getClientRects().length && !node.closest("[hidden], [aria-hidden=true], [aria-busy=true]"));
        if (route.site === "plos" && get("#search-results .search-results-none-found")) amount = "0";
      }
    }
    return ready && queryText ? {
      queryText,
      queryCapture: exact ? "exact" : "as-typed",
      resultCount: countFrom(amount),
      filterLabels: [...new Set(filters)].sort(),
      url: route.url,
    } : null;
  }

  if (globalThis.CCMirrorPage) {
    globalThis.CCDatabaseResultPage = resultPage;
    return;
  }

  async function save(mode) {
    if (mode === "auto" && !enabled) return { ok: true, skipped: true };
    const route = searchRoute(new URL(location.href));
    const data = route && resultPage(route, document);
    if (!data) return { ok: false, reason: "not-ready" };
    const signature = JSON.stringify(data);
    if (mode === "auto" && signature === stored) return { ok: true };
    try {
      const result = await chrome.runtime.sendMessage({ type: "save-search", mode, data, pageUrl: location.href });
      if (result?.ok) stored = signature;
      return result ?? { ok: false, reason: "storage" };
    } catch {
      return { ok: false, reason: "storage" };
    }
  }

  const address = new URL(location.href);
  // Results can be reached by same-document navigation from a landing page.
  const site = databaseSite(address) || publisherSite(address);
  if (!site) return;
  const preference = settingKey(site);

  function schedule() {
    if (!enabled || timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      void save("auto");
    }, 250);
  }

  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message?.type !== "save-current-search") return false;
    void save("manual").then(reply, () => reply({ ok: false, reason: "storage" }));
    return true;
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[preference]) return;
    enabled = changes[preference].newValue === true;
    stored = undefined;
    schedule();
  });
  chrome.storage.local.get({ [preference]: false }).then(values => {
    enabled = values[preference];
    schedule();
  }).catch(() => {});
  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ["checked", "aria-checked", "aria-selected", "aria-busy", "aria-hidden", "hidden"],
  });
  document.addEventListener("change", schedule, true);
  document.addEventListener("load", event => {
    if (event.target instanceof HTMLIFrameElement) schedule();
  }, true);
  window.navigation?.addEventListener("navigatesuccess", schedule);
})();
