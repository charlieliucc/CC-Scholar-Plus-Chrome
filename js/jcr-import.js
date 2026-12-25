"use strict";

const { clean, journalKey, issnKey } = CCJcr;
const journalTableOptions = { header: 1, defval: "", blankrows: true, raw: false };

function field(value) {
  return clean(value).toLowerCase().replace(/[\s_()（）-]/gu, "");
}

function jcrMetricYear(value) {
  return field(value).match(/^((?:19|20)\d{2})(?:jif|影响因子|jifquartile|jifrank(?:incategory)?|quartile|分区|jif分区|jcr分区|jif排名)$/)?.[1];
}

function yearForJcrColumns(headings, { quartile, rank }) {
  const selected = [headings[quartile], headings[rank]].map(jcrMetricYear).filter(Boolean);
  if (new Set(selected).size > 1) throw new Error("所选分区列与排名列标注了不同年份。");
  if (selected.length) return selected[0];
  const years = [...new Set(headings.map(jcrMetricYear).filter(Boolean))];
  return years.length === 1 ? years[0] : undefined;
}

function metricColumn(headings, pattern, year) {
  const matches = headings.flatMap((heading, index) => {
    const match = heading.match(pattern);
    return match ? [{ index, year: match[1] }] : [];
  });
  if (matches.length === 1) return matches[0].index;
  const requested = matches.filter(match => match.year === year);
  if (requested.length) return requested.length === 1 ? requested[0].index : -1;
  const undated = matches.filter(match => !match.year);
  return undated.length === 1 ? undated[0].index : -1;
}

function jcrColumns(headings, enteredYear) {
  const row = headings.map(field);
  const quartile = /^(?:((?:19|20)\d{2}))?(?:jifquartile|quartile|jif分区|jcr分区|分区)$/;
  const rank = /^(?:((?:19|20)\d{2}))?(?:jifrank(?:incategory)?|jif排名)$/;
  return {
    name: row.findIndex(cell => ["期刊名", "期刊名称", "刊名", "journalname", "journaltitle", "fulljournaltitle", "journal"].includes(cell)),
    category: row.findIndex(cell => ["wos学科信息", "学科", "学科类别", "category", "jcrcategory", "woscategory"].includes(cell)),
    quartile: enteredYear ? metricColumn(row, quartile, enteredYear) : row.findIndex(cell => quartile.test(cell)),
    rank: enteredYear ? metricColumn(row, rank, enteredYear) : row.findIndex(cell => rank.test(cell)),
    issn: row.findIndex(cell => cell === "issn" || cell === "issn号"),
    eissn: row.findIndex(cell => ["eissn", "eissn号", "electronicissn"].includes(cell)),
    edition: row.findIndex(cell => ["edition", "editionname", "引用索引版本", "引用索引", "citationindex"].includes(cell)),
  };
}

function locateHeader(rows, enteredYear) {
  for (let position = 0; position < Math.min(rows.length, 20); position++) {
    const header = jcrColumns(rows[position], enteredYear);
    if (header.name >= 0 && header.category >= 0 && (header.quartile >= 0 || header.rank >= 0)) return { ...header, position };
  }
  return null;
}

function quartileForRank(value) {
  const rank = clean(value).match(/^(\d+)\s*[/／]\s*(\d+)$/u);
  if (!rank) return "";
  const [, position, count] = rank.map(Number);
  if (position < 1 || position > count || !Number.isSafeInteger(count)) return "";
  return "Q" + Math.ceil(4 * position / count);
}

function journalSheetRange(sheet) {
  const range = XLSX.utils.decode_range(sheet["!ref"]);
  if (range.e.r - range.s.r > 150000 || range.e.c - range.s.c > 255) {
    throw new Error("工作表超出导入范围，请只保留数据所在的列和行。");
  }
  return range;
}

function journalSheetRows(sheet, range, start, end) {
  if (end < start) return [];
  return XLSX.utils.sheet_to_json(sheet, {
    ...journalTableOptions,
    range: { s: { r: start, c: range.s.c }, e: { r: end, c: range.e.c } },
  });
}

function findWorkbookHeader(workbook, locate) {
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    if (!sheet?.["!ref"]) continue;
    const range = XLSX.utils.decode_range(sheet["!ref"]);
    const preview = journalSheetRows(sheet, {
      s: range.s, e: { ...range.e, c: Math.min(range.s.c + 255, range.e.c) },
    }, range.s.r, Math.min(range.s.r + 19, range.e.r));
    const header = locate(preview);
    if (header) return { sheet, header, headings: preview[header.position] };
  }
  return null;
}

function tableFromWorkbook(workbook, locate, selection) {
  if (selection) {
    const { sheetName, headerRow, columns } = selection;
    const sheet = workbook.Sheets[sheetName];
    const range = journalSheetRange(sheet);
    const start = Math.max(range.s.r, headerRow);
    return {
      header: { ...columns, position: -1, rowOffset: start },
      headings: headerRow ? journalSheetRows(sheet, range, headerRow - 1, headerRow - 1)[0] ?? [] : [],
      rows: journalSheetRows(sheet, range, start, range.e.r),
    };
  }

  const match = findWorkbookHeader(workbook, locate);
  if (!match) return null;
  const { sheet, header, headings } = match;
  const range = journalSheetRange(sheet);
  return {
    header: { ...header, rowOffset: range.s.r },
    headings,
    rows: journalSheetRows(sheet, range, range.s.r, range.e.r),
  };
}

function importJcrWorkbook(workbook, filename, enteredYear, selection, { useEnteredYear = false } = {}) {
  const table = tableFromWorkbook(workbook, rows => locateHeader(rows, useEnteredYear ? enteredYear : undefined), selection);
  if (!table) throw new Error("找不到期刊名、学科和 JIF 分区或 JIF 排名列。");
  const { header, headings, rows } = table;
  const inferredYear = !useEnteredYear || selection ? yearForJcrColumns(headings, header) : undefined;
  const year = useEnteredYear ? enteredYear : enteredYear || inferredYear;
  if (!/^(?:19|20)\d{2}$/.test(year ?? "")) throw new Error("请填写 1900–2099 的四位 JCR 数据年份。");
  if (!useEnteredYear && enteredYear && inferredYear && enteredYear !== inferredYear) {
    throw new Error("所填年份与表头的数据年份（" + inferredYear + "）不同。");
  }

  const journals = new Map();
  let omitted = 0;
  for (const row of rows.slice(header.position + 1)) {
    const name = clean(row[header.name]);
    if (!name) continue;
    const category = clean(row[header.category]);
    const edition = clean(row[header.edition]);
    const explicit = clean(row[header.quartile]).toUpperCase();
    const quartile = /^Q[1-4]$/.test(explicit) ? explicit : quartileForRank(row[header.rank]);
    const issns = [...new Set([issnKey(row[header.issn]), issnKey(row[header.eissn])].filter(Boolean))].sort();
    const key = JSON.stringify([journalKey(name), issns]);
    let journal = journals.get(key);
    if (!journal) {
      journal = { name, issns, categories: new Map() };
      journals.set(key, journal);
    }
    // Retain the journal identity for ambiguity checks, even if it has no usable ranking.
    if (!category || /[;；]/.test(category) || !quartile) {
      omitted++;
      continue;
    }
    const categoryKey = JSON.stringify([category, edition]);
    const previous = journal.categories.get(categoryKey);
    if (previous === undefined) journal.categories.set(categoryKey, quartile);
    else if (previous !== quartile) journal.categories.set(categoryKey, null);
  }

  const entries = [];
  let count = 0;
  for (const { name, issns, categories } of journals.values()) {
    const details = [];
    for (const [key, quartile] of categories) {
      if (quartile) details.push([...JSON.parse(key), quartile]);
      else omitted++;
    }
    entries.push([name, issns, details]);
    count += details.length;
  }
  if (!count) throw new Error("表中没有可匹配到单一学科的 Q1–Q4。");

  return { year: Number(year), filename, count, omitted, journals: entries };
}

const jifMetricHeading = /^(?:((?:19|20)\d{2}))?(?:jif|if|影响因子|(?:journal)?impactfactor)$/;

function locateJifHeader(rows, enteredYear) {
  for (let position = 0; position < Math.min(rows.length, 20); position++) {
    const headings = rows[position].map(field);
    const { name, issn, eissn } = jcrColumns(rows[position]);
    const impact = enteredYear
      ? metricColumn(headings, jifMetricHeading, enteredYear)
      : headings.findIndex(value => jifMetricHeading.exec(value)?.[1]);
    if (name >= 0 && impact >= 0) return { name, issn, eissn, impact, position };
  }
  return null;
}

function inferJifYear(workbook) {
  const match = findWorkbookHeader(workbook, locateJifHeader);
  if (match) return jifMetricHeading.exec(field(match.headings[match.header.impact]))?.[1];
}

function importJifWorkbook(workbook, filename, enteredYear) {
  if (enteredYear && !/^(?:19|20)\d{2}$/.test(enteredYear)) throw new Error("请填写 1900–2099 的四位 JIF 数据年份。");
  const table = tableFromWorkbook(workbook, rows => locateJifHeader(rows, enteredYear));
  if (!table) throw new Error(enteredYear
    ? "找不到期刊名和可明确识别的 JIF 列。"
    : "找不到期刊名和带年份的 JIF 列。");
  const { header, headings, rows } = table;
  const year = Number(enteredYear || jifMetricHeading.exec(field(headings[header.impact]))?.[1]);
  const journals = new Map();
  for (const row of rows.slice(header.position + 1)) {
    const name = clean(row[header.name]);
    const nameKey = journalKey(name);
    if (!nameKey) continue;
    const rawIssns = [row[header.issn], row[header.eissn]].map(clean).filter(Boolean);
    const issns = [...new Set(rawIssns.map(issnKey).filter(Boolean))].sort();
    if (rawIssns.length && !issns.length) continue;
    const value = CCJcr.impactFactor(row[header.impact]);
    const key = JSON.stringify([nameKey, issns]);
    const previous = journals.get(key);
    if (!previous) journals.set(key, [name, issns, value]);
    else if (previous[2] !== value) previous[2] = "";
  }
  const entries = [...journals.values()];
  if (!entries.some(([, , value]) => value)) throw new Error("表中没有可用的 JIF 数值。");
  return { year, filename, journals: entries };
}
