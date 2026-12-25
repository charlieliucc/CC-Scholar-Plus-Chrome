"use strict";

(() => {
  const rename = CCPdfRename;
  const cacheKey = "pdfRenameRecentPapers";
  const offscreenPath = "pdf-rename-document.html";
  const enabled = async () => rename.normalize((await chrome.storage.local.get(rename.key))[rename.key]);
  const expiry = 15 * 60_000;
  const nativePdfBlob = "blob:chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/";
  const downloadUrls = item => (item.url?.startsWith(nativePdfBlob) || item.finalUrl?.startsWith(nativePdfBlob))
    ? [item.referrer] : [item.url, item.finalUrl];
  let writes = Promise.resolve();
  let opening;

  function urlKey(value) {
    const url = CCPdfReader.onlineUrl(value);
    if (!url) return "";
    url.hash = "";
    return url.href;
  }

  async function remember(packet, sender) {
    const page = urlKey(sender.url);
    if (!page || !sender.tab || sender.tab.incognito || sender.frameId !== 0 || !Array.isArray(packet?.targets)
      || typeof packet.title !== "string" || !Array.isArray(packet.authors) || rename.supplement(packet.title)
      || !(await enabled()).enabled) return;
    const targets = [...new Set(packet.targets.slice(0, 4).map(urlKey).filter(Boolean))];

    const paper = { title: packet.title.slice(0, 1000), authors: packet.authors.slice(0, 30).filter(name => typeof name === "string").map(name => name.slice(0, 200)),
      year: String(packet.year || "").slice(0, 4), doi: rename.doi(packet.doi), journal: String(packet.journal || "").slice(0, 256) };
    const update = writes.then(async () => {
      const now = Date.now();
      const [{ [cacheKey]: stored = [] }, settings] = await Promise.all([chrome.storage.session.get(cacheKey), enabled()]);
      if (!settings.enabled) return;
      const records = stored.filter(record => record.expires > now);
      const key = articleKey(page);
      const prior = records.find(record => record.page === page && (key.startsWith("ebsco:") ||
        (record.paper.title === paper.title && record.paper.doi === paper.doi)));
      const entry = { page, clickedAt: packet.clicked ? now : prior?.clickedAt, targets: [...new Set([...targets, ...(prior?.targets ?? [])])].slice(0, 8), paper, expires: now + expiry };
      await chrome.storage.session.set({ [cacheKey]: [entry, ...records.filter(record => record !== prior)].slice(0, 100) });
    });
    writes = update.catch(() => {});
    await update;
  }

  function articleKey(value) {
    const url = CCPdfReader.onlineUrl(value);
    if (!url) return "";
    if (/^(research|discovery)\.ebsco\.com$/i.test(url.hostname)) {
      const route = url.pathname.match(/^\/c\/([\w-]+)\/(?:search\/)?(?:details|viewer\/pdf)\/([\w-]+)\/?$/i);
      const id = route?.[2] || url.searchParams.get("recordId");
      const profile = route?.[1] || url.searchParams.get("profileIdentifier") || url.searchParams.get("opid");
      return id && profile ? "ebsco:" + url.hostname + ":" + profile + ":" + id : "";
    }
    if (/(^|\.)jstor\.org$/iu.test(url.hostname)) {
      const id = url.pathname.match(/^\/stable\/(?:pdf\/)?([^/]+?)(?:\.pdf)?\/?$/iu)?.[1];
      return id ? "jstor:" + id : "";
    }
    if (/(^|\.)cambridge\.org$/iu.test(url.hostname)) {
      const id = url.pathname.match(/\/(?:S[\dA-Z]+a)?([a-f0-9]{32})(?=\/|\.|$)/iu)?.[1];
      return id ? "cambridge:" + id.toLowerCase() : "";
    }
    if (url.hostname === "sage.cnpereading.com" || url.hostname === "journals.sagepub.com") {
      try {
        const path = decodeURIComponent(url.pathname);
        const id = path.match(/\/(10\.1177\/[a-z0-9._;()+-]+?)(?:\.pdf|\/(?:pdf|download))?\/?$/iu)?.[1];
        return rename.doi(id);
      } catch { return ""; }
    }
    return "";
  }

  function blobOrigin(item) {
    const blob = [item?.url, item?.finalUrl].find(url => /^blob:https?:\/\//iu.test(url));
    return blob && URL.parse(blob)?.origin;
  }

  function titleKey(text) {
    return (text || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  }

  async function cachedPaper(urls, referrer, clickTime = 0, item) {
    await writes;
    const { [cacheKey]: records = [] } = await chrome.storage.session.get(cacheKey);
    const now = Date.now();
    const strong = urls.filter(url => !/\/(?:pdf|epub|caj|download|fulltext|article|paper)(?:\.(?:pdf|epub|caj|docx?))?\/?$/iu.test(url));
    const piis = new Set(urls.map(rename.scienceDirectPii).filter(Boolean));
    const keys = urls.map(articleKey).filter(Boolean);
    const source = articleKey(referrer);
    if (!keys.length && source.startsWith("ebsco:") && downloadFormat(item || {}) === "pdf" &&
        (!blobOrigin(item) || blobOrigin(item) === new URL(referrer).origin)) keys.push(source);
    const dois = urls.map(doiFromDownloadUrl).filter(Boolean);
    // Chapter pages also link to the whole book. Never borrow their byline or title.
    const wholeBook = dois.some(isSpringerBook);
    const usable = records.filter(record => record.expires > now && (!wholeBook || dois.includes(record.paper.doi)));
    const matched = usable.filter(record => (
      record.targets.some(url => (record.page === referrer ? urls : strong).includes(url))
      || (keys.length && keys.includes(articleKey(record.page)))
      || (record.paper.doi && dois.includes(record.paper.doi))
      || (piis.size === 1 && piis.has(rename.scienceDirectPii(record.page)))
    ));
    // Chrome can omit the referrer for a page-created Blob. Scope evidence
    // to its creator origin, never to the last click across all tabs.
    const origin = blobOrigin(item);
    if (origin && !matched.length && !keys.some(key => key.startsWith("ebsco:"))) {
      const same = usable.filter(record => new URL(record.page).origin === origin);
      const base = item.filename?.split(/[/\\]/u).at(-1)?.replace(/(?:\s*\(\d+\))?\.(?:pdf|epub|caj)$/iu, "");
      const title = titleKey(base);
      if (title.length >= 12) matched.push(...same.filter(record => titleKey(record.paper.title) === title));
      if (!matched.length && clickTime) matched.push(...same.filter(record =>
        (!referrer || referrer === record.page || referrer === origin + "/") &&
        Math.abs(clickTime - record.clickedAt) < 10_000));
    }
    if (!origin && clickTime && !keys.length && !matched.length && referrer) {
      matched.push(...usable.filter(record => record.page === referrer && Math.abs(clickTime - record.clickedAt) < 10_000));
    }
    const scoped = matched.filter(record => record.page === referrer);
    const candidates = scoped.length ? scoped : matched;
    const identities = new Set(candidates.map(record => record.paper.doi || record.paper.title.toLowerCase()));
    return { paper: identities.size === 1 ? candidates[0].paper : null, ambiguous: identities.size > 1 };
  }

  function isSpringerBook(doi) {
    return /^10\.(?:1007|1057|1186)\/97[89](?:-?\d){10}$/u.test(doi);
  }

  function doiFromDownloadUrl(value) {
    const url = CCPdfReader.onlineUrl(value);
    if (!url || rename.supplement(url.pathname)) return "";
    try {
      const path = decodeURIComponent(url.pathname);
      const key = articleKey(value);
      if (key.startsWith("10.1177/")) return key;
      return rename.doi(url.searchParams.get("doi")) || rename.doi(path.match(/\/(?:pdf|epdf|pdfdirect|pdfplus|pdfdownload|epub|epubdownload|download|fulltext|doi)\/(10\.\d{4,9}\/.+?)(?:\.(?:pdf|epub|caj|docx?))?\/?$/iu)?.[1]);
    } catch {
      return "";
    }
  }

  async function ensureDocument() {
    if (!chrome.offscreen || !chrome.runtime.getContexts) return false;
    if (!opening) {
      opening = (async () => {
        const contexts = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [chrome.runtime.getURL(offscreenPath)] });
        if (!contexts.length) {
          await chrome.offscreen.createDocument({ url: offscreenPath, reasons: ["WORKERS"], justification: "Read PDF, Word and EPUB bibliographic metadata." });
        }
        return true;
      })().finally(() => { opening = undefined; });
    }
    return opening;
  }

  async function readDocument(url, format) {
    // Read stable public URLs without replaying cookies, signed URLs or browser downloads.
    const source = CCPdfReader.onlineUrl(url);
    if (!source || source.search || !await ensureDocument()) return null;
    return chrome.runtime.sendMessage({ type: "pdf-rename-read", format, url: source.href }).catch(() => null);
  }

  function merge(page, pdf, urlDoi) {
    if (rename.supplement(pdf?.title)) return null;
    const ids = new Set([page?.doi, rename.doi(pdf?.doi), urlDoi].filter(Boolean));
    if (ids.size > 1) return null;
    const doi = [...ids][0] || "";
    if (!page && !doi && !pdf?.journal && !(pdf?.year && pdf.title && pdf.authors?.length)) return null;
    return {
      title: page?.title || pdf?.title, year: page?.year || pdf?.year,
      authors: page?.authors?.length ? page.authors : pdf?.authors || [],
      journal: page?.journal || pdf?.journal, doi,
    };
  }

  async function render(page, pdf, urlDoi, settings, format = "pdf") {
    const paper = merge(page, pdf, urlDoi);
    if (!paper) return "";
    const initial = rename.filename(paper, settings, format);
    if (initial || !paper.doi) return initial;
    const work = await CCScholarCrossref.article({ doi: paper.doi });
    if (!work) return "";
    return rename.filename({
      ...paper,
      title: page?.title || work.title || paper.title,
      year: page?.year || work.year || paper.year,
      authors: work.authors.length ? work.authors : paper.authors,
      journal: page?.journal || work.journal || paper.journal,
    }, settings, format);
  }

  async function forDownload(item, settings) {
    if (!settings.enabled) return "";
    const urls = [...new Set(downloadUrls(item).map(urlKey).filter(Boolean))];
    if (urls.some(url => rename.supplement(new URL(url).pathname))) return "";
    const scoped = await cachedPaper(urls, urlKey(item.referrer), Date.parse(item.startTime) || Date.now(), item);
    if (scoped.ambiguous || (!urls.length && !scoped.paper)) return "";
    const ids = [...new Set(urls.map(doiFromDownloadUrl).filter(Boolean))];
    if (ids.length > 1 || (scoped.paper?.doi && ids[0] && ids[0] !== scoped.paper.doi)) return "";
    const format = downloadFormat(item);
    const known = scoped.paper && rename.filename(scoped.paper, settings, format);
    if (known) return known;
    // A mirror may deliver a signed CDN URL with no bibliographic identifiers.
    const doi = scoped.paper?.doi || ids[0];
    // CAJ uses the matched article metadata. Never fetch the download a second time.
    if (format === "caj") return render(scoped.paper, null, ids[0] || "", settings, format);
    if (isSpringerBook(doi)) return render(scoped.paper, null, doi, settings, format);
    if (doi && (format === "epub" || doi.startsWith("10.1177/"))) {
      const name = await render(scoped.paper, null, doi, settings, format).catch(() => "");
      if (name) return name;
    }
    const pdf = urls.length ? await readDocument(urls.at(-1), format).catch(() => null) : null;
    if (pdf?.conflict) return "";
    return render(scoped.paper, pdf, ids[0] || "", settings, format);
  }

  function limit(operation, ms) {
    let timer;
    return Promise.race([operation.catch(() => ""), new Promise(resolve => { timer = setTimeout(resolve, ms, ""); })])
      .finally(() => clearTimeout(timer));
  }

  // Only pair a download with a waiting tab for the same direct URL.
  const pending = new Map();
  let brandBytes;
  async function sendBrand(port) {
    if (!brandBytes) {
      const response = await fetch(chrome.runtime.getURL("icons/icon-128.png"));
      if (!response.ok) return;
      brandBytes = Array.from(new Uint8Array(await response.arrayBuffer()));
    }
    port.postMessage({ brand: brandBytes });
  }
  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== "pdf-download-status" || port.sender?.tab?.incognito || port.sender?.frameId !== 0) return;
    if (!urlKey(port.sender.url)) return;
    void sendBrand(port).catch(() => {});
    port.onDisconnect.addListener(() => pending.delete(port));
    port.onMessage.addListener(value => {
      const target = urlKey(value);
      if (target) pending.set(port, target);
    });
  });

  function downloadStatus(item) {
    const url = urlKey(item.url);
    const port = url && [...pending].find(([, target]) => target === url)?.[0];
    if (port) pending.delete(port);
    return stage => {
      try { port?.postMessage(stage); } catch { /* The user closed the page. */ }
    };
  }

  function downloadFormat(item) {
    const mime = (item.mime || "").split(";")[0].trim().toLowerCase();
    const suffix = item.filename?.match(/\.(pdf|epub|caj)$/iu)?.[1].toLowerCase();
    if (["application/caj", "application/x-caj", "application/cajviewer", "application/x-cajviewer"].includes(mime)) {
      return suffix && suffix !== "caj" ? "" : "caj";
    }
    if (suffix === "caj" && ["application/download", "application/x-download"].includes(mime)) return suffix;
    if (["application/epub+zip", "application/epub", "application/x-epub+zip"].includes(mime)) return suffix && suffix !== "epub" ? "" : "epub";
    if (["application/pdf", "application/x-pdf"].includes(mime)) return suffix && suffix !== "pdf" ? "" : "pdf";
    if (suffix === "epub" && ["application/zip", "application/x-zip-compressed"].includes(mime)) return suffix;
    return ["", "application/octet-stream", "binary/octet-stream", "application/force-download"].includes(mime) ? suffix : "";
  }

  function eligible(item) {
    const basename = item.filename?.split(/[/\\]/u).at(-1);
    const pageBlob = blobOrigin(item);
    const readerBlob = item.url?.startsWith("blob:" + chrome.runtime.getURL(""));
    if (item.incognito || (!readerBlob && !pageBlob && !downloadUrls(item).some(urlKey)) || rename.supplement(basename)
      || !downloadFormat(item)) return;
    return true;
  }

  function determine(item, suggest) {
    if (!eligible(item)) return;
    const notify = downloadStatus(item);
    void enabled().then(async settings => {
      if (!settings.enabled) return "";
      notify("naming");
      return limit(forDownload(item, settings), 4_500);
    }).catch(() => "").then(filename => {
      if (filename) suggest({ filename, conflictAction: "uniquify" });
      else suggest();
      notify(filename ? "named" : "original");
    });
    return true;
  }

  function register() {
    const event = chrome.downloads?.onDeterminingFilename;
    if (event && !event.hasListener(determine)) event.addListener(determine);
  }

  register();
  chrome.permissions.onAdded.addListener(permissions => {
    if (permissions.permissions?.includes("downloads")) register();
  });

  async function forViewer(message, sender) {
    if (!await CCPdfReader.isViewerSender(sender)) return "";
    const url = urlKey(message.url);
    if (!url || sender.tab?.incognito || rename.supplement(new URL(url).pathname) || !await chrome.permissions.contains({ permissions: ["downloads"] })) return "";
    const settings = await enabled();
    if (!settings.enabled) return "";
    const { paper, ambiguous } = await cachedPaper([url], "");
    if (ambiguous) return "";
    return render(paper, message.pdf, doiFromDownloadUrl(url), settings);
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type === "pdf-rename-page") {
      void remember(message.packet, sender).then(() => reply(true), () => reply(false));
      return true;
    }
    if (message?.type === "pdf-rename-viewer" && CCPdfReader.isExtensionPage(sender.url, CCPdfReader.viewerPath)) {
      void limit(forViewer(message, sender), 3_500).then(reply);
      return true;
    }
    return false;
  });
})();
