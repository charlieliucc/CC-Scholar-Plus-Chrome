"use strict";

globalThis.CCArticleMetrics = (() => {
  const publishers = new Map([
    ["publisher:onlinelibrary.wiley.com", "Wiley"],
    ["publisher:journals.sagepub.com", "SAGE"],
    ["publisher:tandfonline.com", "Taylor & Francis"],
  ]);
  const oxfordPublisher = "publisher:academic.oup.com";
  const labels = /^(?:article metrics|metrics and citations|metrics|文章指标|论文指标)(?:\s*[↗›»])?$/iu;
  const moreMetrics = /^(?:information\s+)?more metrics information$/iu;
  const number = "([0-9][0-9,\\s\\u00a0\\u202f]*[0-9]|[0-9])(?![0-9.,])";
  const separator = "[\\s:：]*";
  const specifications = [
    ["usage", "浏览和下载", "total views and downloads|full[ -]text views\\s*[/&]\\s*downloads|views and downloads"],
    ["views", "浏览", "article views|total views|view count|views"],
    ["pageviews", "页面浏览", "page[ -]?views|html views"],
    ["downloads", "下载", "pdf downloads|article downloads|total downloads|downloads"],
    ["crossref", "Crossref 被引", "citations?\\s*\\(\\s*crossref\\s*\\)|crossref citations?(?: to date)?|crossref"],
    ["wos", "Web of Science 被引", "citations?\\s*\\(\\s*web of science\\s*\\)|web of science citations?|web of science"],
    ["scopus", "Scopus 被引", "citations?\\s*\\(\\s*scopus\\s*\\)|scopus citations?|scopus"],
    ["dimensions", "Dimensions 被引", "dimensions(?: citations?)?|citations?\\s*\\(\\s*dimensions\\s*\\)"],
    ["citations", "被引", "cited by|citing articles|times cited|citation count|total citations|citations?"],
    ["altmetric", "Altmetric", "altmetric(?: attention score)?"],
  ].map(([key, label, words]) => ({
    key, label, exact: new RegExp("^(?:" + words + ")$", "iu"),
    withColon: new RegExp("(?<![\\p{L}\\p{N}/])(?:" + words + ")\\s*[:：]\\s*" + number, "iu"), patterns: [
      new RegExp("(?<![\\p{L}\\p{N}/])(?:" + words + ")" + separator + number, "iu"),
      new RegExp("(?<![\\p{L}\\p{N}])" + number + "\\s+(?:" + words + ")(?![\\p{L}\\p{N}/])", "iu"),
    ],
  }));
  const tandfPublisher = "publisher:tandfonline.com";
  const tandfSections = ".literatumArticleMetricsWidget .articleMetricsContainer .compactView > .section";
  const tandfLabels = new Map([
    ["views", "views"],
    ["crossref citations to date", "crossref"],
    ["web of science citations to date", "wos"],
    ["scopus citations to date", "scopus"],
    ["altmetric", "altmetric"],
  ]);
  const panelSelectors = [
    "[role=dialog]", "dialog", "[role=tabpanel]", "[aria-label]", "[aria-labelledby]",
    "#metrics", "#articleMetrics", "#article-metrics", "#metrics-and-citations",
    ".article-metrics", ".article-metrics-content", ".articleMetrics", ".metrics-container",
    "[data-testid*=metrics i]", "[class*=article-metrics i]", "[class*=metrics-drawer i]",
  ].join(",");
  const tidy = text => String(text || "").replace(/\s+/gu, " ").trim();
  const excluded = node => node.closest("#references,#bibliography,.references,.ref-list,[role=doc-bibliography],[role=doc-biblioentry]");
  const ignored = "body>footer,.site-footer,[role=contentinfo],[id*=related-article i],[class*=related-article i],[class*=recommended-article i],.reference,[id^=bibref i]";
  const citationKeys = new Set(["crossref", "wos", "scopus", "dimensions", "citations"]);
  const count = "(?:[0-9]{1,3}(?:[, ][0-9]{3})+|[0-9]+)";
  const numeric = new RegExp(`^(?:\\(\\s*(${count})\\s*\\)|(${count}))$`, "u");
  const labelAndCount = new RegExp(`^(.+?)(?:\\s*[:：]\\s*|\\s+)(${count})$|^(.+?)\\s*[:：]?\\s*(\\(\\s*${count}\\s*\\))$`, "u");
  const countAndLabel = new RegExp(`^(${count})\\s+(.+?)$`, "u");
  const citedByArticles = new RegExp(`^cited by (${count}) articles?$`, "iu");
  const dimensionsBadge = new RegExp(`^(${count}) total citations? on Dimensions[.]?$`, "iu");
  const altmetricBadge = new RegExp(`^Article has an altmetric score of (${count})[.]?$`, "iu");

  function publisherFor(site, address) {
    const native = CCSitePage.journalSite(address);
    return publishers.has(native) || native === oxfordPublisher ? native : site;
  }

  function controlLabel(node) {
    return tidy(node.getAttribute("aria-label") || node.textContent);
  }

  function controls() {
    return [...document.querySelectorAll("a[href], button, [role=button], [role=tab]")].filter(node => {
      if (excluded(node) || !CCArticleLinks.isVisible(node)) return false;
      const label = controlLabel(node);
      return labels.test(label) || moreMetrics.test(label)
        || (node.tagName === "A" && /^\s*(?:view\s+)?article metrics\s*$/iu.test(label));
    });
  }

  function panels(triggers) {
    const found = new Set();
    for (const trigger of triggers) {
      const id = trigger.getAttribute("aria-controls") || (trigger.getAttribute("href")?.match(/^#(.+)/u)?.[1]);
      if (id) {
        const panel = document.getElementById(id);
        if (panel) found.add(panel);
      }
    }
    for (const node of document.querySelectorAll(panelSelectors)) {
      if (excluded(node)) continue;
      const name = node.getAttribute("aria-label")
        || document.getElementById(node.getAttribute("aria-labelledby"))?.textContent
        || node.querySelector("h2, h3, h4, [role=heading]")?.textContent;
      const marker = [node.id, node.className, node.dataset.testid].join(" ");
      if (labels.test(tidy(name)) || /(?:article[-_]?metrics|metrics[-_](?:container|drawer|and[-_]citations))/iu.test(marker)) found.add(node);
    }
    for (const heading of document.querySelectorAll("h2,h3,h4,[role=heading]")) {
      if (!labels.test(tidy(heading.textContent)) || excluded(heading)) continue;
      const scope = heading.closest("dialog,[role=dialog],[role=tabpanel],section,aside,.modal,.drawer") || heading.parentElement;
      if (scope && !scope.matches("html,body,article,main")) found.add(scope);
    }
    return [...found];
  }

  function metricsLink(triggers) {
    for (const trigger of triggers) {
      const raw = trigger.getAttribute("href");
      const url = raw && URL.parse(raw, location.href);
      if (url?.origin === location.origin && /\bmetrics\b|\/doi\/metrics\//i.test(url.pathname)
        && !/^(?:\/article-metrics|\/journal-metrics)\/?$/i.test(url.pathname)) return url.href;
    }
    return "";
  }

  function metricKey(label) {
    return specifications.find(item => item.exact.test(label))?.key;
  }

  function numberValue(raw) {
    const match = numeric.exec(raw);
    if (!match) return undefined;
    const value = Number((match[1] || match[2]).replace(/[, ]/gu, ""));
    return Number.isSafeInteger(value) ? value : undefined;
  }

  function textMetric(text, key) {
    const dimensions = dimensionsBadge.exec(text);
    const altmetric = altmetricBadge.exec(text);
    if (dimensions || altmetric) return [dimensions ? "dimensions" : "altmetric", numberValue((dimensions || altmetric)[1])];
    if (key) return [key, numberValue(text)];
    const citedBy = citedByArticles.exec(text);
    if (citedBy) return ["citations", numberValue(citedBy[1])];
    const before = labelAndCount.exec(text);
    if (before) return [metricKey(before[1] || before[3]), numberValue(before[2] || before[4])];
    const after = countAndLabel.exec(text);
    return after ? [metricKey(after[2]), numberValue(after[1])] : [];
  }

  function accessibleText(node) {
    return [node.getAttribute("aria-label"), node.getAttribute("title"), node.getAttribute("alt"), node.textContent];
  }

  function adjacentMetric(node, key) {
    for (let scope = node, depth = 0; scope && depth < 3; scope = scope.parentElement, depth++) {
      if (tidy(scope.textContent) !== tidy(node.textContent)) break;
      let adjacent = scope.nextSibling;
      while (adjacent && !tidy(adjacent.textContent) && adjacent.nodeType !== Node.ELEMENT_NODE) adjacent = adjacent.nextSibling;
      if (!adjacent) {
        const siblings = [...scope.parentNode?.childNodes ?? []].filter(child => child.nodeType === Node.ELEMENT_NODE
          || (child.nodeType === Node.TEXT_NODE && tidy(child.textContent)));
        if (siblings.length !== 2 || siblings[1] !== scope) continue;
        adjacent = siblings[0];
      }
      if (adjacent.nodeType === Node.TEXT_NODE) return textMetric(tidy(adjacent.textContent), key);
      if (!(adjacent instanceof Element) || !CCArticleLinks.isVisible(adjacent)) return [];
      const badge = [adjacent, ...adjacent.querySelectorAll("[aria-label],[title],img[alt],svg title")];
      for (const element of badge) {
        for (const text of accessibleText(element)) {
          const result = textMetric(tidy(text));
          if (result[1] !== undefined && (result[0] === key || (key === "citations" && citationKeys.has(result[0])))) return result;
        }
      }
      return textMetric(tidy(adjacent.textContent), key);
    }
    return [];
  }

  function structuredRows() {
    const values = new Map();
    const add = ([key, value]) => {
      if (!key || value === undefined) return;
      const matches = values.get(key) ?? new Set();
      matches.add(value);
      values.set(key, matches);
    };
    const candidates = "h2,h3,h4,h5,h6,[role=heading],dt,dd,th,td,span,strong,b,div,p,li,a,button,[aria-label],svg title,img[alt]";
    for (const node of document.querySelectorAll(candidates)) {
      if (node.childElementCount > 4) continue;
      const texts = accessibleText(node).map(tidy).filter(text => text.length > 0 && text.length <= 100);
      if (!texts.length) continue;
      const explicit = texts.map(text => textMetric(text)).filter(([key, value]) => key && value !== undefined);
      const key = metricKey(tidy(node.textContent).replace(/[:：]$/u, "").trim());
      if ((!explicit.length && !key) || excluded(node) || node.closest(ignored)) continue;
      const scope = node.closest("a,button") || node;
      if (!CCArticleLinks.isVisible(scope)) continue;
      explicit.forEach(add);
      if (key && !explicit.some(([explicitKey]) => explicitKey === key || (key === "citations" && citationKeys.has(explicitKey)))) {
        add(adjacentMetric(node, key));
      }
    }
    return { values, rows: specifications.flatMap(({ key, label }) => {
      const matches = values.get(key);
      return matches?.size === 1 ? [{ key, label, value: matches.values().next().value }] : [];
    }) };
  }

  function metricsResult(source, rows, href, triggers) {
    if (!rows.length && !triggers.length) return null;
    return { source, rows, href, canOpen: triggers.length > 0, hasCitations: rows.some(row => citationKeys.has(row.key)) };
  }

  function cnkiRows() {
    const rows = [];
    for (const [selector, key, label] of [["quote", "citations", "被引"], ["download", "downloads", "下载"]]) {
      const counts = [...document.querySelectorAll("p.stats-item." + selector + " > .num")]
        .filter(node => !excluded(node) && CCArticleLinks.isVisible(node))
        .map(node => numberValue(tidy(node.textContent))).filter(value => value !== undefined);
      const values = new Set(counts);
      if (values.size === 1) rows.push({ key, label, value: counts[0] });
    }
    return rows;
  }

  function tandfCompactRows() {
    const values = new Map();
    for (const section of document.querySelectorAll(tandfSections)) {
      if (excluded(section) || !CCArticleLinks.isVisible(section)) continue;
      const key = tandfLabels.get(tidy(section.querySelector(".title")?.textContent).toLowerCase());
      const node = section.querySelector(key === "altmetric" ? ".altmetric-score .value .metrics-score" : ".value");
      if (!key || !node || !CCArticleLinks.isVisible(node)) continue;
      const raw = tidy(node.textContent);
      if (!/^(?:[0-9]+|[0-9]{1,3}(?:[, ][0-9]{3})+)$/u.test(raw)) continue;
      const value = Number(raw.replace(/[, ]/gu, ""));
      if (!Number.isSafeInteger(value)) continue;
      const matches = values.get(key) ?? new Set();
      matches.add(value);
      values.set(key, matches);
    }
    return specifications.flatMap(({ key, label }) => {
      const matches = values.get(key);
      return matches?.size === 1 ? [{ key, label, value: matches.values().next().value }] : [];
    });
  }

  function read(site, url = location.href) {
    const address = URL.parse(url);
    if (!address) return null;
    if (site === "cnki" && CCSitePage.cnkiArticlePage()?.title) {
      return metricsResult("CNKI 知网", cnkiRows(), "", []);
    }
    const publisher = publisherFor(site, address);
    const source = publishers.get(publisher) || (publisher === oxfordPublisher ? "Oxford Academic" : "当前网页");
    const triggers = controls();
    const href = metricsLink(triggers);
    if (publisher === tandfPublisher) {
      const rows = tandfCompactRows();
      if (rows.length) return metricsResult(source, rows, href, triggers);
    }
    const structured = structuredRows();
    if (!publishers.has(publisher)) return metricsResult(source, structured.rows, href, triggers);
    const sources = panels(triggers).flatMap(node => {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      const parts = [];
      for (let child; parts.length < 500 && (child = walker.nextNode());) {
        if (!child.parentElement?.closest("script,style,template")) parts.push(child.textContent);
      }
      const text = tidy(parts.join(" ")).slice(0, 12000);
      const aria = [...node.querySelectorAll('[aria-label*="altmetric" i]')]
        .map(child => tidy(child.getAttribute("aria-label")));
      return [text, ...aria];
    });
    const text = sources.join(" ");
    const rows = specifications.flatMap(({ key, label, withColon, patterns }) => {
      if (structured.values.has(key)) return [];
      const matches = new Set();
      for (const text of sources) {
        const [before, after] = patterns;
        const preferred = publisher === tandfPublisher ? [after, before] : [before, after];
        const raw = (text.match(withColon) || text.match(preferred[0]) || text.match(preferred[1]))?.[1];
        if (raw) {
          const value = Number(raw.replace(/[^0-9]/g, ""));
          if (Number.isSafeInteger(value)) matches.add(value);
        }
      }
      return matches.size === 1 ? [{ key, label, value: matches.values().next().value }] : [];
    }).filter(row => {
      if (row.key === "citations" && /(?:Crossref|Scopus|Web of Science)/i.test(text)) return false;
      if (row.key === "downloads" && /total views and downloads|full[ -]text views\s*[/&]\s*downloads/iu.test(text)) return false;
      return true;
    });
    const combined = [...structured.rows, ...rows];
    return metricsResult(source, specifications.flatMap(({ key }) => combined.filter(row => row.key === key)), href, triggers);
  }

  function open(site) {
    const candidates = controls();
    const sage = publisherFor(site, location) === "publisher:journals.sagepub.com";
    const control = (sage && candidates.find(node => /^metrics and citations$/iu.test(controlLabel(node)))) || candidates[0];
    if (control && control.getAttribute("aria-expanded") !== "true") control.click();
    return Boolean(control);
  }

  return { read, open };
})();
