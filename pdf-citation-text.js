"use strict";

globalThis.CCPdfCitationText = (() => {
  const heading = /^(?:\d+(?:\.\d+)*\.?\s+)?(?:references|bibliography|works cited|参考文献)[:：]?$/iu;
  const endHeading = /^(?:appendix(?:\s+[a-z\d])?|supplementary (?:data|materials)|附录)(?:\s*[.:：]|$)/iu;
  const year = String.raw`(?:18|19|20)\d{2}[a-z]?`;
  const authorEntry = /^([\p{L}][\p{L}\p{M}'’ .-]{0,55}),\s*(?:\p{L}\.|\p{Lu}\p{Ll}+(?=,|\.\s+\d{4}\.))/u;
  const chineseAuthor = /^([\p{Script=Han}]{2,4})(?=[,，、.。\s（(])/u;
  const numberEntry = /^(?:[\[［](\d+)[\]］]|(\d+)\.\s+)\s*/u;
  const yearEntry = new RegExp(String.raw`[(（](${year})[)）]`, "iu");
  const plainYearEntry = new RegExp(String.raw`\.\s+(${year})\.(?=\s|$)`, "iu");
  const surname = String.raw`(?:(?:[Vv]an(?: de[nr]?)?|[Dd]e(?: la| los| las)?|del|da|dos|von|di|du|le)\s+)?\p{Lu}[\p{L}\p{M}'’.-]*`;
  const coauthors = String.raw`(?:\s+(?:et\.?\s*al\.?|and (?:colleagues|others)|et alia|y otros|und andere|et autres|(?:&|and|und|y|et)\s+${surname})|\s*等)?`;
  const inline = new RegExp(
    String.raw`(?<![\p{L}\p{N}])(${surname}|[\p{Script=Han}]{2,4}?)${coauthors}(?:['’]s)?(\s*[,，（(]\s*|\s+|(?<=等))(${year})((?:[,，]\s*${year})*)(?=\s*[,，;；:：)）\]］]|\s+and\s+\p{Lu})`, "gu",
  );
  const parenthetical = /\([^()（）]{0,1000}\)|（[^()（）]{0,1000}）|\[[^\[\]]{0,1000}\]|［[^［］]{0,1000}］/gu;
  const numericInline = /[\[［]\s*\d+(?:\s*(?:[,;，；、]|[-–−—])\s*\d+)*\s*[\]］]/gu;
  const followingYear = new RegExp(year, "gu");
  const indexes = new WeakMap();

  // Keep the same UTF-16 length for DOM Range offsets while matching citations.
  function restoreAccents(text) {
    return text.replace(/\u0014(\p{L})/gu, "$1\u030c").replace(/([\u0012\u0013])(\p{L})/gu, (_, accent, base) =>
      base + (accent === "\u0012" ? "\u0300" : "\u0301"));
  }

  function key(surname, date) {
    return surname.replace(/\s+/gu, " ").normalize("NFD").replace(/[\p{M}¨´\x60ˇ˜¸]|['’]$/gu, "").toLowerCase() + ":" + date.toLowerCase();
  }

  function appendRun(runs, text, { italic = false, bold = false } = {}) {
    if (!text) return;
    const previous = runs.at(-1);
    if (previous && previous.italic === italic && previous.bold === bold) previous.text += text;
    else runs.push({ text, italic, bold });
  }

  function sliceRuns(runs, start, end) {
    const output = [];
    let offset = 0;
    for (const run of runs) {
      const next = offset + run.text.length;
      if (next > start && offset < end) {
        appendRun(output, run.text.slice(Math.max(0, start - offset), end - offset), run);
      }
      offset = next;
      if (offset >= end) break;
    }
    return output;
  }

  function formatReference(lines, annotatedDoi) {
    const runs = [];
    for (const line of lines) {
      const plain = line.runs.map(run => run.text).join("");
      if (!plain.trim()) continue;
      const trimmed = sliceRuns(line.runs, plain.length - plain.trimStart().length, plain.trimEnd().length);
      const before = runs.at(-1);
      const after = trimmed[0];
      if (before) appendRun(runs, " ", before.italic === after.italic && before.bold === after.bold ? before : {});
      for (const run of trimmed) appendRun(runs, run.text, run);
    }
    for (const run of runs) run.text = restoreAccents(run.text).normalize("NFC");
    const raw = runs.map(run => run.text).join("");
    const link = raw.match(/(?<![\p{L}\p{N}_/])(https?:\/\/\s*(?:dx\.)?doi\.\s*org\/|doi\s*[:：])\s*(10\.\d{4,9}\/\s*[^\s<>]+)/iu);
    const printed = link?.[2].replace(/\s+/gu, "");
    const candidate = printed && CCArticleLinks.textMatches(printed)[0];
    let doi = annotatedDoi;
    if (candidate) {
      const start = link.index;
      const idStart = start + link[0].length - link[2].length;
      const resolver = /^https?:/iu.test(link[1]);
      let end = start + link[0].length - (printed.length - candidate.label.length);
      const doiText = URL.parse(annotatedDoi)?.pathname.slice(1).toLowerCase();
      if (doiText) {
        // Match the identifier independently of the prefix when a DOI wraps across lines.
        let cursor = idStart;
        let matched = 0;
        while (cursor < raw.length && matched < doiText.length) {
          const char = raw[cursor++];
          if (/\s/u.test(char)) continue;
          if (char.toLowerCase() !== doiText[matched]) break;
          matched += 1;
        }
        if (matched === doiText.length && cursor >= end) end = cursor;
        else doi = undefined;
      }
      const prefix = link[1].replace(/\s+/gu, "");
      const identifier = raw.slice(idStart, end).replace(/\s+/gu, "");
      doi ??= resolver ? prefix + identifier : CCArticleLinks.destination(candidate.doi);
      const linked = (resolver ? prefix : raw.slice(start, idStart)) + identifier;
      runs.splice(0, runs.length, ...sliceRuns(runs, 0, start), { text: linked, href: doi },
        ...sliceRuns(runs, end, raw.length));
    }
    const text = runs.map(run => run.text).join("");
    const tail = candidate ? raw.slice(0, link.index).trimEnd() : raw;
    let venue;
    let venueStart = -1;
    for (const run of runs) {
      if (!run.italic) continue;
      const candidate = run.text.trim().split(/,\s*\d/u, 1)[0].replace(/[.,;:]+$/u, "").trim();
      if (candidate.length < 3 || candidate.length > 160 || !/\p{L}/u.test(candidate)) continue;
      const at = tail.lastIndexOf(candidate);
      const after = at >= 0 ? tail.slice(at + candidate.length) : "";
      const before = at >= 0 ? tail.slice(0, at) : "";
      if (at >= 0 && /[.!?]["”’)]?\s*$/u.test(before)
          // Some PDFs extract the page-range dash as "e" (258e279). Keep the printed runs intact.
          && /^(?:[\s.,;:()\d–—−-]|(?<=\d)e(?=\d)|\barticle\b|\be(?=\d))*$/iu.test(after)) {
        venue = candidate.replace(/(?<=\p{Ll})-\s+(?=\p{Ll})/gu, "");
        venueStart = at;
      }
    }
    const titleSource = venueStart < 0 ? tail : tail.slice(0, venueStart);
    const plainDate = authorEntry.test(tail) ? tail.slice(0, 220).match(plainYearEntry) : null;
    const afterAuthor = titleSource.match(/[(（](?:18|19|20)\d{2}[a-z]?[)）]\.\s+(.+)/iu)?.[1]?.trim()
      ?? (plainDate ? titleSource.slice(plainDate.index + plainDate[0].length).trim() : "");
    const title = (venueStart < 0 ? (afterAuthor.match(/^.+?[.!?](?=\s|$)/u)?.[0] ?? afterAuthor) : afterAuthor)
      .replace(/\.$/u, "");
    const numbered = tail.match(/^\[\d+\]\s*(.+?(?<!\b\p{Lu})[.!?])\s+(.+?[.!?])(?=\s|$)/u);
    const name = tail.match(authorEntry)?.[1] ?? tail.match(chineseAuthor)?.[1] ?? numbered?.[1].split(/,|\s+and\s+/u)[0]
      .trim().split(/\s+/u).at(-1)?.replace(/\.$/u, "");
    const date = tail.match(yearEntry)?.[1] ?? plainDate?.[1] ?? tail.match(/(?:,|[.]\s)\s*((?:18|19|20)\d{2})[.]?\s*$/u)?.[1];
    const numericTitle = numbered?.[2].replace(/(?:,\s*(?:18|19|20)\d{2})?\.$/u, "") ?? "";
    return { text, runs, doi, venue, title: title || numericTitle, author: name, year: date };
  }

  async function readLines(pdf, number) {
    const { items, styles } = await (await pdf.getPage(number)).getTextContent();
    const lines = [];
    let line;
    let pendingCaron;
    for (const item of items) {
      if (!item.str?.trim()) {
        if (item.hasEOL) line = null;
        continue;
      }
      const [, , , , x, y] = item.transform;
      if (item.str === "\u0014") {
        pendingCaron = { x, y };
        continue;
      }
      const str = pendingCaron && Math.abs(x - pendingCaron.x) < 1.5 && Math.abs(y - pendingCaron.y) < 4
        ? restoreAccents("\u0014" + item.str) : item.str;
      pendingCaron = null;
      if (!line || Math.abs(y - line.y) > 1.5 || x < line.x - 8) {
        line = { x, y, top: y + item.height, page: number, text: "", runs: [] };
        lines.push(line);
      }
      const gap = x - (line.end ?? x);
      if (line.text && gap > 1 && !/\s$/u.test(line.text) && !/^\s/u.test(item.str)) {
        line.text += " ";
        appendRun(line.runs, " ", line.runs.at(-1));
      }
      line.text += str;
      appendRun(line.runs, str, styles[item.fontName]);
      line.end = x + item.width;
      if (item.hasEOL) line = null;
    }
    for (const line of lines) line.text = restoreAccents(line.text.trim()).normalize("NFC");
    return lines;
  }

  function add(index, id, entry) {
    index.set(id, index.has(id) ? null : entry);
  }

  function build(blocks) {
    const entries = new Map();
    const parts = [];
    let start;
    let note;
    function collect() {
      if (!start) return;
      const formatted = formatReference(parts);
      const entry = { ...formatted, page: start.page, x: start.x, y: start.top };
      if (note.number) add(entries, "#" + note.number, entry);
      const lead = entry.text.slice(0, 220);
      const date = lead.match(yearEntry)?.[1] ?? lead.match(plainYearEntry)?.[1];
      if (note.author && date) add(entries, key(note.author, date), entry);
    }
    for (const lines of blocks) {
      for (const line of lines) {
        if (endHeading.test(line.text)) {
          collect();
          return entries;
        }
        const numeric = line.text.match(numberEntry);
        // Some PDFs emit accents as separate glyphs in the author name or initials.
        const author = line.text.replace(/[¨´`ˇ˜¸]\s*(?=\p{L})/gu, "").match(authorEntry)?.[1]
          ?? line.text.match(chineseAuthor)?.[1];
        const sameMargin = !start || line.page !== start.page || line.x <= start.x + 4 || line.x > start.x + 100;
        if (sameMargin && (numeric || author)) {
          collect();
          start = line;
          note = { number: numeric?.[1] || numeric?.[2], author };
          parts.length = 0;
        }
        if (start && !/^\d+$/u.test(line.text)) parts.push(line);
      }
    }
    collect();
    return entries;
  }

  async function indexPdf(pdf) {
    const blocks = [];
    for (let page = pdf.numPages; page >= 1; page -= 1) {
      const lines = await readLines(pdf, page);
      const section = lines.findIndex(line => heading.test(line.text));
      if (section >= 0) {
        blocks.unshift(lines.slice(section + 1));
        return { entries: build(blocks), headingPage: page, headingY: lines[section].y };
      }
      blocks.unshift(lines);
    }
    return null;
  }

  function index(pdf) {
    if (!indexes.has(pdf)) indexes.set(pdf, indexPdf(pdf).catch(() => null));
    return indexes.get(pdf);
  }

  function matches(text, entries) {
    text = restoreAccents(text);
    const result = [];
    const authorCitations = [];

    function addGroup(start, end, parts, closing = "") {
      const resolved = parts.filter(part => part.entry);
      if (!resolved.length) return;
      const group = {
        label: text.slice(start, end) + closing,
        choices: resolved.map(part => ({
          start: part.start - start, end: part.end - start, entry: part.entry,
        })),
      };
      // The individual numbers in a printed range share a single clickable area.
      resolved.forEach((part, selected) => {
        const previous = resolved[selected - 1];
        if (previous?.start === part.start && previous.end === part.end) return;
        const label = part.label ?? text.slice(part.start, part.end);
        result.push({ start: part.start, end: part.end, label, group, selected });
      });
    }

    for (const match of text.matchAll(inline)) {
      const [label, printedAuthor, separator, date, following] = match;
      const start = match.index;
      const end = start + label.length - following.length;
      const author = printedAuthor.replace(/['’]s$/u, "");
      const id = key(author, date);
      let entry = entries.get(id);
      // Some publishers add "a" in the body even when the bibliography prints a bare year.
      if (!entries.has(id) && id.endsWith("a")) {
        const bare = id.slice(0, -1);
        if (![...entries.keys()].some(other => other.length === id.length && other.startsWith(bare))) {
          entry = entries.get(bare);
        }
      }
      const parts = [{ start, end, entry }];
      for (const next of following.matchAll(followingYear)) {
        const start = end + next.index;
        parts.push({ start, end: start + next[0].length, label: author + ", " + next[0], entry: entries.get(key(author, next[0])) });
      }
      const afterYears = start + label.length;
      const closing = { "(": ")", "（": "）" }[separator.trim()[0]];
      const suffix = closing && text.slice(afterYears, afterYears + 121).match(/^[^()（）]*[)）]/u)?.[0];
      const paired = suffix?.endsWith(closing);
      authorCitations.push({
        start, end: afterYears + (paired ? suffix.length : 0), parts,
        closing: paired ? "" : closing,
      });
    }

    let citation = 0;
    for (const enclosure of text.matchAll(parenthetical)) {
      const start = enclosure.index;
      const end = start + enclosure[0].length;
      while (citation < authorCitations.length && authorCitations[citation].start < start) {
        const single = authorCitations[citation++];
        addGroup(single.start, single.end, single.parts, single.closing);
      }
      const parts = [];
      while (citation < authorCitations.length && authorCitations[citation].end <= end) {
        parts.push(...authorCitations[citation++].parts);
      }
      addGroup(start, end, parts);
    }
    for (const single of authorCitations.slice(citation)) addGroup(single.start, single.end, single.parts, single.closing);

    for (const group of text.matchAll(numericInline)) {
      const tokens = [...group[0].matchAll(/\d+(?:\s*[-–−—]\s*\d+)?/gu)];
      const parts = [];
      for (const token of tokens) {
        const [first, last = first] = token[0].split(/\s*[-–−—]\s*/u).map(Number);
        if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last < first || last - first > 40) continue;
        const start = group.index + token.index;
        const end = start + token[0].length;
        for (let number = first; number <= last; number += 1) {
          const entry = entries.get("#" + number);
          if (entry) parts.push({ start, end, entry });
        }
      }
      addGroup(group.index, group.index + group[0].length, parts);
    }
    return result.sort((left, right) => left.start - right.start);
  }

  function textRanges(textLayer, findMatches) {
    const segments = [];
    let text = "";
    const walker = document.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode(node) {
        return node.nodeType === Node.TEXT_NODE || node.nodeName === "BR"
          ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      },
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeName === "BR") {
        text += "\n";
        continue;
      }
      const start = text.length;
      text += node.data;
      segments.push({ start, end: text.length, node });
    }
    return findMatches(text).flatMap(match => {
      const first = segments.find(segment => segment.end > match.start);
      const last = segments.find(segment => segment.end >= match.end);
      if (!first || !last) return [];
      const range = new Range();
      range.setStart(first.node, Math.max(0, match.start - first.start));
      range.setEnd(last.node, match.end - last.start);
      return [{ ...match, range }];
    });
  }

  const ranges = (textLayer, entries) => textRanges(textLayer, text => matches(text, entries));

  return { index, matches, ranges, textRanges, readLines, appendRun, formatReference };
})();
