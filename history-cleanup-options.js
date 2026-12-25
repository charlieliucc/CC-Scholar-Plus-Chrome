(() => {
  "use strict";

  const { retentionKey, retentionDays } = CCSearchHistory;
  const retention = document.getElementById("history-retention");
  const open = document.getElementById("history-cleanup-open");
  const dialog = document.getElementById("history-cleanup-dialog");
  const range = document.getElementById("history-cleanup-range");
  const cancel = document.getElementById("history-cleanup-cancel");
  const confirm = document.getElementById("history-cleanup-confirm");
  const preview = document.getElementById("history-cleanup-preview");
  const result = document.getElementById("history-cleanup-result");
  const numberFormat = new Intl.NumberFormat(document.documentElement.lang);
  let savedDays = 0;
  let previewRequest = 0;
  let cleaning = false;

  for (const days of retentionDays) {
    retention.add(new Option("保留 " + days + " 天", days));
    range.add(new Option(days + " 天前的记录", days), range.options[range.length - 1]);
  }

  function showRetention(value) {
    savedDays = retentionDays.includes(value) ? value : 0;
    retention.value = savedDays;
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && Object.hasOwn(changes, retentionKey)) showRetention(changes[retentionKey].newValue);
  });
  chrome.storage.local.get(retentionKey).then(values => {
    showRetention(values[retentionKey]);
    retention.disabled = false;
  }).catch(() => {
    result.textContent = "无法读取自动清理设置，请刷新后重试。";
  });
  retention.addEventListener("change", async () => {
    retention.disabled = true;
    result.textContent = "";
    try {
      await chrome.storage.local.set({ [retentionKey]: Number(retention.value) });
    } catch {
      showRetention(savedDays);
      result.textContent = "无法保存自动清理设置，请重试。";
    } finally {
      retention.disabled = false;
    }
  });

  const selectedDays = () => range.value === "all" ? "all" : Number(range.value);
  const recordCount = count => numberFormat.format(count) + " 条记录";

  async function updatePreview() {
    const request = ++previewRequest;
    confirm.disabled = true;
    preview.textContent = "正在查找记录…";
    try {
      const response = await chrome.runtime.sendMessage({ type: "preview-history-cleanup", days: selectedDays() });
      if (!dialog.open || request !== previewRequest) return;
      if (!response?.ok) throw new Error("History cleanup preview failed");
      const favorites = response.favoriteCount ? "其中收藏 " + numberFormat.format(response.favoriteCount) + " 条。" : "";
      preview.textContent = response.count ? "将清理 " + recordCount(response.count) + "。" + favorites : "没有符合范围的记录。";
      confirm.disabled = response.count === 0;
    } catch {
      if (dialog.open && request === previewRequest) preview.textContent = "无法读取记录，请重新打开后重试。";
    }
  }

  open.addEventListener("click", () => {
    range.value = "30";
    dialog.showModal();
    void updatePreview();
  });
  range.addEventListener("change", updatePreview);
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", event => {
    if (cleaning) event.preventDefault();
  });

  document.getElementById("history-cleanup-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (confirm.disabled) return;
    cleaning = confirm.disabled = cancel.disabled = range.disabled = true;
    preview.textContent = "正在清理…";
    try {
      const response = await chrome.runtime.sendMessage({ type: "clear-search-history", days: selectedDays(), confirmed: true });
      if (!response?.ok) throw new Error("History cleanup failed");
      dialog.close();
      result.textContent = response.count ? "已清理 " + recordCount(response.count) + "。" : "没有符合范围的记录。";
    } catch {
      preview.textContent = "清理未完成，请重试。";
      confirm.disabled = false;
    } finally {
      cleaning = cancel.disabled = range.disabled = false;
    }
  });
})();
