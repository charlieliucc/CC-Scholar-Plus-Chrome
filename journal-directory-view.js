"use strict";

function createJournalDirectoryView({ activeDataset, describe, editJournal, addJournal }) {
  const dialog = document.getElementById("directory-view");
  const title = document.getElementById("directory-view-title");
  const summary = document.getElementById("directory-view-summary");
  const searchField = document.getElementById("directory-view-search-field");
  const search = document.getElementById("directory-view-search");
  const searchLabel = document.getElementById("directory-view-search-label");
  const body = dialog.querySelector(".dialog-body");
  const table = document.getElementById("directory-view-table");
  const columns = document.getElementById("directory-view-columns");
  const rows = document.getElementById("directory-view-rows");
  const empty = document.getElementById("directory-view-empty");
  const pagination = document.getElementById("directory-pagination");
  const previous = document.getElementById("directory-page-prev");
  const next = document.getElementById("directory-page-next");
  const pageStatus = document.getElementById("directory-page-status");
  const manageButton = document.getElementById("directory-view-manage");
  const managementHeading = document.getElementById("journal-transfer");
  const addButton = document.getElementById("directory-view-add");
  const close = document.getElementById("directory-view-close");
  const number = new Intl.NumberFormat("zh-CN");
  const pageSize = 50;
  const columnTitles = {
    core: ["期刊名", "曾用名", "操作"],
    jcr: ["期刊名", "ISSN", "学科与分区", "操作"],
    jif: ["期刊名", "ISSN", "JIF", "操作"],
    custom: ["期刊名", "ISSN", "自定义数据", "操作"],
  };
  let directory;
  let journals = [];
  let matches = [];
  let page = 0;
  let openManagement = false;

  function makeRow(journal, kind) {
    const [name, identifiers, metrics] = journal;
    const row = document.createElement("tr");
    const heading = document.createElement("th");
    heading.scope = "row";
    heading.textContent = name;
    const ids = document.createElement("td");
    if (kind !== "core") {
      ids.textContent = identifiers.map(issn => issn.slice(0, 4) + "-" + issn.slice(4)).join("、") || "—";
    } else {
      ids.textContent = identifiers.join("、") || "—";
    }

    const details = document.createElement("td");
    if (kind === "jif") {
      details.textContent = metrics || "—";
    } else if (kind !== "core" && metrics.length) {
      const items = document.createElement("ul");
      for (const [category, second, classification, impact, rawColor] of metrics) {
        const item = document.createElement("li");
        const color = kind === "custom" && CCJcr.customLabelColor(rawColor);
        item.textContent = [category, second, classification, impact == null ? "" : "JIF " + impact].filter(Boolean).join(" · ") || (color ? "标签颜色" : "");
        if (color) {
          item.className = "directory-metric-color";
          item.style.setProperty("--directory-metric-color", color);
          item.title = color;
        }
        items.append(item);
      }
      details.append(items);
    } else {
      details.textContent = kind === "jcr" ? "无可用分区" : "—";
    }

    const actions = document.createElement("td");
    actions.className = "directory-cell-actions";
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "secondary";
    edit.textContent = "编辑";
    edit.setAttribute("aria-label", "编辑 " + name);
    edit.addEventListener("click", () => editJournal(directory, journal));
    actions.append(edit);
    row.append(heading, ids);
    if (kind !== "core") row.append(details);
    row.append(actions);
    return row;
  }

  function showPage() {
    const pages = Math.ceil(matches.length / pageSize);
    page = Math.min(page, Math.max(0, pages - 1));
    const hasMatches = matches.length > 0;
    table.hidden = !hasMatches;
    empty.hidden = hasMatches || journals.length === 0;
    if (!hasMatches && journals.length > 0) empty.textContent = "没有匹配的期刊。";
    rows.replaceChildren(...matches.slice(page * pageSize, (page + 1) * pageSize).map(journal => makeRow(journal, directory.kind)));
    pagination.hidden = journals.length === 0;
    previous.hidden = next.hidden = pages < 2;
    previous.disabled = page === 0;
    next.disabled = page + 1 >= pages;
    const count = (search.value.trim() ? "匹配 " : "共 ") + number.format(matches.length) + " 种期刊";
    pageStatus.textContent = pages > 1 ? count + " · 第 " + (page + 1) + " / " + pages + " 页" : count;
  }

  function filter() {
    const isCore = directory.kind === "core";
    const key = isCore ? CCCnkiCore.key : CCJcr.journalKey;
    const query = key(search.value);
    const issnQuery = query.replace(/\s/g, "");
    matches = query ? journals.filter(([name, identifiers]) =>
      key(name).includes(query) || identifiers.some(value => isCore ? key(value).includes(query)
        : value.toLowerCase().includes(issnQuery))) : journals;
    showPage();
  }

  function refresh(target) {
    if (target !== directory) return;
    journals = activeDataset(target)?.journals ?? [];
    const hasJournals = journals.length > 0;
    summary.textContent = describe(target);
    searchField.hidden = !hasJournals;
    manageButton.hidden = hasJournals;
    addButton.hidden = false;
    filter();
    if (!hasJournals) {
      empty.textContent = "这个目录还没有期刊。";
      empty.hidden = false;
    }
  }

  function open(target) {
    directory = target;
    search.value = "";
    searchLabel.textContent = target.kind === "core" ? "搜索期刊名或曾用名" : "搜索期刊名或 ISSN";
    page = 0;
    title.textContent = target.label + (target.kind === "jif" ? " 列表" : "列表");
    table.dataset.kind = target.kind;
    columns.replaceChildren(...columnTitles[target.kind].map(label => {
      const heading = document.createElement("th");
      heading.scope = "col";
      heading.textContent = label;
      return heading;
    }));
    refresh(target);
    dialog.showModal();
    body.scrollTop = 0;
    (journals.length ? search : addButton).focus();
  }

  search.addEventListener("input", () => {
    page = 0;
    filter();
  });
  function turn(delta) {
    const focused = document.activeElement;
    page += delta;
    showPage();
    if (focused === next && next.disabled) previous.focus();
    if (focused === previous && previous.disabled) next.focus();
    body.scrollTop = 0;
  }
  previous.addEventListener("click", () => turn(-1));
  next.addEventListener("click", () => turn(1));
  close.addEventListener("click", () => dialog.close());
  manageButton.addEventListener("click", () => {
    openManagement = true;
    dialog.close();
  });
  addButton.addEventListener("click", () => addJournal(directory));
  dialog.addEventListener("close", () => {
    const target = directory;
    directory = undefined;
    journals = [];
    matches = [];
    rows.replaceChildren();
    if (openManagement) {
      location.hash = managementHeading.id;
      managementHeading.focus({ preventScroll: true });
      managementHeading.scrollIntoView();
    } else {
      target.view.focus();
    }
    openManagement = false;
  });

  return { open, refresh };
}
