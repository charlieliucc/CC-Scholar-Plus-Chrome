(() => {
  "use strict";

  const list = document.getElementById("quick-search-list");
  const status = document.getElementById("quick-search-status");
  const add = document.getElementById("quick-search-add");
  const dialog = document.getElementById("quick-search-dialog");
  const title = document.getElementById("quick-search-dialog-title");
  const form = document.getElementById("quick-search-form");
  const fields = document.getElementById("quick-search-fields");
  const keyword = document.getElementById("quick-search-keyword");
  const type = document.getElementById("quick-search-type");
  const template = document.getElementById("quick-search-template");
  const templateField = document.getElementById("quick-search-template-field");
  const error = document.getElementById("quick-search-error");
  const remove = document.getElementById("quick-search-delete");
  const cancel = document.getElementById("quick-search-cancel");
  const save = document.getElementById("quick-search-save");
  let editing;

  function render(commands) {
    const buttons = new Map();
    list.replaceChildren();
    for (const command of commands) {
      const row = document.createElement("li");
      row.className = "quick-search-row";
      const description = document.createElement("div");
      const alias = document.createElement("code");
      alias.textContent = command.keyword;
      const destination = document.createElement("p");
      destination.textContent = CCQuickSearch.destination(command);
      description.append(alias, destination);
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "secondary";
      edit.textContent = "编辑";
      edit.setAttribute("aria-label", "编辑 " + command.keyword);
      edit.addEventListener("click", () => open(command));
      row.append(description, edit);
      list.append(row);
      buttons.set(command.keyword, edit);
    }
    status.textContent = commands.length ? "" : "暂无快搜指令";
    return buttons;
  }

  function showFields() {
    const useTemplate = type.value === "url";
    templateField.hidden = !useTemplate;
    template.required = useTemplate;
  }

  function open(command) {
    editing = command;
    error.textContent = "";
    title.textContent = command ? "编辑指令" : "添加指令";
    remove.hidden = !command;
    keyword.value = command?.keyword ?? "";
    type.value = command?.type ?? "url";
    template.value = command?.template ?? "";
    showFields();
    dialog.showModal();
    if (command) keyword.select();
  }

  function setBusy(busy) {
    fields.disabled = remove.disabled = cancel.disabled = save.disabled = busy;
  }

  async function commit(command) {
    error.textContent = "";
    setBusy(true);
    try {
      const commands = await navigator.locks.request("cc-quick-search-commands", async () => {
        const current = await CCQuickSearch.load();
        const index = current.findIndex(item => item.keyword === editing?.keyword);
        if (editing && (index < 0 || current[index].type !== editing.type || current[index].template !== editing.template)) {
          error.textContent = "此指令已在其他设置页修改，请重新打开编辑。";
          return null;
        }
        if (command && current.some((item, i) => i !== index && item.keyword === command.keyword)) {
          error.textContent = "这条指令已存在。";
          return null;
        }
        if (index >= 0) current.splice(index, 1, ...(command ? [command] : []));
        else current.push(command);
        await CCQuickSearch.save(current);
        return current;
      });
      if (commands) {
        dialog.close();
        const buttons = render(commands);
        (buttons.get(command?.keyword) ?? add).focus();
      } else if (command) {
        setBusy(false);
        keyword.focus();
      }
    } catch {
      error.textContent = "无法保存快搜指令，请重试。";
    } finally {
      setBusy(false);
    }
  }

  add.addEventListener("click", () => open());
  type.addEventListener("change", showFields);
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", event => {
    if (fields.disabled) event.preventDefault();
  });
  remove.addEventListener("click", () => void commit());
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (fields.disabled) return;
    const alias = keyword.value.trim().toLowerCase();
    const address = template.value.trim();
    if (!CCQuickSearch.validKeyword(alias)) {
      error.textContent = "指令须以字母或数字开头，可包含短横线或下划线。";
      keyword.focus();
    } else if (CCQuickSearch.isFormSearchType(type.value)) {
      void commit({ keyword: alias, type: type.value });
    } else if (!CCQuickSearch.templateUrl(address)) {
      error.textContent = "请输入包含 {query} 的有效 HTTP 或 HTTPS 网址。";
      template.focus();
    } else {
      void commit({ keyword: alias, template: address });
    }
  });

  CCQuickSearch.load().then(commands => {
    render(commands);
    add.disabled = false;
  }).catch(() => {
    status.textContent = "无法读取快搜指令，请刷新重试。";
  });
})();

(() => {
  "use strict";

  const select = document.getElementById("scholar-labs-mode");
  const help = document.getElementById("scholar-labs-mode-help");
  const status = document.getElementById("scholar-labs-mode-status");
  const { labsModeKey, loadLabsMode } = CCQuickSearch;
  const descriptions = {
    background: "在后台取得会话链接，再打开结果页。",
    page: "打开 Scholar Labs，填入问题并使用网页按钮或原生表单提交。",
  };
  let savedMode = "background";

  function render(mode) {
    savedMode = select.value = mode;
    help.textContent = descriptions[mode];
  }

  select.addEventListener("change", async () => {
    const mode = select.value;
    status.textContent = "";
    select.disabled = true;
    try {
      await chrome.storage.local.set({ [labsModeKey]: mode });
      render(mode);
    } catch {
      render(savedMode);
      status.textContent = "无法保存提交方式，请重试。";
    } finally {
      select.disabled = false;
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && Object.hasOwn(changes, labsModeKey)) void loadLabsMode().then(render).catch(() => {});
  });
  loadLabsMode().then(mode => {
    render(mode);
    select.disabled = false;
  }).catch(() => { status.textContent = "无法读取提交方式，请刷新后重试。"; });
})();
