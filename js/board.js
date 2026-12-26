// Modo Lienzo: capas, render del tablero, contorno de selección y exportación.
import { els, h, icon } from './dom.js';
import { state, findLayer } from './state.js';
import { clamp, canvasToBlob, saveOrShareBlob, timestampForFile } from './utils.js';
import { showToast, setStatus, getParams, updateSliderFill, updateActionButtons } from './ui.js';
import { getAsset, registerBlob } from './assets.js';
import { scheduleSave, whenRestored } from './session.js';
import { applyViewTransform, requestRender } from './viewport.js';

const ACCENT = '#3b82f6';
const LAYERS_EMPTY_TEXT = 'Arrastra recortes del historial hacia el lienzo o añade una imagen de referencia.';

// --- Cachés por capa (se generan bajo demanda) ---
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
 * Contorno azul solo en la ORILLA de la silueta. Se genera a la resolución
 * aproximada en pantalla (por "cubetas" de zoom) para que el trazo tenga el
 * mismo grosor visual con cualquier escala y no cueste de más en imágenes grandes.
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

// --- Dibujo compartido (pantalla y exportación) ---
function drawLayers(g, params, shadowFactor) {
  for (const layer of state.layers) {
    g.save();
    g.globalAlpha = layer.opacity;
    if (!layer.isReference && params.shadowStrength > 0.01) {
      // shadowBlur/offset no se ven afectados por la transformación: se escalan a mano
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

  // Sombra del tablero
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  ctx.fillStyle = '#141519';
  ctx.fillRect(0, 0, state.boardW, state.boardH);
  ctx.restore();

  // Fondo + capas (recortadas al tablero)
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

  // Borde sutil
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 1 / bs;
  ctx.strokeRect(0, 0, state.boardW, state.boardH);

  // Contorno de las capas seleccionadas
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

  // Asa de redimensionar (una sola capa desbloqueada)
  if (state.selectedLayerIds.length === 1) {
    const sel = findLayer(state.selectedLayerIds[0]);
    if (sel && !sel.locked) drawScaleHandle(ctx, getScaleHandlePosition(sel), bs);
  }

  // Selección por recuadro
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

// --- Gestión de capas ---
function refreshLayersUI() {
  renderLayersList();
  syncSelectedLayerControls();
  updateActionButtons();
  requestRender();
  if (state.mode === 'canvas') setStatus(`${state.layers.length} capa${state.layers.length === 1 ? '' : 's'}`);
}

export function addLayerFromAsset(assetId, { name, kind = 'scrap', dropPos = null } = {}) {
  const asset = getAsset(assetId);
  if (!asset) return null;
  const isRef = kind === 'ref';
  const maxDim = isRef ? state.boardW * 0.72 : 340;
  const layer = {
    id: state.nextLayerId++,
    name: name || (isRef ? 'Referencia' : 'Recorte'),
    assetId,
    img: asset.img,
    url: asset.url,
    w: asset.w,
    h: asset.h,
    x: dropPos ? dropPos.x : state.boardW / 2,
    y: dropPos ? dropPos.y : state.boardH / 2,
    scale: Math.min(maxDim / asset.w, maxDim / asset.h, 1),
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
  showToast(isRef ? 'Referencia añadida (bloqueada)' : 'Recorte añadido al lienzo', 'success');
  return layer;
}

export async function addReferenceFiles(files) {
  await whenRestored();
  for (const file of files) {
    try {
      const asset = await registerBlob(file);
      addLayerFromAsset(asset.id, { name: file.name || 'Referencia', kind: 'ref' });
    } catch {
      showToast(`No se pudo leer: ${file.name || 'imagen'}`, 'error');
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
  return `${layer.isReference ? 'Referencia' : 'Recorte'} · ${Math.round(layer.opacity * 100)}%`;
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
  // De arriba (frontal) a abajo (fondo)
  const rows = [];
  for (let i = state.layers.length - 1; i >= 0; i--) {
    const layer = state.layers[i];
    rows.push(h('div', {
      class: 'layer-row' + (state.selectedLayerIds.includes(layer.id) ? ' selected' : ''),
      draggable: true,
      dataset: { id: layer.id }
    },
    h('span', { class: 'layer-drag', title: 'Arrastrar para reordenar' }, icon('drag_indicator')),
    h('img', { class: 'layer-thumb', src: layer.url, alt: '', draggable: false, decoding: 'async' }),
    h('div', { class: 'layer-info' },
      h('span', { class: 'layer-name', title: layer.name }, layer.name),
      h('span', { class: 'layer-meta' }, layerMetaText(layer))
    ),
    h('div', { class: 'layer-actions' },
      layerButton('up', 'arrow_upward', 'Subir capa'),
      layerButton('down', 'arrow_downward', 'Bajar capa'),
      layerButton('lock', layer.locked ? 'lock' : 'lock_open', layer.locked ? 'Desbloquear' : 'Bloquear', layer.locked ? 'locked' : '')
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
    layer.locked = !layer.locked;
  } else if (act === 'up' && idx < state.layers.length - 1) {
    [state.layers[idx], state.layers[idx + 1]] = [state.layers[idx + 1], state.layers[idx]];
  } else if (act === 'down' && idx > 0) {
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
  sel.locked = !sel.locked;
  refreshLayersUI();
  scheduleSave();
}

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
    showToast('Las capas seleccionadas están bloqueadas', 'warn');
    return;
  }
  state.layers = state.layers.filter((l) => !removable.has(l.id));
  state.selectedLayerIds = [];
  state.selectedLayerId = null;
  refreshLayersUI();
  scheduleSave();
  showToast(removable.size > 1 ? `${removable.size} capas eliminadas` : 'Capa eliminada', 'info');
}

export function selectLayersUI() {
  renderLayersList();
  syncSelectedLayerControls();
  requestRender();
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

  // Reordenar arrastrando filas
  const clearDropMarks = () => list.querySelectorAll('.drag-over-top').forEach((r) => r.classList.remove('drag-over-top'));
  list.addEventListener('dragstart', (e) => {
    const row = e.target.closest('.layer-row');
    if (!row) return;
    state.dragReorderId = Number(row.dataset.id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-layer-id', row.dataset.id); // Firefox lo necesita para iniciar el arrastre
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
    const [moved] = state.layers.splice(fromIdx, 1);
    state.layers.splice(toIdx, 0, moved);
    refreshLayersUI();
    scheduleSave();
  });
  list.addEventListener('dragend', () => {
    state.dragReorderId = null;
    clearDropMarks();
  });
}

export async function exportBoardPng() {
  if (!state.layers.length) {
    showToast('El lienzo está vacío', 'warn');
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
    if (result !== 'cancelled') showToast('PNG exportado con transparencia', 'success');
  } catch {
    showToast('No se pudo exportar el PNG', 'error');
  }
}
