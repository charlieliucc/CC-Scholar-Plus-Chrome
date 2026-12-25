"use strict";

globalThis.CCExcerptModel = (() => {
  const limit = 50000;
  const context = 64;
  const pdfColors = Object.freeze({ yellow: "黄色", green: "绿色", blue: "蓝色", pink: "粉色" });
  const noteLimit = 2000;
  const validPdfDetails = value => Boolean(value && Object.hasOwn(pdfColors, value.color)
    && typeof value.note === "string" && value.note.length <= noteLimit);
  const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
  const tracking = /^(?:utm_.*|gclid|fbclid|msclkid|mc_cid|mc_eid)$/iu;
  const doi = value => typeof value === "string" && /^10\.\d{4,9}\/[^\s]+$/u.test(value.trim()) && value.length <= 300
    ? value.trim().toLowerCase() : "";
  const isId = value => typeof value === "string" && idPattern.test(value);

  function source(value) {
    if (typeof value !== "string" || value.length > 8192) return null;
    try {
      const url = new URL(value);
      if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return null;
      const fragment = url.hash.split(":~:")[0];
      url.hash = /^#!?\//u.test(fragment) ? fragment : "";
      if ([...url.searchParams.keys()].some(key => tracking.test(key))) {
        url.search = url.search.slice(1).split("&").filter(pair => {
          const [key] = new URLSearchParams(pair).keys();
          return !tracking.test(key);
        }).join("&");
      }
      return url.href;
    } catch {
      return null;
    }
  }

  function validQuote(quote) {
    return Boolean(quote && typeof quote.exact === "string" && quote.exact.trim()
      && quote.exact.length <= limit && [quote.prefix, quote.suffix].every(value =>
        typeof value === "string" && value.length <= context)
      && Number.isSafeInteger(quote.start) && quote.start >= 0);
  }

  const isFingerprint = value => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);
  const isPage = value => Number.isSafeInteger(value) && value > 0;

  function validPdf(pdf) {
    if (!pdf || !isFingerprint(pdf.fingerprint) || !Array.isArray(pdf.pages)
        || !pdf.pages.length || pdf.pages.length > 100) return false;
    return pdf.pages.every((part, index) => part && isPage(part.page)
      && (!index || pdf.pages[index - 1].page < part.page)
      && Array.isArray(part.rects) && part.rects.length > 0 && part.rects.length <= 3000
      && part.rects.every(rect => Array.isArray(rect) && rect.length === 4
        && rect.every(Number.isFinite) && rect[0] < rect[2] && rect[1] < rect[3]));
  }

  function validRecord(entry) {
    return Boolean(entry && isId(entry.id) &&
      ((entry.source && source(entry.source) === entry.source) || (entry.source === null && entry.pdf))
      && (entry.doi === undefined || (typeof entry.doi === "string" && entry.doi === doi(entry.doi)))
      && typeof entry.title === "string" && entry.title.length <= 1000
      && typeof entry.text === "string" && entry.text.trim() && entry.text.length <= limit
      && typeof entry.createdAt === "string" && Number.isFinite(Date.parse(entry.createdAt))
      && (entry.pdf === undefined ? validQuote(entry.quote) && entry.details === undefined
        : validPdf(entry.pdf) && (entry.details === undefined || validPdfDetails(entry.details))));
  }

  function validBackup(value) {
    return value?.version === 1 && Array.isArray(value.entries) && value.entries.every(validRecord)
      && new Set(value.entries.map(entry => entry.id)).size === value.entries.length;
  }

  return { limit, context, pdfColors, noteLimit, validPdfDetails, doi, isId, source,
    isFingerprint, validPdf, validQuote, validRecord, validBackup };
})();
