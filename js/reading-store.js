"use strict";

globalThis.CCReadingStore = (() => {
  const prefix = "reading:";
  const states = ["unread", "skimmed", "read"];
  const clean = (value, size) => typeof value === "string" ? value.trim().slice(0, size) : "";

  function webUrl(value) {
    value = clean(value, 12000);
    const url = value && URL.parse(value);
    return url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
  }

  function canonicalUrl(value) {
    const valid = webUrl(value);
    if (!valid) return "";
    const url = new URL(valid);
    const researchArticle = url.hostname === "x.cnki.net" && /^\/web\/kcms\/?$/i.test(url.pathname)
      && /^#\/article\?/i.test(url.hash);
    const articleId = researchArticle ? new URLSearchParams(url.hash.split("?")[1]).get("id") : "";
    url.hash = articleId ? "/article?" + new URLSearchParams({ id: articleId }) : "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_.+|gclid|fbclid|mc_cid|mc_eid)$/iu.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    return url.href;
  }

  function authorByline(authors) {
    if (authors.length <= 2) return authors.join("、");
    return authors[0] + " 等";
  }

  function paperFrom(input) {
    const title = clean(input?.title, 1000);
    const url = webUrl(input?.url);
    if (!title || !url) return null;
    const authors = Array.isArray(input.authors)
      ? [...new Set(input.authors.slice(0, 30).map(value => clean(value, 200)).filter(Boolean))]
      : [];
    const doi = CCArticleLinks.normalize(clean(input.doi, 1000));
    const year = clean(input.year, 4);
    return { title, url, authors, doi, year: /^(?:18|19|20)\d{2}$/u.test(year) ? year : "",
      venue: clean(input.venue, 256), abstract: clean(input.abstract, 6000) };
  }

  function validRecord(key, entry) {
    return Boolean(key.startsWith(prefix) && /^reading:[\da-f-]{36}$/i.test(key) && paperFrom(entry)
      && ["title", "doi", "year", "venue", "abstract", "url"].every(field => typeof entry[field] === "string")
      && Array.isArray(entry.authors) && entry.authors.every(value => typeof value === "string")
      && Array.isArray(entry.urls) && entry.urls.length > 0 && entry.urls.length <= 16 && entry.urls.every(webUrl)
      && states.includes(entry.state) && typeof entry.priority === "boolean"
      && typeof entry.project === "string" && entry.project.length <= 80
      && typeof entry.note === "string" && entry.note.length <= 1000
      && Number.isFinite(Date.parse(entry.createdAt)) && Number.isFinite(Date.parse(entry.updatedAt))
      && (entry.lastOpenedAt === undefined || Number.isFinite(Date.parse(entry.lastOpenedAt))));
  }

  async function list() {
    const storage = chrome.storage.local;
    const values = storage.getKeys ? await storage.get((await storage.getKeys()).filter(key => key.startsWith(prefix))) : await storage.get(null);
    return Object.entries(values).filter(([key, entry]) => validRecord(key, entry));
  }

  function find(entries, paper) {
    if (paper.doi) {
      const doi = paper.doi.toLowerCase();
      const known = entries.find(([, entry]) => entry.doi.toLowerCase() === doi);
      if (known) return known;
    }
    const url = canonicalUrl(paper.url);
    return entries.find(([, entry]) => (!paper.doi || !entry.doi)
      && entry.urls.some(value => canonicalUrl(value) === url));
  }

  function possibleDuplicate(entries, paper) {
    if (paper.doi || !paper.year || !paper.authors[0]) return false;
    const normalize = value => value.normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    return entries.some(([, entry]) => entry.year === paper.year && entry.authors[0]
      && normalize(entry.title) === normalize(paper.title) && normalize(entry.authors[0]) === normalize(paper.authors[0]));
  }

  // Called through the service worker's serialized storage queue.
  async function save(inputs, project = "") {
    const entries = await list();
    const changes = {};
    const now = new Date().toISOString();
    const results = [];
    for (const input of inputs) {
      const paper = paperFrom(input);
      if (!paper) {
        results.push({ ok: false });
        continue;
      }
      const known = find(entries, paper);
      if (known) {
        const [key, entry] = known;
        const canonical = canonicalUrl(paper.url);
        const urls = entry.urls.some(value => canonicalUrl(value) === canonical)
          ? entry.urls : [...entry.urls, paper.url].slice(0, 16);
        const updated = { ...entry, urls, doi: entry.doi || paper.doi, venue: entry.venue || paper.venue,
          year: entry.year || paper.year, authors: entry.authors.length ? entry.authors : paper.authors,
          abstract: entry.abstract || paper.abstract };
        if (urls !== entry.urls || ["doi", "venue", "year", "authors", "abstract"].some(field => updated[field] !== entry[field])) {
          known[1] = changes[key] = { ...updated, updatedAt: now };
        }
        results.push({ ok: true, key, added: false });
        continue;
      }
      const key = prefix + crypto.randomUUID();
      const duplicate = possibleDuplicate(entries, paper);
      changes[key] = { ...paper, urls: [paper.url], state: states[0], priority: false, project: clean(project, 80),
        note: "", createdAt: now, updatedAt: now };
      entries.push([key, changes[key]]);
      results.push({ ok: true, key, added: true, possibleDuplicate: duplicate });
    }
    if (Object.keys(changes).length) await chrome.storage.local.set(changes);
    return results;
  }

  async function update(key, patch) {
    const entry = (await chrome.storage.local.get(key))[key];
    if (!validRecord(key, entry)) return false;
    if (states.includes(patch.state)) entry.state = patch.state;
    if (typeof patch.project === "string") entry.project = clean(patch.project, 80);
    if (typeof patch.note === "string") entry.note = clean(patch.note, 1000);
    if (typeof patch.priority === "boolean") entry.priority = patch.priority;
    if (patch.opened === true) entry.lastOpenedAt = new Date().toISOString();
    entry.updatedAt = new Date().toISOString();
    await chrome.storage.local.set({ [key]: entry });
    return true;
  }

  async function remove(key) {
    const entry = (await chrome.storage.local.get(key))[key];
    if (!validRecord(key, entry)) return false;
    await chrome.storage.local.remove(key);
    return true;
  }

  return { prefix, states, paperFrom, webUrl, authorByline, validRecord, list, find, save, update, remove };
})();
