"use strict";

globalThis.CCTandFReferences = (() => {
  const journal = ".citation_source-journal";
  const openPopup = "#ref-overlay.active[data-ref-type='bibr']";
  const entries = ":is(ul, ol).references > li[id^='CIT'], " + openPopup + " #ref-overlay-in > .content";

  window.addEventListener("click", event => {
    const target = event.target;
    if (event.button !== 0 || !(target instanceof Element)
      || target.closest('#ref-overlay-in, [data-behaviour="toggle-ref"]')) return;

    const popup = document.querySelector(openPopup);
    if (!popup || (target.closest(".cc-label-bubble") && popup.querySelector("[data-bubble-open]"))) return;

    // Let the page handle the click first. If the citation is still open, use
    // its own close button so T&F also resets the trigger and restores focus.
    setTimeout(() => {
      if (popup.isConnected && popup.matches(openPopup)) {
        popup.querySelector('button[data-behaviour="close-ref"]')?.click();
      }
    }, 0);
  }, true);

  function find() {
    return Array.from(document.querySelectorAll(entries), entry => ({
      entry,
      source: entry.querySelector(journal),
      links: entry.querySelector(".extra-links"),
    }));
  }

  function doiOf({ entry, links }) {
    const { normalize, textMatches } = CCArticleLinks;
    const target = normalize(links?.querySelector(".getFTR[data-target]")?.dataset.target);
    if (target) return target;

    // T&F's linkout has both the citing article's `doi` and the cited item's
    // `doiOfLink`. Only the latter identifies this reference.
    const dois = new Map();
    for (const link of links?.querySelectorAll('a[href*="doiOfLink="]') ?? []) {
      const doi = normalize(URL.parse(link.href)?.searchParams.get("doiOfLink"));
      if (doi) dois.set(doi.toLowerCase(), doi);
    }
    if (!dois.size) {
      for (const { doi } of textMatches(entry.textContent)) dois.set(doi.toLowerCase(), doi);
    }
    return dois.size === 1 ? dois.values().next().value : "";
  }

  return { find, doiOf };
})();
