"use strict";

globalThis.CCArticleTab = (() => {
  const files = ["js/site-page.js", "js/article-links.js", "js/article-metrics.js", "js/article-metadata.js"];

  async function probe(tabId, expectedUrl, selected = "") {
    await chrome.scripting.executeScript({ target: { tabId }, files });
    const [probe] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (expected, choice) => {
        if (location.href !== expected) return null;
        const mirror = globalThis.CCMirrorPage;
        const current = mirror?.current?.();
        const inferred = CCSitePage.detectKnownMirror();
        const official = CCSitePage.official(location);
        const original = mirror?.originalSite?.() || (typeof choice === "string" ? choice : "") || inferred
          || CCSitePage.journalSite(location) || official;
        const match = choice?.type === "publisher" ? (current?.custom ? current : CCSitePage.detect(choice))
          : choice ? (mirror?.originalSite?.() === choice && current) || CCSitePage.detect(choice)
            : current || CCSitePage.detect(inferred)
              || (CCSitePage.publicationMetadata()?.automatic
                && CCSitePage.detect({ type: "publisher", enabled: true, paths: [] }));
        const fields = choice?.type === "publisher" && choice.enabled && official && choice.selectors
          && CCSitePage.journalRegions(choice).length ? CCSitePage.publisherValues(choice.selectors) : match?.fields;
        const article = choice === "journal" && !match && !CCSitePage.publicationMetadata() ? null
          : CCArticleMetadata.read(original, match?.kind, { fields });
        return match || article ? { ...match, site: match?.site || official || "journal",
          kind: article ? "detail" : match?.kind, publisher: match?.publisher || CCSitePage.publisherForUrl(location),
          journalStatus: mirror?.journalStatus?.(), original, article } : null;
      },
      args: [expectedUrl, selected],
    });
    return probe?.result ?? null;
  }

  async function nativeMetrics(tabId, expectedUrl, original) {
    const [probe] = await chrome.scripting.executeScript({
      target: { tabId },
      func: async (expected, source) => {
        if (location.href !== expected || !globalThis.CCArticleMetrics) return null;
        let metrics = CCArticleMetrics.read(source);
        const initialSize = metrics?.rows.length ?? 0;
        if (!CCArticleMetrics.open(source)) return metrics;
        for (let attempt = 0; attempt < 15 && location.href === expected; attempt++) {
          metrics = CCArticleMetrics.read(source);
          if ((metrics?.rows.length ?? 0) > initialSize) return metrics;
          await new Promise(resolve => setTimeout(resolve, 165));
        }
        return location.href === expected ? metrics : null;
      },
      args: [expectedUrl, original],
    });
    return probe?.result ?? null;
  }

  return { probe, nativeMetrics };
})();
