"use strict";

globalThis.CCPdfReader = (() => {
  const mimeType = "application/pdf";
  const embedKey = tabId => "pdfInline:" + tabId;
  const browserParam = "cc-pdf";
  const browserValue = "browser";
  const browserFlag = browserParam + "=" + browserValue;
  const enabledKey = "pdfAutoOpenEnabled";
  const bridgePath = "pdf-open.html";
  const viewerPath = "vendor/pdfjs/web/viewer.html";

  function onlineUrl(value) {
    if (typeof value !== "string" || value.length > 8192) return null;
    const url = URL.parse(value);
    return url && ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url : null;
  }

  function hasPdfExtension(url) {
    return Boolean(url && /\.pdf$/iu.test(url.pathname.replace(/%2e/giu, ".")));
  }

  function localPdfUrl(value) {
    if (typeof value !== "string" || value.length > 8192) return null;
    const url = URL.parse(value);
    return url?.protocol === "file:" && hasPdfExtension(url) ? url : null;
  }

  function viewerUrl(source, excerptId) {
    const viewer = new URL(chrome.runtime.getURL(viewerPath));
    const original = onlineUrl(source) || localPdfUrl(source);
    if (original) {
      if (original.protocol === "file:" && isLocalBrowserUrl(original)) {
        original.searchParams.delete(browserParam, browserValue);
      }
      viewer.hash = original.hash;
      original.hash = "";
      viewer.searchParams.set("src", original.href);
    }
    if (excerptId) viewer.searchParams.set("excerpt", excerptId);
    return viewer.href;
  }

  function isExtensionPage(value, path) {
    return typeof value === "string" && value.split(/[?#]/u)[0] === chrome.runtime.getURL(path);
  }

  async function isViewerSender(sender) {
    if (!isExtensionPage(sender.url, viewerPath)) return false;
    if (sender.frameId === 0) return true;
    if (!Number.isInteger(sender.tab?.id)) return false;
    const key = embedKey(sender.tab.id);
    const { [key]: viewers = {} } = await chrome.storage.session.get(key);
    const destination = sender.url.split("#")[0];
    return Object.values(viewers).some(viewer => viewer?.url === destination);
  }

  function isLocalBrowserUrl(source) {
    return source.searchParams.has(browserParam, browserValue);
  }

  function browserUrl(source) {
    const url = new URL(source);
    if (url.protocol === "file:") {
      // Keep the PDF fragment available for page numbers and named destinations.
      url.searchParams.set(browserParam, browserValue);
      return url.href;
    }
    const hash = url.hash.slice(1);
    if (!hash.split("&").includes(browserFlag)) url.hash = [hash, browserFlag].filter(Boolean).join("&");
    return url.href;
  }

  return { mimeType, embedKey, browserFlag, enabledKey, bridgePath, viewerPath,
    onlineUrl, localPdfUrl, hasPdfExtension, viewerUrl, browserUrl, isLocalBrowserUrl, isExtensionPage, isViewerSender };
})();
