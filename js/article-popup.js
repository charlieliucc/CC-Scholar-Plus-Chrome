"use strict";

globalThis.CCArticlePopup = (() => {
  const id = value => document.getElementById(value);
  const card = id("article-card");
  const title = id("article-title");
  const titleToggle = id("article-title-toggle");
  const journalMetric = id("journal-metric");
  const articleMetric = id("article-metric");
  const articleSummary = id("article-summary");
  const articleMetricToggle = articleMetric.querySelector("summary");
  const crossrefFeedback = id("crossref-feedback");
  const crossrefStatus = id("crossref-status");
  const crossrefRetry = id("crossref-retry");
  const readingButton = id("article-read-later");
  const purpose = id("article-purpose");
  const form = id("article-purpose-form");
  const numberFormat = new Intl.NumberFormat("zh-CN");
  let current;
  let readingEntry;
  let addedKey;
  let mirror = "";
  let sciHubEnabled = true;

  function external(text, address) {
    const link = CCArticleLinks.createLink("", text, text + "（在新标签页打开）");
    link.href = address;
    return link;
  }

  function setStatus(text = "", error = false) {
    const status = id("article-status");
    status.textContent = text;
    status.hidden = !text;
    status.toggleAttribute("data-error", error);
  }

  function titleDisclosure() {
    const expanded = title.classList.contains("is-expanded");
    titleToggle.hidden = card.hidden || (!expanded && title.scrollHeight <= title.clientHeight + 1);
    titleToggle.setAttribute("aria-expanded", String(expanded));
    titleToggle.textContent = expanded ? "收起完整标题" : "显示完整标题";
  }

  function showSciHub() {
    const link = id("article-scihub");
    const href = sciHubEnabled && current?.paper.doi
      ? CCArticleLinks.destination(current.paper.doi, mirror || CCArticleLinks.defaultMirror) : "";
    link.hidden = !href;
    if (href) link.href = href;
    else link.removeAttribute("href");
  }

  function metricRows(rows) {
    const list = document.createElement("dl");
    for (const [label, value] of rows) {
      const row = document.createElement("div");
      const term = document.createElement("dt");
      const description = document.createElement("dd");
      term.textContent = label;
      description.textContent = value;
      row.append(term, description);
      list.append(row);
    }
    return list;
  }

  function journalMetrics(data) {
    const rows = [];
    const highlights = [];
    if (data?.journal?.subjects?.length) {
      const groups = CCJcr.editionGroups(data.journal.subjects);
      if (groups.length) highlights.push("JCR " + groups.join(" · "));
      for (const [category, edition, quartile] of data.journal.subjects) {
        rows.push([category || "JCR 分区", [edition, quartile].filter(Boolean).join(" · ")]);
      }
      if (data.year) rows.push(["JCR 数据年份", String(data.year)]);
      const method = CCJcr.evidenceLabels[data.journal.method];
      if (method && !data.approximate) rows.push(["匹配依据", method]);
    }
    if (data?.impact?.values?.length) {
      const [[year, factor]] = data.impact.values;
      highlights.push(`JIF ${factor}（${year}）`);
      for (const [valueYear, value] of data.impact.values) rows.push([`${valueYear} 年 JIF`, String(value)]);
    }
    if (data?.core?.length) {
      const coreLabels = { "cssci-source": "CSSCI 来源", "cssci-extended": "CSSCI 扩展", "pku": "北大核心" };
      for (const type of data.core[1]) {
        if (!coreLabels[type]) continue;
        highlights.push(coreLabels[type]);
        rows.push([coreLabels[type], data.coreVersions?.[type] || "已收录"]);
      }
    }
    for (const directory of data?.custom ?? []) {
      if (!highlights.length) highlights.push(directory.name);
      const previousCount = rows.length;
      for (const [category, year, partition, factor] of directory.journal[2]) {
        const value = [year, partition, factor == null ? "" : "JIF " + factor].filter(Boolean).join(" · ");
        if (category || value) rows.push([[directory.name, category].filter(Boolean).join(" · "), value || "已收录"]);
      }
      if (rows.length === previousCount) rows.push([directory.name, "已收录"]);
    }
    return { highlights, details: metricRows(rows) };
  }

  function showJournal(data) {
    const summary = id("journal-summary");
    const detail = id("journal-detail");
    const { highlights, details } = journalMetrics(data);
    summary.textContent = highlights.slice(0, 3).join(" · ") || (data ? "本机目录未匹配" : "暂时无法读取本机目录");
    detail.replaceChildren(details, external(details.childElementCount ? "期刊数据设置 ↗" : "打开期刊数据设置 ↗",
      chrome.runtime.getURL("setting.html#journals")));
  }

  function showMetrics({ metrics, crossref }) {
    const rows = metrics?.rows ?? [];
    const showCrossref = Boolean(crossref && !metrics?.hasCitations);
    const counted = showCrossref && Number.isSafeInteger(crossref.count) && crossref.count >= 0;
    const citation = rows.find(row => ["citations", "crossref", "wos", "scopus", "dimensions"].includes(row.key))
      ?? (counted ? { label: "Crossref 被引", value: crossref.count } : undefined);
    const highlights = [...new Set([rows[0], citation, ...rows].filter(Boolean))].slice(0, 2);
    const citationStatus = counted ? numberFormat.format(crossref.count)
      : crossref?.loading ? "正在查询…" : crossref?.unavailable ? "暂时无法查询" : "未找到被引数据";
    articleMetric.hidden = !showCrossref && !rows.length && !metrics?.canOpen;
    const fallbackSummary = counted ? "Crossref 被引 " + citationStatus
      : crossref?.loading ? "正在查询 Crossref…" : citationStatus;
    articleSummary.textContent = highlights.length
      ? highlights.map(item => item.label + " " + numberFormat.format(item.value)).join(" · ")
      : showCrossref ? fallbackSummary : metrics?.source === "SAGE" ? "Metrics and citations" : "出版社提供指标详情";
    const values = rows.map(item => [item.label, numberFormat.format(item.value)]);
    if (metrics?.source && rows.length) values.push(["网页指标来源", metrics.source]);
    id("article-metric-detail").replaceChildren(metricRows(values));
    crossrefFeedback.hidden = !showCrossref;
    crossrefRetry.hidden = !showCrossref || !crossref?.unavailable;
    crossrefStatus.textContent = showCrossref ? citationStatus : "";
    const url = CCReadingStore.webUrl(metrics?.href);
    const link = id("publisher-metrics-link");
    link.hidden = !url;
    if (url) link.href = url;
    else link.removeAttribute("href");
    const open = id("publisher-metrics-open");
    open.hidden = Boolean(url) || !metrics?.canOpen;
    open.textContent = metrics?.source === "SAGE" ? "打开 Metrics and citations" : "查看出版社指标";
  }

  async function loadReading(article) {
    try {
      const entries = await CCReadingStore.list();
      if (current !== article) return;
      readingEntry = CCReadingStore.find(entries, article.paper);
      readingButton.textContent = readingEntry ? "已在阅读列表" : "稍后阅读";
    } catch {
      if (current === article) setStatus("暂时无法读取阅读列表。", true);
    }
  }

  async function lookupCitations(article) {
    const { paper, tabId, original } = article;
    article.crossref = { loading: true };
    showMetrics(article);
    const result = await chrome.runtime.sendMessage({ type: "article-citations", tabId, url: paper.url,
      doi: paper.doi, title: paper.title, original: original || "" }).catch(() => null);
    if (current !== article) return;
    if (result?.metrics && !article.metrics?.hasCitations) article.metrics = result.metrics;
    article.crossref = result ?? { unavailable: true };
    showMetrics(article);
  }

  async function enrich(article) {
    const { paper } = article;
    const journal = chrome.runtime.sendMessage({ type: "lookup-article-journal", venue: paper.venue, issns: paper.issns })
      .catch(() => null).then(result => { if (current === article) showJournal(result); });
    if (!article.metrics?.hasCitations && (paper.doi || (paper.authors[0] && paper.year))) {
      void lookupCitations(article);
    }
    await Promise.all([journal, loadReading(article)]);
  }

  crossrefRetry.addEventListener("click", () => {
    if (!current?.crossref?.unavailable) return;
    articleMetricToggle.focus({ preventScroll: true });
    void lookupCitations(current);
  });

  function render(paper, tabId, original) {
    if (current?.tabId === tabId && current?.paper.url === paper?.url && current?.paper.title === paper?.title) return;
    card.hidden = !paper;
    current = paper ? { paper, tabId, original, metrics: paper.metrics } : undefined;
    readingEntry = undefined;
    addedKey = undefined;
    if (!paper) return;
    id("wos-handoff").hidden = true;
    id("article-reading-purpose").hidden = true;
    id("article-reading-undo").hidden = true;
    readingButton.textContent = "稍后阅读";
    setStatus();
    title.textContent = paper.title;
    title.classList.remove("is-expanded");
    titleDisclosure();
    const byline = [CCReadingStore.authorByline(paper.authors), paper.year].filter(Boolean);
    id("article-byline").textContent = byline.join(" · ") + (byline.length && paper.venue ? " · " : "");
    const venue = id("article-venue");
    const journalUrl = CCReadingStore.webUrl(paper.journalUrl);
    venue.replaceChildren(journalUrl ? external(paper.venue + " ↗", journalUrl) : paper.venue);
    const query = '"' + paper.title.replace(/["“”]/g, " ").replace(/\s+/gu, " ").trim() + '"';
    id("article-scholar").href = "https://scholar.google.com/scholar?" + new URLSearchParams({ q: query });
    id("wos-query").value = "TI=" + query;
    showSciHub();
    journalMetric.open = false;
    articleMetric.open = false;
    id("journal-summary").textContent = "正在读取…";
    id("journal-detail").replaceChildren();
    id("article-metric-status").hidden = true;
    showMetrics(current);
    void enrich(current);
  }

  titleToggle.addEventListener("click", () => {
    title.classList.toggle("is-expanded");
    titleDisclosure();
  });
  window.addEventListener("resize", titleDisclosure);

  id("article-wos").addEventListener("click", async event => {
    const article = current;
    if (!article) return;
    const button = event.currentTarget;
    const expression = id("wos-query");
    if (article.paper.doi) {
      button.disabled = true;
      const opened = await chrome.runtime.sendMessage({
        type: "article-wos-open",
        doi: article.paper.doi,
        query: expression.value,
      }).catch(() => false);
      button.disabled = false;
      if (current !== article || opened) return;
    }
    id("wos-handoff").hidden = false;
    expression.focus();
    expression.select();
  });

  id("publisher-metrics-open").addEventListener("click", async event => {
    if (!current) return;
    const article = current;
    const button = event.currentTarget;
    const status = id("article-metric-status");
    button.disabled = true;
    status.textContent = "正在读取出版社指标…";
    status.hidden = false;
    const result = await CCArticleTab.nativeMetrics(article.tabId, article.paper.url, article.original).catch(() => null);
    button.disabled = false;
    if (current !== article) return;
    if (result?.rows.length || result?.href) {
      article.metrics = result;
      showMetrics(article);
      status.hidden = true;
    } else status.textContent = result ? "请在出版社页面查看已打开的指标面板。" : "暂时无法读取，请在出版社页面查看。";
  });

  id("article-copy").addEventListener("click", async () => {
    const article = current;
    if (!article) return;
    const { authors, title, venue, year, doi } = article.paper;
    const citation = [authors.join(", "), title, venue, year, doi && "https://doi.org/" + doi].filter(Boolean).join(" · ");
    try {
      await navigator.clipboard.writeText(citation);
      if (current === article) setStatus("已复制文献信息。");
    } catch {
      if (current === article) setStatus("复制失败，请重试。", true);
    }
  });

  readingButton.addEventListener("click", async () => {
    if (!current) return;
    if (readingEntry) {
      void chrome.tabs.create({ url: chrome.runtime.getURL("reading.html") });
      return;
    }
    const article = current;
    readingButton.disabled = true;
    try {
      const response = await chrome.runtime.sendMessage({ type: "reading-save", papers: [{ ...article.paper, tabId: article.tabId }] });
      if (current !== article) return;
      const result = response?.results?.[0];
      if (!response?.ok || !result?.ok) throw new Error("Unable to save paper");
      await loadReading(article);
      if (current !== article) return;
      addedKey = result.added ? result.key : undefined;
      id("article-reading-purpose").hidden = !readingEntry;
      id("article-reading-undo").hidden = !addedKey;
      setStatus(result.possibleDuplicate ? "已加入待读，列表中有相近题录。"
        : result.added ? "已加入待读。" : "已在阅读列表。");
    } catch {
      if (current === article) setStatus("无法保存此论文，请确认页面后重试。", true);
    } finally {
      readingButton.disabled = false;
    }
  });

  id("article-reading-undo").addEventListener("click", async event => {
    const key = addedKey;
    const article = current;
    if (!key || !article) return;
    const button = event.currentTarget;
    button.disabled = true;
    const result = await chrome.runtime.sendMessage({ type: "reading-remove", key }).catch(() => null);
    button.disabled = false;
    if (current !== article) return;
    if (!result?.ok) {
      setStatus("撤销失败，请重试。", true);
      return;
    }
    addedKey = undefined;
    id("article-reading-undo").hidden = true;
    id("article-reading-purpose").hidden = true;
    await loadReading(article);
    readingButton.focus({ preventScroll: true });
    setStatus("已撤销。");
  });

  id("article-reading-purpose").addEventListener("click", () => {
    if (!readingEntry) return;
    form.elements.project.value = readingEntry[1].project;
    form.elements.note.value = readingEntry[1].note;
    id("article-purpose-status").hidden = true;
    purpose.showModal();
  });
  id("article-purpose-cancel").addEventListener("click", () => purpose.close());
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const article = current;
    const key = readingEntry?.[0];
    if (!key) return;
    const submit = form.querySelector("button[type=submit]");
    submit.disabled = true;
    const patch = { project: form.elements.project.value, note: form.elements.note.value };
    const result = await chrome.runtime.sendMessage({ type: "reading-update", key, patch }).catch(() => null);
    submit.disabled = false;
    if (!result?.ok) {
      const status = id("article-purpose-status");
      status.hidden = false;
      status.textContent = "保存失败，请重试。";
      return;
    }
    purpose.close();
    if (current === article && article) {
      await loadReading(article);
      setStatus("已保存阅读目的。");
    }
  });

  void CCArticleLinks.observe((type, value) => {
    if (type === "sciHub") sciHubEnabled = value;
    else if (type === "sciHubMirror") mirror = value;
    showSciHub();
  }).catch(() => { sciHubEnabled = false; showSciHub(); });

  return { render, journalMetrics, currentPaper: () => current?.paper };
})();
