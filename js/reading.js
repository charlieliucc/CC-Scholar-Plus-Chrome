"use strict";

(() => {
  const id = value => document.getElementById(value);
  const labels = { unread: "待读", skimmed: "已扫读", read: "已读" };
  const stateFilter = id("state-filter");
  const projectFilter = id("project-filter");
  const search = id("search-reading");
  const list = id("reading-list");
  const details = id("details-dialog");
  const removeDialog = id("remove-dialog");
  const batch = id("batch-dialog");
  const detailsForm = id("details-form");
  const removeForm = id("remove-form");
  const batchForm = id("batch-form");
  let entries = [];
  let editingKey = null;
  let removingKey = null;
  let choices = [];
  let scanning = false;
  let loadVersion = 0;

  function make(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function message(text = "", error = false) {
    const status = id("reading-status");
    status.hidden = !text;
    status.textContent = text;
    status.toggleAttribute("data-error", error);
  }

  function button(text, callback) {
    const control = make("button", text, "utility");
    control.type = "button";
    control.addEventListener("click", callback);
    return control;
  }

  function update(key, patch) {
    return chrome.runtime.sendMessage({ type: "reading-update", key, patch }).catch(() => null);
  }

  async function openPaper(key, url) {
    try {
      await chrome.tabs.create({ url });
      await update(key, { opened: true });
    } catch {
      message("无法打开论文，请重试。", true);
    }
  }

  function renderEntry(key, record) {
    const item = make("li", "", "reading-entry");
    const title = make("div", record.title, "reading-title");
    item.append(title);
    const metadata = [CCReadingStore.authorByline(record.authors),
      record.year, record.venue, record.project, record.priority && "优先读"].filter(Boolean);
    if (metadata.length) item.append(make("p", metadata.join(" · "), "reading-meta"));
    if (record.note) item.append(make("p", record.note, "reading-purpose"));
    if (record.abstract || record.doi || record.urls.length > 1) {
      const disclosure = make("details", "", "reading-abstract");
      disclosure.append(make("summary", "摘要与链接"));
      if (record.abstract) disclosure.append(make("p", record.abstract));
      const links = make("div", "", "reading-alternates");
      if (record.doi) {
        const href = CCArticleLinks.destination(record.doi);
        const doi = CCArticleLinks.createLink("", "DOI " + record.doi + " ↗", "打开 DOI");
        doi.href = href;
        links.append(doi);
      }
      for (const url of record.urls.slice(1)) {
        const source = CCArticleLinks.createLink("", new URL(url).hostname + " ↗", "打开 " + new URL(url).hostname + " 的版本");
        source.href = url;
        links.append(source);
      }
      disclosure.append(links);
      item.append(disclosure);
    }
    const actions = make("div", "", "reading-actions");
    const state = make("select");
    state.setAttribute("aria-label", "阅读状态 · " + record.title);
    state.dataset.key = key;
    state.append(...Object.entries(labels).map(([value, label]) => new Option(label, value)));
    state.value = record.state;
    state.addEventListener("change", async () => {
      state.disabled = true;
      const result = await update(key, { state: state.value });
      state.disabled = false;
      if (!result?.ok) {
        state.value = record.state;
        message("阅读状态保存失败，请重试。", true);
      }
    });
    actions.append(button("打开原文 ↗", () => void openPaper(key, record.url)), state, button("查看摘录", () => {
      window.dispatchEvent(new CustomEvent("cc-show-paper-excerpts", { detail: record }));
    }), button("项目与阅读目的", () => {
      editingKey = key;
      detailsForm.elements.project.value = record.project;
      detailsForm.elements.note.value = record.note;
      detailsForm.elements.priority.checked = record.priority;
      id("details-status").hidden = true;
      details.showModal();
    }), button("移除", () => {
      removingKey = key;
      id("remove-paper").textContent = record.title;
      id("remove-status").hidden = true;
      removeDialog.showModal();
    }));
    item.append(actions);
    return item;
  }

  function render() {
    const activeKey = document.activeElement?.dataset.key;
    const terms = search.value.toLocaleLowerCase().trim().split(/\s+/u).filter(Boolean);
    const visible = entries.filter(([, record]) => {
      if (stateFilter.value && stateFilter.value !== record.state) return false;
      if (projectFilter.value && projectFilter.value !== record.project) return false;
      const haystack = [record.title, ...record.authors, record.venue, record.year, record.doi, record.project, record.note].join(" ").toLocaleLowerCase();
      return terms.every(term => haystack.includes(term));
    });
    list.replaceChildren(...visible.map(([key, record]) => renderEntry(key, record)));
    const empty = id("reading-empty");
    empty.hidden = Boolean(visible.length);
    empty.textContent = entries.length ? "没有符合当前筛选条件的论文。" : "暂无待读论文。可以从论文正文的工具栏加入。";
    if (activeKey) {
      (list.querySelector(`select[data-key="${CSS.escape(activeKey)}"]`) || stateFilter).focus({ preventScroll: true });
    }
  }

  async function load() {
    const version = ++loadVersion;
    try {
      const stored = await CCReadingStore.list();
      if (version !== loadVersion) return;
      entries = stored.sort(([, a], [, b]) => Number(b.priority) - Number(a.priority)
        || b.updatedAt.localeCompare(a.updatedAt));
      const selected = projectFilter.value;
      const projects = [...new Set(entries.map(([, paper]) => paper.project).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, "zh-CN"));
      projectFilter.replaceChildren(new Option("全部项目", ""), ...projects.map(name => new Option(name, name)));
      projectFilter.value = projects.includes(selected) ? selected : "";
      render();
    } catch {
      if (version === loadVersion) message("无法读取阅读列表，请重新打开。", true);
    }
  }

  for (const filter of [stateFilter, projectFilter]) filter.addEventListener("change", render);
  search.addEventListener("input", render);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && Object.keys(changes).some(key => key.startsWith(CCReadingStore.prefix))) void load();
  });
  id("details-close").onclick = () => details.close();
  id("remove-close").onclick = () => removeDialog.close();

  detailsForm.onsubmit = async event => {
    event.preventDefault();
    const submit = detailsForm.querySelector(".primary");
    submit.disabled = true;
    const result = await update(editingKey, { project: detailsForm.elements.project.value,
      note: detailsForm.elements.note.value, priority: detailsForm.elements.priority.checked });
    submit.disabled = false;
    const status = id("details-status");
    status.hidden = Boolean(result?.ok);
    status.textContent = "保存失败，请重试。";
    if (result?.ok) details.close();
  };

  removeForm.onsubmit = async event => {
    event.preventDefault();
    const submit = removeForm.querySelector(".primary");
    submit.disabled = true;
    const result = await chrome.runtime.sendMessage({ type: "reading-remove", key: removingKey }).catch(() => null);
    submit.disabled = false;
    const status = id("remove-status");
    status.hidden = Boolean(result?.ok);
    status.textContent = "移除失败，请重试。";
    if (result?.ok) {
      removeDialog.close();
      search.focus({ preventScroll: true });
    }
  };

  function batchRow(choice, index) {
    const row = make("li");
    const label = make("label", "", "check");
    const checkbox = make("input");
    checkbox.type = "checkbox";
    checkbox.value = String(index);
    checkbox.checked = choice.recognized && !choice.existing;
    checkbox.addEventListener("change", updateBatchSubmit);
    const subtitle = choice.existing ? "已在阅读列表"
      : choice.recognized ? [choice.venue, choice.year].filter(Boolean).join(" · ") || "已识别为论文"
        : "仅有标题和网址 · 勾选后加入";
    const description = make("span", choice.title);
    description.append(make("span", new URL(choice.url).hostname + " · " + subtitle, "batch-meta"));
    label.append(checkbox, description);
    row.append(label);
    return row;
  }

  function updateBatchSubmit() {
    id("batch-submit").disabled = scanning || !id("batch-list").querySelector("input:checked");
  }

  function pickerStatus(text) { id("batch-status").textContent = text; }

  async function scanTabs() {
    if (scanning) return;
    scanning = true;
    choices = [];
    id("batch-list").replaceChildren();
    batchForm.reset();
    pickerStatus("正在识别当前窗口的论文…");
    batch.showModal();
    updateBatchSubmit();
    try {
      const tabs = (await chrome.tabs.query({ currentWindow: true })).filter(tab => {
        if (!CCReadingStore.webUrl(tab.url) || tab.pendingUrl || typeof tab.title !== "string") return false;
        const address = new URL(tab.url);
        return !(CCSearchHistory.scholarSearch(address) || CCSearchHistory.databaseSearch(address)
          || CCSearchHistory.publisherSearch(address) || /\/wos\/[^/]+\/summary\//i.test(address.pathname));
      });
      const candidates = tabs.slice(0, 100);
      const result = [];
      for (let offset = 0; offset < candidates.length && batch.open; offset += 5) {
        const group = await Promise.all(candidates.slice(offset, offset + 5).map(async tab => {
          const address = new URL(tab.url);
          const probe = await CCArticleTab.probe(tab.id, tab.url, CCSitePage.official(address)).catch(() => null);
          if (probe?.kind === "results" || probe?.kind === "publication") return null;
          const paper = probe?.article || { title: tab.title || address.hostname, url: tab.url };
          const item = CCReadingStore.paperFrom(paper);
          return item && { ...item, tabId: tab.id, recognized: Boolean(probe?.article),
            existing: Boolean(CCReadingStore.find(entries, item)) };
        }));
        result.push(...group.filter(Boolean));
      }
      if (!batch.open) return;
      choices = result.sort((a, b) => Number(b.recognized) - Number(a.recognized));
      id("batch-list").replaceChildren(...choices.map(batchRow));
      const count = choices.filter(choice => choice.recognized).length;
      pickerStatus((choices.length ? `识别到 ${count} 篇论文，请确认要收纳的标签页。` : "当前窗口没有可收纳的网页。")
        + (tabs.length > candidates.length ? "本次预览前 100 个符合条件的标签页。" : ""));
    } catch {
      pickerStatus("无法读取当前窗口，请重试。");
    } finally {
      scanning = false;
      updateBatchSubmit();
    }
  }

  id("scan-tabs").onclick = () => void scanTabs();
  id("batch-close").onclick = () => batch.close();
  batch.addEventListener("cancel", event => {
    if (id("batch-close").disabled) event.preventDefault();
  });

  batchForm.onsubmit = async event => {
    event.preventDefault();
    const submit = id("batch-submit");
    const cancel = id("batch-close");
    const checked = [...id("batch-list").querySelectorAll("input:checked")];
    const selected = checked.map(input => choices[Number(input.value)]);
    if (!selected.length) return;
    submit.disabled = cancel.disabled = true;
    const closeTabs = batchForm.elements.closeTabs.checked;
    pickerStatus("正在保存选中的论文…");
    try {
      const response = await chrome.runtime.sendMessage({ type: "reading-save", papers: selected,
        project: batchForm.elements.project.value });
      if (!response?.ok) throw new Error("Unable to save");
      let added = 0;
      let existing = 0;
      let failed = 0;
      let closed = 0;
      for (const [index, paper] of selected.entries()) {
        const result = response.results[index];
        if (!result?.ok) { failed++; continue; }
        if (result.added) added++;
        else existing++;
        checked[index].checked = false;
        checked[index].disabled = true;
        if (!closeTabs || !result.added) continue;
        try {
          const tab = await chrome.tabs.get(paper.tabId);
          if (tab.url === paper.url && !tab.pendingUrl) {
            await chrome.tabs.remove(paper.tabId);
            closed++;
          }
        } catch { /* The tab may already have been closed. */ }
      }
      const summary = `已加入 ${added} 篇 · ${existing} 篇已在列表 · ${failed} 篇未保存`
        + (closeTabs ? ` · 已关闭 ${closed} 个标签页` : "");
      if (failed) pickerStatus(summary + "。未保存的标签页可重试。");
      else {
        batch.close();
        message(summary);
      }
      await load();
    } catch {
      pickerStatus("无法保存，请重试。");
    } finally {
      cancel.disabled = false;
      updateBatchSubmit();
    }
  };

  void load();
})();
