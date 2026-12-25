(() => {
  "use strict";

  const doiByRecord = new Map();
  const countByQuery = new Map();
  const cardSelector = "app-record";
  const impactAction = '[role="menuitem"][data-ta="jcr-link"]';
  const journalMenu = '[data-ta="jcr-link-menu"]';
  const journalTrigger = journalMenu + ', [data-ta="jcr-link-preview"]';
  const journalBadges = ".wos-enhancer-journal-badges";
  const resultBadgeRow = ".wos-enhancer-result-badges";
  const recordOptions = 'button[aria-label^="Options for record " i]';
  const recordRoute = /^\/wos\/[a-z\d-]+\/full-record\//i;
  const recordTrigger = '[data-ta="jcr-link"]:not([role="menuitem"])';
  const { normalize, doiField, doiFromField, visibleDoiLinks, shortcuts, afterBadges, place, observe } = CCArticleLinks;
  const articleLinkSettings = {};
  const mirrorPage = globalThis.CCMirrorPage;
  let renderingMirrorWos = false;
  const manualSaveWait = 12_000;
  let scheduled = false;
  let searchTimer;
  let savedSignature;
  let autoSaveEnabled = false;
  let impactRequest = 0;
  let showJcr;
  let showSiteJournal;

  function clean(value) {
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  }

  function currentRoute() {
    const parts = location.pathname.match(/^\/wos\/([a-z\d-]+)\/summary\/([^/]+)(?:\/|$)/i);
    if (!parts || !/^[\w:.-]{1,160}$/.test(parts[2])) return null;
    return { database: parts[1], queryId: parts[2] };
  }

  function recordKey(card) {
    const title = card.querySelector('[data-ta="summary-record-title-link"][href*="/full-record/"]');
    if (!title) return null;
    try {
      return decodeURIComponent(new URL(title.href).pathname.split("/full-record/")[1].split("/")[0]);
    } catch {
      return null;
    }
  }

  function updateArticleLinks(card, isSearchResult) {
    const row = card.querySelector(shortcuts);
    if (!articleLinkSettings.doi && !articleLinkSettings.sciHub) {
      row?.remove();
      return;
    }
    const links = visibleDoiLinks(card);
    const fields = [...card.querySelectorAll(doiField)];
    const doi = normalize(doiByRecord.get(recordKey(card)));
    const candidates = new Map([...links.map(entry => entry.doi), ...fields.map(doiFromField)]
      .filter(Boolean).map(value => [value.toLowerCase(), value]));
    const currentDoi = doi || (candidates.size === 1 ? candidates.values().next().value : "");
    const inline = links.find(entry => entry.doi.toLowerCase() === currentDoi.toLowerCase())?.node;
    const options = isSearchResult && card.querySelector(recordOptions);
    if (options) {
      place(row, { anchor: options, inline, inlineLayout: true, doi: currentDoi, enabled: articleLinkSettings });
      return;
    }
    const titleLink = card.querySelector('[data-ta="summary-record-title-link"]');
    const title = titleLink?.closest('h1, h2, h3, h4, [role="heading"]') ?? titleLink ?? card.querySelector("h3, h2");
    const anchor = inline ?? card.querySelector(resultBadgeRow) ?? afterBadges(title);
    place(row, { anchor, inline, doi: currentDoi, enabled: articleLinkSettings });
  }

  function journalRows(card) {
    const names = [...card.querySelectorAll('[data-ta*="JCR-category-name_"]')];
    const rows = names.length
      ? names.map(name => name.closest("tr")).filter(Boolean)
      : [...card.querySelectorAll("table")].filter(table =>
        /Journal Impact Factor Summary|JCR-Info Table|期刊影响因子摘要/i.test(table.caption?.textContent ?? "")
        || table.querySelector('[data-ta$="JCR-category"]'),
      ).flatMap(table => [...table.querySelectorAll("tr")].filter(row => row.querySelector("td")));

    return rows.map(row => {
      const category = row.querySelector('[data-ta*="JCR-category-name_"]') ?? row.cells?.[0];
      const edition = row.querySelector('[data-ta*="JCR-edition_"]') ?? category;
      const quartile = row.querySelector('[data-ta*="JCR-quartile_"]') ?? row.cells?.[row.cells.length - 1];
      return {
        category: clean(category?.textContent),
        edition: clean(edition?.textContent).match(/\b(?:SCIE|SSCI|AHCI|A&HCI|ESCI|SCI)\b/i)?.[0]?.toUpperCase(),
        quartile: clean(quartile?.textContent).match(/^Q[1-4]$/i)?.[0]?.toUpperCase(),
      };
    }).filter(row => row.edition || row.quartile);
  }

  function openJournal(trigger) {
    if (!trigger?.isConnected) return;
    if (!trigger.matches(journalMenu)) {
      trigger.click();
      return;
    }

    const request = ++impactRequest;
    const wasOpen = trigger.getAttribute("aria-expanded") === "true";
    const previouslyVisible = new Set([...document.querySelectorAll(impactAction)]
      .filter(item => item.getClientRects().length));
    if (!wasOpen) trigger.click();

    function clickImpact() {
      if (request !== impactRequest || !trigger.isConnected) return true;

      const menuId = trigger.getAttribute("aria-controls");
      const panel = menuId ? document.getElementById(menuId) : null;
      const action = panel?.querySelector(impactAction) ?? (!panel
        ? [...document.querySelectorAll(impactAction)].find(item => item.getClientRects().length
          && (wasOpen || !previouslyVisible.has(item)))
        : null);
      if (!action || action.getAttribute("aria-disabled") === "true") return false;
      action.click();
      return true;
    }

    if (clickImpact()) return;
    const observer = new MutationObserver(() => {
      if (clickImpact()) observer.disconnect();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-controls"] });
    window.setTimeout(() => observer.disconnect(), 650);
  }

  function journalSummary(rows) {
    const quartiles = new Map();
    for (const row of rows) {
      const edition = row.edition ?? "";
      if (!quartiles.has(edition)) quartiles.set(edition, new Set());
      if (row.quartile) quartiles.get(edition).add(row.quartile);
    }
    const groups = [...quartiles].map(([edition, values]) =>
      [edition, [...values].sort().join("/")].filter(Boolean).join(" "));
    return {
      text: ["JCR", ...groups].join(" · "),
      tooltip: [...new Set(rows.map(row => [row.category, row.edition, row.quartile].filter(Boolean).join(" · ")))].join("\n"),
    };
  }

  function journalImpactBadges(scope) {
    const yearLabel = scope.querySelector('[data-ta$="-JCR-year"]');
    const year = clean(yearLabel?.textContent).match(/^(\d{4})(?:\s*年)?$/)?.[1];
    const annual = clean(yearLabel?.closest(".jif-div")?.querySelector(".jif-label-value")?.textContent);
    const fiveYear = clean(scope.querySelector('[data-ta$="-JCR-journal-value"]')?.textContent);
    const numeric = /^<?\s*\d+(?:[.,]\d+)?$/;
    const badges = [];
    if (year && numeric.test(annual)) badges.push({ text: `JIF ${year} · ${annual}`, tooltip: "WoS · 年度影响因子" });
    if (numeric.test(fiveYear)) badges.push({ text: `5年 JIF · ${fiveYear}`, tooltip: "WoS · 五年影响因子" });
    return badges;
  }

  function journalBadgeGroup(existing, scope, trigger) {
    const group = existing ?? document.createElement("span");
    if (!existing) group.className = "wos-enhancer-journal-badges";
    group.onclick = event => {
      if (!event.target.closest("button.wos-enhancer-jcr")) return;
      event.stopPropagation();
      openJournal(trigger);
    };

    const badges = [journalSummary(journalRows(scope)), ...journalImpactBadges(scope)];
    if (group.children.length !== badges.length || badges.some(({ text, tooltip }, index) =>
      group.children[index].textContent !== text || group.children[index].title !== tooltip)) {
      group.replaceChildren(...badges.map(({ text, tooltip }) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "wos-enhancer-jcr";
        button.textContent = text;
        button.title = tooltip;
        button.setAttribute("aria-label", text + " — View Journal Impact");
        return button;
      }));
    }
    return group;
  }

  function updateJournal(card) {
    const trigger = showSiteJournal && showJcr && card.querySelector(journalTrigger);
    const existing = card.querySelector(journalBadges);
    const row = existing?.parentElement?.closest(resultBadgeRow);
    if (!trigger) {
      (row ?? existing)?.remove();
      return;
    }

    const group = journalBadgeGroup(existing, trigger.closest("app-jcr-sidenav") ?? card, trigger);
    const publicationEnd = CCJournalSources.wosPublicationEnd(trigger);
    if (!publicationEnd) {
      if (trigger.nextElementSibling !== group) trigger.after(group);
      row?.remove();
      return;
    }

    const target = row ?? document.createElement("div");
    if (!row) target.className = "wos-enhancer-result-badges";
    if (group.parentElement !== target) target.prepend(group);
    if (publicationEnd.nextElementSibling !== target) publicationEnd.after(target);
  }

  // The full-record page repeats the journal name in the "Source" grid and in
  // the "Journal information" panel, and each copy carries its own JCR sidenav.
  function recordJournals() {
    const lines = [];
    for (const line of document.querySelectorAll(".source-title-display")) {
      const trigger = line.querySelector(recordTrigger);
      const name = [...line.querySelectorAll("a[href]")].find(link => !link.matches(recordTrigger));
      if (name && clean(name.textContent)) lines.push({ line, name, trigger });
    }
    return lines;
  }

  // .source-title-display stacks its children in a column, so the journal name
  // and the badge share a wrapper to sit on one line.
  function updateRecordJournal() {
    for (const { line, name, trigger } of recordJournals()) {
      const holder = name.parentElement?.classList.contains("wos-enhancer-journal-name")
        ? name.parentElement
        : undefined;
      const existing = (holder ?? line).querySelector(journalBadges);
      if (!showSiteJournal || !showJcr || !trigger) {
        existing?.remove();
        if (holder) holder.replaceWith(...holder.childNodes);
        continue;
      }
      if (!holder) {
        const wrapper = document.createElement("span");
        wrapper.className = "wos-enhancer-journal-name";
        name.before(wrapper);
        wrapper.append(name);
      }
      const group = journalBadgeGroup(existing, trigger.closest("app-jcr-sidenav") ?? line, trigger);
      if (name.nextElementSibling !== group) name.after(group);
    }
  }

  function cacheEntry(queryId) {
    try {
      return JSON.parse(localStorage.getItem("wos_search_" + queryId) ?? "null");
    } catch {
      return null;
    }
  }

  function textOf(element) {
    if (!element) return "";
    const copy = element.cloneNode(true);
    copy.querySelectorAll('mat-icon, [aria-hidden="true"], .cdk-visually-hidden').forEach(child => child.remove());
    return clean(copy.textContent);
  }

  function titleSearch() {
    const match = clean(document.title).match(/^(.+?)\s+[–—-]\s+([\d,，. ]+)\s+[–—-]\s+(?:Web of Science|(?:Web of Science\s*)?核心合集)/i);
    if (!match) return null;
    const count = Number(match[2].replace(/\D/g, ""));
    return Number.isSafeInteger(count) ? { queryText: match[1].trim(), count } : null;
  }

  function displayedQuery() {
    const input = document.querySelector('[aria-label="Current search"] button[aria-label*=":"], button[aria-label^="Edit Search:"], button[aria-label^="编辑检索"], button[aria-label^="编辑搜索"]');
    const label = clean(input?.getAttribute("aria-label"));
    const criteria = document.querySelector('[data-ta="search-terms"], .query-details-container .query-content');
    return textOf(criteria) || clean(label.replace(/^[^:：]*[:：]\s*/, "")) || textOf(input);
  }

  function displayedCount() {
    const headings = document.querySelectorAll('[data-ta="search-info-title"], h1, h2, h3, [role="heading"], [role="tab"][aria-selected="true"]');
    for (const heading of headings) {
      if (heading.closest('[aria-hidden="true"]')) continue;
      const text = clean(heading.textContent);
      const result = text.match(/^(?:找到|共找到|共)?\s*(\d+(?:[, .，]\d{3})*)\s*(?:results?\b|documents?\b|records?\b|条|项|个|结果|文献)/i);
      if (result) {
        const count = Number(result[1].replace(/\D/g, ""));
        if (Number.isSafeInteger(count)) return count;
      }
      if (/^(?:no (?:results?|records?)\b|未找到|没有.{0,6}结果)/i.test(text)) return 0;
    }
    return null;
  }

  function queryString(query) {
    if (typeof query === "string") return query.trim();
    if (!Array.isArray(query) || !query.length) return "";
    const rows = query.filter(row => typeof row?.rowText === "string" && row.rowText.trim());
    if (rows.length !== query.length) return "";
    return rows.map((row, index) => {
      const operator = index ? (clean(row.rowBoolean) || "AND") + " " : "";
      const field = clean(row.rowField);
      const text = row.rowText.trim();
      if (!field || /^(?:ADV|WQL|ADVANCED|QUERY)$/i.test(field) || /^#\d+(?:\b|$)/.test(text)) {
        return operator + text;
      }
      return operator + field + "=(" + text + ")";
    }).join(" ");
  }

  function describeSearch(search, visited = new Set()) {
    const query = search?.query ?? search?.wql ?? null;
    const scope = {};
    for (const field of ["mode", "editions", "timespan", "options", "collections", "indexes", "noRefineParent"]) {
      if (search?.[field] != null) scope[field] = search[field];
    }
    const sets = Array.isArray(search?.sets) ? search.sets.map((set, index) => {
      const queryId = set?.qid;
      const reference = "#" + index;
      if (typeof queryId !== "string" || visited.has(queryId) || visited.size >= 12) {
        return { reference, queryId };
      }
      const definition = cacheEntry(queryId);
      return definition
        ? { reference, queryId, ...describeSearch(definition, new Set([...visited, queryId])) }
        : { reference, queryId };
    }) : [];
    return {
      database: search?.database,
      query,
      queryText: queryString(query),
      filters: Array.isArray(search?.refines) ? search.refines : (search ? [] : null),
      scope,
      sets,
    };
  }

  function snapshot() {
    const route = currentRoute();
    if (!route) return null;
    const search = cacheEntry(route.queryId);
    const title = titleSearch();
    const display = displayedQuery();
    // Check the visible result summary before falling back to the document title.
    const count = countByQuery.get(route.queryId) ?? displayedCount()
      ?? title?.count;
    if (!Number.isSafeInteger(count) || count < 0) return null;

    const definition = describeSearch(search, new Set([route.queryId]));
    const queryText = definition.queryText || display || title?.queryText;
    if (!queryText) return null;
    const filterLabels = [...new Set([...document.querySelectorAll(
      '[aria-labelledby="refined-by-label"] .refine-term, .refine-terms ul li',
    )].map(textOf).filter(Boolean))];
    return {
      ...definition,
      queryId: route.queryId,
      database: definition.database ?? route.database.toUpperCase(),
      queryText,
      displayedQuery: display,
      filterLabels,
      resultCount: count,
      url: location.origin + "/wos/" + route.database + "/summary/" + route.queryId + "/relevance/1",
    };
  }

  if (mirrorPage) {
    globalThis.CCWosMirrorSnapshot = () => {
      const title = titleSearch();
      const filters = [...document.querySelectorAll(
        '[aria-labelledby="refined-by-label"] .refine-term, .refine-terms ul li',
      )].map(textOf).filter(Boolean);
      return {
        queryText: displayedQuery() || title?.queryText,
        queryCapture: "as-typed",
        filterLabels: filters,
        resultCount: displayedCount() ?? title?.count ?? null,
      };
    };
  }

  // The query, refinements and result count appear as soon as WoS accepts the
  // search, well before every result card is rendered.
  function waitForSnapshot(timeout) {
    const limit = Date.now() + timeout;
    return new Promise(resolve => {
      const poll = () => {
        const data = snapshot();
        if (data || Date.now() >= limit) resolve(data);
        else setTimeout(poll, 300);
      };
      poll();
    });
  }

  async function saveSearch(mode) {
    if (mode === "auto" && !autoSaveEnabled) return { ok: true, skipped: true };
    // A manual save only stores the query, the refinement rules and the result
    // count, so it does not wait for the result cards to finish rendering.
    const data = mode === "manual" ? await waitForSnapshot(manualSaveWait) : snapshot();
    if (!data) return { ok: false, reason: "not-ready" };
    if (!chrome.runtime?.id) return { ok: false, reason: "reload" };
    const signature = JSON.stringify(data);
    if (mode === "auto" && signature === savedSignature) return { ok: true };
    try {
      const result = await chrome.runtime.sendMessage({ type: "save-search", mode, data, pageUrl: location.href });
      if (result?.ok) savedSignature = signature;
      return result ?? { ok: false, reason: "storage" };
    } catch {
      return { ok: false, reason: chrome.runtime?.id ? "storage" : "reload" };
    }
  }

  function refresh() {
    scheduled = false;
    clearTimeout(searchTimer);
    if (!chrome.runtime?.id) return;
    if (mirrorPage) {
      const site = mirrorPage.originalSite() || mirrorPage.current()?.site;
      const isWos = site === "wos";
      if (!isWos && renderingMirrorWos) {
        for (const node of document.querySelectorAll(`${resultBadgeRow}, ${journalBadges}, ${cardSelector} ${shortcuts}`)) node.remove();
      }
      renderingMirrorWos = isWos;
      if (!isWos) return;
    }
    const route = currentRoute();
    const authorProfile = /^\/wos\/author\/record\/[^/]+(?:\/|$)/i.test(location.pathname);
    const cards = route || authorProfile ? [...document.querySelectorAll(cardSelector)] : [];
    for (const card of cards) {
      updateJournal(card);
      updateArticleLinks(card, Boolean(route));
    }
    if (recordRoute.test(location.pathname)) {
      updateRecordJournal();
    } else {
      for (const group of document.querySelectorAll(`.source-title-display ${journalBadges}`)) group.remove();
    }
    if (route && autoSaveEnabled) searchTimer = setTimeout(() => void saveSearch("auto"), 450);
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(refresh);
  }

  window.addEventListener("wos-enhancer:records:v1", event => {
    const { updates, counts } = event.detail ?? {};
    if (Array.isArray(updates)) {
      for (const pair of updates) {
        if (Array.isArray(pair) && typeof pair[0] === "string" && typeof pair[1] === "string") {
          doiByRecord.set(pair[0], pair[1]);
        }
      }
      while (doiByRecord.size > 5000) doiByRecord.delete(doiByRecord.keys().next().value);
    }
    if (Array.isArray(counts)) {
      for (const pair of counts) {
        if (Array.isArray(pair) && typeof pair[0] === "string" && Number.isSafeInteger(pair[1])) {
          countByQuery.set(pair[0], pair[1]);
        }
      }
      while (countByQuery.size > 500) countByQuery.delete(countByQuery.keys().next().value);
    }
    schedule();
  });
  window.dispatchEvent(new Event("wos-enhancer:ready:v1"));

  if (mirrorPage) window.addEventListener("cc-mirror-updated", schedule);
  else {
    chrome.runtime.onMessage.addListener((message, _sender, reply) => {
      if (message?.type !== "save-current-search") return false;
      void saveSearch("manual").then(reply);
      return true;
    });
    void CCSearchHistory.observeAutoSave(["wos"], (_site, enabled) => {
      autoSaveEnabled = enabled;
      savedSignature = undefined;
      if (enabled) schedule();
      else clearTimeout(searchTimer);
    }).catch(() => {});
  }
  void observe((type, value) => {
    articleLinkSettings[type] = value;
    schedule();
  }).catch(() => {});
  void CCJournalPreferences.observe(["jcr"], (_type, value) => {
    showJcr = value;
    schedule();
  }).catch(() => {
    showJcr = true;
    schedule();
  });
  void CCJournalPreferences.observeSites(["wos"], (_site, value) => {
    showSiteJournal = value;
    schedule();
  }).catch(() => {
    showSiteJournal = true;
    schedule();
  });

  new MutationObserver(schedule).observe(document, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["href", "aria-label", "disabled", "aria-disabled", "lang"],
  });
  window.addEventListener("popstate", schedule);
  window.navigation?.addEventListener("navigatesuccess", schedule);
  schedule();
})();
