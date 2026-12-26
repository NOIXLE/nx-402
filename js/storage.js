// Capa de persistencia de bajo nivel.
//  - Ajustes ligeros → localStorage
//  - Imágenes (Blobs) → IndexedDB, almacén "assets" (se escriben UNA vez al crearse)
//  - Metadatos de la sesión → IndexedDB, almacén "meta" (JSON pequeño, se reescribe en cada guardado)
// Así guardar la sesión es barato: nunca se vuelven a codificar ni copiar las fotos.

const DB_NAME = 'ScrapStudio';
const DB_VERSION = 1;
const ASSETS = 'assets';
const META = 'meta';
const SESSION_KEY = 'session';

const LEGACY_DB_NAME = 'ScrapStudioCacheDB_v2';
export const SETTINGS_KEY = 'scrapStudio.settings.v2';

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
    tx.onabort = tx.onerror = () => reject(tx.error || new DOMException('Transacción abortada', 'AbortError'));
  });
}

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in globalThis)) {
      reject(new Error('IndexedDB no disponible'));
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
      // Otra pestaña con una versión más nueva necesita actualizar el esquema
      db.onversionchange = () => { db.close(); dbPromise = null; };
      db.onclose = () => { dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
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
 * Escribe los metadatos y, en la MISMA transacción, borra las imágenes huérfanas.
 * `getKeepSet` se evalúa dentro de la transacción para usar el estado más reciente.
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
  } catch { /* no soportado */ }
}

export function isQuotaError(err) {
  return !!err && (err.name === 'QuotaExceededError' || err.code === 22 || /quota/i.test(err.message || ''));
}

// --- Base de datos de la versión anterior (todo en data URLs) ---
export async function readLegacySession() {
  try {
    if (typeof indexedDB.databases === 'function') {
      const list = await indexedDB.databases();
      if (!list.some((d) => d.name === LEGACY_DB_NAME)) return null;
    }
  } catch { /* seguir intentando abrirla */ }

  return new Promise((resolve) => {
    let req;
    try { req = indexedDB.open(LEGACY_DB_NAME); } catch { resolve(null); return; }
    // Si no existía, abortar la creación para no dejar una base vacía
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
  try { indexedDB.deleteDatabase(LEGACY_DB_NAME); } catch { /* nada */ }
}

// --- Ajustes ---
export function loadSettings() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'); } catch { return null; }
}

export function saveSettings(settings) {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* modo privado / lleno */ }
}
