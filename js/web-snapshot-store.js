"use strict";

globalThis.CCWebSnapshots = (() => {
  const enabledKey = "webSnapshotsEnabled";
  const isEnabled = value => value !== false;
  const maxArchiveSize = 30 * 1024 * 1024;
  let database;

  function open() {
    if (database) return database;
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open("cc-web-snapshots", 1);
      request.onupgradeneeded = () => {
        const metadata = request.result.createObjectStore("metadata", { keyPath: "id" });
        metadata.createIndex("record", "recordKey");
        request.result.createObjectStore("archives");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(error => {
      database = undefined;
      throw error;
    });
    return database;
  }

  async function run(mode, operation) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(["metadata", "archives"], mode);
      const result = operation(transaction.objectStore("metadata"), transaction.objectStore("archives"));
      transaction.oncomplete = () => resolve(result?.result);
      transaction.onabort = () => reject(transaction.error ?? new Error("Snapshot transaction aborted"));
    });
  }

  function add(metadata, archive) {
    return run("readwrite", (entries, archives) => {
      entries.add(metadata);
      archives.add(archive, metadata.id);
    });
  }

  function removeRecords(keys) {
    return run("readwrite", (entries, archives) => {
      for (const key of keys) {
        const cursorRequest = entries.index("record").openCursor(key);
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor) return;
          archives.delete(cursor.primaryKey);
          cursor.delete();
          cursor.continue();
        };
      }
    });
  }

  function clear() {
    return run("readwrite", (entries, archives) => {
      entries.clear();
      archives.clear();
    });
  }

  return {
    enabledKey, isEnabled, maxArchiveSize, add, removeRecords, clear,
    list: () => run("readonly", entries => entries.getAll()),
    get: id => run("readonly", entries => entries.get(id)),
    forRecord: key => run("readonly", entries => entries.index("record").getAll(key)),
    archive: id => run("readonly", (_entries, archives) => archives.get(id)),
  };
})();
