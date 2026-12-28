window.NEROffline = (() => {
  const DB_NAME = 'ner_offline_db';
  const STORE_NAME = 'queued_reports';
  let simulatedOffline = false;
  let fallbackSeq = 0;

  function openDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'local_id', autoIncrement: true });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function enqueueReport(payload) {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const rec = Object.assign({}, payload, { queued_at: new Date().toISOString() });
        const req = store.add(rec);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } catch (_) {
      const fallback = JSON.parse(localStorage.getItem('ner_offline_fallback') || '[]');
      fallbackSeq += 1;
      fallback.push(Object.assign({}, payload, { local_id: `${Date.now()}_${fallbackSeq}` }));
      localStorage.setItem('ner_offline_fallback', JSON.stringify(fallback));
      return fallback.length;
    }
  }

  async function listQueuedReports() {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    } catch (_) {
      return JSON.parse(localStorage.getItem('ner_offline_fallback') || '[]');
    }
  }

  async function removeQueuedReport(localId) {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const req = tx.objectStore(STORE_NAME).delete(localId);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch (_) {
      const fallback = JSON.parse(localStorage.getItem('ner_offline_fallback') || '[]');
      localStorage.setItem(
        'ner_offline_fallback',
        JSON.stringify(fallback.filter((x) => x.local_id !== localId))
      );
    }
  }

  function isEffectivelyOffline() {
    return simulatedOffline || !navigator.onLine;
  }

  function setSimulatedOffline(flag) {
    simulatedOffline = Boolean(flag);
  }

  async function syncQueue(submitFn) {
    if (isEffectivelyOffline()) return { synced: 0, remaining: (await listQueuedReports()).length };
    const items = await listQueuedReports();
    let synced = 0;
    for (const item of items) {
      const clean = Object.assign({}, item);
      const localId = clean.local_id;
      delete clean.local_id;
      delete clean.queued_at;
      try {
        await submitFn(clean);
        await removeQueuedReport(localId);
        synced += 1;
      } catch (_) {
        break;
      }
    }
    const rem = await listQueuedReports();
    return { synced, remaining: rem.length };
  }

  function registerSW() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }

  return {
    registerSW,
    enqueueReport,
    listQueuedReports,
    isEffectivelyOffline,
    setSimulatedOffline,
    syncQueue,
  };
})();
