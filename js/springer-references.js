"use strict";

if (location.hostname === "link.springer.com" && /^\/(?:article|chapter)\//.test(location.pathname)) {
  globalThis.CCSpringerReferences = (() => {
    const citations = [
      ".c-article-references > .c-article-references__item > .c-article-references__text",
      "#tabpanel-references .c-reading-companion__reference-item > .c-reading-companion__reference-citation",
    ].join(", ");
    const linkRows = ".c-article-references__links, .c-reading-companion__reference-links";
    const actions = ".cc-springer-reference-actions";

    function lookupParams(links) {
      for (const link of links?.querySelectorAll("a[href]") ?? []) {
        const url = URL.parse(link.href);
        if (url?.hostname === "scholar.google.com" && url.pathname === "/scholar_lookup") return url.searchParams;
      }
      return null;
    }

    function journalSource(citation) {
      // The journal and volume can be italicized together or separately.
      for (const source of citation.querySelectorAll(":scope > :is(i, em)")) {
        const text = source.textContent.trim();
        const combined = /^(.+),\s*\d+\s*$/.exec(text);
        if (combined) return { venue: combined[1].trim(), source };
        const next = source.nextSibling;
        if (next?.nodeType !== Node.TEXT_NODE || !/^\s*,/.test(next.textContent)) continue;
        if (/^\s*,\s*\d+\b/.test(next.textContent)
          || (next.textContent.trim() === "," && /^\d+$/.test(source.nextElementSibling?.textContent.trim()))) {
          return { venue: text, source };
        }
      }
      return {};
    }

    function titleBefore(citation, source) {
      if (!source) return "";
      const range = document.createRange();
      range.setStart(citation, 0);
      range.setEndBefore(source);
      return /\((?:18|19|20)\d{2}[a-z]?\)\.\s+(.+)\.$/i.exec(range.toString().replace(/\s+/g, " ").trim())?.[1] ?? "";
    }

    function find() {
      return Array.from(document.querySelectorAll(citations), citation => {
        const links = citation.parentElement.querySelector(
          `:scope > :is(${linkRows}), :scope > ${actions} > :is(${linkRows})`);
        const lookup = lookupParams(links);
        const { venue, source } = journalSource(citation);
        return {
          citation, links, lookup,
          venue: lookup?.get("journal") || venue,
          title: lookup?.get("title") || titleBefore(citation, source),
        };
      });
    }

    function doiOf({ citation, links, lookup }) {
      const { normalize, textMatches } = CCArticleLinks;
      const articleLink = links?.querySelector('a[data-track-action="article reference"]');
      const values = [articleLink?.dataset.doi, articleLink?.href, lookup?.get("doi")];
      for (const link of citation.querySelectorAll("a[href]")) values.push(link.href);
      const dois = new Map();
      for (const value of values) {
        const doi = normalize(value);
        if (doi) dois.set(doi.toLowerCase(), doi);
      }
      if (!dois.size) {
        for (const { doi } of textMatches(citation.textContent)) dois.set(doi.toLowerCase(), doi);
      }
      return dois.size === 1 ? dois.values().next().value : "";
    }

    return { find, doiOf, actions };
  })();
}
