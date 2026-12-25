"use strict";

function createJournalEditor({ getJournals, save, remove }) {
  const dialog = document.getElementById("journal-edit-dialog");
  const form = document.getElementById("journal-edit-form");
  const title = document.getElementById("journal-edit-title");
  const subtitle = document.getElementById("journal-edit-current");
  const nameInput = document.getElementById("journal-edit-name");
  const issnField = document.getElementById("journal-edit-issn-field");
  const issnInput = document.getElementById("journal-edit-issn");
  const aliasField = document.getElementById("journal-edit-alias-field");
  const aliasInput = document.getElementById("journal-edit-alias");
  const issnHint = document.getElementById("journal-edit-issn-hint");
  const jifField = document.getElementById("journal-edit-jif-field");
  const jifInput = document.getElementById("journal-edit-jif");
  const jifHint = document.getElementById("journal-edit-jif-hint");
  const yearField = document.getElementById("journal-edit-jif-year-field");
  const yearInput = document.getElementById("journal-edit-jif-year");
  const yearLabel = document.getElementById("journal-edit-year-label");
  const yearHint = document.getElementById("journal-edit-year-hint");
  const directoryField = document.getElementById("journal-edit-directory-field");
  const directoryInput = document.getElementById("journal-edit-directory");
  const metricsSection = document.getElementById("journal-edit-metrics-section");
  const metricsHint = document.getElementById("journal-edit-metrics-hint");
  const metricsRows = document.getElementById("journal-edit-metrics");
  const addMetric = document.getElementById("journal-edit-add");
  const deleteButton = document.getElementById("journal-edit-delete");
  const cancel = document.getElementById("journal-edit-cancel");
  const submit = document.getElementById("journal-edit-submit");
  const status = document.getElementById("journal-edit-status");

  const metricFields = {
    jcr: [
      { key: "category", label: "学科", maxlength: 256, placeholder: "例如 教育学" },
      { key: "edition", label: "引用索引", maxlength: 64, placeholder: "例如 SCIE" },
      { key: "quartile", label: "分区", options: ["Q1", "Q2", "Q3", "Q4"] },
    ],
    custom: [
      { key: "category", label: "学科", maxlength: 256, placeholder: "例如 教育学" },
      { key: "year", label: "年份", maxlength: 4, placeholder: "例如 2025" },
      { key: "partition", label: "分区", maxlength: 80, placeholder: "例如 1 区" },
      { key: "impact", label: "影响因子", maxlength: 12, placeholder: "例如 2.4" },
      { key: "color", label: "颜色", maxlength: 7, placeholder: "#2563EB" },
    ],
  };

  let session;
  let busy = false;

  function showStatus(text) {
    status.textContent = text ?? "";
  }

  function displayIssn(issn) {
    return issn.length === 8 ? issn.slice(0, 4) + "-" + issn.slice(4) : issn;
  }

  function metricRow(kind, values = []) {
    const row = document.createElement("div");
    row.className = "journal-edit-metric";
    for (const [index, field] of metricFields[kind].entries()) {
      const wrapper = document.createElement("label");
      wrapper.className = "journal-edit-field";
      const label = document.createElement("span");
      label.textContent = field.label;
      let input;
      if (field.options) {
        input = document.createElement("select");
        input.append(new Option("未填写", ""));
        for (const option of field.options) input.add(new Option(option, option));
        input.value = field.options.includes(values[index]) ? values[index] : "";
      } else {
        input = document.createElement("input");
        input.type = "text";
        input.maxLength = field.maxlength;
        input.placeholder = field.placeholder;
        input.value = values[index] == null ? "" : String(values[index]);
      }
      input.dataset.field = field.key;
      input.setAttribute("aria-label", field.label);
      wrapper.append(label, input);
      row.append(wrapper);
    }
    const removeRow = document.createElement("button");
    removeRow.type = "button";
    removeRow.className = "text-button danger journal-edit-remove";
    removeRow.textContent = "删除这行";
    removeRow.addEventListener("click", () => {
      row.remove();
      showStatus("");
    });
    row.append(removeRow);
    return row;
  }

  function fieldValue(row, key) {
    return CCJcr.clean(row.querySelector('[data-field="' + key + '"]')?.value);
  }

  function build(directory, journal, period) {
    const kind = directory.kind;
    const name = CCJcr.clean(nameInput.value);
    if (!name) throw new Error("请填写期刊名。");
    if (name.length > 256) throw new Error("期刊名不能超过 256 个字符。");
    const others = getJournals(directory).filter(item => item !== journal && JSON.stringify(item) !== JSON.stringify(journal));

    if (kind === "core") {
      if (!/[\p{L}\p{N}]/u.test(name)) throw new Error("期刊名需要包含文字或数字。");
      const aliases = [...new Map(CCJcr.clean(aliasInput.value)
        .split(/[、；;|｜]/u).map(CCJcr.clean).filter(Boolean)
        .map(alias => [CCCnkiCore.key(alias), alias])).values()];
      const nameKey = CCCnkiCore.key(name);
      const kept = aliases.filter(alias => CCCnkiCore.key(alias) !== nameKey);
      for (const alias of kept) {
        if (alias.length > 256 || !/[\p{L}\p{N}]/u.test(alias)) throw new Error("曾用名无效：" + alias);
      }
      if (others.some(item => CCCnkiCore.key(item[0]) === nameKey)) throw new Error("目录中已有同名期刊。");
      return [name, kept];
    }

    const issns = [];
    for (const value of CCJcr.clean(issnInput.value).split(/[,，、;；\s]+/u).filter(Boolean)) {
      const issn = CCJcr.issnKey(value);
      if (!issn) throw new Error("ISSN 需要是 8 位数字（末位可为 X）：" + value);
      issns.push(issn);
    }
    const identifiers = [...new Set(issns)].sort();
    const identity = journalKeyOf(name, identifiers);
    if (others.some(item => journalKeyOf(item[0], item[1] ?? []) === identity)) {
      throw new Error("目录中已有同名且同 ISSN 的期刊。");
    }

    if (kind === "jif") {
      if (!CCJcr.journalKey(name)) throw new Error("期刊名需要包含文字或数字。");
      const text = CCJcr.clean(jifInput.value);
      const value = CCJcr.impactFactor(text);
      if ((!journal || text) && !value) throw new Error("JIF 需要是非负数字或 <0.1。");
      return [name, identifiers, value];
    }

    const metrics = [];
    const seen = new Set();
    for (const row of metricsRows.children) {
      if (kind === "jcr") {
        const category = fieldValue(row, "category");
        const edition = fieldValue(row, "edition");
        const quartile = fieldValue(row, "quartile").toUpperCase();
        if (!category && !edition && !quartile) continue;
        if (!category) throw new Error("请填写学科。");
        if (!/^Q[1-4]$/.test(quartile)) throw new Error("分区需要是 Q1–Q4。");
        const key = JSON.stringify([category, edition]);
        if (seen.has(key)) throw new Error("同学的学科与引用索引重复。");
        seen.add(key);
        metrics.push([category, edition, quartile]);
      } else {
        const category = fieldValue(row, "category");
        const rowYear = fieldValue(row, "year");
        const partition = fieldValue(row, "partition");
        const impactText = fieldValue(row, "impact");
        const colorText = fieldValue(row, "color");
        if (![category, rowYear, partition, impactText, colorText].some(Boolean)) continue;
        const year = rowYear || (/^\d{4}$/.test(period) ? period : "");
        if (year && !/^(?:19|20)\d{2}$/.test(year)) throw new Error("年份需要是 1900–2099 的四位数。");
        if (impactText && !/^\d+(?:\.\d+)?$/.test(impactText)) throw new Error("影响因子需要是非负数字。");
        if (colorText && !CCJcr.customLabelColor(colorText)) throw new Error("颜色需要使用 #RRGGBB 格式。");
        const key = JSON.stringify([category, year]);
        if (seen.has(key)) throw new Error("相同的学科与年份重复。");
        seen.add(key);
        const metric = [category, year, partition, impactText ? Number(impactText) : null];
        const color = colorText ? CCJcr.customLabelColor(colorText) : "";
        if (color) metric.push(color);
        metrics.push(metric);
      }
    }
    if (kind === "jcr" && !metrics.length) throw new Error("请至少保留一条学科分区记录。");
    return [name, identifiers, metrics];
  }

  function journalKeyOf(name, issns) {
    return JSON.stringify([CCJcr.journalKey(name), issns]);
  }

  function open(directory, journal) {
    session = { directory, journal };
    busy = false;
    form.reset();
    showStatus("");
    const kind = directory.kind;
    title.textContent = journal ? "编辑期刊" : "手动添加";
    subtitle.textContent = directory.label;
    nameInput.value = journal?.[0] ?? "";
    issnField.hidden = kind === "core";
    aliasField.hidden = kind !== "core";
    metricsSection.hidden = kind === "core" || kind === "jif";
    jifField.hidden = kind !== "jif";
    jifInput.required = kind === "jif" && !journal;
    yearField.hidden = yearInput.disabled = Boolean(journal);
    configureJournalPeriod(yearInput, yearLabel, kind, directoryPeriod(directory));
    yearHint.textContent = activeDataset(directory) && (kind === "core" || kind === "jcr")
      ? "手动添加会补充当前年份的目录。" : "";
    directoryField.hidden = directoryInput.disabled = kind !== "custom" || Boolean(directory.entry);
    directoryInput.required = !directoryInput.disabled;
    deleteButton.hidden = !journal;
    issnHint.textContent = kind === "jif" ? "可留空。多个 ISSN 用逗号、顿号或分号分隔。"
      : "多个 ISSN 用逗号、顿号或分号分隔，可留空。";
    if (kind === "core") {
      aliasInput.value = (journal?.[1] ?? []).join("；");
    } else if (kind === "jif") {
      issnInput.value = (journal?.[1] ?? []).map(displayIssn).join("、");
      jifInput.value = journal?.[2] ?? "";
      jifHint.textContent = journal ? "留空可隐藏这条 JIF。" : "";
    } else {
      issnInput.value = (journal?.[1] ?? []).map(displayIssn).join("、");
      metricsHint.textContent = kind === "jcr"
        ? "每条记录填写学科与 Q1–Q4 分区，引用索引可选。"
        : "学科、年份、分区、影响因子和颜色都可以留空。";
      const metrics = journal?.[2] ?? [];
      metricsRows.replaceChildren(...(metrics.length
        ? metrics.map(metric => metricRow(kind, metric))
        : [metricRow(kind)]));
    }
    dialog.showModal();
    const firstField = !directoryInput.disabled ? directoryInput : !yearInput.disabled ? yearInput : nameInput;
    firstField.focus();
    firstField.select();
  }

  addMetric.addEventListener("click", () => {
    if (!session || session.directory.kind === "core") return;
    metricsRows.append(metricRow(session.directory.kind));
    metricsRows.lastElementChild.querySelector("input, select")?.focus();
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!session || busy) return;
    const current = session;
    let journal;
    let period;
    try {
      if (!current.journal) period = requireJournalPeriod(yearInput, current.directory.kind);
      if (!directoryInput.disabled && !CCJcr.clean(directoryInput.value)) {
        directoryInput.focus();
        throw new Error("请填写目录名称。");
      }
      journal = build(current.directory, current.journal, period);
    } catch (error) {
      showStatus(error.message);
      return;
    }
    busy = true;
    submit.disabled = true;
    cancel.disabled = true;
    showStatus("正在保存…");
    try {
      await save(current.directory, current.journal, journal, period, directoryInput.value);
      dialog.close();
    } catch (error) {
      showStatus(error instanceof Error ? error.message : "无法保存，请重试。");
    } finally {
      busy = false;
      submit.disabled = false;
      cancel.disabled = false;
    }
  });

  deleteButton.addEventListener("click", async () => {
    if (!session?.journal || busy) return;
    const current = session;
    if (!window.confirm("从「" + current.directory.label + "」中删除《" + current.journal[0] + "》？")) return;
    busy = true;
    deleteButton.disabled = true;
    submit.disabled = true;
    showStatus("正在删除…");
    try {
      await remove(current.directory, current.journal);
      dialog.close();
    } catch (error) {
      showStatus(error instanceof Error ? error.message : "无法删除，请重试。");
    } finally {
      busy = false;
      deleteButton.disabled = false;
      submit.disabled = false;
    }
  });

  cancel.addEventListener("click", () => { if (!busy) dialog.close(); });
  dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    session = undefined;
    showStatus("");
  });

  return { open };
}
