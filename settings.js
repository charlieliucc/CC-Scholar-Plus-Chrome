"use strict";

const { sites, primarySites, databaseSites, publishers, settingKey, observeAutoSave } = CCSearchHistory;
const { journalSites, journalSite } = CCSitePage;
const settingsStatus = document.getElementById("settings-status");

const publisherJournalIds = new Map();
for (const [site, publisher] of Object.entries(publishers)) {
  const host = site === "sage" ? "journals.sagepub.com" : publisher.host;
  publisherJournalIds.set(site, journalSite(new URL("https://" + host)));
}
const publisherHistoryIds = new Map([...publisherJournalIds].filter(([, journal]) => journal)
  .map(([history, journal]) => [journal, history]));

function supportedSite(journal, history) {
  const source = sites[history];
  return { name: source?.settingsLabel ?? source?.label ?? journalSites[journal], journal, history };
}

const academicOnly = Object.keys(journalSites).filter(site =>
  !site.startsWith("publisher:") && !publisherHistoryIds.has(site) && !Object.hasOwn(sites, site));
const publisherEntries = Object.keys(journalSites).filter(site => site.startsWith("publisher:") || publisherHistoryIds.has(site))
  .map(site => supportedSite(site, publisherHistoryIds.get(site)));
for (const [site, journal] of publisherJournalIds) {
  if (!journal) publisherEntries.push(supportedSite(undefined, site));
}

const supportedGroups = [
  { id: "primary", entries: primarySites.map(site => supportedSite(site, site)) },
  {
    id: "database",
    entries: [
      ...databaseSites.map(site => supportedSite(Object.hasOwn(journalSites, site) ? site : undefined, site)),
      ...academicOnly.map(site => supportedSite(site)),
    ],
  },
  { id: "publisher", entries: publisherEntries },
];

const siteFeatures = {
  journal: { label: "期刊数据", key: CCJournalPreferences.siteKey, observe: CCJournalPreferences.observeSites },
  history: { label: "搜索历史", key: settingKey, observe: observeAutoSave },
};
for (const feature of Object.values(siteFeatures)) {
  feature.controls = new Map();
  feature.saved = new Map();
}

function renderGroupCounts() {
  for (const { id, entries } of supportedGroups) {
    const counts = [];
    for (const [type, { label, saved }] of Object.entries(siteFeatures)) {
      const sources = entries.map(entry => entry[type]).filter(Boolean);
      if (sources.length) counts.push(label + " " + sources.filter(site => saved.get(site)).length + "/" + sources.length);
    }
    document.getElementById("supported-" + id + "-count").textContent = counts.join(" · ");
  }
}

function createSiteControl(entry, type, feature) {
  const site = entry[type];
  if (!site) {
    const unavailable = document.createElement("span");
    unavailable.className = "site-feature-unavailable";
    unavailable.textContent = "—";
    unavailable.title = "此网站暂无" + feature.label + "功能";
    return unavailable;
  }

  const control = document.createElement("input");
  control.type = "checkbox";
  control.className = "switch";
  control.setAttribute("role", "switch");
  control.setAttribute("aria-label", entry.name + (type === "journal" ? " · 显示期刊数据" : " · 自动保存搜索历史"));
  control.disabled = true;
  feature.controls.set(site, control);
  control.addEventListener("change", async () => {
    const enabled = control.checked;
    control.disabled = true;
    settingsStatus.textContent = "";
    try {
      await chrome.storage.local.set({ [feature.key(site)]: enabled });
    } catch {
      control.checked = feature.saved.get(site);
      settingsStatus.textContent = "设置保存失败，请重试。";
    } finally {
      control.disabled = false;
    }
  });
  return control;
}

for (const { id, entries } of supportedGroups) {
  const list = document.getElementById("supported-" + id + "-options");
  const headings = document.createElement("div");
  headings.className = "supported-site-row supported-site-columns";
  headings.setAttribute("aria-hidden", "true");
  for (const text of ["网站", ...Object.values(siteFeatures).map(feature => feature.label)]) {
    const heading = document.createElement("span");
    heading.textContent = text;
    headings.append(heading);
  }
  list.append(headings);
  for (const entry of entries) {
    const row = document.createElement("div");
    row.className = "supported-site-row";
    const name = document.createElement("span");
    name.textContent = entry.name;
    if (entry.journal) {
      const adapt = document.createElement("button");
      adapt.type = "button";
      adapt.className = "text-button";
      adapt.textContent = "自定义适配";
      adapt.setAttribute("aria-label", entry.name + " 自定义适配");
      adapt.dataset.adaptSite = entry.journal;
      name.append(" ", adapt);
    }
    row.append(name);
    for (const [type, feature] of Object.entries(siteFeatures)) row.append(createSiteControl(entry, type, feature));
    list.append(row);
  }
}

for (const { observe, controls, saved } of Object.values(siteFeatures)) {
  void observe([...controls.keys()], (site, enabled) => {
    saved.set(site, enabled);
    controls.get(site).checked = enabled;
    renderGroupCounts();
  }).then(() => {
    for (const control of controls.values()) control.disabled = false;
  }).catch(() => {
    settingsStatus.textContent = "无法读取网站设置，请刷新重试。";
  });
}

const journalSettings = document.getElementById("journals");
const labelSwitchSelector = "input[data-journal-label]";
const labelChoicesStatus = document.getElementById("journal-label-types-status");
const savedLabelChoices = new Map();
let customLabelOverrides = {};
let labelChoicesReady = false;

function savedJournalLabel(control) {
  const { journalLabel: type, customJournalId: id } = control.dataset;
  if (type === "custom") return CCJournalPreferences.customLabelEnabled(customLabelOverrides, id, savedLabelChoices.get(type));
  return savedLabelChoices.get(type) ?? false;
}

function journalLabelSwitch(type, name, id) {
  const control = document.createElement("input");
  control.className = "switch journal-label-switch";
  control.type = "checkbox";
  control.setAttribute("role", "switch");
  control.setAttribute("aria-label", name + " 网页标注");
  control.dataset.journalLabel = type;
  if (type === "custom") control.dataset.customJournalId = id;
  control.checked = savedJournalLabel(control);
  control.disabled = !labelChoicesReady;
  return control;
}

function refreshJournalLabelSwitches() {
  for (const control of journalSettings.querySelectorAll(labelSwitchSelector)) control.checked = savedJournalLabel(control);
}

journalSettings.addEventListener("change", async ({ target: control }) => {
  if (!control.matches(labelSwitchSelector)) return;
  const { journalLabel: type, customJournalId: id } = control.dataset;
  control.disabled = true;
  labelChoicesStatus.textContent = "";
  try {
    if (type === "custom") await saveCustomJournalLabel(id, control.checked);
    else await chrome.storage.local.set({ [CCJournalPreferences.keys[type]]: control.checked });
  } catch {
    control.checked = savedJournalLabel(control);
    labelChoicesStatus.textContent = "标注设置保存失败，请重试。";
  } finally {
    control.disabled = false;
  }
});

document.getElementById("jif-actions").append(journalLabelSwitch("jif", "JIF"));
void Promise.all([
  CCJournalPreferences.observe(Object.keys(CCJournalPreferences.keys), (type, enabled) => {
    savedLabelChoices.set(type, enabled);
    refreshJournalLabelSwitches();
  }),
  CCJournalPreferences.observeCustomLabels(overrides => {
    customLabelOverrides = overrides;
    refreshJournalLabelSwitches();
  }),
]).then(() => {
  labelChoicesReady = true;
  for (const control of journalSettings.querySelectorAll(labelSwitchSelector)) control.disabled = false;
}).catch(() => {
  labelChoicesStatus.textContent = "无法读取标注设置，请刷新重试。";
});

const snapshotSwitch = document.getElementById("web-snapshots-enabled");
const snapshotStatus = document.getElementById("web-snapshots-status");
const snapshotKey = CCWebSnapshots.enabledKey;

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[snapshotKey]) {
    snapshotSwitch.checked = CCWebSnapshots.isEnabled(changes[snapshotKey].newValue);
  }
});
chrome.storage.local.get(snapshotKey).then(values => {
  snapshotSwitch.checked = CCWebSnapshots.isEnabled(values[snapshotKey]);
  snapshotSwitch.disabled = false;
}).catch(() => {
  snapshotStatus.textContent = "无法读取网页快照设置，请刷新重试。";
});
snapshotSwitch.addEventListener("change", async () => {
  const enabled = snapshotSwitch.checked;
  snapshotSwitch.disabled = true;
  snapshotStatus.textContent = "";
  try {
    await chrome.storage.local.set({ [snapshotKey]: enabled });
  } catch {
    snapshotSwitch.checked = !enabled;
    snapshotStatus.textContent = "设置保存失败，请重试。";
  } finally {
    snapshotSwitch.disabled = false;
  }
});

const articleLinkControls = {
  doi: document.getElementById("article-doi-enabled"),
  sciHub: document.getElementById("article-sci-hub-enabled"),
};
const articleLinksStatus = document.getElementById("article-links-status");
const savedArticleLinkSettings = {};
const sciHubMirrorForm = document.getElementById("article-sci-hub-mirror-form");
const sciHubMirrorChoice = document.getElementById("article-sci-hub-mirror-choice");
const sciHubCustomMirrorField = document.getElementById("article-sci-hub-custom-mirror");
const sciHubMirror = document.getElementById("article-sci-hub-mirror");
const sciHubMirrorSave = sciHubMirrorForm.querySelector('button[type="submit"]');
let savedSciHubMirror = CCArticleLinks.defaultMirror;
let savedCustomSciHubMirror = "";

for (const mirror of CCArticleLinks.mirrors) {
  const label = new URL(mirror).hostname + (mirror === CCArticleLinks.defaultMirror ? "（默认）" : "");
  sciHubMirrorChoice.add(new Option(label, mirror), sciHubMirrorChoice.options.length - 1);
}

function selectedSciHubMirror() {
  return sciHubMirrorChoice.value === "custom" ? sciHubMirror.value.trim() : sciHubMirrorChoice.value;
}

function updateSciHubMirrorForm() {
  const custom = sciHubMirrorChoice.value === "custom";
  const selected = selectedSciHubMirror();
  sciHubCustomMirrorField.hidden = !custom;
  sciHubMirror.disabled = !custom || sciHubMirrorChoice.disabled;
  sciHubMirrorSave.disabled = sciHubMirrorChoice.disabled || !selected || selected === savedSciHubMirror;
}

function showSavedSciHubMirror() {
  const builtIn = CCArticleLinks.mirrors.includes(savedSciHubMirror);
  sciHubMirrorChoice.value = builtIn ? savedSciHubMirror : "custom";
  sciHubMirror.value = builtIn ? savedCustomSciHubMirror : savedSciHubMirror;
  updateSciHubMirrorForm();
}

void CCArticleLinks.observe((type, enabled) => {
  if (type === "sciHubMirror" || type === "sciHubCustomMirror") {
    const editing = !sciHubMirrorChoice.disabled && selectedSciHubMirror() !== savedSciHubMirror;
    if (type === "sciHubMirror") savedSciHubMirror = enabled || CCArticleLinks.defaultMirror;
    else savedCustomSciHubMirror = enabled;
    if (editing) updateSciHubMirrorForm();
    else showSavedSciHubMirror();
    return;
  }
  savedArticleLinkSettings[type] = enabled;
  articleLinkControls[type].checked = enabled;
}, { includeCustomMirror: true }).then(() => {
  for (const control of Object.values(articleLinkControls)) control.disabled = false;
  sciHubMirrorChoice.disabled = false;
  updateSciHubMirrorForm();
}).catch(() => {
  articleLinksStatus.textContent = "无法读取文章快捷入口设置，请刷新重试。";
});

for (const [type, control] of Object.entries(articleLinkControls)) {
  control.addEventListener("change", async () => {
    const enabled = control.checked;
    control.disabled = true;
    articleLinksStatus.textContent = "";
    try {
      await chrome.storage.local.set({ [CCArticleLinks.keys[type]]: enabled });
    } catch {
      control.checked = savedArticleLinkSettings[type];
      articleLinksStatus.textContent = "设置保存失败，请重试。";
    } finally {
      control.disabled = false;
    }
  });
}

function editSciHubMirror() {
  if (sciHubMirror.hasAttribute("aria-invalid")) articleLinksStatus.textContent = "";
  sciHubMirror.removeAttribute("aria-invalid");
  updateSciHubMirrorForm();
}

sciHubMirror.addEventListener("input", editSciHubMirror);
sciHubMirrorChoice.addEventListener("change", editSciHubMirror);

sciHubMirrorForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (sciHubMirrorSave.disabled) return;
  articleLinksStatus.textContent = "";
  const value = CCArticleLinks.normalizeMirror(selectedSciHubMirror());
  if (!value) {
    sciHubMirror.setAttribute("aria-invalid", "true");
    articleLinksStatus.textContent = "请输入 HTTP 或 HTTPS 镜像地址，去掉账号、查询参数和片段。";
    sciHubMirror.focus();
    return;
  }

  const changes = { [CCArticleLinks.mirrorKey]: value };
  if (!CCArticleLinks.mirrors.includes(value)) changes[CCArticleLinks.customMirrorKey] = value;
  else if (!CCArticleLinks.mirrors.includes(savedSciHubMirror)) {
    changes[CCArticleLinks.customMirrorKey] = savedSciHubMirror;
  }

  sciHubMirrorChoice.disabled = true;
  updateSciHubMirrorForm();
  try {
    await chrome.storage.local.set(changes);
    savedSciHubMirror = value;
    savedCustomSciHubMirror = changes[CCArticleLinks.customMirrorKey] ?? savedCustomSciHubMirror;
    showSavedSciHubMirror();
  } catch {
    articleLinksStatus.textContent = "镜像地址保存失败，请重试。";
  } finally {
    sciHubMirrorChoice.disabled = false;
    updateSciHubMirrorForm();
  }
});
