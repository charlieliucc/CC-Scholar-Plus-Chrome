(() => {
  "use strict";

  const api = CCSettingsBackup;
  const dialog = document.getElementById("backup-dialog");
  const form = document.getElementById("backup-form");
  const input = document.getElementById("backup-file");
  const title = document.getElementById("backup-dialog-title");
  const detail = document.getElementById("backup-detail");
  const journalChoices = document.getElementById("backup-journal-choices");
  const dialogStatus = document.getElementById("backup-dialog-status");
  const confirm = document.getElementById("backup-confirm");
  const cancel = document.getElementById("backup-cancel");
  const modes = {
    journals: {
      status: document.getElementById("journal-package-status"),
      export: document.getElementById("backup-journals-export"),
      import: document.getElementById("backup-journals-import"),
      title: "批量导入",
      warning: "选择要导入的目录。标为「替换」的目录会覆盖本机同一份目录。",
      confirmation: "导入所选目录",
      success: "已批量导入期刊数据。",
    },
    all: {
      status: document.getElementById("backup-status"),
      export: document.getElementById("backup-all-export"),
      import: document.getElementById("backup-all-import"),
      title: "恢复全部设置与数据",
      warning: "将按备份恢复设置、期刊目录和搜索历史。本机网页快照及其关联的历史记录会保留。",
      confirmation: "覆盖并恢复",
      success: "已恢复全部设置与数据。",
    },
    defaults: {
      status: document.getElementById("backup-status"),
      button: document.getElementById("backup-defaults"),
      title: "恢复默认设置",
      warning: "将恢复期刊标注、搜索历史、网页快照、地址栏快搜、划词搜索、PDF 阅读和下载命名的默认设置。本机记录及期刊数据会保留。",
      confirmation: "恢复默认设置",
      progress: "正在恢复默认设置…",
      success: "已恢复默认设置。",
      failure: "无法恢复默认设置，请重试。",
    },
    data: {
      status: document.getElementById("backup-status"),
      button: document.getElementById("backup-clear-data"),
      title: "清空全部数据",
      warning: "将清空本机搜索历史、稍后阅读、摘录、网页快照和导入或编辑的期刊数据。当前设置会保留。此操作无法撤销。",
      confirmation: "清空全部数据",
      progress: "正在清空本机数据…",
      success: "已清空全部本机数据。",
      failure: "无法清空本机数据，请重试。",
    },
  };
  const backupScopes = ["journals", "all"];
  const resetScopes = ["defaults", "data"];
  const buttons = [
    ...backupScopes.flatMap(key => [modes[key].export, modes[key].import]),
    ...resetScopes.map(key => modes[key].button),
  ];
  const resultKey = "settings-backup-result";
  const previousResult = sessionStorage.getItem(resultKey);
  sessionStorage.removeItem(resultKey);
  if (Object.hasOwn(modes, previousResult)) modes[previousResult].status.textContent = modes[previousResult].success;

  let pending;
  let journalPlan = [];
  let readingPlan;
  let scope;
  let busy = false;

  function setBusy(value) {
    busy = value;
    for (const button of buttons) button.disabled = value;
    journalChoices.disabled = value;
    if (dialog.open) {
      cancel.disabled = value;
      updateConfirm();
    }
  }

  function selectedJournals() {
    return [...journalChoices.querySelectorAll("input:checked")].map(input => journalPlan[Number(input.value)]);
  }

  function updateConfirm() {
    confirm.disabled = busy || (scope === "journals" && !selectedJournals().length);
  }

  journalChoices.addEventListener("change", updateConfirm);

  function showStatus(target, message, error = false) {
    target.textContent = message;
    target.classList.toggle("error", error);
  }

  async function download(scope) {
    const status = modes[scope].status;
    setBusy(true);
    showStatus(status, "");
    try {
      if (scope === "journals") {
        await CCJournalPackageDownload.download();
        showStatus(status, "已导出期刊数据包。");
      } else {
        const [data, excerpts] = await Promise.all([chrome.storage.local.get(null), CCExcerptStore.list()]);
        const backup = api.pack(data, scope, excerpts);
        const content = JSON.stringify(backup);
        if (new TextEncoder().encode(content).length > api.maxFullBackupSize) throw new Error("备份超过 48 MB。");
        CCJournalPackageDownload.save(content,
          "cc-research-assistant-backup-" + backup.createdAt.slice(0, 10) + ".json");
        showStatus(status, "已生成备份文件。");
      }
    } catch (error) {
      showStatus(status, scope === "journals" ? error.message || "无法导出期刊数据，请重试。"
        : error.message || "无法导出备份，请重试。", true);
    } finally {
      setBusy(false);
    }
  }

  async function applyRestore() {
    const selected = scope === "journals" ? selectedJournals() : [];
    if (scope === "journals" && !selected.length) return;
    setBusy(true);
    const confirmed = dialog.open;
    const mode = modes[scope];
    const target = confirmed ? dialogStatus : mode.status;
    showStatus(target, mode.progress ?? "正在写入本机数据…");
    try {
      let request;
      if (scope === "journals") {
        request = { type: "import-journal-package", file: pending,
          selected: selected.map(({ id, revision }) => ({ id, revision })) };
      } else if (resetScopes.includes(scope)) {
        request = { type: "reset-local", scope, confirmed };
      } else {
        request = { type: "restore-backup", backup: pending, scope, confirmed, readingImpact: readingPlan.revision };
      }
      const result = await chrome.runtime.sendMessage(request);
      if (!result?.ok) {
        if (result?.reason === "reading-changed" && result.readingPlan) {
          readingPlan = result.readingPlan;
          updateConfirmationDetail(mode);
          throw new Error("本机阅读列表已更新，请查看新的恢复范围后再次确认。");
        }
        const errors = {
          quota: "扩展存储空间不足，当前设置与数据未更改。",
          changed: "本机目录在预览后已更新。请取消并重新导入，以确认替换范围。",
          rollback: "恢复中断，部分数据可能已更改。可重新选择备份文件恢复。",
        };
        throw new Error(errors[result?.reason] ?? mode.failure ?? "无法写入本机数据，请重试。");
      }
      if (scope === "journals") {
        dialog.close();
        showStatus(mode.status, `已导入 ${selected.length} 份期刊目录。`);
        setBusy(false);
      } else {
        sessionStorage.setItem(resultKey, scope);
        location.reload();
      }
    } catch (error) {
      showStatus(target, error.message || "恢复失败，请重试。", true);
      setBusy(false);
    }
  }

  function renderJournalChoices() {
    const number = new Intl.NumberFormat("zh-CN");
    journalChoices.replaceChildren(...journalPlan.map((row, index) => {
      const label = document.createElement("label");
      const check = document.createElement("input");
      check.type = "checkbox";
      check.value = String(index);
      check.checked = true;
      const content = document.createElement("span");
      const name = document.createElement("strong");
      name.textContent = row.label;
      const meta = document.createElement("span");
      meta.className = "field-hint";
      meta.textContent = [row.edition, number.format(row.count) + " 种期刊", row.source || "来源未注明"]
        .filter(Boolean).join(" · ");
      content.append(name, meta);
      const action = document.createElement("span");
      action.className = "journal-package-action";
      action.textContent = row.revision ? "替换" : "新增";
      label.append(check, content, action);
      return label;
    }));
  }

  function updateConfirmationDetail(mode) {
    detail.textContent = mode.warning;
    if (scope !== "all") return;
    const { preserve, kept, added, replaced, removed } = readingPlan;
    detail.append(preserve
      ? ` 备份没有稍后阅读条目，将保留本机的 ${kept} 条。`
      : ` 稍后阅读将新增 ${added} 条、更新 ${replaced} 条、移除 ${removed} 条，另有 ${kept} 条保持原样。`);
    detail.append(pending?.excerpts?.entries.length
      ? " 备份中的摘录将合并到本机。"
      : " 本机摘录会保留。");
  }

  function openConfirmation(mode) {
    title.textContent = mode.title;
    updateConfirmationDetail(mode);
    journalChoices.hidden = scope !== "journals";
    confirm.textContent = mode.confirmation;
    confirm.classList.toggle("danger", scope === "data");
    showStatus(dialogStatus, "");
    dialog.showModal();
    setBusy(false);
  }

  input.addEventListener("change", async () => {
    const [file] = input.files;
    input.value = "";
    if (!file || busy) return;
    const mode = modes[scope];
    setBusy(true);
    showStatus(mode.status, scope === "journals" ? "正在读取期刊数据包…" : "正在检查备份…");
    try {
      const limit = scope === "journals" ? api.maxFileSize : api.maxFullBackupSize;
      if (file.size > limit) throw new Error(`文件超过 ${limit / (1024 * 1024)} MB。`);
      let backup;
      try {
        backup = JSON.parse(await file.text());
      } catch {
        throw new Error("文件不是有效的 JSON。");
      }
      if (scope === "journals") {
        const directories = api.readJournalPackage(backup);
        journalPlan = await api.journalPlan(directories, await chrome.storage.local.get(api.journalDataKeys));
        renderJournalChoices();
      } else {
        const data = api.read(backup, scope);
        readingPlan = api.readingRestorePlan(data, await chrome.storage.local.get(null));
      }
      pending = backup;
      showStatus(mode.status, "");
      openConfirmation(mode);
    } catch (error) {
      pending = undefined;
      showStatus(mode.status, error.message || "无法读取备份，请重试。", true);
      setBusy(false);
    }
  });

  for (const key of backupScopes) {
    const mode = modes[key];
    mode.export.addEventListener("click", () => void download(key));
    mode.import.addEventListener("click", () => {
      scope = key;
      showStatus(mode.status, "");
      input.click();
    });
  }
  for (const key of resetScopes) {
    const mode = modes[key];
    mode.button.addEventListener("click", () => {
      scope = key;
      showStatus(mode.status, "");
      openConfirmation(mode);
    });
  }
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", event => {
    if (busy) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    pending = undefined;
    journalPlan = [];
    readingPlan = undefined;
    journalChoices.replaceChildren();
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!busy && dialog.open && (resetScopes.includes(scope) || pending)) void applyRestore();
  });
})();
