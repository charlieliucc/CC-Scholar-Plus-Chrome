(() => {
  const area = document.querySelector("#cc-discovery");
  const storage = chrome.storage.local;
  const status = area.querySelector("output");
  const defaults = { ccKeywordsOn: false, ccCorrectionsOn: true, ccKeywords: "", ccCorrections: {} };
  function render(key, value) {
    const input = area.querySelector("#" + key);
    if (input) {
      if (input.type === "checkbox") input.checked = value;
      else input.value = value;
      input.disabled = false;
      return;
    }
    const list = area.querySelector("#" + key + "List");
    list.replaceChildren();
    const rows = Object.entries(value);
    for (const [id, name] of rows) {
      const row = document.createElement("div");
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "移除";
      remove.onclick = async () => {
        const items = (await storage.get(defaults))[key];
        delete items[id]; await save(key, items);
      };
      row.append(JSON.parse(id).filter(Boolean).join(" · ") + " → " + name, remove);
      list.append(row);
    }
  }
  async function save(key, value) {
    try {
      await storage.set({ [key]: value });
      status.textContent = "已保存";
    } catch {
      status.textContent = "保存失败，请检查本地存储空间。";
      render(key, (await storage.get(defaults))[key]);
    }
  }
  for (const input of area.querySelectorAll("input")) input.onchange = () => save(input.id, input.checked);
  const terms = area.querySelector("textarea");
  terms.oninput = () => { status.textContent = "关键词尚未保存"; };
  area.querySelector("#ccSaveTerms").onclick = () => save("ccKeywords", terms.value.trim());
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local") for (const key in defaults) if (changes[key]) render(key, changes[key].newValue ?? defaults[key]);
  });
  storage.get(defaults).then(values => Object.entries(values).forEach(([key, value]) => render(key, value)));
})();
