"use strict";

globalThis.CCJournalPreferences = (() => {
  const crossrefKey = "scholarCrossrefEnabled";
  const customLabelsKey = "customJournalLabelPreferences";
  const keys = {
    jcr: "showJcrLabels",
    jif: "showJifLabels",
    custom: "showCustomJournalLabels",
    "cssci-source": "showCssciSourceLabels",
    "cssci-extended": "showCssciExtendedLabels",
    pku: "showPkuLabels",
  };
  const siteKey = site => "showSiteJournalData:" + site;

  function observeKeys(ids, keyFor, update, read = value => value !== false) {
    const changed = new Set();
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      for (const id of ids) {
        const change = changes[keyFor(id)];
        if (!change) continue;
        changed.add(id);
        update(id, read(change.newValue));
      }
    });
    return chrome.storage.local.get(ids.map(keyFor)).then(values => {
      for (const id of ids) {
        if (!changed.has(id)) update(id, read(values[keyFor(id)]));
      }
    });
  }

  const observe = (types, update) => observeKeys(types, type => keys[type], update);
  const observeSites = (sites, update) => observeKeys(sites, siteKey, update);
  const observeCustomLabels = update => observeKeys([customLabelsKey], key => key,
    (_key, overrides) => update(overrides), value => value ?? {});

  function customLabelEnabled(overrides, id, fallback) {
    return Object.hasOwn(overrides, id) && typeof overrides[id] === "boolean" ? overrides[id] : fallback !== false;
  }

  return { crossrefKey, keys, siteKey, observe, observeSites, customLabelsKey, observeCustomLabels, customLabelEnabled };
})();
