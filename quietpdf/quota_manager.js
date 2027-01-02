(function (root) {
  const FREE_USE_LIMIT = 50;
  const LS_KEY = "qpdf_usage_v1";
  const IDB_NAME = "QuietPDFQuotaDB";
  const IDB_STORE = "meta";
  const IDB_KEY = "used";

  let cachedUsed = 0;
  let initialized = false;

  function readLs() {
    try {
      const v = parseInt(localStorage.getItem(LS_KEY) || "0", 10);
      return Number.isFinite(v) && v >= 0 ? v : 0;
    } catch (_e) {
      return 0;
    }
  }

  function writeLs(val) {
    try {
      localStorage.setItem(LS_KEY, String(Math.max(0, Math.floor(val))));
    } catch (_e) {}
  }

  function openIdb() {
    return new Promise((resolve) => {
      if (typeof indexedDB === "undefined") { resolve(null); return; }
      try {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (_e) {
        resolve(null);
      }
    });
  }

  async function readIdb() {
    const db = await openIdb();
    if (!db) return 0;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, "readonly");
        const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
        req.onsuccess = () => {
          const v = parseInt(req.result || "0", 10);
          db.close();
          resolve(Number.isFinite(v) && v >= 0 ? v : 0);
        };
        req.onerror = () => { db.close(); resolve(0); };
      } catch (_e) {
        try { db.close(); } catch (_err) {}
        resolve(0);
      }
    });
  }

  async function writeIdb(val) {
    const db = await openIdb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).put(Math.max(0, Math.floor(val)), IDB_KEY);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); resolve(); };
      } catch (_e) {
        try { db.close(); } catch (_err) {}
        resolve();
      }
    });
  }

  async function init() {
    const ls = readLs();
    const idb = await readIdb();
    cachedUsed = Math.max(ls, idb);
    initialized = true;
    // Sync both stores if one was cleared
    if (ls !== cachedUsed) writeLs(cachedUsed);
    if (idb !== cachedUsed) await writeIdb(cachedUsed);
    return cachedUsed;
  }

  function getStatus(isPro) {
    if (!initialized) cachedUsed = readLs();
    const used = Math.max(0, Math.floor(cachedUsed));
    const remaining = Math.max(0, FREE_USE_LIMIT - used);
    return {
      isPro: Boolean(isPro),
      used,
      remaining,
      limit: FREE_USE_LIMIT,
      exhausted: !isPro && remaining <= 0
    };
  }

  function canConsume(isPro) {
    if (isPro) return true;
    return !getStatus(false).exhausted;
  }

  async function consumeOne(isPro) {
    if (isPro) return getStatus(true);
    if (!initialized) await init();
    cachedUsed = Math.max(cachedUsed, readLs()) + 1;
    writeLs(cachedUsed);
    await writeIdb(cachedUsed);
    return getStatus(false);
  }

  // Diagnostic/test helper only — never exposed as UI button
  async function setUsed(n) {
    cachedUsed = Math.max(0, Math.floor(Number(n) || 0));
    initialized = true;
    writeLs(cachedUsed);
    await writeIdb(cachedUsed);
    return getStatus(false);
  }

  root.QuietPDFQuota = {
    FREE_USE_LIMIT,
    init,
    getStatus,
    canConsume,
    consumeOne,
    setUsed
  };
})(typeof window !== "undefined" ? window : globalThis);
