"use strict";

function coreColumns(headings) {
  const names = ["期刊名", "期刊名称", "刊名", "journal", "journalname", "journaltitle"];
  const aliases = ["曾用名", "曾用刊名", "原名", "原刊名", "别名", "aliases", "formertitle"];
  const row = headings.map(field);
  return { name: row.findIndex(cell => names.includes(cell)), aliases: row.findIndex(cell => aliases.includes(cell)) };
}

function locateCoreHeader(rows) {
  for (let position = 0; position < rows.length; position++) {
    const header = coreColumns(rows[position]);
    if (header.name >= 0) return { ...header, position };
  }
  return null;
}

function importCoreWorkbook(workbook, filename, version, selection) {
  if (!version) throw new Error("请填写目录年份或版次。");
  const table = tableFromWorkbook(workbook, locateCoreHeader, selection);
  if (!table) throw new Error("表头需要包含「期刊名」。");
  const { header, rows } = table;
  const journals = new Map();
  const validName = name => name.length <= 256 && /[\p{L}\p{N}]/u.test(name);

  for (let i = header.position + 1; i < rows.length; i++) {
    const row = rows[i];
    const name = CCJcr.clean(row[header.name]);
    const aliases = CCJcr.clean(row[header.aliases]).split(/[、；;|｜]/u).map(CCJcr.clean).filter(Boolean);
    if (!name && !aliases.length) continue;
    if (!validName(name) || aliases.some(alias => !validName(alias))) {
      throw new Error("第 " + (header.rowOffset + i + 1) + " 行的期刊名或曾用名无效。");
    }
    const normalized = CCCnkiCore.key(name);
    if (!journals.has(normalized)) journals.set(normalized, { name, aliases: new Set() });
    const entry = journals.get(normalized);
    for (const alias of aliases) {
      if (CCCnkiCore.key(alias) !== normalized) entry.aliases.add(alias);
    }
  }

  if (!journals.size) throw new Error("表中没有可导入的期刊。");
  return { version, filename, journals: [...journals.values()].map(({ name, aliases }) => [name, [...aliases]]) };
}
