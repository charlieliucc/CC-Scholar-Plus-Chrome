"use strict";

// The lookup order follows OnlyCCFA's Crossref fallback. A title search also
// requires authorship, year and an unambiguous journal-article record.
globalThis.CCScholarCrossref = (() => {
  const endpoint = "https://api.crossref.org/works";
  const cache = new Map();
  const inFlight = new Map();
  let queue = Promise.resolve();
  let nextRequest = 0;
  let resumeAt = 0;

  function metadataText(value) {
    const entities = { amp: "&", apos: "'", quot: '"', lt: "<", gt: ">", nbsp: " ", ndash: "–", mdash: "—" };
    return typeof value === "string" ? CCJcr.clean(value.replace(/<[^>]+>/gu, "")
      .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/giu, (original, entity) => {
        if (!entity.startsWith("#")) return Object.hasOwn(entities, entity) ? entities[entity] : original;
        const point = /^#x/i.test(entity) ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
        return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : original;
      })) : "";
  }

  function paperFrom(input) {
    const doi = typeof input?.doi === "string" ? CCJcr.doiKey(input.doi) : "";
    if (doi) return { doi };
    if (typeof input?.title !== "string" || input.title.length > 512 || /(?:…|\.{3,})/u.test(input.title)
      || typeof input.author !== "string" || input.author.length > 120
      || typeof input.year !== "string" || !/^(?:18|19|20)\d{2}$/u.test(input.year)) return null;
    const title = CCJcr.clean(input.title);
    const author = CCJcr.journalKey(input.author);
    return title.length >= 8 && author ? { title, author, year: input.year } : null;
  }

  function referenceTitle(title, reference) {
    return CCJcr.journalKey(reference ? title.replace(/(?<=\p{L})[-‐‑]\s*(?=\p{L})/gu, "") : title);
  }

  function sameWork(item, paper) {
    if (paper.doi) return CCJcr.doiKey(item?.DOI) === paper.doi;
    if (!paper.reference && item?.type !== "journal-article") return false;
    const title = referenceTitle(metadataText(item.title?.[0]), paper.reference);
    const family = CCJcr.journalKey(metadataText(item.author?.[0]?.family));
    const authorMatches = family && (paper.author === family || paper.author.endsWith(" " + family));
    const years = [item.issued, item.published, item["published-online"], item["published-print"], item.posted];
    return title === referenceTitle(paper.title, paper.reference) && authorMatches
      && years.some(date => String(date?.["date-parts"]?.[0]?.[0]) === paper.year);
  }

  function workFrom(data, paper) {
    const items = paper.doi ? [data] : Array.isArray(data?.items) ? data.items : [];
    const verified = new Map();
    for (const item of items) {
      if (!sameWork(item, paper)) continue;
      const doi = CCJcr.doiKey(item.DOI);
      if (doi) verified.set(doi, item);
    }
    if (verified.size !== 1) return null;
    const item = verified.values().next().value;
    const count = item["is-referenced-by-count"];
    const citationCount = Number.isSafeInteger(count) && count >= 0 ? count : null;
    return { journal: journalFrom(item), citationCount, article: articleFrom(item),
      reference: paper.reference ? referenceFrom(item) : null };
  }

  function journalFrom(item) {
    if (item.type !== "journal-article") return null;
    const name = metadataText(item["container-title"]?.[0]);
    const venue = name.length <= 256 ? name : "";
    const issns = Array.isArray(item.ISSN) ? [...new Set(item.ISSN.map(CCJcr.issnKey).filter(Boolean))] : [];
    return venue || issns.length ? [venue, ...issns] : null;
  }

  function articleFrom(item) {
    const book = ["book", "edited-book", "monograph", "reference-book", "book-set"].includes(item?.type);
    if (!item || !book && !["journal-article", "proceedings-article", "book-chapter", "posted-content", "dissertation", "report"].includes(item.type)) return null;
    const year = [item.published, item.issued, item["published-print"], item["published-online"], item.posted]
      .map(date => String(date?.["date-parts"]?.[0]?.[0] ?? "")).find(value => /^(?:18|19|20)\d{2}$/u.test(value)) || "";
    const people = book && !item.author?.length ? item.editor : item.author;
    const authors = (Array.isArray(people) ? people : []).slice(0, 30).map(author => ({
      family: metadataText(author?.family), given: metadataText(author?.given), name: metadataText(author?.name),
    })).filter(author => author.family || author.given || author.name);
    return { title: metadataText(item.title?.[0]), authors, year, journal: metadataText(item["container-title"]?.[0]) };
  }

  function referenceFrom(item) {
    const licenses = Array.isArray(item.license) ? item.license : [];
    const versions = new Set(licenses.filter(license =>
      /^(?:https?:\/\/)?(?:www\.)?creativecommons\.org\/(?:licenses\/(?:by(?:-nc)?(?:-sa|-nd)?|nc|sa)\/|publicdomain\/zero\/)/iu.test(license.URL)
      && ["vor", "am"].includes(license["content-version"])
      && (license.start?.["date-time"] ? Date.parse(license.start["date-time"]) <= Date.now() : true))
      .map(license => license["content-version"]));
    const links = Array.isArray(item.link) ? item.link : [];
    const pdf = links.find(link => versions.has(link["content-version"]) && link["content-type"] === "application/pdf"
      && link["intended-application"] === "similarity-checking" && /^https:\/\//iu.test(link.URL)) ??
      links.find(link => versions.has(link["content-version"]) && link["content-type"] === "application/pdf"
        && link["intended-application"] !== "text-mining" && /^https:\/\//iu.test(link.URL));
    return { pdfUrl: pdf?.URL ?? "" };
  }

  async function request(paper) {
    const now = Date.now();
    if (now < resumeAt) throw new Error("Crossref is rate limited");
    if (now < nextRequest) await new Promise(resolve => setTimeout(resolve, nextRequest - now));
    // The public pool permits one concurrent request and one search per second.
    nextRequest = Date.now() + 1100;
    const url = new URL(paper.doi ? endpoint + "/" + encodeURIComponent(paper.doi) : endpoint);
    if (!paper.doi) {
      url.searchParams.set("query.title", paper.reference
        ? paper.title.replace(/(?<=\p{L})[-‐‑]\s+(?=\p{L})/gu, "") : paper.title);
      if (!paper.reference) url.searchParams.set("filter", "type:journal-article");
      url.searchParams.set("rows", "6");
      const fields = "DOI,type,title,author,issued,published,published-online,published-print,container-title,ISSN,is-referenced-by-count";
      url.searchParams.set("select", paper.reference ? fields + ",posted,license,link" : fields);
    }
    const response = await fetch(url, { credentials: "omit", redirect: "error", signal: AbortSignal.timeout(6500) });
    if (response.status === 429 || response.status === 503) {
      const retry = response.headers.get("Retry-After");
      const delay = retry && /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
      resumeAt = Date.now() + Math.max(30000, Number.isFinite(delay) ? delay : 0);
    }
    if (response.status === 404) return null;
    if (!response.ok) throw new Error("Crossref request failed");
    return workFrom((await response.json()).message, paper);
  }

  function lookupWork(paper) {
    if (!paper) return Promise.resolve(null);
    const id = paper.doi || JSON.stringify([CCJcr.journalKey(paper.title), paper.author, paper.year]);
    const key = paper.reference ? "reference:" + id : id;
    const previous = cache.get(key);
    if (previous?.expires > Date.now()) return Promise.resolve(previous.result);
    if (inFlight.has(key)) return inFlight.get(key);
    if (inFlight.size >= 24) return Promise.resolve({ unavailable: true });

    const pending = queue.then(() => request(paper)).then(result => {
      cache.delete(key);
      cache.set(key, { result, expires: Date.now() + (result ? 12 * 60 : 15) * 60 * 1000 });
      if (cache.size > 256) cache.delete(cache.keys().next().value);
      return result;
    }).catch(() => ({ unavailable: true })).finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
    queue = pending;
    return pending;
  }

  return {
    async reference(input) {
      const paper = paperFrom(input);
      return paper ? (await lookupWork({ ...paper, reference: true }))?.reference ?? null : null;
    },
    async lookup(input) {
      return (await lookupWork(paperFrom(input)))?.journal ?? null;
    },
    async article(input) {
      const paper = paperFrom(input);
      if (!paper?.doi) return null;
      return (await lookupWork(paper))?.article ?? null;
    },
    async citations(input) {
      const result = await lookupWork(paperFrom(input));
      return result?.unavailable ? { unavailable: true } : { count: result?.citationCount ?? null };
    },
  };
})();
