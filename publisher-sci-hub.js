(() => {
  "use strict";

  const { normalize, doiField, doiFromField, excluded, isVisible, visibleDoiLinks, shortcuts, afterBadges, place, observe } = CCArticleLinks;
  const enabled = {};
  const articleHeader = "header, .article-header, .article-banner, .article__header, #article-header, #articleHeader, .publicationContentHeader, .title-and-author, .article-info, #full-view-heading, [data-component='article-header']";
  const metadataLabel = /^\s*doi\s*[:：]/iu;
  const additionalPublishers = /(?:^|\.)(?:ieeexplore\.ieee\.org|pnas\.org|nejm\.org|bmj\.com|jamanetwork\.com|thelancet\.com|dl\.acm\.org|elifesciences\.org)$/i;
  const knownPublisher = CCSitePage.publisherForUrl(location) || additionalPublishers.test(location.hostname);
  const isSpringer = location.hostname === "link.springer.com";
  const isScienceDirect = /(?:^|\.)sciencedirect\.com$/i.test(location.hostname);
  const isPlos = location.hostname === "journals.plos.org";
  const isBmj = /(?:^|\.)bmj\.com$/i.test(location.hostname);
  const isSage = location.hostname === "sage.cnpereading.com" || location.hostname === "journals.sagepub.com";
  const titleSelector = "#screen-reader-main-title, h1.article-title, h1[data-article-title], h1.c-article-title, h1.publication-title, h1#articleTitle";
  const doiMetadata = ["citation_doi", "prism.doi", "dc.identifier.doi", "dc.identifier", "dc.relation.isversionof"];
  const articleType = /(?:^|\/)(?:ScholarlyArticle|MedicalScholarlyArticle|NewsArticle|Article)$/i;
  const articleRoute = /\/(?:articles?|article-abstract|articlelanding|abs|abstract|chapter|document|doi|epdf|epub|full|fullarticle|fulltext|pdf)\/(?!all(?:\/|$)|archive(?:\/|$)|latest(?:\/|$)|most-(?:read|cited)(?:\/|$))[^/]+/i;
  let row;
  let springerRow;
  const referenceRows = new WeakMap();
  const springerReferenceRows = new WeakMap();
  let pending;
  let ready = false;

  function metaDoi() {
    for (const field of doiMetadata) {
      for (const node of document.head.querySelectorAll(`meta[name="${field}" i], meta[property="${field}" i]`)) {
        const doi = normalize(node.content);
        if (doi) return doi;
      }
    }
    return "";
  }

  function structuredDoi() {
    const found = new Map();
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      let data;
      try { data = JSON.parse(script.textContent); } catch { continue; }
      const nodes = [data].flat().flatMap(node => [node, node?.mainEntity, node?.["@graph"]].flat());
      for (const node of nodes) {
        if (![node?.["@type"]].flat().some(type => articleType.test(type))) continue;
        for (const identifier of [node.doi, node.identifier, node["@id"], node.sameAs, node.url].flat()) {
          const doi = normalize(identifier?.value ?? identifier?.["@id"] ?? identifier);
          if (doi) found.set(doi.toLowerCase(), doi);
        }
      }
    }
    return found.size === 1 ? found.values().next().value : "";
  }

  function routeDoi(plos) {
    const embedded = location.pathname.match(/(?:^|\/)(10\.\d{4,9}(?:\/|%2f)[^?#]+)$/i)?.[1];
    try {
      return normalize(new URLSearchParams(location.search).get(plos ? "id" : "doi"))
        || normalize(decodeURIComponent(embedded || ""));
    } catch {
      return "";
    }
  }

  function headingForArticle() {
    const selectors = [titleSelector, "article h1, main h1, [role='main'] h1", "h1"];
    for (const selector of selectors) {
      const heading = [...document.querySelectorAll(selector)].find(isVisible);
      if (heading) return heading;
    }
    return null;
  }

  function currentDoi(heading, trusted) {
    const header = heading.closest(articleHeader) ?? heading.parentElement;
    const scopedHeader = header && !header.matches("body, article, main, [role='main']") ? header : null;
    const inMetadata = node => Boolean(node.closest(doiField) || scopedHeader?.contains(node)
      || node.closest(articleHeader) || metadataLabel.test(node.parentElement?.textContent));
    const links = visibleDoiLinks(document);
    const metadataLinks = links.filter(({ node }) => inMetadata(node));
    let doi = trusted;
    if (!doi) {
      const fields = [...document.querySelectorAll(doiField + ", p, dd")].filter(node =>
        (node.matches(doiField) || metadataLabel.test(node.textContent)) &&
        !node.closest(excluded) && isVisible(node));
      const fromFields = fields.map(doiFromField).filter(Boolean);
      const local = [...fromFields, ...metadataLinks.map(entry => entry.doi)];
      const unique = new Map(local.map(value => [value.toLowerCase(), value]));
      if (unique.size === 1) doi = unique.values().next().value;
    }
    if (!doi) return {};
    const matches = entry => entry.doi.toLowerCase() === doi.toLowerCase();
    const inline = (metadataLinks.find(matches) ?? links.find(matches))?.node;
    return { doi, inline };
  }

  function refreshArticle() {
    const { pathname } = location;
    // WoS result and author pages expose the DOI separately for each card.
    const wosResults = /^\/wos\/[^/]+\/(?:summary|author)\//i.test(pathname);
    const heading = (enabled.sciHub || enabled.doi) && !wosResults ? headingForArticle() : null;
    if (!heading) {
      row?.remove();
      row = null;
      springerRow?.remove();
      springerRow = null;
      return;
    }

    const originalSite = globalThis.CCMirrorPage?.originalSite?.();
    const scienceDirect = isScienceDirect || originalSite === "publisher:sciencedirect.com";
    const plos = isPlos || originalSite === "publisher:journals.plos.org";
    const sage = isSage || originalSite === "publisher:journals.sagepub.com";
    const doiInRoute = routeDoi(plos);
    const recognizedRoute = scienceDirect ? /^\/science\/article\/(?:abs\/)?pii\/[^/]+/i.test(pathname)
      : articleRoute.test(pathname) || (plos && /\/article$/i.test(pathname) && doiInRoute)
        || (isBmj && /^\/content\/\d+\//i.test(pathname)) || /^\/wos\/[^/]+\/full-record\//i.test(pathname);
    const metadata = metaDoi();
    const citationTitle = document.head.querySelector('meta[name="citation_title" i]')?.content;
    const structured = metadata || doiInRoute ? "" : structuredDoi();
    const trusted = metadata || doiInRoute || structured;
    const article = trusted || recognizedRoute || citationTitle || heading.closest("article")
      || heading.parentElement?.querySelector(`:scope > :is(${doiField})`);
    const { doi, inline } = article ? currentDoi(heading, trusted) : {};
    const journalHeading = sage && document.querySelector(".article-banner__title");
    const anchor = inline ?? afterBadges(journalHeading || heading);
    // Use a page URL fallback only when the page identifies itself as an article.
    const articleUrl = !scienceDirect && (citationTitle
      || (knownPublisher || originalSite?.startsWith("publisher:") || document.querySelector(".cc-journal-labels")) && recognizedRoute)
      ? location.href.split("#")[0] : "";
    const springer = isSpringer || originalSite === "publisher:link.springer.com";
    const saveArticle = springer && recognizedRoute && enabled.sciHub
      ? [...document.querySelectorAll("#save_article_form > button#save_article")].find(isVisible)
      : null;
    springerRow = place(springerRow, {
      anchor: saveArticle,
      inline: true,
      doi,
      articleUrl,
      enabled: { sciHub: enabled.sciHub, sciHubMirror: enabled.sciHubMirror },
    });
    row = place(row, { anchor, inline, doi, articleUrl, enabled: springerRow ? { doi: enabled.doi } : enabled });
  }

  function refreshReferences(adapter) {
    const active = new Set();
    for (const reference of adapter.find()) {
      const { links } = reference;
      if (!links) continue;
      // The popup can copy the bibliography HTML, including an existing shortcut.
      const previous = referenceRows.get(links);
      for (const copy of links.querySelectorAll(":scope > [data-cc-tandf-sci-hub]")) {
        if (copy !== previous) copy.remove();
      }
      const anchor = links.lastElementChild === previous ? previous.previousElementSibling : links.lastElementChild;
      const shortcut = place(previous, {
        anchor,
        inline: true,
        doi: enabled.sciHub ? adapter.doiOf(reference) : "",
        enabled: { sciHub: enabled.sciHub, sciHubMirror: enabled.sciHubMirror },
      });
      if (!shortcut) {
        referenceRows.delete(links);
        continue;
      }
      shortcut.dataset.ccTandfSciHub = "";
      referenceRows.set(links, shortcut);
      active.add(shortcut);
    }
    for (const shortcut of document.querySelectorAll("[data-cc-tandf-sci-hub]")) {
      if (!active.has(shortcut)) shortcut.remove();
    }
  }

  async function openReferenceWos(event, doi, title) {
    if (!event.isTrusted) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await chrome.runtime.sendMessage({ type: "springer-reference-wos-open", doi, title });
    } catch {
      // The tab can outlive a reloaded extension.
    } finally {
      button.disabled = false;
    }
  }

  function refreshSpringerReferences(adapter) {
    const active = new Set();
    for (const reference of adapter.find()) {
      const { citation, links, title } = reference;
      const doi = adapter.doiOf(reference);
      const row = place(springerReferenceRows.get(citation), {
        anchor: links ?? afterBadges(citation),
        before: Boolean(links),
        inline: true,
        inlineLayout: false,
        doi,
        enabled: { sciHub: enabled.sciHub, sciHubMirror: enabled.sciHubMirror },
        openWos: doi || title ? event => openReferenceWos(event, doi, title) : undefined,
      });
      if (!row) {
        springerReferenceRows.delete(citation);
        continue;
      }
      row.dataset.ccSpringerReference = "";
      if (links && !links.parentElement.matches(adapter.actions)) {
        const group = document.createElement("div");
        group.className = adapter.actions.slice(1);
        row.before(group);
        group.append(row, links);
      }
      springerReferenceRows.set(citation, row);
      active.add(row);
    }
    for (const row of document.querySelectorAll("[data-cc-springer-reference]")) {
      if (!active.has(row)) row.remove();
    }
    for (const group of document.querySelectorAll(adapter.actions)) {
      if (!group.querySelector("[data-cc-springer-reference]")) group.replaceWith(...group.childNodes);
    }
  }

  function refresh() {
    pending = undefined;
    if (!ready || !chrome.runtime?.id) return;
    CCDoiTextLinks.update(enabled.doi);
    refreshArticle();
    if (globalThis.CCTandFReferences) refreshReferences(CCTandFReferences);
    if (globalThis.CCSpringerReferences) refreshSpringerReferences(CCSpringerReferences);
  }

  function schedule() {
    if (pending === undefined) pending = setTimeout(refresh, 100);
  }

  function ownShortcut(node) {
    const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    return Boolean(element?.closest(shortcuts));
  }

  const observer = new MutationObserver(changes => {
    if (!enabled.doi && !enabled.sciHub && !globalThis.CCSpringerReferences) return;
    const pageChanges = changes.filter(change => !ownShortcut(change.target)
      && (change.type !== "childList" || [...change.addedNodes, ...change.removedNodes].some(node => !ownShortcut(node))));
    if (!pageChanges.length) return;
    if (enabled.doi) CCDoiTextLinks.collect(pageChanges);
    schedule();
  });
  const shortcutAttributes = ["content", "href", "data-doi", "hidden", "aria-hidden", "class", "style", "contenteditable"];
  if (globalThis.CCTandFReferences) shortcutAttributes.push("data-target", "data-ref-type");
  observer.observe(document.documentElement, {
    childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: shortcutAttributes,
  });
  window.navigation?.addEventListener("navigatesuccess", schedule);
  window.addEventListener("popstate", schedule);
  window.addEventListener("cc-mirror-updated", schedule);
  void observe((type, value) => {
    const needsScan = type === "doi" && value && !enabled.doi;
    enabled[type] = value;
    if (needsScan && document.body) CCDoiTextLinks.enqueue(document.body);
    if (ready) schedule();
  }).then(() => {
    ready = true;
    refresh();
  }).catch(() => {});
})();
