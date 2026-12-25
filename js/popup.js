"use strict";

const status = document.getElementById("popup-status");

function setStatus(target, message, error) {
  target.toggleAttribute("data-error", error);
  target.textContent = message;
  target.hidden = !message;
}

function showStatus(message, error = false) {
  setStatus(status, message, error);
}

document.getElementById("settings").addEventListener("click", async () => {
  try {
    await chrome.runtime.openOptionsPage();
    window.close();
  } catch {
    showStatus("无法打开设置，请重试。", true);
  }
});

const journalLookup = document.getElementById("journal-lookup-form");
const journalQuery = document.getElementById("journal-lookup-query");
const journalSubmit = journalLookup.querySelector("button");
const journalName = document.getElementById("journal-lookup-name");
const journalStatus = document.getElementById("journal-lookup-status");
const journalDetails = document.getElementById("journal-lookup-details");
const journalSettings = document.getElementById("journal-lookup-settings");
let journalRequest = 0;

function showJournalLookup({ name = "", message = "", details, showSettings = false } = {}) {
  journalName.textContent = name;
  journalStatus.textContent = message;
  journalDetails.hidden = !details;
  journalDetails.replaceChildren(...(details ? [details] : []));
  journalDetails.scrollTop = 0;
  journalSettings.hidden = !showSettings;
}

journalQuery.addEventListener("input", () => {
  journalRequest++;
  journalSubmit.disabled = !journalQuery.value.trim();
  showJournalLookup();
});

journalLookup.addEventListener("submit", async event => {
  event.preventDefault();
  const query = journalQuery.value.trim();
  if (!query) return;
  const request = ++journalRequest;
  showJournalLookup({ message: "正在查询…" });
  const result = await chrome.runtime.sendMessage({ type: "lookup-manual-journal", query }).catch(() => null);
  if (request !== journalRequest) return;
  const name = result?.journal?.name || result?.core?.[0] || result?.impact?.name || result?.custom?.[0]?.journal[0];
  if (!result || result.error) {
    showJournalLookup({ message: "查询失败，请重试。" });
  } else if (!result.hasData) {
    showJournalLookup({ message: "请先导入期刊数据。", showSettings: true });
  } else if (result.ambiguous) {
    showJournalLookup({ message: "找到多个相近刊名，请输入完整刊名或 ISSN。" });
  } else if (!name) {
    showJournalLookup({ message: "本机目录未找到匹配的期刊。请核对完整刊名或 ISSN。" });
  } else {
    const { details } = CCArticlePopup.journalMetrics(result);
    showJournalLookup({ name, details, message: result.approximate ? "近似匹配，请核对刊名。" : "" });
  }
});

const saveSearchButton = document.getElementById("save-current-search");
const snapshotButton = document.getElementById("capture-web-snapshot");
const snapshotHistoryLink = document.getElementById("snapshot-history");
const journalLink = document.getElementById("current-journal");
const currentPageActions = document.getElementById("current-page-actions");
const pageTools = currentPageActions.parentElement;
const pageType = document.getElementById("current-page-type");
const currentSite = document.querySelector(".current-site");
const articleUtilities = document.getElementById("article-utilities");

function renderCurrentPage({ kind, canSave, recognized, paper, tabId, original, ruleStatus, pdf }) {
  const kindLabel = { results: "检索结果页", detail: "文章详情页", publication: "期刊页面" }[kind];
  pageType.hidden = pdf?.kind === "local" || pdf?.kind === "online";
  pageType.textContent = pageType.hidden ? "" : ([kindLabel, ruleStatus].filter(Boolean).join(" · ")
    || (recognized ? "学术网站" : canSave ? "未识别为学术网站" : "此页面无法识别或保存。"));
  currentPdf = pdf;
  openPdf.hidden = !pdf;
  openPdfLabel.textContent = pdf?.kind === "picker" ? "在 CC 学术阅读器中选择 PDF" : "用 CC 学术阅读器打开";
  currentSite.classList.toggle("is-article", Boolean(paper));
  const manualCapture = canSave && !kind && !recognized;
  currentPageActions.classList.toggle("manual-capture-actions", manualCapture);
  const actionsContainer = canSave && !manualCapture && !paper ? currentSite : pageTools;
  if (currentPageActions.parentElement !== actionsContainer) {
    if (actionsContainer === pageTools) pageTools.prepend(currentPageActions);
    else actionsContainer.append(currentPageActions);
  }
  if (manualCapture) saveSearchButton.setAttribute("aria-haspopup", "dialog");
  else saveSearchButton.removeAttribute("aria-haspopup");
  const snapshotContainer = paper ? articleUtilities : currentPageActions;
  if (snapshotButton.parentElement !== snapshotContainer) snapshotContainer.append(snapshotButton);
  saveSearchButton.hidden = !canSave || kind === "detail" || kind === "publication" || Boolean(paper);
  snapshotButton.hidden = !canSave;
  currentPageActions.hidden = Boolean(paper) || (!canSave && kind !== "detail" && kind !== "publication");
  journalLink.hidden = Boolean(paper) || (kind !== "detail" && kind !== "publication");
  saveSearchButton.classList.toggle("context-primary", journalLink.hidden);
  CCArticlePopup.render(paper, tabId, original);
}

CCSearchSaveUI.connect(saveSearchButton, { notify: showStatus });

const snapshotLabel = snapshotButton.querySelector("strong");

snapshotButton.addEventListener("click", async () => {
  snapshotButton.disabled = true;
  snapshotLabel.textContent = "正在保存…";
  showStatus("");
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const response = await chrome.runtime.sendMessage({ type: "capture-web-snapshot", tabId: tab?.id });
    const reasons = {
      page: "当前页面无法保存为网页快照。",
      loading: "请等网页加载完成后重试。",
      changed: "页面已切换，请在当前网页重新保存。",
      busy: "此网页正在保存。",
      size: "网页超过 30 MB，无法保存快照。",
      quota: "本机空间不足，无法保存快照。",
    };
    if (response?.ok) {
      showStatus("已保存网页快照。");
      const historyLink = document.createElement("a");
      historyLink.href = snapshotHistoryLink.href;
      historyLink.textContent = "查看网页快照";
      status.append(" ", historyLink);
    } else {
      showStatus(reasons[response?.reason] ?? "网页快照保存失败，请重试。", true);
    }
  } catch {
    showStatus("网页快照保存失败，请重试。", true);
  } finally {
    snapshotLabel.textContent = "保存网页快照";
    snapshotButton.disabled = false;
  }
});

const openPdf = document.getElementById("open-pdf-current");
const openPdfLabel = openPdf.querySelector("strong");
let currentPdf;
openPdf.addEventListener("click", async () => {
  if (!currentPdf) return;
  openPdf.disabled = true;
  showStatus("");
  try {
    const result = await chrome.runtime.sendMessage({ type: "pdf-open-current", ...currentPdf });
    if (!result?.ok) throw new Error();
    window.close();
  } catch {
    showStatus("无法用 CC 学术阅读器打开，请重试。", true);
    openPdf.disabled = false;
  }
});
