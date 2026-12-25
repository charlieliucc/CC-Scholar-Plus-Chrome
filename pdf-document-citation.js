"use strict";

globalThis.CCPdfDocumentCitation = (() => {
  const formats = new Map([
    ["APA", "text/x-bibliography; style=apa; locale=en-US; format=html"],
    ["BibTeX", "application/x-bibtex"],
    ["RIS", "application/x-research-info-systems"],
  ]);
  const records = new WeakMap();

  function describe(pdf) {
    if (!records.has(pdf)) {
      const record = { metadata: pdf.getMetadata().then(CCPdfRename.fromPdf).catch(() => null), formats: new Map() };
      records.set(pdf, record);
    }
    return records.get(pdf);
  }

  function localCitation(paper) {
    if (!paper?.title) return "";
    const people = paper.authors.join("; ");
    const year = paper.year ? `(${paper.year})` : "";
    return [[people, year].filter(Boolean).join(" "), paper.title, paper.journal]
      .filter(Boolean).map(part => /[.!?。！？]$/u.test(part) ? part : part + ".").join(" ");
  }

  function formatted(record, doi, format) {
    if (!record.formats.has(format)) {
      const path = doi.split("/").map(encodeURIComponent).join("/");
      const pending = fetch(`https://api.crossref.org/v1/works/${path}/transform`, {
        headers: { Accept: formats.get(format) },
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(7000),
      }).then(response => response.ok ? response.text() : "").then(text => text.trim()).catch(() => "")
        .then(text => {
          if (!text) record.formats.delete(format);
          return text;
        });
      record.formats.set(format, pending);
    }
    return record.formats.get(format);
  }

  function apaContent(citation) {
    const template = document.createElement("template");
    template.innerHTML = citation;
    const entry = template.content.querySelector(".csl-entry");
    if (!entry) return document.createTextNode(citation);
    const result = document.createDocumentFragment();
    for (const node of entry.childNodes) append(node, result);
    return result;

    function append(node, parent) {
      if (node.nodeType === Node.TEXT_NODE) {
        parent.append(node.data);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const tag = node.localName;
      if (!["a", "b", "br", "div", "em", "i", "span", "strong", "sub", "sup"].includes(tag)) return;
      const style = /(?:^|;)\s*font-style\s*:\s*(normal|italic|oblique)\s*(?:;|$)/iu
        .exec(node.getAttribute("style") ?? "")?.[1].toLowerCase();
      let emphasis = ["b", "br", "em", "i", "strong", "sub", "sup"].includes(tag) ? tag : "";
      if (style === "italic" || style === "oblique") emphasis = "i";
      if (style === "normal") emphasis = "span";
      const target = emphasis ? document.createElement(emphasis) : parent;
      if (style === "normal") target.style.fontStyle = "normal";
      for (const child of node.childNodes) append(child, target);
      if (target !== parent) parent.append(target);
    }
  }

  function connect(app, trigger, control) {
    const panel = document.createElement("section");
    panel.id = "cc-pdf-document-citation";
    panel.popover = "auto";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-labelledby", "cc-pdf-citation-heading");
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-controls", panel.id);
    trigger.setAttribute("aria-expanded", "false");
    panel.addEventListener("beforetoggle", event => {
      trigger.setAttribute("aria-expanded", String(event.newState === "open"));
    });

    const heading = document.createElement("h2");
    heading.id = "cc-pdf-citation-heading";
    heading.textContent = "引用本文";
    const toolbar = document.createElement("div");
    toolbar.className = "cc-pdf-citation-controls";
    const select = document.createElement("select");
    select.setAttribute("aria-label", "引用格式");
    for (const format of formats.keys()) select.add(new Option(format, format));
    select.add(new Option("PDF 元数据", "local"));
    const text = document.createElement("p");
    text.className = "cc-pdf-document-citation-text";
    const feedback = document.createElement("div");
    feedback.setAttribute("role", "status");
    const copy = control("复制", async () => {
      const citation = text.textContent;
      if (!citation) return;
      try {
        if (select.value === "APA") {
          await navigator.clipboard.write([new ClipboardItem({
            "text/html": new Blob([`<p>${text.innerHTML}</p>`], { type: "text/html" }),
            "text/plain": new Blob([citation], { type: "text/plain" }),
          })]);
        } else {
          await navigator.clipboard.writeText(citation);
        }
        if (text.textContent === citation) feedback.textContent = "已复制";
      } catch {
        if (text.textContent === citation) feedback.textContent = "复制失败，请重试。";
      }
    });
    toolbar.append(select, copy);
    panel.append(heading, toolbar, text, feedback);
    document.body.append(panel);
    let request = 0;

    function current(pdf, version) {
      return app.pdfDocument === pdf && version === request && panel.matches(":popover-open");
    }

    async function render(resetFormat = false) {
      const pdf = app.pdfDocument;
      if (!pdf) return;
      const version = ++request;
      toolbar.hidden = true;
      text.textContent = "";
      feedback.textContent = "正在读取引用信息…";
      const record = describe(pdf);
      const paper = await record.metadata;
      if (!current(pdf, version)) return;
      for (const option of select.options) option.disabled = option.value === "local" ? !paper?.title : !paper?.doi;
      if (resetFormat) select.value = paper?.doi ? "APA" : "local";
      toolbar.hidden = !paper?.title && !paper?.doi;
      copy.disabled = true;
      const format = select.value;
      const citation = format === "local" ? localCitation(paper) : paper?.doi && await formatted(record, paper.doi, format);
      if (!current(pdf, version)) return;
      if (citation) {
        text.replaceChildren(format === "APA" ? apaContent(citation) : citation);
        copy.disabled = false;
        feedback.textContent = "";
      } else if (format !== "local" && paper?.title) {
        select.value = "local";
        text.textContent = localCitation(paper);
        copy.disabled = false;
        feedback.textContent = "暂未获取所选格式，已显示 PDF 元数据。";
      } else {
        feedback.textContent = "此 PDF 暂无可用的引用信息。";
      }
    }

    select.addEventListener("change", () => void render());
    app.eventBus.on("fileinputchange", () => {
      request += 1;
      if (panel.matches(":popover-open")) panel.hidePopover();
    });
    trigger.addEventListener("click", () => {
      if (!app.pdfDocument) return;
      if (panel.matches(":popover-open")) panel.hidePopover();
      else {
        const anchor = trigger.closest("#secondaryToolbar") ? document.getElementById("secondaryToolbarToggleButton") : trigger;
        panel.showPopover({ source: anchor });
        void render(true);
      }
    });
  }

  return { connect };
})();
