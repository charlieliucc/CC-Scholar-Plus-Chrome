"use strict";

function attachJournalUpdateMenu(trigger, actions) {
  const template = document.getElementById("journal-update-template");
  const menu = template.content.firstElementChild.cloneNode(true);
  trigger.after(menu);
  trigger.classList.add("journal-update-trigger");
  trigger.popoverTargetElement = menu;
  let tracking;

  function position() {
    const anchor = trigger.getBoundingClientRect();
    const { clientWidth, clientHeight } = document.documentElement;
    if (!trigger.isConnected || anchor.bottom <= 0 || anchor.top >= clientHeight) {
      tracking?.abort();
      if (menu.matches(":popover-open")) menu.hidePopover();
      return;
    }

    const gap = 5;
    const inset = 8;
    const below = clientHeight - anchor.bottom - gap - inset;
    const above = anchor.top - gap - inset;
    const naturalHeight = menu.scrollHeight + menu.offsetHeight - menu.clientHeight;
    const openAbove = naturalHeight > below && above > below;
    menu.style.maxBlockSize = Math.max(0, openAbove ? above : below) + "px";
    const aligned = trigger.closest(".directory-add")
      ? anchor.left + (anchor.width - menu.offsetWidth) / 2
      : anchor.right - menu.offsetWidth;
    menu.style.left = Math.max(inset, Math.min(aligned, clientWidth - menu.offsetWidth - inset)) + "px";
    menu.style.top = (openAbove ? anchor.top - menu.offsetHeight - gap : anchor.bottom + gap) + "px";
  }

  trigger.addEventListener("click", event => {
    event.preventDefault();
    if (menu.matches(":popover-open")) {
      menu.hidePopover();
      return;
    }
    // Keep native light dismissal and focus handling, with explicit placement for
    // browsers that support popovers but lack CSS anchor positioning.
    trigger.focus({ preventScroll: true });
    menu.showPopover({ source: trigger });
    tracking = new AbortController();
    const { signal } = tracking;
    position();
    window.addEventListener("resize", position, { signal });
    window.addEventListener("scroll", position, { signal, capture: true });
  });
  menu.addEventListener("beforetoggle", event => {
    if (event.newState === "closed") tracking?.abort();
  });

  for (const button of menu.querySelectorAll("button")) {
    button.addEventListener("click", () => {
      menu.hidePopover();
      trigger.focus({ preventScroll: true });
      actions[button.dataset.importSource]();
    });
  }
}

const openJournalLink = (() => {
  const dialog = document.getElementById("journal-link-dialog");
  const form = document.getElementById("journal-link-form");
  const fields = document.getElementById("journal-link-fields");
  const directoryLabel = document.getElementById("journal-link-directory");
  const nameField = document.getElementById("journal-link-name-field");
  const nameInput = document.getElementById("journal-link-name");
  const urlInput = document.getElementById("journal-link-url");
  const yearInput = document.getElementById("journal-link-year");
  const yearLabel = document.getElementById("journal-link-year-label");
  const status = document.getElementById("journal-link-status");
  const submit = document.getElementById("journal-link-submit");
  const cancel = document.getElementById("journal-link-cancel");
  const jcrKey = CCJcr.storageKey;
  const jcrTimeKey = jcrKey + "ImportedAt";
  const jifKey = CCJcr.jifStorageKey;
  const maxBytes = 15 * 1024 * 1024;
  let directory;
  let download;
  let preview;
  let saving = false;

  function show(message, error = false) {
    status.textContent = message;
    status.classList.toggle("error", error);
  }

  function updateControls() {
    fields.disabled = submit.disabled = Boolean(download) || saving;
    cancel.disabled = saving;
    submit.textContent = preview ? "确认导入" : "读取表格";
  }

  function responseFilename(response, url, signature) {
    const type = response.headers.get("content-type") ?? "";
    const path = new URL(response.url || url).pathname;
    let name;
    try { name = decodeURIComponent(path.split("/").at(-1)); }
    catch { name = ""; }
    const xlsx = signature?.[0] === 0x50 && signature?.[1] === 0x4b
      && signature?.[2] === 0x03 && signature?.[3] === 0x04;
    const csv = /\.csv$/i.test(name) || /\b(?:text\/csv|application\/csv|text\/plain)\b/i.test(type)
      || /filename="?[^";]*\.csv(?:[";]|$)/i.test(response.headers.get("content-disposition") ?? "");
    if (xlsx) return /\.xlsx$/i.test(name) ? name : "链接导入.xlsx";
    if (csv) return /\.csv$/i.test(name) ? name : "链接导入.csv";
    throw new Error("链接须直接返回 Excel（.xlsx）或 UTF-8 CSV 文件。");
  }

  async function downloadTable(url, signal) {
    let response;
    try {
      response = await fetch(url, { signal, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      throw new Error("无法下载文件，请检查网络或表格下载链接。");
    }
    if (!response.ok) throw new Error("下载失败（HTTP " + response.status + "）。");
    if (!response.body || /\b(?:text\/html|application\/xhtml\+xml)\b/i.test(response.headers.get("content-type") ?? "")) {
      throw new Error("该链接返回了网页，请填写表格的直接下载链接。");
    }
    if (Number(response.headers.get("content-length")) > maxBytes) throw new Error("文件不能超过 15 MB。");
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel();
          throw new Error("文件不能超过 15 MB。");
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    // A ZIP header can be split across network chunks.
    const data = new Blob(chunks);
    const signature = new Uint8Array(await data.slice(0, 4).arrayBuffer());
    const filename = responseFilename(response, url, signature);
    return { workbook: await readWorkbook(new File([data], filename)), filename };
  }

  function yearEntry(datasets, year) {
    return datasets?.find(entry => entry.year === year);
  }

  async function prepareAnnualLink(kind, workbook, filename, period) {
    const year = Number(period);
    const errors = [];
    let jcr;
    let jif;
    try {
      jcr = importJcrWorkbook(workbook, filename, period, undefined, { useEnteredYear: true });
    } catch (error) {
      errors.push("JCR 分区：" + error.message);
    }
    try {
      jif = importJifWorkbook(workbook, filename, period);
    } catch (error) {
      errors.push("JIF：" + error.message);
    }
    if (!jcr && !jif) throw new Error(errors.join("\n"));
    const stored = await chrome.storage.local.get([jcrKey, jcrTimeKey, jifKey]);
    const activeJcr = stored[jcrKey];
    const activeJif = yearEntry(stored[jifKey], year);
    const summary = [];
    if (jcr) {
      const journalCount = jcr.journals.filter(row => row[2].length).length;
      summary.push(period + " 年 JCR 分区 · " + number.format(journalCount) + " 种期刊 · " + number.format(jcr.count) + " 条学科分区");
      if (activeJcr) summary.push("将替换当前 " + activeJcr.year + " 年 JCR 目录。");
    }
    if (jif) {
      const journalCount = jif.journals.filter(row => row[2]).length;
      summary.push(period + " 年 JIF · " + number.format(journalCount) + " 种期刊");
      if (activeJif) summary.push("将替换已有的 " + period + " 年 JIF 数据。");
    }
    if (!(kind === "jcr" ? jcr : jif)) summary.push("表格没有可导入的" + (kind === "jcr" ? " JCR 分区。" : " JIF。"));
    return {
      summary: summary.join("\n"),
      async save() {
        const current = await chrome.storage.local.get([jcrKey, jcrTimeKey, jifKey]);
        const jifDatasets = current[jifKey] ?? [];
        if ((jcr && (current[jcrTimeKey] !== stored[jcrTimeKey] || JSON.stringify(current[jcrKey]) !== JSON.stringify(activeJcr)))
            || (jif && JSON.stringify(yearEntry(jifDatasets, year)) !== JSON.stringify(activeJif))) {
          throw new Error("目录在预览后已更新，请重新读取并确认。");
        }
        const updates = {};
        if (jcr) {
          updates[jcrKey] = jcr;
          updates[jcrTimeKey] = new Date().toISOString();
        }
        if (jif) updates[jifKey] = [...jifDatasets.filter(entry => entry.year !== year), jif];
        await saveStorage(updates);
        const imported = [jcr && "JCR 分区", jif && "JIF"].filter(Boolean).join("和");
        return "已从链接导入 " + period + " 年 " + imported + "。";
      },
    };
  }

  async function readDirectoryState(target) {
    if (target.kind === "custom") {
      const entries = await readCustomEntries();
      return { dataset: entries.find(entry => entry.id === target.id), entries };
    }
    const stored = await chrome.storage.local.get([target.storageKey, target.timeKey]);
    return { dataset: stored[target.storageKey], updatedAt: stored[target.timeKey] };
  }

  async function prepareDirectoryLink(target, workbook, filename, period, requestedName) {
    const dataset = importKinds[target.kind].parse(workbook, filename, period);
    const state = await readDirectoryState(target);
    const label = target.kind === "custom"
      ? customImportName(target, dataset, requestedName, state.entries)
      : target.label;
    const summary = [label + " · " + period + " · " + number.format(dataset.journals.length) + " 种期刊"];
    if (state.dataset) summary.push("将替换当前目录中的记录。");
    return {
      summary: summary.join("\n"),
      async save() {
        const current = await readDirectoryState(target);
        if ((target.entry && !current.dataset) || current.updatedAt !== state.updatedAt
          || JSON.stringify(current.dataset) !== JSON.stringify(state.dataset)) {
          throw new Error("目录在预览后已更新，请重新读取并确认。");
        }
        await saveImportedDirectory(target, dataset, period, label);
        return "已从链接导入 " + label + "。";
      },
    };
  }

  async function readLink() {
    const url = URL.parse(urlInput.value.trim());
    if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      throw new Error("请输入可直接下载的 HTTP 或 HTTPS 链接。");
    }
    const target = directory;
    const period = requireJournalPeriod(yearInput, target.kind);
    const requestedName = nameInput.value;
    const controller = new AbortController();
    download = controller;
    updateControls();
    show("正在下载并读取表格…");
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);
      const { workbook, filename } = await downloadTable(url.href, signal);
      const result = target.kind === "jcr" || target.kind === "jif"
        ? await prepareAnnualLink(target.kind, workbook, filename, period)
        : await prepareDirectoryLink(target, workbook, filename, period, requestedName);
      if (download !== controller) return;
      preview = result;
      show(result.summary);
    } catch (error) {
      if (download === controller) show(error.name === "TimeoutError" ? "下载超时，请重试。" : error.message, true);
    } finally {
      if (download === controller) {
        download = undefined;
        updateControls();
      }
    }
  }

  async function importPreview() {
    const target = preview;
    saving = true;
    updateControls();
    try {
      const notice = await navigator.locks.request(CCJcr.journalLock, target.save);
      document.getElementById(directory.kind === "jif" ? "jif-status" : "directory-management-status").textContent = notice;
      dialog.close();
    } catch (error) {
      preview = undefined;
      show(error.message, true);
    } finally {
      saving = false;
      updateControls();
    }
  }

  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", event => { if (saving) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    download?.abort();
    directory = download = preview = undefined;
    form.reset();
    show("");
    updateControls();
  });
  form.addEventListener("input", () => {
    preview = undefined;
    show("");
    updateControls();
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!directory || download || saving) return;
    if (preview) void importPreview();
    else void readLink().catch(error => show(error.message, true));
  });

  return target => {
    directory = target;
    directoryLabel.textContent = target.label;
    nameField.hidden = nameInput.disabled = target.kind !== "custom";
    nameInput.value = target.entry?.name ?? "";
    configureJournalPeriod(yearInput, yearLabel, target.kind, directoryPeriod(target));
    dialog.showModal();
  };
})();
