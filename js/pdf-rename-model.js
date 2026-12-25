"use strict";

globalThis.CCPdfRename = (() => {
  const key = "pdfDownloadRename";
  const defaults = { enabled: false, timing: "before", showStatus: true, template: "{apaAuthors} {year} - {title}", titleLimit: 100 };
  const fields = new Set(["apaAuthors", "authors", "firstAuthor", "year", "title", "journal", "doi"]);
  const tokens = /\{([a-zA-Z]+)\}/g;
  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const words = new Intl.Segmenter(undefined, { granularity: "word" });
  const encoder = new TextEncoder();
  const example = { title: "How Digital Tools Shape Collaborative Research", authors: ["Maria Chen", "Jordan Lee", "Kai Wang"], year: "2025",
    journal: "Journal of Research", doi: "10.0000/example" };
  const clean = value => typeof value === "string" ? value.normalize("NFC").replace(/\s+/gu, " ").trim() : "";

  function validTemplate(value) {
    if (typeof value !== "string" || !value.trim() || value.length > 200) return false;
    const names = [...value.matchAll(tokens)].map(match => match[1]);
    return names.length > 0 && names.every(name => fields.has(name)) && !/[{}]/u.test(value.replace(tokens, ""));
  }

  function valid(value) {
    return Boolean(value && typeof value.enabled === "boolean" && validTemplate(value.template)
      && Number.isInteger(value.titleLimit) && value.titleLimit >= 10 && value.titleLimit <= 200);
  }

  function normalize(value) {
    return valid(value) ? { enabled: value.enabled, timing: "before",
      showStatus: value.showStatus !== false, template: value.template.trim(), titleLimit: value.titleLimit } : { ...defaults };
  }

  // Metadata and cached bylines may already have flattened affiliation superscripts.
  function cleanAuthor(value) {
    const name = clean(value);
    if (/\b(?:group|team|collaboration|consortium|committee|organization|university|institute)\b/iu.test(name)) return name;
    return name.replace(/(?<=\p{L})\s*[⁰¹²³⁴⁵⁶⁷⁸⁹]+(?:\s*[,，、]\s*[⁰¹²³⁴⁵⁶⁷⁸⁹]+)*\s*[*＊†‡]*$/u, "")
      .replace(/^([\p{Script=Han}·]{2,8})\s*[0-9０-９]{1,2}(?:\s*[,，、]\s*[0-9０-９]{1,2})*\s*[*＊†‡]*$/u, "$1");
  }

  function authorName(author) {
    return cleanAuthor(typeof author === "string" ? author : author?.name || [author?.given, author?.family].filter(Boolean).join(" "));
  }

  function surname(author) {
    const name = authorName(author);
    if (!name || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(name)) return name;
    if (typeof author === "object" && (author?.family || author?.name)) return cleanAuthor(author.family || author.name);
    if (name.includes(",")) return clean(name.split(",")[0]);
    if (/\b(?:group|team|collaboration|consortium|committee|organization|university|institute)\b/iu.test(name)) return name;
    const parts = name.split(" ");
    if (parts.length > 1 && /^(?:Jr\.?|Sr\.?|II|III|IV)$/iu.test(parts.at(-1))) parts.pop();
    let start = parts.length - 1;
    while (start > 0 && /^(?:al|bin|da|de|del|della|den|der|di|dos|du|la|le|ten|ter|van|von)$/iu.test(parts[start - 1])) start--;
    return parts.slice(start).join(" ");
  }

  function apaAuthors(authors) {
    const names = authors.map(surname).filter(Boolean);
    if (names.length < 2) return names[0] || "";
    const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(names[0]);
    if (names.length === 2) return names.join(cjk ? "和" : " & ");
    return names[0] + (cjk ? "等" : " et al.");
  }

  function sanitize(value) {
    return clean(value.replace(/[/:：\\|]+/gu, " - ").replace(/[<>?"*\p{Cc}]/gu, " "))
      .replace(/^[. ]+|[. ]+$/gu, "");
  }

  function titleWithin(value, limit, byteLimit) {
    const parts = [...graphemes.segment(value)];
    if (parts.length <= limit && encoder.encode(value).length <= byteLimit) return value;
    const ellipsis = "…";
    let cut = 0;
    let bytes = encoder.encode(ellipsis).length;
    for (const part of parts.slice(0, Math.max(0, limit - 1))) {
      bytes += encoder.encode(part.segment).length;
      if (bytes > byteLimit) break;
      cut = part.index + part.segment.length;
    }
    const tail = [...words.segment(value)].find(word => word.index < cut && word.index + word.segment.length > cut);
    if (tail?.isWordLike && tail.index && /\p{Script=Latin}/u.test(tail.segment)) cut = tail.index;
    const text = value.slice(0, cut).trimEnd().replace(/[\s,;:，；：.。-]+$/u, "");
    return text ? text + ellipsis : "";
  }

  function filename(paper, options, format = "pdf") {
    const settings = normalize(options);
    const authors = (Array.isArray(paper?.authors) ? paper.authors : []).filter(authorName);
    const title = sanitize(clean(paper?.title));
    const values = {
      apaAuthors: apaAuthors(authors), authors: authors.map(authorName).join(", "), firstAuthor: authorName(authors[0]),
      year: clean(paper?.year), title, journal: clean(paper?.journal), doi: clean(paper?.doi),
    };
    const template = settings.template.replace(/\.(?:pdf|epub|caj|docx?)$/iu, "");
    const selected = [...template.matchAll(tokens)].map(match => match[1]);
    if (!title || selected.some(name => !values[name])) return "";
    const render = currentTitle => sanitize(template.replace(tokens, (_, name) => name === "title" ? currentTitle : values[name]));
    const fileLimit = 235;
    const titleCount = selected.filter(name => name === "title").length;
    const overhead = encoder.encode(render("x")).length - titleCount;
    const titleLimit = Math.floor((fileLimit - overhead) / Math.max(1, titleCount));
    const shortTitle = titleCount ? titleWithin(title, settings.titleLimit, titleLimit) : title;
    const stem = render(shortTitle);
    if (!stem || (titleCount && !shortTitle) || encoder.encode(stem).length > fileLimit) return "";
    const safeStem = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(stem) ? "_" + stem : stem;
    return safeStem + "." + (["epub", "caj", "doc", "docx"].includes(format) ? format : "pdf");
  }

  function doi(value) {
    const match = clean(value).replace(/^https?:\/\/(?:dx\.)?doi\.org\//iu, "").match(/^10\.\d{4,9}\/[^\s<>"?#]+$/iu);
    return match && match[0].length <= 512 ? match[0].toLowerCase() : "";
  }

  function supplement(value) {
    return /(?:^|[\s/_.-])(?:supplement(?:al|ary|ary\s+material)?|suppl|mmc\d+|supporting[\s_.-]+information)(?=$|[\s/_.-])|补充材料|附件材料/iu.test(value || "");
  }

  function scienceDirectPii(value) {
    const url = CCPdfReader.onlineUrl(value);
    if (url?.hostname === "www.sciencedirect.com" || url?.hostname === "sciencedirect.com") {
      return url.pathname.match(/^\/science\/article\/(?:abs\/)?pii\/(S[A-Z0-9]{16})(?:\/(?:pdf|pdfft))?\/?$/iu)?.[1].toUpperCase() || "";
    }
    if (url?.hostname === "pdf.sciencedirectassets.com") {
      return url.pathname.match(/\/1-s2\.0-(S[A-Z0-9]{16})\/main\.pdf$/iu)?.[1].toUpperCase() || "";
    }
    return "";
  }

  function fromPdf({ info, metadata }) {
    const field = name => metadata?.get(name);
    const publication = clean(field("prism:publicationname"));
    const subject = clean(info?.Subject);
    const subjectYear = /,\s*((?:18|19|20)\d{2})\.?\s+doi:/iu.exec(subject)?.[1];
    const year = [field("prism:publicationdate"), field("prism:coverdate"), subjectYear].map(clean)
      .find(value => /^(?:18|19|20)\d{2}(?:$|[-/])/u.test(value))?.slice(0, 4) || "";
    const id = [field("prism:doi"), field("crossmark:doi"), field("dc:identifier"),
      /\bdoi:\s*(10\.\d{4,9}\/[^\s;,]+)/iu.exec(subject)?.[1]].map(doi).find(Boolean) || "";
    const embeddedAuthors = [field("dc:creator")].flat().slice(0, 30).map(name => clean(name).slice(0, 200)).filter(Boolean);
    const authors = embeddedAuthors.length ? embeddedAuthors : clean(info?.Author).split(/\s*;\s*/u).filter(Boolean);
    return {
      title: (clean(field("dc:title")) || clean(info?.Title)).slice(0, 1000),
      authors,
      year, doi: id, journal: publication,
    };
  }

  // Some older journals print the author list twice around the issue and title.
  async function withCover(document, paper) {
    if (paper.doi || paper.journal || paper.year || supplement(paper.title)) return paper;
    try {
      const { items } = await (await document.getPage(1)).getTextContent();
      const lines = items.map(item => (item.str || "") + (item.hasEOL ? "\n" : ""))
        .join("").split("\n").map(clean).filter(Boolean).slice(0, 16);
      const issue = lines.findIndex(line => /,\s*(?:Spring|Summer|Fall|Autumn|Winter)\s+(?:19|20)\d{2}$/iu.test(line));
      const by = lines.findIndex(line => /^By\s+/iu.test(line));
      if (issue < 1 || issue > 4 || by < issue + 2 || by > issue + 10) return paper;
      const names = lines[by].replace(/^By\s+/iu, "");
      if (!lines.slice(0, issue).includes(names)) return paper;
      const title = lines.slice(issue + 1, by).join(" ");
      const journal = lines[issue].slice(0, lines[issue].lastIndexOf(",")).trim();
      if (!journal || title.length < 10 || supplement(title)) return paper;
      return { ...paper, title, journal, authors: names.split(/\s+(?:&|and)\s+/iu), year: lines[issue].slice(-4) };
    } catch { return paper; }
  }

  return { key, defaults, example, validTemplate, valid, normalize, filename, doi, supplement, scienceDirectPii, fromPdf, withCover };
})();
