"use strict";

(() => {
  const pane = document.getElementById("excerpt-pane");
  const search = document.getElementById("search-excerpts");
  const groups = document.getElementById("excerpt-groups");
  const status = document.getElementById("excerpt-status");
  const filter = document.getElementById("excerpt-filter");
  const clearFilter = document.getElementById("excerpt-clear-filter");
  const dialog = document.getElementById("excerpt-remove-dialog");
  const confirm = document.getElementById("excerpt-remove-confirm");
  const removalStatus = document.getElementById("excerpt-remove-status");
  const tabs = [...document.querySelectorAll(".reading-navigation a")];
  const date = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium" });
  let entries = [];
  let version = 0;
  let selectedPaper;
  let removing;

  function element(tag, text = "", className = "") {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = className;
    return node;
  }

  function button(label, click) {
    const node = element("button", label, "utility");
    node.type = "button";
    node.addEventListener("click", click);
    return node;
  }

  function showStatus(text, error = false, target = status) {
    target.textContent = text;
    target.hidden = !text;
    target.toggleAttribute("data-error", error);
  }

  function renderEntry(entry) {
    const item = element("li", "", "reading-entry excerpt-entry");
    const quote = element("blockquote", entry.text);
    const actions = element("div", "", "reading-actions");
    actions.append(element("time", date.format(Date.parse(entry.createdAt)), "reading-meta"));
    if (entry.pdf) {
      const pages = entry.pdf.pages;
      const label = pages.length === 1 ? `第 ${pages[0].page} 页` : `第 ${pages[0].page}–${pages.at(-1).page} 页`;
      actions.append(element("span", label, "reading-meta"));
    }
    actions.append(
      button("回到原文 ↗", async () => {
        try {
          if (!(await chrome.runtime.sendMessage({ type: "excerpt-open", id: entry.id }))?.ok) throw new Error();
        } catch {
          showStatus("无法打开原文，请重试。", true);
        }
      }),
      button("复制", async () => {
        try {
          await navigator.clipboard.writeText(entry.text);
          showStatus("已复制摘录。");
        } catch {
          showStatus("复制失败，请重试。", true);
        }
      }),
      button("删除", () => {
        removing = entry.id;
        showStatus("", false, removalStatus);
        dialog.showModal();
      }));
    item.append(quote, actions);
    return item;
  }

  function render() {
    const terms = search.value.trim().normalize("NFKC").toLocaleLowerCase().split(/\s+/u).filter(Boolean);
    const grouped = new Map();
    for (const entry of entries) {
      if (selectedPaper && !selectedPaper.sources.has(entry.source)
        && (!selectedPaper.doi || selectedPaper.doi !== entry.doi)) continue;
      const text = [entry.text, entry.title, entry.source, entry.doi].join(" ").normalize("NFKC").toLocaleLowerCase();
      if (!terms.every(term => text.includes(term))) continue;
      const key = entry.pdf?.fingerprint || entry.doi || entry.source;
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(entry);
    }
    groups.replaceChildren(...Array.from(grouped.values(), records => {
      const entry = records[0];
      const section = element("section", "", "excerpt-group");
      const hostname = value => value.source ? new URL(value.source).hostname : "本地 PDF";
      const heading = element("h2", entry.title || hostname(entry));
      const domains = [...new Set(records.map(hostname))];
      const source = element("p", domains.join(" · "), "reading-meta");
      const list = element("ol");
      list.append(...records.map(renderEntry));
      section.append(heading, source, list);
      return section;
    }));
    const empty = document.getElementById("excerpt-empty");
    empty.hidden = grouped.size > 0;
    empty.textContent = terms.length ? "没有符合搜索条件的摘录。"
      : selectedPaper ? "这篇论文暂无摘录。" : "选中网页正文，点击「摘录」即可保存。";
    filter.hidden = !selectedPaper;
    document.getElementById("excerpt-filter-title").textContent = selectedPaper?.title || "";
  }

  async function load() {
    const token = ++version;
    try {
      const result = await chrome.runtime.sendMessage({ type: "excerpt-library" });
      if (!result?.ok) throw new Error();
      if (token !== version) return;
      entries = result.entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      render();
    } catch {
      if (token === version) showStatus("无法读取摘录，请重试。", true);
    }
  }

  function selectPane() {
    const showExcerpts = location.hash === "#excerpts";
    pane.hidden = !showExcerpts;
    document.getElementById("reading-pane").hidden = showExcerpts;
    document.getElementById("scan-tabs").hidden = showExcerpts;
    document.getElementById("reading-heading").textContent = showExcerpts ? "摘录" : "稍后阅读";
    document.title = document.getElementById("reading-heading").textContent + " · CC 学术助手";
    for (const link of tabs) {
      if (link.hash === location.hash || (!showExcerpts && link.hash === "#reading")) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    if (showExcerpts) void load();
  }

  window.addEventListener("hashchange", selectPane);
  window.addEventListener("cc-show-paper-excerpts", event => {
    const paper = event.detail;
    selectedPaper = { title: paper.title, doi: paper.doi.toLowerCase(),
      sources: new Set(paper.urls.map(CCExcerptModel.source)) };
    search.value = "";
    location.hash = "excerpts";
    render();
  });
  tabs[1].addEventListener("click", () => {
    selectedPaper = undefined;
    render();
  });
  clearFilter.addEventListener("click", () => {
    selectedPaper = undefined;
    render();
    search.focus();
  });
  search.addEventListener("input", render);
  document.getElementById("excerpt-remove-cancel").addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", event => {
    if (confirm.disabled) event.preventDefault();
  });
  dialog.querySelector("form").addEventListener("submit", async event => {
    event.preventDefault();
    confirm.disabled = true;
    const cancel = document.getElementById("excerpt-remove-cancel");
    cancel.disabled = true;
    try {
      if (!(await chrome.runtime.sendMessage({ type: "excerpt-remove", id: removing }))?.ok) throw new Error();
      dialog.close();
      await load();
      showStatus("已删除摘录。");
      search.focus();
    } catch {
      showStatus("删除失败，请重试。", true, removalStatus);
    } finally {
      confirm.disabled = false;
      cancel.disabled = false;
    }
  });
  chrome.runtime.onMessage.addListener(message => {
    if (message?.type === "excerpts-changed" && !pane.hidden) void load();
  });
  selectPane();
})();
