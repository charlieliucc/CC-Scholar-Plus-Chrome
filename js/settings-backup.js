"use strict";

globalThis.CCSettingsBackup = (() => {
  const format = "cc-research-assistant";
  const version = 1;
  const journalPackageFormat = "cc-research-assistant-journals";
  const scopes = ["journals", "all"];
  const maxFileSize = 12 * 1024 * 1024;
  const maxFullBackupSize = 48 * 1024 * 1024;
  const coreKeys = new Set(CCCnkiCore.storageKeys);
  const directoryKeys = [CCJcr.storageKey, CCJcr.customKey, ...coreKeys];
  const dateKeys = new Set(directoryKeys.map(key => key + "ImportedAt"));
  const journalPrefs = new Set([
    "ccKeywordsOn", "ccCorrectionsOn",
    ...Object.values(CCJournalPreferences.keys), CCJournalPreferences.crossrefKey,
    ...Object.keys(CCSitePage.journalSites).map(CCJournalPreferences.siteKey),
  ]);
  const journalKeys = new Set([...directoryKeys, ...dateKeys, ...journalPrefs, CCJournalPreferences.customLabelsKey,
    CCJcr.customListKey, CCJcr.jifStorageKey]);
  const journalTypes = new Map([
    ["jcr", { label: "JCR 分区", storageKey: CCJcr.storageKey }],
    ["jif", { label: "JIF", storageKey: CCJcr.jifStorageKey }],
    ...Object.entries(CCCnkiCore.directories),
    ["custom", { storageKey: CCJcr.customListKey }],
  ]);
  const journalDataKeys = [CCJcr.customKey, ...Array.from(journalTypes.values(), entry => entry.storageKey)];
  const historyPrefs = new Set(["autoSave", ...Object.keys(CCSearchHistory.sites).map(CCSearchHistory.settingKey)]);
  const articleLinkPrefs = new Set(Object.values(CCArticleLinks.keys));
  const preferenceKeys = new Set([
    "ccKeywords", ...journalPrefs, CCJournalPreferences.customLabelsKey, ...historyPrefs, ...articleLinkPrefs,
    CCQuickSearch.storageKey, CCQuickSearch.labsModeKey, CCSelectionSearch.storageKey, CCSearchHistory.groupingKey,
    CCPdfReader.enabledKey, CCPdfRename.key,
    CCSitePage.storageKey, CCSitePage.autoPublisherKey, CCSitePage.autoMirrorKey, CCWebSnapshots.enabledKey,
    CCSearchHistory.retentionKey, CCArticleLinks.mirrorKey, CCArticleLinks.customMirrorKey, CCQuickSearch.wosDefaultAddedKey,
  ]);
  const reserved = new Set(["__proto__", "constructor", "prototype"]);
  const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const isString = value => typeof value === "string";
  const strings = value => Array.isArray(value) && value.every(isString);
  const isDate = value => isString(value) && Number.isFinite(Date.parse(value));
  const isCount = value => Number.isSafeInteger(value) && value >= 0;
  const isName = value => isString(value) && value.trim().length > 0;
  const isYear = value => isString(value) && /^(?:19|20)\d{2}$/.test(value);
  const hasYear = value => isCount(value) && isYear(String(value));
  const excludedKeys = new Set(["pdfAutoOpenToken", "excerptSelectionEnabled", "ccStars", "ccStarsOn"]);
  const inScope = (key, scope) => !excludedKeys.has(key) && (scope === "all" || journalKeys.has(key));
  const select = (data, scope) => Object.fromEntries(Object.entries(data).filter(([key]) => inScope(key, scope)));

  function jcrMetric(metric) {
    return Array.isArray(metric) && metric.length === 3 && isName(metric[0])
      && isString(metric[1]) && isString(metric[2]) && /^Q[1-4]$/.test(metric[2]);
  }

  function customMetric(metric) {
    return Array.isArray(metric) && (metric.length === 4 || metric.length === 5)
      && isString(metric[0]) && (metric[1] === "" || isYear(metric[1]))
      && isString(metric[2]) && (metric[3] === null || (Number.isFinite(metric[3]) && metric[3] >= 0))
      && (metric.length === 4 || (isString(metric[4]) && Boolean(CCJcr.customLabelColor(metric[4]))));
  }

  function directory(value, metric) {
    return isObject(value) && (value.filename === undefined || isString(value.filename))
      && Array.isArray(value.journals) && value.journals.every(row =>
        Array.isArray(row) && row.length === (metric ? 3 : 2) && isName(row[0]) && strings(row[1])
        && (!metric || (Array.isArray(row[2]) && row[2].every(metric))));
  }

  function customDirectories(value) {
    return Array.isArray(value) && value.every(entry =>
      directory(entry, customMetric) && isName(entry.id) && isName(entry.name)
      && (entry.version === undefined || isName(entry.version))
      && (entry.updatedAt === undefined || entry.updatedAt === "" || isDate(entry.updatedAt)))
      && new Set(value.map(entry => entry.id)).size === value.length;
  }

  function quickCommands(value) {
    return Array.isArray(value) && value.every(command => isObject(command) && isString(command.keyword)
      && CCQuickSearch.validKeyword(command.keyword) && (CCQuickSearch.isFormSearchType(command.type)
        || ((command.type === undefined || command.type === "url") && CCQuickSearch.templateUrl(command.template))))
      && new Set(value.map(command => command.keyword)).size === value.length;
  }

  function selectionSettings(value) {
    if (!isObject(value) || (value.enabled !== undefined && typeof value.enabled !== "boolean")
      || (value.builtins !== undefined && (!isObject(value.builtins)
        || !Object.values(value.builtins).every(enabled => typeof enabled === "boolean")))) return false;
    if (value.order !== undefined && !(Array.isArray(value.order) && value.order.every(isString))) return false;
    if (value.custom == null) return true;
    const custom = Array.isArray(value.custom) ? value.custom : [value.custom];
    return custom.every(item => isObject(item) && CCSelectionSearch.templateUrl(item.template)
      && (item.label === undefined || isString(item.label))
      && (item.id === undefined || isString(item.id)));
  }

  function validHistoryDetails(record, depth = 0) {
    return (record.filterLabels == null || strings(record.filterLabels))
      && (record.sets == null || (depth < 64 && Array.isArray(record.sets)
        && record.sets.every(set => isObject(set) && validHistoryDetails(set, depth + 1))));
  }

  function historyRecord(value) {
    if (!isObject(value)) return false;
    if (value.deleted === true) return value.filterSignature === undefined || isString(value.filterSignature);
    const url = isString(value.url) && URL.parse(value.url);
    return url && ["https:", "http:"].includes(url.protocol) && !url.username && !url.password
      && isString(value.queryText) && isDate(value.savedAt) && validHistoryDetails(value)
      && (value.favorite === undefined || typeof value.favorite === "boolean")
      && (value.pageTitle === undefined || (isString(value.pageTitle) && value.pageTitle.length <= 2000))
      && (value.project === undefined || (isString(value.project) && value.project.length <= CCSearchHistory.projectLimit))
      && (value.note === undefined || (isString(value.note) && value.note.length <= CCSearchHistory.noteLimit));
  }

  function jifDirectories(value) {
    return Array.isArray(value) && value.every(dataset => isObject(dataset) && hasYear(dataset.year)
      && isName(dataset.filename) && Array.isArray(dataset.journals) && dataset.journals.every(row =>
        Array.isArray(row) && row.length === 3 && isName(row[0]) && strings(row[1])
        && row[1].every(issn => issn && issn === CCJcr.issnKey(issn)) && isString(row[2])
        && (row[2] === "" || row[2] === CCJcr.impactFactor(row[2]))))
      && new Set(value.map(dataset => dataset.year)).size === value.length;
  }

  function validValue(key, value) {
    if (key === "ccKeywords") return isString(value) && value.length <= 4000;
    if (key === "ccCorrections") return isObject(value) && Object.entries(value).every(([id, name]) => {
      try { return strings(JSON.parse(id)) && isName(name) && name.length <= 256; }
      catch { return false; }
    });
    if (key === CCJournalPreferences.customLabelsKey) {
      return isObject(value) && Object.values(value).every(enabled => typeof enabled === "boolean");
    }
    if (key === CCArticleLinks.mirrorKey || key === CCArticleLinks.customMirrorKey) {
      return CCArticleLinks.normalizeMirror(value) !== null;
    }
    if (key === CCSitePage.storageKey) return isObject(value)
      && Object.keys(CCSitePage.normalizeSettings(value)).length === Object.keys(value).length;
    if (journalPrefs.has(key) || historyPrefs.has(key) || articleLinkPrefs.has(key) || key === CCWebSnapshots.enabledKey
      || key === CCSitePage.autoPublisherKey || key === CCSitePage.autoMirrorKey
      || key === CCPdfReader.enabledKey) return typeof value === "boolean";
    if (dateKeys.has(key)) return isDate(value);
    if (key === CCJcr.storageKey) return directory(value, jcrMetric) && hasYear(value.year) && isCount(value.count);
    if (key === CCJcr.jifStorageKey) return jifDirectories(value);
    if (coreKeys.has(key)) return directory(value) && isName(value.version);
    if (key === CCJcr.customKey) return directory(value, customMetric);
    if (key === CCJcr.customListKey) return customDirectories(value);
    if (key === CCQuickSearch.storageKey) return quickCommands(value);
    if (key === CCPdfRename.key) return CCPdfRename.valid(value);
    if (key === CCQuickSearch.labsModeKey) return value === "browser" || CCQuickSearch.labsModes.includes(value);
    if (key === CCQuickSearch.wosDefaultAddedKey) return typeof value === "boolean";
    if (key === CCSelectionSearch.storageKey) return selectionSettings(value);
    if (key === CCSearchHistory.groupingKey) return ["day", "week"].includes(value);
    if (key === CCSearchHistory.retentionKey) return value === 0 || CCSearchHistory.retentionDays.includes(value);
    if (key.startsWith("search:")) return historyRecord(value);
    if (key.startsWith(CCReadingStore.prefix)) return CCReadingStore.validRecord(key, value);
    return true;
  }

  function pack(data, scope, excerpts) {
    const backup = { format, version, scope, createdAt: new Date().toISOString(), data: select(data, scope) };
    if (scope === "all" && excerpts) backup.excerpts = { version: 1, entries: excerpts };
    return backup;
  }

  function read(backup, scope) {
    if (!isObject(backup) || backup.format !== format || !scopes.includes(backup.scope)
      || !isDate(backup.createdAt) || !isObject(backup.data)) {
      throw new Error("请选择 CC 学术助手导出的 JSON 备份。");
    }
    if (backup.version !== version) throw new Error("此备份版本暂不支持，请使用兼容版本的扩展。");
    if (scope === "all" && backup.scope !== "all") {
      throw new Error("请选择「备份全部设置与数据」导出的文件。");
    }
    if (backup.excerpts !== undefined && (backup.scope !== "all" || !CCExcerptModel.validBackup(backup.excerpts))) {
      throw new Error("备份包含无效的摘录。");
    }
    const data = select(backup.data, scope);
    for (const [key, value] of Object.entries(data)) {
      if (reserved.has(key) || !inScope(key, backup.scope) || !validValue(key, value)) {
        throw new Error("备份包含无效的设置或数据，请重新导出后再试。");
      }
    }
    if (data[CCQuickSearch.labsModeKey] === "browser") data[CCQuickSearch.labsModeKey] = "background";
    return data;
  }

  function readingRestorePlan(data, previous) {
    const keys = values => Object.keys(values).filter(key => key.startsWith(CCReadingStore.prefix));
    const incoming = keys(data);
    const local = keys(previous);
    const preserve = incoming.length === 0;
    const removed = preserve ? [] : local.filter(key => !Object.hasOwn(data, key));
    const replaced = incoming.filter(key => Object.hasOwn(previous, key)
      && JSON.stringify(previous[key]) !== JSON.stringify(data[key]));
    const added = incoming.filter(key => !Object.hasOwn(previous, key)).length;
    const counts = {
      preserve,
      kept: preserve ? local.length : incoming.length - replaced.length - added,
      added,
      removed: removed.length,
      replaced: replaced.length,
    };
    return {
      ...counts,
      revision: JSON.stringify([counts, [...removed, ...replaced].sort().map(key => [key, previous[key]?.updatedAt])]),
    };
  }

  function packageDirectories(data) {
    const directories = [];
    for (const [type, { storageKey }] of journalTypes) {
      const stored = data[storageKey];
      if (type === "jif") {
        for (const dataset of stored ?? []) if (dataset.journals.length) directories.push({ type, dataset });
      } else if (type === "custom") {
        for (const dataset of CCJcr.customDirectories(data)) directories.push({ type, dataset });
      } else if (stored?.journals?.length) {
        directories.push({ type, dataset: stored });
      }
    }
    return directories;
  }

  function readJournalDirectory(entry) {
    if (!isObject(entry) || !journalTypes.has(entry.type) || !isObject(entry.dataset)) {
      throw new Error("数据包包含无法识别的期刊目录。");
    }
    const { type, dataset } = entry;
    const { storageKey } = journalTypes.get(type);
    const valid = type === "jif" ? jifDirectories([dataset])
      : type === "custom" ? directory(dataset, customMetric) && isName(dataset.name)
        && (dataset.version === undefined || isName(dataset.version))
      : validValue(storageKey, dataset);
    if (!valid || (dataset.source !== undefined && !isString(dataset.source))
      || (type !== "custom" && !dataset.journals.length)) {
      throw new Error("数据包包含无效的期刊目录。");
    }

    const clean = { journals: dataset.journals };
    if (dataset.filename !== undefined) clean.filename = dataset.filename;
    if (dataset.source) clean.source = dataset.source;
    if (type === "custom") {
      clean.name = CCJcr.clean(dataset.name);
      if (dataset.version) clean.version = dataset.version;
    }
    else if (type === "jcr" || type === "jif") clean.year = dataset.year;
    else clean.version = dataset.version;
    if (type === "jcr") clean.count = dataset.journals.reduce((sum, row) => sum + row[2].length, 0);
    return { type, dataset: clean };
  }

  function journalDirectoryId({ type, dataset }) {
    if (type === "jif") return "jif:" + dataset.year;
    if (type === "custom") return "custom:" + dataset.name;
    return type;
  }

  function readJournalPackage(file) {
    let entries;
    if (file?.format === journalPackageFormat) {
      if (file.version !== version) throw new Error("此期刊数据包版本暂不支持。");
      if (!Array.isArray(file.directories)) throw new Error("数据包缺少期刊目录。");
      entries = file.directories;
    } else {
      entries = packageDirectories(read(file, "journals"));
    }
    const directories = entries.map(readJournalDirectory);
    if (!directories.length) throw new Error("文件中没有可导入的期刊目录。");
    if (new Set(directories.map(journalDirectoryId)).size !== directories.length) {
      throw new Error("数据包包含重复的目录或年度。");
    }
    return directories;
  }

  function packJournalPackage(data) {
    const file = { format: journalPackageFormat, version, createdAt: new Date().toISOString(),
      directories: packageDirectories(data).map(readJournalDirectory) };
    if (!file.directories.length) throw new Error("尚无可导出的期刊目录。");
    readJournalPackage(file);
    return file;
  }

  async function journalPlan(directories, values) {
    const revisions = new Map(packageDirectories(values).map(entry => [journalDirectoryId(entry), entry.dataset]));
    return Promise.all(directories.map(async entry => {
      const { type, dataset } = entry;
      const { label } = journalTypes.get(type);
      const id = journalDirectoryId(entry);
      const existing = revisions.get(id);
      const revision = existing ? Array.from(new Uint8Array(await crypto.subtle.digest(
        "SHA-256", new TextEncoder().encode(JSON.stringify(existing))
      ))).map(byte => byte.toString(16).padStart(2, "0")).join("") : "";
      return {
        id, revision, label: label ?? dataset.name, count: dataset.journals.length,
        edition: dataset.year ? dataset.year + " 年" : dataset.version,
        source: dataset.source || dataset.filename,
      };
    }));
  }

  async function importJournalPackage(file, selected) {
    if (!Array.isArray(selected) || !selected.length
      || !selected.every(row => isObject(row) && isString(row.id) && isString(row.revision))) {
      return { ok: false, reason: "invalid" };
    }
    const revisions = new Map(selected.map(row => [row.id, row.revision]));
    const directories = readJournalPackage(file).filter(entry => revisions.has(journalDirectoryId(entry)));
    if (directories.length !== selected.length) return { ok: false, reason: "invalid" };

    return navigator.locks.request(CCJcr.journalLock, async () => {
      const storage = chrome.storage.local;
      const current = await storage.get(journalDataKeys);
      const plan = await journalPlan(directories, current);
      if (plan.some(row => row.revision !== revisions.get(row.id))) return { ok: false, reason: "changed" };

      const updated = {};
      const now = new Date().toISOString();
      for (const { type, dataset } of directories) {
        const { storageKey } = journalTypes.get(type);
        if (type === "jif") {
          const entries = updated[storageKey] ?? current[storageKey] ?? [];
          updated[storageKey] = [...entries.filter(entry => entry.year !== dataset.year), dataset];
        } else if (type === "custom") {
          const entries = updated[storageKey] ?? CCJcr.customDirectories(current);
          const existing = entries.find(entry => entry.name === dataset.name);
          const entry = { ...dataset, id: existing?.id || CCJcr.customId(), updatedAt: now };
          updated[storageKey] = existing ? entries.map(row => row === existing ? entry : row) : [...entries, entry];
        } else {
          updated[storageKey] = dataset;
          updated[storageKey + "ImportedAt"] = now;
        }
      }
      try {
        await storage.set(updated);
      } catch (error) {
        return { ok: false, reason: /quota/i.test(error?.message ?? "") ? "quota" : "storage" };
      }
      return { ok: true };
    });
  }

  async function restore(backup, scope, confirmed, readingImpact) {
    if (!scopes.includes(scope)) return { ok: false, reason: "invalid" };
    try {
      const data = read(backup, scope);
      const storage = chrome.storage.local;
      const previous = await storage.get(null);
      const currentKeys = Object.keys(select(previous, scope));
      if (confirmed !== true && (scope === "all" || currentKeys.length)) {
        return { ok: false, reason: "confirm" };
      }
      if (scope === "all") {
        const readingPlan = readingRestorePlan(data, previous);
        if (readingPlan.revision !== readingImpact) return { ok: false, reason: "reading-changed", readingPlan };
        if (readingPlan.preserve) {
          for (const key of currentKeys) {
            if (key.startsWith(CCReadingStore.prefix)) data[key] = previous[key];
          }
        }
        // Offline files are local to this browser. Keep their history rows
        // reachable even when the imported backup omits those records.
        for (const { recordKey } of await CCWebSnapshots.list()) {
          const localRecord = previous[recordKey];
          if (localRecord && !localRecord.deleted && (!data[recordKey] || data[recordKey].deleted)) {
            data[recordKey] = localRecord;
          }
        }
      }
      const obsolete = currentKeys.filter(key => !Object.hasOwn(data, key));
      const retained = Object.entries(previous).filter(([key]) => !inScope(key, scope));
      const obsoleteEntries = obsolete.map(key => [key, previous[key]]);
      const encoder = new TextEncoder();
      const bytes = entries => entries.reduce((total, [key, value]) =>
        total + encoder.encode(key).length + encoder.encode(JSON.stringify(value)).length, 0);
      const finalBytes = bytes(retained) + bytes(Object.entries(data));
      if (finalBytes > storage.QUOTA_BYTES) return { ok: false, reason: "quota" };
      const removeFirst = finalBytes + bytes(obsoleteEntries) > storage.QUOTA_BYTES;
      let wrote = false;
      let removed = false;
      try {
        if (removeFirst && obsolete.length) {
          await storage.remove(obsolete);
          removed = true;
        }
        if (Object.keys(data).length) {
          await storage.set(data);
          wrote = true;
        }
        if (!removeFirst && obsolete.length) {
          await storage.remove(obsolete);
          removed = true;
        }
        if (scope === "all" && backup.excerpts) await CCExcerptStore.merge(backup.excerpts);
      } catch {
        try {
          if (wrote) {
            const keys = Object.keys(data);
            const added = keys.filter(key => !Object.hasOwn(previous, key));
            const overwritten = keys.filter(key => Object.hasOwn(previous, key));
            if (added.length) await storage.remove(added);
            if (overwritten.length) await storage.set(Object.fromEntries(overwritten.map(key => [key, previous[key]])));
          }
          if (removed) await storage.set(Object.fromEntries(obsoleteEntries));
        } catch {
          return { ok: false, reason: "rollback" };
        }
        return { ok: false, reason: "storage" };
      }
      if (scope === "all" && backup.excerpts?.entries.length) CCExcerptBackground.changed();
      return { ok: true };
    } catch {
      return { ok: false, reason: "storage" };
    }
  }

  async function reset(scope, confirmed) {
    if (scope !== "defaults" && scope !== "data") return { ok: false, reason: "invalid" };
    if (confirmed !== true) return { ok: false, reason: "confirm" };
    const storage = chrome.storage.local;
    if (scope === "defaults") {
      await storage.remove([...preferenceKeys]);
    } else {
      const keys = storage.getKeys ? await storage.getKeys() : Object.keys(await storage.get(null));
      await chrome.storage.session.clear();
      await storage.remove(keys.filter(key => !preferenceKeys.has(key) && key !== "pdfAutoOpenToken"));
      await CCWebSnapshots.clear();
      await CCExcerptStore.clear();
      CCExcerptBackground.changed();
    }
    return { ok: true };
  }

  return {
    maxFileSize, maxFullBackupSize, pack, read, restore, reset, journalDataKeys, readingRestorePlan,
    packJournalPackage, readJournalPackage, journalPlan, importJournalPackage,
  };
})();
