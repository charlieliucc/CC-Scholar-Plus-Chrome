"use strict";

function updateJifJournal(year, previous, updated) {
  const key = CCJcr.jifStorageKey;
  return navigator.locks.request(CCJcr.journalLock, async () => {
    const { [key]: datasets = [] } = await chrome.storage.local.get(key);
    const current = datasets.find(dataset => dataset.year === year);
    const journals = current?.journals ?? [];
    const original = JSON.stringify(previous);
    const index = previous ? journals.findIndex(row => JSON.stringify(row) === original) : -1;
    if (previous && index < 0) throw new Error("这条 JIF 记录已更新，请重新打开后再操作。");

    let nextJournals;
    if (updated) {
      const identifiers = new Set(updated[1]);
      const addedIssns = updated[1].filter(issn => !previous?.[1].includes(issn));
      const nameKey = CCJcr.journalKey(updated[0]);
      const others = journals.filter((_, position) => position !== index);
      if (others.some(row => row[1].length === identifiers.size
        && row[1].every(issn => identifiers.has(issn)) && CCJcr.journalKey(row[0]) === nameKey)) {
        throw new Error("该年度已有同名且同 ISSN 的期刊。");
      }
      if (addedIssns.length && others.some(row => row[1].some(issn => addedIssns.includes(issn)))) {
        throw new Error("该年度已有期刊使用这个 ISSN。");
      }
      nextJournals = previous ? journals.with(index, updated) : [...journals, updated];
    } else {
      nextJournals = journals.filter((_, position) => position !== index);
    }

    const next = datasets.filter(dataset => dataset.year !== year);
    if (nextJournals.length) next.push({ year, filename: "手动添加", ...current, journals: nextJournals });
    await saveStorage({ [key]: next });
  });
}

(() => {
  const key = CCJcr.jifStorageKey;
  const summary = document.getElementById("jif-summary");
  const input = document.getElementById("jif-file");
  const picker = document.getElementById("jif-import");
  const status = document.getElementById("jif-status");
  const yearSelect = document.getElementById("jif-year");
  const view = document.getElementById("jif-view");
  const dialog = document.getElementById("jif-import-dialog");
  const form = document.getElementById("jif-import-form");
  const fields = document.getElementById("jif-import-fields");
  const firstYear = document.getElementById("jif-file-year-1");
  const firstYearLabel = document.getElementById("jif-first-year-label");
  const yearFields = document.getElementById("jif-file-years");
  const importStatus = document.getElementById("jif-import-status");
  const previewList = document.getElementById("jif-import-preview");
  const submit = document.getElementById("jif-import-submit");
  const cancel = document.getElementById("jif-import-cancel");
  let selected = [];
  let previewRequest;
  let preview;
  let firstYearEdited = false;
  let saving = false;
  let datasets = [];
  let viewing;

  function render(value) {
    datasets = [...(value ?? [])].sort((a, b) => b.year - a.year);
    const years = datasets.map(dataset => String(dataset.year));
    const selected = yearSelect.value;
    yearSelect.replaceChildren(...years.map(year => new Option(year + " 年", year)));
    if (years.includes(selected)) yearSelect.value = selected;
    yearSelect.hidden = years.length < 2;
    view.disabled = !years.length;
    picker.textContent = years.length ? "更新…" : "导入…";
    picker.setAttribute("aria-label", years.length ? "更新期刊影响因子" : "导入或手动添加期刊影响因子");
    summary.textContent = years.length ? years.join("、") + " 年 · 本机数据" : "暂无本机数据";
    if (viewing) {
      viewing.dataset = datasets.find(dataset => dataset.year === viewing.year);
      viewer.refresh(viewing);
    }
  }

  view.addEventListener("click", () => {
    const dataset = datasets.find(entry => String(entry.year) === yearSelect.value);
    if (!dataset) return;
    viewing = { kind: "jif", label: dataset.year + " 年 JIF", year: dataset.year, dataset, view };
    viewer.open(viewing);
  });
  document.getElementById("directory-view").addEventListener("close", () => {
    if (viewing && view.disabled && document.activeElement === document.body) document.getElementById("journal-management-link").focus();
    viewing = undefined;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[key]) render(changes[key].newValue);
  });
  void chrome.storage.local.get(key).then(values => {
    render(values[key]);
    picker.disabled = false;
  }, () => {
    summary.textContent = status.textContent = "无法读取本机 JIF 数据";
  });

  function show(message, error = false) {
    importStatus.textContent = message;
    importStatus.classList.toggle("error", error);
  }

  function syncActions() {
    fields.disabled = cancel.disabled = saving;
    submit.disabled = saving || Boolean(previewRequest) || !selected.length;
    submit.textContent = !preview ? "预览导入" : preview.previous.size ? "确认替换" : "导入";
  }

  function clearPreview() {
    preview = undefined;
    previewList.replaceChildren();
    previewList.hidden = true;
    show("");
    syncActions();
  }

  function showPreview(updates, previous) {
    const affected = new Map(previous.filter(dataset => updates.has(dataset.year))
      .map(dataset => [dataset.year, dataset]));
    preview = { updates, previous: affected };
    previewList.replaceChildren(...[...updates.values()].map(dataset => {
      const row = document.createElement("li");
      const local = affected.get(dataset.year);
      const count = dataset.journals.length;
      row.textContent = local
        ? `${dataset.year} 年 · 替换整年数据 · 现有 ${local.journals.length} 种期刊 → 导入 ${count} 种`
        : `${dataset.year} 年 · 新增 · ${count} 种期刊`;
      return row;
    }));
    previewList.hidden = false;
  }

  function buildYearField(entry, index) {
    const wrapper = document.createElement("div");
    wrapper.className = "form-field";
    const label = document.createElement("label");
    const year = document.createElement("input");
    year.id = label.htmlFor = "jif-file-year-" + (index + 1);
    year.className = "journal-period";
    year.type = "text";
    year.maxLength = 24;
    configureJournalPeriod(year, label, "jif", entry.suggestedYear, " · " + entry.file.name);
    entry.year = year;
    wrapper.append(label, year);
    return wrapper;
  }

  const targetDirectory = () => ({ kind: "jif", label: "期刊影响因子（JIF）", defaultYear: yearSelect.value });
  attachJournalUpdateMenu(picker, {
    file: () => {
      firstYearEdited = false;
      configureJournalPeriod(firstYear, firstYearLabel, "jif", yearSelect.value);
      dialog.showModal();
    },
    manual: () => addJournal(targetDirectory()),
    link: () => openJournalLink(targetDirectory()),
  });
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", event => { if (saving) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    selected = [];
    previewRequest = undefined;
    form.reset();
    yearFields.replaceChildren();
    yearFields.hidden = true;
    clearPreview();
  });
  firstYear.addEventListener("input", () => {
    firstYearEdited = true;
    clearPreview();
  });
  yearFields.addEventListener("input", clearPreview);

  input.addEventListener("change", async () => {
    const files = [...input.files];
    previewRequest = files;
    selected = [];
    yearFields.replaceChildren();
    yearFields.hidden = true;
    firstYearLabel.textContent = "数据年份";
    if (!firstYearEdited) firstYear.value = files.length > 1 ? "" : yearSelect.value;
    clearPreview();
    show(files.length ? "正在读取表头…" : "");
    const selection = [];
    let currentFile;
    try {
      for (const file of files) {
        currentFile = file;
        const workbook = await readWorkbook(file);
        if (previewRequest !== files) return;
        const suggestedYear = inferJifYear(workbook) ?? (files.length === 1 ? yearSelect.value : "");
        selection.push({ file, suggestedYear });
      }
      const [first, ...additional] = selection;
      if (first) {
        first.year = firstYear;
        if (!firstYearEdited) firstYear.value = first.suggestedYear;
        if (additional.length) firstYearLabel.textContent = "数据年份 · " + first.file.name;
      }
      yearFields.replaceChildren(...additional.map((entry, index) => buildYearField(entry, index + 1)));
      yearFields.hidden = !additional.length;
      selected = selection;
      show("");
    } catch (error) {
      if (previewRequest === files) show(currentFile.name + "：" + error.message, true);
    } finally {
      if (previewRequest === files) {
        previewRequest = undefined;
        syncActions();
      }
    }
  });

  async function preparePreview() {
    let years;
    try {
      years = selected.map(entry => requireJournalPeriod(entry.year, "jif"));
    } catch (error) {
      show(error.message, true);
      return;
    }
    if (new Set(years).size !== years.length) {
      show("一次只能导入每个年度的一份 JIF 表。", true);
      return;
    }
    saving = true;
    syncActions();
    show("正在读取 JIF…");
    let currentFile;
    try {
      const updates = new Map();
      for (const { file, year } of selected) {
        currentFile = file;
        const workbook = await readWorkbook(file);
        const dataset = importJifWorkbook(workbook, file.name, year.value);
        updates.set(dataset.year, dataset);
      }
      currentFile = undefined;
      const { [key]: previous = [] } = await chrome.storage.local.get(key);
      showPreview(updates, previous);
      show("");
    } catch (error) {
      const message = error instanceof Error ? error.message : "无法读取 JIF，请重试。";
      show(currentFile ? currentFile.name + "：" + message : message, true);
    } finally {
      saving = false;
      syncActions();
      if (preview) previewList.focus();
      else submit.focus({ preventScroll: true });
    }
  }

  async function importPreview() {
    const { updates, previous } = preview;
    saving = true;
    syncActions();
    show("正在导入 JIF…");
    try {
      const saved = await navigator.locks.request(CCJcr.journalLock, async () => {
        const { [key]: stored = [] } = await chrome.storage.local.get(key);
        const latest = new Map(stored.map(dataset => [dataset.year, dataset]));
        const changed = [...updates.keys()].some(year =>
          JSON.stringify(latest.get(year)) !== JSON.stringify(previous.get(year)));
        if (changed) {
          showPreview(updates, stored);
          return false;
        }
        const datasets = [...stored.filter(dataset => !updates.has(dataset.year)), ...updates.values()];
        await saveStorage({ [key]: datasets });
        return true;
      });
      if (!saved) {
        show("本机 JIF 数据已更新，请核对新的预览后再确认。");
        return;
      }
      status.textContent = "已导入 " + [...updates.keys()].sort((a, b) => b - a).join("、") + " 年 JIF。";
      dialog.close();
    } catch (error) {
      show(error instanceof Error ? error.message : "无法导入 JIF，请重试。", true);
    } finally {
      saving = false;
      syncActions();
      if (dialog.open && preview.previous !== previous) previewList.focus();
      else if (dialog.open) submit.focus({ preventScroll: true });
    }
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (previewRequest || saving || !selected.length) return;
    if (preview) void importPreview();
    else void preparePreview();
  });
})();
