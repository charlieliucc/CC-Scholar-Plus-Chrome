"use strict";

(() => {
  const rename = CCPdfRename;
  const publisherDownloadSite = /(?:^|\.)(?:sage\.cnpereading\.com|jstor\.org|cambridge\.org)$/iu.test(location.hostname);
  let enabled = false;
  let showStatus = true;
  let previous = "";
  let revision = 0;

  const ebsco = CCSitePage.official(location) === "ebsco";
  let citation, loading;

  function recordEbsco(link, clicked) {
    const route = location.pathname.match(/^\/c\/([\w-]+)\/(?:search\/)?(?:details|viewer\/pdf)\/([\w-]+)\/?$/i);
    if (!route || !/^(research|discovery)\.ebsco\.com$/i.test(location.hostname)) return false;
    const [, opid, recordId] = route;
    const path = location.pathname;
    const target = new URL("/linkprocessor/v2-pdf", location.origin);
    target.search = new URLSearchParams({ recordId, profileIdentifier: opid });
    const send = article => {
      if (enabled && path === location.pathname && article?.title && article.authors.length && article.year)
        void chrome.runtime.sendMessage({ type: "pdf-rename-page", packet: {
          ...article, clicked, targets: [target.href, link?.href].filter(Boolean),
        } }).catch(() => {});
    };
    // The viewer has no citation_* tags. Use its own same-origin citation export.
    if (citation?.path === path) send(citation.paper);
    else {
      if (loading?.path !== path) {
        const url = new URL("/linkprocessor/v2-ris", location.origin);
        url.search = new URLSearchParams({ recordId, opid, lang: "en" });
        const request = fetch(url, { redirect: "error", signal: AbortSignal.timeout(4000) })
          .then(response => response.ok ? response.text() : "")
          .then(text => {
            const tags = new Map();
            for (const [, key, value] of text.matchAll(/^([A-Z0-9]{2})  -[ \t]*(.+)$/gm)) {
              if (key === "ER") break;
              if (!tags.has(key)) tags.set(key, []);
              tags.get(key).push(value.trim());
            }
            const first = (...keys) => keys.map(key => tags.get(key)?.[0]).find(Boolean) || "";
            const paper = { title: first("TI", "T1"), authors: tags.get("AU") || tags.get("A1") || [],
              year: first("PY", "Y1", "DA").match(/(?:19|20)\d{2}/)?.[0], journal: first("JF", "JO", "T2"), doi: first("DO") };
            if (paper.title && paper.year && paper.authors.length && location.pathname === path) citation = { path, paper };
            return citation?.path === path ? citation.paper : null;
          }).catch(() => null).finally(() => { if (loading?.path === path) loading = null; });
        loading = { path, request };
      }
      loading.request.then(send);
      // Also capture the open dialog synchronously for immediate Blob downloads.
      const modal = link?.closest('dialog, [role="dialog"], [aria-modal="true"]');
      const heading = modal?.querySelector('h3, [role="heading"][aria-level="3"]');
      if (heading) {
        const lines = modal.innerText.split(/\n+/).map(s => s.trim()).filter(Boolean);
        const start = lines.indexOf(heading.innerText.trim());
        const end = lines.findIndex((s, i) => i > start && /^(19|20)\d{2}$/.test(s));
        if (start >= 0 && end > start + 1 && end <= start + 31) {
          const authors = lines.slice(start + 1, end).join("; ").split(/\s*;\s*|\s+(?=[\p{Lu}][\p{L}’'-]+,\s)/u);
          send({ title: heading.innerText.trim(), authors, year: lines[end] });
        }
      }
    }
    return true;
  }

  function remember(targets, clicked = false, epubDownload = false, link) {
    if (enabled && ebsco && recordEbsco(link, clicked)) return;
    if (!enabled || !document.head) return;
    const custom = globalThis.CCMirrorPage?.current();
    const detected = custom?.fields ? custom : CCSitePage.detect();
    const site = CCSitePage.official(location) || detected?.site;
    let article = CCArticleMetadata.read(site, detected?.kind, { fields: detected?.fields, includeMetrics: false, allowDeclaredPdf: true, epubDownload });
    const route = location.pathname.match(/\/(?:doi(?:\/(?:full|abs|abstract|epub))?|abs|article|book|referencework|chapter)\/(10\.\d{4,9}(?:\/|%2f)[^?#]+?)\/?$/iu);
    const doi = rename.doi(route && decodeURIComponent(route[1]));
    if (doi && !article?.doi && !rename.supplement(doi)) {
      article = { title: "", authors: [], ...article, doi };
    }
    if (!article || (!targets.length && !clicked && !article.doi && !publisherDownloadSite &&
        !(article.title && article.year && article.authors?.length))) return;
    const packet = {
      title: article.title, authors: article.authors, year: article.year, doi: article.doi,
      journal: article.venue, targets, clicked,
    };
    const signature = JSON.stringify([location.href, packet]);
    if (!clicked && previous === signature) return;
    previous = signature;
    void chrome.runtime.sendMessage({ type: "pdf-rename-page", packet }).catch(() => {});
  }

  function declaredTarget(format = "pdf") {
    const value = document.head?.querySelector(`meta[name="citation_${format}_url" i],meta[property="citation_${format}_url" i]`)?.content;
    return value ? URL.parse(value, document.baseURI)?.href || "" : "";
  }

  function recordDeclared() {
    if (!enabled) return;
    try {
      const target = declaredTarget();
      const pii = rename.scienceDirectPii(location.href);
      remember([target, declaredTarget("epub"), pii && location.href].filter(Boolean));
    } catch {}
  }

  function showDownload(event, link, url, format) {
    if (event.type !== "click" || event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || chrome.extension.inIncognitoContext ||
        !link.matches("a[href]") || !url || !/^https?:$/u.test(url.protocol) || url.username || url.password ||
        link.href !== url.href || link.hasAttribute("download") || link.hasAttribute("onclick")) return;
    const target = link.getAttribute("target") ?? document.querySelector("base[target]")?.target;
    if (target?.toLowerCase() !== "_blank") return;

    let child, port;
    try {
      port = chrome.runtime.connect({ name: "pdf-download-status" });
      child = window.open("about:blank", "_blank");
      if (!child) return port.disconnect();
      child.opener = null;
      const doc = child.document;
      doc.documentElement.lang = "zh-CN";
      const style = doc.createElement("style");
      style.textContent = `
        :root {
          color-scheme: light dark;
          font: 16px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
          color: light-dark(#202128, #f2f1f6);
          --secondary: light-dark(#666573, #b6b4c3);
          --accent: light-dark(#57409b, #c9b8ff);
        }
        body {
          margin: 0; display: grid; place-items: center; min-height: 100svh;
          background: radial-gradient(ellipse at 50% 39%, light-dark(#fff, #22212c), transparent 65%),
                      light-dark(#f5f5f9, #19191f);
        }
        main { text-align: center; padding: 1.5rem; margin-bottom: 7vh; min-width: 0; }
        canvas { width: 72px; height: 72px; display: block; margin: auto; filter: drop-shadow(0 4px 8px #301c621c); }
        h1 { font-size: 1.5rem; font-weight: 650; letter-spacing: -.02em; margin: .7rem 0 0; }
        p { color: var(--secondary); margin: 0; font-size: .875rem; overflow-wrap: anywhere; }
        [lang="en"] { font-size: .9375rem; letter-spacing: .01em; }
        section { margin-top: 2rem; }
        div { display: flex; align-items: center; justify-content: center; gap: .6rem; margin-bottom: .4rem; }
        strong { font-weight: 550; font-size: 1.0625rem; }
        i {
          width: .9rem; height: .9rem; flex: none; border: 2px solid #9177cb42;
          border-top-color: var(--accent); border-right-color: var(--accent); border-radius: 50%;
          animation: spin .85s linear infinite;
        }
        @keyframes spin { to { transform: rotate(360deg); } }
        @media (prefers-reduced-motion: reduce) { i { animation: none; } }
      `;
      doc.head.append(style);
      const main = doc.createElement("main");
      const icon = doc.createElement("canvas");
      icon.width = icon.height = 128;
      icon.setAttribute("aria-hidden", "true");
      const brand = doc.createElement("h1");
      brand.textContent = "CC 学术助手";
      const subtitle = doc.createElement("p");
      subtitle.lang = "en";
      subtitle.textContent = "CC Scholar Plus";
      const status = doc.createElement("section");
      status.setAttribute("role", "status");
      status.setAttribute("aria-atomic", "true");
      const row = doc.createElement("div");
      const spinner = doc.createElement("i");
      spinner.setAttribute("aria-hidden", "true");
      const title = doc.createElement("strong");
      const detail = doc.createElement("p");
      row.append(spinner, title);
      status.append(row, detail);
      main.append(icon, brand, subtitle, status);
      doc.body.append(main);
      const show = (heading, note) => {
        doc.title = heading + " · CC 学术助手";
        title.textContent = heading;
        detail.textContent = note;
      };
      show("正在获取 " + format + "…", url.hostname);
      const active = () => {
        try { return !child.closed && child.document === doc; } catch { return false; }
      };
      const timer = setTimeout(() => {
        port.disconnect();
        if (!active()) return;
        spinner.hidden = true;
        show("尚未确认下载状态", "请查看浏览器的下载记录，或返回原网页重试。");
      }, 45000);
      port.onMessage.addListener(stage => {
        if (!active()) return;
        if (stage?.brand) {
          const blob = new Blob([new Uint8Array(stage.brand)], { type: "image/png" });
          void createImageBitmap(blob).then(bitmap => {
            if (active()) icon.getContext("2d").drawImage(bitmap, 0, 0);
            bitmap.close();
          }).catch(() => icon.remove());
          return;
        }
        if (stage === "naming") return show("正在解析文献信息…", "根据命名模板生成文件名");
        clearTimeout(timer);
        port.disconnect();
        spinner.hidden = true;
        const labels = { named: "已生成文件名",
          complete: "下载完成", interrupted: "下载已中断", original: "保留原文件名" };
        show(labels[stage], "可在浏览器中查看下载记录");
        setTimeout(() => { if (active()) child.close(); }, 650);
      });
      port.postMessage(url.href);
      // Keep the original link's referrer policy, including cross-origin downloads.
      const destination = doc.createElement("a");
      destination.href = url.href;
      destination.target = "_self";
      destination.referrerPolicy = link.relList.contains("noreferrer") ? "no-referrer" : link.referrerPolicy;
      doc.body.append(destination);
      destination.click();
      event.preventDefault();
      event.stopImmediatePropagation();
    } catch {
      child?.close();
      port?.disconnect();
    }
  }

  function recordLink(event) {
    if (!event.isTrusted || !enabled) return;
    const link = event.composedPath()[0]?.closest?.('a, button, [role="button"], [data-pdf-url], [data-epub-url], [data-caj-url], input[type="submit"]');
    if (!link) return;
    const raw = link.dataset.cajUrl || link.dataset.epubUrl || link.dataset.pdfUrl || link.getAttribute("href") || link.dataset.href;
    const url = raw && !raw.startsWith("#") ? URL.parse(raw, document.baseURI) : null;
    const labels = [link.getAttribute("aria-label"), link.getAttribute("title"), link.textContent, link.value,
      link.querySelector("img[alt]")?.alt].filter(Boolean).map(text => text.replace(/\s+/gu, " ").trim());
    if (labels.some(rename.supplement) || rename.supplement(url?.pathname)) return;
    const pdfLabel = labels.some(text => /^(?:(?:view|read|open|download|full[- ]text|article|the)\s+)*(?:PDF|下载PDF|查看PDF|阅读PDF|打开PDF)(?:\s*(?:下载|全文|阅读|格式|download|full[- ]text|article))?(?:\s*\([^)]*\))?(?:\.?\s+Opens in a new (?:window|tab)\.?)?$/iu.test(text));
    const pdfPath = /(?:\.pdf$|\/(?:pdf|epdf|pdfdirect|pdfplus|pdfdownload)(?:\/|$))/iu.test(url?.pathname || "");
    const explicitPdf = labels.some(text => /(?:download|下载|获取|保存).{0,30}pdf|pdf.{0,30}(?:download|下载|保存)/iu.test(text))
      || /(?:[?&](?:format|type|filetype)=pdf(?:&|$)|\.pdf(?:&|$))/iu.test(url?.search || "");
    const downloadLabel = labels.some(text => /^(?:下载|全文下载|download(?: article| full text)?)$/iu.test(text))
      && !/\.(?:zip|rar|epub|docx?|xlsx?|pptx?|csv|txt|ris|bib|mp[34])$/iu.test(url?.pathname || "");
    const caj = link.dataset.cajUrl || labels.some(text => /\bcaj\b/iu.test(text)) ||
      /(?:\.caj$|\/caj(?:download)?(?:\/|$))/iu.test(url?.pathname || "") ||
      /[?&](?:format|type|filetype)=caj(?:&|$)/iu.test(url?.search || "");
    const epub = link.dataset.epubUrl || link.type === "application/epub+zip" ||
      labels.some(text => /\bepub\b/iu.test(text)) || /(?:\.epub$|\/epub(?:download)?(?:\/|$))/iu.test(url?.pathname || "") ||
      /[?&](?:format|type|filetype)=epub(?:&|$)/iu.test(url?.search || "");
    if (ebsco && (downloadLabel || pdfLabel || pdfPath || explicitPdf || link.matches(".pdf-ft"))) {
      remember([url?.href].filter(Boolean), event.type === "click", false, link);
      return;
    }
    if (showStatus && !epub && (caj || downloadLabel || pdfLabel || pdfPath || explicitPdf || link.type === "application/pdf" || link.dataset.pdfUrl)) {
      showDownload(event, link, url, caj ? "CAJ" : "PDF");
    }
    if (link.closest(CCArticleLinks.excluded)) return;
    const downloadButton = labels.some(text => /^(?:下载|全文下载|download(?: article)?)$/iu.test(text))
      && (publisherDownloadSite || /\/(?:doi|article)\//iu.test(location.pathname));
    if (!epub && !caj && !downloadButton && !explicitPdf && !pdfLabel && !link.dataset.pdfUrl && !pdfPath && link.type !== "application/pdf") return;
    const target = url && /^https?:$/u.test(url.protocol) ? url.href : "";
    remember([!caj && declaredTarget(epub ? "epub" : "pdf"), target].filter(Boolean), event.type === "click", Boolean(epub));
  }

  function sync(value) {
    const settings = rename.normalize(value);
    enabled = settings.enabled;
    showStatus = settings.showStatus;
    previous = "";
    if (!enabled) return;
    recordDeclared();
    if (publisherDownloadSite) {
      // Article metadata can arrive after the initial document on these sites.
      setTimeout(recordDeclared, 1500);
      setTimeout(recordDeclared, 5000);
    }
  }

  document.addEventListener("pointerdown", recordLink, true);
  document.addEventListener("click", recordLink, true);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[rename.key]) {
      revision++;
      sync(changes[rename.key].newValue);
    }
  });
  void chrome.storage.local.get(rename.key).then(values => { if (!revision) sync(values[rename.key]); }).catch(() => {});
})();
