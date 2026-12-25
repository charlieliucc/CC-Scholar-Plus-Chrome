"use strict";

(() => {
  const rename = CCPdfRename;
  const permission = { permissions: ["downloads"] };
  const toggle = document.getElementById("pdf-rename-enabled");
  const form = document.getElementById("pdf-rename-form");
  const template = document.getElementById("pdf-rename-template");
  const titleLimit = document.getElementById("pdf-rename-title-limit");
  const preview = document.getElementById("pdf-rename-preview");
  const status = document.getElementById("pdf-rename-status");
  const save = form.querySelector('button[type="submit"]');
  const show = document.getElementById("rename-show");
  let current = rename.defaults;
  let busy = false;

  function draft() {
    return { ...current, template: template.value, titleLimit: titleLimit.valueAsNumber };
  }

  function updatePreview() {
    const data = draft();
    const valid = rename.valid(data);
    preview.textContent = valid ? rename.filename(rename.example, data) || "模板生成的文件名过长。" : "请输入有效模板和标题长度。";
    save.disabled = busy || !valid || !rename.filename(rename.example, data)
      || (data.template.trim() === current.template && data.titleLimit === current.titleLimit);
  }

  async function sync() {
    const [values, granted] = await Promise.all([chrome.storage.local.get(rename.key), chrome.permissions.contains(permission)]);
    current = rename.normalize(values[rename.key]);
    toggle.checked = granted && current.enabled;
    template.value = current.template;
    titleLimit.value = current.titleLimit;
    toggle.disabled = false;
    show.checked = current.showStatus;
    show.disabled = !toggle.checked;
    updatePreview();
  }

  show.addEventListener("change", async () => {
    try {
      busy = true;
      current = { ...current, showStatus: show.checked };
      await chrome.storage.local.set({ [rename.key]: current });
      status.textContent = "";
    } catch { failed(); await sync(); }
    finally { busy = false; }
  });

  function failed() {
    status.textContent = "无法更新下载重命名设置，请重试。";
  }

  toggle.addEventListener("change", async () => {
    const enable = toggle.checked;
    toggle.disabled = true;
    busy = true;
    status.textContent = "";
    try {
      if (enable && !await chrome.permissions.request(permission)) {
        status.textContent = "允许管理下载后即可开启。";
      } else {
        await chrome.storage.local.set({ [rename.key]: { ...current, enabled: enable } });
      }
    } catch {
      failed();
    } finally {
      busy = false;
      await sync().catch(failed);
    }
  });

  form.addEventListener("input", updatePreview);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy || save.disabled || !rename.valid(draft())) return;
    busy = true;
    updatePreview();
    try {
      await chrome.storage.local.set({ [rename.key]: rename.normalize(draft()) });
      status.textContent = "已保存命名格式。";
      await sync();
    } catch {
      failed();
    } finally {
      busy = false;
      updatePreview();
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (!busy && area === "local" && changes[rename.key]) void sync().catch(failed);
  });
  chrome.permissions.onRemoved.addListener(changed => {
    if (!busy && changed.permissions?.includes("downloads")) void sync().catch(failed);
  });
  void sync().catch(failed);
})();
