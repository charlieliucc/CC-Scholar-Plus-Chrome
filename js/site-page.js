"use strict";

globalThis.CCSitePage = (() => {
  const storageKey = "mirrorSites";
  const autoPublisherKey = "autoDiscoverPublishers";
  const autoMirrorKey = "autoDiscoverMirrors";
  const publishers = {
    "link.springer.com": "Springer",
    "nature.com": "Nature",
    "sciencedirect.com": "ScienceDirect",
    "pubs.acs.org": "ACS Publications",
    "pubs.rsc.org": "Royal Society of Chemistry",
    "tandfonline.com": "Taylor & Francis",
    "onlinelibrary.wiley.com": "Wiley",
    "mdpi.com": "MDPI",
    "iopscience.iop.org": "IOPscience",
    "journals.sagepub.com": "SAGE Journals",
    "sage.cnpereading.com": "SAGE Journals",
    "academic.oup.com": "Oxford Academic",
    "frontiersin.org": "Frontiers",
    "science.org": "Science",
    "pubs.aip.org": "AIP Publishing",
    "journals.aps.org": "APS Journals",
    "cambridge.org": "Cambridge Core",
    "degruyter.com": "De Gruyter",
    "degruyterbrill.com": "De Gruyter Brill",
    "journals.plos.org": "PLOS",
    "cell.com": "Cell Press",
  };
  const publisherNames = new Map(Object.values(publishers).map(name => [name.toLowerCase(), name]));
  for (const [alias, name] of [
    ["wiley online library", "Wiley"],
    ["wiley-blackwell", "Wiley"],
    ["springerlink", "Springer"],
    ["elsevier", "ScienceDirect"],
    ["american chemical society", "ACS Publications"],
    ["taylor & francis online", "Taylor & Francis"],
    ["sage publications", "SAGE Journals"],
    ["oxford university press", "Oxford Academic"],
    ["american physical society", "APS Journals"],
    ["cambridge university press", "Cambridge Core"],
    ["public library of science", "PLOS"],
    ["emerald publishing", "Emerald Insight"],
    ["emerald insight", "Emerald Insight"],
  ]) publisherNames.set(alias, name);

  const definitions = {
    wos: {
      label: "Web of Science", hosts: ["webofscience.com", "webofscience.clarivate.cn"],
      results: ['[data-ta="search-terms"], .query-details-container .query-content, button[aria-label^="Edit Search:"], button[aria-label^="编辑检索"], button[aria-label^="编辑搜索"]', 'app-record, [data-ta="search-info-title"], .refine-terms'],
      detail: '.source-title-display, [data-ta="FullRTa-DOI"]',
      identity: 'app-record, [data-ta="search-info-title"], [data-ta="FullRTa-DOI"]',
    },
    scholar: {
      label: "Google Scholar", hosts: ["scholar.google.com"],
      results: ["#gs_hdr_tsi, #gs_hdr_frm input[name=q]", "#gs_res_ccl, #gs_ab_md, .gs_ri .gs_a"],
      detail: "#gsc_a_b .gsc_a_tr",
      identity: "#gs_hdr_tsi, #gs_res_ccl, #gsc_a_b",
    },
    labs: {
      label: "Scholar Labs",
      results: [".gs_as_np_tq, .gs_as_np_tc", ".gs_as_np_t, .gs_as_np_ts, .gs_ri"],
      identity: ".gs_as_np_tq, .gs_as_np_tc, #gs_as_i_t",
    },
    pubmed: {
      label: "PubMed", hosts: ["pubmed.ncbi.nlm.nih.gov"],
      results: ['#id_term, #search-form input[name="term"], #search-form input[name="query"]', '.results-amount, .search-results-chunk, .docsum-content, main .no-results'],
      detail: "#full-view-heading .journal-actions-trigger, .article-page .journal-actions-trigger",
      identity: "#id_term, .docsum-content .docsum-citation, #full-view-heading .journal-actions-trigger",
    },
    ebsco: {
      label: "EBSCOhost", hosts: ["research.ebsco.com", "discovery.ebsco.com", "ebscohost.com"],
      results: ["#page-container, #resultList, .result-list-li", '[class*="result-item-title"] a, .result-list-li .record-title'],
      detail: '[data-auto="detail-title"], .record-header, [class*="article-title"]',
      identity: '[class*="result-item-title"] a[href*="/details/"], .result-list-li .record-title, [data-auto="detail-title"], #page-container [class*="article-type"]',
    },
    proquest: {
      label: "ProQuest", hosts: ["proquest.com"],
      preview: {
        title: '[id^="preview-result-header-"]',
        venue: ".col-md-12 > .jnlArticle > span > strong:first-of-type",
      },
      results: ['#searchTerm, #applied-filters, #pqResultsCount', '#pqResultsCount, #resultsList .resultItem, #results-list .resultItem, [data-testid="results-count"]'],
      detail: ".display_record_indexing_fieldname, #docTitle + .titleAuthorETC",
      identity: "#pqResultsCount, .display_record_indexing_fieldname, .resultItem .pub-tooltip-trigger",
    },
    scopus: {
      label: "Scopus", hosts: ["scopus.com"],
      results: ['#advancedQueryTextArea, [data-testid="select-search-within"], [id^="autosuggest-"][id$="-input"], [data-component="document-source"]', '[data-testid="label-search-results-header"], [data-testid="search-results-list"], [data-testid="search-results-count"], [data-testid="search-result-item"]'],
      detail: '[data-testid="publication-title"], [data-testid="publication-document-type"]',
      identity: '#advancedQueryTextArea, [data-testid="label-search-results-header"], [data-component="document-source"]',
    },
    cnki: {
      label: "CNKI 知网", hosts: ["cnki.net"],
      results: ["#txt_SearchText, #DBFieldList, .search-condition-text", "iframe#grid, iframe[name=iframeResult], #gridTable, .result-table-list, .search-condition-text"],
      detail: "#chTitle, .wx-tit h1, #sourcelink",
      identity: "#txt_SearchText, #DBFieldList, #chTitle, #sourcelink",
    },
    jstor: {
      label: "JSTOR", hosts: ["jstor.org"],
      results: ['input[name="Query"], input[name="query"], [data-testid="search-query"]', '[data-qa="result-publication"], [data-testid="result-publication"], [data-testid="search-results"]'],
      detail: '[data-qa="journal-title"]',
      identity: '[data-qa="result-publication"], [data-qa="journal-title"]',
    },
    semantic: {
      label: "Semantic Scholar", hosts: ["semanticscholar.org"],
      results: ['input[name="q"], [data-test-id="search-input"], [data-test-id="search-result-count"]', '.cl-paper-row, [data-test-id="paper-row"], [data-test-id="search-result-count"]'],
      detail: 'h1.paper-detail-title, h1[data-selenium-selector="paper-title"]',
      identity: '.cl-paper-row, [data-test-id="paper-venue"], [data-test-id="search-result-count"]',
    },
    ieee: {
      label: "IEEE Xplore", hosts: ["ieeexplore.ieee.org"],
      detail: ".document-title, .List-results-items",
      identity: ".publisher-info-container, xpl-root",
    },
    dblp: {
      label: "DBLP",
      results: ["#dblp-logo", "#completesearch-publs, #no-hits"],
      detail: 'cite > a[href*="/db/journals/"], #breadcrumbs a[href*="/db/journals/"]',
      identity: '#dblp-logo, .publ-list .entry',
    },
    connected: {
      label: "Connected Papers", hosts: ["connectedpapers.com"],
      detail: ".minilist-main-paper, .minilist-list-entry",
      identity: ".minilist-main-paper",
    },
    journal: { label: "期刊文章" },
  };

  const publisherChoices = {};
  const offeredPublishers = new Set();
  for (const [host, name] of Object.entries(publishers)) {
    if (offeredPublishers.has(name)) continue;
    offeredPublishers.add(name);
    publisherChoices["publisher:" + host] = name;
  }
  publisherChoices["publisher:emerald.com"] = "Emerald Insight";
  const manualChoices = {
    ...Object.fromEntries(Object.entries(definitions).map(([id, definition]) => [id, definition.label])),
    ...publisherChoices,
    journal: "通用规则（期刊文章）",
  };
  const journalPublisherByName = new Map(Object.entries(publisherChoices).map(([id, name]) => [name, id]));
  const journalSites = {
    ...Object.fromEntries(Object.entries(definitions).filter(([id]) => id !== "journal").map(([id, definition]) => [id, definition.label])),
    ...publisherChoices,
  };

  function isEmeraldHost(host) {
    return host === "www.emerald.com" || host === "emerald.com";
  }

  function publisherForUrl(url) {
    if (!url || !["http:", "https:"].includes(url.protocol)) return "";
    if (isEmeraldHost(url.hostname)) return "Emerald Insight";
    const host = Object.keys(publishers).find(domain =>
      url.hostname === domain || url.hostname.endsWith("." + domain));
    return publishers[host] || "";
  }

  function publisherForArticle(page) {
    for (const selector of ['link[rel~="canonical"]', 'meta[property="og:url"]']) {
      const link = page.head?.querySelector(selector);
      const value = link?.getAttribute("href") ?? link?.getAttribute("content");
      if (!value) continue;
      const name = publisherForUrl(URL.parse(value, page.baseURI));
      if (name) return name;
    }
    const metadata = page.head?.querySelectorAll(
      'meta[property="og:site_name"], meta[name="citation_publisher" i], meta[name="dc.publisher" i], meta[name="dcterms.publisher" i]',
    ) ?? [];
    const names = new Set();
    for (const field of metadata) {
      const text = (field.getAttribute("content") || "").trim().replace(/\s+/g, " ").toLowerCase();
      const wiley = /^(?:john )?wiley (?:&|and) sons(?:[,. ]+(?:inc|ltd)\.?)?$/.test(text)
        || /^wiley (?:periodicals|publishing)(?:[,. ]+(?:llc|inc)\.?)?$|^wiley-vch(?: gmbh)?$/.test(text);
      const name = publisherNames.get(text) || (wiley ? "Wiley" : "");
      if (name) names.add(name);
    }
    return names.size === 1 ? names.values().next().value : "";
  }

  function official(url) {
    if (url?.protocol !== "https:") return "";
    if (url.hostname === "scholar.google.com" && /^\/scholar_labs(?:\/|$)/.test(url.pathname)) return "labs";
    if (/^dblp(?:[2-4]?\.uni-trier\.de|\.org|\.dagstuhl\.de)$/.test(url.hostname)) return "dblp";
    return Object.keys(definitions).find(site => definitions[site].hosts?.some(host =>
      url.hostname === host || url.hostname.endsWith("." + host))) || (publisherForUrl(url) ? "journal" : "");
  }

  function journalSite(url) {
    const site = official(url);
    return site === "journal" ? (journalPublisherByName.get(publisherForUrl(url)) ?? "") : site;
  }

  function mirrorSearchSite(choice) {
    if (typeof choice !== "string") return "";
    return Object.hasOwn(publisherChoices, choice)
      ? globalThis.CCSearchHistory?.publisherSite(new URL("https://" + choice.slice("publisher:".length))) || ""
      : choice;
  }

  function originPattern(value, subdomains = false) {
    const url = URL.parse(value);
    if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password) return "";
    return url.protocol + "//" + (subdomains ? "*." : "") + url.hostname + "/*";
  }

  function publisherOrigin(value) {
    const input = typeof value === "string" ? value.trim() : "";
    const url = URL.parse(input.includes("://") ? input : "https://" + input);
    return originPattern(url?.href) && /^[a-z\d-]+(?:\.[a-z\d-]+)+$/i.test(url.hostname) ? url.origin : "";
  }

  const publisherFields = ["title", "venue", "issn", "doi", "authors", "year", "anchor"];

  function resultSelector() {
    if (/(^|\.)sciencedirect\.com$/i.test(location.hostname) && /^\/search\/?$/i.test(location.pathname))
      return ".result-item, [data-testid='result-item'], #srp-results-list > li, .result-list > li";
    if (official(location) === "ebsco" && /\/results(?:\/|$)/i.test(location.pathname))
      return ".result-list-li, [data-auto='result-item'], [data-auto='result-list-item'], article, li:has(a[href*='/details/']), [role=listitem]:has(a[href*='/details/'])";
    return "";
  }

  // A list may use plain articles or site-specific cards. Only generalise
  // when the selected element has peers in separate, similar containers.
  function repeatedField(node) {
    const rows = resultSelector();
    if (rows && node.closest(rows)) return resultField(node, rows);
    for (let row = node.parentElement; row && row !== document.body; row = row.parentElement) {
      const cls = [...row.classList].find(key => /^[a-z][a-z_-]+$/i.test(key) && !/^cc-/.test(key));
      const part = cls ? "." + CSS.escape(cls) : row.matches("article, li, tr, [role=listitem]") ? row.localName : "";
      if (!part || !row.parentElement) continue;
      const peers = [...row.parentElement.children].filter(other => other.matches(part));
      if (peers.length < 2 || !peers.some(other => other !== row && other.querySelector("a[href], h2, h3, [role=heading]"))) continue;
      const parent = row.parentElement;
      const group = parent.id && /^[a-z][a-z_-]+$/i.test(parent.id) ? "#" + CSS.escape(parent.id)
        : [...parent.classList].filter(key => /^[a-z][a-z_-]+$/i.test(key)).map(key => "." + CSS.escape(key))[0] || parent.localName;
      const scope = group + " > " + part;
      const selector = resultField(node, scope);
      if (!selector || selector.length > 256) continue;
      const hits = [...document.querySelectorAll(selector)];
      if (hits.length > 1 && hits.includes(node) && hits.every(hit => hit.closest(scope)?.parentElement === parent)
        && new Set(hits.map(hit => hit.closest(scope))).size === hits.length) return selector;
    }
    return "";
  }

  // Reuse the path inside a result, without retaining the row index or record ID.
  function resultField(node, rows = resultSelector()) {
    const row = rows && node.closest(rows);
    if (!row || row === node) return "";
    const path = [];
    for (let el = node; el !== row; el = el.parentElement) {
      const attr = ["data-auto", "data-testid", "itemprop"].find(key => /^[a-z-]+$/i.test(el.getAttribute(key) || ""));
      const cls = [...el.classList].find(key => /^[a-z][a-z_-]+$/i.test(key) && !/^cc-/.test(key));
      const tag = el.localName;
      const part = attr ? "[" + attr + "=" + CSS.escape(el.getAttribute(attr)) + "]" : cls ? "." + CSS.escape(cls) : tag;
      const siblings = [...el.parentElement.children].filter(other => other.localName === tag);
      path.unshift(part === tag && siblings.length > 1 ? tag + ":nth-of-type(" + (siblings.indexOf(el)+1) + ")" : part);
      const field = path.join(" > ");
      const hits = row.querySelectorAll(field);
      if (hits.length === 1 && hits[0] === node && (part !== tag || el.parentElement === row))
        return ":is(" + rows + ") " + field;
    }
    return "";
  }

  function publisherNodes(selector, limit = 30) {
    if (!selector) return [];
    const nodes = [];
    try {
      for (const node of document.querySelectorAll(selector)) {
        if (node.closest("script, style, input, textarea, select, [role=textbox], [contenteditable], .cc-journal-labels, .cc-article-shortcuts")) continue;
        if (node.matches("head meta") || (node instanceof HTMLElement && node.getClientRects().length
          && getComputedStyle(node).visibility === "visible")) nodes.push(node);
        if (nodes.length === limit) break;
      }
    } catch { /* A restored selector may use unsupported syntax. */ }
    return nodes;
  }

  function publisherText(node, key) {
    let value = (node.matches("meta") ? node.content : node.innerText || "").replace(/\s+/gu, " ").trim();
    if (key === "venue" && official(location) === "proquest") value = value.split(/[;；]|\s+(?:Vol|Iss)\.\s*\d/iu)[0].trim();
    if (key === "doi") value = globalThis.CCArticleLinks?.normalize(node.href)
      || globalThis.CCArticleLinks?.normalize(node.dataset.doi) || globalThis.CCArticleLinks?.normalize(value);
    if (key === "issn") value = value.match(/\b\d{4}-?\d{3}[\dx]\b/i)?.[0];
    if (key === "year") value = value.match(/\b(?:18|19|20)\d{2}\b/u)?.[0];
    return value;
  }

  function publisherValues(selectors) {
    const fields = {};
    for (const key of publisherFields) {
      if (!selectors[key] || key === "anchor") continue;
      const values = [];
      for (const node of publisherNodes(selectors[key])) {
        const value = publisherText(node, key);
        if (value && value.length <= (key === "title" || key === "doi" ? 1000 : 256)) values.push(value);
        if (values.length && key !== "authors") break;
      }
      if (values.length) fields[key] = key === "authors" ? [...new Set(values)] : values[0];
    }
    return fields;
  }

  function publisherAnchor(selectors) {
    for (const key of ["anchor", "venue", "title"]) {
      const node = publisherNodes(selectors[key]).find(item => !item.closest("head") && !item.matches("html, body"));
      if (node) return node.closest("a") || node;
    }
    return null;
  }

  function normalizePublisherPaths(input) {
    if (!Array.isArray(input) || !input.every(path => typeof path === "string")) return null;
    const paths = input.map(path => path.replace(/\/+$/u, ""));
    return paths.every(path => /^\/(?:[^\s*?#\\/]+\/)*[^\s*?#\\/]+(?:\/\*)?$/u.test(path))
      ? [...new Set(paths)] : null;
  }

  function normalizePublisher(value) {
    if (value?.type !== "publisher" || typeof value.enabled !== "boolean"
      || typeof value.subdomains !== "boolean") return null;
    const paths = normalizePublisherPaths(value.paths);
    const articlePaths = normalizePublisherPaths(value.articlePaths === undefined ? [] : value.articlePaths);
    if (!paths || !articlePaths) return null;
    if (!value.enabled && value.removed === true) {
      return { type: "publisher", enabled: false, subdomains: value.subdomains, paths: [], removed: true };
    }
    const rule = { type: "publisher", enabled: value.enabled, subdomains: value.subdomains, paths };
    if (articlePaths.length) rule.articlePaths = articlePaths;
    if (value.selectors !== undefined) {
      if (!value.selectors || typeof value.selectors !== "object" || Array.isArray(value.selectors)) return null;
      const entries = Object.entries(value.selectors);
      if (entries.some(([key, selector]) => !publisherFields.includes(key) || typeof selector !== "string"
        || !selector.trim() || selector.length > 256)) return null;
      if (entries.length) rule.selectors = Object.fromEntries(entries);
    }
    if (value.regions !== undefined) {
      if (!Array.isArray(value.regions) || value.regions.length > 20) return null;
      rule.regions = [];
      for (const selectors of value.regions) {
        if (!selectors?.venue || Object.keys(selectors).some(key => !["venue", "anchor", "issn"].includes(key))) return null;
        const region = normalizePublisher({ type: "publisher", enabled: true, subdomains: false, paths: [], selectors });
        if (!region) return null;
        rule.regions.push(region.selectors);
      }
    }
    return rule;
  }

  function journalRegions(rule) {
    if (!rule?.enabled) return [];
    const path = location.pathname.replace(/\/+$/u, "") || "/";
    if (rule.articlePaths?.length && ![...rule.articlePaths, ...rule.paths].some(pattern =>
      pattern.endsWith("/*") ? path.startsWith(pattern.slice(0, -1)) : path === pattern)) return [];
    const matches = [];
    for (const selectors of [rule.selectors, ...rule.regions || []]) {
      if (!selectors?.venue && !selectors?.issn && !selectors?.anchor) continue;
      const rows = resultSelector();
      const nodes = selector => {
        const found = publisherNodes(selector, 200);
        if (found.length !== 1) return found;
        const repeated = repeatedField(found[0]);
        return repeated ? publisherNodes(repeated, 200) : found;
      };
      const sources = nodes(selectors.venue || selectors.issn || selectors.anchor);
      const anchors = selectors.anchor ? nodes(selectors.anchor) : sources;
      const serials = selectors.issn ? nodes(selectors.issn) : [];
      const scope = rows || selectors.venue?.match(/^:is\(([.#]?[\w-]+ > \.?[\w-]+)\) /)?.[1];
      const inRow = (items, row, index) => row ? items.find(item => item.closest(scope) === row) : items[index];
      for (const [i, source] of sources.entries()) {
        const row = scope && source.closest(scope);
        const target = inRow(anchors, row, i);
        const serial = inRow(serials, row, i);
        if (!target || target.closest("head") || target.matches("html, body")) continue;
        const anchor = target.closest("a, button") || target;
        const venue = selectors.venue ? publisherText(source, "venue") : "";
        const issn = serial ? publisherText(serial, "issn") : "";
        matches.push({ source, anchor, venue, issn });
      }
    }
    return matches;
  }

  function siteRule(settings, url) {
    if (!url) return undefined;
    if (Object.hasOwn(settings, url.origin)) return settings[url.origin];
    const suffix = url.hostname.split(".").slice(1);
    for (let i = 0; i < suffix.length - 1; i++) {
      const parent = url.protocol + "//" + suffix.slice(i).join(".") + (url.port ? ":" + url.port : "");
      const rule = settings[parent];
      if (rule?.type === "publisher" && rule.subdomains) return rule;
    }
    return undefined;
  }

  // Also called as a serialized scripting.executeScript function. Keep its
  // dependencies local and return only evidence flags to the service worker.
  function publicationMetadata(expectedUrl) {
    if (!document.head || (expectedUrl && location.href !== expectedUrl)) return null;
    const pathname = location.pathname.replace(/\/+$/u, "") || "/";
    const excluded = /\/(?:books?|book-series|book-chapters?|chapters?|chapter-abstract|edited-volume|cases?|case-studies|search(?:-results)?|log-?in|sign-?in|(?:my-)?account|register|article-pdf|pdf)(?:\/|$)/i;
    if (excluded.test(pathname)) return null;
    const fields = new Map();
    for (const node of document.head.querySelectorAll("meta[content]:is([name], [property])")) {
      const key = (node.getAttribute("name") || node.getAttribute("property") || "").toLowerCase();
      const value = node.content.trim();
      if (value && !fields.has(key)) fields.set(key, value);
    }
    const hasAny = (...names) => names.some(name => fields.has(name));
    const types = ["dc.type", "dcterms.type", "og:type"].map(name => fields.get(name) || "");
    if (hasAny("citation_book_title", "citation_conference_title", "citation_dissertation_institution")
      || types.some(value => /\b(?:book|chapter|proceedings|conference|case[ -]study)\b/i.test(value))) return null;
    const preprint = /\/preprints?(?:\/|$)/i.test(pathname)
      || types.some(value => /\b(?:preprint|posted-content)\b/i.test(value));
    const citationTitle = hasAny("citation_title");
    const article = citationTitle || fields.get("og:type")?.toLowerCase() === "article";
    const journal = hasAny("citation_journal_title", "prism.publicationname");
    const issnFields = ["citation_issn", "citation_eissn", "prism.issn", "prism.eissn"];
    const issn = issnFields.some(name => /\b\d{4}-?\d{3}[\dXx]\b/.test(fields.get(name) || ""));
    const doi = ["citation_doi", "prism.doi"].some(name => /(?:^|\b)10\.\d{4,9}\/\S+/i.test(fields.get(name) || ""));
    return { article, publication: journal || hasAny(...issnFields), automatic: !preprint && article && journal && (issn || doi) && (citationTitle || doi) };
  }

  function publisherPage(rule, originalSite = "") {
    if (!rule.enabled) return null;
    const metadata = publicationMetadata();
    if (!metadata) return null;
    const pathname = location.pathname.replace(/\/+$/u, "") || "/";
    const articleRoute = /\/(?:article|article-abstract|advance-article|advance-article-abstract|articles|fullarticle|fulltext|doi|document|abstract|abs)\/[^/]/i;
    const heading = document.querySelector("article h1, main h1, h1.article-title, h1");
    const page = { site: "journal", publisher: publisherChoices[originalSite] || publisherForArticle(document) || location.hostname, custom: true };
    if (originalSite) page.journalSite = originalSite;
    const matchesPath = pattern => pattern.endsWith("/*") ? pathname.startsWith(pattern.slice(0, -1)) : pathname === pattern;
    const publication = rule.paths.some(matchesPath);
    const detail = !rule.articlePaths?.length || rule.articlePaths.some(matchesPath);
    if (!detail && !publication) return null;
    if (rule.selectors) {
      const fields = publisherValues(rule.selectors);
      page.fields = fields;
      page.selectors = rule.selectors;
      if (detail && fields.title && (fields.venue || fields.issn || fields.doi || metadata.publication)) {
        return { ...page, kind: "detail" };
      }
    }
    if (detail && ((metadata.article && metadata.publication) || (articleRoute.test(pathname) && (metadata.publication || heading))
      || (rule.articlePaths?.length && heading && (page.fields?.venue || page.fields?.issn || page.fields?.doi || metadata.publication)))) {
      return { ...page, kind: "detail" };
    }
    if (publication) {
      return { ...page, kind: "publication" };
    }
    if (originalSite && !metadata.article && (metadata.publication
      || document.querySelector("#journal-title, .journal-title, .journal-name, .journal-header-title, [data-testid='journal-title']"))) {
      return { ...page, kind: "publication" };
    }
    return null;
  }

  function detectEmerald() {
    if (!isEmeraldHost(location.hostname)) return null;
    const paths = [];
    const [, slug, section] = location.pathname.replace(/\/+$/u, "").split("/");
    if (/^[a-z\d]+(?:-[a-z\d]+)*$/i.test(slug ?? "")) {
      const root = "/" + slug;
      if (section === "issue" || section === "earlycite"
        || (!section && [...document.querySelectorAll('a[href*="/issue"], a[href*="/earlycite"]')].some(link =>
          link.origin === location.origin && (link.pathname === root + "/earlycite"
            || link.pathname === root + "/issue" || link.pathname.startsWith(root + "/issue/"))))) {
        paths.push(root, root + "/issue", root + "/issue/*", root + "/earlycite");
      }
    }
    return publisherPage({ enabled: true, paths });
  }

  function normalizeSettings(value) {
    const settings = {};
    for (const [origin, site] of Object.entries(value || {})) {
      if (URL.parse(origin)?.origin !== origin || !originPattern(origin)) continue;
      if (site === "" || (typeof site === "string" && Object.hasOwn(manualChoices, site))) settings[origin] = site;
      else {
        const publisher = normalizePublisher(site);
        if (publisher && publisherOrigin(origin) === origin) settings[origin] = publisher;
      }
    }
    return settings;
  }

  function sageMirrorArticle() {
    if (location.hostname !== "sage.cnpereading.com") return null;
    const route = location.pathname.match(/^\/(?:doi(?:\/(?:full|abs|abstract|epub))?|abs)\/(10\.1177(?:\/|%2f)[a-z0-9._;()+-]+)\/?$/i);
    if (!route) return null;
    const doi = decodeURIComponent(route[1]);
    const visible = node => node.getClientRects().length > 0
      && getComputedStyle(node).visibility === "visible"
      && !node.closest('[hidden],[aria-hidden="true"],#references,#bibliography,.references,[role=doc-bibliography]');
    const text = value => (value || "").trim().replace(/\s+/gu, " ");
    const journalLink = [...document.querySelectorAll('a[href^="/home/"],a[href*="//sage.cnpereading.com/home/"]')].find(link => {
      const url = URL.parse(link.href);
      return url?.origin === location.origin && /^\/home\/[a-z0-9]+\/?$/i.test(url.pathname)
        && visible(link) && text(link.textContent)
        && !/^(?:visit (?:the )?journal homepage|current journal|journal homepage)$/i.test(text(link.textContent));
    });
    if (!journalLink) return null;
    const venue = text(journalLink.textContent);
    const headings = [...document.querySelectorAll("h1,[role=heading][aria-level='1']")].filter(node =>
      visible(node) && text(node.textContent) && text(node.textContent) !== venue && !node.closest("nav,[role=navigation]"));
    const heading = headings.find(node => text(node.textContent) === text(document.title))
      || (headings.length === 1 ? headings[0] : null);
    if (!heading) return null;
    const articleDoi = [...document.querySelectorAll('a[href*="doi.org/" i]')].find(link => {
      const url = URL.parse(link.href);
      return (url?.hostname === "doi.org" || url?.hostname === "dx.doi.org")
        && url.pathname.slice(1).toLowerCase() === doi.toLowerCase() && visible(link);
    });
    if (!articleDoi) return null;

    // The mirror puts author buttons, the publication date and DOI together.
    // Use their shared header rather than scanning references or recommendations.
    let header = heading.parentElement;
    for (let depth = 0; header && !header.contains(articleDoi) && depth < 4; depth++) header = header.parentElement;
    if (!header?.contains(articleDoi) || header.matches("html,body")) header = null;
    const authors = [...(header?.querySelectorAll("button[aria-label],button[title],[role=button][aria-label]") || [])]
      .map(node => (node.getAttribute("aria-label") || node.title)?.match(/^View (.+?)[’']s details$/i)?.[1])
      .filter(Boolean);
    const year = text(header?.innerText).match(/(?:First published(?: online)?|上线时间|首次在线发表)[^\d]{0,45}((?:18|19|20)\d{2})/i)?.[1] || "";
    return { title: text(heading.textContent), venue, journalUrl: journalLink.href, doi, authors: [...new Set(authors)], year };
  }

  const cnkiText = node => (node?.textContent || "").trim().replace(/[\s.,。，、]+$/u, "");
  const cnkiIssueYear = value => value.match(/^((?:19|20)\d{2})(?:\s*[,，(（年]|$)/u)?.[1];

  function cnkiVisible(node) {
    return node.getClientRects().length > 0 && getComputedStyle(node).visibility === "visible"
      && !node.closest('[hidden],[aria-hidden="true"],nav,[role="dialog"],.references,.refer,#references');
  }

  function cnkiResearchJournal(link) {
    return link.hostname === "ix.cnki.net" && /^\/knavi\/knavienter\/?$/i.test(link.pathname);
  }

  function cnkiJournalLink(link) {
    return link.hostname === "navi.cnki.net" && /^\/knavi\/detail\/?$/i.test(link.pathname) && cnkiVisible(link);
  }

  function cnkiXmlFields() {
    const authorGroup = document.querySelector("#paperRead .ChapterMsg .Chapter-people");
    const summary = authorGroup?.closest(".ChapterMsg")?.nextElementSibling;
    return { authorGroup, summary: summary?.matches(".ChapterP") ? summary : null };
  }

  function cnkiKnsReaderArticle() {
    const header = document.querySelector("#PaperRead .study-tl");
    const heading = header?.querySelector("h1.study-ht");
    const title = (heading?.title || heading?.querySelector(".study-name")?.textContent
      || (heading?.matches(".xmltitle") ? heading.textContent : "")).trim();
    if (!title || !cnkiVisible(heading)) return null;
    const source = [...header.querySelectorAll("a.xmlhref[href], a.pdfhref[href]")].find(cnkiJournalLink);
    const year = header.querySelector(".xmlem, .study-ht-tit > i");
    const type = new URLSearchParams(location.search).get("product") || cnkiText(source?.previousElementSibling);
    return { title, heading, source, venue: cnkiText(source), issueYear: cnkiIssueYear(cnkiText(year)), type, ...cnkiXmlFields() };
  }

  function cnkiResearchResults() {
    if (location.hostname !== "x.cnki.net" || !/^\/web\/kns8\/?$/i.test(location.pathname)) return null;
    return document.querySelector(".search-result");
  }

  function cnkiResearchArticle() {
    if (/^\/web\/xmlread\/xml\.html$/i.test(location.pathname)) {
      const heading = document.querySelector("#show-title .study-title-h1");
      const title = heading?.textContent.trim();
      if (!title || !cnkiVisible(heading) || !document.querySelector("#paperRead .ChapterWrap")) return null;
      const header = heading.closest("#show-title");
      const source = [...header.querySelectorAll(".study-title-span a[href]")].find(link =>
        cnkiResearchJournal(link) && cnkiVisible(link));
      return { title, heading, source, venue: cnkiText(source), issueYear: cnkiIssueYear(cnkiText(header.querySelector(".vm"))),
        type: cnkiText(header.querySelector(".mytype")), ...cnkiXmlFields() };
    }
    if (!/^\/web\/kcms\/?$/i.test(location.pathname) || !/^#\/article(?:[/?]|$)/i.test(location.hash)) return null;
    const heading = document.querySelector(".article-right-main .col-start-center > h3");
    const title = heading?.textContent.trim();
    if (!title || !cnkiVisible(heading)) return null;
    const header = heading.parentElement;
    const [first, issue] = header.querySelectorAll(":scope > div > span.cursor-pointer.color-506697");
    const issueYear = cnkiIssueYear(cnkiText(issue));
    const source = issueYear ? first : null;
    const authorGroup = header.querySelector(":scope > .author > p");
    const type = document.querySelector(".article-right-main .js-citation-network")?.getAttribute("dbcode");
    return { title, heading, source, venue: cnkiText(source), issueYear, authorGroup, type };
  }

  function cnkiArticlePage() {
    if (location.hostname === "x.cnki.net" && /^\/web\//i.test(location.pathname)) return cnkiResearchArticle();
    const path = location.pathname;
    if (location.hostname === "kns.cnki.net" && /^\/reader\/(?:xml|flowpdf)\/?$/i.test(path)) return cnkiKnsReaderArticle();
    const reader = /^\/+kxreader\/detail\/?$/i.test(path);
    const modern = /^\/+kcms2?\/article\/abstract\/?$/i.test(path);
    const legacy = /^\/+kcms\/detail(?:\/|$)/i.test(path);
    if (!reader && !modern && !legacy) return null;

    const root = reader
      ? document.querySelector("#paperRead, #XMLContent, .reader-content, .html-content")
      : document;
    if (!root) return null;
    const sourceLinks = [...document.querySelectorAll(".doc-top .top-tip a[href], .top-tip .source a[href]")];
    const journalLinks = sourceLinks.filter(cnkiJournalLink);
    const issueYear = journalLinks.map(link => cnkiIssueYear(cnkiText(link))).find(Boolean);
    const source = journalLinks.find(link => {
      const name = cnkiText(link);
      return name && !/^查看该刊/u.test(name) && !cnkiIssueYear(name);
    });
    const titles = reader ? ".js-prefix h1.Chapter, .paper-title, .article-title"
      : "#chTitle, .wx-tit h1, .title .main-title, .doc-title h1, .article-title h1";
    let heading = [...root.querySelectorAll(titles)].find(cnkiVisible);
    if (!heading && modern && (source || document.querySelector("#authorpart"))) {
      const candidates = [...root.querySelectorAll("h1")].filter(cnkiVisible);
      if (candidates.length === 1) heading = candidates[0];
    }
    const videoLabel = heading?.querySelector("#corr-video");
    let title = heading?.textContent.trim() || "";
    if (videoLabel) {
      const copy = heading.cloneNode(true);
      copy.querySelector("#corr-video").remove();
      title = copy.textContent.trim();
    }
    const metadataTitle = document.head?.querySelector('meta[name="citation_title" i]')?.content.trim();
    if (!title && !metadataTitle && !source) return null;
    return { title: title || metadataTitle || "", heading, source, venue: cnkiText(source), issueYear };
  }

  function scopusSourceHeading() {
    if (!/^\/sourceid\/\d+\/?$/i.test(location.pathname)) return null;
    if (official(location) !== "scopus" && !/\bScopus\b/i.test(document.title)
      && !document.querySelector('a[href*="sources.uri"], a[href*="/source/eval/"]')) return null;
    return [...document.querySelectorAll('h2, [role="heading"][aria-level="2"]')].find(node => {
      const text = node.textContent.trim();
      return text && !/^(?:CiteScore|SJR|SNIP)\b/i.test(text)
        && !node.closest('header nav, nav, footer, [hidden], [aria-hidden="true"], [role="dialog"]');
    }) || null;
  }

  function detect(selected = "") {
    const page = document;
    const has = selector => Boolean(selector && page.querySelector(selector));
    if (!has("body") && !has("head")) return null;
    if ((!selected || selected === "journal" || selected === "publisher:journals.sagepub.com") && sageMirrorArticle()) {
      return { site: "journal", kind: "detail", publisher: "SAGE Journals", journalSite: "publisher:journals.sagepub.com" };
    }
    // Paywalled publisher articles can embed a visible sign-in form under the
    // abstract. Classify them from the article metadata and URL instead.
    if (selected?.type === "publisher") return publisherPage(selected);
    if (Object.hasOwn(publisherChoices, selected)) return publisherPage({ enabled: true, paths: [] }, selected);
    if (selected === "journal") {
      const metadata = publicationMetadata();
      return metadata?.publication && (metadata.article || has("article h1, main h1"))
        ? { site: "journal", kind: "detail", publisher: publisherForArticle(page) } : null;
    }
    if (selected === "cnki" || (!selected && official(location) === "cnki")) {
      if (cnkiArticlePage()?.title) return { site: "cnki", kind: "detail" };
      if (cnkiResearchResults()) return { site: "cnki", kind: "results" };
    }
    const password = [...page.querySelectorAll('input[type="password"]')].some(input =>
      input.getClientRects().length && getComputedStyle(input).visibility === "visible" && !input.closest('[hidden], [aria-hidden="true"]'));
    if (password) return null;
    if ((!selected || selected === "scopus") && scopusSourceHeading()) return { site: "scopus", kind: "publication" };
    const publication = [...page.querySelectorAll(
      'meta[name="citation_journal_title"], meta[name="citation_issn"], meta[name="prism.publicationName"], meta[name="prism.issn"], meta[property="prism.publicationName"]',
    )].some(node => node.content.trim());
    const article = publication && (has('meta[name="citation_title"][content]:not([content=""])') || has("article h1, main h1"));
    const chosenSite = selected;
    const detectSite = site => {
      const rule = definitions[site];
      if (site === "journal") return article ? { site, kind: "detail", publisher: publisherForArticle(page) } : null;
      const identity = has(rule.identity);
      if (rule.results?.every(has) && (identity || site === chosenSite)) return { site, kind: "results" };
      if (has(rule.detail) && identity) return { site, kind: "detail" };
      if (site === "wos" && identity && /^\/wos\/author\/record\//i.test(location.pathname)) return { site, kind: "detail" };
      // An explicit selection can cover an unfamiliar variant with the site's
      // identifying markup and either results or usable article metadata.
      if (site === chosenSite && identity) {
        if (rule.results && has(rule.results[1])) return { site, kind: "results" };
        if (article) return { site, kind: "detail" };
      }
      return null;
    };
    if (Object.hasOwn(definitions, chosenSite)) return detectSite(chosenSite);
    const matches = Object.keys(definitions).filter(site => site !== "journal").map(detectSite).filter(Boolean);
    if (matches.some(match => match.site === "labs")) return matches.find(match => match.site === "labs");
    return matches.length === 1 ? matches[0] : matches.length === 0 ? detectSite("journal") : null;
  }

  function detectKnownMirror() {
    if (/\/(?:log-?in|sign-?in|account|register)(?:\/|$)/i.test(location.pathname)
      || /^(?:just a moment[.!…]*|client challenge|access denied|service unavailable|page not found)$/i.test(document.title.trim())) return "";
    const page = detect();
    if (page && page.site !== "journal") return page.site;
    const publisher = journalPublisherByName.get(publisherForArticle(document));
    if (publisher && detect(publisher)) return publisher;
    const search = globalThis.CCSearchHistory;
    if (!search) return "";
    const address = new URL(location.href);
    const candidates = Object.entries(search.publishers).filter(([site, adapter]) =>
      adapter.count && adapter.results && search.publisherSearch(address, site)
      && document.querySelector(adapter.count) && document.querySelector(adapter.results));
    if (candidates.length !== 1) return "";
    return journalSite(new URL("https://" + candidates[0][1].host));
  }

  return { definitions, manualChoices, journalSites, journalSite, mirrorSearchSite, detectKnownMirror, storageKey, autoPublisherKey, autoMirrorKey, official,
    scopusSourceHeading, resultSelector, repeatedField, journalRegions, normalizePublisherPaths, publisherFields, publisherValues, publisherAnchor, publisherForUrl, originPattern, publisherOrigin, normalizePublisher, normalizeSettings, siteRule, detect, isEmeraldHost, detectEmerald, publicationMetadata, sageMirrorArticle,
    cnkiArticlePage, cnkiResearchResults, cnkiResearchJournal };
})();
