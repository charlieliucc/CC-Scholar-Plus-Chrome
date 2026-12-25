"use strict";

globalThis.CCDoiTextLinks = (() => {
  const excluded = 'button, summary, input, textarea, select, option, script, style, noscript, template, svg, math, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="button"], [role="menuitem"], [hidden], [aria-hidden="true"], .cc-article-shortcuts';
  const skip = `a, [role="link"], ${excluded}`;
  const doiSchemeLink = 'a[href^="doi:" i]';
  const anchors = new Map();
  const fragments = new Map();
  const generated = new WeakSet();
  const pending = new Set();
  const { normalize, textMatches, destination, createLink, shortcuts } = CCArticleLinks;

  function enqueue(node) {
    if ((node.nodeType === Node.ELEMENT_NODE || node.nodeType === Node.TEXT_NODE) && !generated.has(node)) {
      pending.add(node);
    }
  }

  function accepts(node) {
    return node.nodeType === Node.ELEMENT_NODE ? !node.matches(skip)
      : !generated.has(node) && !fragments.has(node) && node.data.includes("10.");
  }

  function linkText(text) {
    const matches = textMatches(text.data);
    if (!matches.length) return;
    const source = text.data;
    const prefix = source.slice(0, matches[0].start);
    const fragment = document.createDocumentFragment();
    let offset = matches[0].start;
    for (const match of matches) {
      if (offset < match.start) fragment.append(source.slice(offset, match.start));
      const link = createLink("cc-doi-text", match.label, match.label);
      link.href = destination(match.doi);
      fragment.append(link);
      offset = match.end;
    }
    if (offset < source.length) fragment.append(source.slice(offset));
    const inserted = Array.from(fragment.childNodes);
    for (const node of inserted) generated.add(node);
    fragments.set(text, { prefix, inserted });
    // Keep the original text node so a publisher's renderer can still update it.
    if (text.data !== prefix) text.data = prefix;
    text.after(fragment);
  }

  function linkAnchor(link) {
    if (link.closest(excluded)) return;
    const original = link.getAttribute("href");
    const href = destination(normalize(original));
    if (!href) return;
    anchors.set(link, { original, href });
    link.setAttribute("href", href);
  }

  function scan(root) {
    const element = root.nodeType === Node.TEXT_NODE ? root.parentElement : root;
    if (!document.body?.contains(root) || !element) return;
    if (element.matches(doiSchemeLink)) linkAnchor(element);
    if (element.closest(skip)) return;
    if (root.nodeType === Node.TEXT_NODE) {
      if (accepts(root)) linkText(root);
      return;
    }
    for (const link of element.querySelectorAll(doiSchemeLink)) linkAnchor(link);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      { acceptNode: node => !accepts(node) ? NodeFilter.FILTER_REJECT
        : node.nodeType === Node.TEXT_NODE ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP });
    const texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);
    for (const text of texts) linkText(text);
  }

  function restore(text, { prefix, inserted }) {
    let sibling = text;
    const contiguous = text.isConnected && inserted.every(node => {
      sibling = sibling.nextSibling;
      while (sibling?.nodeType === Node.ELEMENT_NODE && sibling.matches(shortcuts)) sibling = sibling.nextSibling;
      return sibling === node;
    });
    if (contiguous) {
      if (text.data === prefix) text.data += inserted.map(node => node.textContent).join("");
      for (const node of inserted) node.remove();
    } else {
      for (const node of inserted) {
        if (node.nodeType === Node.ELEMENT_NODE && node.isConnected) node.replaceWith(node.textContent);
        generated.delete(node);
      }
    }
    fragments.delete(text);
  }

  function collect(changes) {
    for (const change of changes) {
      if (change.type === "childList") {
        for (const node of change.addedNodes) enqueue(node);
      } else if (change.type === "characterData") {
        const record = fragments.get(change.target);
        if (!record || record.prefix !== change.target.data) enqueue(change.target);
      } else if (["hidden", "aria-hidden", "contenteditable"].includes(change.attributeName)
        || (change.attributeName === "href" && change.target.matches(doiSchemeLink))) {
        enqueue(change.target);
      }
    }
  }

  function update(enabled) {
    for (const [link, { original, href }] of anchors) {
      if (link.getAttribute("href") !== href) {
        anchors.delete(link);
      } else if (!enabled || !document.body?.contains(link) || link.closest(excluded)) {
        anchors.delete(link);
        link.setAttribute("href", original);
      }
    }
    for (const [text, record] of fragments) {
      if (!enabled || !text.isConnected || text.data !== record.prefix || text.parentElement?.closest(skip)) {
        restore(text, record);
      }
    }
    if (enabled) {
      // If both a parent and its descendants changed, scan their common subtree once.
      for (const root of pending) {
        let covered = false;
        for (let parent = root.parentNode; parent && !covered; parent = parent.parentNode) {
          covered = pending.has(parent);
        }
        if (!covered) scan(root);
      }
    }
    pending.clear();
  }

  return { enqueue, collect, update };
})();
