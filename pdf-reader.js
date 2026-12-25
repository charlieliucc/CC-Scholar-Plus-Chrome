"use strict";

(() => {
  const model = CCExcerptModel;
  const reader = CCPdfReader;
  const menuSettings = CCSelectionSearch;
  const params = new URLSearchParams(location.search);
  const sourceParam = params.get("src");
  let source = reader.onlineUrl(sourceParam);
  let documentUrl = source || reader.localPdfUrl(sourceParam);
  let targetId = params.get("excerpt");
  const inline = window !== window.top && Boolean(params.get("inline")) && Boolean(source);
  let transport;
  let channel;
  const openError = "PDF 加载失败，请刷新页面或点击「在浏览器打开」。";
  if (inline) {
    const check = chrome.runtime.sendMessage({ type: "pdf-embed-check" }).catch(() => null);
    transport = new Promise(resolve => {
      const timer = setTimeout(() => {
        window.removeEventListener("message", receive);
        resolve(null);
      }, 10000);
      function receive(event) {
        if (event.source !== window.parent || event.origin !== source.origin
            || event.data?.type !== "cc-pdf-transport" || !event.ports[0]) return;
        window.removeEventListener("message", receive);
        clearTimeout(timer);
        void check.then(result => {
          if (!result?.ok) {
            resolve(null);
            return;
          }
          channel = event.ports[0];
          resolve(channel);
        });
      }
      window.addEventListener("message", receive);
    });
  }
  const node = (tag, id, text) => {
    const element = document.createElement(tag);
    if (id) element.id = id;
    if (text) element.textContent = text;
    return element;
  };

  document.addEventListener("webviewerloaded", () => {
    const options = window.PDFViewerApplicationOptions;
    options.setAll({
      defaultUrl: "", disablePreferences: true, enableScripting: false,
      // PDF.js SidebarView.OUTLINE falls back to THUMBS on an empty outlineloaded event.
      sidebarViewOnLoad: 2,
      annotationEditorMode: -1, externalLinkTarget: 2,
    });
    const app = window.PDFViewerApplication;
    void app.initializedPromise.then(() => connect(app));
  }, { once: true });

  function setupFindBar(app, toolbar) {
    const bar = document.getElementById("findbar");
    toolbar.prepend(bar.parentElement);
    const row = document.getElementById("findInputContainer");
    const field = document.getElementById("findInput");
    const count = node("span", "cc-find-count");
    count.setAttribute("aria-hidden", "true");
    field.after(count);
    // Keep the localized PDF.js live region for screen readers.
    function updateCount({ matchesCount: { current, total } }) {
      count.textContent = total ? current + " / " + total : field.dataset.status === "notFound" ? "0 / 0" : "";
    }
    app.eventBus.on("updatefindmatchescount", updateCount);
    app.eventBus.on("updatefindcontrolstate", updateCount);
    app.eventBus.on("pagesinit", () => { count.textContent = ""; });

    const options = node("button", "cc-find-options", "选项");
    const close = node("button", "cc-find-close", "×");
    close.title = "关闭查找 (Esc)";
    close.setAttribute("aria-label", "关闭查找");
    close.addEventListener("click", () => {
      app.findBar.close();
      document.getElementById("viewFindButton").focus();
    });
    options.setAttribute("aria-controls", "findbarOptionsOneContainer findbarOptionsTwoContainer");
    function expand(open) {
      options.setAttribute("aria-expanded", String(open));
      bar.classList.toggle("cc-expanded", open);
    }
    expand(false);
    options.addEventListener("click", () => expand(!bar.classList.contains("cc-expanded")));
    app.eventBus.on("findbarclose", () => expand(false));
    row.append(options, close);
  }

  function setupLoading(app) {
    const bar = node("div", "cc-pdf-loading");
    const label = node("span");
    bar.setAttribute("role", "progressbar");
    bar.hidden = true;
    bar.append(label);
    document.body.append(bar);
    let current = 0;
    let timer;
    let stallTimer;
    const hint = node("small", "", "加载时间较长，可尝试刷新页面");
    hint.hidden = true;
    bar.append(hint);
    function activity() {
      clearTimeout(stallTimer);
      hint.hidden = true;
      stallTimer = setTimeout(() => { hint.hidden = false; }, 12000);
    }

    function describe(text) {
      label.textContent = text;
      bar.setAttribute("aria-label", text);
    }
    function start() {
      clearTimeout(timer);
      current = 0;
      bar.removeAttribute("aria-valuenow");
      bar.className = "";
      describe("正在加载 PDF…");
      bar.hidden = false;
      activity();
      // Fast local opens need only the thin line.
      timer = setTimeout(() => bar.classList.add("show-label"), 650);
    }
    function finish() {
      clearTimeout(timer);
      clearTimeout(stallTimer);
      bar.hidden = true;
    }
    function progress(percent) {
      if (bar.hidden) return;
      activity();
      if (!Number.isFinite(percent) || percent <= current || percent > 100) return;
      current = percent;
      if (percent === 100) {
        bar.removeAttribute("aria-valuenow");
        describe("正在显示页面…");
        return;
      }
      bar.style.setProperty("--cc-progress", String(percent / 100));
      bar.setAttribute("aria-valuenow", String(percent));
      describe("正在加载 PDF · " + percent + "%");
    }
    const original = app.progress.bind(app);
    app.progress = percent => {
      original(percent);
      progress(percent);
    };
    app.eventBus.on("fileinputchange", start);
    app.eventBus.on("pagesinit", () => progress(100));
    app.eventBus.on("pagerendered", () => { if (!bar.hidden) finish(); });
    app.eventBus.on("documenterror", finish);
    return { start, progress, finish };
  }

  function round(point) {
    return Math.round(point * 100) / 100;
  }

  function pageRects(range, textLayer, viewport) {
    const bounds = textLayer.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return [];
    const convert = (x, y) => viewport.convertToPdfPoint(
      (x - bounds.left) * viewport.width / bounds.width,
      (y - bounds.top) * viewport.height / bounds.height,
    );
    const walker = document.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT);
    const fragment = document.createRange();
    const rects = [];
    while (walker.nextNode()) {
      const leaf = walker.currentNode;
      const end = leaf.length;
      if (range.comparePoint(leaf, 0) === 1) break;
      if (range.comparePoint(leaf, end) === -1 || !leaf.data.trim()) continue;
      const from = leaf === range.startContainer ? range.startOffset : 0;
      const to = leaf === range.endContainer ? range.endOffset : end;
      if (from >= to) continue;
      fragment.setStart(leaf, from);
      fragment.setEnd(leaf, to);
      for (const rect of fragment.getClientRects()) {
        if (rect.width < .25 || rect.height < .25) continue;
        const [x1, y1] = convert(rect.left, rect.top);
        const [x2, y2] = convert(rect.right, rect.bottom);
        rects.push([Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)].map(round));
      }
    }
    return rects;
  }

  async function fingerprint(pdfDocument) {
    const bytes = await pdfDocument.getData();
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
  }

  async function connect(app) {
    if (window !== window.top && !inline) return;
    const download = app.downloadManager?.download.bind(app.downloadManager);
    if (download) {
      app.downloadManager.download = async (data, url, filename, modified) => {
        const current = app.pdfDocument;
        const articleUrl = source?.href;
        let suggested;
        try {
          const rename = CCPdfRename;
          const settings = rename.normalize((await chrome.storage.local.get(rename.key))[rename.key]);
          if (settings.enabled && current && articleUrl && !rename.supplement(filename)) {
            const metadata = await current.getMetadata();
            if (current === app.pdfDocument) {
              suggested = await chrome.runtime.sendMessage({
                type: "pdf-rename-viewer", url: articleUrl, pdf: await rename.withCover(current, rename.fromPdf(metadata)),
              });
            }
          }
        } catch {}
        return download(data, url, suggested || filename, modified);
      };
    }
    const toolbar = document.getElementById("toolbarViewerRight");
    setupFindBar(app, toolbar);
    const loading = setupLoading(app);
    if (documentUrl) loading.start();
    const viewer = document.getElementById("viewer");
    const viewerContainer = document.getElementById("viewerContainer");
    const downloadButton = document.getElementById("downloadButton");
    const printButton = document.getElementById("printButton");
    const actions = printButton.parentElement;
    actions.id = "cc-pdf-actions";
    actions.classList.remove("hiddenMediumView");
    toolbar.classList.add("cc-pdf-toolbar");
    const compactActions = node("div", "cc-pdf-compact-actions");
    const secondaryOpen = document.getElementById("secondaryOpenFile");
    secondaryOpen.before(compactActions);
    const recent = node("div", "cc-pdf-excerpts");
    recent.popover = "auto";
    recent.setAttribute("aria-label", "此 PDF 的摘录");
    const note = node("p", "cc-pdf-status");
    note.setAttribute("role", "status");
    note.hidden = true;
    const float = node("div", "cc-pdf-selection");
    float.hidden = true;
    const floatFeedback = node("span");
    floatFeedback.setAttribute("role", "status");
    floatFeedback.hidden = true;
    let pending;
    let selecting = false;
    let saving = false;
    let documentRef;
    let digest;
    let entries = [];
    let loadVersion = 0;
    let renderFrame;
    let hideTimer;
    let noticeTimer;
    const previous = [];

    function control(label, click) {
      const button = node("button", "", label);
      button.type = "button";
      button.className = "cc-pdf-button";
      if (click) button.addEventListener("click", click);
      return button;
    }

    function say(text) {
      if (text === openError && !note.hidden && note.textContent === text) return;
      clearTimeout(noticeTimer);
      note.textContent = text;
      note.hidden = !text;
      if (text && app.pdfDocument) noticeTimer = setTimeout(() => { note.hidden = true; }, 4500);
    }

    function openLocalPdf() {
      if (inline) void chrome.tabs.create({ url: chrome.runtime.getURL(reader.viewerPath) });
      else document.getElementById("fileInput")?.click();
    }
    secondaryOpen.removeAttribute("data-l10n-id");
    secondaryOpen.textContent = "打开本地 PDF";
    secondaryOpen.addEventListener("click", event => {
      if (!inline) return;
      event.stopImmediatePropagation();
      app.secondaryToolbar.close();
      openLocalPdf();
    }, true);
    const openFile = control("打开本地 PDF", openLocalPdf);
    openFile.id = "cc-pdf-open-file";
    openFile.hidden = Boolean(documentUrl);
    const openOriginal = control("在浏览器打开", async () => {
      openOriginal.disabled = true;
      try {
        if (inline && channel) {
          channel.postMessage("open-original");
          return;
        }
        const result = await chrome.runtime.sendMessage({ type: "pdf-open-in-browser" });
        if (!result?.ok) throw new Error();
      } catch {
        say("无法打开原始 PDF，请重试。");
        openOriginal.disabled = false;
      }
    });
    openOriginal.id = "cc-pdf-open-original";
    openOriginal.hidden = !documentUrl;
    const back = control("返回阅读位置", () => {
      const bookmark = previous.pop();
      back.hidden = !previous.length;
      if (bookmark) goTo(bookmark.page, bookmark.x, bookmark.y);
    });
    back.hidden = true;
    const showRecent = control("摘录", () => renderList());
    showRecent.hidden = true;
    showRecent.setAttribute("aria-label", "此 PDF 的摘录");
    showRecent.setAttribute("popovertarget", recent.id);
    const cite = control("引用");
    cite.id = "cc-pdf-cite-document";
    cite.disabled = true;
    CCPdfDocumentCitation.connect(app, cite, control);
    const copy = control("复制", async () => {
      if (!pending) return;
      const selected = pending;
      let message = "已复制";
      try {
        await navigator.clipboard.writeText(selected.text);
      } catch {
        message = "复制失败，请重试。";
      }
      if (pending === selected) showSelectionFeedback(message);
    });
    const save = control("摘录", () => void saveSelection("yellow"));
    const colors = Object.entries(model.pdfColors).filter(([color]) => color !== "yellow").map(([color, label]) => {
      const button = control("", () => void saveSelection(color));
      button.classList.add("cc-pdf-swatch");
      button.dataset.color = color;
      button.title = "摘录为" + label;
      button.setAttribute("aria-label", button.title);
      return button;
    });
    const saveGroup = node("div");
    saveGroup.className = "cc-pdf-save-colors";
    saveGroup.append(save, ...colors);
    const floatActions = node("div");
    floatActions.className = "cc-pdf-selection-actions";
    floatActions.append(copy, saveGroup);
    float.append(floatActions, floatFeedback);

    const journalPanel = node("div", "cc-pdf-journal-result");
    journalPanel.setAttribute("aria-live", "polite");
    float.append(journalPanel);
    let lookup = 0;
    function resetJournal() {
      lookup++;
      journalPanel.replaceChildren();
    }

    async function searchSelection(item) {
      if (!pending) return;
      const text = pending.text.replace(/\s+/gu, " ").trim().slice(0, 512);
      if (item.id !== "journal") {
        window.open(menuSettings.urlFor(item, text), "_blank", "noopener,noreferrer");
        hideSelection();
        return;
      }
      if (journalPanel.hasChildNodes()) {
        resetJournal();
        return;
      }
      const query = menuSettings.journalQuery(text);
      journalPanel.textContent = query ? "查询中…" : "未能识别期刊名，请重新选择";
      placeSelection();
      if (!query) return;
      const token = ++lookup;
      const result = await chrome.runtime.sendMessage({
        type: "lookup-selected-journal", venue: query.venue, issn: query.issn,
      }).catch(() => null);
      if (token !== lookup) return;
      journalPanel.replaceChildren(!result || result.error ? "查询失败，请重试" : CCPdfJournalCard(result, text));
      placeSelection();
    }

    function applyMenuSettings(settings) {
      const buttons = [];
      for (const item of menuSettings.menuItems(settings)) {
        if (item.id === "excerpt") buttons.push(saveGroup);
        else if (item.id === "copy") buttons.push(copy);
        else if (settings.enabled) buttons.push(control(item.label, () => void searchSelection(item)));
      }
      floatActions.replaceChildren(...buttons);
      if (pending) updateSelection();
    }

    void menuSettings.load().then(applyMenuSettings).catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes[menuSettings.storageKey]) return;
      applyMenuSettings(menuSettings.normalize(changes[menuSettings.storageKey].newValue));
    });
    float.addEventListener("pointerdown", event => event.preventDefault());
    for (const [button, label] of [[downloadButton, "下载"], [printButton, "打印"]]) {
      button.removeAttribute("data-l10n-id");
      button.classList.replace("toolbarButton", "cc-pdf-button");
      button.textContent = label;
      button.title = label;
      button.removeAttribute("aria-label");
      button.disabled = true;
    }
    const compact = matchMedia("(max-width: 860px)");
    actions.prepend(openFile);
    function layoutActions() {
      const destination = compact.matches ? compactActions : actions;
      const active = document.activeElement;
      destination.append(back, downloadButton, showRecent, printButton, cite, openOriginal);
      if (destination.contains(active) && document.activeElement !== active) {
        (compact.matches && !app.secondaryToolbar.opened ? app.appConfig.secondaryToolbar.toggleButton : active)
          .focus({ preventScroll: true });
      }
    }
    compactActions.addEventListener("click", () => {
      app.secondaryToolbar.close();
      app.appConfig.secondaryToolbar.toggleButton.focus({ preventScroll: true });
    }, true);
    layoutActions();
    compact.addEventListener("change", layoutActions);
    document.body.append(recent, float, note);

    function snapshotPosition() {
      const page = app.pdfViewer.currentPageNumber;
      const view = app.pdfViewer.getPageView(page - 1);
      if (!view?.viewport) return;
      const bounds = (view.div.querySelector(".textLayer") ?? view.div).getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const windowBounds = viewerContainer.getBoundingClientRect();
      const [x, y] = view.viewport.convertToPdfPoint(
        (windowBounds.left - bounds.left) * view.viewport.width / bounds.width,
        (windowBounds.top - bounds.top) * view.viewport.height / bounds.height,
      ).map(round);
      const last = previous.at(-1);
      if (last?.page === page && last.x === x && last.y === y) return;
      previous.push({ page, x, y });
      if (previous.length > 30) previous.shift();
      back.hidden = false;
    }

    function goTo(pageNumber, x, y) {
      app.pdfViewer.scrollPageIntoView({ pageNumber, destArray: [null, { name: "XYZ" }, x, y, null],
        allowNegativeOffset: true, ignoreDestinationZoom: true });
    }

    function jump(entry, remember = false) {
      if (remember) snapshotPosition();
      const { page, rects } = entry.pdf.pages[0];
      const [left, , , top] = rects[0];
      goTo(page, left, top);
      recent.hidePopover();
    }

    function editExcerpt(entry, item) {
      const form = node("form");
      form.className = "cc-pdf-excerpt-editor";
      const color = node("select");
      color.setAttribute("aria-label", "摘录颜色");
      for (const [value, label] of Object.entries(model.pdfColors)) color.add(new Option(label, value));
      color.value = entry.details?.color ?? "yellow";
      const comment = node("textarea");
      comment.setAttribute("aria-label", "批注");
      comment.placeholder = "写批注…";
      comment.maxLength = model.noteLimit;
      comment.value = entry.details?.note ?? "";
      const status = node("div");
      status.setAttribute("role", "status");
      const apply = control("保存", async () => {
        apply.disabled = true;
        try {
          const result = await chrome.runtime.sendMessage({
            type: "pdf-excerpt-update", id: entry.id, fingerprint: entry.pdf.fingerprint,
            details: { color: color.value, note: comment.value.trim() },
          });
          if (!result?.ok) throw new Error();
          form.remove();
          await loadMarks();
          recent.querySelector('[data-edit-excerpt="' + entry.id + '"]')?.focus({ preventScroll: true });
        } catch {
          status.textContent = "批注保存失败，请重试。";
          apply.disabled = false;
        }
      });
      const cancel = control("取消", () => {
        form.remove();
        item.querySelector("[data-edit-excerpt]").focus({ preventScroll: true });
      });
      form.append(color, comment, apply, cancel, status);
      form.addEventListener("submit", event => event.preventDefault());
      recent.querySelector(".cc-pdf-excerpt-editor")?.remove();
      item.append(form);
      comment.focus();
    }

    function renderList() {
      const heading = node("h2", "", "此 PDF 的摘录");
      const library = node("a", "", "打开全部摘录 ↗");
      library.href = chrome.runtime.getURL("reading.html#excerpts");
      library.target = "_blank";
      library.rel = "noopener";
      recent.replaceChildren(heading);
      if (entries.length) {
        const list = node("ol");
        for (const entry of entries) {
          const item = node("li");
          const excerpt = control(entry.text, () => jump(entry, true));
          excerpt.classList.add("cc-pdf-excerpt-quote");
          const meta = node("div");
          meta.className = "cc-pdf-excerpt-meta";
          const swatch = node("span");
          swatch.className = "cc-pdf-swatch";
          swatch.dataset.color = entry.details?.color ?? "yellow";
          swatch.setAttribute("aria-hidden", "true");
          const edit = control(entry.details?.note ? "编辑批注" : "批注", () => editExcerpt(entry, item));
          edit.dataset.editExcerpt = entry.id;
          meta.append(swatch, node("span", "", `第 ${entry.pdf.pages[0].page} 页`), edit);
          item.append(meta, excerpt);
          if (entry.details?.note) {
            const comment = node("p", "", entry.details.note);
            comment.className = "cc-pdf-excerpt-note";
            item.append(comment);
          }
          list.append(item);
        }
        recent.append(list);
      } else {
        recent.append(node("p", "", "选中文字后点击「摘录」。"));
      }
      recent.append(library);
    }

    function paint(pageNumber) {
      const view = app.pdfViewer.getPageView(pageNumber - 1);
      if (!view?.viewport || !view.div.querySelector(".textLayer")) return;
      view.div.querySelector(".cc-pdf-highlights")?.remove();
      const rects = entries.flatMap(entry => (entry.pdf.pages.find(page => page.page === pageNumber)?.rects ?? [])
        .map(rect => ({ rect, color: entry.details?.color ?? "yellow" })));
      if (!rects.length) return;
      const layer = node("div");
      layer.className = "cc-pdf-highlights";
      layer.setAttribute("aria-hidden", "true");
      const { viewport } = view;
      for (const { rect, color } of rects) {
        const [x1, y1] = viewport.convertToViewportPoint(rect[0], rect[1]);
        const [x2, y2] = viewport.convertToViewportPoint(rect[2], rect[3]);
        const highlight = node("span");
        highlight.dataset.color = color;
        highlight.style.left = Math.min(x1, x2) / viewport.width * 100 + "%";
        highlight.style.top = Math.min(y1, y2) / viewport.height * 100 + "%";
        highlight.style.width = Math.abs(x2 - x1) / viewport.width * 100 + "%";
        highlight.style.height = Math.abs(y2 - y1) / viewport.height * 100 + "%";
        layer.append(highlight);
      }
      view.div.append(layer);
    }

    function repaint() {
      cancelAnimationFrame(renderFrame);
      renderFrame = requestAnimationFrame(() => {
        for (const page of viewer.querySelectorAll(".page[data-page-number]:has(.textLayer)")) {
          paint(Number(page.dataset.pageNumber));
        }
      });
    }

    function identify(pdf = app.pdfDocument) {
      if (!pdf) return Promise.reject(new Error("PDF not ready"));
      if (documentRef !== pdf) {
        documentRef = pdf;
        entries = [];
        digest = undefined;
        if (!recent.querySelector(".cc-pdf-excerpt-editor")) renderList();
        repaint();
      }
      return digest ??= fingerprint(pdf).catch(error => {
        if (documentRef === pdf) digest = undefined;
        throw error;
      });
    }

    async function loadMarks() {
      const pdf = app.pdfDocument;
      if (!pdf) return;
      const version = ++loadVersion;
      showRecent.hidden = false;
      try {
        const id = await identify(pdf);
        const result = await chrome.runtime.sendMessage({ type: "pdf-excerpt-load", fingerprint: id });
        if (!result?.ok) throw new Error();
        if (version !== loadVersion || pdf !== app.pdfDocument) return;
        entries = result.entries.sort((a, b) => a.pdf.pages[0].page - b.pdf.pages[0].page
          || b.createdAt.localeCompare(a.createdAt));
        renderList();
        repaint();
        if (targetId) {
          const entry = entries.find(value => value.id === targetId);
          if (entry) {
            await app.pdfViewer.firstPagePromise;
            if (pdf !== app.pdfDocument) return;
            jump(entry);
            targetId = null;
            say("");
          } else {
            say(result.target ? "所选 PDF 的内容与摘录来源不同。" : "找不到这条摘录。");
          }
        }
      } catch {
        if (version === loadVersion && pdf === app.pdfDocument) say("无法读取 PDF 摘录，请重试。");
      }
    }

    function hideSelection() {
      resetJournal();
      float.hidden = true;
      pending = undefined;
      floatFeedback.hidden = true;
      clearTimeout(hideTimer);
    }

    function updateSelection() {
      if (selecting || saving) return;
      const selection = document.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) {
        hideSelection();
        return;
      }
      const text = selection.toString().trim();
      const range = selection.getRangeAt(0);
      const container = viewerContainer.getBoundingClientRect();
      const rect = [...range.getClientRects()].findLast(rect => rect.width > 1 && rect.height > 1
        && rect.bottom > container.top && rect.top < container.bottom);
      if (!text || !rect || !viewer.contains(range.commonAncestorContainer) || !app.pdfDocument
          || !elementOf(range.startContainer)?.closest(".textLayer")
          || !elementOf(range.endContainer)?.closest(".textLayer")) {
        hideSelection();
        return;
      }
      if (!floatActions.childElementCount) return hideSelection();
      resetJournal();
      pending = { range: range.cloneRange(), text, rect, container };
      floatFeedback.hidden = true;
      float.hidden = false;
      placeSelection();
    }

    function placeSelection() {
      const { rect, container } = pending;
      const width = float.offsetWidth;
      const height = float.offsetHeight;
      float.style.left = Math.min(innerWidth - width - 8, Math.max(8, rect.right - width / 2)) + "px";
      const above = rect.top - height - 7;
      float.style.top = (above > container.top ? above : Math.min(rect.bottom + 7, innerHeight - height - 8)) + "px";
    }

    function elementOf(container) {
      return container.nodeType === Node.ELEMENT_NODE ? container : container.parentElement;
    }

    function showSelectionFeedback(message) {
      floatFeedback.textContent = message;
      floatFeedback.hidden = false;
    }

    async function saveSelection(color) {
      if (!pending || saving || saveGroup.hidden) return;
      const selected = pending;
      const pdf = app.pdfDocument;
      saving = true;
      save.disabled = true;
      const feedback = message => {
        if (selected === pending) showSelectionFeedback(message);
      };
      try {
        if (selected.text.length > model.limit) {
          feedback("选中的文字过长，请分段摘录。");
          return;
        }
        feedback("正在保存…");
        const pages = [];
        for (const textLayer of viewer.querySelectorAll(".page > .textLayer")) {
          if (!selected.range.intersectsNode(textLayer)) continue;
          const page = Number(textLayer.parentElement.dataset.pageNumber);
          const { viewport } = app.pdfViewer.getPageView(page - 1);
          const rects = pageRects(selected.range, textLayer, viewport);
          if (rects.length) pages.push({ page, rects });
        }
        pages.sort((a, b) => a.page - b.page);
        const pdfExcerpt = { fingerprint: await identify(pdf), pages };
        if (app.pdfDocument !== pdf) return;
        if (!model.validPdf(pdfExcerpt)) {
          feedback("无法定位这段文字，请重新选择。");
          return;
        }
        const saved = await chrome.runtime.sendMessage({
          type: "pdf-excerpt-save", text: selected.text, pdf: pdfExcerpt, local: !source,
          details: { color, note: "" },
          title: document.title.replace(/\s+[-–]\s+(?:PDF\.js viewer|CC 学术阅读器)$/u, ""),
        });
        if (!saved?.ok) throw new Error();
        if (app.pdfDocument !== pdf) return;
        feedback("已保存");
        void loadMarks();
        clearTimeout(hideTimer);
        hideTimer = setTimeout(hideSelection, 1000);
      } catch {
        feedback("保存失败，请重试。");
      } finally {
        saving = false;
        save.disabled = false;
      }
    }

    const bus = app.eventBus;
    bus.on("documentloaded", ({ source: owner }) => {
      if (owner === app) void loadMarks();
    });
    bus.on("fileinputchange", () => {
      if (documentUrl) {
        source = null;
        documentUrl = null;
        targetId = null;
        history.replaceState(history.state, "", location.pathname);
      }
      openOriginal.hidden = true;
      showRecent.hidden = true;
      openFile.hidden = true;
      downloadButton.disabled = printButton.disabled = cite.disabled = true;
      previous.length = 0;
      back.hidden = true;
      hideSelection();
      say("");
    });
    function showLoadError() {
      showRecent.hidden = true;
      openFile.hidden = Boolean(documentUrl);
      downloadButton.disabled = printButton.disabled = cite.disabled = true;
      say(documentUrl ? openError : "无法读取此 PDF，请重新选取文件。");
    }
    bus.on("documenterror", showLoadError);
    bus.on("pagesinit", () => {
      showRecent.hidden = false;
      openFile.hidden = true;
      downloadButton.disabled = printButton.disabled = cite.disabled = false;
      say("");
    });
    bus.on("textlayerrendered", ({ pageNumber }) => paint(pageNumber));
    bus.on("scalechanging", repaint);
    bus.on("rotationchanging", repaint);
    chrome.runtime.onMessage.addListener(message => {
      if (message?.type !== "excerpts-changed") return;
      if (!message.fingerprint && message.source === undefined) void loadMarks();
      if (message.fingerprint && digest) {
        void digest.then(id => {
          if (id === message.fingerprint) void loadMarks();
        }, () => {});
      }
    });

    CCPdfCitations.connect(app, viewer, snapshotPosition, goTo);
    CCPdfFigures.connect(app, viewer, snapshotPosition, goTo);
    CCPdfOutlinePosition.connect(app);
    document.addEventListener("click", event => {
      if (event.defaultPrevented) return;
      const link = event.target.closest?.(".annotationLayer a, #outlinesView a");
      if (!link || !app.pdfDocument || !link.hash) return;
      if (link.origin !== location.origin || link.pathname !== location.pathname) return;
      snapshotPosition();
      if (link.closest("#outlinesView") && matchMedia("(max-width: 600px)").matches) {
        app.viewsManager.close();
        if (event.detail === 0) app.viewsManager.toggleButton.focus({ preventScroll: true });
      }
    }, true);
    document.addEventListener("pointerdown", event => {
      if (float.contains(event.target)) return;
      selecting = true;
      hideSelection();
    }, true);
    document.addEventListener("pointerup", event => {
      selecting = false;
      if (!float.contains(event.target)) requestAnimationFrame(updateSelection);
    }, true);
    document.addEventListener("pointercancel", () => { selecting = false; }, true);
    document.addEventListener("selectionchange", updateSelection);
    document.addEventListener("keydown", event => {
      if (float.hidden || event.defaultPrevented) return;
      if (event.key === "Escape") hideSelection();
      if (event.key === "Tab" && !event.shiftKey && !float.contains(document.activeElement) && pending) {
        event.preventDefault();
        floatActions.querySelector("button:not([hidden])")?.focus({ preventScroll: true });
      }
    }, true);
    viewerContainer.addEventListener("scroll", hideSelection, { passive: true });
    window.addEventListener("resize", hideSelection);

    if (inline) {
      say("");
      try {
        const port = await transport;
        if (!port) throw new Error("Could not connect to the PDF tab");
        let range;
        let opening;
        let stopped = false;
        const complete = new Promise((resolve, reject) => {
          port.onmessage = ({ data: message }) => {
            if (stopped) return;
            if (message?.type === "bytes") {
              const chunk = new Uint8Array(message.chunk);
              if (range) {
                range.onDataProgressiveRead(chunk);
                return;
              }
              const total = message.total;
              range = new window.pdfjsLib.PDFDataRangeTransport(total, chunk);
              range.requestDataRange = (begin, end) => port.postMessage({ type: "range", begin, end });
              range.abort = () => {
                stopped = true;
                port.postMessage("cancel");
                resolve();
              };
              opening = app.open({
                range, url: source.href, disableRange: !total, disableStream: false,
              }).then(() => {
                if (stopped || !app.pdfDocument) return;
                port.postMessage("ready");
                document.title = app._docFilename || "CC 学术阅读器";
              });
              opening.catch(reject);
            } else if (message?.type === "range" && range) {
              range.onDataRange(message.begin, new Uint8Array(message.chunk));
            } else if (message?.type === "done" && range) {
              range.onDataProgressiveDone();
              resolve(opening);
            } else {
              reject(new Error("Could not read the PDF response"));
            }
          };
          port.postMessage("load");
        });
        await complete;
      } catch {
        if (!source) return;
        channel?.postMessage("cancel");
        if (app.pdfLoadingTask) await app.close().catch(() => {});
        loading.finish();
        showLoadError();
      }
    } else if (documentUrl) {
      void app.open({ url: documentUrl.href, withCredentials: Boolean(source) }).catch(() => {
        loading.finish();
        say(openError);
      });
    } else {
      say(targetId ? "打开原 PDF 文件以定位摘录。" : "打开或拖入本地 PDF。");
    }
  }
})();
