(() => {
  "use strict";

  const { storageKey, autoMirrorKey, manualChoices, normalizeSettings, publisherOrigin, official } = CCSitePage;
  const get = id => document.getElementById("site-mirror-" + id);
  const group = document.getElementById("site-mirrors");
  const add = get("add");
  const list = get("list");
  const count = get("count");
  const auto = get("auto");
  const status = get("status");
  const dialog = get("dialog");
  const form = get("form");
  const originInput = get("origin");
  const source = get("source");
  const save = get("save");
  const remove = get("remove");
  const cancel = get("cancel");
  const error = get("error");
  const rows = new Map();
  let settings;
  let original;
  let pending = false;

  function sourceLabel(site) {
    const history = CCSearchHistory.sites[CCSitePage.mirrorSearchSite(site)];
    return history?.settingsLabel || history?.label || manualChoices[site] || "自动识别";
  }

  source.add(new Option("自动识别", ""));
  for (const [label, publisher] of [["学术平台", false], ["出版商", true]]) {
    const options = document.createElement("optgroup");
    options.label = label;
    for (const site of Object.keys(manualChoices)) {
      if (site.startsWith("publisher:") === publisher) options.append(new Option(sourceLabel(site), site));
    }
    source.append(options);
  }

  function open(origin = "") {
    original = origin ? { origin, site: settings[origin] } : null;
    get("title").textContent = original ? "编辑镜像" : "添加镜像";
    originInput.value = origin;
    source.value = original?.site || "";
    error.textContent = "";
    originInput.removeAttribute("aria-invalid");
    remove.hidden = !original;
    group.open = true;
    dialog.showModal();
  }

  function createRow(origin) {
    const row = document.createElement("li");
    row.className = "publisher-row";
    const info = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = origin.replace(/^https:\/\//u, "");
    const label = document.createElement("p");
    label.className = "publisher-scope";
    info.append(name, label);
    const actions = document.createElement("div");
    actions.className = "publisher-row-actions";
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "text-button publisher-edit";
    edit.textContent = "编辑";
    edit.setAttribute("aria-label", "编辑镜像 " + name.textContent);
    edit.addEventListener("click", () => open(origin));
    actions.append(edit);
    row.append(info, actions);
    return { row, label, edit };
  }

  function render() {
    const origins = Object.keys(settings ?? {}).filter(origin =>
      typeof settings[origin] === "string" && !official(URL.parse(origin))).sort((a, b) => a.localeCompare(b));
    const visible = new Set(origins);
    for (const [origin, entry] of rows) {
      if (visible.has(origin)) continue;
      entry.row.remove();
      rows.delete(origin);
    }
    let next = list.firstElementChild;
    for (const origin of origins) {
      if (!rows.has(origin)) rows.set(origin, createRow(origin));
      const { row, label } = rows.get(origin);
      const text = sourceLabel(settings[origin]);
      if (label.textContent !== text) label.textContent = text;
      if (next !== row) list.insertBefore(row, next);
      next = row.nextElementSibling;
    }
    count.textContent = settings ? origins.length + " 个镜像" : "";
    add.disabled = !settings || pending;
    for (const control of [originInput, source, save, remove, cancel]) control.disabled = pending;
  }

  function update(value) {
    settings = normalizeSettings(value);
    render();
  }

  async function saveRule(origin, site) {
    if (pending) return;
    pending = true;
    error.textContent = "";
    render();
    let focus;
    try {
      const reply = await chrome.runtime.sendMessage({
        type: "set-site-mirror", origin, site, originalOrigin: original?.origin, originalSite: original?.site,
      });
      if (!reply?.ok) throw new Error(reply?.reason || "镜像规则保存失败，请重试。");
      const values = await chrome.storage.local.get(storageKey).catch(() => null);
      if (values) update(values[storageKey]);
      dialog.close();
      focus = rows.get(origin)?.edit || add;
    } catch (failure) {
      error.textContent = failure.message;
      focus = site === null ? remove : save;
    } finally {
      pending = false;
      render();
      focus?.focus();
    }
  }

  const openHash = () => { if (location.hash === "#site-mirrors") group.open = true; };
  openHash();
  window.addEventListener("hashchange", openHash);
  add.addEventListener("click", () => open());
  cancel.addEventListener("click", () => dialog.close());
  remove.addEventListener("click", () => void saveRule(original.origin, null));
  dialog.addEventListener("cancel", event => { if (pending) event.preventDefault(); });
  originInput.addEventListener("input", () => {
    originInput.removeAttribute("aria-invalid");
    error.textContent = "";
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    const origin = publisherOrigin(originInput.value);
    if (!origin || official(URL.parse(origin))) {
      originInput.setAttribute("aria-invalid", "true");
      error.textContent = origin ? "此网站已有内置规则。" : "请输入有效的镜像域名或网址。";
      originInput.focus();
      return;
    }
    void saveRule(origin, source.value);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[storageKey]) update(changes[storageKey].newValue);
    if (changes[autoMirrorKey]) auto.checked = changes[autoMirrorKey].newValue !== false;
  });
  void chrome.storage.local.get([storageKey, autoMirrorKey]).then(values => {
    if (!settings) update(values[storageKey]);
    auto.checked = values[autoMirrorKey] !== false;
    auto.disabled = false;
  }).catch(() => {
    group.open = true;
    status.textContent = "无法读取镜像设置，请刷新重试。";
  });

  auto.addEventListener("change", async () => {
    const enabled = auto.checked;
    auto.disabled = true;
    status.textContent = "";
    try {
      await chrome.storage.local.set({ [autoMirrorKey]: enabled });
    } catch {
      auto.checked = !enabled;
      status.textContent = "自动识别设置保存失败，请重试。";
    } finally {
      auto.disabled = false;
    }
  });
})();
