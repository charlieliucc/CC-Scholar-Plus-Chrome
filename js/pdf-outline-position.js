"use strict";

globalThis.CCPdfOutlinePosition = (() => {
  async function destinations(pdf, outline) {
    const items = [];
    function append(branch, depth) {
      for (const item of branch) {
        items.push({ item, depth });
        append(item.items, depth + 1);
      }
    }
    append(await pdf.getOutline() || [], 0);
    const names = await pdf.getDestinations().catch(() => null) ?? {};
    return Promise.all(items.map(async ({ item, depth }) => {
      if (!item.dest || item.url) return null;
      try {
        const dest = typeof item.dest === "string"
          ? Object.hasOwn(names, item.dest) ? names[item.dest] : await pdf.getDestination(item.dest)
          : item.dest;
        if (!Array.isArray(dest)) return null;
        const [ref] = dest;
        const page = Number.isInteger(ref) ? ref + 1 : (pdf.cachedPageNumber(ref) ?? (await pdf.getPageIndex(ref)) + 1);
        return page >= 1 && page <= pdf.numPages ? { page, dest, depth } : null;
      } catch {
        return null;
      }
    })).then(entries => entries.map((entry, index) => {
      const link = outline[index];
      return entry && link ? { ...entry, link } : null;
    }).filter(Boolean));
  }

  function topOf(section, viewport) {
    const [, mode, a, b, c, d] = section.dest;
    if (!viewport) return 0;
    const [left, , , top] = viewport.viewBox;
    switch (mode?.name) {
      case "XYZ":
        return viewport.convertToViewportPoint(a ?? left, b ?? top)[1];
      case "FitH":
      case "FitBH":
        return viewport.convertToViewportPoint(left, a ?? top)[1];
      case "FitR":
        return Math.min(viewport.convertToViewportPoint(a, b)[1], viewport.convertToViewportPoint(c, d)[1]);
      default:
        return 0;
    }
  }

  function connect(app) {
    const outline = document.getElementById("outlinesView");
    const sidebar = document.getElementById("viewsManagerContent");
    const viewer = document.getElementById("viewerContainer");
    const revealButton = document.getElementById("viewsManagerCurrentOutlineButton");
    const range = document.createElement("span");
    range.className = "cc-pdf-outline-range";
    range.setAttribute("aria-hidden", "true");
    range.hidden = true;
    const bus = app.eventBus;
    const { ScrollMode, SpreadMode } = window.PDFViewerApplicationConstants;
    let currentDocument;
    let readingPage;
    let pages = new Map();
    let pageNumbers = [];
    let selected;
    let visible;
    let frame;

    function schedule() {
      frame ??= requestAnimationFrame(() => {
        frame = undefined;
        sync();
      });
    }

    function headingsOn(page) {
      const viewport = app.pdfViewer.getPageView(page - 1)?.viewport;
      const headings = (pages.get(page) ?? [])
        .map(section => ({ section, top: topOf(section, viewport) }))
        .filter(heading => Number.isFinite(heading.top))
        .sort((a, b) => a.top - b.top || a.section.depth - b.section.depth);
      return headings.filter((heading, index) => heading.top !== headings[index + 1]?.top);
    }

    function viewportHeadings() {
      const { pdfViewer } = app;
      const viewportTop = viewer.getBoundingClientRect().top + viewer.clientTop;
      const viewportHeight = viewer.clientHeight;
      const previousPage = pageNumbers.findLast(page => page < readingPage);
      const previous = previousPage && headingsOn(previousPage).at(-1);
      const currentPageTop = screenTop(readingPage);
      const previousPageTop = previous ? screenTop(previousPage) : Infinity;
      const headings = [];
      if (previous) {
        headings.push({
          section: previous.section,
          start: previousPageTop < currentPageTop ? previousPageTop + previous.top : -Infinity,
        });
      }
      collect(readingPage, currentPageTop);
      if (pdfViewer.scrollMode === ScrollMode.VERTICAL && pdfViewer.spreadMode === SpreadMode.NONE) {
        const next = pageNumbers.findIndex(page => page > readingPage);
        for (let index = next; index >= 0 && index < pageNumbers.length; index++) {
          const page = pageNumbers[index];
          const top = screenTop(page);
          if (top >= viewportHeight) break;
          collect(page, top);
        }
      }
      return headings;

      function collect(page, pageTop) {
        if (pageTop >= viewportHeight) return;
        for (const heading of headingsOn(page)) {
          const start = pageTop + heading.top;
          if (start >= viewportHeight) break;
          headings.push({ section: heading.section, start });
        }
      }

      function screenTop(page) {
        const element = pdfViewer.getPageView(page - 1)?.div;
        return element?.isConnected ? element.getBoundingClientRect().top + element.clientTop - viewportTop : Infinity;
      }
    }

    function primarySection(headings) {
      const readingDepth = Math.min(88, viewer.clientHeight * 0.15);
      let current;
      let previousStart = -Infinity;
      for (const { section, start } of headings) {
        // Limit the lead for close headings so a short section can still be
        // active when its own heading is at the top of the reading area.
        const lead = current ? Math.min(readingDepth, Math.max(0, (start - previousStart) / 2)) : readingDepth;
        if (start > lead) break;
        current = section;
        previousStart = start;
      }
      return current ?? (readingPage === pageNumbers[0] ? pages.get(readingPage)[0] : undefined);
    }

    function visibleLink(section) {
      let link = section?.link;
      while (link && !link.getClientRects().length) {
        link = link.parentElement.parentElement.closest(".treeItem")?.querySelector(":scope > a");
      }
      return link;
    }

    function updateRange(headings) {
      const first = headings.findLast(heading => heading.start <= 0) ?? headings[0];
      const start = visibleLink(first?.section);
      const end = visibleLink(headings.at(-1)?.section);
      range.hidden = !start || !end || start === end;
      if (range.hidden) return;
      const a = start.getBoundingClientRect();
      const b = end.getBoundingClientRect();
      const top = Math.min(a.top, b.top);
      range.style.top = Math.round(top - outline.getBoundingClientRect().top) + "px";
      range.style.height = Math.round(Math.max(a.bottom, b.bottom) - top) + "px";
    }

    function sync() {
      if (app.pdfDocument !== currentDocument || !readingPage || !pageNumbers.length ||
          !app.viewsManager?.isOpen || outline.classList.contains("hidden")) return;
      const headings = viewportHeadings();
      selected = primarySection(headings);
      const link = visibleLink(selected);
      updateRange(headings);
      if (app.pdfOutlineViewer._currentTreeItem !== (link?.parentElement ?? null)) {
        app.pdfOutlineViewer._updateCurrentTreeItem(link?.parentElement);
      }
      if (visible === link) return;
      visible?.removeAttribute("aria-current");
      visible = link;
      if (!link) return;
      link.setAttribute("aria-current", "location");
      const row = link.getBoundingClientRect();
      const clip = sidebar.getBoundingClientRect();
      if (row.top < clip.top) sidebar.scrollTop -= clip.top - row.top + 4;
      else if (row.bottom > clip.bottom) sidebar.scrollTop += row.bottom - clip.bottom + 4;
    }

    bus.on("outlineloaded", async ({ outlineCount }) => {
      const pdf = currentDocument = app.pdfDocument;
      visible?.removeAttribute("aria-current");
      range.hidden = true;
      visible = selected = undefined;
      pages = new Map();
      pageNumbers = [];
      if (!pdf || !outlineCount) return;
      outline.prepend(range);
      const links = [...outline.querySelectorAll(".treeItem > a")];
      const entries = await destinations(pdf, links).catch(() => []);
      if (pdf !== app.pdfDocument || pdf !== currentDocument) return;
      for (const section of entries) {
        if (!pages.has(section.page)) pages.set(section.page, []);
        pages.get(section.page).push(section);
      }
      pageNumbers = [...pages.keys()].sort((a, b) => a - b);
      schedule();
    });
    bus.on("pagesinit", () => { readingPage = undefined; });
    bus.on("updateviewarea", ({ location }) => {
      readingPage = location?.pageNumber;
      schedule();
    });
    bus.on("sidebarviewchanged", () => {
      if (!app.viewsManager?.isOpen || outline.classList.contains("hidden")) {
        visible?.removeAttribute("aria-current");
        range.hidden = true;
        visible = undefined;
      }
      schedule();
    });
    bus.on("toggleoutlinetree", schedule);
    outline.addEventListener("click", schedule);
    revealButton.addEventListener("click", event => {
      if (!selected?.link.isConnected) return;
      event.stopImmediatePropagation();
      app.pdfOutlineViewer._scrollToCurrentTreeItem(selected.link.parentElement);
      schedule();
    }, true);
  }

  return { connect };
})();
