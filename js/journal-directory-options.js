"use strict";

const number = new Intl.NumberFormat("zh-CN");
const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });

const importKinds = {
  jcr: {
    accept: ".xlsx,.csv,text/csv",
    format: "Excel（.xlsx）或 UTF-8 CSV（.csv），最大 15 MB。",
    locate: locateHeader,
    suggest: jcrColumns,
    parse: (workbook, filename, year, selection) => importJcrWorkbook(workbook, filename, year, selection, { useEnteredYear: true }),
    columns: { name: "期刊名", category: "学科", quartile: "JIF 分区", rank: "JIF 排名", issn: "ISSN", eissn: "eISSN", edition: "引用索引" },
    required: ["name", "category"],
    either: ["quartile", "rank"],
    hint: "选择期刊名、学科，以及 JIF 分区或排名列。可同时读取分区和排名。",
    values: "分区为 Q1–Q4，排名形如 15/120。",
  },
  core: {
    accept: ".xlsx,.csv,text/csv",
    format: "Excel 工作簿（.xlsx）或 UTF-8 CSV（.csv），最大 15 MB。",
    locate: locateCoreHeader,
    suggest: coreColumns,
    parse: importCoreWorkbook,
    columns: { name: "期刊名", aliases: "曾用名" },
    required: ["name"],
    hint: "选择期刊名所在列。曾用名可选，同一格里的多个名称用分号分隔。",
  },
  custom: {
    accept: ".xlsx,.csv,text/csv",
    format: "Excel 工作簿（.xlsx）或 UTF-8 CSV（.csv），最大 15 MB。一个文件可包含多个期刊，更新时替换整份目录。",
    locate: locateCustomHeader,
    suggest: customColumns,
    parse: (workbook, filename, period, selection) => importCustomWorkbook(workbook, filename, selection, /^\d{4}$/.test(period) ? period : ""),
    columns: { name: "期刊名", partition: "分区", impact: "影响因子", issn: "ISSN", eissn: "eISSN", category: "学科", year: "年份", color: "颜色" },
    required: ["name"],
    hint: "期刊名必填，其余列可选。",
    values: "同一期刊可按学科或年份分行。颜色使用 #RRGGBB（如 #2563EB），留空使用默认色。",
    resource: { label: "下载 CSV 模板", href: "data/custom-journal-template.csv", download: true },
    prompt: `请读取我上传或粘贴的期刊目录（例如 PDF、扫描件、表格或文本），整理为 CC 学术助手可直接导入的 UTF-8 CSV。请生成可下载的「自定义期刊.csv」文件。如果无法生成文件，请只输出 CSV 内容，不加 Markdown 代码围栏或说明。

首行使用以下表头，并保持列的顺序
期刊名,ISSN,eISSN,学科,分区,影响因子,年份,颜色

- 提取所有页面的期刊条目，忽略页眉、页脚、重复表头和说明。识别扫描件和跨页表格时，保留期刊与所属分类的对应关系。无法确认的刊名或分类请先向我核实。
- 每条记录占一行，保留八列，用英文逗号分隔。字段含逗号、引号或换行时，用英文双引号包住字段，字段内的双引号写成两个。
- 期刊名必填，按原文填写。其余字段都可留空，保留列位置。分区或层级沿用原文（例如 1 区、Q1、A 类）。有大类和小类时分别成行，在「学科」中写明类型和学科名称。整份目录共用的明确数据年份可填到各行。
- 保留 ISSN 的前导零。影响因子填非负数字，年份填 1900–2099 的四位数。如果我指定了标签配色，把颜色转换为 #RRGGBB，同一分类使用同一颜色。其余情况将颜色留空。
- 不编造缺失数据。同一期刊的不同学科或年份分别保留。同刊、同学科、同年份的信息相互冲突时，请先向我核实。

请根据我上传的附件或下面粘贴的原始列表整理
`,
  },
};

const fixedDirectories = [
  { type: "jcr", kind: "jcr", label: "JCR 分区", storageKey: CCJcr.storageKey },
  ...Object.entries(CCCnkiCore.directories).map(([type, directory]) => ({ ...directory, type, kind: "core" })),
];
const byKey = new Map();
for (const directory of fixedDirectories) {
  directory.timeKey = directory.storageKey + "ImportedAt";
  byKey.set(directory.storageKey, directory);
  byKey.set(directory.timeKey, directory);
}
const storageKeys = [
  ...byKey.keys(),
  CCJcr.customKey,
  CCJcr.customKey + "ImportedAt",
  CCJcr.customListKey,
];
const list = document.getElementById("directory-list");
const listStatus = document.getElementById("directory-status");
const managementList = document.getElementById("directory-management-list");
const managementStatus = document.getElementById("directory-management-status");
const addCustom = document.getElementById("directory-add-custom");
const directoryView = document.getElementById("directory-view");
const dialog = document.getElementById("directory-dialog");
const form = document.getElementById("directory-form");
const fields = document.getElementById("directory-fields");
const fileInput = document.getElementById("directory-file");
const nameField = document.getElementById("directory-name-field");
const nameInput = document.getElementById("directory-name");
const workbookFields = document.getElementById("workbook-fields");
const sheetField = document.getElementById("sheet-field");
const sheetSelect = document.getElementById("directory-sheet");
const headerInput = document.getElementById("directory-header-row");
const columnFields = document.getElementById("column-fields");
const versionField = document.getElementById("version-field");
const versionInput = document.getElementById("directory-version");
const versionLabel = document.getElementById("directory-version-label");
const versionHint = document.getElementById("directory-version-hint");
const resource = document.getElementById("directory-resource");
const copyPrompt = document.getElementById("directory-copy-prompt");
const download = document.getElementById("directory-download");
const deleteDirectory = document.getElementById("directory-delete");
const submit = document.getElementById("directory-submit");
const cancel = document.getElementById("directory-cancel");
const status = document.getElementById("import-status");
const values = {};
const customRows = new Map();
let session;
let ready = false;
const viewer = createJournalDirectoryView({ activeDataset, describe, editJournal, addJournal });
const editor = createJournalEditor({
  getJournals: directory => activeDataset(directory)?.journals ?? [],
  save: saveJournal,
  remove: removeJournal,
});

function showStatus(text, error = false) {
  status.textContent = text;
  status.classList.toggle("error", error);
}

function activeDataset(directory) {
  if (directory.kind === "jif") return directory.dataset;
  if (directory.kind === "custom") return directory.entry ?? null;
  return values[directory.storageKey] ?? null;
}

function directoryPeriod(directory, dataset = activeDataset(directory)) {
  if (directory.kind === "jif") return directory.year ?? directory.defaultYear;
  return directory.kind === "jcr" ? dataset?.year : dataset?.version;
}

function describe(directory) {
  const dataset = activeDataset(directory);
  if (!dataset) return directory.kind === "jcr" ? "尚未导入本机 JCR 目录" : "尚未导入";
  if (directory.kind === "jif") return number.format(dataset.journals.length) + " 种期刊";
  if (directory.kind === "custom") {
    return [dataset.version, dataset.filename, number.format(dataset.journals.length) + " 种期刊"].filter(Boolean).join(" · ");
  }
  const version = directory.kind === "jcr" ? dataset.year + " 年数据" : dataset.version;
  return [version, number.format(dataset.journals.length) + " 种期刊",
    directory.kind === "jcr" ? number.format(dataset.count) + " 条学科分区" : "",
    "本机数据"].filter(Boolean).join(" · ");
}

function updatedAt(directory) {
  if (directory.kind === "custom") return directory.entry?.updatedAt ?? "";
  return values[directory.timeKey] ?? "";
}

function renderRow(directory) {
  const updated = updatedAt(directory);
  const date = updated ? new Date(updated) : null;
  const validTime = date !== null && Number.isFinite(date.getTime());
  directory.summary.textContent = describe(directory);
  directory.dateRow.hidden = !validTime;
  directory.time.textContent = validTime ? dateFormat.format(date) : "";
  if (validTime) directory.time.setAttribute("datetime", date.toISOString());
  else directory.time.removeAttribute("datetime");
  directory.managementTitle.textContent = directory.label;
  const hasData = Boolean(activeDataset(directory));
  directory.action.textContent = hasData ? "更新…" : "导入…";
  directory.action.setAttribute("aria-label", (hasData ? "更新 " : "导入 ") + directory.label);
}

function buildRow(directory) {
  const row = document.createElement("li");
  row.className = "directory-row";
  const info = document.createElement("div");
  const title = document.createElement("h4");
  title.textContent = directory.label;
  const summary = document.createElement("p");
  summary.textContent = "正在读取…";
  const dateRow = document.createElement("p");
  dateRow.className = "directory-date";
  dateRow.hidden = true;
  const time = document.createElement("time");
  dateRow.append("上次更新 ", time);
  info.append(title, summary, dateRow);
  const view = document.createElement("button");
  view.type = "button";
  view.className = "secondary";
  view.disabled = !ready;
  view.textContent = "查看列表";
  view.setAttribute("aria-label", "查看 " + directory.label + " 列表");
  view.addEventListener("click", () => viewer.open(directory));
  const actions = document.createElement("div");
  actions.className = "directory-row-actions";
  actions.append(view, journalLabelSwitch(directory.type, directory.label, directory.id));
  row.append(info, actions);
  Object.assign(directory, { summary, dateRow, time, view });
  return row;
}

function buildManagementRow(directory) {
  const row = document.createElement("li");
  row.className = "directory-row";
  row.dataset.directoryManagementRow = "";
  const managementTitle = document.createElement("h5");
  const action = document.createElement("button");
  action.type = "button";
  action.className = "secondary";
  action.disabled = !ready;
  const actions = document.createElement("div");
  actions.className = "directory-row-actions";
  actions.append(action);
  row.append(managementTitle, actions);
  attachDirectoryUpdateMenu(action, () => directory);
  Object.assign(directory, { managementTitle, action });
  return row;
}

function renderList() {
  const directories = [...fixedDirectories, ...customRows.values()];
  list.replaceChildren(...directories.map(buildRow));
  for (const row of managementList.querySelectorAll("[data-directory-management-row]")) row.remove();
  managementList.prepend(...directories.map(buildManagementRow));
  for (const directory of directories) renderRow(directory);
  addCustom.disabled = !ready;
}

attachDirectoryUpdateMenu(addCustom, () => ({ ...newCustomDirectory(), action: addCustom }));

function newCustomDirectory() {
  return {
    type: "custom", kind: "custom", id: CCJcr.customId(), entry: null,
    label: "自定义期刊", storageKey: CCJcr.customListKey,
  };
}

function attachDirectoryUpdateMenu(trigger, makeDirectory) {
  attachJournalUpdateMenu(trigger, {
    file: () => openDirectory(makeDirectory()),
    manual: () => addJournal(makeDirectory()),
    link: () => openJournalLink(makeDirectory()),
  });
}

async function readCustomEntries() {
  return CCJcr.customDirectories(await chrome.storage.local.get([CCJcr.customKey, CCJcr.customListKey]));
}

async function saveCustomJournalLabel(id, enabled) {
  await navigator.locks.request(CCJcr.journalLock, async () => {
    const key = CCJournalPreferences.customLabelsKey;
    const stored = await chrome.storage.local.get([CCJcr.customKey, CCJcr.customListKey, key]);
    if (!CCJcr.customDirectories(stored).some(entry => entry.id === id)) throw new Error("该目录已删除。");
    await saveStorage({ [key]: { ...stored[key], [id]: enabled } });
  });
}

function syncCustomDirectories() {
  const entries = CCJcr.customDirectories(values);
  const seen = new Set();
  for (const entry of entries) {
    let directory = customRows.get(entry.id);
    if (!directory) {
      directory = { type: "custom", kind: "custom", id: entry.id, entry, storageKey: CCJcr.customListKey };
      customRows.set(entry.id, directory);
    }
    directory.entry = entry;
    directory.label = entry.name;
    seen.add(entry.id);
  }
  for (const id of [...customRows.keys()]) if (!seen.has(id)) customRows.delete(id);
}

const changed = new Set();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  const affected = new Set();
  let customChanged = false;
  for (const [key, change] of Object.entries(changes)) {
    if (key === CCJcr.customListKey || key === CCJcr.customKey) {
      values[key] = change.newValue;
      customChanged = true;
      continue;
    }
    if (!byKey.has(key)) continue;
    changed.add(key);
    values[key] = change.newValue;
    affected.add(byKey.get(key));
  }
  if (customChanged) {
    syncCustomDirectories();
    renderList();
    for (const directory of customRows.values()) viewer.refresh(directory);
  }
  for (const directory of affected) {
    renderRow(directory);
    viewer.refresh(directory);
  }
  if (session && affected.has(session.directory)) renderCurrent(session);
});

async function migrateLegacyCustom() {
  if (values[CCJcr.customListKey] !== undefined || !values[CCJcr.customKey]?.journals?.length) return;
  await navigator.locks.request(CCJcr.journalLock, async () => {
    const stored = await chrome.storage.local.get([CCJcr.customListKey, CCJcr.customKey, CCJcr.customKey + "ImportedAt"]);
    if (stored[CCJcr.customListKey] !== undefined || !stored[CCJcr.customKey]?.journals?.length) return;
    const [entry] = CCJcr.customDirectories(stored);
    entry.updatedAt = stored[CCJcr.customKey + "ImportedAt"] ?? new Date().toISOString();
    try {
      await chrome.storage.local.set({ [CCJcr.customListKey]: [entry] });
      values[CCJcr.customListKey] = [entry];
      await chrome.storage.local.remove(CCJcr.customKey);
    } catch {
      // The legacy dataset stays readable through CCJcr.customDirectories.
    }
  });
}

void chrome.storage.local.get(storageKeys)
  .then(async stored => {
    for (const key of storageKeys) {
      if (!changed.has(key) && stored[key] !== undefined) values[key] = stored[key];
    }
    await migrateLegacyCustom();
    syncCustomDirectories();
    ready = true;
    renderList();
  })
  .catch(() => {
    listStatus.textContent = managementStatus.textContent = "无法读取期刊目录，请刷新设置页后重试。";
  });

function renderCurrent({ directory }) {
  const dataset = activeDataset(directory);
  const hasData = Boolean(dataset);
  const isNewCustom = directory.kind === "custom" && !directory.entry;
  document.getElementById("directory-dialog-title").textContent = "上传文件";
  document.getElementById("directory-current").textContent = hasData
    ? directory.label + " · " + describe(directory) : directory.label;
  download.hidden = directory.kind !== "core" || !hasData;
  deleteDirectory.hidden = directory.kind !== "custom" || isNewCustom;
}

function openDirectory(directory) {
  const { kind } = directory;
  const defaultVersion = normalizeJournalPeriod(kind, directoryPeriod(directory));
  session = { directory, config: importKinds[directory.kind], defaultVersion, versionEdited: false, readId: 0, busy: false };
  const { config } = session;
  form.reset();
  workbookFields.hidden = true;
  columnFields.replaceChildren();
  sheetSelect.replaceChildren();
  fileInput.accept = config.accept;
  nameField.hidden = kind !== "custom";
  nameInput.value = directory.entry?.name ?? "";
  versionField.hidden = false;
  configureJournalPeriod(versionInput, versionLabel, kind, defaultVersion);
  versionHint.textContent = kind === "custom" ? "填单一年份时，会补到表中未注明年份的记录。" : "";
  document.getElementById("directory-format").textContent = config.format;
  document.getElementById("column-hint").textContent = config.hint;
  document.getElementById("column-format").textContent = config.values ?? "";
  resource.hidden = !config.resource;
  copyPrompt.hidden = !config.prompt;
  if (config.resource) {
    resource.textContent = config.resource.label;
    resource.href = config.resource.href;
    resource.toggleAttribute("download", Boolean(config.resource.download));
    resource.target = config.resource.download ? "" : "_blank";
    resource.rel = "noopener noreferrer";
  }
  renderCurrent(session);
  syncActions();
  showStatus("");
  dialog.showModal();
}

async function readWorkbook(file) {
  const csv = /\.csv$/i.test(file.name);
  if (file.size > 15 * 1024 * 1024 || (!/\.xlsx$/i.test(file.name) && !csv)) {
    throw new Error("请选择支持的文件格式，文件大小须在 15 MB 以内。");
  }
  const bytes = await file.arrayBuffer();
  if (!csv) return XLSX.read(bytes);
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("CSV 文件需要使用 UTF-8 编码。");
  }
  return XLSX.read(text, { type: "string", raw: true });
}

function canRename(target) {
  return Boolean(target) && target.directory.kind === "custom" && Boolean(target.directory.entry);
}

function submitLabel() {
  if (!session) return "导入";
  const { directory } = session;
  if (!session.range) return canRename(session) ? "保存名称" : "导入";
  const isNewCustom = directory.kind === "custom" && !directory.entry;
  if (isNewCustom) return "创建目录";
  return activeDataset(directory) ? "更新目录" : "导入";
}

function syncActions() {
  const busy = Boolean(session?.busy);
  fields.disabled = busy;
  submit.disabled = busy || (!session?.range && !canRename(session));
  submit.textContent = submitLabel();
  cancel.disabled = busy;
  download.disabled = busy;
  copyPrompt.disabled = busy;
  deleteDirectory.disabled = busy;
}

fileInput.addEventListener("change", async () => {
  const current = session;
  const request = ++current.readId;
  const file = fileInput.files[0];
  current.range = undefined;
  current.workbook = undefined;
  workbookFields.hidden = true;
  if (!current.versionEdited) versionInput.value = current.defaultVersion;
  syncActions();
  showStatus("");
  if (!file) return;
  showStatus("正在读取表格…");
  try {
    const workbook = await readWorkbook(file);
    if (session !== current || current.readId !== request) return;
    const names = workbook.SheetNames.filter(name => workbook.Sheets[name]?.["!ref"]);
    if (!names.length) throw new Error("文件中没有可读取的工作表。");
    current.workbook = workbook;
    current.filename = file.name;
    if (current.directory.kind === "custom" && !current.directory.entry && !CCJcr.clean(nameInput.value)) {
      nameInput.value = CCJcr.customName(file.name);
    }
    sheetSelect.replaceChildren(...names.map(name => new Option(name, name)));
    sheetField.hidden = names.length === 1;
    sheetSelect.value = names.find(name => {
      const sheet = workbook.Sheets[name];
      try {
        const range = journalSheetRange(sheet);
        const preview = journalSheetRows(sheet, range, range.s.r, Math.min(range.s.r + 19, range.e.r));
        return Boolean(current.config.locate(preview));
      } catch {
        return false;
      }
    }) ?? names[0];
    workbookFields.hidden = false;
    updateSheet();
  } catch (error) {
    if (session === current && current.readId === request) showStatus(error.message, true);
  }
});

function updateSheet() {
  const current = session;
  const sheet = current.workbook.Sheets[sheetSelect.value];
  current.range = undefined;
  columnFields.replaceChildren();
  showStatus("");
  try {
    const range = journalSheetRange(sheet);
    const preview = journalSheetRows(sheet, range, range.s.r, Math.min(range.s.r + 19, range.e.r));
    const detected = current.config.locate(preview);
    current.range = range;
    headerInput.max = String(range.e.r + 1);
    headerInput.value = String(range.s.r + (detected?.position ?? 0) + 1);
    updateColumns();
  } catch (error) {
    headerInput.value = "";
    showStatus(error.message, true);
  }
  syncActions();
}

sheetSelect.addEventListener("change", updateSheet);
headerInput.addEventListener("change", () => {
  if (session.range && headerInput.validity.valid) {
    showStatus("");
    updateColumns();
  }
});

function updateColumns() {
  const current = session;
  const { range, config, workbook } = current;
  const sheet = workbook.Sheets[sheetSelect.value];
  const headerRow = Number(headerInput.value);
  const row = headerRow ? headerRow - 1 : range.s.r;
  const labels = journalSheetRows(sheet, range, row, row)[0] ?? [];
  current.headings = headerRow ? labels : [];
  const detected = headerRow ? config.suggest(labels) : null;
  const available = Array.from({ length: range.e.c - range.s.c + 1 }, (_, index) => {
    const letter = XLSX.utils.encode_col(range.s.c + index);
    return [String(index), [letter + " 列", clean(labels[index]).slice(0, 90)].filter(Boolean).join(" · ")];
  });
  columnFields.replaceChildren(...Object.entries(config.columns).map(([key, label]) => {
    const wrapper = document.createElement("div");
    wrapper.className = "form-field";
    const name = document.createElement("label");
    name.htmlFor = "column-" + key;
    name.textContent = label;
    const select = document.createElement("select");
    select.id = name.htmlFor;
    select.dataset.field = key;
    select.required = config.required.includes(key);
    select.append(new Option(select.required ? "选择一列" : "不读取", ""));
    for (const [value, text] of available) select.add(new Option(text, value));
    if (detected?.[key] >= 0) select.value = String(detected[key]);
    wrapper.append(name, select);
    return wrapper;
  }));
  current.mappedHeaderRow = headerRow;
  suggestJcrYear();
}

function selectedColumns() {
  return Object.fromEntries([...columnFields.querySelectorAll("select")].map(select =>
    [select.dataset.field, select.value === "" ? -1 : Number(select.value)]));
}

function suggestJcrYear() {
  const { directory, headings, versionEdited, defaultVersion } = session;
  if (directory.kind !== "jcr" || versionEdited) return;
  let year;
  try {
    year = yearForJcrColumns(headings, selectedColumns());
  } catch {
    // The parser reports conflicting years when the user submits.
  }
  versionInput.value = year ?? defaultVersion;
}

versionInput.addEventListener("input", () => {
  session.versionEdited = true;
  showStatus("");
});

columnFields.addEventListener("change", () => {
  showStatus("");
  suggestJcrYear();
});

async function runAction(action) {
  const current = session;
  if (!current || current.busy) return;
  current.busy = true;
  syncActions();
  try {
    await navigator.locks.request(CCJcr.journalLock, () => action(current));
  } catch (error) {
    showStatus(error instanceof Error ? error.message : "无法更新目录，请重试。", true);
  } finally {
    current.busy = false;
    if (session === current) syncActions();
  }
}

function closeWithNotice(notice) {
  managementStatus.textContent = notice;
  dialog.close();
}

function saveStorage(items) {
  return chrome.storage.local.set(items).catch(() => {
    throw new Error("无法保存到 Chrome 本机存储。请检查扩展存储空间。");
  });
}

function customImportName(directory, dataset, requestedName, entries) {
  const name = clean(requestedName) || directory.entry?.name || CCJcr.customName(dataset.filename);
  if (name.length > 60) throw new Error("目录名称不能超过 60 个字符。");
  if (entries.some(entry => entry.id !== directory.id && clean(entry.name) === name)) {
    throw new Error("已有同名的自定义期刊目录。");
  }
  return name;
}

// Call with the journal storage lock held.
async function saveImportedDirectory(directory, dataset, period, requestedName) {
  const updatedAt = new Date().toISOString();
  if (directory.kind !== "custom") {
    await saveStorage({ [directory.storageKey]: dataset, [directory.timeKey]: updatedAt });
    const omitted = dataset.omitted ? "，略过 " + number.format(dataset.omitted) + " 条缺少明确分区的记录" : "";
    return "已更新 " + directory.label + omitted + "。";
  }
  const entries = await readCustomEntries();
  const name = customImportName(directory, dataset, requestedName, entries);
  const existing = entries.some(item => item.id === directory.id);
  if (directory.entry && !existing) throw new Error("该目录已删除，请重新打开设置。");
  const entry = {
    id: directory.id, name, filename: dataset.filename, version: period, journals: dataset.journals, updatedAt,
    ...(dataset.source ? { source: dataset.source } : {}),
  };
  const next = existing ? entries.map(item => item.id === directory.id ? entry : item) : [...entries, entry];
  await saveStorage({ [CCJcr.customListKey]: next });
  return "已" + (existing ? "更新 " : "创建 ") + name + "。";
}

form.addEventListener("submit", event => {
  event.preventDefault();
  if (!session) return;
  if (!session.range) {
    if (!canRename(session)) return;
    void runAction(async ({ directory }) => {
      const name = CCJcr.clean(nameInput.value);
      if (!name) throw new Error("请填写目录名称。");
      if (name.length > 60) throw new Error("目录名称不能超过 60 个字符。");
      const entries = await readCustomEntries();
      if (entries.some(entry => entry.id !== directory.id && CCJcr.clean(entry.name) === name)) {
        throw new Error("已有同名的自定义期刊目录。");
      }
      await saveStorage({ [CCJcr.customListKey]: entries.map(entry => entry.id === directory.id ? { ...entry, name } : entry) });
      closeWithNotice("已重命名为 " + name + "。");
    });
    return;
  }
  let period;
  try {
    period = requireJournalPeriod(versionInput, session.directory.kind);
  } catch (error) {
    showStatus(error.message, true);
    return;
  }
  void runAction(async ({ directory, config, workbook, filename, mappedHeaderRow }) => {
    const headerRow = Number(headerInput.value);
    if (headerRow !== mappedHeaderRow) throw new Error("请确认表头行和所选列。");
    const columns = selectedColumns();
    if (config.either && !config.either.some(key => columns[key] >= 0)) {
      throw new Error("请选择" + config.either.map(key => config.columns[key]).join("或") + "所在列。");
    }
    const mapped = Object.values(columns).filter(index => index >= 0);
    if (new Set(mapped).size !== mapped.length) throw new Error("每个字段需要选择不同的列。");
    showStatus("正在校验并导入…");
    const dataset = config.parse(workbook, filename, period, { sheetName: sheetSelect.value, headerRow, columns });
    closeWithNotice(await saveImportedDirectory(directory, dataset, period, nameInput.value));
  });
});

function locateJournal(dataset, journal) {
  let index = dataset.journals.indexOf(journal);
  if (index < 0) index = dataset.journals.findIndex(item => JSON.stringify(item) === JSON.stringify(journal));
  return index;
}

async function writeJournals(directory, dataset, journals, customEntries) {
  if (directory.kind === "custom") {
    const updatedAt = new Date().toISOString();
    const next = customEntries.map(entry => entry.id === directory.id ? { ...entry, journals, updatedAt } : entry);
    await saveStorage({ [CCJcr.customListKey]: next });
    return;
  }
  const next = { ...dataset, journals };
  if (directory.kind === "jcr") {
    next.count = journals.reduce((sum, entry) => sum + (entry[2]?.length ?? 0), 0);
  }
  await saveStorage({ [directory.storageKey]: next, [directory.timeKey]: new Date().toISOString() });
}

function sameAddedJournal(kind, first, second) {
  if (kind === "core") return CCCnkiCore.key(first[0]) === CCCnkiCore.key(second[0]);
  return CCJcr.journalKey(first[0]) === CCJcr.journalKey(second[0])
    && first[1].length === second[1].length && first[1].every(issn => second[1].includes(issn));
}

// Call with the journal storage lock held.
async function addDirectoryJournal(directory, dataset, journal, period, requestedName) {
  const kind = directory.kind;
  if (!dataset && kind === "custom" && directory.entry) throw new Error("该目录已删除，请重新打开设置。");
  const current = directoryPeriod(directory, dataset ?? null);
  const customAnnual = kind === "custom" && /^\d{4}$/.test(period);
  if (current && normalizeJournalPeriod(kind, current) !== period && !customAnnual) {
    throw new Error("当前目录的年份为 " + current + "。请填写相同年份，或通过上传文件、从链接添加来更新整份目录。");
  }
  if (dataset?.journals.some(row => sameAddedJournal(kind, row, journal))) {
    throw new Error("目录中已有这条期刊记录。");
  }
  const next = { filename: "手动添加", ...dataset, journals: [...(dataset?.journals ?? []), journal] };
  if (kind === "jcr") {
    next.year = Number(period);
    next.count = next.journals.reduce((total, row) => total + row[2].length, 0);
  } else {
    next.version = current || period;
  }
  const notice = await saveImportedDirectory(directory, next, next.version, requestedName);
  const feedback = directoryView.open ? listStatus : managementStatus;
  feedback.textContent = dataset ? "已添加《" + journal[0] + "》。" : notice;
}

function updateJournal(directory, journal, updated, period, name) {
  return navigator.locks.request(CCJcr.journalLock, async () => {
    const customEntries = directory.kind === "custom" ? await readCustomEntries() : undefined;
    const dataset = customEntries
      ? customEntries.find(entry => entry.id === directory.id)
      : (await chrome.storage.local.get(directory.storageKey))[directory.storageKey];
    if (!journal) {
      await addDirectoryJournal(directory, dataset, updated, period, name);
      return;
    }
    if (!dataset) throw new Error("目录数据已更新，请重新打开编辑。");
    const index = locateJournal(dataset, journal);
    if (index < 0) throw new Error("这条记录已不存在或已更新，请重新打开列表。");
    const journals = updated
      ? dataset.journals.with(index, updated)
      : dataset.journals.filter((_, position) => position !== index);
    await writeJournals(directory, dataset, journals, customEntries);
  });
}

async function saveJournal(directory, journal, updated, period, name) {
  if (directory.kind === "jif") {
    await updateJifJournal(journal ? directory.year : Number(period), journal, updated);
    if (!journal) {
      const feedback = directoryView.open ? listStatus : document.getElementById("jif-status");
      feedback.textContent = "已添加《" + updated[0] + "》的 " + period + " 年 JIF。";
    }
    return;
  }
  return updateJournal(directory, journal, updated, period, name);
}

function removeJournal(directory, journal) {
  if (directory.kind === "jif") return updateJifJournal(directory.year, journal);
  return updateJournal(directory, journal);
}

function editJournal(directory, journal) {
  editor.open(directory, journal);
}

function addJournal(directory) {
  editor.open(directory, null);
}

copyPrompt.addEventListener("click", async () => {
  const current = session;
  if (!current?.config.prompt) return;
  try {
    await navigator.clipboard.writeText(current.config.prompt);
    if (session === current) showStatus("已复制 AI 整理提示词。");
  } catch {
    if (session === current) showStatus("复制失败，请重试。", true);
  }
});

download.addEventListener("click", () => void runAction(({ directory }) => {
  const workbook = XLSX.utils.book_new();
  const rows = [["期刊名", "曾用名"], ...activeDataset(directory).journals.map(([name, aliases]) => [name, aliases.join("；")])];
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), "期刊目录");
  XLSX.writeFile(workbook, directory.label + "期刊目录.xlsx");
}));

deleteDirectory.addEventListener("click", () => {
  const current = session;
  if (!current || current.directory.kind !== "custom" || !current.directory.entry) return;
  const { directory } = current;
  if (!window.confirm("删除自定义期刊目录「" + directory.label + "」及其全部期刊数据？")) return;
  void runAction(async () => {
    const next = (await readCustomEntries()).filter(entry => entry.id !== directory.id);
    const key = CCJournalPreferences.customLabelsKey;
    const { [key]: overrides = {} } = await chrome.storage.local.get(key);
    const updated = { [CCJcr.customListKey]: next };
    if (Object.hasOwn(overrides, directory.id)) {
      delete overrides[directory.id];
      updated[key] = overrides;
    }
    await saveStorage(updated);
    closeWithNotice("已删除 " + directory.label + "。");
  });
});

cancel.addEventListener("click", () => dialog.close());
dialog.addEventListener("cancel", event => {
  if (session?.busy) event.preventDefault();
});
dialog.addEventListener("close", () => {
  const directory = session?.directory;
  if (directory?.kind === "custom") (customRows.get(directory.id)?.action ?? addCustom).focus();
  else directory?.action?.focus();
  session = undefined;
});
