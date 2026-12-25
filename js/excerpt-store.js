"use strict";

globalThis.CCExcerptStore = (() => {
  const model = CCExcerptModel;
  let database;

  function open() {
    if (!database) {
      database = new Promise((resolve, reject) => {
        const request = indexedDB.open("cc-excerpts", 2);
        request.onupgradeneeded = event => {
          const store = event.oldVersion
            ? request.transaction.objectStore("entries")
            : request.result.createObjectStore("entries", { keyPath: "id" });
          if (!event.oldVersion) store.createIndex("source", "source");
          store.createIndex("pdf", "pdf.fingerprint");
        };
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => {
            db.close();
            database = undefined;
          };
          resolve(db);
        };
        request.onerror = () => reject(request.error);
      }).catch(error => {
        database = undefined;
        throw error;
      });
    }
    return database;
  }

  async function run(mode, use) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("entries", mode);
      let result;
      use(transaction.objectStore("entries"), value => { result = value; });
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(transaction.error ?? new Error("Excerpt transaction aborted"));
    });
  }

  function query(method, argument, index) {
    return run("readonly", (store, done) => {
      const request = (index ? store.index(index) : store)[method](argument);
      request.onsuccess = () => done(request.result);
    });
  }

  function save(entry) {
    if (!model.validRecord(entry)) throw new Error("Invalid excerpt");
    return run("readwrite", (store, done) => {
      const request = entry.pdf
        ? store.index("pdf").getAll(entry.pdf.fingerprint)
        : store.index("source").getAll(entry.source);
      request.onsuccess = () => {
        const same = request.result.find(previous => {
          if (entry.pdf) return entry.text === previous.text
            && JSON.stringify(entry.pdf.pages) === JSON.stringify(previous.pdf.pages);
          const { quote } = previous;
          return !previous.pdf && quote.start === entry.quote.start && quote.exact === entry.quote.exact
            && quote.prefix === entry.quote.prefix && quote.suffix === entry.quote.suffix;
        });
        if (!same) {
          store.add(entry);
          done(entry);
        } else if (entry.details && entry.details.color !== (same.details?.color ?? "yellow")) {
          const updated = { ...same, details: { color: entry.details.color, note: same.details?.note ?? "" } };
          store.put(updated);
          done(updated);
        } else {
          done(same);
        }
      };
    });
  }

  function updatePdf(id, fingerprint, details) {
    if (!model.validPdfDetails(details)) throw new Error("Invalid PDF excerpt details");
    return run("readwrite", (store, done) => {
      const request = store.get(id);
      request.onsuccess = () => {
        const current = request.result;
        if (current?.pdf?.fingerprint !== fingerprint) return;
        const updated = { ...current, details };
        store.put(updated);
        done(updated);
      };
    });
  }

  function remove(id) {
    return run("readwrite", (store, done) => {
      const request = store.get(id);
      request.onsuccess = () => {
        if (request.result) store.delete(id);
        done(request.result);
      };
    });
  }

  function merge({ entries }) {
    return run("readwrite", store => {
      for (const entry of entries) {
        const request = store.get(entry.id);
        request.onsuccess = () => {
          if (!request.result) store.add(entry);
        };
      }
    });
  }

  return {
    list: () => query("getAll"), get: id => query("get", id),
    forSource: async source => (await query("getAll", source, "source")).filter(entry => !entry.pdf),
    forPdf: fingerprint => query("getAll", fingerprint, "pdf"), save, updatePdf, remove, merge,
    clear: () => run("readwrite", store => store.clear()),
  };
})();
