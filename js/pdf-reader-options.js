"use strict";

(() => {
  const field = document.getElementById("pdf-auto-open");
  const status = document.getElementById("pdf-reader-settings-status");
  const key = CCPdfReader.enabledKey;

  async function refresh() {
    const result = await chrome.runtime.sendMessage({ type: "pdf-auto-setting" });
    if (!result?.ok) throw new Error("无法读取 CC 学术阅读器设置。");
    field.checked = result.enabled === true;
    return result.supported;
  }

  async function initialize() {
    try {
      if (await refresh() !== false) field.disabled = false;
      else status.textContent = "当前浏览器不支持自动打开 PDF。";
    } catch (error) {
      status.textContent = error.message;
    }
  }

  field.addEventListener("change", async () => {
    const enabled = field.checked;
    field.disabled = true;
    status.textContent = "";
    try {
      await chrome.storage.local.set({ [key]: enabled });
      if (await refresh() === false && enabled) throw new Error("此浏览器暂不支持自动打开 PDF。");
    } catch (error) {
      await chrome.storage.local.set({ [key]: !enabled }).catch(() => {});
      field.checked = !enabled;
      status.textContent = error.message || "设置保存失败，请重试。";
    } finally {
      field.disabled = false;
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[key] && !field.disabled) void initialize();
  });
  void initialize();
})();
