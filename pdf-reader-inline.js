"use strict";

(() => {
  const reader = CCPdfReader;
  if (!reader.onlineUrl(location.href)) return;
  let frame;
  let pending = false;

  function occupiesReadingArea() {
    if (window === window.top || (window.innerWidth >= 700 && window.innerHeight >= 350)) return true;
    try {
      return window.innerWidth >= window.top.innerWidth * .95 && window.innerHeight >= window.top.innerHeight * .95;
    } catch {
      return false;
    }
  }

  function isPdfDocument() {
    return document.contentType.toLowerCase() === reader.mimeType && occupiesReadingArea();
  }

  async function mount(manual = false) {
    if (frame || pending) return true;
    if (!isPdfDocument() || !document.body) return false;
    pending = true;
    let channel;
    try {
      const result = await chrome.runtime.sendMessage({ type: "pdf-embed-register", manual });
      if (!result?.url) return false;
      const viewer = document.createElement("iframe");
      viewer.title = "CC 学术阅读器";
      viewer.allow = "clipboard-write; fullscreen";
      Object.assign(viewer.style, {
        position: "fixed", inset: "0", width: "100%", height: "100%",
        border: "0", zIndex: "2147483647", backgroundColor: "Canvas",
      });
      const source = new URL(location.href);
      source.hash = "";
      const extensionOrigin = chrome.runtime.getURL("").replace(/\/$/u, "");
      const covered = new Map();
      channel = new MessageChannel();
      const scienceDirect = /(?:^|\.)sciencedirect(?:assets)?\.com$/iu.test(source.hostname);
      const download = new AbortController();
      const ranges = new AbortController();
      let started = false;
      let total = 0;
      let loaded = 0;
      let idle;
      const requestHeaders = result.accept ? { Accept: result.accept } : {};
      let validator;
      let validatorHeader;
      // Cap speculative traffic on slow links and signed publisher URLs.
      const maxRangeBytes = 512 * 1024;
      let rangeBudget = 0;
      function stop() {
        clearTimeout(idle);
        download.abort();
        ranges.abort();
      }
      function activity() {
        clearTimeout(idle);
        idle = setTimeout(stop, 45000);
      }
      // Let cached or fast sequential bytes satisfy PDF.js before issuing an extra GET.
      async function readRange({ begin, end }) {
        if (!rangeBudget || !Number.isSafeInteger(begin) || !Number.isSafeInteger(end)
            || begin < 0 || end > total || end <= begin || end - begin > maxRangeBytes) return;
        await new Promise(resolve => setTimeout(resolve, 100));
        if (ranges.signal.aborted || !rangeBudget || begin < loaded) return;
        rangeBudget--;
        try {
          const headers = { ...requestHeaders, Range: `bytes=${begin}-${end - 1}` };
          if (validator) headers["If-Range"] = validator;
          const response = await fetch(source.href, {
            mode: "same-origin", headers, signal: ranges.signal,
          });
          if (response.status !== 206 || response.headers.has("content-encoding")
              || response.headers.get("content-range") !== `bytes ${begin}-${end - 1}/${total}`
              || (validator && response.headers.get(validatorHeader) !== validator)) {
            ranges.abort();
            return;
          }
          const chunk = await response.arrayBuffer();
          if (chunk.byteLength !== end - begin) return ranges.abort();
          if (!ranges.signal.aborted && loaded < end) {
            channel.port1.postMessage({ type: "range", begin, chunk }, [chunk]);
          }
        } catch {
          // PDF.js also resolves pending byte requests as the main stream reaches them.
          ranges.abort();
        }
      }
      function showOriginal(explicit = false) {
        stop();
        // Only a user choice should disable the reader on the next refresh.
        if (explicit) history.replaceState(history.state, "", reader.browserUrl(location.href));
        for (const [element, inert] of covered) element.inert = inert;
        channel.port1.close();
        viewer.remove();
        frame = null;
      }
      channel.port1.onmessage = async ({ data }) => {
        if (data === "open-original") {
          showOriginal(true);
          return;
        }
        if (data === "ready") {
          for (const element of viewer.parentElement.children) {
            if (element === viewer) continue;
            covered.set(element, element.inert);
            element.inert = true;
          }
          viewer.focus({ preventScroll: true });
          return;
        }
        if (data === "cancel") return stop();
        if (data?.type === "range") return readRange(data);
        if (data !== "load" || started) return;
        started = true;
        activity();
        try {
          // Use the browser's HTTP cache with the original signed URL and normal freshness checks.
          const response = await fetch(source.href, {
            mode: "same-origin", cache: "default", headers: requestHeaders, signal: download.signal,
          });
          if (frame !== viewer) return;
          // Any publisher may challenge the second fetch. Keep the original navigation intact.
          if (!manual && (response.headers.get("cf-mitigated") === "challenge"
              || [401, 403, 429].includes(response.status))) return showOriginal();
          if (response.status !== 200 || !response.body) throw new Error("Could not fetch PDF");
          const headers = response.headers;
          const length = Number(headers.get("content-length"));
          if (!headers.has("content-encoding") && Number.isSafeInteger(length) && length > 0) total = length;
          const etag = headers.get("etag");
          validatorHeader = etag?.startsWith('"') ? "etag" : "last-modified";
          validator = headers.get(validatorHeader);
          const stream = response.body.getReader();
          let prefix = "";
          let valid = false;
          const pendingChunks = [];
          function send(chunk) {
            const buffer = chunk.byteOffset || chunk.byteLength !== chunk.buffer.byteLength
              ? chunk.slice().buffer : chunk.buffer;
            channel.port1.postMessage({ type: "bytes", total, chunk: buffer }, [buffer]);
          }
          while (true) {
            const { done, value } = await stream.read();
            if (frame !== viewer) return;
            download.signal.throwIfAborted();
            if (!done) {
              activity();
              loaded += value.byteLength;
            }
            if (!valid) {
              if (!done) {
                pendingChunks.push(value);
                prefix += new TextDecoder("latin1").decode(value.subarray(0, 1024 - prefix.length));
              }
              if (!prefix.includes("%PDF-")) {
                if (!done && loaded < 1024) continue;
                if (!manual && (/^(?:text\/html|application\/xhtml\+xml)\b/iu.test(headers.get("content-type"))
                    || /<!doctype\s+html\b|<(?:html|head|body|form)\b/iu.test(prefix))) return showOriginal();
                throw new Error("Invalid PDF header");
              }
              valid = true;
              if (total > 128 * 1024 && headers.get("accept-ranges") === "bytes") {
                rangeBudget = scienceDirect ? 1 : 4;
              }
              for (const chunk of pendingChunks) send(chunk);
              pendingChunks.length = 0;
            } else if (!done) send(value);
            if (done) break;
          }
          if (total && loaded !== total) throw new Error("Incomplete PDF");
          channel.port1.postMessage({ type: "done" });
        } catch {
          if (frame === viewer) channel.port1.postMessage({ failed: true });
        } finally {
          stop();
        }
      };
      viewer.addEventListener("load", () => {
        viewer.contentWindow.postMessage({ type: "cc-pdf-transport" }, extensionOrigin, [channel.port2]);
      }, { once: true });
      viewer.src = result.url;
      document.body.append(viewer);
      frame = viewer;
      return true;
    } catch {
      channel?.port1.close();
      return false;
    } finally {
      pending = false;
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type !== "pdf-embed-manual" || sender.id !== chrome.runtime.id || !isPdfDocument()) return false;
    void mount(true).then(reply, () => reply(false));
    return true;
  });

  // Let the browser initialize its PDF document before placing the CC frame over it.
  document.addEventListener("DOMContentLoaded", () => {
    const params = new URLSearchParams(location.hash.slice(1));
    if (params.get("cc-pdf") !== "browser" && params.get("toolbar") !== "0") setTimeout(() => void mount(), 0);
  }, { once: true });
})();
