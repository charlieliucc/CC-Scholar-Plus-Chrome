"use strict";

globalThis.CCSelectionSearch = (() => {
  const storageKey = "selectionSearchSettings";
  const origins = ["https://*/*", "http://*/*"];
  const labelLimit = 8;
  const customLimit = 12;
  const builtins = [
    { id: "copy", label: "复制" },
    { id: "excerpt", label: "摘录" },
    { id: "journal", label: "查期刊" },
    { id: "google", label: "谷歌", template: "https://www.google.com/search?q={query}" },
    { id: "scholar", label: "谷歌学术", template: "https://scholar.google.com/scholar?q={query}" },
    { id: "bing", label: "必应", template: "https://www.bing.com/search?q={query}" },
  ];
  const builtinIds = new Set(builtins.map(builtin => builtin.id));

  function customId() {
    const random = globalThis.crypto?.randomUUID?.();
    return "custom-" + (random ?? Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
  }

  // People paste links in every shape: with a scheme, protocol-relative, or just
  // a host. What gets stored is always an absolute http(s) URL, so a bare host
  // never resolves against the page the menu was opened on.
  function canonicalTemplate(value) {
    if (typeof value !== "string") return "";
    const text = value.trim();
    if (!text) return "";
    // "localhost:3000/x" is a host with a port, not a custom scheme.
    const hostPort = /^[\p{L}\d.-]+:\d+(?:[/?#]|$)/u.test(text);
    const withScheme = /^\/\//.test(text)
      ? "https:" + text
      : !hostPort && /^[a-z][a-z\d+.-]*:/i.test(text) ? text : "https://" + text;
    const parts = /^(https?:\/\/[^/?#\\]+)([/?#].*)$/i.exec(withScheme);
    if (!parts || parts[1].includes("{query}") || !parts[2].includes("{query}")) return "";
    const url = URL.parse(withScheme.replaceAll("{query}", "query"));
    if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) return "";
    if (url.hostname !== "localhost" && !/^[\p{L}\d-]+(?:\.[\p{L}\d-]+)+$/u.test(url.hostname)) return "";
    return withScheme;
  }

  function templateUrl(template) {
    const canonical = canonicalTemplate(template);
    return canonical ? URL.parse(canonical.replaceAll("{query}", "query")) : null;
  }

  function normalize(value) {
    const stored = value && typeof value === "object" ? value : {};
    const states = stored.builtins && typeof stored.builtins === "object" ? stored.builtins : {};
    const builtinStates = {};
    for (const { id } of builtins) builtinStates[id] = states[id] !== false;

    // Earlier versions stored a single custom engine in an object.
    let custom = stored.custom;
    if (custom && !Array.isArray(custom)) custom = custom.template ? [custom] : [];
    const taken = new Set(builtinIds);
    const list = (Array.isArray(custom) ? custom : []).flatMap(item => {
      const template = canonicalTemplate(item?.template);
      if (!template) return [];
      const label = typeof item?.label === "string" ? item.label.trim().slice(0, labelLimit) : "";
      // Items saved before reordering existed have no id yet.
      const saved = typeof item?.id === "string" ? item.id.trim() : "";
      const id = saved && !taken.has(saved) ? saved : customId();
      taken.add(id);
      return [{ id, label: label || "自定义", template }];
    }).slice(0, customLimit);

    // One order for the whole menu; unknown ids are dropped, new ones appended.
    const known = [...builtins.map(builtin => builtin.id), ...list.map(item => item.id)];
    const storedOrder = Array.isArray(stored.order) ? stored.order : [];
    const order = [];
    for (const id of storedOrder) {
      if (known.includes(id) && !order.includes(id)) order.push(id);
    }
    for (const id of known) {
      if (!order.includes(id)) order.push(id);
    }
    // Insert new built-ins near Copy without moving entries the user already arranged.
    for (const id of ["journal", "excerpt"]) {
      if (storedOrder.includes(id)) continue;
      order.splice(order.indexOf(id), 1);
      order.splice(order.indexOf("copy") + 1, 0, id);
    }

    return {
      enabled: stored.enabled === true,
      builtins: builtinStates,
      custom: list,
      order,
    };
  }

  function allItems(settings) {
    const custom = new Map(settings.custom.map(item => [item.id, item]));
    const items = [];
    for (const id of settings.order) {
      const builtin = builtins.find(entry => entry.id === id);
      if (builtin) items.push({ ...builtin, kind: "builtin" });
      else if (custom.has(id)) items.push({ ...custom.get(id), kind: "custom" });
    }
    return items;
  }

  function menuItems(settings) {
    return allItems(settings)
      .filter(item => item.kind !== "builtin" || settings.builtins[item.id] !== false)
      .map(({ id, label, template }) => ({ id, label, template }));
  }

  function urlFor(item, text) {
    return item.template.replaceAll("{query}", encodeURIComponent(text));
  }

  function displayHost(template) {
    return templateUrl(template)?.hostname ?? "";
  }

  // A selected line is usually the journal name alone, sometimes with an ISSN or
  // a trailing year; keep only the part the local directory can match.
  function journalQuery(text) {
    const edgePunctuation = /^[\p{P}\s]+|[\p{P}\s]+$/gu;
    const value = String(text ?? "").normalize("NFKC").replace(/\s+/gu, " ").replace(edgePunctuation, "");
    if (!value) return null;
    const issn = value.match(/^(?:e-?issn|issn)?\s*:?\s*(\d{4})[\p{Pd}\s]?(\d{3}[\dX])$/iu);
    if (issn) return { venue: "", issn: issn[1] + issn[2] };
    const venue = value
      .replace(/\s*\(\s*(?:Q[1-4]|(?:18|19|20)\d{2}|print|online|印刷版|电子版)\s*$/iu, "")
      .replace(/[,;]?\s*(?:18|19|20)\d{2}\b.*$/u, "")
      .replace(edgePunctuation, "");
    return venue ? { venue: venue.slice(0, 256), issn: "" } : null;
  }

  async function load() {
    const stored = await chrome.storage.local.get(storageKey);
    return normalize(stored[storageKey]);
  }

  function save(settings) {
    const normalized = normalize(settings);
    return chrome.storage.local.set({ [storageKey]: normalized }).then(() => normalized);
  }

  return {
    allItems, builtins, canonicalTemplate, customId, customLimit, displayHost, journalQuery, labelLimit, load, menuItems, normalize, origins, save, storageKey, templateUrl, urlFor,
  };
})();
