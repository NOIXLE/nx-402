// In-memory registry of the session's images.
// Every image (source photo, cutout or reference) is an "asset" with a stable id:
// its Blob is stored in IndexedDB once and shared by id between history,
// layers and undo steps (one cutout in 5 layers = a single copy).
import { uid, loadImage } from './utils.js';
import * as storage from './storage.js';
import { showToast } from './ui.js';

const registry = new Map(); // id → { id, blob, url, img, w, h }
let persistRequested = false;
let quotaWarned = false;

export function reportStorageError(err) {
  if (storage.isQuotaError(err)) {
    if (!quotaWarned) {
      quotaWarned = true;
      showToast('Storage is full: free up space with “Clear cache”', 'error', { duration: 5000 });
    }
  } else {
    console.warn('[Scrap Studio] Storage error', err);
  }
}

async function makeEntry(id, blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url);
    return { id, blob, url, img, w: img.naturalWidth || img.width, h: img.naturalHeight || img.height };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

/**
 * Decodes a new Blob, registers it and persists it.
 * IMPORTANT: the caller must add the entity that uses it to the state in the
 * same continuation (no other await in between).
 */
export async function registerBlob(blob, id = uid()) {
  const entry = await makeEntry(id, blob);
  registry.set(id, entry);
  storage.putAsset(id, blob).catch(reportStorageError);
  if (!persistRequested) {
    persistRequested = true;
    storage.requestPersistentStorage();
  }
  return entry;
}

/** Loads a saved asset from IndexedDB (without writing it again). */
export async function restoreAsset(id) {
  if (registry.has(id)) return registry.get(id);
  const blob = await storage.getAsset(id);
  if (!blob) return null;
  try {
    const entry = await makeEntry(id, blob);
    registry.set(id, entry);
    return entry;
  } catch {
    return null;
  }
}

export function getAsset(id) {
  return registry.get(id) || null;
}

export function liveAssetIds() {
  return new Set(registry.keys());
}

/** Releases the URLs of assets nothing uses any more. */
export function pruneAssets(referenced) {
  for (const [id, entry] of registry) {
    if (!referenced.has(id)) {
      URL.revokeObjectURL(entry.url);
      registry.delete(id);
    }
  }
}

export function clearAssets() {
  for (const entry of registry.values()) URL.revokeObjectURL(entry.url);
  registry.clear();
}
