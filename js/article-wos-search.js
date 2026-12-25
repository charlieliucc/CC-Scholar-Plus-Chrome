"use strict";

const expression = document.getElementById("wos-query");
const copy = document.getElementById("wos-copy");
const status = document.getElementById("wos-copy-status");

void chrome.runtime.sendMessage({ type: "article-wos-query" }).then(query => {
  if (!query) return;
  expression.value = query;
  document.getElementById("wos-search-title").hidden = false;
  copy.hidden = false;
}).catch(() => {});

copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(expression.value);
    status.textContent = "已复制检索式。";
  } catch {
    expression.focus();
    expression.select();
    status.textContent = "请复制已选中的检索式。";
  }
  status.hidden = false;
});
