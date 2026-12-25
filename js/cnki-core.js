/* Directory normalization and historical names adapted from cnki-core-journal-extension (MIT). */
"use strict";

globalThis.CCCnkiCore = (() => {
  const directories = {
    "cssci-source": { label: "CSSCI 来源", storageKey: "cnkiCssciSourceDirectory" },
    "cssci-extended": { label: "CSSCI 扩展", storageKey: "cnkiCssciExtendedDirectory" },
    pku: { label: "北大核心", storageKey: "cnkiPkuDirectory" },
  };
  const storageKeys = Object.values(directories).map(({ storageKey }) => storageKey);

  function key(value) {
    return String(value ?? "").normalize("NFKC").toLowerCase().replace(/[《》\s.·・‧:()]/gu, "");
  }

  function buildLookup(values) {
    const versions = {};
    const journals = new Map();
    for (const [type, { storageKey }] of Object.entries(directories)) {
      const directory = values[storageKey];
      if (!directory) continue;
      versions[type] = directory.version;
      for (const [name, aliases] of directory.journals) {
        const normalized = key(name);
        if (!journals.has(normalized)) journals.set(normalized, { name, types: [], aliases: new Set() });
        const entry = journals.get(normalized);
        entry.types.push(type);
        for (const alias of aliases) entry.aliases.add(alias);
      }
    }
    return {
      index: index([...journals.values()].map(({ name, types, aliases }) => [name, types, [...aliases]])),
      versions,
    };
  }

  function index(journals) {
    const exact = new Map();
    const otherNames = new Map();
    function add(map, name, journal) {
      const normalized = key(name);
      if (!normalized) return;
      if (!map.has(normalized)) map.set(normalized, new Set());
      map.get(normalized).add(journal);
    }

    for (const journal of journals) {
      const [name, , aliases] = journal;
      add(exact, name, journal);
      for (const alias of aliases) add(otherNames, alias, journal);

      const normalized = name.normalize("NFKC");
      const former = normalized.match(/\((?:原(?:刊名|名)?|曾用名|更名前)\s*[:：]\s*([^()]*(?:\([^()]*\)[^()]*)*)\)\s*$/u);
      if (former) {
        add(otherNames, normalized.slice(0, former.index), journal);
        for (const alias of former[1].split(/[;；、]/u)) add(otherNames, alias, journal);
      }
    }
    return { exact, otherNames };
  }

  function match(indexed, venue) {
    const name = key(venue);
    const entries = indexed.exact.get(name) || indexed.otherNames.get(name);
    return entries?.size === 1 ? entries.values().next().value : null;
  }

  return { directories, storageKeys, key, buildLookup, match };
})();
