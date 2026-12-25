"use strict";

globalThis.CCSearchSaveUI = {
  connect(button, { notify, onSaved }) {
    document.body.insertAdjacentHTML("beforeend", `
      <dialog class="history-sheet" id="manual-search-dialog" aria-labelledby="manual-search-title">
        <form id="manual-search-form">
          <h2 id="manual-search-title">保存当前检索</h2>
          <div class="manual-page">
            <p id="manual-page-title"></p>
            <p id="manual-page-url"></p>
          </div>
          <label class="sheet-field">检索词或检索式<textarea id="manual-query" rows="3" maxlength="18000" required autofocus></textarea></label>
          <p id="manual-search-status" role="status" hidden></p>
          <div class="dialog-actions">
            <button id="manual-search-cancel" class="secondary" type="button">取消</button>
            <button id="manual-search-save" class="primary" type="submit">保存</button>
          </div>
        </form>
      </dialog>
    `);
    const dialog = document.getElementById("manual-search-dialog");
    const form = document.getElementById("manual-search-form");
    const query = document.getElementById("manual-query");
    const status = document.getElementById("manual-search-status");
    const submit = document.getElementById("manual-search-save");
    const cancel = document.getElementById("manual-search-cancel");
    let manualPage;

    function showError(text) {
      status.textContent = text;
      status.hidden = false;
    }

    async function saved(text) {
      try {
        if (onSaved) await onSaved();
        notify(text);
      } catch {
        notify("检索已保存。历史列表读取失败，请重新打开。", true);
      }
    }

    button.addEventListener("click", async () => {
      button.disabled = true;
      notify("");
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab?.id == null) {
          notify("请先打开要记录的网页。", true);
          return;
        }
        const response = await chrome.tabs.sendMessage(tab.id, { type: "save-current-search" }, { frameId: 0 }).catch(error => {
          if (!/receiving end does not exist/i.test(error.message)) throw error;
          return null;
        });
        if (response?.ok) {
          await saved("已保存当前检索");
          return;
        }
        if (response && response.reason !== "not-ready") {
          notify(response.reason === "reload" ? "请刷新当前结果页后重试。" : "保存失败，请重试。", true);
          return;
        }
        const page = await chrome.runtime.sendMessage({ type: "manual-search-page", tabId: tab.id });
        if (!page?.ok) {
          notify("请先打开要记录的网页。", true);
          return;
        }
        if (tab.url && URL.parse(tab.url)?.href !== page.url) {
          notify("网页已切换，请重新保存。", true);
          return;
        }
        manualPage = { tabId: tab.id, url: page.url };
        document.getElementById("manual-page-title").textContent = page.title;
        document.getElementById("manual-page-url").textContent = page.url;
        form.reset();
        query.setCustomValidity("");
        status.hidden = true;
        dialog.showModal();
      } catch {
        notify("保存失败，请重试。", true);
      } finally {
        button.disabled = false;
      }
    });

    query.addEventListener("input", () => query.setCustomValidity(""));
    cancel.addEventListener("click", () => dialog.close());
    dialog.addEventListener("cancel", event => { if (submit.disabled) event.preventDefault(); });
    dialog.addEventListener("close", () => button.focus({ preventScroll: true }));
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const queryText = query.value.trim();
      if (!queryText) {
        query.setCustomValidity("请输入检索词或检索式。");
        query.reportValidity();
        return;
      }
      submit.disabled = cancel.disabled = true;
      status.hidden = true;
      try {
        const result = await chrome.runtime.sendMessage({ type: "save-manual-search", ...manualPage, queryText });
        if (!result?.ok) {
          showError(result?.reason === "changed" ? "网页已切换，请取消后点「保存当前检索」。" : "保存失败，请重试。");
          return;
        }
        dialog.close();
        await saved("已保存手动记录。");
      } catch {
        showError("保存失败，请重试。");
      } finally {
        submit.disabled = cancel.disabled = false;
      }
    });
  },
};
