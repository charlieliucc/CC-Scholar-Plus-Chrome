(() => {
  "use strict";

  const api = globalThis.CCSelectionSearch;
  const enabled = document.getElementById("selection-search-enabled");
  const items = document.getElementById("selection-search-items");
  const add = document.getElementById("selection-search-add");
  const status = document.getElementById("selection-search-status");
  const dialog = document.getElementById("selection-search-dialog");
  const form = document.getElementById("selection-search-form");
  const fields = document.getElementById("selection-search-fields");
  const dialogTitle = document.getElementById("selection-search-dialog-title");
  const nameInput = document.getElementById("selection-search-name");
  const urlInput = document.getElementById("selection-search-url");
  const dialogStatus = document.getElementById("selection-search-dialog-status");
  const remove = document.getElementById("selection-search-delete");
  const cancel = document.getElementById("selection-search-cancel");
  const submit = document.getElementById("selection-search-submit");

  const icons = {
    grip: '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="6" cy="3.5" r="1.25"/><circle cx="10" cy="3.5" r="1.25"/><circle cx="6" cy="8" r="1.25"/><circle cx="10" cy="8" r="1.25"/><circle cx="6" cy="12.5" r="1.25"/><circle cx="10" cy="12.5" r="1.25"/></svg>',
    copy: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.6"/><path d="M6.4 15H5.6A1.6 1.6 0 0 1 4 13.4v-7.8A1.6 1.6 0 0 1 5.6 4h7.8A1.6 1.6 0 0 1 15 5.6v.8"/></svg>',
    search: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.3"/><path d="m15.4 15.4 4.1 4.1"/></svg>',
    journal: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5V6a2 2 0 0 1 2-2h12.5v16H6a2 2 0 0 1 0-4h12.5"/><path d="M8 9.5h4.5M8 13h3"/></svg>',
    book: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 5.5v12.2a1 1 0 0 1-1.2 1A16 16 0 0 0 12 19a16 16 0 0 0-6.8-.3 1 1 0 0 1-1.2-1V5.5"/><path d="M4 5.2A1.2 1.2 0 0 1 5.2 4H19a1 1 0 0 1 1 1.2"/><path d="M12 19V5.2"/></svg>',
    link: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.2"/><path d="M3.8 12h16.4M12 3.8c2.1 2.3 3.2 5.1 3.2 8.2S14.1 17.9 12 20.2c-2.1-2.3-3.2-5.1-3.2-8.2S9.9 6.1 12 3.8Z"/></svg>',
    trash: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 6.5h15M9.5 6.5V4.8A1.3 1.3 0 0 1 10.8 3.5h2.4a1.3 1.3 0 0 1 1.3 1.3v1.7"/><path d="M6.5 6.5l.9 12.2a1.6 1.6 0 0 0 1.6 1.5h6a1.6 1.6 0 0 0 1.6-1.5l.9-12.2"/></svg>',
    pencil: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 19.5h3.2L18.4 8.8a2 2 0 0 0 0-2.8l-.4-.4a2 2 0 0 0-2.8 0L4.5 16.3v3.2Z"/><path d="m14.6 6.6 2.8 2.8"/></svg>',
  };

  let settings = api.normalize(null);
  let ready = false;
  let editing = null;
  let busy = false;
  let drag = null;

  function syncDisabled() {
    enabled.disabled = !ready || busy;
    for (const row of items.children) {
      const blocked = !ready || busy || (!settings.enabled && row.dataset.id !== "excerpt");
      for (const control of row.querySelectorAll("input, button")) {
        control.disabled = blocked;
      }
    }
    add.disabled = !ready || busy || !settings.enabled;
  }

  function iconFor(item) {
    if (item.kind === "custom") return icons.link;
    return (item.id === "excerpt" ? icons.pencil : icons[item.id]) ?? icons.search;
  }

  function actionButton(kind, label, markup, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "selection-search-action" + (kind === "danger" ? " is-danger" : "");
    button.setAttribute("aria-label", label);
    button.title = label;
    button.innerHTML = markup;
    button.addEventListener("click", onClick);
    return button;
  }

  function switchFor(item) {
    const control = document.createElement("input");
    control.type = "checkbox";
    control.className = "switch";
    control.setAttribute("role", "switch");
    control.setAttribute("aria-label", item.label);
    control.checked = settings.builtins[item.id] !== false;
    control.addEventListener("change", () => {
      void save({ ...settings, builtins: { ...settings.builtins, [item.id]: control.checked } });
    });
    return control;
  }

  function orderWith(from, to) {
    const order = settings.order.slice();
    const [id] = order.splice(from, 1);
    order.splice(to, 0, id);
    return order;
  }

  function gripFor(item, index) {
    const grip = document.createElement("button");
    grip.type = "button";
    grip.className = "selection-search-grip";
    grip.innerHTML = icons.grip;
    grip.setAttribute("aria-label", "调整「" + item.label + "」的顺序，可拖动或按上下方向键");
    grip.title = "拖动排序";
    grip.addEventListener("keydown", async event => {
      const delta = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
      if (!delta) return;
      event.preventDefault();
      const target = index + delta;
      if (target < 0 || target >= settings.order.length) return;
      if (await save({ ...settings, order: orderWith(index, target) })) focusGrip(target);
    });
    grip.addEventListener("pointerdown", event => startDrag(event, grip, index));
    grip.addEventListener("pointermove", moveDrag);
    grip.addEventListener("pointerup", () => endDrag(true));
    grip.addEventListener("pointercancel", () => endDrag(false));
    return grip;
  }

  function rowPitch(rows) {
    return rows.length < 2
      ? rows[0].getBoundingClientRect().height
      : rows[1].getBoundingClientRect().top - rows[0].getBoundingClientRect().top;
  }

  // Rows keep their box in the flow; the gap for the drop target opens by
  // shifting the rows in between, so the dragged card stays under the pointer.
  function shiftRows(rows, from, to, pitch) {
    rows.forEach((row, index) => {
      if (index === from) return;
      let shift = 0;
      if (from < to && index > from && index <= to) shift = -pitch;
      else if (to < from && index >= to && index < from) shift = pitch;
      row.style.transform = shift ? "translateY(" + shift + "px)" : "";
    });
  }

  function startDrag(event, grip, index) {
    if (grip.disabled || busy) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    const row = grip.closest(".selection-search-row");
    const rows = [...items.children];
    try {
      grip.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic or already-released pointers simply skip capture.
    }
    row.classList.add("is-dragging");
    row.style.transition = "none";
    drag = { row, rows, from: index, to: index, pitch: rowPitch(rows), startY: event.clientY };
  }

  function moveDrag(event) {
    if (!drag) return;
    const offset = event.clientY - drag.startY;
    drag.row.style.transform = "translateY(" + offset + "px)";
    const next = Math.max(0, Math.min(drag.rows.length - 1, drag.from + Math.round(offset / drag.pitch)));
    if (next !== drag.to) {
      drag.to = next;
      shiftRows(drag.rows, drag.from, drag.to, drag.pitch);
    }
  }

  function endDrag(commit) {
    const state = drag;
    drag = null;
    if (!state) return;
    const { row, rows, from, to, pitch } = state;
    row.classList.remove("is-dragging");
    const moved = commit && to !== from;
    row.style.transition = "transform 190ms cubic-bezier(.22, 1, .36, 1)";
    row.style.transform = moved ? "translateY(" + (to - from) * pitch + "px)" : "";
    if (!moved) {
      shiftRows(rows, from, to, pitch);
      setTimeout(() => {
        for (const item of rows) item.style.transform = "";
      }, 190);
      return;
    }
    setTimeout(() => void save({ ...settings, order: orderWith(from, to) }), 190);
  }

  function focusGrip(index) {
    items.querySelector('.selection-search-row:nth-child(' + (index + 1) + ") .selection-search-grip")?.focus();
  }

  async function deleteItem(item) {
    if (busy || !ready || !settings.enabled) return;
    if (!window.confirm("删除自定义项目「" + item.label + "」？")) return;
    await save({
      ...settings,
      custom: settings.custom.filter(entry => entry.id !== item.id),
      order: settings.order.filter(id => id !== item.id),
    });
  }

  function renderRow(item, index) {
    const row = document.createElement("li");
    row.className = "selection-search-row";
    row.dataset.id = item.id;
    const icon = document.createElement("span");
    icon.className = "selection-search-icon";
    icon.innerHTML = iconFor(item);
    const label = document.createElement("strong");
    label.className = "selection-search-label";
    label.textContent = item.label;
    const actions = document.createElement("div");
    actions.className = "selection-search-row-actions";
    if (item.kind === "custom") {
      actions.append(
        actionButton("danger", "删除 " + item.label, icons.trash, () => void deleteItem(item)),
        actionButton("plain", "编辑 " + item.label, icons.pencil, () => openDialog(item.id)),
      );
    } else {
      actions.append(switchFor(item));
    }
    row.append(gripFor(item, index), icon, label, actions);
    return row;
  }

  function render() {
    drag = null;
    enabled.checked = settings.enabled;
    items.replaceChildren(...api.allItems(settings).map((item, index) => renderRow(item, index)));
    syncDisabled();
  }

  async function save(next) {
    status.textContent = "";
    busy = true;
    syncDisabled();
    try {
      settings = await api.save(next);
      return true;
    } catch {
      status.textContent = "无法保存划词搜索设置，请重试。";
      return false;
    } finally {
      busy = false;
      render();
    }
  }

  function setDialogBusy(value) {
    busy = value;
    fields.disabled = cancel.disabled = submit.disabled = value;
    remove.disabled = value;
    syncDisabled();
  }

  function openDialog(id) {
    editing = id ?? null;
    const item = editing === null ? null : settings.custom.find(entry => entry.id === editing);
    dialogStatus.textContent = "";
    dialogTitle.textContent = item ? "编辑项目" : "添加项目";
    nameInput.value = item?.label ?? "";
    urlInput.value = item?.template ?? "";
    remove.hidden = !item;
    dialog.showModal();
    nameInput.focus();
    if (item) nameInput.select();
  }

  async function commit(patch) {
    let custom;
    let order;
    if (editing === null) {
      const id = api.customId();
      custom = [...settings.custom, { id, ...patch }];
      order = [...settings.order, id];
    } else {
      custom = settings.custom.map(item => item.id === editing ? { ...item, ...patch } : item);
      order = settings.order;
    }
    setDialogBusy(true);
    const saved = await save({ ...settings, custom, order });
    setDialogBusy(false);
    if (saved) dialog.close();
  }

  async function updateEnabled(checked) {
    enabled.disabled = true;
    status.textContent = "";
    try {
      if (!await save({ ...settings, enabled: checked })) return;
      const response = await chrome.runtime.sendMessage({ type: "sync-selection-search" });
      if (!response?.ok) throw new Error("Could not update the selection script");
      if (checked) status.textContent = "已开启。刷新已打开的网页后即可使用。";
    } catch {
      status.textContent = "无法更新划词搜索，请重试。";
    } finally {
      render();
    }
  }

  enabled.addEventListener("change", () => {
    void updateEnabled(enabled.checked);
  });

  add.addEventListener("click", () => openDialog());

  cancel.addEventListener("click", () => {
    if (!fields.disabled) dialog.close();
  });

  dialog.addEventListener("cancel", event => {
    if (fields.disabled) event.preventDefault();
  });

  remove.addEventListener("click", () => {
    if (editing === null || fields.disabled) return;
    const label = settings.custom.find(item => item.id === editing)?.label ?? "";
    if (!window.confirm("删除自定义项目「" + label + "」？")) return;
    void (async () => {
      setDialogBusy(true);
      const saved = await save({
        ...settings,
        custom: settings.custom.filter(item => item.id !== editing),
        order: settings.order.filter(id => id !== editing),
      });
      setDialogBusy(false);
      if (saved) dialog.close();
    })();
  });

  urlInput.addEventListener("input", () => {
    dialogStatus.textContent = "";
  });

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (fields.disabled) return;
    const label = nameInput.value.trim();
    const template = api.canonicalTemplate(urlInput.value);
    if (!label) {
      dialogStatus.textContent = "请填写项目名称。";
      nameInput.focus();
      return;
    }
    if (!template) {
      dialogStatus.textContent = "请输入包含 {query} 的网址，例如 zhihu.com/search?q={query}。";
      urlInput.focus();
      return;
    }
    if (settings.custom.some(item => item.id !== editing && item.label === label)) {
      dialogStatus.textContent = "已有同名项目。";
      nameInput.focus();
      return;
    }
    void commit({ label, template });
  });

  api.load().then(value => {
    settings = value;
    ready = true;
    render();
  }).catch(() => {
    status.textContent = "无法读取划词搜索设置，请刷新重试。";
  });
})();
