"use strict";

function customColumns(headings) {
  const fields = {
    name: ["期刊名", "期刊名称", "刊名", "journal", "journalname", "journaltitle", "fulljournaltitle"],
    issn: ["issn", "issn号"],
    eissn: ["eissn", "eissn号", "electronicissn"],
    category: ["学科", "学科类别", "category", "subject"],
    partition: ["分区", "期刊分区", "自定义分区", "quartile", "partition", "rank", "jcr分区", "jifquartile"],
    impact: ["影响因子", "jif", "if", "impactfactor"],
    year: ["年份", "数据年份", "year"],
    color: ["颜色", "标签颜色", "显示颜色", "color", "labelcolor"],
  };
  const row = headings.map(field);
  return Object.fromEntries(Object.entries(fields).map(([key, names]) =>
    [key, row.findIndex(cell => names.includes(cell))]));
}

function locateCustomHeader(rows) {
  for (let position = 0; position < rows.length; position++) {
    const header = customColumns(rows[position]);
    if (header.name >= 0) return { ...header, position };
  }
  return null;
}

function importCustomWorkbook(workbook, filename, selection, defaultYear = "") {
  if (defaultYear && !/^(?:19|20)\d{2}$/.test(defaultYear)) throw new Error("请填写 1900–2099 的四位数据年份。");
  const table = tableFromWorkbook(workbook, locateCustomHeader, selection);
  if (!table) throw new Error("表头需要包含「期刊名」。");
  const { header, rows } = table;
  const journals = new Map();

  for (let i = header.position + 1; i < rows.length; i++) {
    const row = rows[i];
    const name = clean(row[header.name]);
    const normalizedName = journalKey(name);
    const partition = clean(row[header.partition]);
    const impactText = clean(row[header.impact]);
    if (!name && !partition && !impactText) continue;

    const category = clean(row[header.category]);
    const year = clean(row[header.year]) || defaultYear;
    const colorText = clean(row[header.color]);
    const color = CCJcr.customLabelColor(colorText);
    const issnValues = [row[header.issn], row[header.eissn]].map(clean).filter(Boolean);
    const issns = [...new Set(issnValues.map(issnKey))].sort();
    const impact = impactText && /^\d+(?:\.\d+)?$/.test(impactText) ? Number(impactText) : null;
    const invalid = !normalizedName || name.length > 256 || partition.length > 80 || category.length > 256
      || issns.includes("") || (year && !/^(?:19|20)\d{2}$/.test(year))
      || (impactText && !Number.isFinite(impact));
    const rowNumber = header.rowOffset + i + 1;
    if (invalid) throw new Error("第 " + rowNumber + " 行无效，请检查期刊名、ISSN、年份、分区及影响因子。");
    if (colorText && !color) throw new Error("第 " + rowNumber + " 行的颜色需要使用 #RRGGBB 格式。");

    const identity = JSON.stringify([normalizedName, issns]);
    if (!journals.has(identity)) journals.set(identity, { name, issns, metrics: new Map() });
    if (!category && !year && !partition && impact === null && !color) continue;
    const metrics = journals.get(identity).metrics;
    const metricKey = JSON.stringify([category, year]);
    const existing = metrics.get(metricKey);
    if ((existing?.[2] && partition && existing[2] !== partition)
      || (existing?.[3] != null && impact != null && existing[3] !== impact)
      || (existing?.[4] && color && existing[4] !== color)) {
      throw new Error("第 " + rowNumber + " 行与同刊、同学科、同年份的记录冲突。");
    }
    const metric = [category, year, partition || existing?.[2] || "", impact ?? existing?.[3] ?? null];
    const labelColor = color || existing?.[4];
    if (labelColor) metric.push(labelColor);
    metrics.set(metricKey, metric);
  }

  if (!journals.size) throw new Error("表中没有可导入的期刊。");
  return {
    filename,
    journals: [...journals.values()].map(({ name, issns, metrics }) => [name, issns, [...metrics.values()]]),
  };
}
