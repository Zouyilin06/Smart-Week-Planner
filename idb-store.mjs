/**
 * Resilient IndexedDB key-value wrapper & durable offline sync outbox.
 * Pure browser ESM module — falls back silently to localStorage if IndexedDB
 * is unavailable, blocked (private browsing), or throws.
 */

export const IDB_NAME = 'smart-week-planner-db';
export const IDB_VERSION = 1;
export const IDB_STORE = 'kv';

function safeJsonClone(val) {
  try {
    return val === undefined ? undefined : JSON.parse(JSON.stringify(val));
  } catch {
    return undefined;
  }
}

export function createPlannerStorage({
  indexedDBRef = typeof globalThis !== 'undefined' ? globalThis.indexedDB : null,
  localStorageRef = typeof globalThis !== 'undefined' ? globalThis.localStorage : null,
  dbName = IDB_NAME,
  storeName = IDB_STORE
} = {}) {
  let dbPromise = null;
  let idbDisabled = !indexedDBRef || typeof indexedDBRef.open !== 'function';

  const fallbackKey = (key) => `swp-idb-fallback:${key}`;

  function lsGet(key) {
    if (!localStorageRef) return null;
    try {
      const raw = localStorageRef.getItem(fallbackKey(key));
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function lsSet(key, value) {
    if (!localStorageRef) return;
    try {
      if (value === null || value === undefined) localStorageRef.removeItem(fallbackKey(key));
      else localStorageRef.setItem(fallbackKey(key), JSON.stringify(value));
    } catch {
      // ignore quota / sandbox errors
    }
  }

  function openDb() {
    if (idbDisabled) return Promise.resolve(null);
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDBRef.open(dbName, IDB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(storeName)) {
            db.createObjectStore(storeName);
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => {
            try { db.close(); } catch { /* ignore */ }
            dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => {
          idbDisabled = true;
          resolve(null);
        };
        req.onblocked = () => {
          resolve(null);
        };
      } catch {
        idbDisabled = true;
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function idbGet(key) {
    const db = await openDb();
    if (!db) return lsGet(key);
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.get(key);
        req.onsuccess = () => resolve(req.result !== undefined ? req.result : null);
        req.onerror = () => resolve(lsGet(key));
      } catch {
        resolve(lsGet(key));
      }
    });
  }

  async function idbPut(key, value) {
    const cloned = safeJsonClone(value);
    const db = await openDb();
    if (!db) {
      lsSet(key, cloned);
      return false;
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const req = store.put(cloned, key);
        req.onsuccess = () => resolve(true);
        req.onerror = () => {
          lsSet(key, cloned);
          resolve(false);
        };
      } catch {
        lsSet(key, cloned);
        resolve(false);
      }
    });
  }

  async function idbDelete(key) {
    const db = await openDb();
    if (!db) {
      lsSet(key, null);
      return false;
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const req = store.delete(key);
        req.onsuccess = () => resolve(true);
        req.onerror = () => {
          lsSet(key, null);
          resolve(false);
        };
      } catch {
        lsSet(key, null);
        resolve(false);
      }
    });
  }

  return {
    async readKey(key) {
      return idbGet(key);
    },

    async writeKey(key, value) {
      return idbPut(key, value);
    },

    async deleteKey(key) {
      return idbDelete(key);
    },

    async readAll() {
      const [events, tasks, settings, outbox] = await Promise.all([
        idbGet('events'),
        idbGet('tasks'),
        idbGet('settings'),
        idbGet('outbox')
      ]);
      return { events, tasks, settings, outbox };
    },

    async getOutbox() {
      const outbox = await idbGet('outbox');
      if (!outbox || typeof outbox !== 'object') {
        return { pending: false, userId: null, baseVersion: null, updatedAt: null };
      }
      return {
        pending: Boolean(outbox.pending),
        userId: outbox.userId || null,
        baseVersion: Number.isInteger(outbox.baseVersion) ? outbox.baseVersion : null,
        updatedAt: outbox.updatedAt || null
      };
    },

    async markOutboxDirty({ userId = null, baseVersion = null, updatedAt = new Date().toISOString() } = {}) {
      const entry = {
        pending: true,
        userId: userId || null,
        baseVersion: Number.isInteger(baseVersion) ? baseVersion : null,
        updatedAt
      };
      await idbPut('outbox', entry);
      return entry;
    },

    async clearOutbox() {
      const entry = { pending: false, userId: null, baseVersion: null, updatedAt: new Date().toISOString() };
      await idbPut('outbox', entry);
      return entry;
    }
  };
}
