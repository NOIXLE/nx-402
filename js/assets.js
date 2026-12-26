// Registro en memoria de las imágenes de la sesión.
// Cada imagen (foto fuente, recorte o referencia) es un "asset" con id estable:
// su Blob se guarda en IndexedDB una sola vez y se comparte por id entre
// historial y capas (un recorte en 5 capas = 1 sola copia).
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
      showToast('Almacenamiento lleno: libera espacio con «Limpiar caché»', 'error', { duration: 5000 });
    }
  } else {
    console.warn('[Scrap Studio] Error de almacenamiento', err);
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
 * Decodifica un Blob nuevo, lo registra y lo persiste.
 * IMPORTANTE: quien llama debe añadir la entidad que lo usa al estado
 * en la misma continuación (sin otros await en medio).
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

/** Carga desde IndexedDB un asset guardado (sin volver a escribirlo). */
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

/** Libera las URLs de los assets que ya no usa nadie. */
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
