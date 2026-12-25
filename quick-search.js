"use strict";

globalThis.CCQuickSearch = (() => {
  const storageKey = "quickSearchCommands";
  const labsModeKey = "scholarLabsQuickSearchMode";
  const labsModes = ["background", "page"];
  const wosDefaultAddedKey = "quickSearchWosDefaultAdded";
  const formSearches = {
    labs: { name: "Scholar Labs", url: "https://scholar.google.com/scholar_labs/search?hl=en" },
    wos: { name: "Web of Science Core Collection", url: "https://webofscience.clarivate.cn/wos/woscc/advanced-search" },
  };
  const wosDefault = { keyword: "wos", type: "wos" };
  const doiTemplate = "https://doi.org/{query}";
  const sciHubTemplate = "https://sci-hub.st/{query}";
  const scholarTemplate = "https://scholar.google.com/scholar?q={query}";
  const defaults = [
    { keyword: "doi", template: doiTemplate },
    { keyword: "sc", template: scholarTemplate },
    { keyword: "sh", template: sciHubTemplate },
    { keyword: "sl", type: "labs" },
    wosDefault,
  ];
  const names = new Map([
    [doiTemplate, "DOI"],
    [scholarTemplate, "谷歌学术"],
    [sciHubTemplate, "Sci-Hub"],
  ]);

  function validKeyword(keyword) {
    return /^[a-z0-9][a-z0-9_-]{0,31}$/.test(keyword);
  }

  function templateUrl(template) {
    if (typeof template !== "string") return null;
    const parts = /^(https?:\/\/[^/?#\\]+)([/?#].*)$/i.exec(template);
    if (!parts || parts[1].includes("{query}") || !parts[2].includes("{query}")) return null;
    const url = URL.parse(template.replaceAll("{query}", "query"));
    return url && ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url : null;
  }

  function isFormSearchType(type) {
    return typeof type === "string" && Object.hasOwn(formSearches, type);
  }

  function destination(command) {
    if (isFormSearchType(command.type)) return formSearches[command.type].name;
    return names.get(command.template) ?? templateUrl(command.template)?.hostname ?? "";
  }

  async function load() {
    const stored = await chrome.storage.local.get({ [storageKey]: defaults, [wosDefaultAddedKey]: false });
    const commands = stored[storageKey];
    // Add the default to older lists without replacing an existing shortcut.
    if (stored[wosDefaultAddedKey] || commands.some(command => command.keyword === "wos" || command.type === "wos")) {
      return commands;
    }
    return [...commands, wosDefault];
  }

  function save(commands) {
    return chrome.storage.local.set({ [storageKey]: commands, [wosDefaultAddedKey]: true });
  }

  function resolve(input, commands) {
    const text = input.trim();
    if (!text) return null;
    const [keyword, query = ""] = text.split(/\s+(.+)/s, 2);
    const command = commands.find(item => item.keyword === keyword.toLowerCase());
    if (!command) return { searchText: text };
    if (!query) return null;
    if (isFormSearchType(command.type)) return { type: command.type, query };
    if (!templateUrl(command.template)) return null;

    const encoded = encodeURIComponent(query);
    const value = command.template === doiTemplate || command.template === sciHubTemplate
      ? encoded.replaceAll("%2F", "/") : encoded;
    return { url: command.template.replaceAll("{query}", value) };
  }

  async function loadLabsMode() {
    const { [labsModeKey]: stored } = await chrome.storage.local.get(labsModeKey);
    return labsModes.includes(stored) ? stored : "background";
  }

  return {
    destination, formSearches, isFormSearchType, load, loadLabsMode, labsModeKey, labsModes,
    resolve, save, storageKey, templateUrl, validKeyword, wosDefaultAddedKey,
  };
})();
