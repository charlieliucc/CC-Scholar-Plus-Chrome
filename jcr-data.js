"use strict";

globalThis.CCJcr = (() => {
  // Editions such as "SCIE, SSCI" describe one row that counts in both indexes.
  function editionGroups(subjects) {
    const groups = new Map();
    for (const [, edition, quartile] of subjects) {
      const names = String(edition ?? "").split(/[,;，；/]/u).map(clean).filter(Boolean);
      for (const name of names.length ? names : [""]) {
        if (!groups.has(name)) groups.set(name, new Set());
        if (quartile) groups.get(name).add(quartile);
      }
    }
    return [...groups].sort(([a], [b]) => a.localeCompare(b))
      .map(([edition, values]) => [edition, [...values].sort().join("/")].filter(Boolean).join(" "))
      .filter(Boolean);
  }

  const storageKey = "scholarJcrDataset";
  const jifStorageKey = "localJournalImpactFactors";
  const journalLock = "journal-data";
  const customKey = "customJournalDataset";
  const customListKey = "customJournalDirectories";
  function clean(value) {
    return String(value ?? "").replace(/\s+/gu, " ").trim();
  }

  function journalKey(value) {
    return clean(value).normalize("NFKD").toLowerCase()
      .replace(/\p{M}/gu, "").replace(/&/g, " and ").replace(/['’]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  }

  function issnKey(value) {
    const key = clean(value).replace(/[-\s]/g, "").toUpperCase();
    return /^\d{7}[\dX]$/.test(key) ? key : "";
  }

  function doiKey(value) {
    const key = clean(value).toLowerCase();
    return key.length <= 256 && /^10\.\d{4,9}\/[^\s<>"?#]+$/u.test(key) ? key : "";
  }

  function impactFactor(value) {
    const text = clean(value);
    return /^(?:<0\.1|\d+(?:\.\d+)?)$/.test(text) ? text : "";
  }

  function customLabelColor(value) {
    const color = clean(value);
    return /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : "";
  }

  function customName(filename) {
    return clean(filename).replace(/\.(?:xlsx|csv)$/i, "").trim() || "自定义期刊";
  }

  function customId() {
    const random = globalThis.crypto?.randomUUID?.();
    return "custom-" + (random ?? Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
  }

  // Several custom directories can be imported at once; the single dataset of
  // older versions is still readable until the settings page migrates it.
  function customDirectories(values) {
    const list = values?.[customListKey];
    const stored = Array.isArray(list) ? list : [];
    const directories = stored.filter(entry => Array.isArray(entry?.journals)).map(entry => ({
      id: String(entry.id ?? ""),
      name: clean(entry.name) || customName(entry.filename),
      filename: clean(entry.filename),
      updatedAt: clean(entry.updatedAt),
      ...(entry.version ? { version: clean(entry.version) } : {}),
      ...(entry.source ? { source: clean(entry.source) } : {}),
      journals: entry.journals,
    }));
    const legacy = values?.[customKey];
    if (!Array.isArray(list) && Array.isArray(legacy?.journals)) {
      directories.push({
        id: "custom-1",
        name: customName(legacy.filename),
        filename: clean(legacy.filename),
        updatedAt: "",
        ...(legacy.version ? { version: clean(legacy.version) } : {}),
        journals: legacy.journals,
      });
    }
    return directories;
  }

  function index(dataset) {
    const byName = new Map();
    const byIssn = new Map();
    const add = (map, key, journal) => {
      if (key) {
        if (!map.has(key)) map.set(key, new Set());
        map.get(key).add(journal);
      }
    };

    for (const journal of dataset?.journals ?? []) {
      const [name, issns] = journal;
      const key = journalKey(name);
      add(byName, key, journal);
      if (key.startsWith("the ")) add(byName, key.slice(4), journal);
      for (const issn of issns) add(byIssn, issn, journal);
    }

    const names = [...byName.keys()].sort();
    // Scholar abbreviates long names from the left, so suffixes are searchable too.
    const suffixes = names.map(name => [name.split("").reverse().join(""), name]).sort((a, b) => a[0] < b[0] ? -1 : 1);
    return { year: dataset?.year, byName, byIssn, names, suffixes };
  }

  function prefixMatch(indexed, prefix) {
    if (prefix.length < 12 || !prefix.includes(" ")) return null;
    let low = 0;
    let high = indexed.names.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (indexed.names[middle] < prefix) low = middle + 1;
      else high = middle;
    }

    let match = null;
    for (let i = low; indexed.names[i]?.startsWith(prefix); i++) {
      for (const journal of indexed.byName.get(indexed.names[i])) {
        if (match && match !== journal) return null;
        match = journal;
      }
    }
    return match;
  }

  function suffixMatch(indexed, suffix) {
    if (suffix.length < 12 || !suffix.includes(" ")) return null;
    const reversed = suffix.split("").reverse().join("");
    const entries = indexed.suffixes ?? [];
    let low = 0;
    let high = entries.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (entries[middle][0] < reversed) low = middle + 1;
      else high = middle;
    }

    let match = null;
    for (let i = low; entries[i]?.[0].startsWith(reversed); i++) {
      for (const journal of indexed.byName.get(entries[i][1])) {
        if (match && match !== journal) return null;
        match = journal;
      }
    }
    return match;
  }

  // Scholar also crops both sides ("… & Evaluation in Higher …"), so the
  // remaining middle fragment has to be found anywhere in a single name.
  function containsMatch(indexed, fragment) {
    if (fragment.length < 12 || !fragment.includes(" ")) return null;
    let match = null;
    for (const [name, journals] of indexed.byName) {
      if (!name.includes(fragment)) continue;
      for (const journal of journals) {
        if (match && match !== journal) return null;
        match = journal;
      }
    }
    return match;
  }

  function truncation(venue) {
    const text = String(venue ?? "");
    if (!/(?:…|\.{3,})/u.test(text)) return null;
    return {
      key: journalKey(text),
      head: /^\s*(?:…|\.{3,})/u.test(text),
      tail: /(?:…|\.{3,})\s*$/u.test(text),
    };
  }

  // Datasets drop or keep the leading article, so both forms point at one journal.
  function byName(indexed, key) {
    const entries = indexed.byName.get(key);
    if (entries?.size === 1) return [...entries][0];
    if (!key) return null;
    const alias = key.startsWith("the ") ? key.slice(4) : "the " + key;
    const aliases = indexed.byName.get(alias);
    return aliases?.size === 1 ? [...aliases][0] : null;
  }

  function matchCore(indexed, candidate, { allowTruncated = true } = {}) {
    const identifiers = [candidate.issn, ...(candidate.issns ?? [])].map(issnKey).filter(Boolean);
    if (identifiers.length) {
      let journal = null;
      for (const issn of identifiers) {
        const entries = indexed.byIssn.get(issn);
        if (!entries) continue;
        const entry = entries.values().next().value;
        if (entries.size !== 1 || (journal && journal !== entry)) return null;
        journal = entry;
      }
      if (journal) return { journal, method: "issn" };
      if (!candidate.venue) return null;
      const unique = byName(indexed, journalKey(candidate.venue));
      return unique?.[1].length === 0 ? { journal: unique, method: "title" } : null;
    }

    const key = journalKey(candidate.venue);
    if (!key) return null;
    const truncated = truncation(candidate.venue);
    if (truncated) {
      if (!allowTruncated) return null;
      // "… Evaluation in Higher Education" drops the head, "Proceedings of the …" the tail.
      const journal = truncated.head && truncated.tail ? containsMatch(indexed, key)
        : truncated.head ? suffixMatch(indexed, key) : prefixMatch(indexed, key);
      return journal ? { journal, method: "truncated" } : null;
    }
    const journal = byName(indexed, key);
    return journal ? { journal, method: "title" } : null;
  }

  function matchWithEvidence(indexed, candidate, options) {
    const direct = matchCore(indexed, candidate, options);
    if (direct || options?.hint === false) return direct;
    // SAGE and Taylor & Francis DOIs begin with the journal ISSN, which stays
    // readable even when the page abbreviates the journal name.
    const hint = issnKey(candidate.hint);
    if (!hint) return null;
    const entries = indexed.byIssn.get(hint);
    return entries?.size === 1 ? { journal: entries.values().next().value, method: "doi-issn" } : null;
  }

  function match(indexed, candidate, options) {
    return matchWithEvidence(indexed, candidate, options)?.journal ?? null;
  }

  const evidenceLabels = {
    issn: "ISSN 匹配",
    "doi-issn": "DOI 中的 ISSN 匹配",
    title: "刊名匹配",
    truncated: "截断刊名匹配",
    abbreviation: "PubMed 刊名缩写匹配",
    alias: "曾用名或别名匹配",
    crossref: "Crossref 补全刊名或 ISSN",
  };

  return {
    editionGroups, storageKey, jifStorageKey, journalLock, customKey, customListKey, clean, journalKey, issnKey, doiKey, impactFactor, customLabelColor,
    customName, customId, customDirectories, index, match, matchWithEvidence, evidenceLabels, truncation,
  };
})();
