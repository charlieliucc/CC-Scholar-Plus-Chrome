"use strict";

globalThis.CCArticleMetadata = (() => {
  const { normalize, doiField, doiFromField, isVisible, excluded } = CCArticleLinks;
  const clean = (text, limit = 1000) => String(text ?? "").replace(/\s+/gu, " ").trim().slice(0, limit);
  const headings = "#screen-reader-main-title, #chTitle, #articleTitle, .article-title, .c-article-title, .wx-tit h1, #full-view-heading h1, [data-ta=FullRTa-title], article h1, main h1";
  const journalLinks = [
    "a[rel~=isPartOf]", "a[data-testid=journal-title]", "a.publication-title", "a.journal-title", "a#sourcelink",
    ".publication-title a", ".journal-title a", ".article-banner__title a", ".journal-header a", ".journal-header__title a",
    "a.publication-title-link", ".current-publication a", ".publication-links a", ".publication-title-link a",
    "a[href*='/journal/']", "a[href*='/journals/']", "a[href^='/loi/']", "a[href^='/home/']",
    ".source-title-display a", ".journal-actions-trigger",
  ].join(",");

  function metadata(names, limit) {
    for (const name of names) {
      const values = [...document.head.querySelectorAll(`meta[name="${name}" i], meta[property="${name}" i]`)]
        .map(node => clean(node.content, limit)).filter(Boolean);
      if (values.length) return [...new Set(values)];
    }
    return [];
  }

  function safeUrl(value) {
    value = clean(value, 4096);
    const url = value && URL.parse(value, location.href);
    return url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url : null;
  }

  function journalHome(venue, doi) {
    const current = new URL(location.href);
    const explicit = safeUrl(metadata(["citation_journal_url", "prism.publicationurl", "journal_url"], 4096)[0]);
    if (explicit && explicit.pathname !== current.pathname && !explicit.hostname.endsWith("doi.org")
      && !/\/(?:doi|article|articles|content)\//iu.test(explicit.pathname)) return explicit.href;
    if (!venue) return "";
    const key = value => clean(value).normalize("NFKC").toLocaleLowerCase().replace(/[\s\p{P}]+/gu, "");
    const titleKey = key(venue);
    const candidates = new Map();
    for (const link of document.querySelectorAll(journalLinks)) {
      if (link.closest("#references,#bibliography,.references,[role=doc-bibliography]")) continue;
      const label = clean(link.getAttribute("aria-label") || link.getAttribute("title") || link.textContent);
      if (key(label) !== titleKey && key(link.textContent) !== titleKey) continue;
      const url = safeUrl(link.getAttribute("href"));
      if (url?.origin !== current.origin || url.pathname === current.pathname
        || /\/(?:doi|article|articles|content|search|issue|issues)\//iu.test(url.pathname)
        || (doi && url.href.includes(doi))) continue;
      url.hash = "";
      candidates.set(url.pathname, url.href);
    }
    return candidates.size === 1 ? candidates.values().next().value : "";
  }

  function structuredArticle(title) {
    const articles = [];
    for (const script of document.head.querySelectorAll('script[type="application/ld+json"]')) {
      if (script.textContent.length > 150000) continue;
      let data;
      try { data = JSON.parse(script.textContent); } catch { continue; }
      for (const entity of [data].flat().flatMap(node => [node, node?.mainEntity, node?.["@graph"]].flat())) {
        if (![entity?.["@type"]].flat().some(type => /(?:^|\/)(?:ScholarlyArticle|MedicalScholarlyArticle)$/i.test(type))) continue;
        const headline = clean(entity.headline || entity.name);
        if (!headline || (title && headline.normalize("NFKC").toLowerCase() !== title.normalize("NFKC").toLowerCase())) continue;
        const doi = [entity.doi, entity.identifier, entity.sameAs, entity["@id"]].flat()
          .map(value => normalize(value?.value || value?.["@id"] || value)).find(Boolean);
        const authors = [entity.author].flat().map(value => clean(value?.name || value, 200))
          .filter(name => name && name !== "undefined" && name !== "[object Object]");
        const containers = [entity.isPartOf].flat();
        const journal = containers.flatMap(value => [value, value?.isPartOf, value?.isPartOf?.isPartOf])
          .find(value => /(?:^|\/)Periodical$/i.test(value?.["@type"] || ""));
        articles.push({ title: headline, doi, authors, venue: clean(journal?.name, 256), date: clean(entity.datePublished, 80) });
      }
    }
    return articles.length === 1 ? articles[0] : null;
  }

  function doiFromHeader(heading) {
    const head = heading?.closest("#full-view-heading,.article-header,.article-banner,.publicationContentHeader,[data-component='article-header'],header")
      ?? heading?.parentElement;
    const scoped = head && !head.matches("body,main,article") ? [...head.querySelectorAll(doiField)] : [];
    const scienceDirect = /\/science\/article\/(?:abs\/)?pii\//i.test(location.pathname)
      ? [...document.querySelectorAll(".ArticleIdentifierLinks .doi, .article-identifier-links .doi, #doi")]
      : [];
    const fields = [...scoped, ...scienceDirect].filter(node => !node.closest(excluded) && isVisible(node));
    const found = [...new Set(fields.map(doiFromField).map(doi => doi.toLowerCase()).filter(Boolean))];
    return found.length === 1 ? found[0] : "";
  }

  function read(site, kind, { fields = {}, includeMetrics = true, allowDeclaredPdf = false, epubDownload = false } = {}) {
    if (kind === "results" || kind === "publication"
      || /\/wos\/author\/record\//i.test(location.pathname)
      || /^(?:just a moment[.!…]*|client challenge|access denied|service unavailable|page not found)$/i.test(document.title.trim())) return null;
    const sage = CCSitePage.sageMirrorArticle();
    const cnki = site === "cnki" && kind === "detail" ? CCSitePage.cnkiArticlePage() : null;
    const headTitle = metadata(["citation_title", "dc.title", "prism.title"])[0];
    const heading = cnki?.heading || [...document.querySelectorAll(headings)].find(node => !node.closest(excluded) && isVisible(node));
    const visibleTitle = clean(heading?.textContent);
    const structured = structuredArticle(headTitle || visibleTitle);
    const title = fields.title || sage?.title || headTitle || cnki?.title || structured?.title || visibleTitle;
    const venue = fields.venue || sage?.venue || metadata(["citation_journal_title", "prism.publicationname"])[0]
      || cnki?.venue
      || clean(document.querySelector("#sourcelink, .source-title-display, .article-banner__title, #full-view-heading .journal-actions-trigger, .publication-title-link")?.textContent, 256)
      || structured?.venue;
    const issns = fields.issn ? [fields.issn] : [...new Set([...metadata(["citation_issn"], 48), ...metadata(["citation_eissn"], 48),
      ...metadata(["prism.issn"], 48), ...metadata(["prism.eissn"], 48)]
      .flatMap(text => text.match(/\b\d{4}-?\d{3}[\dX]\b/gi) || []))].slice(0, 8);
    const statedDoi = metadata(["citation_doi", "prism.doi", "dc.identifier.doi", "dc.identifier"], 999).map(normalize).find(Boolean);
    const doi = fields.doi || sage?.doi || statedDoi || structured?.doi || (kind === "detail" ? doiFromHeader(heading) : "");
    const preprintMetadata = allowDeclaredPdf && headTitle && (epubDownload || metadata(["citation_pdf_url", "citation_epub_url", "citation_isbn"], 4096).length)
      && metadata(["citation_author", "dc.creator", ...(allowDeclaredPdf ? ["citation_editor", "dc.contributor.editor"] : [])], 200).length
      && metadata(["citation_publication_date", "citation_date", "dc.date"], 80).length;
    // Even a recognized source can expose author pages, results and issue lists.
    // Require metadata or an article-specific heading with an identified venue.
    if (!title || (!sage && !cnki?.title && !headTitle && !structured && !(kind === "detail" && (venue || doi || (fields.title && issns.length)))) ||
      (!venue && !doi && !issns.length && !preprintMetadata && !["pubmed","wos","cnki","semantic","ieee","scopus","proquest"].includes(site))) return null;
    const byline = metadata(["citation_author", "dc.creator", ...(allowDeclaredPdf ? ["citation_editor", "dc.contributor.editor"] : [])], 200);
    if (!byline.length && cnki) {
      const group = cnki.authorGroup || document.querySelector("#authorpart, .wx-tit > h3.author");
      const names = group?.querySelectorAll("a, .author-item") ?? [];
      const authors = names.length ? names : group?.querySelectorAll(":scope > span") ?? [];
      const authorText = node => {
        if (node.matches(".author-item")) {
          return [...node.childNodes].filter(child => child.nodeType === Node.TEXT_NODE).map(child => child.textContent).join("");
        }
        if (!node.querySelector("sup")) return node.innerText;
        const copy = node.cloneNode(true);
        copy.querySelectorAll("sup").forEach(marker => marker.remove());
        return copy.textContent;
      };
      byline.push(...new Set([...authors].filter(isVisible).map(node => clean(authorText(node), 200)).filter(Boolean)));
    }
    const authors = fields.authors || (byline.length ? byline : sage?.authors?.length ? sage.authors : structured?.authors || []).slice(0, 30);
    const date = metadata(["citation_publication_date", "citation_date", "prism.publicationdate", "dc.date"], 80)[0] || structured?.date;
    const year = fields.year || date?.match(/\b(?:18|19|20)\d{2}\b/u)?.[0] || cnki?.issueYear || sage?.year || "";
    const abstract = metadata(["citation_abstract", "dc.description"], 6000)[0]
      || (cnki ? clean((cnki.summary || document.querySelector("#ChDivSummary, .abstract-text, #abstract_text:not(input)"))?.textContent, 6000)
        .replace(/^[\p{Co}\s]*(?:摘要|Abstract)\s*[:：]\s*/iu, "") : "")
      || clean(document.querySelector("#abstract .abstract-content, .abstractInFull, .abstractSection, .abstract p")?.textContent, 6000);
    return { title, authors, year, venue: clean(venue, 256), issns, doi: doi || "", journalUrl: sage?.journalUrl || safeUrl(cnki?.source?.href)?.href || journalHome(venue, doi),
      abstract, url: location.href, ...(includeMetrics && { metrics: CCArticleMetrics.read(site) }) };
  }

  return { read };
})();
