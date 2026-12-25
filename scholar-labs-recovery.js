"use strict";

const reasons = {
  login: "Scholar Labs 要求登录。复制原问题，登录后可手动提交。",
  timeout: "等待 Scholar Labs 超时。可复制原问题并手动继续。",
  unavailable: "暂时无法使用 Scholar Labs。原问题可复制。",
  result: "会话已创建，结果页暂时无法打开。原问题可复制。",
  unconfirmed: "尚未确认检索结果。请查看 Scholar Labs 页面，再决定是否手动提交。",
};
const reason = document.getElementById("reason");
const question = document.getElementById("question");
const copy = document.getElementById("copy-question");
const status = document.getElementById("copy-status");
document.getElementById("open-labs").href = CCQuickSearch.formSearches.labs.url;

copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(question.value);
    status.textContent = "已复制问题。";
  } catch {
    question.select();
    status.textContent = "已选中原问题，可手动复制。";
  }
});

void (async () => {
  const tab = await chrome.tabs.getCurrent();
  if (!Number.isInteger(tab?.id)) throw new Error("No recovery tab");
  const key = "labsQuickSearchRecovery:" + tab.id;
  const { [key]: pending } = await chrome.storage.session.get(key);
  if (!pending?.query || location.hash !== "#" + pending.token) throw new Error("No pending query");
  reason.textContent = reasons[pending.reason] || reasons.unconfirmed;
  question.value = pending.query;
  document.getElementById("original-question").hidden = false;
  copy.hidden = false;
})().catch(() => {
  reason.textContent = "这次检索的原问题已不可用。";
});
