"use strict";

(() => {
  // The session stays in the page even after the popup or settings closes.
  if (globalThis.CCPublisherPicker) return;
  globalThis.CCPublisherPicker = {
    async start() {
      const key = CCSitePage.storageKey;
      const rule = (await chrome.storage.local.get(key))[key]?.[location.origin];
      stop?.();
      stop = mount({ venue: "期刊名称", anchor: "标注位置", issn: "ISSN",
        title: "论文标题", doi: "DOI", authors: "作者", year: "发表年份" }, rule);
      return true;
    },
  };
  let stop;
  function selectorFor(node, multiple) {
    const escape = CSS.escape;
    const stable = (name) => name && name.length < 64 && !/(\d{4}|[a-f\d]{9}|^cc-|^css-|^ng-)/i.test(name);
    const matches = (selector) => {
      if (selector.length > 256) return false;
      const nodes = document.querySelectorAll(selector);
      return multiple ? nodes.length <= 30 && [...nodes].includes(node) : nodes.length === 1 && nodes[0] === node;
    };
    // Prefer a named container over a document-wide match for repeated names.
    const authorGroup =
      multiple &&
      node.parentElement.closest(
        '[class*="authors" i], [class*="byline" i], [class*="author-list" i], [id*="authors" i], [role="list"]'
      );
    let tail = "";
    let fallback = "";
    for (let el = node; el && el !== document.body; el = el.parentElement) {
      const tag = escape(el.localName);
      const parts = [];
      for (const attr of ["itemprop", "data-testid", "data-qa"]) {
        const value = el.getAttribute(attr);
        if (stable(value)) parts.push("[" + attr + "=" + escape(value) + "]");
      }
      for (const name of [...el.classList].filter(stable).slice(0, 4)) parts.push("." + escape(name));
      if (el === node && /^preview-result-header-\d+$/.test(el.id)) parts.unshift('[id^="preview-result-header-"]');
      if (stable(el.id) && (!multiple || el !== node)) parts.push("#" + escape(el.id));
      if ((!multiple && (el !== node || !CCSitePage.official(location))) || (multiple && /^(?:i|cite|strong)$/.test(tag))) parts.push(tag);
      for (const part of parts) {
        const candidate = part + tail;
        if (!matches(candidate)) continue;
        if (!authorGroup || [...document.querySelectorAll(candidate)].every((item) => authorGroup.contains(item)))
          return candidate;
        fallback ||= candidate;
      }
      const same = [...el.parentElement.children].filter(item => item.localName === el.localName);
      const step = parts[0] || (same.length > 1 ? tag + ":nth-of-type(" + (same.indexOf(el) + 1) + ")" : tag);
      tail = " > " + step + tail;
      if (tail.length > 256) break;
    }
    if (fallback) return fallback;
    const path = [];
    for (let el = node; el && el !== document.body; el = el.parentElement) {
      const siblings = [...el.parentElement.children].filter((other) => other.localName === el.localName);
      path.unshift(
        escape(el.localName) + (siblings.length > 1 ? ":nth-of-type(" + (siblings.indexOf(el) + 1) + ")" : "")
      );
      if (matches(path.join(" > "))) return path.join(" > ");
    }
    return "";
  }

  function mount(labels, rule) {
    // A previous extension instance may have been unloaded while picking.
    document.querySelectorAll("cc-publisher-picker[data-cc-picker]").forEach(node => node.remove());
    const host = document.createElement("cc-publisher-picker");
    host.dataset.ccPicker = "true";
    host.style.cssText =
      "all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important";
    const root = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = [
      ":host{color-scheme:light dark}",
      "section{color-scheme:light dark;--accent:light-dark(#58439e,#cebdff);position:fixed;bottom:16px;left:50%;transform:translateX(-50%);width:min(528px,calc(100vw - 24px));box-sizing:border-box;padding:14px 16px;border-radius:18px;background:light-dark(#fffffff5,#27272ff5);backdrop-filter:blur(18px);color:light-dark(#212129,#fafafa);border:1px solid #8884;box-shadow:0 6px 32px #14112a29;font:14px/1.5 -apple-system,BlinkMacSystemFont,system-ui,sans-serif;pointer-events:auto;max-height:90vh;overflow:auto}",
      "section.top{top:16px;bottom:auto} header,footer{display:flex;align-items:center;gap:6px;flex-wrap:wrap} strong{font-size:15px;margin-right:auto} p{margin:9px 0 12px;color:light-dark(#565463,#c8c7d3);font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      "button,select{font:inherit;font-weight:500;color:var(--accent);border:0;border-radius:8px;padding:5px 9px;background:transparent;cursor:pointer}select,button:hover{background:light-dark(#f0ecfa,#403855)}button:disabled{opacity:.45;cursor:default;background:none}button:active{opacity:.7}button:last-child.primary{color:light-dark(white,#251a3e);background:var(--accent);padding-inline:14px}footer button:first-of-type{margin-right:auto}",
      "nav{display:flex;gap:4px;flex-wrap:wrap;margin:8px 0}nav button{font-size:13px;padding:4px 7px;background:light-dark(#f4f3f8,#36353f)}nav button[aria-pressed=true]{background:var(--accent);color:light-dark(white,#251a3e)}p{margin:5px 0 9px}div{font-weight:600;color:var(--accent)}",
      "aside{pointer-events:none;position:fixed;outline:2px solid #8464dc;background:#9466ff1c;border-radius:4px}",
    ].join("\n");
    root.append(style);
    function add(parent, tag, text = "") {
      const node = document.createElement(tag);
      node.textContent = text;
      parent.append(node);
      return node;
    }
    const outline = add(root, "aside");
    outline.hidden = true;
    const panel = add(root, "section");
    panel.setAttribute("aria-label", "添加期刊标签");
    const header = add(panel, "header");
    const title = add(header, "strong", "添加期刊标签");
    const mode = add(header, "select");
    mode.setAttribute("aria-label", "适配区域");
    mode.add(new Option("新增标注区域", "new"));
    mode.add(new Option("修改主区域", "main"));
    rule?.regions?.forEach((item, index) => mode.add(new Option("修改区域 " + (index + 2), String(index))));
    mode.hidden = !(rule?.selectors?.venue || rule?.regions?.length);
    const move = add(header, "button", "移至顶部");
    move.onclick = () => {
      move.textContent = panel.classList.toggle("top") ? "移至底部" : "移至顶部";
    };
    const fields = CCSitePage.official(location)
      ? ["venue", "anchor", "issn", ...CCSitePage.publisherFields.filter(key => labels[key] && !["venue", "anchor", "issn"].includes(key))]
      : CCSitePage.publisherFields;
    let current = fields[0];
    const nav = add(panel, "nav");
    const buttons = new Map();
    for (const key of fields) {
      const button = add(nav, "button", labels[key]);
      buttons.set(key, button);
      button.onclick = () => {
        current = key;
        render();
      };
    }
    const prompt = add(panel, "div");
    prompt.setAttribute("role", "status");
    const message = add(panel, "p");
    const footer = add(panel, "footer");
    const undo = add(footer, "button", "撤销");
    const cancel = add(footer, "button", "取消");
    const done = add(footer, "button", "保存到本网站");
    done.className = "primary";
    const modal = document.querySelector("dialog:modal");
    (modal || document.documentElement).append(host);
    if (host.showPopover) {
      host.popover = "manual";
      host.style.setProperty("margin", "0", "important");
      host.style.setProperty("width", "100vw", "important");
      host.style.setProperty("height", "100vh", "important");
      host.style.setProperty("background", "transparent", "important");
      host.style.setProperty("border", "0", "important");
      host.showPopover();
    }
    const history = [];
    const changes = () => Object.fromEntries(history.map(({ key, selector }) => [key, selector]));
    function render(text) {
      const picked = changes();
      const count = Object.keys(picked).length;
      title.textContent = count ? "添加期刊标签 · 已选 " + count + " 项" : "添加期刊标签";
      undo.disabled = done.disabled = !count;
      for (const [key, button] of buttons) {
        button.textContent = (picked[key] ? "✓ " : "") + labels[key];
        button.setAttribute("aria-pressed", String(key === current));
      }
      prompt.textContent = !current ? "已选完，可保存或重新选择"
        : current === "anchor" ? "默认显示在刊名后，可直接保存或另选标注位置"
        : "请在网页上点击「" + labels[current] + "」" + (picked[current] ? "以重新选择" : "（紫框内）");
      message.textContent = text || "点击上方字段可跳选，只需选有用的项。按 Esc 取消。";
      message.title = message.textContent;
      outline.hidden = true;
    }

    mode.onchange = () => {
      history.length = 0;
      current = "venue";
      render();
    };
    undo.onclick = () => {
      current = history.pop().key;
      render();
    };
    render();
    const controller = new AbortController();
    const removal = new MutationObserver(() => {
      if (!host.isConnected) endSession();
    });
    removal.observe(host.parentNode, { childList: true });
    const options = { capture: true, signal: controller.signal };
    const close = () => {
      if (stop === endSession) stop = undefined;
      controller.abort();
      removal.disconnect();
      host.remove();
    };
    cancel.onclick = close;
    done.onclick = async () => {
      const selectors = changes();
      done.disabled = true;
      const selected = /^\d+$/.test(mode.value) ? Number(mode.value) : mode.value;
      const reply = await chrome.runtime.sendMessage({
        type: "save-picked-region", origin: location.origin, selectors, mode: selected,
      }).catch(() => null);
      if (!reply?.ok) return render(reply?.reason || "保存失败，请重新加载扩展并刷新网页后重试。");
      controller.abort();
      outline.hidden = true;
      panel.replaceChildren();
      add(panel, "strong", "规则已保存，匹配本机期刊目录后显示标签");
      setTimeout(close, 1700);
    };
    function endSession() {
      close();
    }
    window.addEventListener("pagehide", endSession, options);
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Escape") return;
        event.stopImmediatePropagation();
        event.preventDefault();
        close();
      },
      options
    );
    function target(event) {
      if (!current) return null;
      let node = event.target;
      if (
        !(node instanceof HTMLElement) ||
        node.closest(
          "html > head, [role=textbox], input, select, textarea, [contenteditable], .cc-journal-labels, .cc-article-shortcuts"
        ) ||
        node.matches("html, body") ||
        !document.body.contains(node)
      )
        return null;
      if (current === "doi") node = node.closest("a[href], [data-doi]") || node;
      if (current === "title") node = node.closest("h1,h2,[itemprop=headline]") || node;
      return node;
    }
    window.addEventListener(
      "pointermove",
      (event) => {
        const node = target(event);
        outline.hidden = !node;
        if (!node) return;
        const rect = node.getBoundingClientRect();
        Object.assign(outline.style, {
          left: rect.left + "px",
          top: rect.top + "px",
          width: rect.width + "px",
          height: rect.height + "px",
        });
      },
      options
    );
    window.addEventListener(
      "scroll",
      () => {
        outline.hidden = true;
      },
      options
    );
    for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "auxclick"]) {
      window.addEventListener(
        type,
        (event) => {
          if (event.target === host) return;
          event.stopImmediatePropagation();
          event.preventDefault();
          if (type !== "click" || !event.isTrusted) return;
          if (!current) return render();
          const node = target(event);
          if (!node) return render("请点选正文中的可见元素。");
          const key = current;
          const field = ["venue", "anchor", "issn"].includes(key) && CCSitePage.repeatedField(node);
          const selector = field && field.length <= 256 ? field : selectorFor(node, key === "authors");
          if (!selector) return render("无法生成选择器，请换一个元素。");
          const value = key === "anchor" ? node.innerText.trim().slice(0, 60) || "已定位" : CCSitePage.publisherValues({ [key]: selector })[key];
          if (!value) return render("未找到有效的" + labels[key] + "，请重新点选。");
          history.push({ key, selector });
          const picked = changes();
          current = fields.find((name) => !picked[name]);
          const matches = key === "venue" ? document.querySelectorAll(selector).length : 0;
          render("已选" + labels[key] + " · " + (matches ? "本页匹配 " + matches + " 处 · " : "")
            + (field && key === "venue" ? node.innerText.trim() : Array.isArray(value) ? value.join("、") : value));
        },
        options
      );
    }
    return endSession;
  }
})();
