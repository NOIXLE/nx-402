// Undo / redo (Ctrl+Z, Ctrl+Y or Ctrl+Shift+Z).
//
// Snapshot based: each step stores the document as it was before a change:
// open photos, cutout history, layers, groups, canvas background and size.
// Snapshots are cheap because images are referenced by asset id; the Blobs
// themselves are shared and kept alive while any step still needs them
// (see session.js → referencedAssetIds()).
//
// Not part of the document (never undo steps): zoom/pan, view rotation,
// mode, tool, tear sliders and selection changes on their own.
//
// Recording API:
//   checkpoint(label)          call right BEFORE a discrete change
//   beginGesture() / endGesture(label)
//                              wrap continuous changes (drags, sliders);
//                              a step is only recorded if something changed
import { els } from './dom.js';
import { state, isInteracting, serializeLayer } from './state.js';
import { getAsset } from './assets.js';
import { scheduleSave } from './session.js';
import { showToast, setStatus } from './ui.js';

const LIMIT = 100;
const undoStack = [];
const redoStack = [];
let pendingGesture = null;
let dismissFeedback = null;
let onApply = () => {};

/** main.js registers the UI refresh to run after a step is applied (avoids import cycles). */
export function setUndoApplyHandler(fn) {
  onApply = fn;
}

function capture() {
  return {
    sources: state.sources.map(({ id, name, assetId }) => ({ id, name, assetId })),
    activeSourceId: state.activeSourceId,
    history: state.history.map(({ id, assetId, rawPoints, seed, sourceId }) => ({ id, assetId, rawPoints, seed, sourceId })),
    selectedId: state.selectedId,
    layers: state.layers.map(serializeLayer),
    groups: state.groups.map(({ id, name }) => ({ id, name })),
    selectedLayerIds: [...state.selectedLayerIds],
    selectedLayerId: state.selectedLayerId,
    boardBg: state.boardBg,
    boardW: state.boardW,
    boardH: state.boardH
  };
}

/** Compares document content only (selection and lasso points excluded). */
function signature(s) {
  return JSON.stringify([
    s.sources, s.history.map((x) => [x.id, x.assetId, x.seed]), s.layers, s.groups, s.boardBg, s.boardW, s.boardH
  ]);
}

function push(snap, label) {
  snap.label = label;
  undoStack.push(snap);
  if (undoStack.length > LIMIT) undoStack.shift();
  redoStack.length = 0;
  updateUndoButtons();
}

export function checkpoint(label) {
  if (!state.restored) return;
  push(capture(), label);
}

export function beginGesture() {
  if (!state.restored) return;
  pendingGesture = capture();
}

export function endGesture(label) {
  const before = pendingGesture;
  pendingGesture = null;
  if (before && signature(before) !== signature(capture())) push(before, label);
}

export function hasPendingGesture() {
  return pendingGesture !== null;
}

function applySnapshot(snap) {
  const previous = new Map(state.layers.map((l) => [l.id, l]));
  const sizeChanged = snap.boardW !== state.boardW || snap.boardH !== state.boardH;

  state.sources = snap.sources.flatMap((s) => {
    const a = getAsset(s.assetId);
    return a ? [{ ...s, img: a.img, url: a.url, w: a.w, h: a.h }] : [];
  });
  state.history = snap.history.map((x) => ({ ...x }));
  state.selectedId = state.history.some((x) => x.id === snap.selectedId) ? snap.selectedId : (state.history[0]?.id ?? null);

  state.layers = snap.layers.flatMap((l) => {
    const a = getAsset(l.assetId);
    if (!a) return [];
    // Keep the hit-test and outline caches when the image is the same
    const prev = previous.get(l.id);
    const reuse = prev && prev.assetId === l.assetId;
    return [{ ...l, img: a.img, url: a.url, alphaData: reuse ? prev.alphaData : null, outline: reuse ? prev.outline : null }];
  });
  // Collapsing a group is a view preference, not an undo step: keep it as it is now
  const collapsed = new Set(state.groups.filter((g) => g.collapsed).map((g) => g.id));
  state.groups = snap.groups.map((g) => ({ ...g, collapsed: collapsed.has(g.id) }));
  const layerIds = new Set(state.layers.map((l) => l.id));
  state.selectedLayerIds = snap.selectedLayerIds.filter((id) => layerIds.has(id));
  state.selectedLayerId = layerIds.has(snap.selectedLayerId) ? snap.selectedLayerId : (state.selectedLayerIds.at(-1) ?? null);

  state.boardBg = snap.boardBg;
  state.boardW = snap.boardW;
  state.boardH = snap.boardH;

  onApply({ activeSourceId: snap.activeSourceId, sizeChanged });
  scheduleSave();
}

function step(from, to, verb) {
  if (isInteracting() || !from.length) return false;
  const snap = from.pop();
  const current = capture();
  current.label = snap.label;
  to.push(current);
  applySnapshot(snap);
  updateUndoButtons();

  const msg = `${verb}: ${snap.label}`;
  setStatus(msg);
  dismissFeedback?.();
  dismissFeedback = showToast(msg, 'info', { duration: 1400 });
  return true;
}

export const undo = () => step(undoStack, redoStack, 'Undo');
export const redo = () => step(redoStack, undoStack, 'Redo');

export function clearUndoHistory() {
  undoStack.length = 0;
  redoStack.length = 0;
  pendingGesture = null;
  updateUndoButtons();
}

export function undoAssetIds() {
  const ids = new Set();
  for (const snap of [...undoStack, ...redoStack, pendingGesture]) {
    if (!snap) continue;
    for (const s of snap.sources) ids.add(s.assetId);
    for (const x of snap.history) ids.add(x.assetId);
    for (const l of snap.layers) ids.add(l.assetId);
  }
  return ids;
}

export function updateUndoButtons() {
  const u = undoStack.at(-1);
  const r = redoStack.at(-1);
  els.btnUndo.disabled = !u;
  els.btnRedo.disabled = !r;
  els.btnUndo.title = u ? `Undo ${u.label} (Ctrl + Z)` : 'Undo (Ctrl + Z)';
  els.btnRedo.title = r ? `Redo ${r.label} (Ctrl + Y)` : 'Redo (Ctrl + Y)';
  window.dispatchEvent(new CustomEvent('undo-state', { detail: { undo: !!u, redo: !!r } }));
}
