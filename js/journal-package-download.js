"use strict";

globalThis.CCJournalPackageDownload = (() => {
  function save(content, filename) {
    const url = URL.createObjectURL(new Blob([content], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }

  async function download() {
    const result = await chrome.runtime.sendMessage({ type: "export-journal-package" });
    if (!result?.ok) throw new Error(result?.error || "无法导出期刊数据，请重试。");
    save(result.content, result.filename);
  }

  return { save, download };
})();
