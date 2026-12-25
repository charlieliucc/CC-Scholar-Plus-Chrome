"use strict";

// Both entry points start the same standalone picker in the selected document.
globalThis.CCStartPublisherPicker = async (tabId, expectedUrl) => {
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId }, files: ["js/site-page.js", "js/article-links.js", "js/publisher-picker.js"],
  });
  const [started] = await chrome.scripting.executeScript({
    target: { tabId, documentIds: [injection.documentId] },
    func: expected => location.href === expected && CCPublisherPicker.start(),
    args: [expectedUrl],
  });
  if (!started?.result) throw new Error("Page changed");
};
