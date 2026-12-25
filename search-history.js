"use strict";

globalThis.CCSearchHistory = (() => {
  const sites = {
    wos: { label: "Web of Science" },
    scholar: { label: "谷歌学术", settingsLabel: "Google Scholar" },
    labs: { label: "Scholar Labs" },
    pubmed: { label: "PubMed", host: "pubmed.ncbi.nlm.nih.gov", route: /^\/$/, query: ["term"], filters: ["filter"] },
    proquest: { label: "ProQuest", host: "proquest.com", route: /^\/(?:[a-z\d-]+\/)?results\/[\w-]+(?:\/\d+)?\/?$/i, query: ["query", "searchTerm"], filters: [] },
    scopus: { label: "Scopus", host: "scopus.com", route: /^\/pages\/search\/publications\/?$/, id: "searchId", query: ["query"], filters: [] },
    jstor: { label: "JSTOR", host: "jstor.org", route: /^\/action\/do(?:Basic|Advanced)Search$/, query: ["Query", "query"], filters: ["acc", "f0", "f1", "f2", "f3", "c0", "c1", "c2", "c3", "sd", "ed", "disc", "pt", "la", "so"] },
    cnki: { label: "CNKI 知网", host: "cnki.net", route: /^\/kns8s?\/(?:search(?:\/.*)?|defaultresult\/index)\/?$/i, query: ["kw", "key", "keyword", "txt_SearchText"], filters: ["dbcode", "dbprefix", "dbSelector", "SearchType"] },
    semantic: { label: "Semantic Scholar", host: "semanticscholar.org", route: /^\/search\/?$/, query: ["q"], filters: ["sort", "year", "venue", "fos", "author", "publicationType", "hasPdf"] },
    dblp: {
      label: "DBLP", host: /^dblp(?:\.org|[1-4]?\.uni-trier\.de|\.dagstuhl\.de)$/,
      route: /^\/search(?:\/(?:publ|author|venue))?\/?$/, query: ["q"], filters: [],
    },
    connected: { label: "Connected Papers", host: "connectedpapers.com", route: /^\/search\/?$/, query: ["q"], filters: [] },
  };
  const atyponQuery = "AllField Title Author Abstract Keywords Keyword PublicationTitle ArticleTitle DOI anywhere articleTitle authorAffiliation";
  const atyponFilters = "ConceptID SeriesKey AfterYear BeforeYear AfterMonth BeforeMonth Earliest Latest StartYear EndYear startDate endDate publication publicationTitle contentType articleType access accessType subject sortBy searchScope target";
  const atyponCount = ".result__count, .search-result__count, .search-results__count, .result-count, .resultCount, .search-results-count";
  const atyponResults = ".search-result__item, .search__item, .search-result__body .issue-item, .search-result__body .search-result, .search-results .issue-item";
  const atyponResultsRoute = /^\/action\/doSearch\/?$/i;
  const atyponAdvancedQuery = /^text\d+$/i;
  const atyponAdvancedFilter = /^(?:field|operator|op)\d+$/i;
  const silverchairRoute = /^\/(?:[\w-]+\/)*search-results\/?$/i;
  const silverchairQuery = "q query f_TocHeading f_Title f_Authors f_Abstract";
  const silverchairCount = ".search-results-count, .search-results-total, .search-results-header .result-count, .sr-count";
  const silverchairResults = ".sr-list .sr-list-item, .sr-item, .search-result";
  const degruyterSearch = {
    route: /^\/(?:[a-z]{2}\/)?search\/?$/i,
    query: "query q searchTerm title author isbn issn doi",
    filters: "sort sortBy contentType productType subject language publicationYear yearFrom yearTo access openAccess",
    filterPattern: /^(?:type|subject|language|publisher|access|year|series)_\d+$/i,
    count: "#searchResultsContent .heroSearchResultInfo, #searchResultsMainContent h1, .search-results-count, .search-result-count, .result-count, .search-results-total",
    results: "#searchResultsItems .searchResult, .search-result-item, .search-results .result-item",
  };
  const publishers = {
    sciencedirect: {
      label: "ScienceDirect", host: "sciencedirect.com", route: /^\/search\/?$/i,
      query: "qs tak title authors author authorAffiliation aff pub publication references isbn issn",
      filters: "date year years volume issue page articleTypes subjectAreas accessTypes openAccess sort",
      count: ".search-body-results-text, .search-body-results, [data-aa-name=srp-result-count]",
      results: "#srp-results-list .result-item, .result-list .result-item",
    },
    springer: {
      label: "SpringerLink", host: "link.springer.com", route: /^\/search\/?$/i,
      query: "query title author editor journal facet-journal",
      filters: "advanced-search date dateFrom dateTo facet-start-year facet-end-year content-type facet-content-type facet-discipline facet-sub-discipline language openAccess bookAccessibility sustainableDevelopmentGoal taxonomy sortBy",
      count: "[data-test=results-data-total]",
      results: "#results-list > li, .app-card-open",
    },
    nature: {
      label: "Nature.com", host: "nature.com", route: /^\/search\/?$/i,
      query: "q title author",
      filters: "journal article_type subject date_range date_from date_to order",
      count: "[data-test=results-data]",
      results: "#search-article-list article",
    },
    wiley: { label: "Wiley Online Library", host: "onlinelibrary.wiley.com", route: atyponResultsRoute },
    tandfonline: { label: "Taylor & Francis Online", host: "tandfonline.com", route: atyponResultsRoute },
    sage: {
      label: "SAGE Journals", host: "journals.sagepub.com",
      route: /^\/(?:action\/doSearch|search(?:\/results?)?)\/?$/i,
      query: atyponQuery + " q query searchTerm searchQuery",
      filters: atyponFilters + " journal journals publicationDate dateRange content accessStatus",
    },
    ieee: {
      label: "IEEE Xplore", host: "ieeexplore.ieee.org", route: /^\/search\/searchresult\.jsp\/?$/i,
      query: "queryText newsearchQuery searchWithin",
      filters: "ranges refinements highlight returnType matchBoolean searchField sortType",
      count: ".results-count, .result-count, .xpl-results-count",
      results: "xpl-results-item, .List-results-items",
    },
    mdpi: {
      label: "MDPI", host: "mdpi.com", route: /^\/search\/?$/i,
      query: "q query keywords title article_title author authors",
      filters: "journal journals section sections subject article_type articleTypes year years year_from year_to date_from date_to sort sortBy",
      count: ".search-results-count, .search-result-count, .result-count",
      results: ".article-content, .article-list .article-item",
    },
    frontiers: {
      label: "Frontiers", host: "frontiersin.org",
      route: /^\/search(?:\/journal\/[\w-]+)?(?:\/section\/[\w-]+)?\/?$/i,
      query: "query",
      filters: "tab sort journal section articleType dateFrom dateTo filters",
      count: "#search_container_wrapper .result-count, #search_container_wrapper .hint-label",
      results: "#search_container_wrapper .all-results a[href*='/articles/'], #search_container_wrapper a[href*='/journals/'][href*='/articles/'], #search_container_wrapper .categories-tab a",
    },
    acs: { label: "ACS Publications", host: "pubs.acs.org", route: atyponResultsRoute },
    rsc: {
      label: "Royal Society of Chemistry", host: "pubs.rsc.org", route: /^\/[a-z]{2}\/results\/?$/i,
      query: "searchtext",
      filters: "tab sortBy journal journalCode journalCodes articleType category dateFrom dateTo yearFrom yearTo",
      count: ".search-results__count, .search-result-count, .results-count, .result-count, .paging__summary",
      results: ".capsule.capsule--article, .capsule.capsule--chapter, .search-results .capsule",
    },
    iop: {
      label: "IOPscience", host: "iopscience.iop.org", route: /^\/nsearch\/?$/i, query: "terms",
      filters: "journals pubType accessType searchDatePeriod orderBy startDate endDate",
      count: "#results-title b, .pagination__results-numbers, .results-title",
      results: ".search-results-right a[href^='/article/'], .search-results-right a[href^='/book/']",
    },
    science: { label: "Science", host: "science.org", route: atyponResultsRoute },
    aip: {
      label: "AIP Publishing", host: "pubs.aip.org", route: silverchairRoute, query: silverchairQuery + " f_TocHeadingTitle",
      filters: "sort SortBy exPrm_fq allJournals allBooks",
      filterPattern: /^(?:facet|f_|fl_|fd_)[a-z\d_-]+$/i,
      count: silverchairCount,
      results: silverchairResults,
    },
    aps: {
      label: "APS Journals", host: "journals.aps.org", route: /^\/search(?:\/results)?\/?$/i,
      query: "q clauses",
      filters: "sort journal date start_date end_date physh_concept physh_discipline category article_type",
      count: "#search-results .t-sm-regular",
      results: "#search-results a[data-gtm-identifier], #search-results a[href*='/abstract/']",
    },
    degruyter: { label: "De Gruyter", host: "degruyter.com", ...degruyterSearch },
    degruyterbrill: { label: "De Gruyter Brill", host: "degruyterbrill.com", ...degruyterSearch },
    plos: {
      label: "PLOS", host: "journals.plos.org", route: /^\/[\w-]+\/search\/?$/i, query: "q",
      filters: "filterJournals filterSubjects filterArticleTypes filterArticleType filterStartDate filterEndDate sortOrder",
      count: ".search-results-header .results-number",
      results: "#search-results a[href*='article?id='], #search-results .search-results-none-found",
    },
    cell: {
      label: "Cell Press", host: "cell.com", route: atyponResultsRoute,
      filters: atyponFilters + " type PubType",
      count: atyponCount + ", .search__result-count, .search-results__result-count",
      results: atyponResults + ", .search-results .article-card, .search-results a[href*='/fulltext/']",
    },
    emerald: {
      label: "Emerald Insight", host: "emerald.com",
      route: /^\/(?:insight\/search(?:\/results?)?|search-results)\/?$/i,
      query: "q query keyword keywords title author abstract searchTerm searchQuery",
      filters: "filter filters contentType subject access accessType startDate endDate fromYear toYear sort sortBy",
      count: ".search-results-count, .search-result-count, .result-count",
      results: ".search-results .search-result, .search-result-item, .sr-item",
    },
    cambridge: {
      label: "Cambridge Core", host: "cambridge.org", route: /^\/core\/search\/?$/i,
      query: "q query filters[titleTerms] filters[authorTerms] filters[keywords]",
      filters: "productType productTypes sort sortBy statuses aggs",
      filterPattern: /^(?:filters|aggs)\[[a-z\d_-]+\](?:\[[a-z\d_-]*\])*$/i,
      count: "[data-test-id=textNoOfSearchResults] .result-number, [data-test-id=textNoOfSearchResults]",
      results: ".search-results-listing .search-result, .search-results-listing .search-result-row",
    },
    oxfordacademic: {
      label: "Oxford Academic", host: "academic.oup.com",
      route: /^\/(?:[\w-]+\/)?search-results\/?$/i,
      query: silverchairQuery,
      filters: "allJournals allBooks journalId Journals bookId articleType contentType taxo_type subject accessFilter DateRange YearFrom YearTo fd_SiteID fl_SiteID sort SortBy",
      filterPattern: /^(?:facet|f_|fl_|fd_)[a-z\d_-]+$/i,
      count: silverchairCount,
      results: silverchairResults,
    },
  };
  const scholarParams = [
    "q", "as_q", "as_epq", "as_oq", "as_eq", "as_occt", "as_ylo", "as_yhi",
    "as_rr", "as_vis", "as_sdt", "as_nlo", "as_nhi", "scisbd", "lr", "hl",
  ];

  function hash(text) {
    let a = 0x811c9dc5;
    let b = 0x01000193;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      a = Math.imul(a ^ code, 0x01000193);
      b = Math.imul(b ^ code, 0x85ebca6b);
    }
    return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
  }

  // Labs can render a result on the entry page before publishing a session URL.
  function scholarSearch(url) {
    if (url?.protocol !== "https:" || url.hostname !== "scholar.google.com") return null;
    const session = url.pathname.match(/^\/scholar_labs\/search\/session\/(\d+)\/?$/);
    if (session) return { site: "labs", queryId: "labs" + session[1] };
    if (/^\/scholar_labs\/search\/?$/.test(url.pathname)) return { site: "labs", queryId: null };
    if (url.pathname !== "/scholar") return null;
    if (!["q", "as_q", "as_epq", "as_oq"].some(name => url.searchParams.get(name))) return null;

    const parts = [];
    for (const name of scholarParams) {
      for (const value of url.searchParams.getAll(name)) parts.push(name + "=" + value);
    }
    return { site: "scholar", queryId: hash(parts.join("&")) };
  }

  function labsLocalQueryId(id) {
    return typeof id === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
      ? "labs-local-" + id : "";
  }

  const primarySites = ["wos", "scholar", "labs"];
  const databaseSites = Object.keys(sites).filter(key => sites[key].host);
  Object.assign(sites, publishers);
  const settingKey = site => "autoSave:" + site;

  function publisherSite(url) {
    if (url?.protocol !== "https:" || url.username || url.password) return "";
    return Object.keys(publishers).find(site => {
      const { host } = publishers[site];
      return url.hostname === host || url.hostname.endsWith("." + host);
    }) ?? "";
  }

  function apsQuery(clauses) {
    let fields;
    try { fields = JSON.parse(clauses); } catch { return ""; }
    if (!Array.isArray(fields)) return "";
    return fields.filter(clause => typeof clause?.value === "string" && clause.value.trim()).map((clause, index) => {
      const operator = index && /^(?:AND|OR|NOT)$/i.test(clause.operator) ? clause.operator.toUpperCase() + " " : "";
      const field = typeof clause.field === "string" && clause.field !== "all" ? clause.field + " · " : "";
      return operator + field + clause.value.trim();
    }).join("\n");
  }

  function publisherSearch(url, site = publisherSite(url)) {
    const adapter = publishers[site];
    if (!adapter?.route.test(url.pathname)) return null;
    const usesAtypon = atyponResultsRoute.test(url.pathname);
    const queryNames = new Set((adapter.query ?? atyponQuery).toLowerCase().split(" "));
    const filterNames = new Set((adapter.filters ?? atyponFilters).toLowerCase().split(" "));
    const address = new URL(url.origin + url.pathname.replace(/\/$/, ""));
    const terms = [];
    const filters = [];
    const params = new URLSearchParams(url.search);
    params.sort();
    for (const [key, raw] of params) {
      const name = key.toLowerCase();
      const value = raw.trim();
      if (!value || value.length > 16000) continue;
      if (queryNames.has(name) || (usesAtypon && atyponAdvancedQuery.test(key))) {
        const term = site === "aps" && name === "clauses" ? apsQuery(value) : value;
        if (!term) continue;
        terms.push([key, term]);
      } else if (filterNames.has(name) || adapter.filterPattern?.test(key) || (usesAtypon && atyponAdvancedFilter.test(key))) {
        filters.push(key + " · " + value);
      } else {
        continue;
      }
      address.searchParams.append(key, value);
    }
    if (!terms.length) return null;
    const query = terms.length === 1 && /^(?:q|qs|query|queryText|AllField|searchTerm|searchText|searchQuery|terms|clauses)$/i.test(terms[0][0])
      ? terms[0][1] : terms.map(([key, value]) => key + " · " + value).join("\n");
    if (query.length > 18000 || address.href.length > 32000) return null;
    return {
      site, query, filters, url: address.href,
      count: adapter.count ?? atyponCount, results: adapter.results ?? atyponResults,
    };
  }

  function autoSaveEnabled(site, values) {
    const fallback = primarySites.includes(site) && values.autoSave !== false;
    return (values[settingKey(site)] ?? fallback) === true;
  }

  async function observeAutoSave(sources, update) {
    const keys = ["autoSave", ...sources.map(settingKey)];
    const pending = {};
    let values;

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !keys.some(key => Object.hasOwn(changes, key))) return;
      const updates = Object.fromEntries(keys.filter(key => Object.hasOwn(changes, key))
        .map(key => [key, changes[key].newValue]));
      if (!values) {
        Object.assign(pending, updates);
        return;
      }
      const previous = values;
      values = { ...values, ...updates };
      for (const site of sources) {
        const enabled = autoSaveEnabled(site, values);
        if (enabled !== autoSaveEnabled(site, previous)) update(site, enabled);
      }
    });

    values = { ...await chrome.storage.local.get(keys), ...pending };
    for (const site of sources) update(site, autoSaveEnabled(site, values));
  }

  function databaseSite(url) {
    if (url?.protocol !== "https:" || url.username || url.password) return "";
    return databaseSites.find(site => {
      const { host } = sites[site];
      return typeof host === "string" ? url.hostname === host || url.hostname.endsWith("." + host) : host.test(url.hostname);
    }) ?? "";
  }

  function databaseSearch(url, site = databaseSite(url)) {
    if (site === "connected") {
      const graph = url.pathname.match(/^\/main\/([a-f\d]{40}(?:\+[a-f\d]{40})*)(?:\/[^/]+)?(?:\/(?:graph|list|prior|derivative))?\/?$/i);
      if (graph) {
        const id = graph[1];
        return { site, query: "", id, filters: [], url: new URL("/main/" + id + "/graph", url.origin).href };
      }
    }
    const adapter = sites[site];
    if (!adapter?.route.test(url.pathname)) return null;

    const query = adapter.query.map(key => url.searchParams.get(key)?.trim()).find(Boolean) || "";
    const id = site === "proquest" ? url.pathname.match(/\/results\/([^/]+)/i)?.[1]
      : adapter.id ? url.searchParams.get(adapter.id) : "";
    if (adapter.id && !id) return null;
    if (!query && ["pubmed", "semantic", "dblp", "connected"].includes(site)) return null;
    if ((site === "dblp" || site === "connected") && query.length > 16000) return null;

    const address = new URL(url.origin + url.pathname);
    const filters = [];
    if (site === "proquest") address.pathname = address.pathname.replace(/(\/results\/[^/]+)\/\d+\/?$/i, "$1/1");
    if (site === "dblp" || site === "connected") address.pathname = address.pathname.replace(/\/$/, "");
    for (const key of [...adapter.query, ...adapter.filters, ...(adapter.id ? [adapter.id] : [])]) {
      for (const value of url.searchParams.getAll(key)) {
        if (!value || value.length > 16000) continue;
        address.searchParams.append(key, value);
        if (adapter.filters.includes(key)) filters.push(key + " · " + value);
      }
    }
    if (site === "jstor" && !query) {
      const terms = [0, 1, 2, 3].flatMap(i => {
        const term = url.searchParams.get("q" + i);
        if (term) address.searchParams.set("q" + i, term);
        return term ? [term] : [];
      });
      if (terms.length) return { site, query: terms.join(" / "), id, filters, url: address.href };
    }
    return { site, query, id, filters, url: address.href };
  }

  const groupingKey = "historyGrouping";
  const retentionKey = "historyRetentionDays";
  const retentionDays = [7, 30, 180, 365];
  const projectLimit = 80;
  const noteLimit = 1000;

  function filterSignature(filters) {
    return hash(JSON.stringify([...new Set(filters)].sort()));
  }

  function databaseQueryId(route, queryText, filters, legacy = false) {
    const revisedKey = !legacy && ["proquest", "scopus"].includes(route.site);
    const labels = route.site === "cnki" || revisedKey ? [...new Set(filters)].sort() : route.filters;
    const parts = [route.url, route.query || route.id ? "" : queryText, labels];
    if (revisedKey) parts.push("page-filters");
    return hash(JSON.stringify(parts));
  }

  function mirrorResultParams(site) {
    if (site === "scholar") return new Set(scholarParams);
    const adapter = sites[site];
    const extra = site === "jstor" ? ["q0", "q1", "q2", "q3"] : [];
    return new Set([...(adapter?.query ?? []), ...(adapter?.filters ?? []), ...(adapter?.id ? [adapter.id] : []), ...extra]);
  }

  function replayUrl(record) {
    const url = URL.parse(record.url);
    if (record.site === "scholar" && scholarSearch(url)?.site === "scholar") {
      const replay = new URL(url.origin + url.pathname);
      for (const key of scholarParams) {
        for (const value of url.searchParams.getAll(key)) replay.searchParams.append(key, value);
      }
      return replay.href;
    }
    if (record.site === "pubmed" && databaseSearch(url)?.site === "pubmed") {
      return databaseSearch(url).url;
    }
    return "";
  }

  return {
    sites, primarySites, databaseSites, publishers, publisherSite, publisherSearch, settingKey, autoSaveEnabled, observeAutoSave,
    hash, scholarSearch, labsLocalQueryId, databaseSite, databaseSearch, databaseQueryId, filterSignature, mirrorResultParams, replayUrl, groupingKey, projectLimit, noteLimit,
    retentionKey, retentionDays,
  };
})();
