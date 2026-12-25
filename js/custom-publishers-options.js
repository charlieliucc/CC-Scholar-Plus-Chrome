(() => {
  "use strict";

  const { storageKey, autoPublisherKey, normalizeSettings, publisherOrigin, normalizePublisher, official } = CCSitePage;
  const get = id => document.getElementById(id);
  const list = get("publishers-list");
  const group = get("custom-publisher-group");
  const count = get("custom-publisher-count");
  const add = get("publisher-add");
  const discovery = get("publisher-discovery");
  const empty = get("publishers-empty");
  const status = get("publishers-status");
  const undo = get("publisher-undo");
  const dialog = get("publisher-dialog");
  const form = get("publisher-form");
  const domain = get("publisher-origin");
  const subdomains = get("publisher-subdomains");
  const pathGroup = get("publisher-paths-group");
  const paths = get("publisher-paths");
  const error = get("publisher-error");
  const save = get("publisher-save");
  const remove = get("publisher-remove");
  const cancel = get("publisher-cancel");
  const rows = new Map();
  let settings = {};
  let originalOrigin = "";
  let pending = null;
  let removed = null;
  let loaded = false;

  const displayDomain = origin => origin.replace(/^https:\/\//u, "");

  function fieldError(field, message = "") {
    get(field.id + "-error").textContent = message;
    if (message) field.setAttribute("aria-invalid", "true");
    else field.removeAttribute("aria-invalid");
  }

  const articlePaths = get("publisher-article-paths");
  const pathLines = field => field.value.split(/\r?\n/u).map(path => path.trim()).filter(Boolean);
  const advanced = get("publisher-advanced");
  const preview = get("publisher-preview");
  const tabList = get("publisher-tab");
  const test = get("publisher-test");
  const labels = {
    title: ["论文标题", "article h1"], venue: ["期刊名称", ".journal-name"],
    issn: ["ISSN", ".issn"], doi: ["DOI", 'a[href*="doi.org/"]'],
    authors: ["作者", ".authors .name"], year: ["发表年份", ".pub-date"],
    anchor: ["标注位置", ".journal-header"],
  };
  const inputs = {};
  for (const key of CCSitePage.publisherFields) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "text";
    input.id = "publisher-" + key;
    input.maxLength = 256;
    input.spellcheck = false;
    input.placeholder = labels[key][1];
    const hint = document.createElement("small");
    hint.className = "error";
    hint.id = input.id + "-error";
    hint.setAttribute("role", "status");
    input.setAttribute("aria-describedby", hint.id);
    input.addEventListener("input", () => {
      input.removeAttribute("aria-invalid");
      hint.textContent = "";
    });
    input.addEventListener("blur", () => validSelector(input));
    label.append(labels[key][0], input, hint);
    get("publisher-selectors").append(label);
    inputs[key] = input;
  }

  const regions = get("publisher-regions");
  const addRegion = get("publisher-region-add");
  const extraInputs = new Map();
  function appendRegion(values = {}) {
    const row = document.createElement("fieldset");
    row.className = "form-field";
    const fields = {};
    for (const key of ["venue", "anchor", "issn"]) {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "text";
      input.maxLength = 256;
      input.value = values[key] || "";
      input.placeholder = key === "anchor" ? "留空显示在刊名后" : labels[key][1];
      const hint = document.createElement("small");
      hint.className = "error";
      label.append(labels[key][0], input, hint);
      row.append(label);
      fields[key] = input;
    }
    const removeRegion = document.createElement("button");
    removeRegion.type = "button";
    removeRegion.className = "text-button";
    removeRegion.textContent = "删除区域";
    removeRegion.onclick = () => {
      extraInputs.delete(row);
      row.remove();
      addRegion.disabled = false;
      clearPreview();
    };
    row.append(removeRegion);
    extraInputs.set(row, fields);
    regions.append(row);
    addRegion.disabled = extraInputs.size >= 20;
    return fields;
  }
  addRegion.onclick = () => {
    clearPreview();
    appendRegion().venue.focus();
  };

  function validSelector(input) {
    try {
      if (input.value.trim()) document.createDocumentFragment().querySelector(input.value.trim());
      return true;
    } catch {
      input.setAttribute("aria-invalid", "true");
      input.nextElementSibling.textContent = "CSS 选择器无效，请检查括号和符号。";
      return false;
    }
  }

  function validateSelectors() {
    if (!CCSitePage.normalizePublisherPaths(pathLines(articlePaths))) {
      advanced.open = true;
      fieldError(articlePaths, "请输入有效路径，例如 /articles/*。");
      articlePaths.focus();
      return false;
    }
    for (const fields of extraInputs.values()) {
      const bad = Object.values(fields).find(input => !validSelector(input));
      if (bad || !fields.venue.value.trim()) {
        advanced.open = get("publisher-manual").open = true;
        if (!bad) fields.venue.nextElementSibling.textContent = "请点选或填写期刊名称选择器。";
        (bad || fields.venue).focus();
        return false;
      }
    }
    const invalid = Object.values(inputs).find(input => !validSelector(input));
    if (!invalid) return true;
    advanced.open = true;
    get("publisher-manual").open = true;
    invalid.focus();
    return false;
  }

  let revision = 0;
  function clearPreview() {
    revision++;
    preview.replaceChildren();
    error.textContent = "";
  }
  form.addEventListener("input", clearPreview);

  async function refreshTabs() {
    const origin = publisherOrigin(domain.value);
    const include = subdomains.checked;
    const blank = !domain.value.trim() && !domain.readOnly;
    const pattern = origin ? CCSitePage.originPattern(origin, include) : blank ? ["https://*/*", "http://*/*"] : null;
    const tabs = pattern ? await chrome.tabs.query({ url: pattern }).catch(() => []) : [];
    if (blank !== (!domain.value.trim() && !domain.readOnly)) return;
    if (origin !== publisherOrigin(domain.value) || subdomains.checked !== include) return;
    const scope = { [origin]: { type: "publisher", subdomains: include } };
    const selected = tabList.value;
    tabList.replaceChildren();
    if (blank) tabList.add(new Option("选择已打开的网页", ""));
    for (const tab of tabs.sort((a,b) => b.lastAccessed - a.lastAccessed)) {
      const url = URL.parse(tab.url);
      if (!url || !publisherOrigin(tab.url) || (origin && !CCSitePage.siteRule(scope, url))) continue;
      if (blank) {
        const option = new Option(url.hostname + " · " + (tab.title || url.pathname), String(tab.id));
        option.dataset.origin = url.origin;
        tabList.add(option);
        continue;
      }
      tabList.add(new Option(tab.title || url.hostname + url.pathname, String(tab.id), false, selected === String(tab.id)));
    }
    if (blank && tabList.length === 1) tabList.options[0].textContent = "请先打开需要适配的网页";
    if (!tabList.length) tabList.add(new Option(origin ? "请先打开该网站的页面" : "请检查域名", ""));
  }
  tabList.addEventListener("change", () => {
    const origin = tabList.selectedOptions[0]?.dataset.origin;
    if (!origin || domain.readOnly || domain.value.trim()) return;
    domain.value = displayDomain(origin);
    fieldError(domain);
    domain.dispatchEvent(new Event("input", { bubbles: true }));
    void refreshTabs();
  });
  domain.addEventListener("change", refreshTabs);
  subdomains.addEventListener("change", refreshTabs);
  window.addEventListener("focus", () => { if (dialog.open) void refreshTabs(); });

  test.addEventListener("click", async () => {
    clearPreview();
    const version = revision;
    const origin = publisherOrigin(domain.value);
    if (!origin) {
      fieldError(domain, "请输入域名或网站链接。");
      domain.focus();
      return;
    }
    if (!validateSelectors()) return;
    const rule = readRule();
    if (!rule) {
      advanced.open = pathGroup.open = true;
      fieldError(paths, "每行填写一个有效路径，例如 /intr。");
      paths.focus();
      return;
    }
    try {
      await refreshTabs();
      if (version !== revision) return;
      if (!tabList.value) {
        preview.textContent = "请在浏览器中打开该网站的页面，再测试适配。";
        return;
      }
      const target = { tabId: Number(tabList.value) };
      await chrome.scripting.executeScript({ target, files: ["js/site-page.js", "js/article-links.js", "js/article-metadata.js"] });
      const [probe] = await chrome.scripting.executeScript({
        target, args: [origin, { ...rule, enabled: true }],
        func: (origin, rule) => {
          if (!CCSitePage.siteRule({ [origin]: rule }, location)) return null;
          const builtin = CCSitePage.official(location) === "proquest" && !rule.selectors && !rule.regions
            ? CCSitePage.definitions.proquest.preview : undefined;
          const regions = CCSitePage.journalRegions(builtin ? { ...rule, selectors: builtin } : rule).map(({ venue, issn, anchor }) =>
            ({ venue, issn, anchor: anchor.tagName }));
          const page = CCSitePage.detect(rule);
          if (!page) return { regions, kind: "", fields: CCSitePage.publisherValues(rule.selectors || builtin || {}) };
          const fields = page.fields || {};
          const article = CCArticleMetadata.read("journal", page.kind, { fields, includeMetrics: false });
          const anchor = rule.selectors?.anchor && CCSitePage.publisherAnchor({ anchor: rule.selectors.anchor });
          return { regions, kind: page.kind, fields, anchor: anchor?.tagName, article: article && {
            title: article.title, venue: article.venue, issn: article.issns, doi: article.doi,
            authors: article.authors, year: article.year,
          } };
        },
      });
      if (version !== revision) return;
      const result = probe?.result;
      if (!result) throw new Error();
      preview.textContent = result.article ? "已识别论文，请核对后保存规则。" : result.kind === "publication" ? "已识别期刊页"
        : "未识别论文。请检查路径、标题和期刊名称、ISSN 或 DOI。";
      if (result.regions.length && !result.article) {
        preview.textContent = "已找到 " + result.regions.length + " 处标注位置";
        const names = result.regions.map(item => item.venue || item.issn).filter(Boolean);
        if (result.fields?.title) preview.append(" · " + result.fields.title);
        if (names.length) preview.append(" · " + names.slice(0, 5).join("、") + (names.length > 5 ? "…" : ""));
        return;
      }
      if (!result.regions.length && (rule.regions || rule.selectors?.venue || rule.selectors?.anchor)) {
        preview.textContent = "未找到标注位置，请先打开要标注的区域。";
      }
      for (const key of Object.keys(rule.selectors || {})) {
        const row = document.createElement("p");
        const direct = key === "anchor" ? result.anchor : result.fields?.[key];
        const value = direct || result.article?.[key];
        const text = Array.isArray(value) ? value.join("、") : value;
        row.textContent = labels[key][0] + " · " + (text ? (direct ? "" : "自动识别 · ") + text : "未匹配");
        preview.append(row);
      }
    } catch {
      if (version === revision) preview.textContent = "无法读取页面，请检查站点访问权限或刷新后重试。";
    } finally {
      if (version === revision) preview.scrollIntoView({ block: "nearest" });
    }
  });

  const pick = get("publisher-pick");
  const file = get("publisher-file");
  const importButton = get("publisher-import");
  const exportButton = get("publisher-export");
  const notice = get("publisher-notice");
  let draftEnabled = true;
  let initialRule;
  pick.addEventListener("click", async () => {
    clearPreview();
    const version = revision;
    const origin = publisherOrigin(domain.value);
    if (!origin) {
      preview.textContent = "请选择已打开的网页。";
      tabList.focus();
      try { tabList.showPicker?.(); } catch {}
      return;
    }
    if (domain.readOnly || (originalOrigin && originalOrigin !== origin)
      || JSON.stringify(readRule()) !== initialRule) {
      preview.textContent = "请先保存当前修改，再在网页上选择。";
      return;
    }
    try {
      await refreshTabs();
      if (version !== revision || !dialog.open) return;
      if (!tabList.value) throw new Error();
      const tab = await chrome.tabs.get(Number(tabList.value));
      const url = URL.parse(tab.url);
      if (!url || !CCSitePage.siteRule({
        [origin]: { type: "publisher", subdomains: subdomains.checked },
      }, url)) throw new Error();
      if (version !== revision || !dialog.open) return;
      await CCStartPublisherPicker(tab.id, tab.url);
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
      if (version === revision) dialog.close();
    } catch {
      preview.textContent = "请打开该网站的网页，确认扩展有权访问后重试。";
    }
  });

  const format = "cc-scholar-plus.publisher";
  function decodeRule(text) {
    const data = JSON.parse(text.replace(/^\uFEFF/u, ""));
    if (data?.format !== format || data.version !== 1 || typeof data.origin !== "string"
      || !data.origin || publisherOrigin(data.origin) !== data.origin
      || Object.keys(data).some(key => !["format", "version", "origin", "rule"].includes(key))) return null;
    const rule = normalizePublisher(data.rule);
    if (!rule || rule.removed || Object.keys(data.rule).some(key =>
      !["type", "enabled", "subdomains", "paths", "articlePaths", "selectors", "regions"].includes(key))) return null;
    for (const selector of [rule.selectors || {}, ...rule.regions || []].flatMap(item => Object.values(item))) {
      if (/[\r\n\0]/u.test(selector)) return null;
      document.createDocumentFragment().querySelector(selector);
    }
    return { origin: data.origin, rule };
  }

  importButton.addEventListener("click", () => file.click());
  file.addEventListener("change", async () => {
    const source = file.files[0];
    file.value = "";
    if (!source) return;
    status.textContent = "";
    status.classList.remove("error");
    try {
      if (source.size > 256 * 1024) throw new Error();
      const data = decodeRule(await source.text());
      if (!data) throw new Error();
      if (dialog.open || pending) return;
      const { origin, rule } = data;
      const current = settings[origin];
      if (current !== undefined && typeof current === "string" && current !== "journal") {
        status.textContent = "该域名已有镜像规则，请先在「站点镜像」中检查。";
        status.classList.add("error");
        return;
      }
      const replace = current !== undefined && !current.removed;
      edit(origin, rule, replace);
      get("publisher-dialog-title").textContent = "导入网站规则";
      notice.textContent = (replace ? "保存将替换此网站的原规则，取消可保留原设置。" : "请核对域名、适用范围和字段，保存后导入。")
        + (draftEnabled ? "" : "此规则将保持停用。");
      remove.hidden = true;
      domain.readOnly = true;
      save.textContent = replace ? "替换规则" : "导入";
    } catch {
      status.textContent = "无法导入。请选择 256 KB 以内的单站适配 JSON，检查域名、路径和选择器。";
      status.classList.add("error");
      status.scrollIntoView({ block: "nearest" });
    }
  });

  exportButton.addEventListener("click", () => {
    if (!validateSelectors()) return;
    const origin = publisherOrigin(domain.value);
    if (!origin) {
      fieldError(domain, "请输入域名或网站链接。");
      domain.focus();
      return;
    }
    const rule = readRule();
    if (!rule) {
      advanced.open = pathGroup.open = true;
      fieldError(paths, "每行填写一个有效路径，例如 /intr。");
      paths.focus();
      return;
    }
    const json = JSON.stringify({ format, version: 1, origin, rule }, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    if (blob.size > 256 * 1024) {
      error.textContent = "规则超过 256 KB，请减少路径后重试。";
      error.scrollIntoView({ block: "nearest" });
      return;
    }
    const link = document.createElement("a");
    link.download = "CC-Scholar-Plus-" + new URL(origin).hostname + ".json";
    link.href = URL.createObjectURL(blob);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  });

  function readRule() {
    return normalizePublisher({
      regions: extraInputs.size ? [...extraInputs.values()].map(fields => Object.fromEntries(
        Object.entries(fields).map(([key, input]) => [key, input.value.trim()]).filter(([, value]) => value))) : undefined,
      articlePaths: pathLines(articlePaths),
      selectors: Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value.trim()]).filter(([, value]) => value)),
      type: "publisher", enabled: draftEnabled,
      subdomains: subdomains.checked, paths: pathLines(paths),
    });
  }

  function edit(origin = "", rule = settings[origin], existing = Boolean(rule)) {
    if (pending) return;
    tabList.replaceChildren();
    originalOrigin = existing ? origin : "";
    draftEnabled = settings[originalOrigin]?.enabled ?? rule?.enabled ?? true;
    notice.textContent = "";
    domain.readOnly = false;
    save.textContent = "保存";
    form.reset();
    regions.replaceChildren();
    extraInputs.clear();
    addRegion.disabled = false;
    for (const region of rule?.regions || []) appendRegion(region);
    clearPreview();
    for (const [key, input] of Object.entries(inputs)) {
      input.nextElementSibling.textContent = "";
      input.value = rule?.selectors?.[key] || "";
      input.removeAttribute("aria-invalid");
    }
    articlePaths.value = rule?.articlePaths?.join("\n") || "";
    fieldError(articlePaths);
    get("publisher-manual").open = false;
    advanced.open = false;
    queueMicrotask(refreshTabs);
    domain.value = displayDomain(origin);
    subdomains.checked = rule?.subdomains ?? false;
    paths.value = rule?.paths.join("\n") ?? "";
    pathGroup.open = Boolean(rule?.paths.length);
    error.textContent = "";
    fieldError(domain);
    fieldError(paths);
    get("publisher-dialog-title").textContent = rule ? "编辑网站规则" : "添加网站规则";
    if (!draftEnabled) notice.textContent = "此规则已停用。保存后可在网站列表中启用。";
    remove.hidden = !existing;
    initialRule = JSON.stringify(readRule());
    dialog.showModal();
    dialog.querySelector(".dialog-body").scrollTop = 0;
  }

  function createRow(origin) {
    const row = document.createElement("li");
    row.className = "publisher-row";
    const info = document.createElement("div");
    const name = document.createElement("strong");
    const details = document.createElement("p");
    name.textContent = displayDomain(origin);
    name.dir = "ltr";
    details.className = "publisher-scope";
    info.append(name, details);

    const actions = document.createElement("div");
    actions.className = "publisher-row-actions";
    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.className = "text-button publisher-edit";
    editButton.textContent = "编辑";
    editButton.setAttribute("aria-label", "编辑 " + displayDomain(origin));
    editButton.addEventListener("click", () => edit(origin));

    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.className = "switch publisher-switch";
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-label", displayDomain(origin) + " · 显示期刊数据");
    toggle.addEventListener("click", event => { if (pending) event.preventDefault(); });
    toggle.addEventListener("change", () => {
      void change(origin, origin, { ...settings[origin], enabled: toggle.checked });
    });
    const toggleLabel = document.createElement("label");
    toggleLabel.className = "custom-journal-toggle";
    const toggleText = document.createElement("span");
    toggleText.textContent = "期刊数据";
    toggleLabel.append(toggleText, toggle);
    actions.append(editButton, toggleLabel);
    row.append(info, actions);
    return { row, details, toggle, editButton };
  }

  function render() {
    const publishers = Object.entries(settings).filter(([origin, rule]) =>
      rule?.type === "publisher" && !rule.removed)
      .sort(([a], [b]) => a.localeCompare(b));
    const present = new Set(publishers.map(([origin]) => origin));
    for (const [origin, { row }] of rows) {
      if (present.has(origin)) continue;
      row.remove();
      rows.delete(origin);
    }
    let next = list.firstElementChild;
    for (const [origin, rule] of publishers) {
      if (!rows.has(origin)) rows.set(origin, createRow(origin));
      const { row, details, toggle, editButton } = rows.get(origin);
      const summary = [
        official(URL.parse(origin)) ? "补充内置适配" : "自定义适配",
        rule.subdomains ? "含子域名" : "",
        rule.paths.length ? `${rule.paths.length} 条期刊路径` : rule.selectors || rule.regions ? "自定义标注区域" : "仅识别文章页",
      ].filter(Boolean).join(" · ");
      if (details.textContent !== summary) details.textContent = summary;
      details.title = rule.paths.join("\n");
      toggle.checked = (pending?.origin === origin ? pending.rule?.enabled : undefined) ?? rule.enabled;
      toggle.setAttribute("aria-disabled", String(Boolean(pending)));
      editButton.disabled = Boolean(pending);
      if (row !== next) list.insertBefore(row, next);
      next = row.nextElementSibling;
    }

    empty.hidden = !loaded || publishers.length > 0;
    if (loaded) {
      const enabled = publishers.filter(([, rule]) => rule.enabled).length;
      count.textContent = publishers.length ? "期刊数据 " + enabled + "/" + publishers.length : "0 个网站";
    }
    importButton.disabled = add.disabled = !loaded || Boolean(pending);
    const saving = Boolean(pending) && dialog.open;
    for (const control of [domain, subdomains, paths, save, remove, cancel, ...Object.values(inputs), articlePaths, test, tabList, exportButton]) control.disabled = saving;
    pick.disabled = saving;
    save.textContent = saving && pending.rule ? "正在保存…" : domain.readOnly ? (originalOrigin ? "替换规则" : "导入") : "保存";
    remove.textContent = saving && !pending.rule ? "正在移除…" : "移除规则";
    undo.hidden = !removed;
    undo.disabled = Boolean(pending);
  }

  async function change(origin, previous, rule, restore = false) {
    if (pending) return;
    const deleted = rule === null ? settings[origin] : null;
    const fromEditor = dialog.open;
    pending = { origin, rule };
    status.classList.remove("error");
    const message = removed ? "已移除 " + displayDomain(removed.origin) : "";
    if (status.textContent !== message) status.textContent = message;
    error.textContent = "";
    render();
    let focus;
    try {
      const reply = await chrome.runtime.sendMessage({
        type: "set-custom-publisher", origin, originalOrigin: previous, rule,
      });
      if (!reply?.ok) throw new Error(reply?.reason || "保存失败，请重试。");
      const values = await chrome.storage.local.get(storageKey).catch(() => null);
      if (values) update(values[storageKey]);
      if (fromEditor) dialog.close();
      if (deleted) {
        removed = { origin, rule: deleted };
        status.textContent = "已移除 " + displayDomain(origin);
        focus = undo;
      } else if (restore || fromEditor) {
        if (restore || removed?.origin === origin) {
          removed = null;
          status.textContent = "";
        }
        focus = rows.get(origin)?.editButton || add;
      }
    } catch (failure) {
      (fromEditor ? error : status).textContent = failure.message || "保存失败，请重试。";
      if (!fromEditor) status.classList.add("error");
      if (fromEditor) {
        error.scrollIntoView({ block: "nearest" });
        focus = rule ? save : remove;
      }
    } finally {
      pending = null;
      render();
      focus?.focus();
    }
  }

  function openLinkedGroup() {
    if (location.hash === "#custom-publisher-group") group.open = true;
  }
  window.addEventListener("hashchange", openLinkedGroup);
  openLinkedGroup();
  add.addEventListener("click", () => edit());
  document.addEventListener("click", async event => {
    const site = event.target.closest("[data-adapt-site]")?.dataset.adaptSite;
    if (!site || !loaded) return;
    const tabs = await chrome.tabs.query({ url: "https://*/*" });
    const tab = tabs.sort((a,b) => b.lastAccessed - a.lastAccessed).find(t => CCSitePage.journalSite(URL.parse(t.url)) === site);
    const saved = Object.keys(settings).find(origin => settings[origin]?.type === "publisher" && !settings[origin].removed
      && CCSitePage.journalSite(URL.parse(origin)) === site);
    const host = site.startsWith("publisher:") ? site.slice(10) : CCSitePage.definitions[site === "labs" ? "scholar" : site]?.hosts?.[0];
    const origin = publisherOrigin(tab?.url) || saved || (host ? "https://" + host : "");
    const rule = settings[origin];
    edit(origin, rule?.removed ? null : rule);
    if (!tab && !saved && host) {
      subdomains.checked = true;
      void refreshTabs();
    }
  });
  cancel.addEventListener("click", () => dialog.close());
  remove.addEventListener("click", () => void change(originalOrigin, originalOrigin, null));
  undo.addEventListener("click", () => {
    if (removed) void change(removed.origin, "", removed.rule, true);
  });
  dialog.addEventListener("cancel", event => { if (pending) event.preventDefault(); });
  domain.addEventListener("blur", () => {
    if (domain.value.trim() && !publisherOrigin(domain.value)) fieldError(domain, "请输入域名或网站链接。");
  });
  paths.addEventListener("blur", () => {
    if (!CCSitePage.normalizePublisherPaths(pathLines(paths))) fieldError(paths, "每行填写一个有效路径，例如 /intr。");
  });
  for (const field of [domain, paths, articlePaths]) field.addEventListener("input", () => {
    fieldError(field);
    error.textContent = "";
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!validateSelectors()) return;
    const origin = publisherOrigin(domain.value);
    if (!origin) {
      fieldError(domain, "请输入域名或网站链接。");
      domain.focus();
      return;
    }
    const rule = readRule();
    if (!rule) {
      advanced.open = pathGroup.open = true;
      fieldError(paths, "每行填写一个有效路径，例如 /intr。");
      paths.focus();
      return;
    }
    void change(origin, originalOrigin, rule);
  });

  function update(value) {
    loaded = true;
    settings = normalizeSettings(value);
    render();
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[storageKey]) update(changes[storageKey].newValue);
    if (changes[autoPublisherKey]) discovery.checked = changes[autoPublisherKey].newValue !== false;
  });
  void chrome.storage.local.get(storageKey).then(values => {
    if (!loaded) update(values[storageKey]);
  }).catch(() => { status.textContent = "无法读取自定义出版商，请刷新重试。"; });

  void chrome.storage.local.get(autoPublisherKey).then(values => {
    discovery.checked = values[autoPublisherKey] !== false;
    discovery.disabled = false;
  }).catch(() => { status.textContent = "无法读取自动添加设置，请刷新重试。"; });
  discovery.addEventListener("change", async () => {
    const enabled = discovery.checked;
    discovery.disabled = true;
    try {
      await chrome.storage.local.set({ [autoPublisherKey]: enabled });
    } catch {
      discovery.checked = !enabled;
      status.textContent = "自动添加设置保存失败，请重试。";
    } finally {
      discovery.disabled = false;
    }
  });
})();
