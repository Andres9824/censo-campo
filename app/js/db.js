// Almacenamiento local (IndexedDB): las encuestas quedan en el teléfono aunque no haya señal.
(function () {
  const NAME = 'censo_comunitario', STORE = 'encuestas';
  let dbp = null;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(NAME, 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function tx(mode, fn) {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(STORE, mode); const st = t.objectStore(STORE);
      let out; const r = fn(st); if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  }
  window.DB = {
    all: () => tx('readonly', st => st.getAll()),
    get: id => tx('readonly', st => st.get(id)),
    put: rec => tx('readwrite', st => st.put(rec)),
    del: id => tx('readwrite', st => st.delete(id)),
  };
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
})();
