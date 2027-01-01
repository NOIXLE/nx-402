// Low-level persistence.
//  - Lightweight settings → localStorage
//  - Images (Blobs) → IndexedDB "assets" store (written ONCE, when created)
//  - Session metadata → IndexedDB "meta" store (small JSON, rewritten on every save)
// Saving the session is cheap: photos are never re-encoded or copied again.

import { adopt } from './migrate.js';

const DB_NAME = 'nx-eye-collage';
const DB_VERSION = 1;
const ASSETS = 'assets';
const META = 'meta';
const SESSION_KEY = 'session';

const LEGACY_DB_NAME = 'ScrapStudioCacheDB_v2';
export const SETTINGS_KEY = 'nx-eye.settings.v2';

let dbPromise = null;

function promisifyRequest(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error || new DOMException('Transaction aborted', 'AbortError'));
  });
}

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = adopt('nx-402-collage', DB_NAME, DB_VERSION, [ASSETS, META]).then(() => new Promise((resolve, reject) => {
    if (!('indexedDB' in globalThis)) {
      reject(new Error('IndexedDB is not available'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ASSETS)) db.createObjectStore(ASSETS);
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another tab with a newer version needs to upgrade the schema
      db.onversionchange = () => { db.close(); dbPromise = null; };
      db.onclose = () => { dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
  })).catch((err) => { dbPromise = null; throw err; });
  return dbPromise;
}

export async function putAsset(id, blob) {
  const db = await openDB();
  const tx = db.transaction(ASSETS, 'readwrite');
  tx.objectStore(ASSETS).put(blob, id);
  return transactionDone(tx);
}

export async function getAsset(id) {
  const db = await openDB();
  return promisifyRequest(db.transaction(ASSETS, 'readonly').objectStore(ASSETS).get(id));
}

export async function loadSessionMeta() {
  const db = await openDB();
  return promisifyRequest(db.transaction(META, 'readonly').objectStore(META).get(SESSION_KEY));
}

/**
 * Writes the metadata and, in the SAME transaction, deletes orphaned images.
 * `getKeepSet` is evaluated inside the transaction so it sees the latest state.
 */
export async function writeSession(meta, getKeepSet) {
  const db = await openDB();
  const tx = db.transaction([META, ASSETS], 'readwrite');
  tx.objectStore(META).put(meta, SESSION_KEY);
  const assets = tx.objectStore(ASSETS);
  const keysReq = assets.getAllKeys();
  keysReq.onsuccess = () => {
    const keep = getKeepSet();
    for (const key of keysReq.result) if (!keep.has(key)) assets.delete(key);
  };
  return transactionDone(tx);
}

export async function clearDB() {
  const db = await openDB();
  const tx = db.transaction([META, ASSETS], 'readwrite');
  tx.objectStore(META).clear();
  tx.objectStore(ASSETS).clear();
  return transactionDone(tx);
}

export async function requestPersistentStorage() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch { /* not supported */ }
}

export function isQuotaError(err) {
  return !!err && (err.name === 'QuotaExceededError' || err.code === 22 || /quota/i.test(err.message || ''));
}

// --- Database from the previous single-file version (everything as data URLs) ---
export async function readLegacySession() {
  try {
    if (typeof indexedDB.databases === 'function') {
      const list = await indexedDB.databases();
      if (!list.some((d) => d.name === LEGACY_DB_NAME)) return null;
    }
  } catch { /* keep trying to open it */ }

  return new Promise((resolve) => {
    let req;
    try { req = indexedDB.open(LEGACY_DB_NAME); } catch { resolve(null); return; }
    // If it didn't exist, abort the creation so no empty database is left behind
    req.onupgradeneeded = (e) => {
      if (e.oldVersion === 0) req.transaction.abort();
    };
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('session')) { db.close(); resolve(null); return; }
      const get = db.transaction('session', 'readonly').objectStore('session').get('lastSession');
      get.onsuccess = () => { db.close(); resolve(get.result || null); };
      get.onerror = () => { db.close(); resolve(null); };
    };
    req.onerror = () => resolve(null);
  });
}

export function deleteLegacyDB() {
  try { indexedDB.deleteDatabase(LEGACY_DB_NAME); } catch { /* nothing to do */ }
}

// --- Settings ---
export function loadSettings() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'); } catch { return null; }
}

export function saveSettings(settings) {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* private mode / full */ }
}
