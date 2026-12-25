(() => {
  "use strict";

  const queryBuilderPath = "/wos/woscc/advanced-search";
  if (location.pathname !== queryBuilderPath) return;

  let stopWaiting = () => {};

  async function run() {
    stopWaiting();
    const hash = location.hash;
    const token = /^#cc-search=([a-f0-9-]{36})$/.exec(hash)?.[1];
    if (!token) return;

    const query = await chrome.runtime.sendMessage({ type: "quick-search-wos", token }).catch(() => null);
    if (!query || location.hash !== hash || location.pathname !== queryBuilderPath) return;

    let filledInput;
    const observer = new MutationObserver(trySubmit);
    const timeout = setTimeout(finish, 25000);
    stopWaiting = finish;

    function finish() {
      observer.disconnect();
      clearTimeout(timeout);
      if (location.hash === hash && location.pathname === queryBuilderPath) {
        history.replaceState(history.state, "", location.pathname + location.search);
      }
    }

    function trySubmit() {
      if (location.pathname !== queryBuilderPath || location.hash !== hash) {
        finish();
        return;
      }

      const input = document.getElementById("advancedSearchInputArea");
      if (!(input instanceof HTMLTextAreaElement) || input.disabled || input.readOnly) return;
      if (input !== filledInput) {
        filledInput = input;
        input.value = query;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        // Let the site's form process the input before checking the button state.
        queueMicrotask(trySubmit);
        return;
      }
      if (input.value !== query) {
        finish();
        return;
      }

      const submit = input.closest("form")?.querySelector('button[data-ta="run-search"]');
      if (!submit || submit.disabled || submit.getAttribute("aria-disabled") === "true") return;
      finish();
      submit.click();
    }

    observer.observe(document, {
      childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "readonly", "aria-disabled"],
    });
    trySubmit();
  }

  void run();
  window.addEventListener("hashchange", () => void run());
})();
