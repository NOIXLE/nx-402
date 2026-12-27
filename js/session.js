// Saving / restoring the session (photos, history, layers, canvas).
//  - scheduleSave(): debounced save after every change
//  - flushSave(): immediate save (page hidden/closed, or before an update)
//  - Saves are chained, so they are never written out of order
//  - Nothing is saved until the restore finishes (the previous session is never clobbered)
import { state, serializeLayer, BOARD_DEFAULT, BOARD_LIMITS } from './state.js';
import { clamp } from './utils.js';
import * as storage from './storage.js';
import { registerBlob, restoreAsset, getAsset, liveAssetIds, pruneAssets, clearAssets, reportStorageError } from './assets.js';
import { undoAssetIds } from './undo.js';
import { normalizeGroups } from './layers.js';

const SCHEMA_VERSION = 3;
const SAVE_DELAY_MS = 400;

let saveTimer = 0;
let saveChain = Promise.resolve();
let dirty = false;

let resolveRestored;
const restoredPromise = new Promise((resolve) => { resolveRestored = resolve; });
export const whenRestored = () => restoredPromise;

/** Every asset still needed: by the document, an undo/redo step or the copied layers. */
export function referencedAssetIds() {
  const ids = undoAssetIds();
  for (const s of state.sources) ids.add(s.assetId);
  for (const x of state.history) ids.add(x.assetId);
  for (const l of state.layers) ids.add(l.assetId);
  for (const l of state.clipboard?.layers || []) ids.add(l.assetId);
  return ids;
}

function snapshot() {
  return {
    schema: SCHEMA_VERSION,
    sources: state.sources.map(({ id, name, assetId }) => ({ id, name, assetId })),
    activeSourceId: state.activeSourceId,
    nextSourceId: state.nextSourceId,
    history: state.history.map(({ id, assetId, rawPoints, seed, sourceId }) => ({ id, assetId, rawPoints, seed, sourceId })),
    nextId: state.nextId,
    selectedId: state.selectedId,
    layers: state.layers.map(serializeLayer),
    nextLayerId: state.nextLayerId,
    groups: state.groups.map(({ id, name, collapsed }) => ({ id, name, collapsed })),
    nextGroupId: state.nextGroupId,
    selectedLayerId: state.selectedLayerId,
    boardBg: state.boardBg,
    boardW: state.boardW,
    boardH: state.boardH,
    updatedAt: Date.now()
  };
}

export function scheduleSave(delay = SAVE_DELAY_MS) {
  if (!state.restored) return;
  dirty = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, delay);
}

export function flushSave() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  if (!state.restored || !dirty) return saveChain;
  dirty = false;
  // Release unused assets first; the snapshot is taken in this same tick
  pruneAssets(referencedAssetIds());
  const meta = snapshot();
  saveChain = saveChain
    .then(() => storage.writeSession(meta, () => {
      const keep = referencedAssetIds();
      for (const id of liveAssetIds()) keep.add(id);
      return keep;
    }))
    .catch((err) => {
      dirty = true; // retry on the next save
      reportStorageError(err);
    });
  return saveChain;
}

// --- Restore ---
async function migrateLegacySession() {
  const legacy = await storage.readLegacySession();
  if (!legacy) return null;
  try {
    const byDataUrl = new Map();
    const assetFor = async (dataUrl) => {
      if (!dataUrl) return null;
      if (byDataUrl.has(dataUrl)) return byDataUrl.get(dataUrl);
      try {
        const blob = await (await fetch(dataUrl)).blob();
        const entry = await registerBlob(blob);
        byDataUrl.set(dataUrl, entry.id);
        return entry.id;
      } catch {
        byDataUrl.set(dataUrl, null);
        return null;
      }
    };

    const sources = [];
    for (const s of legacy.sources || []) {
      const assetId = await assetFor(s.dataUrl);
      if (assetId) sources.push({ id: s.id, name: s.name || 'Photo', assetId });
    }
    const history = [];
    for (const x of legacy.history || []) {
      const assetId = await assetFor(x.dataUrl);
      if (assetId) history.push({ id: x.id, assetId, rawPoints: x.rawPoints || [], seed: x.seed, sourceId: null });
    }
    const layers = [];
    for (const l of legacy.layers || []) {
      const assetId = await assetFor(l.dataUrl);
      if (!assetId) continue;
      const { dataUrl, ...rest } = l;
      layers.push({ ...rest, assetId });
    }

    const meta = {
      schema: SCHEMA_VERSION,
      sources, history, layers,
      activeSourceId: legacy.activeSourceId,
      nextSourceId: legacy.nextSourceId,
      nextId: legacy.nextId,
      selectedId: legacy.selectedId,
      nextLayerId: legacy.nextLayerId,
      selectedLayerId: legacy.selectedLayerId,
      boardBg: legacy.boardBg,
      updatedAt: Date.now()
    };
    const ids = new Set([...sources, ...history, ...layers].map((x) => x.assetId));
    await storage.writeSession(meta, () => ids);
    storage.deleteLegacyDB();
    return meta;
  } catch (err) {
    console.warn('[Scrap Studio] Could not migrate the previous session', err);
    return null;
  }
}

const maxId = (list) => list.reduce((m, x) => Math.max(m, x.id || 0), 0);
const boardSide = (v, fallback) => (Number.isFinite(v) ? clamp(Math.round(v), BOARD_LIMITS.min, BOARD_LIMITS.max) : fallback);

/**
 * Restores the session into `state`. Returns true if there was anything to restore.
 * The caller refreshes the UI (tabs, history, layers).
 */
export async function restoreSession() {
  let restoredAny = false;
  let hadSession = false;
  try {
    let meta = null;
    try { meta = await storage.loadSessionMeta(); } catch { /* IndexedDB unavailable */ }
    if (!meta) meta = await migrateLegacySession();
    if (!meta) return false;
    hadSession = true;

    if (meta.boardBg) state.boardBg = meta.boardBg;
    state.boardW = boardSide(meta.boardW, BOARD_DEFAULT.w);
    state.boardH = boardSide(meta.boardH, BOARD_DEFAULT.h);

    // Load every image in parallel
    const all = [...(meta.sources || []), ...(meta.history || []), ...(meta.layers || [])];
    const uniqueIds = [...new Set(all.map((x) => x.assetId).filter(Boolean))];
    await Promise.all(uniqueIds.map((id) => restoreAsset(id).catch(() => null)));

    state.sources = (meta.sources || []).flatMap((s) => {
      const a = getAsset(s.assetId);
      return a ? [{ id: s.id, name: s.name || 'Photo', assetId: s.assetId, img: a.img, url: a.url, w: a.w, h: a.h }] : [];
    });
    state.nextSourceId = Math.max(meta.nextSourceId || 1, maxId(state.sources) + 1);

    state.history = (meta.history || []).flatMap((x) => (
      getAsset(x.assetId) ? [{ id: x.id, assetId: x.assetId, rawPoints: x.rawPoints || [], seed: x.seed, sourceId: x.sourceId ?? null }] : []
    ));
    state.nextId = Math.max(meta.nextId || 1, maxId(state.history) + 1);
    state.selectedId = state.history.some((x) => x.id === meta.selectedId) ? meta.selectedId : (state.history[0]?.id ?? null);

    state.layers = (meta.layers || []).flatMap((l) => {
      const a = getAsset(l.assetId);
      return a ? [{ ...l, img: a.img, url: a.url, alphaData: null, outline: null }] : [];
    });
    state.nextLayerId = Math.max(meta.nextLayerId || 1, maxId(state.layers) + 1);
    state.groups = (meta.groups || []).map((g) => ({ id: g.id, name: g.name || 'Group', collapsed: !!g.collapsed }));
    state.nextGroupId = Math.max(meta.nextGroupId || 1, maxId(state.groups) + 1);
    normalizeGroups();
    state.selectedLayerId = state.layers.some((l) => l.id === meta.selectedLayerId) ? meta.selectedLayerId : null;
    state.selectedLayerIds = state.selectedLayerId ? [state.selectedLayerId] : [];

    restoredAny = state.sources.length > 0 || state.history.length > 0 || state.layers.length > 0;
    if (restoredAny) {
      const wanted = state.sources.find((s) => s.id === meta.activeSourceId) || state.sources[state.sources.length - 1];
      state.activeSourceId = wanted ? wanted.id : null;
    }
    return restoredAny;
  } catch (err) {
    console.warn('[Scrap Studio] Could not restore the session', err);
    return false;
  } finally {
    state.restored = true;
    resolveRestored();
    // One cleanup pass: drops images that only the previous visit's undo history was keeping
    if (hadSession) scheduleSave(4000);
  }
}

/** Deletes everything persisted (the caller resets the UI). */
export async function clearPersistedSession() {
  clearTimeout(saveTimer);
  dirty = false;
  await saveChain.catch(() => {});
  try { await storage.clearDB(); } catch (err) { reportStorageError(err); }
  storage.deleteLegacyDB();
  clearAssets();
}
