import { epubMetadata } from "./epub-metadata.mjs";
import { getDocument, GlobalWorkerOptions } from "../vendor/pdfjs/build/pdf.mjs";

const byteLimit = 8 * 1024 * 1024;
let active = 0;
GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("vendor/pdfjs/build/pdf.worker.mjs");

async function fetchDocument(url, signal, format) {
  const response = await fetch(url, { credentials: "omit", redirect: "error", signal });
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const types = format === "epub" ? ["application/epub+zip", "application/epub", "application/x-epub+zip", "application/zip", "application/x-zip-compressed"] : ["application/pdf", "application/x-pdf"];
  if (!response.ok || !response.body || ![...types, "application/octet-stream", "binary/octet-stream", "application/force-download"].includes(type)
      || Number(response.headers.get("content-length")) > byteLimit) {
    await response.body?.cancel();
    return null;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > byteLimit) return null;
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const data = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.length;
  }
  return data;
}

async function metadata(message) {
  const data = await fetchDocument(message.url, AbortSignal.timeout(2_300), message.format);
  if (data && message.format === "epub") return epubMetadata(data);
  if (!data || new TextDecoder().decode(data.subarray(0, 1024)).indexOf("%PDF-") === -1) return null;
  const task = getDocument({ data, isEvalSupported: false, stopAtErrors: true });
  const timer = setTimeout(() => { void task.destroy().catch(() => {}); }, 1200);
  try {
    const document = await task.promise;
    const paper = await CCPdfRename.withCover(document, CCPdfRename.fromPdf(await document.getMetadata()));
    return paper;
  } finally {
    clearTimeout(timer);
    await task.destroy().catch(() => {});
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.tab) return false;
  if (message?.type !== "pdf-rename-read" || !/^https?:\/\//iu.test(message.url)) return false;
  if (active >= 2) {
    reply(null);
    return false;
  }
  active++;
  void metadata(message).then(reply, () => reply(null)).finally(() => { active--; });
  return true;
});
