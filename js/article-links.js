"use strict";

globalThis.CCArticleLinks ??= (() => {
  const keys = { doi: "showArticleDoi", sciHub: "showArticleSciHub" };
  const mirrorKey = "articleSciHubMirror";
  const customMirrorKey = "articleSciHubCustomMirror";
  const mirrors = Object.freeze(["https://sci-hub.su/", "https://sci-hub.box/", "https://sci-hub.ru/"]);
  const [defaultMirror] = mirrors;
  const settings = { ...keys, sciHubMirror: mirrorKey };
  const doiSelector = 'a:is([href^="https://doi.org/" i], [href^="https://dx.doi.org/" i], [href^="http://doi.org/" i], [href^="http://dx.doi.org/" i], [href^="//doi.org/" i], [href^="//dx.doi.org/" i])';
  const doiField = '.doi, #doi, [data-doi], [data-testid="doi" i], [data-ta$="-doi" i], .article-doi, .c-article-identifiers__doi, [itemprop="identifier"], [property="prism:doi"], p:has(> abbr[title="Digital Object Identifier" i])';
  const shortcuts = ".cc-article-shortcuts";
  const excluded = '#references, #bibliography, #ref-list, [role="doc-bibliography"], [role="doc-biblioentry"], .references, .reference, .ref-list, [id^="bibref" i], [data-title="references" i], [aria-labelledby*="references" i], nav, [role="navigation"]';
  const journalBadges = ".cc-journal-labels, .wos-enhancer-result-badges, .wos-enhancer-journal-badges";
  const resolver = /^(?:https?:\/\/)?(?:dx\.)?doi\.org\/([^?#]+)/i;
  const doiPattern = /^10\.\d{4,9}\/[^\s\u0000-\u001f\u007f]+$/i;
  const textPattern = /(?<![\p{L}\p{N}_/])(?:doi\s*[:：]\s*)?(?:(?:https?:\/\/)?(?:dx\.)?doi\.org\/)?10\.\d{4,9}\/(?:[^\s<>"`“”‘’\u0000-\u001f\u007f，。；：！？、（）【】《》])+/giu;

  function normalize(raw) {
    if (typeof raw !== "string") return "";
    let value = raw.trim().replace(/^doi\s*[:：]\s*/i, "");
    const match = resolver.exec(value);
    if (match) {
      try { value = decodeURIComponent(match[1]); } catch { return ""; }
    }
    return doiPattern.test(value) && !value.split("/").some(part => part === "." || part === "..") ? value : "";
  }

  function destination(doi, base = "https://doi.org/") {
    if (!doi) return "";
    try { return base + doi.split("/").map(encodeURIComponent).join("/"); } catch { return ""; }
  }

  function normalizeMirror(raw) {
    if (typeof raw !== "string") return null;
    const value = raw.trim();
    if (!value) return "";
    if (value.length > 2048 || !/^https?:\/\/[^/]/i.test(value) || /[\s\\?#]/u.test(value)) return null;
    const url = URL.parse(value);
    if (!url || !url.hostname || url.username || url.password) return null;
    url.pathname = url.pathname.replace(/\/+$/u, "") + "/";
    return url.href;
  }

  function trimPunctuation(value) {
    const pairs = { ")": "(", "]": "[", "}": "{" };
    while (value) {
      const tail = value.at(-1);
      if (/[.,;:!?]/u.test(tail)) {
        value = value.slice(0, -1);
      } else if (Object.hasOwn(pairs, tail) && value.split(tail).length > value.split(pairs[tail]).length) {
        value = value.slice(0, -1);
      } else break;
    }
    return value;
  }

  function textMatches(text) {
    if (!text.includes("10.")) return [];
    return Array.from(text.matchAll(textPattern), match => {
      const label = trimPunctuation(match[0]);
      return { start: match.index, end: match.index + label.length, label, doi: normalize(label) };
    }).filter(match => match.doi && destination(match.doi));
  }

  function isVisible(node) {
    return Boolean(node.getClientRects().length
      && !node.closest('[hidden], [aria-hidden="true"], .sr-only, .visually-hidden, .u-visually-hidden, .cdk-visually-hidden')
      && getComputedStyle(node).visibility === "visible"
      && (node.checkVisibility?.({ opacityProperty: true }) ?? true));
  }

  function visibleDoiLinks(scope) {
    return [...scope.querySelectorAll(`${doiSelector}, a[href]:is(${doiField}), :is(${doiField}) a[href]`)]
      .filter(node => !node.closest(shortcuts + ", " + excluded) && isVisible(node))
      .map(node => ({ node, doi: normalize(node.href) || normalize(node.textContent)
        || (/^doi:/i.test(node.textContent.trim()) ? doiFromField(node) : "") }))
      .filter(entry => entry.doi);
  }

  function doiFromField(field) {
    const explicit = normalize(field.getAttribute("data-doi"));
    if (explicit) return explicit;
    if (field.querySelector(shortcuts)) {
      field = field.cloneNode(true);
      for (const row of field.querySelectorAll(shortcuts)) row.remove();
    }
    const value = field.textContent.trim();
    const matches = textMatches(value);
    return matches.length === 1 ? matches[0].doi : normalize(value);
  }

  function afterBadges(element) {
    let anchor = element?.closest("a, button") ?? element;
    while (anchor?.nextElementSibling?.matches(journalBadges)) anchor = anchor.nextElementSibling;
    return anchor;
  }

  function observe(update, { includeCustomMirror = false } = {}) {
    const changed = new Set();
    const fields = includeCustomMirror ? { ...settings, sciHubCustomMirror: customMirrorKey } : settings;
    const read = (type, value) => Object.hasOwn(keys, type) ? value !== false : normalizeMirror(value) ?? "";
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      for (const [type, key] of Object.entries(fields)) {
        if (!Object.hasOwn(changes, key)) continue;
        changed.add(type);
        update(type, read(type, changes[key].newValue));
      }
    });
    return chrome.storage.local.get(Object.values(fields)).then(values => {
      for (const [type, key] of Object.entries(fields)) {
        if (!changed.has(type)) update(type, read(type, values[key]));
      }
    });
  }

  function createLink(className, text, description) {
    const link = document.createElement("a");
    link.className = className;
    link.textContent = text;
    link.setAttribute("aria-label", description);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return link;
  }

  function updateLink(row, className, href, text, description) {
    const previous = row.querySelector("." + className);
    if (!href) {
      previous?.remove();
      return null;
    }
    const link = previous ?? createLink(className, text, description);
    if (link.getAttribute("href") !== href) link.href = href;
    return link;
  }

  function place(row, { anchor, before, inline, inlineLayout = Boolean(inline), doi, articleUrl, enabled, openWos }) {
    const doiHref = enabled.doi && !inline && destination(doi);
    const sciHubBase = enabled.sciHubMirror || defaultMirror;
    const sciHubHref = enabled.sciHub && (destination(doi, sciHubBase) || (articleUrl && sciHubBase + articleUrl));
    if (!anchor || (!doiHref && !sciHubHref && !openWos)) {
      row?.remove();
      return null;
    }

    row ??= document.createElement("span");
    const className = inlineLayout ? "cc-article-shortcuts cc-article-shortcuts--inline" : "cc-article-shortcuts";
    if (row.className !== className) row.className = className;
    const chinese = /^zh\b/i.test(document.documentElement.lang || navigator.language);
    const doiLink = updateLink(row, "cc-article-doi", doiHref, "DOI ↗",
      chinese ? "在新标签页打开文章 DOI" : "Open article DOI in a new tab");
    const sciHubLink = updateLink(row, "cc-publisher-sci-hub", sciHubHref, "Sci-Hub ↗",
      chinese ? "在新标签页打开 Sci-Hub" : "Open article on Sci-Hub in a new tab");
    if (doiLink && row.firstElementChild !== doiLink) row.prepend(doiLink);
    if (sciHubLink && row.lastElementChild !== sciHubLink) row.append(sciHubLink);
    let wosButton = row.querySelector(".cc-reference-wos");
    if (openWos) {
      if (!wosButton) {
        wosButton = document.createElement("button");
        wosButton.type = "button";
        wosButton.className = "cc-reference-wos";
        wosButton.textContent = "WoS ↗";
        wosButton.setAttribute("aria-label", chinese ? "在 Web of Science 中检索此参考文献" : "Search Web of Science for this reference");
        row.prepend(wosButton);
      }
      wosButton.onclick = openWos;
    } else wosButton?.remove();
    if (before) {
      if (anchor.previousElementSibling !== row) anchor.before(row);
    } else if (anchor.nextElementSibling !== row) anchor.after(row);
    return row;
  }

  return { keys, mirrorKey, customMirrorKey, mirrors, defaultMirror, normalizeMirror, observe, normalize, destination, textMatches,
    doiField, doiFromField, excluded, isVisible, visibleDoiLinks, afterBadges, shortcuts, place, createLink };
})();
