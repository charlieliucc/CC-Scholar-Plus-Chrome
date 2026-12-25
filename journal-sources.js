/* Page adapters informed by cnki-core-journal-extension, OnlyCCFA, EasyPubMed
 * and ARTi SciPeek (MIT).
 * See about.html for their notices and upstream links. */
"use strict";

globalThis.CCJournalSources = (() => {
  const name = location.hostname;
  const route = location.pathname;
  const isCnki = name === "cnki.net" || name.endsWith(".cnki.net");
  const isWos = name === "webofscience.com" || name.endsWith(".webofscience.com") || name === "webofscience.clarivate.cn";
  const isScholar = name === "scholar.google.com";
  const isLabs = isScholar && /^\/scholar_labs(?:\/|$)/.test(route);
  const isCitations = isScholar && /^\/citations(?:\/|$)/.test(route);
  const nonJournal = /博士|硕士|学位|会议|报纸|年鉴|专利|标准|法律法规|图书/u;
  const journalMetadata = ["citation_journal_title", "prism.publicationName", "prism.publicationname"];

  function candidate(venue, issn) {
    venue = CCJcr.clean(venue);
    if (venue.length > 256) venue = "";
    const identifiers = (Array.isArray(issn) ? issn : [issn]).map(CCJcr.issnKey).filter(Boolean);
    const [primary = "", ...alternates] = [...new Set(identifiers)].slice(0, 16);
    if (/^(?:arxiv|biorxiv|medrxiv|ssrn|research square)\b/i.test(venue)) return null;
    if (!venue && !primary) return null;
    return alternates.length ? { venue, issn: primary, issns: alternates } : { venue, issn: primary };
  }

  function meta(root, names) {
    for (const name of names) {
      const value = root?.querySelector('meta[name="' + name + '"]')?.content
        ?? root?.querySelector('meta[property="' + name + '"]')?.content;
      if (CCJcr.clean(value)) return value;
    }
    return "";
  }

  function issnOf(line, root) {
    for (const value of [line?.getAttribute("data-issn"), root?.getAttribute?.("data-issn"),
      meta(root, ["citation_issn", "prism.issn", "prism.eissn"])]) {
      if (CCJcr.issnKey(value)) return value;
    }
    return "";
  }

  function add(result, anchor, venue, issn, inline = false, hint = "", paper) {
    if (!anchor || result.has(anchor)) return;
    const entry = candidate(venue, issn) || (paper ? { venue: "", issn: "" } : null);
    if (entry) result.set(anchor, { ...entry, inline, hint: CCJcr.issnKey(hint), paper });
  }

  function validIssn(key) {
    let sum = 0;
    for (let i = 0; i < 7; i++) sum += Number(key[i]) * (8 - i);
    const expected = (11 - (sum % 11)) % 11;
    return expected === (key[7] === "X" ? 10 : Number(key[7]));
  }

  // SAGE and Taylor & Francis DOIs start with the journal ISSN: 10.1177/13621688...
  function doiIssn(root) {
    for (const link of root?.querySelectorAll?.("a[href]") ?? []) {
      const digits = link.href.match(/10\.\d{4,9}\/(\d{8})/)?.[1];
      if (digits && validIssn(digits)) return digits;
    }
    return "";
  }

  function scholarBibliography(line) {
    // Keep separators within the journal title. Scholar puts the source after
    // the final separator, and the publication year at the end of the byline.
    const [authors, ...parts] = CCJcr.clean(line.textContent).split(/\s[-‐‑–—−]\s/u);
    if (!parts.length) return { venue: "", year: "", author: "" };
    const hasSource = parts.length > 1 && !/,\s*(?:18|19|20)\d{2}$/u.test(parts.at(-1));
    const publication = (hasSource ? parts.slice(0, -1) : parts).join(" - ");
    const dated = publication.match(/(?:^|,\s*)((?:18|19|20)\d{2})$/u);
    const venue = dated ? publication.slice(0, dated.index).trim() : publication;
    return {
      venue: parts.length === 1 && /^[\w-]+(?:\.[\w-]+)+$/u.test(venue) ? "" : venue,
      year: dated?.[1] || "",
      author: CCJcr.clean(authors.split(",")[0].replace(/(?:…|\.{3,})\s*$/u, "")).slice(0, 120),
    };
  }

  function scholarDoi(root, link) {
    const metadata = CCJcr.clean(meta(root, ["citation_doi", "prism.doi"]));
    const doi = CCJcr.doiKey(metadata.replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, ""));
    if (doi || !link) return doi;
    try {
      const url = new URL(link.href);
      const suffix = decodeURIComponent(url.pathname).match(/(?:^|\/)(10\.\d{4,9}\/.+)$/u);
      return CCJcr.doiKey(url.searchParams.get("doi")) || CCJcr.doiKey(suffix?.[1]);
    } catch {
      return "";
    }
  }

  function isScholarBookLink(link) {
    if (!link || !/^https?:$/u.test(link.protocol)) return false;
    const { hostname, pathname, search } = link;
    if (/^(?:www\.)?taylorfrancis\.com$/u.test(hostname)) {
      return /^\/(?:books\/[^/]+\/chapters|(?:books|chapters)\/(?:oa-)?(?:edit|mono))\/10\.\d{4,9}\/[^/]+/u.test(pathname);
    }

    const googleBooks = hostname === "books.google.com" || hostname === "books.google.co.uk";
    if (!googleBooks && hostname !== "www.google.com") return false;
    if (/^\/books\/edition\/[^/]+\/[\w-]+\/?$/u.test(pathname)) return true;
    if (!googleBooks || !/^\/(?:books|ebooks)(?:\/about\/[^/]+)?\/?$/u.test(pathname)) return false;
    const query = new URLSearchParams(search);
    return /^[\w-]+$/u.test(query.get("id") ?? "")
      || /^(?:ISBN|LCCN|OCLC):?[\dX-]+$/iu.test(query.get("vid") ?? "");
  }

  function scholarSearchCandidate(result, line, root, heading) {
    if (result.has(line)) return;
    const { venue: bylineVenue, year, author } = scholarBibliography(line);
    const venue = meta(root, journalMetadata) || bylineVenue;
    const link = heading?.matches("a[href]") ? heading : heading?.querySelector("a[href]");
    const label = heading?.querySelector(".gs_ct1, .gs_ct2");
    const source = link?.hostname || "";
    if (/^\[?\s*(?:book|patent|图书|专利)\s*\]?$/iu.test(CCJcr.clean(label?.textContent))
      || /^(?:arxiv|biorxiv|medrxiv|ssrn|research square)\b/i.test(venue)
      || /(?:^|\.)(?:arxiv\.org|biorxiv\.org|medrxiv\.org|ssrn\.com|researchsquare\.com)$/i.test(source)
      || meta(root, ["citation_book_title", "citation_conference_title", "citation_dissertation_institution"])) return;

    const doi = scholarDoi(root, link);
    // Only use the ISSN-like portion for publishers with this DOI convention.
    const digits = doi.match(/^10\.(?:1080|1177)\/(\d{7}[\dx])/i)?.[1]?.toUpperCase();
    const issn = issnOf(line, root);
    const hint = !issn && digits && validIssn(digits) ? digits : "";
    let paper;
    if (!venue || CCJcr.truncation(venue)) {
      const copy = heading?.cloneNode(true);
      copy?.querySelectorAll(".gs_ct1, .gs_ct2, .gs_ctg").forEach(node => node.remove());
      const title = CCJcr.clean(link?.textContent || copy?.textContent);
      if (doi || (title.length >= 8 && title.length <= 512 && !/(?:…|\.{3,})/u.test(title) && author && year)) {
        paper = doi ? { doi } : { title, author, year };
      }
    }
    add(result, line, venue, issn, false, hint, paper);
    const entry = result.get(line);
    if (entry && isScholarBookLink(link)) entry.bookSource = true;
  }

  function scholar(result, labs = isLabs) {
    const classicLines = labs ? ".gs_a" : ".gs_ri .gs_a, .gs_r .gs_a";
    const withoutHeading = new Map();
    for (const line of document.querySelectorAll(classicLines)) {
      const root = line.closest(".gs_r, article, [role='article']") || line.closest(".gs_ri");
      const heading = root?.querySelector(".gs_rt");
      if (labs && !heading) withoutHeading.set(line, root);
      else scholarSearchCandidate(result, line, root, heading);
    }
    if (!labs) return;

    // Labs can stream a title and bibliographic line without classic Scholar markup.
    for (const link of document.querySelectorAll("h2 a[href], h3 a[href], h4 a[href], [role='heading'] a[href], a[role='heading'][href]")) {
      if (!/^https?:$/.test(link.protocol) || link.origin === location.origin || !CCJcr.clean(link.textContent)) continue;
      const heading = link.closest("h2, h3, h4, [role='heading']");
      const card = heading.closest("article, [role='article'], .gs_r, .gs_ri");
      for (const sibling of [heading.nextElementSibling, heading.parentElement?.nextElementSibling]) {
        if (!sibling || sibling.matches("article, [role='article'], section, .cc-journal-labels")
          || sibling.querySelector("h2, h3, h4, [role='heading']")) continue;
        const line = sibling.querySelector(":scope > .gs_a, :scope > [data-issn]") || sibling;
        if (card && !card.contains(line)) continue;
        scholarSearchCandidate(result, line, card, heading);
        if (result.has(line)) break;
      }
    }
    for (const [line, root] of withoutHeading) scholarSearchCandidate(result, line, root);
  }

  // Author profiles print "VENUE VOL (ISSUE), PAGES, YEAR" in one gray line.
  function citationVenue(text) {
    return CCJcr.clean(text)
      .replace(/,\s*(?:19|20)\d{2}$/u, "")
      .replace(/\s+\d+\s*(?:\([^)]*\))?(?:\s*,\s*[\d\s\-–—]+)*$/u, "")
      .trim();
  }

  // Author profiles list one publication per row and stream more rows on scroll.
  function citations(result) {
    for (const row of document.querySelectorAll("tr.gsc_a_tr")) {
      const title = row.querySelector("td.gsc_a_t a");
      const gray = [...row.querySelectorAll("td.gsc_a_t .gs_gray")].pop();
      if (!title || !gray) continue;
      add(result, title, citationVenue(gray.textContent), issnOf(row, row), false, doiIssn(row));
    }
  }

  function cnkiArticleLink(root) {
    return root.querySelector(".name a[href], .title a[href], h3 a[href]");
  }

  const cnkiNonJournalCode = /^(?:CDFD|CMFD|CDMD|CIPD|CPFD|CPCD|CCND|CYFD|CAPJBOOK|CBBD|CISD|SCPD|CFJD)/i;

  function cnkiExcluded(type, url) {
    if (nonJournal.test(CCJcr.clean(type)) || cnkiNonJournalCode.test(type ?? "")) return true;
    if (!url) return false;
    const parameters = new URL(url, location.href).searchParams;
    const identifiers = new Map([...parameters].map(([name, value]) => [name.toLowerCase(), value]));
    const code = identifiers.get("dbcode") || identifiers.get("dbname") || identifiers.get("tablename") || "";
    return cnkiNonJournalCode.test(code);
  }

  function cnki(result) {
    const research = CCSitePage.cnkiResearchResults();
    if (research) {
      for (const source of research.querySelectorAll('a[href*="/knavi/knavienter" i]')) {
        if (!CCSitePage.cnkiResearchJournal(source) || cnkiExcluded("", source.href)) continue;
        add(result, source, source.textContent, issnOf(source, source.closest("tr")));
      }
      return;
    }
    for (const row of document.querySelectorAll(".result-table tr, .result-table-list tr, .scjg-list li, .result-list li")) {
      const article = cnkiArticleLink(row);
      const type = row.querySelector(".data, .doc-type");
      if (!article || cnkiExcluded(type?.textContent, article.href)) continue;
      const source = row.querySelector(".source a, .left-name a, a.source")
        || row.querySelector(".source, .left-name")
        || (row.matches("tr") ? row.querySelector("td:nth-child(4) a") : null);
      const explicitVenue = source?.getAttribute("title");
      add(result, source, explicitVenue || source?.textContent, issnOf(source, row));
    }

    const page = CCSitePage.cnkiArticlePage();
    const title = page?.heading || document.querySelector("#chTitle, .wx-tit h1, .title .main-title, .doc-title h1, .article-title h1");
    const type = document.querySelector(".wx-tit .doc-type, .document-type, [data-document-type]");
    const headerSource = page?.source;
    if ((title || headerSource) && !cnkiExcluded(page?.type || type?.textContent, location.href)) {
      const explicitVenue = meta(document, ["citation_journal_title", "prism.publicationName"]);
      const source = headerSource
        || document.querySelector("#sourcelink, .academic-source a, .journal-title a, .source-navigator a")
        || document.querySelector(".top-tip a[href*='Navi'], .top-tip a[href*='/journal/'], .breadcrumb a[href*='Navi']");
      const sourceText = CCJcr.clean(source?.textContent).replace(/[\s.,。，、]+$/u, "");
      const venue = explicitVenue || (/^查看该刊/u.test(sourceText) ? "" : sourceText);
      const anchor = venue && source ? source : title;
      add(result, anchor, venue, issnOf(source, document), anchor === source);
    }

    for (const reference of document.querySelectorAll(".essayBox .ebBd li, .mianbaoxian .ebBd li")) {
      const article = reference.querySelector(".document-title");
      const source = reference.querySelector(".source a, .journal-title a, a[href*='Navi'], a[href*='/journal/']");
      if (article && source && article !== source && !cnkiExcluded("", article.href)) {
        add(result, source, source.textContent, issnOf(source, reference));
      }
    }
  }

  function publishedVenue(text) {
    return CCJcr.clean(text)
      .replace(/^(?:published in|publication|venue|journal|发表于|期刊)\s*[:：]\s*/iu, "")
      .replace(/\s*[(（](?:19|20)\d{2}[)）]$/u, "");
  }

  function venueOf(line) {
    return line?.getAttribute("data-journal-title") || line?.getAttribute("data-venue")
      || publishedVenue(line && wosText(line));
  }

  function detailVenue(result, source, heading, venue = meta(document.head, journalMetadata), issn = "") {
    const anchor = source?.closest("a, button") || source || heading;
    add(result, anchor, venue || venueOf(source), issn || issnOf(source, document.head), Boolean(source));
  }

  function pubmed(result, mirrorKind) {
    // The short and full citation spans alternate with display mode. Put the
    // pills after both, near the journal in either mode.
    for (const citation of document.querySelectorAll(".docsum-content .docsum-citation")) {
      const short = citation.querySelector(".short-journal-citation");
      const full = citation.querySelector(".full-journal-citation, .docsum-journal-citation");
      const source = short || full;
      const text = CCJcr.clean(source?.textContent);
      if (!source || /^(?:in:|bookshelf\b)|\[internet\]/i.test(text)) continue;
      const venue = source.getAttribute("data-journal-title") || source.getAttribute("title")
        || text.split(/\.\s+(?=\d{4}\b|[\d]+[;(]|doi:)/i)[0];
      add(result, source, venue, issnOf(source, citation.closest(".docsum-content")), true);
    }
    if ((mirrorKind ? mirrorKind !== "detail" : !/^\/\d+\/?$/.test(location.pathname))
      || meta(document.head, ["citation_book_title"])) return;
    const source = document.querySelector("#full-view-heading .journal-actions-trigger, .article-page .journal-actions-trigger, .article-citation .journal-actions-trigger");
    const venue = meta(document.head, journalMetadata) || source?.getAttribute("title") || venueOf(source);
    detailVenue(result, source, document.querySelector("h1.heading-title"), venue);
  }

  function nonJournalSource(text) {
    return /^(?:(?:books?|conference|dissertations?|thesis|theses|newspapers?|wire feeds?|reports?|preprints?)\b|会议|图书|学位论文|报纸)/i.test(CCJcr.clean(text));
  }

  function proquestTitle(text) {
    return publishedVenue(text).replace(/\s*;.*$|,\s*(?:vol\.|volume\b|iss\.|issue\b)\s*\d.*$/iu, "").trim();
  }

  function proquest(result, mirrorKind) {
    const publication = "[data-journal-title], [data-testid='publication-title'], .pubTitle, .publication-title, a.pub-tooltip-trigger, .titleAuthorETC a[id^='lateralSearch'], a[href*='/publication/'], a[href*='/publicationissue/']";
    if (mirrorKind ? mirrorKind === "results" : /(?:^|\/)results(?:\/|$)/i.test(location.pathname)) {
      // Quick View is loaded outside the list. Its second strong is the city.
      const preview = globalThis.CCSitePage?.definitions.proquest.preview;
      if (preview && document.querySelector(preview.title)) {
        for (const source of document.querySelectorAll(preview.venue)) {
          if (source.closest(".resultItem, #resultsList > li, #results-list > li, [data-testid='result-item'], [hidden], [aria-hidden=true]")) continue;
          if (!source.getClientRects().length || getComputedStyle(source).visibility !== "visible") continue;
          add(result, source.closest("a, button") || source, proquestTitle(venueOf(source)), issnOf(source, source.closest(".jnlArticle")), true);
        }
      }
      for (const row of document.querySelectorAll(".resultItem, #resultsList > li, #results-list > li, [data-testid='result-item']")) {
        const type = row.getAttribute("data-source-type") || row.querySelector(".sourceType, .source-type, [data-testid='source-type']")?.textContent;
        if (nonJournalSource(type) || !row.querySelector(mirrorKind ? "a[href]" : "a[href*='/docview/']")) continue;
        // The second strong, when present, contains the publication city.
        const source = row.querySelector(".resultHeader .jnlArticle strong:first-of-type") ||
          row.querySelector(publication) || row.querySelector(".pubInfo .publication, .resultCitation cite");
        add(result, source?.closest("a, button") || source, proquestTitle(venueOf(source)), issnOf(source, row), true);
      }
    }
    if (mirrorKind ? mirrorKind !== "detail" : !/\/(?:docview|pagepdf)\/\d+|\/openview\/[\da-f]+\//i.test(location.pathname)) return;

    // In Abstract/Details, the fields appear as adjacent label/value elements.
    const fields = new Map();
    for (const label of document.querySelectorAll(".display_record_indexing_fieldname")) {
      const value = label.nextElementSibling;
      if (value?.matches(".display_record_indexing_data")) {
        fields.set(CCJcr.clean(label.textContent).replace(/[:：]$/, "").toLowerCase(), value);
      }
    }
    const type = fields.get("source type") || fields.get("publication type") || fields.get("来源类型") || fields.get("出版物类型");
    if (nonJournalSource(type?.textContent) || meta(document.head, ["citation_book_title"])) return;
    const title = fields.get("publication title") || fields.get("journal title") || fields.get("出版物标题") || fields.get("期刊名");
    const header = document.querySelector(".titleAuthorETC #lateralSearch, #authordiv .pub-tooltip-trigger, #authordiv .publication-title");
    const source = header || title?.querySelector("a[href]") || title;
    const venue = meta(document.head, journalMetadata) || proquestTitle(venueOf(title || header));
    const issn = CCJcr.clean(fields.get("issn")?.textContent || fields.get("eissn")?.textContent)
      .match(/\b\d{4}-?\d{3}[\dX]\b/i)?.[0];
    detailVenue(result, source, document.querySelector("#docTitle, h1.document-title, main h1"), venue, issn);
  }

  function scopus(result, mirrorKind) {
    const title = CCSitePage.scopusSourceHeading();
    if (title) {
      const scope = title.parentElement;
      const type = scope.textContent.match(/(?:来源出版物类型|來源出版物類型|source type)\s*[:：]\s*([^\n]+)/i)?.[1];
      if (nonJournalSource(type)) return;
      const ids = [...labelledIssns([scope, ...scope.querySelectorAll("li, dd, p")])];
      if (!ids.length) ids.push(...labelledIssns([scope.parentElement]));
      add(result, title.closest("a") || title, venueOf(title), ids);
      return;
    }
    const sourceLink = "a[href*='/sourceid/'], a[href*='sourceId=']";
    const isDetail = mirrorKind ? mirrorKind === "detail" : /^\/(?:pages\/publications\/|record\/)/i.test(location.pathname);
    // ARTi SciPeek identifies Scopus result sources by the document-source
    // component and its sourceid link. The local directory uses journal names or ISSNs.
    const sources = "[data-component='document-source'], [data-testid='publication-source-title'], [data-testid='document-source']";
    if (isDetail) {
      const documentType = document.querySelector("[data-testid='publication-document-type']");
      if (nonJournalSource(documentType?.textContent) || meta(document.head, ["citation_book_title"])) return;
      const container = document.querySelector(sources);
      const source = container?.querySelector(sourceLink) || container || document.querySelector(sourceLink);
      const heading = document.querySelector("[data-testid='publication-title'], main h1, h1");
      detailVenue(result, source, heading, undefined, issnOf(source, container));
      return;
    }
    if (!mirrorKind && !/^\/(?:pages\/(?:search|author)|results)[/.]/i.test(location.pathname)) return;
    for (const container of document.querySelectorAll(sources)) {
      const row = container.closest("tr, [data-testid='search-result-item']") || container;
      if (nonJournalSource(row.querySelector("[data-testid='document-type']")?.textContent)) continue;
      const link = container.matches(sourceLink) ? container : container.querySelector(sourceLink);
      const source = link || (container.matches("[data-journal-title], [data-testid='publication-source-title']") || mirrorKind ? container : null);
      if (!source) continue;
      add(result, source.closest("a, button") || source, venueOf(source), issnOf(source, row), true);
    }
  }

  function jstor(result, mirrorKind) {
    if (mirrorKind ? mirrorKind === "results" : /^\/action\/.*Search/i.test(location.pathname)) {
      for (const source of document.querySelectorAll("[data-qa='result-publication'], [data-testid='result-publication'], .search-result .publication-title, .search-result .journal-title")) {
        const row = source.closest("article, .search-result, [data-testid='result-item']");
        if (nonJournalSource(row?.getAttribute("data-source-type"))) continue;
        add(result, source.closest("a, button") || source, venueOf(source), issnOf(source, row), true);
      }
    }
    if ((mirrorKind ? mirrorKind !== "detail" : !/^\/stable\//.test(location.pathname)) || meta(document.head, ["citation_book_title"])) return;
    const source = document.querySelector("a[href*='/journal/'], [data-qa='journal-title'], .publication-title, .journal-title");
    detailVenue(result, source, document.querySelector("main h1, article h1"));
  }

  function semanticScholar(result, mirrorKind) {
    const venues = ".cl-paper-venue, [data-test-id='paper-venue'], [data-testid='paper-venue'], [data-selenium-selector='paper-venue'], [data-selenium-selector='publication-venue']";
    const venueLinks = "a[href^='/venue/'], a[href*='/search?'][href*='venue='], a[href*='/search?'][href*='venue%5B']";
    const paperCard = ".cl-paper-row, .cl-paper-card, [data-test-id='paper-card'], [data-selenium-selector='search-result']";
    if (mirrorKind ? mirrorKind === "detail" : /^\/paper\/.+/i.test(location.pathname)) {
      const heading = document.querySelector("h1[data-selenium-selector='paper-title'], h1.paper-detail-title, main h1, h1");
      if (heading) {
        const explicit = document.querySelector(".paper-detail-header [data-venue], .paper-meta [data-journal-title]");
        const source = explicit || [...document.querySelectorAll(`${venues}, ${venueLinks}`)]
          .find(line => !line.closest(paperCard));
        detailVenue(result, source?.closest(venues) || source, heading);
      }
    }
    visibleVenues(result, venues);
    for (const card of document.querySelectorAll(paperCard)) {
      if (card.querySelector(venues)) continue;
      const source = card.querySelector(venueLinks);
      add(result, source, venueOf(source), issnOf(source, card));
    }
  }

  function visibleVenues(result, selector) {
    for (const line of document.querySelectorAll(selector)) {
      if (line.closest(".cc-journal-labels")) continue;
      const entry = line.closest("app-record, article, .cl-paper-row, .cl-paper-card, xpl-results-item, li.entry")
        || line.closest("[data-issn], [data-test-id='paper-card'], [data-testid='paper-card']");
      const explicitVenue = line.getAttribute("data-venue") || line.getAttribute("data-journal-title");
      const text = Array.from(line.childNodes).filter(node => !node.matches?.("mat-icon, [aria-hidden='true'], .cdk-visually-hidden"))
        .map(node => node.textContent).join("");
      const anchor = line.closest("a, button") || line;
      add(result, anchor, explicitVenue || publishedVenue(text), issnOf(line, entry) || issnOf(anchor, entry));
    }
  }

  function ieee(result, mirrorKind) {
    for (const item of document.querySelectorAll("xpl-results-item, .List-results-items, .result-item, xpl-document-details")) {
      const source = item.querySelector(".publication-title, [data-testid='publication-title']")
        || item.querySelector(".publisher-info-container a[href*='/xpl/'], .description a[href*='/xpl/'], a[href*='/xpl/RecentIssue.jsp']");
      const metaVenue = meta(item, ["citation_journal_title", "prism.publicationName"]);
      add(result, source, metaVenue || publishedVenue(source?.textContent), issnOf(source, item));
    }
    if (!mirrorKind && !/^\/document\/\d+(?:\/|$)/.test(location.pathname)) return;
    const venue = meta(document, ["citation_journal_title", "prism.publicationName"]);
    if (!venue) return;
    const anchor = document.querySelector("xpl-document-details .publication-title, a[href*='/xpl/RecentIssue.jsp']")
      || document.querySelector("h1");
    add(result, anchor, venue, issnOf(anchor, document));
  }

  // WoS prints the journal name as a link on every result card and repeats it in
  // the "Source" grid and the "Journal information" panel of a full record.
  const wosJcrLink = '[data-ta="jcr-link"], [data-ta="jcr-link-menu"], [data-ta="jcr-link-preview"]';

  function wosIssn(root) {
    for (const node of root?.querySelectorAll?.('[data-ta*="ISSN"], [data-ta*="issn"], .summary-source-issn') ?? []) {
      const match = CCJcr.clean(node.textContent).match(/(\d{4})[-\s]?(\d{3}[\dXx])/);
      if (match) return match[1] + match[2];
    }
    const match = CCJcr.clean(root?.textContent).match(/\be?ISSN\s*[:：]?\s*(\d{4})[-\s]?(\d{3}[\dXx])/iu);
    return match ? match[1] + match[2] : "";
  }

  // WoS decorates the source line with icons and screen-reader text.
  function wosText(node) {
    const copy = node.cloneNode(true);
    copy.querySelectorAll('mat-icon, [aria-hidden="true"], .cdk-visually-hidden').forEach(child => child.remove());
    return copy.textContent;
  }

  // Anchor custom partitions after the WoS JCR and impact factor badges.
  function wosAnchor(line, root) {
    const native = root.querySelector(".wos-enhancer-journal-badges");
    return native && native.parentElement === line.parentElement ? native : line;
  }

  function wosPublicationEnd(source) {
    const journal = source.closest(".jcr-and-pub-info-section > *");
    const pages = journal?.nextElementSibling;
    return pages?.matches("span:not(.cc-journal-labels, .wos-enhancer-journal-badges, .cc-article-shortcuts)") ? pages : journal;
  }

  // WoS has its own JCR data, so the local JCR dataset is not shown there;
  // only custom journal partitions are appended next to the native label.
  function wos(result) {
    for (const card of document.querySelectorAll("app-record")) {
      const line = card.querySelector(".summary-source-title-link")
        ?? card.querySelector(".summary-source-title a[href]")
        ?? card.querySelector(".summary-source-title, .jcr-and-pub-info-section .summary-source-title");
      if (!line || line.closest(".cc-journal-labels")) continue;
      const publicationEnd = wosPublicationEnd(line);
      const row = publicationEnd?.nextElementSibling;
      const native = row?.matches(".wos-enhancer-result-badges") ? row.firstElementChild : null;
      const anchor = native ?? publicationEnd ?? wosAnchor(line, card);
      add(result, anchor,
        line.getAttribute("data-journal-title") || line.getAttribute("aria-label") || wosText(line),
        issnOf(line, card) || wosIssn(card), !publicationEnd || Boolean(native));
      const entry = result.get(anchor);
      if (entry) entry.hideJcr = true;
    }

    for (const line of document.querySelectorAll(".source-title-display")) {
      const name = [...line.querySelectorAll("a[href]")].find(link => !link.matches(wosJcrLink));
      if (!name || !CCJcr.clean(wosText(name))) continue;
      const anchor = wosAnchor(name, line);
      add(result, anchor, wosText(name), issnOf(name, line) || wosIssn(line), true);
      const entry = result.get(anchor);
      if (entry) entry.hideJcr = true;
    }
  }

  // Publisher article pages (Springer, Nature, Wiley, ACS, RSC, T&F, MDPI, IOP,
  // SAGE, Oxford Academic, Frontiers, AAAS, AIP, APS, Cambridge, De Gruyter,
  // PLOS, Cell Press) publish the same Highwire citation_* / PRISM tags their
  // Google Scholar record is built from, so one adapter covers every host
  // instead of a selector set per publisher.
  const publisherTitles = [...journalMetadata, "dc.source", "dc.source.title", "dcterms.source"];

  let publisherCache = { key: "", node: null };

  function publisherNodes(scope, venue) {
    const target = CCJcr.journalKey(venue);
    if (!target) return [];
    const limit = venue.length * 1.6 + 10;
    const nodes = [];
    for (const node of scope.querySelectorAll("a, b, cite, div, em, h2, h3, i, p, span, strong")) {
      if (node.closest(".cc-journal-labels")) continue;
      const text = node.textContent;
      if (!text || text.length > limit || CCJcr.journalKey(text) !== target) continue;
      if (!node.getClientRects().length) continue;
      nodes.push(node);
      if (nodes.length >= 40) break;
    }
    // Keep the innermost match so the pills follow the journal name itself.
    return nodes.filter(node => !nodes.some(other => other !== node && node.contains(other)));
  }

  function publisherAnchor(venue, heading) {
    if (!venue) return heading;
    const scope = heading?.closest("article, main, [role='main'], .article, .article-header") || document.body;
    const nodes = publisherNodes(scope, venue);
    if (!nodes.length) return heading;
    if (!heading) return nodes[0];
    // Prefer the journal name only when it sits just above the title ("Nature ·
    // Article"). Otherwise fall back to the title itself, never to an unrelated
    // later match (a lazily loaded "journal info" card), so the pill stays put
    // no matter how the reader scrolls or how the page streams content in.
    const preceding = nodes.filter(node => heading.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING);
    return preceding.at(-1) ?? heading;
  }

  function publisher(result, custom = false) {
    if (meta(document.head, ["citation_book_title", "citation_conference_title", "citation_dissertation_institution"])) return;
    const heading = (custom && document.querySelector("article h1, main h1, [role='main'] h1"))
      || document.querySelector("h1");
    const masthead = custom ? publisherMasthead() : null;
    const venue = meta(document.head, publisherTitles) || (custom ? headingVenue(masthead) : "");
    const issn = custom ? customIssns(masthead, heading) : issnOf(null, document.head);
    if (/(^|\.)tandfonline\.com$/i.test(name) && route.startsWith("/doi/")) {
      const title = document.querySelector(".title-container > .journal-heading");
      if (title) {
        const subtitle = title.parentElement.querySelector(":scope > .subtitle");
        const journal = CCJcr.clean((title.querySelector("a") || title).textContent);
        // T&F may append the separately displayed subtitle to citation_journal_title.
        const anchor = subtitle || title;
        add(result, anchor, journal || venue, issn);
        if (result.has(anchor)) return;
      }
    }
    if (!venue && !(custom ? issn.length : issn)) return;
    // Exclude the fragment: T&F and friends rewrite the hash as the reader
    // jumps between sections, and a hash-only change must not re-anchor the
    // pill away from the title it was first placed under.
    const key = location.href.split("#")[0] + "|" + venue;
    let anchor = publisherCache.node;
    if (publisherCache.key !== key || !anchor?.isConnected) {
      anchor = masthead && CCJcr.journalKey(masthead.textContent) === CCJcr.journalKey(venue)
        ? masthead.closest("a") || masthead : publisherAnchor(venue, heading);
      publisherCache = { key, node: anchor };
    }
    if (!anchor) return;
    add(result, anchor, venue, issn, anchor.matches("a, b, cite, em, i, small, span, strong"));
  }

  function references(result, scienceDirect = name.endsWith("sciencedirect.com")) {
    for (const { source, links } of globalThis.CCTandFReferences?.find() ?? []) {
      const journal = candidate(source?.textContent, source?.dataset.issn);
      if (links && journal) result.set(links, { ...journal, before: true });
    }
    for (const { citation, venue } of globalThis.CCSpringerReferences?.find() ?? []) {
      add(result, citation, venue, "");
    }
    if (!scienceDirect) return;
    for (const host of document.querySelectorAll(".reference .host, .references .host")) {
      // The journal can span multiple text fragments before the volume and year.
      const venue = /^(.+?),\s*\d+\s*(?:\(\d+\))?\s*\(\d{4}\)/.exec(CCJcr.clean(host.textContent))?.[1];
      const node = host.firstChild;
      if (!venue || node?.nodeType !== Node.TEXT_NODE) continue;
      const head = CCJcr.journalKey(node.nodeValue);
      if (!head || !CCJcr.journalKey(venue).startsWith(head)) continue;
      // Add the badge beside the host so React can update its own text nodes
      // when the native reference panel switches to another citation.
      add(result, host, venue, "", true);
    }
  }

  // Journal home pages ("/journal/assessing-writing", "/journals/ulri20") show
  // the journal itself, so they carry none of the article metadata above. The
  // masthead names the journal; the ISSN sits in the URL on some hosts and in
  // an "ISSN 0000-0000" label on the others.
  const articlePath = /\/(?:article|articles|articlelanding|article-abstract|abstract|abs|doi|epdf|pdf|full|fulltext|document|record|chapter|epub)\b/iu;
  const pageNoise = /^(?:aaas|about|all journals?|browse|by subject|cell press|de gruyter(?: brill)?|elsevier|frontiers|home|homepage|ieee xplore|iop(?:science)?|journal|journal home|journal homepage|journals|mdpi|nature portfolio|oxford academic|plos|rsc publishing|sage journals|sciencedirect|search|springer(?:link)?|taylor & francis(?: online)?|wiley online library)$/iu;
  let ldCache = { href: "", nodes: [] };

  function jsonLdNodes() {
    if (ldCache.href === location.href) return ldCache.nodes;
    const nodes = [];
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      let data;
      try {
        data = JSON.parse(script.textContent);
      } catch {
        continue;
      }
      const queue = Array.isArray(data) ? [...data] : [data];
      for (let i = 0; i < queue.length && i < 300; i++) {
        const node = queue[i];
        if (!node || typeof node !== "object") continue;
        if (Array.isArray(node["@graph"])) queue.push(...node["@graph"]);
        nodes.push(node);
      }
    }
    // A host that loads its JSON-LD late must be scanned again next time.
    if (nodes.length) ldCache = { href: location.href, nodes };
    return nodes;
  }

  function jsonLdJournal() {
    let spare = null;
    for (const node of jsonLdNodes()) {
      const name = CCJcr.clean(node.name);
      if (!name || name.length > 256) continue;
      const issns = [node.issn, node.issnL, node.pissn, node.eissn].flat()
        .map(value => CCJcr.issnKey(value)).filter(Boolean);
      if (!spare && issns.length) spare = { name, issns };
      const types = (Array.isArray(node["@type"]) ? node["@type"] : [node["@type"]])
        .map(value => String(value ?? "").toLowerCase());
      if (types.includes("periodical")) return { name, issns };
    }
    return spare;
  }

  // The masthead links back to the current journal page and its text is the
  // journal name, even when the heading is only the "Journal" eyebrow.
  function selfLink() {
    const page = location.pathname.replace(/\/+$/u, "");
    if (!page) return null;
    let scanned = 0;
    for (const link of document.querySelectorAll("a[href]")) {
      if (++scanned > 900) break;
      let url;
      try {
        url = new URL(link.getAttribute("href"), location.href);
      } catch {
        continue;
      }
      if (url.hostname !== location.hostname || url.pathname.replace(/\/+$/u, "") !== page) continue;
      const text = CCJcr.clean(link.textContent);
      if (text.length < 2 || text.length > 256 || /…|\.{3}/u.test(text) || pageNoise.test(text)) continue;
      return link;
    }
    return null;
  }

  function headingVenue(heading) {
    if (!heading) return "";
    const copy = heading.cloneNode(true);
    copy.querySelectorAll("svg, img, script, style, .cc-journal-labels").forEach(node => node.remove());
    const text = CCJcr.clean(copy.textContent);
    return text.length >= 2 && text.length <= 256 && !pageNoise.test(text) ? text : "";
  }

  function titleVenue() {
    const parts = CCJcr.clean(document.title).split(/\s*[|｜·•»–—]\s*|\s+-\s+/u);
    return parts.map(part => CCJcr.clean(part))
      .find(part => part.length >= 2 && part.length <= 256 && !pageNoise.test(part)) || "";
  }

  function urlIssn() {
    let text = location.pathname + location.search;
    try {
      text = decodeURIComponent(text);
    } catch {
      // Keep the raw URL when it holds an escaped sequence.
    }
    for (const match of text.matchAll(/(?:^|\D)(\d{4}-?\d{3}[\dXx])(?![\dXx])/gu)) {
      const key = CCJcr.issnKey(match[1]);
      if (key && validIssn(key)) return key;
    }
    return "";
  }

  function labelledIssn(scopes) {
    return labelledIssns(scopes).next().value || "";
  }

  function* labelledIssns(scopes) {
    const list = [...(scopes ?? [])].filter(Boolean);
    for (const scope of list) {
      for (const node of scope.querySelectorAll('[class*="issn" i], [id*="issn" i], [data-testid*="issn" i]')) {
        for (const match of CCJcr.clean(node.textContent).matchAll(/\b\d{4}-?\d{3}[\dXx]\b/gu)) {
          const key = CCJcr.issnKey(match[0]);
          if (key && validIssn(key)) yield key;
        }
      }
    }
    // The banner prints "ISSN: 0000-0000" / "Online ISSN" as plain text.
    for (const scope of list) {
      const text = CCJcr.clean(scope.textContent).slice(0, 4000);
      for (const match of text.matchAll(/\b(?:e-?issn|p-?issn|issn(?:-l)?)\b[^0-9]{0,24}(\d{4}-?\d{3}[\dXx])\b/giu)) {
        const key = CCJcr.issnKey(match[1]);
        if (key && validIssn(key)) yield key;
      }
    }
  }

  function publisherMasthead() {
    const banner = document.querySelector("#journal-title, .journal-title, .journal-name, .journal-title-link, .journal-header-title, [data-testid='journal-title']");
    if (headingVenue(banner)) return banner;
    // Silverchair journals link back to /<journal-code> in the masthead even
    // when the current page is an article, a volume/issue or an EarlyCite list.
    const base = location.pathname.split("/")[1];
    if (!base || /^(?:article|articles|journal|journals|doi|content|insight)$/i.test(base)) return null;
    return [...document.querySelectorAll("header a[href], [role='banner'] a[href], .journal-menu a[href], .journal-logo a[href], .journal-nav a[href]")]
      .find(link => link.origin === location.origin && link.pathname.replace(/\/+$/u, "") === "/" + base
        && headingVenue(link) && !/^journal home$/i.test(CCJcr.clean(link.textContent))) || null;
  }

  function customIssns(masthead, heading) {
    const fields = ["citation_issn", "citation_eissn", "prism.issn", "prism.eissn", "dc.source.issn", "dc.identifier.issn"];
    const selector = fields.map(field => `meta[name="${field}" i], meta[property="${field}" i]`).join(", ");
    const metadata = Array.from(document.head.querySelectorAll(selector), node =>
      node.content.match(/\b\d{4}-?\d{3}[\dXx]\b/gu) || []).flat().map(CCJcr.issnKey).filter(validIssn);
    const labelled = [
      masthead?.parentElement, heading?.closest("header, .article-header"),
      document.querySelector(".article-info, .article-metadata, .article-header, .journal-header"),
      ...document.querySelectorAll("footer, [role='contentinfo']"),
    ];
    const identifiers = [...metadata, ...labelledIssns(labelled)];
    if (!identifiers.length) identifiers.push(...labelledIssns([document.querySelector("main, [role='main']")]));
    return identifiers;
  }

  function journalPage(result, custom = false) {
    if (meta(document.head, ["citation_doi", "citation_pdf_url", "citation_book_title",
      "citation_conference_title", "citation_dissertation_institution"])) return;
    if (articlePath.test(location.pathname)) return;
    const heading = document.querySelector("main h1, article h1, [role='main'] h1, h1");
    const masthead = custom ? publisherMasthead() || selfLink() : selfLink();
    const journal = jsonLdJournal();
    const headerVenue = headingVenue(heading);
    const venue = journal?.name || meta(document.head, publisherTitles)
      || CCJcr.clean(masthead?.textContent)
      || (custom && /^(?:(?:volume|vol\.?|issue)\s+\d|early\s*cite)/i.test(headerVenue) ? "" : headerVenue)
      || (custom ? "" : titleVenue());
    const customIdentifiers = custom ? [...(journal?.issns ?? []), ...customIssns(masthead, heading)] : [];
    const issn = customIdentifiers.length ? customIdentifiers
      : journal?.issns[0] || issnOf(null, document.head) || urlIssn()
        || labelledIssn([document.querySelector("main, [role='main']"), document.querySelector("header"), document.body]);
    if (!venue && !issn.length) return;
    // Some mastheads wrap the <h1> in a link; keep the pills out of that link.
    const anchor = (custom && masthead?.closest("a")) || (custom && masthead)
      || heading?.closest?.("a") || heading || masthead
      || document.querySelector("main a[href], header a[href], h2, .journal-title");
    if (!anchor) return;
    add(result, anchor, venue, issn, anchor.matches("a, b, small, span, strong, em, i, cite"));
  }

  // The SAGE China mirror (cnpereading) prints no citation_* metadata: the
  // banner heading is the journal name and its DOIs start with the journal ISSN,
  // which stays readable even when the name is abbreviated.
  function sageMirror(result) {
    if (!/^\/(?:doi|abs)\//i.test(location.pathname)) return;
    const heading = document.querySelector(".article-banner__title, h1");
    const venue = CCJcr.clean(heading?.textContent);
    if (!venue || venue.length > 256) return;
    const doi = location.pathname.match(/\/doi\/(10\.\d{4,9}\/[^\s?#]+)/)?.[1]
      || document.querySelector("a[href*='doi.org/10.1177/']")?.href.match(/doi\.org\/(10\.\d{4,9}\/[^\s?#]+)/)?.[1]
      || "";
    const digits = doi.match(/^10\.(?:1080|1177)\/(\d{7}[\dx])/i)?.[1]?.toUpperCase() ?? "";
    add(result, heading.closest("a") ?? heading, venue, validIssn(digits) ? digits : "", false);
  }

  function findMirrorBylines(result) {
    const page = CCMirrorPage.current();
    if (!page) return result;
    const { site, kind } = page;
    if (page.custom) {
      if (page.fields) {
        const { venue, issn } = page.fields;
        const anchor = CCSitePage.publisherAnchor(page.selectors)
          || document.querySelector("article h1, main h1, h1");
        add(result, anchor, venue || meta(document.head, publisherTitles),
          issn || issnOf(null, document.head), anchor?.matches("a, b, cite, em, i, small, span, strong"));
        if (result.size) return result;
      }
      if (kind === "publication") journalPage(result, true);
      else if (kind === "detail") {
        if (page.journalSite === "publisher:journals.sagepub.com" && document.querySelector(".article-banner__title")) sageMirror(result);
        if (!result.size) publisher(result, true);
        if (page.journalSite === "publisher:sciencedirect.com") references(result, true);
      }
      return result;
    }
    const adapters = { ebsco, cnki, wos, pubmed, proquest, scopus, jstor, semantic: semanticScholar, ieee };
    if (site === "scholar" && kind === "detail") citations(result);
    else if (site === "scholar" || site === "labs") scholar(result, site === "labs");
    else if (Object.hasOwn(adapters, site)) adapters[site](result, kind);
    else if (site === "dblp") {
      visibleVenues(result, "cite > a[href*='/db/journals/'] [itemprop='name'], cite [itemprop='isPartOf'] [itemprop='name'], h1 [itemprop='name']");
    } else if (site === "connected") {
      visibleVenues(result, ".minilist-main-paper .paper-venue, .minilist-list-entry .paper-venue, [data-testid='paper-venue']");
    }
    if (!result.size && kind === "detail" && site !== "wos" && site !== "cnki") publisher(result);
    return result;
  }

  function scienceResults(result) {
    for (const link of document.querySelectorAll('a[href*="/science/journal/"]')) {
      if (!link.closest("header, nav, aside, footer") && link.closest("li, article, .result-item, #srp-results-list, .result-list")) {
        const id = link.href.match(/\/science\/journal\/(\d{7}[\dx])(?:[/?#]|$)/i)?.[1]?.toUpperCase();
        add(result, link, venueOf(link), id && validIssn(id) ? id : "", true);
      }
    }
    for (const row of document.querySelectorAll(CCSitePage.resultSelector())) {
      if (result.has(row.querySelector('a[href*="/science/journal/"]'))) continue;
      const source = row.querySelector('.subtype-srctitle-link, .srctitle, a[href*="/journal/"], [data-testid="publication-title"], .publication-title')
        || row.querySelector(".srctitle-date-fields > span:first-child, .srctitle-date-fields");
      const pii = row.querySelector('a[href*="/pii/"]')?.href.match(/\/pii\/S(\d{7}[\dx])/i)?.[1]?.toUpperCase();
      const anchor = source?.closest("a, button") || source || row.querySelector("h2");
      const venue = venueOf(source)?.split(/\s*[•·|]|\s*,?\s+(?:volume|issue|vol\.|available online)\s/iu)[0];
      add(result, anchor, venue, issnOf(source, row) || (pii && validIssn(pii) ? pii : ""), true);
    }
  }

  function ebsco(result) {
    const rows = CCSitePage.resultSelector();
    const selector = '[data-auto="publication-title"], [data-auto="source-title"], [data-auto="journal-title"], [class*="publication-title"], [class*="source-title"], .pubTitle, .publicationTitle, .citation-source, [data-auto="source"], [data-auto="result-item-source"], [class*="published-in"]';
    const records = new Set(rows ? document.querySelectorAll(rows) : [document]);
    if (rows) for (const title of document.querySelectorAll('a[href*="/details/"]')) {
      if (title.closest(rows)) continue;
      for (let parent = title.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        if (parent.querySelector("dl")) { records.add(parent); break; }
      }
    }
    for (const row of records) {
      const source = [...row.querySelectorAll("dt")].find(node => /^(?:in|published in|source|位于|来源)\s*[:：]?$/iu.test(node.textContent.trim()))
        || row.querySelector(selector) || [...row.querySelectorAll('dt, li, p, span, div, .record-subtitle, [class*="metadata"]')]
        .find(node => node.textContent.length < 400 && /^(?:published in|in|source|位于|出版物|来源|刊登于|收录于|出版于)\s*[:：]/iu.test(node.textContent.trim()));
      if (!source) continue;
      const line = source.matches("dt") || /[:：]\s*$/u.test(source.textContent) ? source.nextElementSibling || source : source;
      const venue = wosText(line).trim().replace(/^(?:published in|in|source|位于|出版物|来源|刊登于|收录于|出版于)\s*[:：]\s*/iu, "")
        .split(/\s*[;；•|]|\s*[,，.]\s*(?=(?:\d{1,2}[/.-])?(?:19|20)\d\d|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|spring|summer|fall|winter)\w*\s*\d|vol\.?\s*\d)|\s+(?:vol\.?|issue)\s*\d/iu)[0];
      const title = venue.replace(/\s*:\s*(?:the )?official journal of\b.*$/i, "")
        .replace(/\s*\((?:Wiley-Blackwell|Taylor & Francis|Elsevier)\)$/i, "").trim();
      // EBSCO uses the subtitle, while directories also index this serial under its bilingual title.
      const serial = /^Applied Psychology:\s*An International Review$/i.test(title) ? "0269994X" : "";
      add(result, line.closest("a, button") || line, title, issnOf(line, row) || serial, true);
    }
    if (!rows && !result.size) publisher(result);
  }

  function builtInBylines() {
    const result = new Map();
    if (globalThis.CCMirrorPage) return findMirrorBylines(result);
    if (globalThis.CCSitePage?.official(location) === "ebsco") {
      ebsco(result);
    } else if (/(^|\.)sciencedirect\.com$/i.test(name) && CCSitePage.resultSelector()) {
      scienceResults(result);
    } else if (isScholar) {
      if (isLabs || route === "/scholar") scholar(result);
      else if (isCitations) citations(result);
    } else if (isCnki) {
      cnki(result);
    } else if (isWos) {
      wos(result);
    } else if (name === "pubmed.ncbi.nlm.nih.gov") {
      pubmed(result);
    } else if (name === "proquest.com" || name.endsWith(".proquest.com")) {
      proquest(result);
    } else if (name === "scopus.com" || name.endsWith(".scopus.com")) {
      scopus(result);
    } else if (name === "www.jstor.org") {
      jstor(result);
    } else if (name === "www.semanticscholar.org" || name === "semanticscholar.org") {
      semanticScholar(result);
    } else if (name === "ieeexplore.ieee.org") {
      ieee(result);
      // Journal home pages (RecentIssue.jsp) list no articles to anchor to.
      if (!result.size) journalPage(result);
    } else if (name === "dblp.org" || name === "dblp.uni-trier.de" || /^dblp[2-9]\.uni-trier\.de$/.test(name) || name === "dblp.dagstuhl.de") {
      visibleVenues(result, "cite > a[href*='/db/journals/'] [itemprop='name'], cite [itemprop='isPartOf'] [itemprop='name'], h1 [itemprop='name']");
      if (location.pathname.startsWith("/db/journals/")) {
        const title = document.querySelector("#breadcrumbs a[href*='/db/journals/'] span, h1");
        add(result, title, title?.textContent, issnOf(title, document));
      }
    } else if (name === "www.connectedpapers.com") {
      visibleVenues(result, ".minilist-main-paper .paper-venue, .minilist-list-entry .paper-venue, .minilist-main-paper [data-venue], .minilist-list-entry [data-venue], [data-testid='paper-venue']");
    } else if (name === "sage.cnpereading.com") {
      sageMirror(result);
    } else if (globalThis.CCSitePage?.isEmeraldHost(name)) {
      const page = CCSitePage.detectEmerald();
      if (page?.kind === "detail") publisher(result, true);
      else if (page?.kind === "publication") journalPage(result, true);
    } else {
      publisher(result);
      references(result);
      // Journal home pages carry no article metadata; fall back to the masthead.
      if (!result.size) journalPage(result);
    }
    return result;
  }

  function findBylines(rule) {
    const result = builtInBylines();
    if (!rule?.enabled) return result;
    const rows = CCSitePage.resultSelector();
    const builtIn = new Map();
    if (rows) for (const node of result.keys()) builtIn.set(node.closest(rows), node);
    for (const { source, anchor, venue, issn } of CCSitePage.journalRegions(rule)) {
      // Move only the label corresponding to this source, leaving other results intact.
      const previous = source.closest("a, button") || source;
      const row = rows && source.closest(rows);
      const original = row && builtIn.get(row);
      const existing = result.get(previous) || result.get(anchor) || result.get(original);
      const entry = candidate(venue || existing?.venue, issn || (!venue && existing?.issn) || "");
      if (!entry) continue;
      if (original) result.delete(original);
      result.delete(previous);
      result.set(anchor, { ...existing, ...entry, inline: true });
    }
    return result;
  }

  return { findBylines, wosPublicationEnd };
})();
