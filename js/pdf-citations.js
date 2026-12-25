"use strict";

globalThis.CCPdfCitations = (() => {
  const { appendRun, formatReference } = CCPdfCitationText;
  const referenceName = /^(?:bib(?:liography|ref)?|ref(?:erence)?|b)[-_.:]?\d+[a-z]?(?:[-_.:]\d+)*$/iu;
  const bibCitName = /^bibCIT\d+$/iu;
  const latexReferenceName = /^cite\.[^\s#]+$/iu;
  const publisherReferenceName = /^[a-z][a-z\d]*\dBIB\d+$/iu;
  const doiLink = /^https?:\/\/(?:dx\.)?doi\.org\/10\.\d{4,9}\/\S+$/iu;
  const spacingAccents = new Map([
    ["\u0014", "\u030c"], ["\u0012", "\u0300"], ["\u0013", "\u0301"],
    ["˜", "\u0303"], ["´", "\u0301"], ["`", "\u0300"], ["¨", "\u0308"], ["ˇ", "\u030c"],
  ]);
  const documentIndexes = new WeakMap();

  function isReferenceName(name) {
    return referenceName.test(name) || bibCitName.test(name) || publisherReferenceName.test(name) || latexReferenceName.test(name);
  }

  function referenceTarget(name, destination) {
    if (!isReferenceName(name) || !Array.isArray(destination)) return null;
    const [page, mode, a, b, c, d] = destination;
    if (mode?.name === "FitR" && [a, b, c, d].every(Number.isFinite)) {
      return { name, page, left: Math.min(a, c), right: Math.max(a, c), top: Math.max(b, d) };
    }
    if (mode?.name === "XYZ" && Number.isFinite(b)) {
      return { name, page, left: a, right: null, top: b };
    }
    if (/^FitB?H$/u.test(mode?.name || "") && Number.isFinite(a)) {
      return { name, page, left: null, right: null, top: a };
    }
    return null;
  }

  function pageKey(page) {
    return Number.isInteger(page) ? page : page && `${page.num}:${page.gen}`;
  }

  function makeIndex(pdf) {
    return {
      targets: pdf.getDestinations().then(values => new Map(Object.entries(values)
        .map(([name, destination]) => [name, referenceTarget(name, destination)])
        .filter(([, target]) => target))),
      pages: new Map(),
      entries: new Map(),
    };
  }

  function pageContent(index, pdf, number) {
    if (!index.pages.has(number)) {
      index.pages.set(number, pdf.getPage(number).then(async page => {
        const [text, annotations] = await Promise.all([page.getTextContent(), page.getAnnotations()]);
        return { page, annotations, items: text.items, styles: text.styles };
      }));
    }
    return index.pages.get(number);
  }

  function citationLines(items, styles) {
    const lines = [];
    for (const item of items) {
      if (!item.str?.trim()) continue;
      const [, , , , x, y] = item.transform;
      let line = lines.find(current => Math.abs(current.y - y) < 1);
      if (!line) {
        line = { y, items: [] };
        lines.push(line);
      }
      line.items.push({ x, end: x + item.width, text: item.str, style: styles[item.fontName] });
    }
    // Raised accents sometimes have a baseline of their own.
    for (const line of lines) {
      if (line.items.length !== 1 || !spacingAccents.has(line.items[0].text)) continue;
      const base = lines.find(other => other.y < line.y && line.y - other.y < 4
        && other.items.some(item => Math.abs(item.x - line.items[0].x) < 1.4 && /^\p{L}/u.test(item.text)));
      if (base) base.items.push(line.items.pop());
    }
    return lines.filter(line => line.items.length).sort((a, b) => b.y - a.y).map(line => {
      let text = "";
      const runs = [];
      let end = -Infinity;
      const positioned = line.items.sort((a, b) => a.x - b.x);
      const combined = new Set();
      for (const accent of positioned) {
        const mark = spacingAccents.get(accent.text);
        if (!mark) continue;
        const base = positioned.find(item => /^\p{L}/u.test(item.text) && Math.abs(item.x - accent.x) < 1.4);
        if (base) {
          base.text = base.text.replace(/^\p{L}/u, letter => (letter + mark).normalize("NFC"));
          combined.add(accent);
        }
      }
      for (const item of positioned) {
        if (combined.has(item)) continue;
        const gap = item.x - end;
        if (text && gap > 1 && !/\s$/u.test(text) && !/^\s/u.test(item.text)) {
          text += " ";
          appendRun(runs, " ", runs.at(-1));
        }
        text += item.text;
        appendRun(runs, item.text, item.style);
        end = item.end;
      }
      return { y: line.y, left: line.items[0].x, text: text.trim(), runs };
    });
  }

  // A PDF may resolve named links individually but expose no destination list.
  // Look for a repeated second margin separated by a clear vertical gutter.
  function columnEnd(items, left, right) {
    const margins = new Map();
    for (const item of items) {
      if (!item.str?.trim()) continue;
      const x = Math.round(item.transform[4]);
      if (x < left + 100 || x > right - 100) continue;
      if (!margins.has(x)) margins.set(x, new Set());
      margins.get(x).add(Math.round(item.transform[5]));
    }
    for (const [x, rows] of [...margins].sort(([a], [b]) => a - b)) {
      if (rows.size < 3) continue;
      const crossing = items.filter(item => item.str?.trim()
        && item.transform[4] < x - 1 && item.transform[4] + item.width > x - 6);
      if (crossing.length < rows.size / 3) return x - 4;
    }
    return right;
  }

  async function extract(index, pdf, name) {
    const targets = await index.targets;
    const target = targets.get(name) ?? referenceTarget(name, await pdf.getDestination(name));
    if (!target) return null;
    const number = (Number.isInteger(target.page) ? target.page : await pdf.getPageIndex(target.page)) + 1;
    if ((publisherReferenceName.test(name) || latexReferenceName.test(name)) && target.left == null) {
      // These destinations can omit the column. Use the bibliography index only
      // when a single entry begins just below the destination.
      const bibliography = await CCPdfCitationText.index(pdf);
      if (!bibliography) return null;
      const nearby = [...new Set(bibliography.entries.values())].filter(entry =>
        entry?.page === number && entry.y <= target.top && entry.y >= target.top - 18);
      return nearby.length === 1 ? nearby[0] : null;
    }
    const { page, annotations, items, styles } = await pageContent(index, pdf, number);
    const onPage = [...targets.values()].filter(other => pageKey(other.page) === pageKey(target.page));
    const left = target.left ?? page.view[0];
    const nextColumn = onPage.filter(other => other.left > left + 100)
      .sort((a, b) => a.left - b.left)[0];
    const right = target.right ?? (nextColumn ? nextColumn.left - 4
      : !onPage.length && target.left != null ? columnEnd(items, left, page.view[2]) : page.view[2]);
    const nextEntry = onPage.filter(other => other.top < target.top - 1
      && (target.left == null || (other.left != null && Math.abs(other.left - left) < 18)))
      .sort((a, b) => b.top - a.top)[0];
    let bottom = nextEntry?.top ?? page.view[1];

    const inside = (x, y) => x >= left - 2 && x < right + 2 && y <= target.top + 0.75 && y > bottom + 1;
    const lines = citationLines(items.filter(item => item.transform && inside(item.transform[4], item.transform[5])), styles);
    // Named destinations may sit above the previous entry's indented last line.
    const alignStart = bibCitName.test(name) || (!onPage.length && /^bib\d+$/iu.test(name));
    if (alignStart && target.left != null) {
      const first = lines.findIndex(line => Math.abs(line.left - left) <= 3 && target.top - line.y <= 20);
      if (first < 0 && bibCitName.test(name)) return null;
      if (first > 0) lines.splice(0, first);
    }
    if (!lines.length) return null;
    if (!nextEntry) {
      // Some PDFs have directly resolvable destinations without an enumerable name tree.
      // A return to the first-line margin ends a hanging reference entry.
      const start = lines[0];
      const next = lines.findIndex((line, index) => {
        if (!index || Math.abs(line.left - start.left) > 3) return false;
        return lines[index - 1].left > start.left + 3 || /^(?:\[?\d+[.\] )]|[\p{L}'’ -]+,\s+\p{Lu}\.)/u.test(line.text);
      });
      if (next > 0) {
        bottom = lines[next].y + 1;
        lines.length = next;
      } else if (right < page.view[2] && !onPage.length && lines.length > 1) {
        // Follow a hanging indent across the gutter only up to the next first-line margin.
        const margin = right + 4;
        const indent = lines[1].left - start.left;
        if (indent > 3 && indent < 35) {
          while (lines.length > 1 && /^\d+$/u.test(lines.at(-1).text)
              && lines.at(-1).left > start.left + 40) lines.pop();
          const other = citationLines(items.filter(item => item.transform[4] >= margin - 2), styles);
          const first = other.findIndex(line => Math.abs(line.left - margin) < 3);
          let from = first;
          while (from > 0 && Math.abs(other[from - 1].left - margin - indent) < 3
              && other[from - 1].y - other[from].y < 20) from--;
          if (from < first) lines.push(...other.slice(from, first));
        }
      }
    }

    const doi = annotations.find(link => link.rect && doiLink.test(link.url)
      && (!alignStart || link.rect[1] <= lines[0].y + 2)
      && inside(link.rect[0], (link.rect[1] + link.rect[3]) / 2))?.url;
    const formatted = formatReference(lines, doi);
    if (formatted.text.length < 12) return null;
    return { ...formatted, page: number, x: left, y: target.top };
  }

  function reference(pdf, name) {
    let index = documentIndexes.get(pdf);
    if (!index) {
      index = makeIndex(pdf);
      documentIndexes.set(pdf, index);
    }
    if (!index.entries.has(name)) {
      index.entries.set(name, extract(index, pdf, name).catch(() => null));
    }
    return index.entries.get(name);
  }

  function inlineAxis(vertical) {
    return vertical
      ? { start: "top", end: "bottom", before: "left", after: "right" }
      : { start: "left", end: "right", before: "top", after: "bottom" };
  }

  function overlapsLink(rect, link, { start, end, before, after }) {
    const middle = (rect[before] + rect[after]) / 2;
    const overlap = Math.min(rect[end], link[end]) - Math.max(rect[start], link[start]);
    const length = Math.min(rect[end] - rect[start], link[end] - link[start]);
    return length > 0 && overlap >= length / 2 && middle >= link[before] && middle <= link[after];
  }

  function citationLineRects(range, { start, end, before, after }) {
    const lines = [];
    for (const rect of range.getClientRects()) {
      if (rect.width <= 1 || rect.height <= 1) continue;
      const last = lines.at(-1);
      const height = rect[after] - rect[before];
      if (last
          && Math.min(last[after], rect[after]) - Math.max(last[before], rect[before]) >= height / 2
          && Math.max(last[start], rect[start]) - Math.min(last[end], rect[end]) <= height / 4) {
        last.left = Math.min(last.left, rect.left);
        last.top = Math.min(last.top, rect.top);
        last.right = Math.max(last.right, rect.right);
        last.bottom = Math.max(last.bottom, rect.bottom);
      } else {
        lines.push({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });
      }
    }
    return lines;
  }

  function containsPoint(rect, x, y) {
    return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  }

  async function linkedCitations(pdf, trigger) {
    const textLayer = trigger.closest(".page")?.querySelector(".textLayer");
    if (!textLayer) return [];
    const index = await CCPdfCitationText.index(pdf);
    if (!index || !textLayer.isConnected || !trigger.isConnected) return [];
    const link = trigger.getBoundingClientRect();
    const axis = inlineAxis(Number(textLayer.dataset.mainRotation) % 180 === 90);
    return CCPdfCitationText.ranges(textLayer, index.entries).flatMap(({ range, group, selected }) => {
      const rects = citationLineRects(range, axis).filter(rect => overlapsLink(rect, link, axis));
      return rects.length ? [{ group, selected, rects }] : [];
    });
  }

  function sameReference(left, right) {
    return left && right && left.page === right.page
      && Math.abs(left.x - right.x) < 4 && Math.abs(left.y - right.y) < 4;
  }

  function connect(app, viewer, savePosition, goTo) {
    const panel = document.createElement("section");
    panel.id = "cc-pdf-citation";
    panel.popover = "auto";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "参考文献");
    document.body.append(panel);
    const viewerContainer = document.getElementById("viewerContainer");
    const marks = new WeakMap();
    let hovered;
    let hoveredTextLayer;
    let request = 0;
    let currentSciHub;
    const articleLinks = {};
    void CCArticleLinks.observe((setting, value) => {
      articleLinks[setting] = value;
      currentSciHub?.();
    }).catch(() => {});

    function close() {
      request += 1;
      currentSciHub = undefined;
      if (panel.matches(":popover-open")) panel.hidePopover();
    }

    function action(label, href) {
      const element = document.createElement(href ? "a" : "button");
      element.className = "cc-pdf-button";
      element.textContent = label;
      if (href) {
        element.href = href;
        element.target = "_blank";
        element.rel = "noopener noreferrer";
      } else {
        element.type = "button";
      }
      return element;
    }

    function renderReference(entry, body, placeOnUpdate) {
      CCJournalLabels.closeWithin(body);
      currentSciHub = undefined;
      const text = document.createElement("p");
      text.className = "cc-pdf-citation-reference";
      const hasInlineDoi = entry.runs.some(run => run.href);
      for (const run of entry.runs) {
        let node = document.createTextNode(run.text);
        if (run.href) {
          const link = document.createElement("a");
          link.href = run.href;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.append(node);
          node = link;
        }
        for (const [flag, tag] of [[run.italic, "i"], [run.bold, "b"]]) {
          if (!flag) continue;
          const emphasis = document.createElement(tag);
          emphasis.append(node);
          node = emphasis;
        }
        text.append(node);
      }
      const actions = document.createElement("div");
      actions.className = "cc-pdf-citation-actions";
      const jump = action("跳至文末");
      jump.addEventListener("click", () => {
        close();
        savePosition();
        goTo(entry.page, entry.x, entry.y);
      });
      const scholar = new URL("https://scholar.google.com/scholar");
      scholar.searchParams.set("q", entry.text.split(/https?:\/\//u, 1)[0].trim().slice(0, 330));
      actions.append(jump);
      if (entry.doi && !hasInlineDoi) actions.append(action("DOI ↗", entry.doi));
      actions.append(action("Google 学术 ↗", scholar.href));
      const candidates = new Map(CCArticleLinks.textMatches(entry.text).map(hit => [hit.doi.toLowerCase(), hit.doi]));
      const doi = CCArticleLinks.normalize(entry.doi) || (candidates.size === 1 ? candidates.values().next().value : "");
      if (doi || entry.title) {
        const wos = action("Web of Science ↗");
        wos.addEventListener("click", async event => {
          if (!event.isTrusted) return;
          wos.disabled = true;
          try {
            await chrome.runtime.sendMessage({ type: "pdf-reference-wos-open", doi, title: entry.title });
          } catch {
            // The reader can outlive a reloaded extension.
          } finally {
            wos.disabled = false;
          }
        });
        actions.append(wos);
      }
      if (doi) {
        const sciHub = CCArticleLinks.createLink("cc-pdf-button", "Sci-Hub ↗", "在新标签页打开 Sci-Hub");
        sciHub.hidden = true;
        actions.append(sciHub);
        currentSciHub = () => {
          const href = articleLinks.sciHub && CCArticleLinks.destination(doi,
            articleLinks.sciHubMirror || CCArticleLinks.defaultMirror);
          sciHub.hidden = !href;
          if (href) sciHub.href = href;
          else sciHub.removeAttribute("href");
          placeOnUpdate();
        };
      }
      body.replaceChildren(text, actions);
      const arxiv = entry.text.match(/\barXiv\s*:\s*(\d{4}\.\d{4,5}(?:v\d+)?|[a-z.-]+\/\d{7}(?:v\d+)?)/iu)?.[1];
      if (arxiv) actions.append(action("PDF（arXiv） ↗", "https://arxiv.org/pdf/" + arxiv));
      else void CCScholarCrossref.reference({ doi, title: entry.title, author: entry.author, year: entry.year })
        .then(result => {
          if (!actions.isConnected || !panel.matches(":popover-open") || !result?.pdfUrl) return;
          actions.append(action("开放获取 PDF（Crossref） ↗", result.pdfUrl));
          placeOnUpdate();
        });
      currentSciHub?.();
      placeOnUpdate();
      if (entry.venue) void CCJournalLabels.pdfReference(text, entry.venue).then(() => {
        if (text.isConnected) placeOnUpdate();
      }).catch(() => {});
      return jump;
    }

    function show(group, selected, trigger, keyboard) {
      const header = document.createElement("header");
      header.className = "cc-pdf-citation-header";
      const title = document.createElement("h2");
      title.textContent = group.label;
      const dismiss = iconButton("关闭参考文献", "close");
      dismiss.addEventListener("click", close);
      header.append(title, dismiss);
      const body = document.createElement("div");
      body.className = "cc-pdf-citation-body";
      panel.replaceChildren(header, body);
      const { choices } = group;
      const multiple = choices.length > 1;
      panel.classList.toggle("cc-pdf-citation-multiple", multiple);
      panel.style.removeProperty("--cc-pdf-citation-space");
      let above;
      let previous;
      let next;
      let count;
      if (multiple) {
        const pager = document.createElement("div");
        pager.className = "cc-pdf-citation-pager";
        pager.setAttribute("role", "group");
        pager.setAttribute("aria-label", "切换参考文献");
        previous = iconButton("上一条参考文献", "previous");
        next = iconButton("下一条参考文献", "next");
        count = document.createElement("span");
        count.setAttribute("role", "status");
        pager.append(previous, count, next);
        header.append(pager);
        previous.addEventListener("click", () => select(selected - 1));
        next.addEventListener("click", () => select(selected + 1));
        pager.addEventListener("keydown", event => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          event.stopPropagation();
          select(selected + (event.key === "ArrowLeft" ? -1 : 1));
        });
      }
      panel.showPopover({ source: trigger });
      const firstAction = select(selected);
      if (keyboard) (multiple ? (selected === 0 ? next : previous) : firstAction).focus({ preventScroll: true });

      function select(index) {
        const choice = choices[index];
        if (!choice) return;
        selected = index;
        if (multiple) {
          const active = document.createElement("mark");
          active.textContent = group.label.slice(choice.start, choice.end);
          title.replaceChildren(group.label.slice(0, choice.start), active, group.label.slice(choice.end));
          count.textContent = `${index + 1} / ${choices.length}`;
          previous.setAttribute("aria-disabled", String(index === 0));
          next.setAttribute("aria-disabled", String(index === choices.length - 1));
        }
        panel.scrollTop = 0;
        return renderReference(choice.entry, body, placeOnUpdate);
      }

      function placeOnUpdate() {
        if (!body.isConnected || !panel.matches(":popover-open")) return;
        const rect = trigger.getBoundingClientRect();
        const below = rect.bottom + 8;
        const roomBelow = innerHeight - below - 8;
        const roomAbove = rect.top - 16;
        above ??= panel.offsetHeight > roomBelow && roomAbove > roomBelow;
        panel.style.setProperty("--cc-pdf-citation-space", Math.max(1, above ? roomAbove : roomBelow) + "px");
        const top = above ? rect.top - panel.offsetHeight - 8 : below;
        panel.style.left = Math.max(8, Math.min(rect.left, innerWidth - panel.offsetWidth - 8)) + "px";
        panel.style.top = Math.max(8, top) + "px";
      }
    }

    function iconButton(label, icon) {
      const button = action("");
      button.classList.add("cc-pdf-citation-icon");
      button.dataset.icon = icon;
      button.setAttribute("aria-label", label);
      button.title = label;
      return button;
    }

    function showInline(inline, keyboard) {
      const { group, selected } = marks.get(inline);
      show(group, selected, inline, keyboard);
    }

    function styleNativeCitations(page) {
      const layer = page.querySelector(".cc-pdf-citation-marks");
      const axis = inlineAxis(Number(layer?.dataset.rotation) % 180 === 90);
      const rects = layer ? [...layer.children].map(mark => mark.getBoundingClientRect()) : [];
      for (const link of page.querySelectorAll(".annotationLayer .linkAnnotation[data-internal-link] > a[href]")) {
        if (!isReferenceName(link.hash.slice(1))) continue;
        const bounds = link.getBoundingClientRect();
        link.classList.toggle("cc-pdf-citation-covered", rects.some(rect => overlapsLink(rect, bounds, axis)));
      }
    }

    async function markPage(pageNumber) {
      const pdf = app.pdfDocument;
      const view = app.pdfViewer.getPageView(pageNumber - 1);
      const textLayer = view?.div.querySelector(".textLayer");
      if (!pdf || !textLayer) return;
      view.div.querySelector(".cc-pdf-citation-marks")?.remove();
      styleNativeCitations(view.div);
      const [annotations, index] = await Promise.all([
        view.pdfPage.getAnnotations().catch(() => []), CCPdfCitationText.index(pdf),
      ]);
      if (!index || pageNumber > index.headingPage || app.pdfDocument !== pdf
          || view.div.querySelector(".textLayer") !== textLayer || view.div.querySelector(".cc-pdf-citation-marks")) return;
      const bounds = textLayer.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const { rotation } = view.viewport;
      const axis = inlineAxis(rotation % 180 === 90);
      const links = annotations.filter(link => link.rect && typeof link.dest === "string" && isReferenceName(link.dest))
        .map(link => {
          const [left, bottom, right, top] = link.rect;
          const [x1, y1] = view.viewport.convertToViewportPoint(left, bottom);
          const [x2, y2] = view.viewport.convertToViewportPoint(right, top);
          const x = value => bounds.left + value / view.viewport.width * bounds.width;
          const y = value => bounds.top + value / view.viewport.height * bounds.height;
          return { left: x(Math.min(x1, x2)), right: x(Math.max(x1, x2)), top: y(Math.min(y1, y2)), bottom: y(Math.max(y1, y2)) };
        });
      const layer = document.createElement("div");
      layer.className = "cc-pdf-inline-citations cc-pdf-citation-marks";
      layer.dataset.rotation = rotation;
      for (const { range, label, group, selected } of CCPdfCitationText.ranges(textLayer, index.entries)) {
        const rects = citationLineRects(range, axis);
        if (!rects.length) continue;
        const first = rects[0];
        const [, y] = view.viewport.convertToPdfPoint(
          ((first.left + first.right) / 2 - bounds.left) / bounds.width * view.viewport.width,
          ((first.top + first.bottom) / 2 - bounds.top) / bounds.height * view.viewport.height);
        if (pageNumber === index.headingPage && y <= index.headingY) continue;
        const { start, end } = axis;
        const nativeLinkCoversCitation = rects.every(rect => links.some(link =>
          overlapsLink(rect, link, axis)
          && Math.min(link[end], rect[end]) - Math.max(link[start], rect[start]) >= (rect[end] - rect[start]) * .9));
        const citation = { group, selected, fragments: [] };
        for (const rect of rects) {
          const keyboardTarget = !citation.fragments.length && !nativeLinkCoversCitation;
          const mark = document.createElement(keyboardTarget ? "button" : "span");
          if (keyboardTarget) {
            mark.type = "button";
            mark.setAttribute("aria-label", label.trim() + "，查看参考文献");
          }
          mark.style.left = (rect.left - bounds.left) / bounds.width * 100 + "%";
          mark.style.top = (rect.top - bounds.top) / bounds.height * 100 + "%";
          mark.style.width = (rect.right - rect.left) / bounds.width * 100 + "%";
          mark.style.height = (rect.bottom - rect.top) / bounds.height * 100 + "%";
          citation.fragments.push(mark);
          marks.set(mark, citation);
          layer.append(mark);
        }
      }
      if (layer.childElementCount) view.div.append(layer);
      styleNativeCitations(view.div);
    }

    function inlineTarget(event, area) {
      if (marks.has(event.target)) return event.target;
      if (!area || !document.getSelection()?.isCollapsed) return null;
      const layer = area.closest(".page")?.querySelector(".cc-pdf-citation-marks");
      if (!layer) return null;
      return [...layer.children].find(mark => containsPoint(mark.getBoundingClientRect(), event.clientX, event.clientY));
    }

    function highlightCitation(citation, textLayer) {
      if (citation !== hovered) {
        hovered?.fragments.forEach(mark => mark.removeAttribute("data-hovered"));
        citation?.fragments.forEach(mark => mark.toggleAttribute("data-hovered", true));
        hovered = citation;
      }
      if (textLayer !== hoveredTextLayer) {
        hoveredTextLayer?.classList.remove("cc-pdf-citation-hover");
        textLayer?.classList.add("cc-pdf-citation-hover");
        hoveredTextLayer = textLayer;
      }
    }

    viewer.addEventListener("pointermove", event => {
      const textLayer = event.target.closest?.(".textLayer");
      const link = event.target.closest?.("a.cc-pdf-citation-covered");
      const mark = !event.buttons && inlineTarget(event, textLayer || link);
      highlightCitation(marks.get(mark), mark ? textLayer : null);
    }, { passive: true });
    viewer.addEventListener("pointerleave", () => highlightCitation());

    document.addEventListener("click", event => {
      if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const trigger = event.target.closest?.(".annotationLayer a");
      if (!trigger) {
        const inline = inlineTarget(event, event.target.closest?.(".textLayer"));
        if (inline) {
          event.preventDefault();
          close();
          showInline(inline, event.detail === 0);
        }
        return;
      }
      if (!viewer.contains(trigger) || trigger.origin !== location.origin || trigger.pathname !== location.pathname) return;
      const name = trigger.hash.slice(1);
      const pdf = app.pdfDocument;
      const publisherLink = publisherReferenceName.test(name) || latexReferenceName.test(name);
      if (!pdf || !isReferenceName(name)) return;
      event.preventDefault();
      event.stopPropagation();
      close();
      const { clientX, clientY, detail } = event;
      const current = request;
      void Promise.all([reference(pdf, name), linkedCitations(pdf, trigger)]).then(([entry, citations]) => {
        if (current !== request || app.pdfDocument !== pdf || !trigger.isConnected) return;
        // Publishers can assign the first reference's destination to the entire group.
        const point = detail > 0 && citations.find(({ rects }) =>
          rects.some(rect => containsPoint(rect, clientX, clientY)));
        const hit = point || citations.find(({ group, selected }) => sameReference(entry, group.choices[selected].entry))
          || citations[0];
        if (hit && (publisherLink || point || !entry || hit.group.choices.length > 1)) {
          const choices = hit.group.choices.map(choice =>
            sameReference(entry, choice.entry) ? { ...choice, entry } : choice);
          show({ ...hit.group, choices }, hit.selected, trigger, detail === 0);
        } else if (entry) {
          show({ label: hit?.group.label ?? "参考文献", choices: [{ entry }] }, 0, trigger, detail === 0);
        } else {
          savePosition();
          void app.pdfLinkService.goToDestination(name);
        }
      });
    }, true);

    panel.addEventListener("beforetoggle", ({ newState }) => {
      if (newState === "closed") {
        currentSciHub = undefined;
        CCJournalLabels.closeWithin(panel);
      }
    });
    viewerContainer.addEventListener("scroll", () => {
      highlightCitation();
      close();
    }, { passive: true });
    window.addEventListener("resize", close);
    app.eventBus.on("fileinputchange", close);
    app.eventBus.on("textlayerrendered", ({ pageNumber }) => void markPage(pageNumber).catch(() => {}));
    app.eventBus.on("annotationlayerrendered", ({ source }) => styleNativeCitations(source.div));
  }

  return { connect, reference };
})();
