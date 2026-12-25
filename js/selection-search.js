(() => {
  "use strict";

  // The PDF reader owns its selection and excerpt controls, including in frames.
  if (location.protocol === "chrome-extension:" && globalThis.CCPdfReader) {
    globalThis.CCPdfJournalCard = journalCard;
    return;
  }
  const api = globalThis.CCSelectionSearch;
  const excerpts = globalThis.CCExcerptPage;
  if (!api || window.top !== window) return;

  const MAX_QUERY = 512;
  const selectionRootId = "cc-selection-search-root";
  if (document.getElementById(selectionRootId)) return;
  const SHOW_DELAY = 90;
  const HIDE_DURATION = 140;
  const EDGE = 8;
  const GAP = 10;
  const PANEL_GAP = 6;

  const CSS = `
    .callout {
      position: fixed;
      top: 0;
      left: 0;
      z-index: 2147483647;
      color-scheme: light dark;
      font: 500 13px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
      color: light-dark(#1c1b22, #f3f2f8);
      --surface: light-dark(rgb(251 250 253 / 84%), rgb(48 47 58 / 86%));
      --divider: light-dark(rgb(20 16 44 / 10%), rgb(255 255 255 / 14%));
      --hover: light-dark(rgb(20 16 44 / 6%), rgb(255 255 255 / 9%));
      --pressed: light-dark(rgb(20 16 44 / 12%), rgb(255 255 255 / 16%));
      --muted-text: light-dark(#5b5868, #b6b3c4);
      width: max-content;
      opacity: 0;
      transform: scale(.94);
      transition: opacity 120ms ease-out, transform 120ms cubic-bezier(.32, .72, 0, 1);
      will-change: opacity, transform;
      pointer-events: none;
    }

    .callout[hidden] { display: none; }

    .selection-feedback {
      display: block;
      width: max-content;
      max-width: min(260px, 85vw);
      margin-top: 4px;
      padding: 6px 9px;
      border-radius: 7px;
      background: light-dark(#f9f8fc, #34313d);
      color: var(--muted-text);
      font-weight: 500;
    }

    .selection-feedback[hidden] { display: none; }

    .callout.is-visible {
      opacity: 1;
      transform: scale(1);
      pointer-events: auto;
    }

    .callout[data-placement="above"] { transform-origin: var(--pointer-x, 50%) 100%; }
    .callout[data-placement="below"] { transform-origin: var(--pointer-x, 50%) 0; }

    .bar {
      display: flex;
      align-items: stretch;
      max-width: calc(100vw - 1rem);
      height: 2.25rem;
      border-radius: .7rem;
      background: var(--surface);
      backdrop-filter: blur(18px) saturate(180%);
      -webkit-backdrop-filter: blur(18px) saturate(180%);
      box-shadow:
        0 .55rem 1.4rem rgb(14 11 34 / 20%),
        0 .1rem .3rem rgb(14 11 34 / 12%),
        inset 0 1px 0 rgb(255 255 255 / 40%);
      overflow: hidden;
      user-select: none;
      -webkit-user-select: none;
    }

    .callout::after {
      content: "";
      position: absolute;
      left: var(--pointer-x, 50%);
      width: 8px;
      height: 8px;
      border-radius: 1px;
      background: var(--surface);
      backdrop-filter: blur(18px) saturate(180%);
      -webkit-backdrop-filter: blur(18px) saturate(180%);
      box-shadow: 0 .3rem .6rem rgb(14 11 34 / 10%);
      transform: translateX(-50%) rotate(45deg);
    }

    .callout[data-placement="above"]::after { bottom: -3px; }
    .callout[data-placement="below"]::after { top: -3px; }

    .bar button {
      all: unset;
      display: inline-flex;
      flex: 0 1 auto;
      align-items: center;
      min-width: 0;
      padding: 0 .72rem;
      font: inherit;
      color: inherit;
      white-space: nowrap;
      cursor: pointer;
    }

    .bar button + button { border-inline-start: 1px solid var(--divider); }
    .bar button:hover { background: var(--hover); }
    .bar button:active { background: var(--pressed); }
    .bar button:focus-visible {
      outline: 2px solid light-dark(#5a3fa2, #c9b8ff);
      outline-offset: -3px;
    }

    .bar button span {
      display: block;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .bar button[aria-expanded="true"] { background: var(--pressed); }

    .panel {
      position: absolute;
      box-sizing: border-box;
      width: max-content;
      max-width: min(22rem, calc(100vw - 2 * ${EDGE}px));
      max-height: min(19rem, 52vh, var(--panel-space, 52vh));
      overflow: auto;
      overscroll-behavior: contain;
      overflow-wrap: anywhere;
      --panel-surface: light-dark(#fbfafd, #302f3a);
      border: 1px solid var(--divider);
      border-radius: .7rem;
      background: var(--panel-surface);
      box-shadow:
        0 .55rem 1.4rem rgb(14 11 34 / 20%),
        0 .1rem .3rem rgb(14 11 34 / 12%),
        inset 0 1px 0 rgb(255 255 255 / 40%);
      animation: panel-in 140ms cubic-bezier(.32, .72, 0, 1);
    }

    .panel[data-side="above"] { bottom: calc(100% + ${PANEL_GAP}px); --panel-entry-y: 3px; }
    .panel[data-side="below"] { top: calc(100% + ${PANEL_GAP}px); }
    .panel[hidden] { display: none; }
    .panel:focus-visible { outline: 2px solid light-dark(#5a3fa2, #c9b8ff); outline-offset: 2px; }

    @keyframes panel-in {
      from { opacity: 0; transform: translateY(var(--panel-entry-y, -3px)); }
    }

    .panel-header {
      position: sticky;
      inset-block-start: 0;
      z-index: 1;
      padding: .6rem .7rem .42rem;
      border-block-end: 1px solid var(--divider);
      background: var(--panel-surface);
    }

    .panel-content { padding: .42rem .7rem .65rem; }
    .panel-content > :first-child { margin-block-start: 0; }
    .panel-content > .panel-impact:first-child { padding-block-start: 0; border-block-start: 0; }
    .panel-note {
      margin: 0;
      padding: .6rem .7rem .65rem;
      color: var(--muted-text);
      font-weight: 500;
    }

    .panel-name {
      display: block;
      font-size: 12.5px;
      font-weight: 650;
      line-height: 1.35;
      letter-spacing: -.005em;
    }

    .panel-meta {
      display: block;
      margin-block-start: 2px;
      color: var(--muted-text);
      font-size: 10.5px;
      letter-spacing: .01em;
    }

    .panel-list {
      display: grid;
      gap: 4px;
      margin: 8px 0 0;
      padding: 0;
      list-style: none;
    }

    .panel-list li {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 10px;
    }

    .panel-cat {
      min-width: 0;
      overflow-wrap: anywhere;
    }

    .panel-tags {
      flex: none;
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }

    .panel-tag {
      padding: 0 5px;
      border-radius: 4px;
      background: light-dark(rgb(90 63 162 / 10%), rgb(201 184 255 / 16%));
      font-size: 9.5px;
      font-weight: 650;
      letter-spacing: .04em;
    }

    .panel-tag.is-quartile {
      background: light-dark(rgb(90 63 162 / 17%), rgb(201 184 255 / 26%));
      font-size: 10.5px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }

    .panel-impact {
      display: flex;
      align-items: baseline;
      gap: 5px;
      margin-block-start: 8px;
      padding-block-start: 7px;
      border-block-start: 1px solid var(--divider);
    }

    .panel-jif {
      font-size: 12.5px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }

    .panel-years {
      color: var(--muted-text);
      font-size: 10.5px;
      font-variant-numeric: tabular-nums;
    }

    @media (prefers-reduced-motion: reduce) {
      .callout { transition: opacity 120ms linear; transform: none; }
      .callout.is-visible { transform: none; }
      .panel { animation: none; }
    }

    @media (prefers-reduced-transparency: reduce) {
      .callout { --surface: light-dark(#fbfafd, #302f3a); }
      .bar, .callout::after {
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
      }
    }

    @media (prefers-contrast: more) {
      .callout { --surface: light-dark(#fff, #191920); }
      .bar { outline: 1px solid light-dark(#1c1b22, #f3f2f8); }
      .panel { --panel-surface: light-dark(#fff, #191920); }
    }
  `;

  const host = document.createElement("div");
  host.id = selectionRootId;
  host.style.cssText = [
    "all: initial !important",
    "position: fixed !important",
    "inset: 0 !important",
    "z-index: 2147483647 !important",
    "display: block !important",
    "pointer-events: none !important",
    "margin: 0 !important",
    "padding: 0 !important",
    "border: 0 !important",
    "background: none !important",
    "visibility: visible !important",
  ].join(";");

  const shadow = host.attachShadow({ mode: "open" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(CSS);
  shadow.adoptedStyleSheets = [sheet];

  const callout = document.createElement("div");
  callout.className = "callout";
  callout.hidden = true;
  callout.inert = true;
  const bar = document.createElement("div");
  bar.className = "bar";
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "划词操作");
  const feedback = document.createElement("span");
  feedback.className = "selection-feedback";
  feedback.setAttribute("role", "status");
  feedback.hidden = true;
  const panel = document.createElement("div");
  panel.className = "panel";
  panel.id = "journal-panel";
  panel.hidden = true;
  panel.tabIndex = -1;
  panel.setAttribute("role", "region");
  panel.setAttribute("aria-label", "期刊信息");
  panel.setAttribute("aria-live", "polite");
  callout.append(bar, feedback, panel);
  shadow.append(callout);

  let settings = api.normalize(null);
  let items = new Map();
  let renderedSignature = "";
  let selectedText = "";
  let selectedRange;
  let excerptSaving = false;
  let selectionText = "";
  let pointerActive = false;
  let showTimer = 0;
  let hideTimer = 0;
  let suppressUntil = 0;
  let journalToken = 0;
  let focusOrigin;
  let dismissedRange;

  document.documentElement.append(host);

  function isEditable(node) {
    const element = node instanceof Element ? node : node?.parentElement;
    return Boolean(element?.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])"));
  }

  function visibleRect(rect) {
    return rect && rect.width > 0 && rect.height > 0 ? rect : null;
  }

  function selectionBox(range) {
    // The union rectangle keeps the menu clear of the selected lines.
    const bounds = visibleRect(range.getBoundingClientRect());
    if (bounds) return bounds;
    const rects = range.getClientRects();
    for (let index = rects.length - 1; index >= 0; index -= 1) {
      const rect = visibleRect(rects[index]);
      if (rect) return rect;
    }
    return null;
  }

  function currentSelection() {
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
    const { anchorNode, focusNode } = selection;
    if (!anchorNode || !focusNode) return null;
    if (isEditable(anchorNode) || isEditable(focusNode)) return null;
    if (host.contains(anchorNode) || shadow.contains(anchorNode)) return null;
    const raw = selection.toString();
    const text = raw.replace(/\s+/gu, " ").trim();
    if (!text) return null;
    const range = selection.getRangeAt(0);
    if (dismissedRange?.startContainer === range.startContainer && dismissedRange.startOffset === range.startOffset
        && dismissedRange.endContainer === range.endContainer && dismissedRange.endOffset === range.endOffset) return null;
    dismissedRange = null;
    const rect = selectionBox(range);
    if (!rect || rect.bottom < 0 || rect.top > window.innerHeight) return null;
    return { text: text.slice(0, MAX_QUERY), raw, rect, range };
  }

  function renderButtons(list) {
    const signature = list.map(item => item.id + ":" + item.label + ":" + (item.template ?? "")).join("|");
    if (signature === renderedSignature) return;
    closePanel();
    renderedSignature = signature;
    items = new Map(list.map(item => [item.id, item]));
    bar.replaceChildren(...list.map(item => {
      const button = document.createElement("button");
      button.type = "button";
      button.tabIndex = -1;
      button.dataset.item = item.id;
      button.setAttribute("aria-label", item.id === "copy" ? "复制选中的文字"
        : item.id === "journal" ? "在本机目录查询选中文字对应的期刊"
        : item.id === "excerpt" ? "摘录选中的文字"
        : "用" + item.label + "搜索");
      if (item.id === "journal") {
        button.setAttribute("aria-expanded", "false");
        button.setAttribute("aria-controls", panel.id);
      }
      const text = document.createElement("span");
      text.textContent = item.label;
      button.append(text);
      return button;
    }));
  }

  function place(rect) {
    const width = callout.offsetWidth;
    const height = callout.offsetHeight;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const center = rect.left + rect.width / 2;
    const maxLeft = Math.max(EDGE, viewportWidth - width - EDGE);
    const left = Math.round(Math.min(Math.max(center - width / 2, EDGE), maxLeft));
    const above = rect.top - GAP - height >= EDGE;
    const wanted = above ? rect.top - GAP - height : rect.bottom + GAP;
    const top = Math.round(Math.min(Math.max(wanted, EDGE), Math.max(EDGE, viewportHeight - height - EDGE)));
    const pointerX = Math.min(Math.max(Math.round(center - left), 14), Math.max(width - 14, 14));

    callout.style.left = `${left}px`;
    callout.style.top = `${top}px`;
    callout.dataset.placement = above ? "above" : "below";
    callout.style.setProperty("--pointer-x", `${pointerX}px`);
    if (!panel.hidden) placePanel();
  }

  function journalButton() {
    return bar.querySelector('button[data-item="journal"]');
  }

  function placePanel() {
    const button = journalButton();
    const barTop = callout.offsetTop;
    const barLeft = callout.offsetLeft;
    const above = barTop - PANEL_GAP - EDGE;
    const below = window.innerHeight - barTop - callout.offsetHeight - PANEL_GAP - EDGE;
    const preferAbove = callout.dataset.placement === "above";
    const preferredSpace = preferAbove ? above : below;
    panel.style.removeProperty("--panel-space");
    const placeAbove = preferredSpace >= panel.offsetHeight ? preferAbove : above > below;
    const left = Math.min(Math.max(barLeft + button.offsetLeft, EDGE), window.innerWidth - panel.offsetWidth - EDGE);
    panel.dataset.side = placeAbove ? "above" : "below";
    panel.style.left = `${left - barLeft}px`;
    panel.style.setProperty("--panel-space", `${Math.max(0, placeAbove ? above : below)}px`);
  }

  function closePanel() {
    journalToken++;
    if (panel.hidden) return;
    panel.hidden = true;
    panel.replaceChildren();
    journalButton().setAttribute("aria-expanded", "false");
  }

  function showPanel(node) {
    panel.hidden = false;
    panel.replaceChildren(node);
    panel.scrollTop = 0;
    placePanel();
  }

  function panelNote(text) {
    const node = document.createElement("p");
    node.className = "panel-note";
    node.textContent = text;
    return node;
  }

  function journalRow(category, edition, quartile) {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.className = "panel-cat";
    name.textContent = category;
    const tags = document.createElement("span");
    tags.className = "panel-tags";
    for (const [className, text] of [["panel-tag", edition], ["panel-tag is-quartile", quartile]]) {
      if (!text) continue;
      const tag = document.createElement("span");
      tag.className = className;
      tag.textContent = text;
      tags.append(tag);
    }
    item.append(name, tags);
    return item;
  }

  function journalCard(result, text) {
    if (result?.hasData === false) return panelNote("请先在扩展设置中导入期刊数据。");
    if (result?.ambiguous) return panelNote("找到多个相近刊名，请选中完整刊名。");
    const journal = result?.journal;
    const impact = result?.impact;
    const core = result?.core;
    const custom = result?.custom;
    const approximate = result?.approximate;
    if (!journal && !impact && !core && !custom?.length) return panelNote("未在本机目录找到「" + text.slice(0, 60) + "」");
    const card = document.createDocumentFragment();
    const header = document.createElement("header");
    header.className = "panel-header";
    const content = document.createElement("div");
    content.className = "panel-content";
    card.append(header, content);
    const title = document.createElement("strong");
    title.className = "panel-name";
    title.textContent = journal?.name || core?.[0] || impact?.name || custom?.[0]?.journal[0] || text.slice(0, 60);
    header.append(title);
    if (approximate) {
      const evidence = document.createElement("span");
      evidence.className = "panel-meta";
      evidence.textContent = "近似匹配 · 请核对刊名";
      header.append(evidence);
    }
    if (journal?.subjects?.length) {
      const meta = document.createElement("span");
      meta.className = "panel-meta";
      meta.textContent = [result.year ? "JCR " + result.year + " 年数据" : "JCR 分区",
        approximate ? "" : CCJcr.evidenceLabels[journal.method]].filter(Boolean).join(" · ");
      header.append(meta);
      const list = document.createElement("ul");
      list.className = "panel-list";
      for (const [category, edition, quartile] of journal.subjects) list.append(journalRow(category, edition, quartile));
      content.append(list);
    }
    if (impact?.values?.length) {
      const row = document.createElement("div");
      row.className = "panel-impact";
      const value = document.createElement("span");
      value.className = "panel-jif";
      value.textContent = "JIF " + impact.values[0][1];
      const years = document.createElement("span");
      years.className = "panel-years";
      years.textContent = [impact.values[0][0] + " 年",
        ...impact.values.slice(1).map(([dataYear, factor]) => dataYear + " 年 " + factor)].join(" · ");
      row.append(value, years);
      content.append(row);
    }
    if (impact?.method && !approximate) {
      const evidence = document.createElement("span");
      evidence.className = "panel-meta";
      evidence.textContent = CCJcr.evidenceLabels[impact.method] ?? "";
      (journal?.subjects?.length ? content : header).append(evidence);
    }
    if (core) {
      const list = document.createElement("ul");
      list.className = "panel-list";
      for (const type of core[1]) list.append(journalRow(CCCnkiCore.directories[type].label, result.coreVersions?.[type], ""));
      content.append(list);
      if (!approximate) {
        const evidence = document.createElement("span");
        evidence.className = "panel-meta";
        evidence.textContent = CCJcr.evidenceLabels[core[2]] ?? "";
        (journal?.subjects?.length || impact?.method ? content : header).append(evidence);
      }
    }
    for (const entry of custom ?? []) {
      const label = document.createElement("span");
      label.className = "panel-meta";
      label.textContent = [entry.name, approximate ? "" : CCJcr.evidenceLabels[entry.method]].filter(Boolean).join(" · ");
      const list = document.createElement("ul");
      list.className = "panel-list";
      for (const [category, year, partition, factor] of entry.journal[2]) {
        const metric = [year, factor == null ? "" : "JIF " + factor].filter(Boolean).join(" · ");
        if (category || metric || partition) list.append(journalRow(category, metric, partition));
      }
      content.append(label);
      if (list.childElementCount) content.append(list);
    }
    return card;
  }

  async function toggleJournal(button) {
    if (button.getAttribute("aria-expanded") === "true") {
      if (shadow.activeElement === panel) button.focus({ preventScroll: true });
      closePanel();
      return;
    }
    button.setAttribute("aria-expanded", "true");
    clearTimeout(hideTimer);
    const query = api.journalQuery(selectionText);
    if (!query) {
      showPanel(panelNote("未能识别期刊名，请重新选择"));
      return;
    }
    const text = selectionText;
    showPanel(panelNote("查询中…"));
    const token = ++journalToken;
    let result;
    try {
      result = await chrome.runtime.sendMessage({ type: "lookup-selected-journal", venue: query.venue, issn: query.issn });
    } catch {
      result = { error: true };
    }
    if (token !== journalToken) return;
    showPanel(result?.error ? panelNote("查询失败，请重试") : journalCard(result, text));
  }

  function show(info) {
    const list = api.menuItems(settings).filter(item => item.id === "excerpt" ? excerpts : settings.enabled);
    if (!list.length) {
      hide();
      return;
    }
    clearTimeout(hideTimer);
    if (info.text !== selectionText) closePanel();
    if (!selectedRange || info.range.compareBoundaryPoints(Range.START_TO_START, selectedRange) !== 0
        || info.range.compareBoundaryPoints(Range.END_TO_END, selectedRange) !== 0) feedback.hidden = true;
    selectionText = info.text;
    selectedText = info.raw;
    selectedRange = info.range.cloneRange();
    renderButtons(list);
    const visible = callout.classList.contains("is-visible");
    callout.hidden = false;
    callout.inert = false;
    // place() reads offsetWidth, which flushes the hidden starting style before
    // the reveal transition runs.
    place(info.rect);
    if (!visible) callout.classList.add("is-visible");
  }

  function hide() {
    clearTimeout(showTimer);
    if (callout.inert) return;
    const restoreFocus = shadow.activeElement && document.hasFocus();
    closePanel();
    feedback.hidden = true;
    selectedRange = null;
    callout.inert = true;
    if (restoreFocus) restorePageFocus();
    focusOrigin = null;
    callout.classList.remove("is-visible");
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (!callout.classList.contains("is-visible")) callout.hidden = true;
    }, HIDE_DURATION);
  }

  function schedule(delay = SHOW_DELAY) {
    clearTimeout(showTimer);
    showTimer = setTimeout(() => {
      if (Date.now() < suppressUntil) {
        hide();
        return;
      }
      const info = currentSelection();
      if (info) show(info);
      else hide();
    }, delay);
  }

  function legacyCopy(text) {
    const selection = document.getSelection();
    const ranges = selection
      ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange())
      : [];
    const area = document.createElement("textarea");
    area.value = text;
    area.readOnly = true;
    area.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;margin:0;padding:0;border:0;opacity:0;pointer-events:none;";
    document.documentElement.append(area);
    area.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
    area.remove();
    if (selection && ranges.length) {
      selection.removeAllRanges();
      for (const range of ranges) selection.addRange(range);
    }
    return copied;
  }

  async function copyText(text) {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fall through to the selection-based copy below.
      }
    }
    return legacyCopy(text);
  }

  async function copySelection(button) {
    const text = selectedText;
    if (!text) return;
    suppressUntil = Date.now() + 900;
    const copied = await copyText(text);
    if (!bar.contains(button) || selectedText !== text || callout.inert) return;
    const label = button.querySelector("span");
    if (label) label.textContent = copied ? "已复制" : "复制失败";
    // The label changed, so rebuild the buttons the next time the menu opens.
    renderedSignature = "";
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hide, copied ? 700 : 1100);
  }

  async function saveExcerpt() {
    if (excerptSaving || !selectedRange || !excerpts) return;
    const range = selectedRange;
    const text = selectedText.trim();
    excerptSaving = true;
    feedback.hidden = true;
    const error = await excerpts.save(range, text);
    excerptSaving = false;
    if (callout.inert || !selectedRange
        || range.compareBoundaryPoints(Range.START_TO_START, selectedRange) !== 0
        || range.compareBoundaryPoints(Range.END_TO_END, selectedRange) !== 0) return;
    feedback.textContent = error || "已保存";
    feedback.hidden = false;
    if (!error) {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(hide, 900);
    }
  }

  bar.addEventListener("pointerdown", event => event.preventDefault());
  panel.addEventListener("pointerdown", event => event.preventDefault());
  bar.addEventListener("click", event => {
    const target = event.target instanceof Element ? event.target.closest("button[data-item]") : null;
    const item = target ? items.get(target.dataset.item) : null;
    if (!target || !item) return;
    if (item.id === "excerpt") {
      void saveExcerpt();
      return;
    }
    if (item.id === "copy") {
      void copySelection(target);
      return;
    }
    if (item.id === "journal") {
      void toggleJournal(target);
      return;
    }
    const text = selectionText;
    hide();
    if (text) window.open(api.urlFor(item, text), "_blank", "noopener,noreferrer");
  });

  function dismissSelection() {
    const selection = document.getSelection();
    if (selection?.rangeCount && !selection.isCollapsed) dismissedRange = selection.getRangeAt(0).cloneRange();
    hide();
  }

  function restorePageFocus() {
    if (!focusOrigin?.isConnected || typeof focusOrigin.focus !== "function") return;
    const needsTabIndex = focusOrigin.tabIndex < 0 && !focusOrigin.hasAttribute("tabindex");
    if (needsTabIndex) focusOrigin.tabIndex = -1;
    focusOrigin.focus({ preventScroll: true });
    if (needsTabIndex) focusOrigin.removeAttribute("tabindex");
  }

  document.addEventListener("pointerdown", event => {
    pointerActive = true;
    suppressUntil = 0;
    clearTimeout(showTimer);
    if (!event.composedPath().includes(host)) {
      dismissedRange = null;
      hide();
    }
  }, true);

  document.addEventListener("pointerup", event => {
    pointerActive = false;
    if (!event.composedPath().includes(host)) schedule(0);
  }, true);

  document.addEventListener("pointercancel", () => {
    pointerActive = false;
  }, true);

  document.addEventListener("selectionchange", () => {
    if (document.getSelection()?.isCollapsed) dismissedRange = null;
    if (!pointerActive && !shadow.activeElement) schedule();
  }, true);

  document.addEventListener("keydown", event => {
    if (callout.inert || event.defaultPrevented) return;
    const active = shadow.activeElement;
    if (event.key === "Escape") {
      if (active) {
        event.preventDefault();
        event.stopPropagation();
      }
      dismissSelection();
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Tab") {
      if (active) {
        if (active === panel && event.shiftKey) {
          event.preventDefault();
          journalButton().focus({ preventScroll: true });
        } else if (active === journalButton() && !panel.hidden && !event.shiftKey) {
          event.preventDefault();
          panel.focus({ preventScroll: true });
        } else {
          dismissSelection();
        }
      } else if (!event.shiftKey && currentSelection()) {
        const focusNode = document.getSelection().focusNode;
        const pageFocus = document.activeElement;
        focusOrigin = pageFocus && pageFocus !== document.body && pageFocus !== document.documentElement
          ? pageFocus : focusNode instanceof Element ? focusNode : focusNode?.parentElement;
        event.preventDefault();
        bar.firstElementChild.focus({ preventScroll: true });
      }
      return;
    }
    if (!active || !bar.contains(active)) return;
    const buttons = Array.from(bar.children);
    const index = buttons.indexOf(active);
    const offsets = { ArrowLeft: -1, ArrowRight: 1 };
    let next;
    if (event.key === "Home") next = buttons[0];
    else if (event.key === "End") next = buttons.at(-1);
    else if (Object.hasOwn(offsets, event.key)) next = buttons[(index + offsets[event.key] + buttons.length) % buttons.length];
    if (next) {
      event.preventDefault();
      event.stopPropagation();
      next.focus({ preventScroll: true });
    }
  }, true);

  document.addEventListener("scroll", hide, true);
  window.addEventListener("resize", hide);
  window.addEventListener("blur", hide);

  excerpts?.connect();
  api.load().then(value => {
    settings = value;
    if (!pointerActive && document.getSelection()?.isCollapsed === false) schedule();
  }).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[api.storageKey]) return;
    settings = api.normalize(changes[api.storageKey].newValue);
    if (!pointerActive && (!callout.inert || document.getSelection()?.isCollapsed === false)) schedule(0);
  });
})();
