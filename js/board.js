// Canvas mode: layers, board rendering, selection outline, canvas size and export.
import { els } from './dom.js';
import { state, getSelectedUnlockedLayers, BOARD_LIMITS } from './state.js';
import { clamp, canvasToBlob, saveOrShareBlob, timestampForFile } from './utils.js';
import { showToast, setStatus, getParams, updateSliderFill, updateActionButtons, layerCountLabel } from './ui.js';
import {
  getSelectedLayers, fullySelectedGroups, createGroup, dissolveGroups, duplicateLayers, copyLayers, pasteLayers, normalizeGroups
} from './layers.js';
import { renderLayersList, syncSelectedLayerControls, updateLayerRowMeta } from './layers-panel.js';
import { paintLayers, shadowReach } from './paper-compositor.js';
import { getAsset, registerBlob } from './assets.js';
import { scheduleSave, whenRestored } from './session.js';
import { checkpoint } from './undo.js';
import { applyViewTransform, requestRender, fitBoard } from './viewport.js';

const ACCENT = '#3b82f6';

// --- Per-layer caches (generated on demand) ---
const checkerCache = {};
function getCheckerTile(mode) {
  if (checkerCache[mode]) return checkerCache[mode];
  const size = 24;
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const g = tile.getContext('2d');
  const colors = mode === 'checker-light'
    ? ['#ffffff', '#e5e7eb']
    : mode === 'checker-gray' ? ['#6b7280', '#525866'] : ['#262830', '#1a1c22'];
  g.fillStyle = colors[0];
  g.fillRect(0, 0, size, size);
  g.fillStyle = colors[1];
  g.fillRect(0, 0, size / 2, size / 2);
  g.fillRect(size / 2, size / 2, size / 2, size / 2);
  checkerCache[mode] = tile;
  return tile;
}

function buildAlphaMap(img, w, h) {
  try {
    const sw = Math.max(1, Math.min(256, Math.round(w)));
    const sh = Math.max(1, Math.min(256, Math.round(h)));
    const c = document.createElement('canvas');
    c.width = sw;
    c.height = sh;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, sw, sh);
    return { data: g.getImageData(0, 0, sw, sh).data, sw, sh };
  } catch {
    return null;
  }
}

/**
 * Blue outline on the silhouette's EDGE only. Generated at roughly on-screen
 * resolution (bucketed by zoom) so the stroke looks equally thick at any scale
 * and doesn't cost extra on large images.
 */
function getSilhouetteOutline(layer, dpr) {
  const k = clamp(layer.scale * state.boardScale * dpr, 0.02, 1);
  const bucket = Math.round(Math.log(k) / Math.log(1.25));
  if (layer.outline && layer.outline.bucket === bucket) return layer.outline;

  const res = Math.min(1, Math.pow(1.25, bucket));
  const w = Math.max(1, Math.round(layer.w * res));
  const hgt = Math.max(1, Math.round(layer.h * res));
  const r = 2.5 * dpr;
  const pad = Math.ceil(r) + 2;
  const c = document.createElement('canvas');
  c.width = w + pad * 2;
  c.height = hgt + pad * 2;
  const g = c.getContext('2d');
  const d = r * 0.7;
  const offsets = [[-r, 0], [r, 0], [0, -r], [0, r], [-d, -d], [d, -d], [-d, d], [d, d]];
  for (const [ox, oy] of offsets) g.drawImage(layer.img, pad + ox, pad + oy, w, hgt);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = ACCENT;
  g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = 'destination-out';
  g.drawImage(layer.img, pad, pad, w, hgt);

  layer.outline = { canvas: c, bucket, sx: w / layer.w, sy: hgt / layer.h, pad };
  return layer.outline;
}

/** Axis-aligned bounds of several layers, in canvas units. */
export function layersBounds(layers) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const l of layers) {
    const cos = Math.abs(Math.cos(l.rotation)), sin = Math.abs(Math.sin(l.rotation));
    const hw = ((l.w * cos + l.h * sin) * l.scale) / 2, hh = ((l.w * sin + l.h * cos) * l.scale) / 2;
    x0 = Math.min(x0, l.x - hw); x1 = Math.max(x1, l.x + hw);
    y0 = Math.min(y0, l.y - hh); y1 = Math.max(y1, l.y + hh);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Resize handle of the current selection: { x, y, center, layers }, or null. */
export function getSelectionHandle() {
  const layers = getSelectedUnlockedLayers();
  if (!layers.length) return null;
  if (layers.length === 1) {
    const [l] = layers;
    return { ...getScaleHandlePosition(l), center: { x: l.x, y: l.y }, layers };
  }
  const b = layersBounds(layers);
  return { x: b.x + b.w, y: b.y + b.h, center: { x: b.x + b.w / 2, y: b.y + b.h / 2 }, bounds: b, layers };
}

function getScaleHandlePosition(layer) {
  const hw = (layer.w * layer.scale) / 2;
  const hh = (layer.h * layer.scale) / 2;
  const cos = Math.cos(layer.rotation), sin = Math.sin(layer.rotation);
  return { x: layer.x + hw * cos - hh * sin, y: layer.y + hw * sin + hh * cos };
}

export function hitTestLayer(layer, bx, by) {
  if (layer.locked) return false;
  const dx = bx - layer.x, dy = by - layer.y;
  const cos = Math.cos(-layer.rotation), sin = Math.sin(-layer.rotation);
  const lx = (dx * cos - dy * sin) / layer.scale;
  const ly = (dx * sin + dy * cos) / layer.scale;
  const hw = layer.w / 2, hh = layer.h / 2;
  if (lx < -hw || lx > hw || ly < -hh || ly > hh) return false;
  if (layer.alphaData === null) layer.alphaData = buildAlphaMap(layer.img, layer.w, layer.h) || false;
  const a = layer.alphaData;
  if (a) {
    const px = Math.floor(((lx + hw) / layer.w) * a.sw);
    const py = Math.floor(((ly + hh) / layer.h) * a.sh);
    if (px >= 0 && px < a.sw && py >= 0 && py < a.sh) return a.data[(py * a.sw + px) * 4 + 3] > 20;
  }
  return true;
}

/**
 * Draws the layers on screen. They are composed in whole device pixels, aligned
 * with the canvas (not with the rotated view), limited to the visible area.
 */
function drawBoardLayers(ctx, view) {
  const { dpr } = view;
  const scale = state.boardScale * dpr;
  const ox = state.boardOffsetX * dpr, oy = state.boardOffsetY * dpr;
  const W = view.w * dpr, H = view.h * dpr;
  const cos = Math.cos(state.viewRotation), sin = Math.sin(state.viewRotation);
  const halfW = (W * Math.abs(cos) + H * Math.abs(sin)) / 2, halfH = (W * Math.abs(sin) + H * Math.abs(cos)) / 2;
  const reach = shadowReach(state.boardW, state.boardH) * scale;
  // Visible area ∩ canvas, plus a margin so shadows cast from just outside still show
  const x0 = Math.floor(Math.max(W / 2 - halfW, ox) - reach), y0 = Math.floor(Math.max(H / 2 - halfH, oy) - reach);
  const x1 = Math.ceil(Math.min(W / 2 + halfW, ox + state.boardW * scale) + reach);
  const y1 = Math.ceil(Math.min(H / 2 + halfH, oy + state.boardH * scale) + reach);
  if (x1 <= x0 || y1 <= y0) return;

  const params = getParams();
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (Math.abs(state.viewRotation) > 0.0001) {
    ctx.translate(W / 2, H / 2);
    ctx.rotate(state.viewRotation);
    ctx.translate(-W / 2, -H / 2);
  }
  ctx.translate(x0, y0);
  paintLayers(ctx, state.layers, {
    frame: { w: x1 - x0, h: y1 - y0, scale, tx: ox - x0, ty: oy - y0, quality: 'medium' },
    boardW: state.boardW,
    boardH: state.boardH,
    shadow: params.shadowStrength,
    depth: params.depthStrength,
    rotation: state.viewRotation,
    cache: true
  });
  ctx.restore();
}

export function renderBoard(ctx, view) {
  ctx.clearRect(0, 0, view.w, view.h);
  const bs = state.boardScale;

  ctx.save();
  applyViewTransform(ctx, view.w, view.h);
  ctx.translate(state.boardOffsetX, state.boardOffsetY);
  ctx.scale(bs, bs);

  // Board drop shadow
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  ctx.fillStyle = '#141519';
  ctx.fillRect(0, 0, state.boardW, state.boardH);
  ctx.restore();

  // Background + layers (clipped to the board)
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, state.boardW, state.boardH);
  ctx.clip();
  if (state.boardBg.startsWith('checker-')) {
    const pat = ctx.createPattern(getCheckerTile(state.boardBg), 'repeat');
    if (pat) { ctx.fillStyle = pat; ctx.fillRect(0, 0, state.boardW, state.boardH); }
  } else {
    ctx.fillStyle = state.boardBg;
    ctx.fillRect(0, 0, state.boardW, state.boardH);
  }
  drawBoardLayers(ctx, view);
  ctx.restore();

  // Subtle board border
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 1 / bs;
  ctx.strokeRect(0, 0, state.boardW, state.boardH);

  // Outline of the selected layers
  const framed = fullySelectedGroups(state.selectedLayerIds);
  for (const layer of getSelectedLayers()) {
    // Whole groups only get the frame below: an outline per piece would hide the art
    if (!layer.locked && framed.has(layer.groupId)) continue;
    const o = getSilhouetteOutline(layer, view.dpr);
    const padX = o.pad / o.sx, padY = o.pad / o.sy;
    ctx.save();
    ctx.translate(layer.x, layer.y);
    ctx.rotate(layer.rotation);
    ctx.scale(layer.scale, layer.scale);
    ctx.drawImage(o.canvas, -layer.w / 2 - padX, -layer.h / 2 - padY, o.canvas.width / o.sx, o.canvas.height / o.sy);
    ctx.restore();
  }

  // Resize handle, plus a frame around groups and multiple layers
  const handle = state.dragMode === 'rotate' ? null : getSelectionHandle();
  if (handle) {
    if (handle.bounds) {
      const b = handle.bounds;
      ctx.save();
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 1.25 / bs;
      ctx.setLineDash([6 / bs, 5 / bs]);
      ctx.strokeRect(b.x, b.y, b.w, b.h);
      ctx.restore();
    }
    drawScaleHandle(ctx, handle, bs);
  }

  // Marquee selection
  if (state.dragMode === 'marquee' && state.marqueeRect) {
    const r = state.marqueeRect;
    ctx.fillStyle = 'rgba(59, 130, 246, 0.14)';
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1.5 / bs;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.strokeRect(r.x, r.y, r.w, r.h);
  }

  ctx.restore();
}

function drawScaleHandle(ctx, p, bs) {
  const hr = 11 / bs;
  ctx.save();
  ctx.beginPath();
  ctx.arc(p.x, p.y, hr, 0, Math.PI * 2);
  ctx.fillStyle = ACCENT;
  ctx.fill();
  ctx.lineWidth = 2 / bs;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  const a = hr * 0.42;
  ctx.beginPath();
  ctx.moveTo(p.x - a, p.y - a);
  ctx.lineTo(p.x + a, p.y + a);
  ctx.moveTo(p.x + a * 0.25, p.y + a);
  ctx.lineTo(p.x + a, p.y + a);
  ctx.lineTo(p.x + a, p.y + a * 0.25);
  ctx.moveTo(p.x - a * 0.25, p.y - a);
  ctx.lineTo(p.x - a, p.y - a);
  ctx.lineTo(p.x - a, p.y - a * 0.25);
  ctx.lineWidth = 1.6 / bs;
  ctx.stroke();
  ctx.restore();
}

// --- Layer management ---
export function refreshLayersUI() {
  renderLayersList();
  syncSelectedLayerControls();
  updateActionButtons();
  requestRender();
  if (state.mode === 'canvas') setStatus(layerCountLabel());
}

export function addLayerFromAsset(assetId, { name, kind = 'scrap', dropPos = null } = {}) {
  const asset = getAsset(assetId);
  if (!asset) return null;
  const isRef = kind === 'ref';
  // Default size relative to the canvas: cutouts ~38% of the short side, references fill most of it
  const fit = isRef
    ? Math.min((state.boardW * 0.9) / asset.w, (state.boardH * 0.9) / asset.h, 1)
    : Math.min((Math.min(state.boardW, state.boardH) * 0.38) / Math.max(asset.w, asset.h), 1);

  checkpoint(isRef ? 'Add reference' : 'Add to canvas');
  const layer = {
    id: state.nextLayerId++,
    name: name || (isRef ? 'Reference' : 'Cutout'),
    assetId,
    groupId: null,
    img: asset.img,
    url: asset.url,
    w: asset.w,
    h: asset.h,
    x: dropPos ? dropPos.x : state.boardW / 2,
    y: dropPos ? dropPos.y : state.boardH / 2,
    scale: fit,
    rotation: 0,
    opacity: isRef ? 0.65 : 1,
    locked: isRef,
    isReference: isRef,
    alphaData: null,
    outline: null
  };
  if (isRef) state.layers.unshift(layer);
  else state.layers.push(layer);

  state.selectedLayerId = layer.id;
  state.selectedLayerIds = [layer.id];
  refreshLayersUI();
  scheduleSave();
  showToast(isRef ? 'Reference added (locked)' : 'Cutout added to canvas', 'success');
  return layer;
}

export async function addReferenceFiles(files) {
  await whenRestored();
  for (const file of files) {
    try {
      const asset = await registerBlob(file);
      addLayerFromAsset(asset.id, { name: file.name || 'Reference', kind: 'ref' });
    } catch {
      showToast(`Couldn't read: ${file.name || 'image'}`, 'error');
    }
  }
}

// --- Actions on the selection ---
/** Locks everything selected, or unlocks it if it was all locked already. */
export function toggleSelectedLock() {
  setLocked(getSelectedLayers());
}

export function setLocked(layers) {
  if (!layers.length) return;
  const lock = !layers.every((l) => l.locked);
  const what = layers.length > 1 ? 'layers' : 'layer';
  checkpoint(`${lock ? 'Lock' : 'Unlock'} ${what}`);
  for (const l of layers) l.locked = lock;
  refreshLayersUI();
  scheduleSave();
}

/** Live opacity change (the caller wraps the slider drag in an undo gesture). */
export function setSelectedOpacity(pct) {
  const layers = getSelectedLayers();
  if (!layers.length) return;
  for (const l of layers) {
    l.opacity = pct / 100;
    updateLayerRowMeta(l);
  }
  els.valLayerOpacity.textContent = `${pct}%`;
  updateSliderFill(els.sliderLayerOpacity);
  requestRender();
  scheduleSave();
}

export function deleteSelectedLayers({ label = 'Delete', toast = true } = {}) {
  if (!state.selectedLayerIds.length) return false;
  const removable = new Set(getSelectedUnlockedLayers().map((l) => l.id));
  if (!removable.size) {
    showToast('The selected layers are locked', 'warn');
    return false;
  }
  checkpoint(removable.size > 1 ? `${label} layers` : `${label} layer`);
  state.layers = state.layers.filter((l) => !removable.has(l.id));
  normalizeGroups();
  state.selectedLayerIds = [];
  state.selectedLayerId = null;
  refreshLayersUI();
  scheduleSave();
  if (toast) showToast(removable.size > 1 ? `${removable.size} layers deleted` : 'Layer deleted', 'info');
  return true;
}

export function selectLayers(ids, primary = ids.at(-1) ?? null) {
  state.selectedLayerIds = ids;
  state.selectedLayerId = primary;
}

export function selectAllLayers() {
  selectLayers(state.layers.filter((l) => !l.locked).map((l) => l.id));
  selectLayersUI();
}

const pasteStep = () => Math.min(state.boardW, state.boardH) * 0.025;

export function duplicateSelected() {
  if (!state.selectedLayerIds.length) return;
  checkpoint(state.selectedLayerIds.length > 1 ? 'Duplicate layers' : 'Duplicate layer');
  const step = pasteStep();
  selectLayers(duplicateLayers(state.selectedLayerIds, step, step).map((l) => l.id));
  refreshLayersUI();
  scheduleSave();
}

export function groupSelected() {
  if (state.selectedLayerIds.length < 2) {
    showToast('Select two or more layers to group them (Shift + click)', 'info');
    return;
  }
  checkpoint('Group layers');
  createGroup(state.selectedLayerIds);
  refreshLayersUI();
  scheduleSave();
}

export function ungroupSelected() {
  if (!getSelectedLayers().some((l) => l.groupId != null)) return;
  checkpoint('Ungroup');
  dissolveGroups(state.selectedLayerIds);
  refreshLayersUI();
  scheduleSave();
}

/** Returns false if there was nothing to copy. */
export function copySelected() {
  if (!state.selectedLayerIds.length) return false;
  state.clipboard = copyLayers(state.selectedLayerIds);
  const n = state.clipboard.layers.length;
  showToast(n > 1 ? `${n} layers copied` : 'Layer copied', 'info', { duration: 1400 });
  return true;
}

/** Cut never copies locked layers, because it can't remove them. */
export function cutSelected() {
  const unlocked = getSelectedUnlockedLayers().map((l) => l.id);
  if (unlocked.length) {
    state.clipboard = copyLayers(unlocked);
    state.clipboard.pastes = -1; // the first paste goes back to the same spot
  }
  return deleteSelectedLayers({ label: 'Cut', toast: false });
}

export function pasteClipboard() {
  const clip = state.clipboard;
  if (!clip?.layers.length) return;
  checkpoint(clip.layers.length > 1 ? 'Paste layers' : 'Paste layer');
  clip.pastes++;
  const offset = pasteStep() * clip.pastes;
  selectLayers(pasteLayers(clip, offset, offset).map((l) => l.id));
  refreshLayersUI();
  scheduleSave();
}

export function selectLayersUI() {
  renderLayersList();
  syncSelectedLayerControls();
  requestRender();
}

export function setBoardBackground(bg) {
  if (bg === state.boardBg) return;
  checkpoint('Canvas background');
  state.boardBg = bg;
  requestRender();
  scheduleSave();
}

// --- Canvas size ---
export function syncBoardSizeControls() {
  els.boardWidth.value = String(state.boardW);
  els.boardHeight.value = String(state.boardH);
  const key = `${state.boardW}x${state.boardH}`;
  const preset = [...els.boardPreset.options].some((o) => o.value === key);
  els.boardPreset.value = preset ? key : 'custom';
}

/** Resizes the canvas, keeping the composition centered. */
export function setBoardSize(width, height) {
  const w = clamp(Math.round(Number(width)), BOARD_LIMITS.min, BOARD_LIMITS.max);
  const hgt = clamp(Math.round(Number(height)), BOARD_LIMITS.min, BOARD_LIMITS.max);
  if (!Number.isFinite(w) || !Number.isFinite(hgt)) {
    syncBoardSizeControls();
    return;
  }
  if (w === state.boardW && hgt === state.boardH) {
    syncBoardSizeControls();
    return;
  }
  checkpoint('Canvas size');
  const dx = (w - state.boardW) / 2;
  const dy = (hgt - state.boardH) / 2;
  for (const l of state.layers) {
    l.x += dx;
    l.y += dy;
  }
  state.boardW = w;
  state.boardH = hgt;
  syncBoardSizeControls();
  if (state.mode === 'canvas') {
    fitBoard();
    setStatus(`Canvas ${w} × ${hgt}`);
  }
  scheduleSave();
}

export function initBoard() {
  // Canvas size controls
  els.boardPreset.addEventListener('change', () => {
    const v = els.boardPreset.value;
    if (v === 'custom') {
      els.boardWidth.focus();
      els.boardWidth.select();
      return;
    }
    const [w, hgt] = v.split('x').map(Number);
    setBoardSize(w, hgt);
  });
  const applyInputs = () => setBoardSize(els.boardWidth.value, els.boardHeight.value);
  els.boardWidth.addEventListener('change', applyInputs);
  els.boardHeight.addEventListener('change', applyInputs);
  els.btnSwapBoard.addEventListener('click', () => setBoardSize(state.boardH, state.boardW));
}

export async function exportBoardPng() {
  if (!state.layers.length) {
    showToast('The canvas is empty', 'warn');
    return;
  }
  const out = document.createElement('canvas');
  out.width = state.boardW;
  out.height = state.boardH;
  const g = out.getContext('2d');
  if (!state.boardBg.startsWith('checker-')) {
    g.fillStyle = state.boardBg;
    g.fillRect(0, 0, out.width, out.height);
  }
  try {
    const params = getParams();
    const m = Math.ceil(shadowReach(state.boardW, state.boardH));
    g.translate(-m, -m);
    paintLayers(g, state.layers, {
      frame: { w: out.width + m * 2, h: out.height + m * 2, scale: 1, tx: m, ty: m, quality: 'high' },
      boardW: state.boardW,
      boardH: state.boardH,
      shadow: params.shadowStrength,
      depth: params.depthStrength
    });
    const blob = await canvasToBlob(out);
    const result = await saveOrShareBlob(blob, `nx-402-collage-${timestampForFile()}.png`);
    if (result !== 'cancelled') showToast('PNG exported with transparency', 'success');
  } catch {
    showToast("Couldn't export the PNG (the canvas may be too large for this device)", 'error', { duration: 4000 });
  }
}
