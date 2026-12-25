"use strict";

(() => {
  const { definitions, manualChoices, storageKey, normalizeSettings, originPattern, publisherOrigin, siteRule, official, publisherForUrl } = CCSitePage;
  const name = document.getElementById("current-site-name");
  const selectToggle = document.getElementById("mirror-select-toggle");
  const controls = document.getElementById("mirror-controls");
  const select = document.getElementById("mirror-select");
  const ruleHint = document.getElementById("mirror-rule-hint");
  const action = document.getElementById("mirror-enable");
  const cancel = document.getElementById("mirror-cancel");
  const status = document.getElementById("mirror-status");
  const siteHint = document.getElementById("current-site-hint");
  const manage = document.getElementById("mirror-manage");
  const pickerLink = document.getElementById("publisher-start");
  pickerLink.addEventListener("click", async event => {
    event.preventDefault();
    try {
      await CCStartPublisherPicker(tabId, pageAddress);
      window.close();
    } catch {
      siteHint.hidden = false;
      siteHint.textContent = "无法启动点选，请刷新目标网页后重试。";
    }
  });
  const noChoice = "unselected";
  const customChoice = "custom-publisher";
  let tabId;
  let pageAddress;
  let pdf;
  let origin;
  let pattern;
  let canChoose = false;
  let detected = null;
  let active = false;
  let busy = true;
  let appliedChoice = "";
  let customRule;
  let pendingAction = "";
  let siteMessage = "";

  const placeholder = new Option("请选择", noChoice);
  placeholder.disabled = true;
  const customOption = new Option("自定义出版商规则", customChoice);
  select.add(placeholder);
  select.add(new Option(manualChoices.journal, "journal"));
  select.add(new Option("自动识别", ""));
  select.add(customOption);
  for (const [label, publishers] of [["学术平台", false], ["出版商", true]]) {
    const group = document.createElement("optgroup");
    group.label = label;
    for (const [site, title] of Object.entries(manualChoices)) {
      if (site !== "journal" && site.startsWith("publisher:") === publishers) group.append(new Option(title, site));
    }
    select.append(group);
  }

  function feedback(message = "", error = false) {
    status.textContent = message;
    status.hidden = !message;
    status.dataset.error = String(error);
  }

  function selectedChoice() {
    if (customRule || active) return appliedChoice;
    return detected ? "" : noChoice;
  }

  function activeRuleStatus() {
    if (!active) return "";
    if (appliedChoice === customChoice) return "已启用自定义出版商规则";
    if (appliedChoice === "journal") return "已启用通用规则";
    return "已按 " + (manualChoices[appliedChoice] || "自动识别") + " 启用";
  }

  function render() {
    const label = detected?.site === "journal" ? detected.publisher : definitions[detected?.site]?.label;
    const pdfLabel = { local: "本地 PDF", online: "PDF 文档" }[pdf?.kind];
    name.textContent = pdfLabel || label || (pattern ? new URL(origin).hostname : "当前页面");
    selectToggle.hidden = !canChoose;
    selectToggle.disabled = busy;
    selectToggle.querySelector("span").textContent = customRule || active ? "识别方式" : "手动选择站点";

    const changed = select.value !== appliedChoice;
    const stopping = active && !changed;
    select.disabled = busy;
    cancel.disabled = Boolean(pendingAction);
    action.disabled = busy || select.value === noChoice;
    action.dataset.enabled = String(stopping);
    action.textContent = pendingAction || (stopping ? "停用当前站点" : active ? "更新识别方式" : "启用当前站点");
    ruleHint.hidden = select.value !== "journal";
    const start = document.getElementById("publisher-start");
    start.hidden = !pattern || busy || !publisherOrigin(origin) || (active && !customRule && appliedChoice !== "journal");
    start.textContent = customRule || official(URL.parse(pageAddress)) ? "修改本站识别标注规则" : "添加本站识别标注规则";
    manage.hidden = !customRule && !active;
    manage.href = customRule ? "setting.html#custom-publisher-group" : "setting.html#site-mirrors";

    const ruleStatus = activeRuleStatus();
    const matched = Boolean(detected?.kind || detected?.article);
    const journalMessage = {
      matched: "已匹配本机期刊目录。",
      unmatched: "已识别期刊，本机目录未匹配。",
      unknown: "当前页没有可用的刊名或 ISSN。",
    }[detected?.journalStatus];
    siteHint.textContent = siteMessage || (active && !matched ? "当前页尚未匹配到检索结果或论文。"
      : [detected?.article && ruleStatus, journalMessage].filter(Boolean).join(" "));
    siteHint.hidden = !siteHint.textContent;
    renderCurrentPage({
      kind: detected?.kind, canSave: Boolean(pattern), recognized: Boolean(detected),
      paper: detected?.article, tabId, original: detected?.original, ruleStatus, pdf,
    });
  }

  function showControls(open) {
    controls.hidden = !open;
    selectToggle.setAttribute("aria-expanded", String(open));
    feedback();
    if (open) {
      select.value = selectedChoice();
      render();
      select.focus();
    } else {
      selectToggle.focus();
    }
  }

  function identify(choice) {
    return CCArticleTab.probe(tabId, pageAddress, choice);
  }

  async function pageUrl(tab) {
    const url = URL.parse(tab?.url);
    if (url || tab?.id == null) return url;
    try {
      const [page] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => location.href });
      return URL.parse(page?.result);
    } catch {
      return null;
    }
  }

  async function readRule(url) {
    const preference = normalizeSettings((await chrome.storage.local.get(storageKey))[storageKey]);
    const rule = siteRule(preference, url);
    customRule = rule?.type === "publisher" && !rule.removed ? rule : undefined;
    active = rule !== undefined && rule.enabled !== false && await chrome.permissions.contains({ origins: [pattern] });
    appliedChoice = customRule ? customChoice : (active ? rule : "");
    customOption.hidden = !customRule;
    if (customRule && !Object.hasOwn(preference, origin)) {
      canChoose = false;
      siteMessage = customRule.enabled ? "此子域名使用已启用的自定义出版商规则。" : "此子域名的自定义出版商规则已停用。";
    }
  }

  async function init() {
    pdf = null;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      tabId = tab?.id;
      pageAddress = origin = pattern = null;
      detected = null;
      canChoose = false;
      active = false;
      appliedChoice = "";
      customRule = undefined;
      siteMessage = "";
      if (tabId == null) return;
      const tabState = { tabId, url: tab.url };
      const pdfPage = await chrome.runtime.sendMessage({ type: "pdf-current-page", ...tabState }).catch(() => null);
      if (pdfPage?.kind) pdf = { ...tabState, kind: pdfPage.kind };
      if (pdf && pdf.kind !== "picker") return;
      const url = await pageUrl(tab);
      pageAddress = url?.href;
      origin = url?.origin;
      pattern = originPattern(pageAddress);
      if (!pattern) return;
      const site = official(url);
      if (site) {
        await readRule(url);
        const search = CCSearchHistory.scholarSearch(url) || CCSearchHistory.databaseSearch(url)
          || CCSearchHistory.publisherSearch(url);
        const match = search ? { kind: "results" } : await identify(customRule?.enabled ? customRule : site).catch(() => null);
        detected = { ...match, site, kind: match?.kind, publisher: publisherForUrl(url) };
        return;
      }
      canChoose = true;
      await readRule(url);
      detected = await identify(customRule?.enabled ? customRule : appliedChoice === customChoice ? "" : appliedChoice);
    } catch {
      if (canChoose) siteMessage = "自动识别暂不可用，可以手动选择。";
    } finally {
      busy = false;
      if (!canChoose) {
        controls.hidden = true;
        selectToggle.setAttribute("aria-expanded", "false");
      }
      select.value = selectedChoice();
      render();
    }
  }

  selectToggle.addEventListener("click", () => showControls(controls.hidden));
  cancel.addEventListener("click", () => showControls(false));
  controls.addEventListener("keydown", event => {
    if (event.key === "Escape" && !pendingAction) {
      event.preventDefault();
      event.stopPropagation();
      showControls(false);
    }
  });
  select.addEventListener("change", () => {
    feedback();
    render();
  });

  action.addEventListener("click", async () => {
    const choice = select.value;
    if (busy || choice === noChoice) return;
    const enable = !active || choice !== appliedChoice;
    const manual = choice === customChoice ? "" : choice;
    const publisher = choice === customChoice
      || Boolean(!manual && detected?.site === "journal" && publisherOrigin(origin) === origin);
    busy = true;
    pendingAction = active && enable ? "正在更新…" : enable ? "正在启用…" : "正在停用…";
    feedback();
    render();
    try {
      const result = await chrome.runtime.sendMessage({ type: "set-mirror-site", tabId, origin, enable, manual, publisher });
      if (!result?.ok) throw new Error("Could not register mirror");
      siteMessage = "";
      await readRule(URL.parse(pageAddress));
      detected = await identify(enable ? customRule || manual : "").catch(() => null);
      select.value = selectedChoice();
      if (enable && result.refresh) siteMessage = activeRuleStatus() + "。刷新页面后可使用。";
      if (!enable) siteMessage = "已停用当前站点。";
    } catch {
      feedback("无法更新当前站点，请重试。", true);
      return;
    } finally {
      pendingAction = "";
      busy = false;
      render();
    }
    showControls(false);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[storageKey] && !busy) {
      busy = true;
      void init();
    }
  });
  void init();
})();
