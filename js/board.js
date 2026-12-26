// Canvas mode: layers, board rendering, selection outline, canvas size and export.
import { els, h, icon } from './dom.js';
import { state, findLayer, BOARD_LIMITS } from './state.js';
import { clamp, canvasToBlob, saveOrShareBlob, timestampForFile } from './utils.js';
import { showToast, setStatus, getParams, updateSliderFill, updateActionButtons, layerCountLabel } from './ui.js';
import { getAsset, registerBlob } from './assets.js';
import { scheduleSave, whenRestored } from './session.js';
import { checkpoint } from './undo.js';
import { applyViewTransform, requestRender, fitBoard } from './viewport.js';

const ACCENT = '#3b82f6';
const LAYERS_EMPTY_TEXT = 'Drag cutouts from the history onto the canvas, or add a reference image.';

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

export function getScaleHandlePosition(layer) {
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

// --- Shared drawing (screen and export) ---
function drawLayers(g, params, shadowFactor) {
  for (const layer of state.layers) {
    g.save();
    g.globalAlpha = layer.opacity;
    if (!layer.isReference && params.shadowStrength > 0.01) {
      // shadowBlur/offset ignore the transform matrix, so scale them by hand
      g.shadowColor = `rgba(10, 12, 16, ${0.42 * params.shadowStrength})`;
      g.shadowBlur = (10 + params.shadowStrength * 20) * shadowFactor;
      g.shadowOffsetX = (3 + params.shadowStrength * 5) * shadowFactor;
      g.shadowOffsetY = (5 + params.shadowStrength * 11) * shadowFactor;
    }
    g.translate(layer.x, layer.y);
    g.rotate(layer.rotation);
    g.scale(layer.scale, layer.scale);
    g.drawImage(layer.img, -layer.w / 2, -layer.h / 2, layer.w, layer.h);
    g.restore();
  }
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
  drawLayers(ctx, getParams(), bs * view.dpr);
  ctx.restore();

  // Subtle board border
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 1 / bs;
  ctx.strokeRect(0, 0, state.boardW, state.boardH);

  // Outline of the selected layers
  for (const layer of state.layers) {
    if (!state.selectedLayerIds.includes(layer.id)) continue;
    const o = getSilhouetteOutline(layer, view.dpr);
    const padX = o.pad / o.sx, padY = o.pad / o.sy;
    ctx.save();
    ctx.translate(layer.x, layer.y);
    ctx.rotate(layer.rotation);
    ctx.scale(layer.scale, layer.scale);
    ctx.drawImage(o.canvas, -layer.w / 2 - padX, -layer.h / 2 - padY, o.canvas.width / o.sx, o.canvas.height / o.sy);
    ctx.restore();
  }

  // Resize handle (single unlocked layer)
  if (state.selectedLayerIds.length === 1) {
    const sel = findLayer(state.selectedLayerIds[0]);
    if (sel && !sel.locked) drawScaleHandle(ctx, getScaleHandlePosition(sel), bs);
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

export function syncSelectedLayerControls() {
  const sel = findLayer(state.selectedLayerId);
  els.btnLayerDelete.disabled = state.selectedLayerIds.length === 0;
  els.btnLayerLock.disabled = !sel;
  els.sliderLayerOpacity.disabled = !sel;
  if (sel) {
    const pct = Math.round(sel.opacity * 100);
    els.sliderLayerOpacity.value = pct;
    els.valLayerOpacity.textContent = `${pct}%`;
    els.btnLayerLock.querySelector('.material-symbols-outlined').textContent = sel.locked ? 'lock' : 'lock_open';
  } else {
    els.valLayerOpacity.textContent = '100%';
  }
  updateSliderFill(els.sliderLayerOpacity);
}

function layerMetaText(layer) {
  return `${layer.isReference ? 'Reference' : 'Cutout'} · ${Math.round(layer.opacity * 100)}%`;
}

function layerButton(act, iconName, title, extra = '') {
  return h('button', { type: 'button', class: `layer-btn ${extra}`.trim(), dataset: { act }, title, 'aria-label': title }, icon(iconName));
}

export function renderLayersList() {
  els.layersCount.textContent = String(state.layers.length);
  if (state.layers.length === 0) {
    els.layersList.replaceChildren(h('div', { class: 'history-empty' }, icon('layers'), h('span', {}, LAYERS_EMPTY_TEXT)));
    return;
  }
  // Top (front) to bottom (back)
  const rows = [];
  for (let i = state.layers.length - 1; i >= 0; i--) {
    const layer = state.layers[i];
    rows.push(h('div', {
      class: 'layer-row' + (state.selectedLayerIds.includes(layer.id) ? ' selected' : ''),
      draggable: true,
      dataset: { id: layer.id }
    },
    h('span', { class: 'layer-drag', title: 'Drag to reorder' }, icon('drag_indicator')),
    h('img', { class: 'layer-thumb', src: layer.url, alt: '', draggable: false, decoding: 'async' }),
    h('div', { class: 'layer-info' },
      h('span', { class: 'layer-name', title: layer.name }, layer.name),
      h('span', { class: 'layer-meta' }, layerMetaText(layer))
    ),
    h('div', { class: 'layer-actions' },
      layerButton('up', 'arrow_upward', 'Move layer up'),
      layerButton('down', 'arrow_downward', 'Move layer down'),
      layerButton('lock', layer.locked ? 'lock' : 'lock_open', layer.locked ? 'Unlock' : 'Lock', layer.locked ? 'locked' : '')
    )));
  }
  els.layersList.replaceChildren(...rows);
}

function updateLayerRowMeta(layer) {
  const meta = els.layersList.querySelector(`.layer-row[data-id="${layer.id}"] .layer-meta`);
  if (meta) meta.textContent = layerMetaText(layer);
}

function handleLayerAction(layer, act) {
  const idx = state.layers.indexOf(layer);
  if (act === 'lock') {
    checkpoint(layer.locked ? 'Unlock layer' : 'Lock layer');
    layer.locked = !layer.locked;
  } else if (act === 'up' && idx < state.layers.length - 1) {
    checkpoint('Reorder layers');
    [state.layers[idx], state.layers[idx + 1]] = [state.layers[idx + 1], state.layers[idx]];
  } else if (act === 'down' && idx > 0) {
    checkpoint('Reorder layers');
    [state.layers[idx], state.layers[idx - 1]] = [state.layers[idx - 1], state.layers[idx]];
  } else {
    return;
  }
  refreshLayersUI();
  scheduleSave();
}

export function toggleSelectedLock() {
  const sel = findLayer(state.selectedLayerId);
  if (!sel) return;
  checkpoint(sel.locked ? 'Unlock layer' : 'Lock layer');
  sel.locked = !sel.locked;
  refreshLayersUI();
  scheduleSave();
}

/** Live opacity change (the caller wraps the slider drag in an undo gesture). */
export function setSelectedOpacity(pct) {
  const sel = findLayer(state.selectedLayerId);
  if (!sel) return;
  sel.opacity = pct / 100;
  els.valLayerOpacity.textContent = `${pct}%`;
  updateSliderFill(els.sliderLayerOpacity);
  updateLayerRowMeta(sel);
  requestRender();
  scheduleSave();
}

export function deleteSelectedLayers() {
  if (!state.selectedLayerIds.length) return;
  const removable = new Set(state.layers.filter((l) => state.selectedLayerIds.includes(l.id) && !l.locked).map((l) => l.id));
  if (!removable.size) {
    showToast('The selected layers are locked', 'warn');
    return;
  }
  checkpoint(removable.size > 1 ? 'Delete layers' : 'Delete layer');
  state.layers = state.layers.filter((l) => !removable.has(l.id));
  state.selectedLayerIds = [];
  state.selectedLayerId = null;
  refreshLayersUI();
  scheduleSave();
  showToast(removable.size > 1 ? `${removable.size} layers deleted` : 'Layer deleted', 'info');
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
  const list = els.layersList;

  list.addEventListener('click', (e) => {
    const row = e.target.closest('.layer-row');
    if (!row) return;
    const layer = findLayer(Number(row.dataset.id));
    if (!layer) return;
    const btn = e.target.closest('button[data-act]');
    if (btn) {
      e.stopPropagation();
      handleLayerAction(layer, btn.dataset.act);
      return;
    }
    if (e.shiftKey) {
      state.selectedLayerIds = state.selectedLayerIds.includes(layer.id)
        ? state.selectedLayerIds.filter((id) => id !== layer.id)
        : [...state.selectedLayerIds, layer.id];
    } else {
      state.selectedLayerIds = [layer.id];
    }
    state.selectedLayerId = layer.id;
    selectLayersUI();
  });

  // Reorder by dragging rows
  const clearDropMarks = () => list.querySelectorAll('.drag-over-top').forEach((r) => r.classList.remove('drag-over-top'));
  list.addEventListener('dragstart', (e) => {
    const row = e.target.closest('.layer-row');
    if (!row) return;
    state.dragReorderId = Number(row.dataset.id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-layer-id', row.dataset.id); // Firefox needs data to start the drag
  });
  list.addEventListener('dragover', (e) => {
    const row = e.target.closest('.layer-row');
    if (!row || state.dragReorderId == null || Number(row.dataset.id) === state.dragReorderId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (!row.classList.contains('drag-over-top')) {
      clearDropMarks();
      row.classList.add('drag-over-top');
    }
  });
  list.addEventListener('dragleave', (e) => {
    const row = e.target.closest('.layer-row');
    if (row && !row.contains(e.relatedTarget)) row.classList.remove('drag-over-top');
  });
  list.addEventListener('drop', (e) => {
    const row = e.target.closest('.layer-row');
    clearDropMarks();
    if (!row || state.dragReorderId == null) return;
    e.preventDefault();
    const fromIdx = state.layers.findIndex((l) => l.id === state.dragReorderId);
    const toIdx = state.layers.findIndex((l) => l.id === Number(row.dataset.id));
    state.dragReorderId = null;
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
    checkpoint('Reorder layers');
    const [moved] = state.layers.splice(fromIdx, 1);
    state.layers.splice(toIdx, 0, moved);
    refreshLayersUI();
    scheduleSave();
  });
  list.addEventListener('dragend', () => {
    state.dragReorderId = null;
    clearDropMarks();
  });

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
  drawLayers(g, getParams(), 1);
  try {
    const blob = await canvasToBlob(out);
    const result = await saveOrShareBlob(blob, `scrap-collage-${timestampForFile()}.png`);
    if (result !== 'cancelled') showToast('PNG exported with transparency', 'success');
  } catch {
    showToast("Couldn't export the PNG (the canvas may be too large for this device)", 'error', { duration: 4000 });
  }
}
