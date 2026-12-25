"use strict";

(async () => {
  if (window !== window.top) return;
  try {
    const result = await chrome.runtime.sendMessage({ type: "pdf-redirect" });
    if (result?.url) {
      location.replace(result.url);
      return;
    }
  } catch {
    // The extension may have reloaded before this tab was redirected.
  }
  document.getElementById("pdf-open-status").textContent = "无法在 CC 学术阅读器打开此 PDF。";
})();
