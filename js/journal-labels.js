(() => {
  "use strict";

  const badgeSelector = ".cc-journal-labels";
  const sourceQuestionSelector = ".cc-scholar-source-question";
  const decorationSelector = badgeSelector + ", " + sourceQuestionSelector;
  const labels = new WeakMap();
  const cache = new Map();
  const crossrefAttempts = new Map();
  const enabled = {};
  let customLabelOverrides;
  const siteLabels = new Map();
  let sitePreferencesReady = false;
  const isCnki = location.hostname === "cnki.net" || location.hostname.endsWith(".cnki.net");
  const isWos = location.hostname === "webofscience.com" || location.hostname.endsWith(".webofscience.com")
    || location.hostname === "webofscience.clarivate.cn";
  const isScholarResults = location.hostname === "scholar.google.com"
    && /^(?:\/scholar$|\/scholar_labs(?:\/|$))/u.test(location.pathname);
  let year;
  let mirrorSite;
  let coreVersions;
  let timer;
  let revision = 0;
  let running = false;
  let pending = false;
  let crossrefPending = 0;
  let crossrefEnabled;
  let crossrefPreferenceChanged = false;

  const defaults = { ccKeywordsOn: false, ccCorrectionsOn: true, ccKeywords: "", ccCorrections: {} };
  const prefs = { ...defaults };
  const keywordsSelector = [
    ".gs_rt", ".gs_rs", ".gsc_a_at", "article h3", "article h2", "article [role=heading]",
    ".docsum-title", ".full-view-snippet", "#abstract .abstract-content", ".heading-title",
    "[data-ta=summary-record-title-link]", "app-record .abstract", "app-full-record-title", "app-full-record-abstract",
    "td.name a.fz14", "td.name .fz14", ".brief h1", "#ChDivSummary", ".wx-tit h1", "#abstract_text",
    "h1.article-title", ".article-header__title", "h1.c-article-title", "h1 .title-text", ".abstract.author",
    "#Abs1-content", ".abstractSection", ".hlFld-Abstract", ".hlFld-Title", "[data-testid=abstract]"
  ].join(",");
  function highlightKeywords() {
    if (!globalThis.CSS?.highlights || !globalThis.Highlight) return;
    CSS.highlights.delete("cc-scholar-keywords");
    if (!prefs.ccKeywordsOn) return;
    const words = [...new Set(prefs.ccKeywords.split(/[,，;；\n]/u).map(s => s.trim()).filter(Boolean))];
    if (!words.length) return;
    const pattern = words.sort((a,b) => b.length - a.length)
      .map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")).join("|");
    const expression = new RegExp(pattern, "giu");
    const highlight = new Highlight();
    for (const root of document.querySelectorAll(keywordsSelector)) {
      if (root.parentElement?.closest(keywordsSelector) || root.isContentEditable) continue;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const parts = [];
      let text = "";
      for (let node; (node = walker.nextNode());) {
        if (!node.length || node.parentElement.closest("script,style,button,textarea,.cc-journal-labels")) continue;
        parts.push({ node, start: text.length });
        text += node.data;
      }
      let index = 0;
      for (const hit of text.matchAll(expression)) {
        const end = hit.index + hit[0].length;
        while (parts[index + 1]?.start <= hit.index) index++;
        const first = parts[index];
        while (parts[index + 1]?.start < end) index++;
        const range = new Range();
        range.setStart(first.node, hit.index - first.start);
        range.setEnd(parts[index].node, end - parts[index].start);
        highlight.add(range);
      }
    }
    if (highlight.size) CSS.highlights.set("cc-scholar-keywords", highlight);
  }

  let customRule;
  let ruleChanged = false;
  function updateRule(value) {
    customRule = CCSitePage.siteRule(CCSitePage.normalizeSettings(value), location);
    schedule();
  }
  if (globalThis.CCSitePage?.storageKey) {
    const key = CCSitePage.storageKey;
    void chrome.storage.local.get(key).then(values => {
      if (!ruleChanged) updateRule(values[key]);
    });
  }

  const fallbackIds = new WeakMap();
  function findLines() {
    const lines = CCJournalSources.findBylines(customRule);
    if (isScholarResults) for (const [line, candidate] of lines) {
      if (candidate.paper || !CCJcr.truncation(candidate.venue)) continue;
      const root = line.closest(".gs_ri, article, [role=article], .gs_r");
      const heading = root?.querySelector(".gs_rt, h3, h2, [role=heading]");
      const title = CCJcr.clean(heading?.textContent);
      const author = CCJcr.clean(line.textContent).split(/\s[-‐‑–—−]\s/u)[0];
      if (title && author) fallbackIds.set(candidate, JSON.stringify([title, author, candidate.venue]));
    }
    return lines;
  }

  function paperId(candidate) {
    const paper = candidate.paper;
    if (paper?.doi) return JSON.stringify([paper.doi.toLowerCase()]);
    if (paper?.title) return JSON.stringify([paper.title, paper.author, String(paper.year)]);
    return fallbackIds.get(candidate) || "";
  }

  function correction(candidate) {
    return isScholarResults && prefs.ccCorrectionsOn && prefs.ccCorrections[paperId(candidate)];
  }

  function editSource(trigger, id, previous) {
    const form = document.createElement("form");
    form.className = "cc-source-form";
    const input = document.createElement("input");
    input.required = true;
    input.maxLength = 256;
    input.value = previous || "";
    input.placeholder = "输入完整期刊名称";
    input.setAttribute("aria-label", input.placeholder);
    const save = document.createElement("button");
    save.textContent = "保存并重新匹配";
    const message = document.createElement("span");
    form.append("修正本篇论文的期刊来源", input, save, message);
    async function apply(name) {
      try {
        const { ccCorrections } = await chrome.storage.local.get({ ccCorrections: {} });
        if (name) ccCorrections[id] = name;
        else delete ccCorrections[id];
        await chrome.storage.local.set({ ccCorrections });
        closeBubble();
      } catch { message.textContent = "保存失败，请重试"; }
    }
    form.onsubmit = event => {
      event.preventDefault();
      const name = CCJcr.clean(input.value);
      if (!CCJcr.journalKey(name) || CCJcr.truncation(name)) message.textContent = "请填写未截断的完整刊名";
      else void apply(name);
    };
    if (previous) {
      const reset = document.createElement("button");
      reset.type = "button";
      reset.textContent = "恢复自动识别";
      reset.onclick = () => apply("");
      form.append(reset);
    }
    showBubble(trigger, form, { label: "修正期刊来源" });
    input.focus({ preventScroll: true });
  }

  function action(text, title, run) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cc-discovery-action";
    button.textContent = text;
    button.title = title;
    button.setAttribute("aria-label", title);
    button.onclick = event => { event.stopPropagation(); run(button); };
    return button;
  }

  function candidateKey(candidate) {
    const { venue, issn, issns, hint, paper } = candidate;
    return JSON.stringify([venue, issn, issns, hint ?? "", paper, fallbackIds.get(candidate), correction(candidate)]);
  }

  function visibleCustomLabels(match) {
    if (!match?.custom || !customLabelOverrides || enabled.custom === undefined) return [];
    return match.custom.filter(entry => CCJournalPreferences.customLabelEnabled(customLabelOverrides, entry.id, enabled.custom));
  }

  function enrichFromCrossref(key, candidate, match, current, truncated) {
    if (!crossrefEnabled || !candidate.paper || !match || crossrefAttempts.has(key) || crossrefPending >= 2) return;
    const customEnabled = enabled.custom === true || Object.values(customLabelOverrides ?? {}).includes(true);
    if (!truncated && (match.jcr || match.impact || visibleCustomLabels(match).length
      || (enabled.jcr !== true && enabled.jif !== true && !customEnabled))) return;
    crossrefAttempts.set(key, "pending");
    crossrefPending++;
    void chrome.runtime.sendMessage({ type: "lookup-scholar-journal", paper: candidate.paper, truncated })
      .then(response => {
        if (current === revision && cache.has(key) && response?.match) cache.set(key, response.match);
      }).catch(() => {}).finally(() => {
        if (current === revision && cache.has(key)) crossrefAttempts.set(key, "finished");
        crossrefPending--;
        schedule();
      });
  }

  function fullJournalName(key, candidate, match) {
    if (match?.journalName) return match.journalName;
    if (candidate.paper && crossrefEnabled !== false && crossrefAttempts.get(key) !== "finished") return undefined;
    const names = [match?.jcr?.[0], match?.impact?.name, ...(match?.custom ?? []).map(entry => entry.journal[0])];
    const local = names.find(Boolean);
    if (local && names.every(name => !name || CCJcr.journalKey(name) === CCJcr.journalKey(local))) return local;
    return candidate.bookSource ? undefined : null;
  }


  let activeBubble;

  function closeBubble() {
    if (!activeBubble) return;
    const current = activeBubble;
    activeBubble = undefined;
    current.node.remove();
    current.trigger.removeAttribute("data-bubble-open");
    current.trigger.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outsideBubble, true);
    window.removeEventListener("blur", onBubbleWindowBlur);
    window.removeEventListener("keydown", onBubbleKey, true);
    window.removeEventListener("scroll", closeBubble, true);
    current.onClose?.();
  }

  function outsideBubble(event) {
    if (!activeBubble) return;
    if (activeBubble.node.contains(event.target) || activeBubble.trigger.contains(event.target)) return;
    closeBubble();
  }

  function onBubbleWindowBlur() {
    // Embedded PDF viewers receive pointer events in their own document.
    const current = activeBubble;
    setTimeout(() => {
      if (current === activeBubble && document.activeElement?.matches("iframe, embed, object")) {
        closeBubble();
      }
    }, 0);
  }

  function onBubbleKey(event) {
    if (event.key !== "Escape") return;
    const trigger = activeBubble?.trigger;
    closeBubble();
    trigger?.focus();
  }

  function showBubble(trigger, content, { label = "", onClose } = {}) {
    closeBubble();
    const node = document.createElement("div");
    node.className = "cc-label-bubble";
    node.setAttribute("role", "dialog");
    if (label) node.setAttribute("aria-label", label);
    node.append(content);
    const parentPopover = trigger.closest(":popover-open");
    if (parentPopover) {
      node.popover = "manual";
      parentPopover.append(node);
      node.showPopover();
    } else document.body.append(node);
    const anchor = trigger.getBoundingClientRect();
    const size = node.getBoundingClientRect();
    const gap = 6;
    const left = Math.min(Math.max(8, anchor.left), Math.max(8, innerWidth - size.width - 8));
    let top = anchor.bottom + gap;
    if (top + size.height > innerHeight - 8 && anchor.top - gap - size.height >= 8) {
      top = anchor.top - gap - size.height;
    }
    node.style.left = Math.round(left) + "px";
    node.style.top = Math.round(Math.max(8, Math.min(top, innerHeight - size.height - 8))) + "px";
    trigger.setAttribute("data-bubble-open", "true");
    trigger.setAttribute("aria-expanded", "true");
    activeBubble = { node, trigger, onClose };
    document.addEventListener("pointerdown", outsideBubble, true);
    window.addEventListener("blur", onBubbleWindowBlur);
    window.addEventListener("keydown", onBubbleKey, true);
    window.addEventListener("scroll", closeBubble, true);
    return closeBubble;
  }

  function attachBubble(trigger, open) {
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-expanded", "false");
    trigger.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      if (activeBubble?.trigger === trigger) closeBubble();
      else open();
    });
    return closeBubble;
  }

  function closeBubbleWithin(node) {
    if (activeBubble && node.contains(activeBubble.trigger)) closeBubble();
  }

  function addEvidence(card, method) {
    const label = CCJcr.evidenceLabels[method];
    if (!label) return;
    const evidence = document.createElement("span");
    evidence.className = "cc-jcr-year";
    evidence.textContent = label;
    card.append(" ", evidence);
  }

  function badge(journal, custom = false, method) {
    const [name, , subjects] = journal;
    const details = document.createElement("details");
    details.className = "cc-jcr-badge";
    const summary = document.createElement("summary");
    const body = document.createElement("div");
    body.className = "cc-jcr-details";
    body.hidden = true;
    const card = document.createElement("div");
    card.className = "cc-jcr-card";
    body.append(card);
    if (custom) {
      const colors = new Set(subjects.map(([, , , , color]) => CCJcr.customLabelColor(color)).filter(Boolean));
      const tint = colors.size === 1 ? colors.values().next().value : "";
      for (const node of [details, body]) {
        node.classList.add("cc-custom-metrics");
        // WoS keeps every label on the JCR palette so the pills look uniform;
        // per-journal colors still show on the detail rows inside the bubble.
        if (!tint || isWos) continue;
        node.classList.add("cc-custom-metrics--tinted");
        node.style.setProperty("--cc-custom-color", tint);
      }
      const partitions = [...new Set(subjects.map(([, , partition]) => partition).filter(Boolean))];
      const factors = [...new Set(subjects.map(([, , , impact]) => impact).filter(impact => impact != null))];
      summary.textContent = [typeof custom === "string" ? custom : "自定义",
        partitions.length > 2 ? "分区" : partitions.join(" / "),
        factors.length === 1 ? "JIF " + factors[0] : factors.length ? "JIF" : ""].filter(Boolean).join(" · ");
    } else {
      summary.textContent = ["JCR", ...CCJcr.editionGroups(subjects)].join(" · ");
    }
    const title = document.createElement("strong");
    title.textContent = name;
    const list = document.createElement("ul");
    for (const [category, edition, quartile, impact, rawColor] of subjects) {
      const item = document.createElement("li");
      if (custom) {
        const color = CCJcr.customLabelColor(rawColor);
        item.textContent = [category, edition, quartile, impact == null ? "" : "JIF " + impact].filter(Boolean).join(" · ") || (color ? "标签颜色" : "");
        if (color) {
          item.className = "cc-custom-metric-color";
          item.style.setProperty("--cc-custom-color", color);
        }
        list.append(item);
        continue;
      }
      item.className = "cc-jcr-metric";
      const label = document.createElement("span");
      label.className = "cc-jcr-metric-label";
      label.textContent = category;
      const tags = document.createElement("span");
      tags.className = "cc-jcr-metric-tags";
      for (const [className, text] of [["cc-jcr-metric-edition", edition], ["cc-jcr-metric-quartile", quartile]]) {
        if (!text) continue;
        const tag = document.createElement("span");
        tag.className = className;
        tag.textContent = text;
        // Explicit whitespace keeps "EDUCATION & …" / "SSCI" / "Q1" apart even
        // where the stylesheet's flex gaps are not applied (e.g. a host page or
        // a stale injected stylesheet); flex layout drops these text nodes.
        if (tags.childElementCount) tags.append(" ");
        tags.append(tag);
      }
      item.append(label, " ", tags);
      list.append(item);
    }
    card.append(title);
    if (!custom && year) {
      const meta = document.createElement("span");
      meta.className = "cc-jcr-year";
      meta.textContent = "JCR " + year + " 年数据";
      card.append(" ", meta);
    }
    addEvidence(card, method);
    if (list.childElementCount) card.append(" ", list);
    details.append(summary, body);
    attachBubble(summary, () => {
      body.hidden = false;
      showBubble(summary, body, {
        label: summary.textContent,
        onClose: () => {
          body.hidden = true;
          details.append(body);
        },
      });
    });
    return details;
  }

  function coreDetails(name, label, version, method) {
    const body = document.createElement("div");
    body.className = "cc-jcr-details cc-core-details";
    const card = document.createElement("div");
    card.className = "cc-jcr-card";
    const title = document.createElement("strong");
    title.textContent = name;
    card.append(title);
    const metaText = [label, version].filter(Boolean).join(" · ");
    if (metaText) {
      const meta = document.createElement("span");
      meta.className = "cc-jcr-year";
      meta.textContent = metaText;
      card.append(" ", meta);
    }
    addEvidence(card, method);
    body.append(card);
    return body;
  }

  function coreBadges([name, types, method]) {
    return types.map(type => {
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "cc-core-badge";
      const label = CCCnkiCore.directories[type].label;
      const version = coreVersions?.[type];
      pill.textContent = label;
      pill.title = [name, label, version].filter(Boolean).join(" · ");
      attachBubble(pill, () => showBubble(pill, coreDetails(name, label, version, method), { label: pill.title }));
      return pill;
    });
  }

  function impactBadge({ name, values, method }) {
    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = "cc-jif-badge";
    pill.textContent = "JIF " + values[0][1];
    pill.title = values[0][0] + " 年 · Journal Citation Reports（Clarivate）";
    attachBubble(pill, () => {
      const body = document.createElement("div");
      body.className = "cc-jcr-details";
      const card = document.createElement("div");
      card.className = "cc-jcr-card";
      const title = document.createElement("strong");
      title.textContent = name;
      const list = document.createElement("ul");
      for (const [dataYear, value] of values) {
        const item = document.createElement("li");
        item.textContent = dataYear + " 年 JIF " + value;
        list.append(item);
      }
      const source = document.createElement("span");
      source.className = "cc-jcr-year";
      source.textContent = "Journal Citation Reports（Clarivate）";
      card.append(title);
      addEvidence(card, method);
      card.append(list, source);
      body.append(card);
      showBubble(pill, body, { label: pill.textContent });
    });
    return pill;
  }

  function updateSourceQuestion(line, unresolved, id) {
    const previous = line.querySelector(":scope > " + sourceQuestionSelector);
    if (previous && unresolved && previous.ccPaper === id && previous.ccEditable === prefs.ccCorrectionsOn) return;
    previous?.remove();
    if (!unresolved) return;

    const marker = document.createElement("span");
    marker.className = "cc-scholar-source-question";
    marker.title = "已读取此条结果，暂未确认完整来源名称。";
    marker.setAttribute("role", "img");
    marker.setAttribute("aria-label", "来源未识别，暂未确认完整来源名称。");
    marker.ccPaper = id;
    marker.ccEditable = prefs.ccCorrectionsOn;
    if (prefs.ccCorrectionsOn && id) {
      marker.tabIndex = 0;
      marker.title = "点击修正期刊来源";
      marker.setAttribute("role", "button");
      marker.setAttribute("aria-label", "来源未识别，点击修正期刊来源");
      marker.onclick = () => editSource(marker, id);
      marker.onkeydown = event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          marker.click();
        }
      };
    }
    line.append(marker);
  }

  function updateBadge(line, key, match, candidate, journalName) {
    const { inline, hideJcr, before } = candidate;
    const fixed = correction(candidate);
    const jcr = enabled.jcr !== false && year && !hideJcr && match?.jcr;
    const impact = enabled.jif !== false && !isWos && !hideJcr && match?.impact;
    const custom = visibleCustomLabels(match);
    const coreTypes = match?.core?.[1].filter(type => enabled[type] !== false) ?? [];
    const visible = JSON.stringify({ fixed, jcr: Boolean(jcr), impact: Boolean(impact), custom: custom.map(entry => entry.id), coreTypes, journalName });
    const previous = labels.get(line);
    if (previous?.key === key && previous.match === match && previous.inline === inline && previous.visible === visible
      && (before ? previous.node.nextElementSibling : previous.node.previousElementSibling) === line) return;
    if (previous) {
      closeBubbleWithin(previous.node);
      previous.node.remove();
      labels.delete(line);
    }
    if (journalName === undefined && !jcr && !impact && !custom.length && !coreTypes.length) return;
    const node = document.createElement("span");
    node.className = "cc-journal-labels";
    if (fixed) node.append(action("已纠正", "编辑或撤销纠正", button => editSource(button, paperId(candidate), fixed)));
    if (inline) node.classList.add("cc-journal-labels--inline");
    if (journalName !== undefined) {
      const pill = document.createElement("span");
      pill.className = "cc-journal-name";
      pill.textContent = journalName;
      node.append(pill);
    }
    if (coreTypes.length) node.append(...coreBadges([match.core[0], coreTypes, match.core[2]]));
    if (jcr) node.append(badge(jcr, false, match.jcrMethod));
    if (impact) node.append(impactBadge(impact));
    for (const entry of custom) node.append(badge(entry.journal, entry.name || "自定义", entry.method));
    if (before) line.before(node);
    else line.after(node);
    labels.set(line, { key, match, inline, visible, node });
  }

  if (globalThis.CCPdfReader?.isExtensionPage(location.href, CCPdfReader.viewerPath)) {
    async function pdfReference(line, venue) {
      const types = Object.keys(CCJournalPreferences.keys);
      const [match, preferences] = await Promise.all([
        chrome.runtime.sendMessage({ type: "lookup-pdf-journal", venue }).catch(() => null),
        chrome.storage.local.get([...Object.values(CCJournalPreferences.keys), CCJournalPreferences.customLabelsKey]),
      ]);
      if (!line.isConnected || !line.closest(":popover-open")) return;
      for (const type of types) enabled[type] = preferences[CCJournalPreferences.keys[type]] !== false;
      customLabelOverrides = preferences[CCJournalPreferences.customLabelsKey] ?? {};
      year = match?.year;
      coreVersions = match?.coreVersions;
      const { journal } = match ?? {};
      updateBadge(line, venue, { ...match,
        jcr: journal ? [journal.name, [], journal.subjects] : null,
        jcrMethod: journal?.method,
      }, {}, venue);
    }

    globalThis.CCJournalLabels = { pdfReference, closeWithin: closeBubbleWithin };
    return;
  }

  async function scan() {
    timer = undefined;
    if (running) {
      pending = true;
      return;
    }
    running = true;
    const mirrorPage = globalThis.CCMirrorPage;
    const page = mirrorPage?.current();
    const pageSite = page?.site;
    if (pageSite !== mirrorSite) {
      mirrorSite = pageSite;
      cache.clear();
      year = undefined;
      coreVersions = undefined;
    }
    const current = revision;
    try {
      highlightKeywords();
      const labelSite = mirrorPage ? page?.journalSite ?? pageSite : globalThis.CCSitePage?.journalSite(location);
      if (!sitePreferencesReady || siteLabels.get(labelSite) === false) {
        closeBubble();
        for (const old of document.querySelectorAll(decorationSelector)) old.remove();
        return;
      }
      const lines = findLines();
      // Drop labels that no longer belong to a line, and leftovers rendered by a
      // previous instance of this script (after an extension reload) whose text
      // would otherwise stay stale on the page.
      for (const old of document.querySelectorAll(badgeSelector)) {
        const previous = old.previousElementSibling;
        const next = old.nextElementSibling;
        const afterLine = lines.has(previous) && !lines.get(previous).before && labels.get(previous)?.node === old;
        const beforeLine = lines.get(next)?.before && labels.get(next)?.node === old;
        if (!afterLine && !beforeLine) {
          closeBubbleWithin(old);
          old.remove();
        }
      }
      for (const old of document.querySelectorAll(sourceQuestionSelector)) {
        if (!lines.has(old.parentElement)) old.remove();
      }
      const unresolved = new Map();
      for (const candidate of lines.values()) {
        const key = candidateKey(candidate);
        const fixed = correction(candidate);
        if (!cache.has(key)) unresolved.set(key, fixed ? { venue: fixed, issn: "" } : candidate);
      }
      const keys = [...unresolved.keys()];
      for (let start = 0; start < keys.length; start += 150) {
        const batch = keys.slice(start, start + 150);
        const response = await chrome.runtime.sendMessage({
          type: pageSite ? "lookup-mirror-journals" : "lookup-journals",
          site: pageSite,
          candidates: batch.map(key => unresolved.get(key)),
        });
        if (current !== revision || pageSite !== globalThis.CCMirrorPage?.current()?.site || !Array.isArray(response?.matches)) return;
        year = response.year;
        coreVersions = response.coreVersions;
        batch.forEach((key, i) => cache.set(key, response.matches[i]));
      }

      if (current !== revision) return;
      const latestLines = unresolved.size ? findLines() : lines;
      let found = false;
      for (const [line, candidate] of latestLines) {
        const key = candidateKey(candidate);
        const match = cache.get(key);
        found ||= Boolean(match?.jcr || match?.impact || match?.custom?.length);
        const truncated = isScholarResults && Boolean(CCJcr.truncation(candidate.venue));
        const fixed = correction(candidate);
        const journalName = fixed || ((truncated || (!candidate.venue && candidate.paper)) ? fullJournalName(key, candidate, match) : undefined);
        if (isScholarResults) updateSourceQuestion(line, journalName === null, paperId(candidate));
        updateBadge(line, key, match, candidate, journalName ?? undefined);
        if (!fixed) enrichFromCrossref(key, candidate, match, current, truncated);
      }
      if (page?.custom) mirrorPage.setJournalStatus(latestLines.size ? (found ? "matched" : "unmatched") : "unknown");
      // Bound the cache on long Labs sessions, without discarding the active results.
      if (cache.size > 1500) {
        const active = new Set([...latestLines.values()].map(candidateKey));
        for (const key of cache.keys()) {
          if (active.has(key)) continue;
          cache.delete(key);
          crossrefAttempts.delete(key);
        }
      }
    } catch {
      // Navigation and extension reload can end an in-flight lookup.
    } finally {
      running = false;
      if (pending) {
        pending = false;
        schedule();
      }
    }
  }

  function schedule() {
    if (timer === undefined) timer = setTimeout(scan, 90);
  }

  function ownDecoration(node) {
    const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    return Boolean(element?.closest(decorationSelector));
  }

  const changedPrefs = new Set();
  void chrome.storage.local.get(defaults).then(values => {
    for (const key in defaults) if (!changedPrefs.has(key)) prefs[key] = values[key];
    schedule();
  });

  const observer = new MutationObserver(changes => {
    if (changes.some(change => !ownDecoration(change.target) &&
      (change.type !== "childList" || [...change.addedNodes, ...change.removedNodes].some(node => !ownDecoration(node))))) {
      schedule();
    }
  });
  // WoS loads this script at document_start, before <html> always exists.
  observer.observe(document.documentElement ?? document, {
    childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ["class", "hidden", "aria-hidden", "data-issn", "data-venue", "data-journal-title", "data-source-type", "data-testid", "data-qa", "title", "href", "content"],
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;

    for (const key in defaults) if (changes[key]) {
      changedPrefs.add(key);
      prefs[key] = changes[key].newValue ?? defaults[key];
      if (key === "ccCorrectionsOn" || key === "ccCorrections") closeBubble();
      schedule();
    }
    const mirrorChanged = globalThis.CCSitePage && changes[CCSitePage.storageKey];
    if (mirrorChanged) {
      revision++;
      ruleChanged = true;
      updateRule(mirrorChanged.newValue);
    }
    const coreChanged = (isCnki || globalThis.CCMirrorPage) && CCCnkiCore.storageKeys.some(key => changes[key]);
    const crossrefChange = changes[CCJournalPreferences.crossrefKey];
    if (crossrefChange) {
      crossrefPreferenceChanged = true;
      crossrefEnabled = crossrefChange.newValue !== false;
    }
    if (!changes[CCJcr.storageKey] && !changes[CCJcr.customKey] && !changes[CCJcr.customListKey]
      && (isWos || !changes[CCJcr.jifStorageKey]) && !coreChanged && !crossrefChange && !(mirrorChanged && globalThis.CCMirrorPage)) return;
    revision++;
    cache.clear();
    crossrefAttempts.clear();
    year = undefined;
    coreVersions = undefined;
    closeBubble();
    for (const old of document.querySelectorAll(decorationSelector)) old.remove();
    schedule();
  });
  if (isScholarResults) {
    const crossrefKey = CCJournalPreferences.crossrefKey;
    void chrome.storage.local.get({ [crossrefKey]: true }).then(values => {
      if (!crossrefPreferenceChanged) crossrefEnabled = values[crossrefKey];
      schedule();
    }).catch(() => {
      if (!crossrefPreferenceChanged) crossrefEnabled = false;
      schedule();
    });
  }
  const types = isCnki || globalThis.CCMirrorPage ? Object.keys(CCJournalPreferences.keys) : isWos ? ["jcr", "custom"] : ["jcr", "jif", "custom"];
  void CCJournalPreferences.observe(types, (type, value) => {
    const changed = enabled[type] !== value;
    enabled[type] = value;
    if (changed) schedule();
  }).catch(() => {});
  void CCJournalPreferences.observeCustomLabels(overrides => {
    customLabelOverrides = overrides;
    schedule();
  }).catch(() => {});
  const siteIds = globalThis.CCMirrorPage ? Object.keys(CCSitePage.journalSites)
    : location.hostname === "scholar.google.com" ? ["scholar", "labs"]
      : [globalThis.CCSitePage?.journalSite(location)].filter(Boolean);
  if (siteIds.length) {
    void CCJournalPreferences.observeSites(siteIds, (site, value) => {
      if (siteLabels.get(site) === value) return;
      siteLabels.set(site, value);
      revision++;
      schedule();
    }).catch(() => {}).finally(() => {
      sitePreferencesReady = true;
      schedule();
    });
  } else sitePreferencesReady = true;
  window.addEventListener("popstate", schedule);
  window.navigation?.addEventListener("navigatesuccess", schedule);
  schedule();
})();
