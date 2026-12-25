"use strict";

globalThis.CCPdfFigures = (() => {
  const captions = /^(fig(?:ure)?\.?|table|图|表)\s*([A-Z]?\d+(?:[.-]\d+)*)(?:\s*[:：.、–—]\s*|\s+(?=[\p{Script=Han}]))\S/iu;
  const mentions = /(?<![\p{L}\p{N}])(fig(?:ure)?\.?|table)\s+([A-Z]?\d+(?:[.-]\d+)*)(?![\p{L}\p{N}])|(图|表)\s*([A-Z]?\d+(?:[.-]\d+)*)(?![\p{N}])/giu;

  const isFigure = kind => /^(?:fig|图)/iu.test(kind);

  function key(kind, number) {
    return (isFigure(kind) ? "figure:" : "table:") + number.toLowerCase();
  }

  async function index(pdf, stillOpen) {
    const targets = new Map();
    for (let page = 1; page <= pdf.numPages && stillOpen(); page += 1) {
      const lines = await CCPdfCitationText.readLines(pdf, page);
      for (const line of lines) {
        const match = line.text.match(captions);
        if (!match) continue;
        const id = key(match[1], match[2]);
        targets.set(id, targets.has(id) ? null : { page, y: line.top, figure: isFigure(match[1]) });
      }
    }
    return targets;
  }

  function connect(app, viewer, savePosition, goTo) {
    const marks = new WeakMap();
    let indexedDocument;
    let targets;

    async function markPage(pageNumber) {
      const pdf = app.pdfDocument;
      const view = app.pdfViewer.getPageView(pageNumber - 1);
      const textLayer = view?.div.querySelector(".textLayer");
      if (!pdf || !textLayer) return;
      if (indexedDocument !== pdf) {
        indexedDocument = pdf;
        targets = index(pdf, () => app.pdfDocument === pdf).catch(() => new Map());
      }
      const [lookup, annotations] = await Promise.all([targets, view.pdfPage.getAnnotations().catch(() => [])]);
      if (app.pdfDocument !== pdf || view.div.querySelector(".textLayer") !== textLayer) return;
      view.div.querySelector(".cc-pdf-figures")?.remove();
      if (!lookup.size) return;
      const bounds = view.div.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const { viewport } = view;
      const links = annotations.filter(annotation => annotation.rect && (annotation.dest || annotation.url));
      const toPdfPoint = (x, y) => viewport.convertToPdfPoint(
        (x - bounds.left) / bounds.width * viewport.width, (y - bounds.top) / bounds.height * viewport.height);
      const layer = document.createElement("div");
      layer.className = "cc-pdf-inline-citations cc-pdf-figures";
      const ranges = CCPdfCitationText.textRanges(textLayer, text => {
        return [...text.matchAll(mentions)].flatMap(match => {
          const target = lookup.get(key(match[1] ?? match[3], match[2] ?? match[4]));
          return target ? [{ start: match.index, end: match.index + match[0].length, label: match[0], target }] : [];
        });
      });
      for (const { range, label, target } of ranges) {
        const rects = [...range.getClientRects()].filter(rect => rect.width > 1 && rect.height > 1);
        if (!rects.length) continue;
        const areas = rects.map(rect => {
          const [x1, y1] = toPdfPoint(rect.left, rect.top);
          const [x2, y2] = toPdfPoint(rect.right, rect.bottom);
          return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
        });
        if (target.page === pageNumber && areas.some(([, bottom, , top]) =>
          Math.abs((bottom + top) / 2 - target.y) < 12)) continue;
        if (areas.some(([left, bottom, right, top]) => links.some(({ rect }) => left < rect[2] && right > rect[0]
          && bottom < rect[3] && top > rect[1]))) continue;

        rects.forEach((rect, index) => {
          const mark = document.createElement(index ? "span" : "button");
          if (!index) {
            mark.type = "button";
            mark.setAttribute("aria-label", "跳至 " + label);
          }
          mark.style.left = (rect.left - bounds.left) / bounds.width * 100 + "%";
          mark.style.top = (rect.top - bounds.top) / bounds.height * 100 + "%";
          mark.style.width = rect.width / bounds.width * 100 + "%";
          mark.style.height = rect.height / bounds.height * 100 + "%";
          marks.set(mark, target);
          layer.append(mark);
        });
      }
      if (layer.childElementCount) view.div.append(layer);
    }

    viewer.addEventListener("click", event => {
      if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      let mark = event.target;
      if (!marks.has(mark)) {
        if (!document.getSelection()?.isCollapsed || !mark.closest(".textLayer")) return;
        const layer = mark.closest(".page")?.querySelector(".cc-pdf-figures");
        mark = [...(layer?.children ?? [])].find(element => {
          const rect = element.getBoundingClientRect();
          return event.clientX >= rect.left && event.clientX <= rect.right
            && event.clientY >= rect.top && event.clientY <= rect.bottom;
        });
      }
      const target = marks.get(mark);
      if (!target) return;
      event.preventDefault();
      savePosition();
      const view = app.pdfViewer.getPageView(target.page - 1);
      const margin = target.figure && view?.viewport
        ? app.pdfViewer.container.clientHeight / view.viewport.scale * 0.5 : 0;
      goTo(target.page, null, target.y + margin);
    });
    app.eventBus.on("textlayerrendered", ({ pageNumber }) => void markPage(pageNumber).catch(() => {}));
  }

  return { connect };
})();
