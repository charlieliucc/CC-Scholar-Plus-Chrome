"use strict";

(() => {
  const id = "selection-search";
  const permission = { origins: CCSelectionSearch.origins };
  let queue = Promise.resolve();

  async function update() {
    const [granted, [registered]] = await Promise.all([
      chrome.permissions.contains(permission),
      chrome.scripting.getRegisteredContentScripts({ ids: [id] }),
    ]);
    if (!granted) {
      if (registered) await chrome.scripting.unregisterContentScripts({ ids: [id] });
      return;
    }
    const script = {
      id, matches: permission.origins, runAt: "document_idle",
      js: ["js/jcr-data.js", "js/cnki-core.js", "js/selection-search-settings.js", "js/excerpt-model.js",
        "js/excerpt-anchor.js", "js/excerpt-page.js", "js/selection-search.js"],
      css: ["css/excerpt-page.css"],
    };
    if (!registered) await chrome.scripting.registerContentScripts([script]);
    else if (JSON.stringify(registered.js) !== JSON.stringify(script.js)
        || JSON.stringify(registered.css) !== JSON.stringify(script.css)) {
      await chrome.scripting.updateContentScripts([script]);
    }
  }

  function schedule() {
    const operation = queue.then(update);
    queue = operation.catch(() => {});
    return operation;
  }

  chrome.runtime.onInstalled.addListener(() => void schedule().catch(() => {}));
  chrome.runtime.onStartup.addListener(() => void schedule().catch(() => {}));
  chrome.permissions.onAdded.addListener(() => void schedule().catch(() => {}));
  chrome.permissions.onRemoved.addListener(() => void schedule().catch(() => {}));
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type !== "sync-selection-search" || sender.url?.split(/[?#]/u)[0] !== chrome.runtime.getURL("setting.html")) return false;
    void schedule().then(() => reply({ ok: true }), () => reply({ ok: false }));
    return true;
  });
})();
