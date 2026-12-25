"use strict";

document.getElementById("version").textContent = "版本 " + chrome.runtime.getManifest().version;

const { journalSites, journalSite } = CCSitePage;
const { primarySites, databaseSites, publishers, sites } = CCSearchHistory;

const searchSites = new Map();
for (const site of [...primarySites, ...databaseSites]) {
  const { label, settingsLabel } = sites[site];
  searchSites.set(site, settingsLabel ?? label);
}

const publisherSites = new Map();
for (const [site, { host, label }] of Object.entries(publishers)) {
  const journalId = journalSite(new URL("https://" + host));
  publisherSites.set(journalId || site, label);
}

for (const [site, name] of Object.entries(journalSites)) {
  if (searchSites.has(site) || publisherSites.has(site)) continue;
  const list = site.startsWith("publisher:") ? publisherSites : searchSites;
  list.set(site, name);
}

searchSites.set("wos", searchSites.get("wos") + "（国际站及中国站）");
for (const [id, names] of [["search-sites", searchSites], ["publisher-sites", publisherSites]]) {
  const list = document.getElementById(id);
  for (const name of names.values()) {
    const item = document.createElement("li");
    item.textContent = name;
    list.append(item);
  }
}
