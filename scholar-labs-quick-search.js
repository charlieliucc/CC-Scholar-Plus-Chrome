(() => {
  "use strict";

  const entryPath = /^\/scholar_labs\/search\/?$/;
  const sessionPath = /^\/scholar_labs\/search\/session\/\d+\/?$/;
  if (!entryPath.test(location.pathname)) return;

  let activeToken;
  let cancelWaiting = () => {};
  const statusId = "cc-labs-form-submit-status";

  function showManualRecovery(text, query) {
    document.getElementById(statusId)?.remove();
    const notice = document.createElement("div");
    notice.id = statusId;
    Object.assign(notice.style, {
      position: "fixed", bottom: "16px", right: "16px", zIndex: 2147483647,
      maxWidth: "min(360px, 90vw)", padding: "10px 14px", borderRadius: "8px",
      color: "#fff", background: "#303134", font: "14px/1.5 system-ui",
    });
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.textContent = text;
    const copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = "复制问题";
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(query);
        status.textContent = "已复制问题。";
      } catch {
        const field = document.createElement("textarea");
        field.readOnly = true;
        field.value = query;
        field.setAttribute("aria-label", "原问题");
        notice.append(field);
        field.select();
        copy.hidden = true;
        status.textContent = "请选择并复制原问题。";
      }
    };
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.textContent = "关闭";
    dismiss.onclick = () => notice.remove();
    notice.append(status, copy, dismiss);
    document.body.append(notice);
  }

  function clearHash(hash) {
    if (location.hash === hash) history.replaceState(history.state, "", location.pathname + location.search);
  }

  function createBackgroundSession(token, query) {
    const deadline = Date.now() + 25000;
    const abort = new AbortController();
    let timer;
    cancelWaiting = () => {
      clearTimeout(timer);
      abort.abort();
    };

    async function finish(sessionId, reason) {
      if (activeToken !== token || abort.signal.aborted || !entryPath.test(location.pathname)) return;
      const result = await chrome.runtime.sendMessage({ type: "labs-quick-search-session", token, sessionId, reason }).catch(() => null);
      if (!result?.ok && activeToken === token && entryPath.test(location.pathname)) {
        showManualRecovery("尚未确认 Scholar Labs 的检索结果。可复制原问题，查看页面后手动继续。", query);
      }
    }

    async function createSession() {
      if (activeToken !== token || abort.signal.aborted || !entryPath.test(location.pathname)) return;
      const xsrf = document.documentElement.outerHTML.match(/AHQf-[A-Za-z0-9_-]{20,}/)?.[0];
      if (!xsrf) {
        if (Date.now() >= deadline) {
          await finish(null, "timeout");
        } else {
          timer = setTimeout(createSession, 250);
        }
        return;
      }
      try {
        const params = new URLSearchParams(location.search);
        params.set("xsrf", xsrf);
        const res = await fetch("/scholar_labs/search/session_data?" + params.toString(), {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ q: query }).toString(),
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(30000)]),
        });
        if (URL.parse(res.url)?.origin === "https://accounts.google.com" || res.status === 401) {
          await finish(null, "login");
          return;
        }
        if (!res.ok) {
          await finish(null, "unavailable");
          return;
        }
        const sessionId = (await res.text()).match(/"i"\s*:\s*"(\d+)"/)?.[1];
        await finish(sessionId, "unconfirmed");
      } catch (error) {
        await finish(null, error.name === "TimeoutError" ? "timeout" : "unconfirmed");
      }
    }
    void createSession();
  }

  function submitOnPage(token, query, hash) {
    let filledInput;
    let observer;
    let timer;
    let resultTimer;
    let responseSessionId;
    let resultVisibleAt;
    const tellBackground = state => chrome.runtime.sendMessage({ type: "labs-quick-search-page", token, state }).catch(() => false);
    function receiveSession(event) {
      if (event.source !== window || event.origin !== location.origin || event.data?.type !== "cc-labs-page-session"
        || event.data.token !== token || typeof event.data.sessionId !== "string"
        || !/^\d{1,24}$/.test(event.data.sessionId)) return;
      responseSessionId ??= event.data.sessionId;
    }
    function stopWaiting() {
      observer?.disconnect();
      clearTimeout(timer);
      clearInterval(resultTimer);
      window.removeEventListener("message", receiveSession);
    }
    cancelWaiting = stopWaiting;

    function manual(text) {
      stopWaiting();
      clearHash(hash);
      void tellBackground("done");
      showManualRecovery(text, query);
    }

    async function submit(input, button, form) {
      stopWaiting();
      const accepted = await tellBackground("submitted");
      if (activeToken !== token || location.hash !== hash || !entryPath.test(location.pathname)) return;
      if (!accepted || !input.isConnected || input.value !== query
        || (button && (!button.isConnected || button.matches(':disabled, [aria-disabled="true"]')))
        || (!button && (!form.isConnected || !form.checkValidity()))) {
        manual("页面状态已变化。请检查输入框并手动提交。");
        return;
      }
      clearHash(hash);
      const hasResult = globalThis.CCScholarLabsSubmitted?.(token, query);
      window.addEventListener("message", receiveSession);
      try {
        if (typeof button?.click === "function") button.click();
        else if (button) button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
        else HTMLFormElement.prototype.requestSubmit.call(form);
      } catch {
        manual("尚未确认提交。请查看页面后手动继续。");
        return;
      }
      const deadline = Date.now() + 45000;
      resultTimer = setInterval(() => {
        if (activeToken !== token || location.hash) return stopWaiting();
        if (sessionPath.test(location.pathname)) {
          stopWaiting();
          void tellBackground("done");
          return;
        }
        if (!entryPath.test(location.pathname)) return stopWaiting();
        const now = Date.now();
        const ready = hasResult?.();
        if (ready) {
          resultVisibleAt ??= now;
          // Let Scholar Labs apply its own URL first. If it leaves these results
          // on the entry page, reopen the session from the same submission.
          if (responseSessionId && now - resultVisibleAt >= 2000) {
            stopWaiting();
            location.replace("/scholar_labs/search/session/" + responseSessionId + location.search);
            return;
          }
        } else {
          resultVisibleAt = undefined;
        }
        if (now < deadline) return;
        if (ready) {
          stopWaiting();
          void tellBackground("done");
        } else {
          manual("尚未确认检索结果。请查看当前页面，再决定是否手动提交。");
        }
      }, 1000);
    }

    function trySubmit(allowFormFallback = false) {
      if (activeToken !== token || location.hash !== hash || !entryPath.test(location.pathname)) {
        stopWaiting();
        return true;
      }
      const input = document.getElementById("gs_as_i_t")
        || document.querySelector('textarea[aria-label="Ask Scholar"], textarea[aria-label="向 Scholar 提问"]');
      if (!(input instanceof HTMLTextAreaElement) || input.matches(":disabled, [readonly]")) return false;
      if ((filledInput?.isConnected && filledInput.value !== query) || (input.value && input.value !== query)) {
        manual("输入框内容已变化。请核对问题后手动提交。");
        return true;
      }
      if (input !== filledInput) {
        filledInput = input;
        input.focus();
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(input, query);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
      if (!input.isConnected || input.value !== query) return false;

      const form = input.form;
      const primary = document.getElementById("gs_as_i_s");
      const candidates = primary ? [primary] : [...(form?.elements ?? [])].filter(element =>
        (element.type === "submit" || /^(?:search|send|submit|ask|发送|搜尋|搜索)$/i.test(
          (element.getAttribute("aria-label") || element.textContent).trim(),
        )) && (element instanceof HTMLButtonElement || element instanceof HTMLInputElement)
        && element.getClientRects().length);
      if (candidates.length > 1) return false;
      const button = candidates[0];
      if (button?.matches(':disabled, [aria-disabled="true"]')) return false;
      if (!button && (!allowFormFallback || !form || !form.checkValidity()
        || URL.parse(form.action)?.origin !== location.origin || (form.target && form.target !== "_self"))) return false;

      void submit(input, button, form);
      return true;
    }

    if (trySubmit()) return;
    observer = new MutationObserver(() => trySubmit());
    observer.observe(document, {
      childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "aria-disabled", "readonly"],
    });
    // Give the dedicated button time to render before trying the form fallback.
    timer = setTimeout(function waitForForm() {
      if (trySubmit(true)) return;
      timer = setTimeout(() => {
        if (trySubmit(true)) return;
        manual("未能自动提交。请检查当前页面，或复制原问题后手动继续。");
      }, 21000);
    }, 4000);
  }

  async function run() {
    const hash = location.hash;
    const token = entryPath.test(location.pathname) && /^#cc-search=([a-f0-9-]{36})$/.exec(hash)?.[1];
    if (!token) {
      cancelWaiting();
      return;
    }
    if (token === activeToken) return;
    cancelWaiting();
    activeToken = token;
    document.getElementById(statusId)?.remove();
    const result = await chrome.runtime.sendMessage({ type: "quick-search-labs", token }).catch(() => null);
    if (!result || activeToken !== token || !entryPath.test(location.pathname)) return;
    if (!result.query || location.hash !== hash) return;
    if (result.mode === "background") {
      clearHash(hash);
      createBackgroundSession(token, result.query);
    } else if (result.mode === "page") {
      submitOnPage(token, result.query, hash);
    }
  }

  void run();
  window.addEventListener("hashchange", () => void run());
})();
