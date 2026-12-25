(() => {
  "use strict";

  const apiPaths = new Set([
    "/api/wosnx/core/runQueryGetRecordsStream",
    "/api/wosnx/core/runQuerySearch",
    "/api/wosnx/core/runQueryRefine",
    "/api/esti/SearchEngine/search",
  ]);
  const eventName = "wos-enhancer:records:v1";
  const recordId = /^[a-z][a-z\d-]*:[\w.-]+$/i;
  const records = new Map();
  const xhrRequests = new WeakMap();

  function supports(input) {
    try {
      const url = new URL(input instanceof Request ? input.url : input, location.href);
      return url.origin === location.origin && apiPaths.has(url.pathname);
    } catch {
      return false;
    }
  }

  function emit(detail) {
    window.dispatchEvent(new CustomEvent(eventName, { detail }));
  }

  function inspectTree(root, updates, counts) {
    const pending = [root];
    while (pending.length) {
      const current = pending.pop();
      if (!current || typeof current !== "object") continue;

      if (typeof current.QueryID === "string" && Number.isSafeInteger(current.RecordsFound)) {
        counts.push([current.QueryID, current.RecordsFound]);
      }

      const ids = [current.ut, current.id?.value, current.colluid].filter(
        id => typeof id === "string" && recordId.test(id),
      );
      if (ids.length) {
        const doi = current.doi ?? current.identifiers?.find?.(id => id?.type === "doi")?.value;
        if (typeof doi === "string" && /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?10\.\d{4,9}\/\S+$/i.test(doi.trim())) {
          for (const id of ids) {
            records.set(id, doi);
            updates.push([id, doi]);
          }
        }
        // Do not treat nested related records as search results.
        continue;
      }

      for (const value of Object.values(current)) {
        if (value && typeof value === "object") pending.push(value);
      }
    }
  }

  function consume(body) {
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        body = body.split("\n").flatMap(line => {
          try {
            return [JSON.parse(line)];
          } catch {
            return [];
          }
        });
      }
    }

    const updates = [];
    const counts = [];
    inspectTree(Array.isArray(body) ? body : [body], updates, counts);

    if (records.size > 5000) {
      for (const id of records.keys()) {
        if (records.size <= 4000) break;
        records.delete(id);
      }
    }
    if (updates.length || counts.length) emit({ updates, counts });
  }

  window.addEventListener("wos-enhancer:ready:v1", () => {
    if (records.size) emit({ updates: [...records] });
  });

  const originalOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...options) {
    xhrRequests.set(this, supports(url) ? url : null);
    return originalOpen.call(this, method, url, ...options);
  };

  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    if (xhrRequests.get(this)) {
      this.addEventListener("load", () => {
        if (this.status >= 200 && this.status < 300 && supports(this.responseURL)) {
          try {
            consume(this.response);
          } catch {
            // The page must keep working even if a response format changes.
          }
        }
      }, { once: true });
    }
    return originalSend.apply(this, args);
  };

  const originalFetch = window.fetch;
  window.fetch = function (input, ...args) {
    const response = originalFetch.call(this, input, ...args);
    if (supports(input)) {
      void response.then(value => {
        if (value.ok && supports(value.url)) return value.clone().text().then(consume);
      }).catch(() => {});
    }
    return response;
  };
})();
