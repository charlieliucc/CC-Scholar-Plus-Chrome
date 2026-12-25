// Usage: node scripts/build-pubmed-journals.mjs /path/to/J_Medline.txt
// Source: https://ftp.ncbi.nlm.nih.gov/pubmed/J_Medline.txt
import { readFile, writeFile } from "node:fs/promises";
import "../js/jcr-data.js";

const input = process.argv[2];
if (!input) throw new Error("Provide the path to J_Medline.txt");
const source = await readFile(input, "utf8");
const aliases = new Map();
for (const record of source.split(/^--+\r?$/m)) {
  const fields = new Map(record.split(/\r?\n/).filter(line => line.includes(": "))
    .map(line => [line.slice(0, line.indexOf(": ")), line.slice(line.indexOf(": ") + 2)]));
  const title = CCJcr.clean(fields.get("JournalTitle"));
  if (!title) continue;
  const issns = [...new Set([fields.get("ISSN (Print)"), fields.get("ISSN (Online)")]
    .map(CCJcr.issnKey).filter(Boolean))].sort();
  const journal = [title, ...issns];
  for (const abbreviation of [fields.get("MedAbbr"), fields.get("IsoAbbr")]) {
    const key = CCJcr.journalKey(abbreviation);
    if (!key) continue;
    const previous = aliases.get(key);
    if (!aliases.has(key)) aliases.set(key, journal);
    else if (JSON.stringify(previous) !== JSON.stringify(journal)) aliases.set(key, null);
  }
}
if (!aliases.size) throw new Error("No journal abbreviations found in J_Medline.txt");
const sorted = [...aliases].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
await writeFile(new URL("../data/pubmed-journals.json", import.meta.url),
  "{\n" + sorted.map(([key, journal]) => JSON.stringify(key) + ":" + JSON.stringify(journal)).join(",\n") + "\n}\n");
