"use strict";

globalThis.CCExcerptAnchor = (() => {
  const { context } = CCExcerptModel;
  const excluded = "script, style, template, noscript, input, textarea, select, button, [contenteditable]:not([contenteditable='false']), [hidden], [aria-hidden='true']";
  const blocks = "address, article, aside, blockquote, caption, dd, div, dl, dt, figcaption, figure, footer, h1, h2, h3, h4, h5, h6, header, li, main, nav, p, pre, section, td, th";

  function index(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const visibility = new Map();
    const parts = [];
    const runs = [];
    let length = 0;
    let previousBlock;
    let space = false;
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement;
      if (!visibility.has(parent)) {
        visibility.set(parent, parent && !parent.closest(excluded)
          && getComputedStyle(parent).visibility === "visible"
          && ((parent.checkVisibility?.() ?? true) || getComputedStyle(parent).display === "contents"));
      }
      if (!visibility.get(parent)) continue;
      const block = parent.closest(blocks);
      if (runs.length && block !== previousBlock) space = true;
      previousBlock = block;
      for (const token of node.data.matchAll(/\s+|\S+/gu)) {
        const text = token[0];
        if (/^\s/u.test(text)) {
          space = true;
          continue;
        }
        if (space && length) {
          parts.push(" ");
          length += 1;
        }
        space = false;
        runs.push({ node, from: token.index, to: token.index + text.length, start: length, end: length + text.length });
        parts.push(text);
        length += text.length;
      }
    }
    return { runs, text: parts.join("") };
  }

  function describe({ runs, text }, range) {
    let start;
    let end;
    for (const { node, from, to, start: offset } of runs) {
      if (range.comparePoint(node, from) === 1) break;
      if (range.comparePoint(node, to) === -1) continue;
      const first = range.startContainer === node ? Math.max(from, range.startOffset) : from;
      const last = range.endContainer === node ? Math.min(to, range.endOffset) : to;
      if (last <= first) continue;
      start ??= offset + first - from;
      end = offset + last - from;
    }
    if (start === undefined) return null;
    return { start, exact: text.slice(start, end), prefix: text.slice(Math.max(0, start - context), start),
      suffix: text.slice(end, end + context) };
  }

  function matchContext(expected, actual, reverse) {
    let length = 0;
    while (length < Math.min(expected.length, actual.length)) {
      const a = reverse ? expected.at(-length - 1) : expected[length];
      const b = reverse ? actual.at(-length - 1) : actual[length];
      if (a !== b) break;
      length += 1;
    }
    return length;
  }

  function locate(text, { exact, prefix, suffix }) {
    let best = -1;
    let bestScore = -1;
    let tied = false;
    for (let found = text.indexOf(exact); found !== -1; found = text.indexOf(exact, found + 1)) {
      const end = found + exact.length;
      const before = matchContext(prefix, text.slice(Math.max(0, found - context), found), true);
      const after = matchContext(suffix, text.slice(end, end + context), false);
      const sameBoundaries = before === prefix.length && after === suffix.length
        && (prefix.length || found === 0) && (suffix.length || end === text.length);
      if (!sameBoundaries && before + after < 12) continue;
      const score = before + after + (sameBoundaries ? 1 : 0);
      if (score > bestScore) {
        best = found;
        bestScore = score;
        tied = false;
      } else if (score === bestScore) {
        tied = true;
      }
    }
    return tied ? -1 : best;
  }

  function runAt(runs, position) {
    let left = 0;
    let right = runs.length;
    while (left < right) {
      const middle = (left + right) >>> 1;
      if (runs[middle].end <= position) left = middle + 1;
      else right = middle;
    }
    return runs[left];
  }

  function restore({ runs, text }, quote) {
    const offset = locate(text, quote);
    if (offset < 0) return null;
    const first = runAt(runs, offset);
    const lastIndex = offset + quote.exact.length - 1;
    const last = runAt(runs, lastIndex);
    const range = document.createRange();
    range.setStart(first.node, first.from + offset - first.start);
    range.setEnd(last.node, last.from + lastIndex - last.start + 1);
    return range;
  }

  return { index, describe, restore };
})();
