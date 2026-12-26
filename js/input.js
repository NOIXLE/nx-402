// Entrada: puntero (ratón, lápiz y táctil con pellizco), rueda, teclado,
// arrastrar y soltar, y pegar imágenes desde el portapapeles.
import { els } from './dom.js';
import { state, findLayer, getSelectedUnlockedLayers } from './state.js';
import { clamp, isImageFile, isTextEntryTarget, isInteractiveTarget } from './utils.js';
import { setStatus } from './ui.js';
import { scheduleSave } from './session.js';
import {
  requestRender, screenToImage, screenToBoard, screenToUnrotated,
  zoomAt, fitActive, getViewXform, setViewXform, zoomLimits, canNavigate, updateZoomUI
} from './viewport.js';
import { commitCutout, addSourceFiles } from './tear-mode.js';
import { hitTestLayer, getScaleHandlePosition, deleteSelectedLayers, selectLayersUI, addReferenceFiles } from './board.js';
import { addHistoryItemToBoard, undoLastCutout } from './history.js';
import { setTool } from './modes.js';

const canvas = els.mainCanvas;

function canvasPoint(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

const snapshotLayers = (layers) => layers.map((l) => ({ id: l.id, x: l.x, y: l.y, rotation: l.rotation, scale: l.scale }));
const centroid = (layers) => ({
  x: layers.reduce((s, l) => s + l.x, 0) / layers.length,
  y: layers.reduce((s, l) => s + l.y, 0) / layers.length
});

// --- Cancelar la interacción en curso (Esc, o al empezar un pellizco) ---
function abortInteraction() {
  canvas.classList.remove('mode-panning', 'mode-rotating', 'mode-resizing');
  if (state.isDrawing) {
    state.isDrawing = false;
    state.lassoPoints = [];
    setStatus('Lazo cancelado');
  }
  state.isPanning = false;
  if (state.dragMode && state.dragMode !== 'marquee') scheduleSave();
  state.dragMode = null;
  state.marqueeRect = null;
  requestRender();
}

// --- Pellizco con dos dedos: zoom + desplazamiento ---
function twoPointers() {
  const [a, b] = [...state.pointers.values()];
  return { a, b, dist: Math.max(10, Math.hypot(b.x - a.x, b.y - a.y)), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
}

function startPinch() {
  abortInteraction();
  state.gestureLocked = true;
  if (!canNavigate()) return;
  const { dist, mid } = twoPointers();
  const xf = getViewXform();
  state.pinch = { startDist: dist, startMid: mid, scale0: xf.scale, x0: xf.x, y0: xf.y };
}

function updatePinch() {
  const p = state.pinch;
  const { dist, mid } = twoPointers();
  const [min, max] = zoomLimits();
  const next = clamp(p.scale0 * (dist / p.startDist), min, max);
  const u0 = screenToUnrotated(p.startMid.x, p.startMid.y);
  const u1 = screenToUnrotated(mid.x, mid.y);
  const wx = (u0.x - p.x0) / p.scale0;
  const wy = (u0.y - p.y0) / p.scale0;
  setViewXform(next, u1.x - wx * next, u1.y - wy * next);
}

// --- Puntero ---
function onPointerDown(e) {
  // Quitar el foco de botones para que Espacio no los vuelva a pulsar
  if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) document.activeElement.blur();

  const pt = canvasPoint(e);
  state.pointers.set(e.pointerId, pt);
  try { canvas.setPointerCapture(e.pointerId); } catch { /* puntero ya liberado */ }

  if (state.pointers.size === 2) { startPinch(); return; }
  if (state.pointers.size > 2 || state.gestureLocked) return;

  if (state.isSpaceDown || e.button === 1 || (state.mode === 'tear' && state.tool === 'pan')) {
    state.isPanning = true;
    state.panStart = pt;
    const xf = getViewXform();
    state.panOrigin = { x: xf.x, y: xf.y };
    canvas.classList.add('mode-panning');
    return;
  }

  if (state.mode === 'tear') {
    if (!state.image || e.button !== 0) return;
    state.isDrawing = true;
    state.lassoPoints = [screenToImage(pt.x, pt.y)];
    setStatus('Trazando lazo…');
    requestRender();
    return;
  }

  // ----- Modo Lienzo -----
  const bpt = screenToBoard(pt.x, pt.y);

  // Clic derecho: rotar la selección
  if (e.button === 2) {
    const targets = getSelectedUnlockedLayers();
    if (!targets.length) return;
    const c = centroid(targets);
    state.dragMode = 'rotate';
    state.dragCenter = c;
    state.dragStartAngle = Math.atan2(bpt.y - c.y, bpt.x - c.x);
    state.dragInitialLayers = snapshotLayers(targets);
    canvas.classList.add('mode-rotating');
    return;
  }
  if (e.button !== 0) return;

  // Ctrl/Cmd + clic: redimensionar desde cualquier punto
  if ((e.ctrlKey || e.metaKey) && state.selectedLayerIds.length > 0) {
    const targets = getSelectedUnlockedLayers();
    if (!targets.length) return;
    const c = centroid(targets);
    state.dragMode = 'scale';
    state.dragCenter = c;
    state.dragStartDist = Math.max(10, Math.hypot(bpt.x - c.x, bpt.y - c.y));
    state.dragInitialLayers = snapshotLayers(targets);
    canvas.classList.add('mode-resizing');
    return;
  }

  // Asa circular de redimensionar (área de toque más grande en pantallas táctiles)
  if (state.selectedLayerIds.length === 1) {
    const sel = findLayer(state.selectedLayerIds[0]);
    if (sel && !sel.locked) {
      const hp = getScaleHandlePosition(sel);
      const hitR = (e.pointerType === 'touch' ? 26 : 18) / state.boardScale;
      if (Math.hypot(bpt.x - hp.x, bpt.y - hp.y) <= hitR) {
        state.dragMode = 'scale';
        state.dragCenter = { x: sel.x, y: sel.y };
        state.dragStartDist = Math.max(10, Math.hypot(bpt.x - sel.x, bpt.y - sel.y));
        state.dragInitialLayers = snapshotLayers([sel]);
        canvas.classList.add('mode-resizing');
        return;
      }
    }
  }

  // Selección por silueta (de arriba hacia abajo)
  let hit = null;
  for (let i = state.layers.length - 1; i >= 0; i--) {
    if (hitTestLayer(state.layers[i], bpt.x, bpt.y)) { hit = state.layers[i]; break; }
  }

  if (hit) {
    if (e.shiftKey) {
      state.selectedLayerIds = state.selectedLayerIds.includes(hit.id)
        ? state.selectedLayerIds.filter((id) => id !== hit.id)
        : [...state.selectedLayerIds, hit.id];
    } else {
      if (!state.selectedLayerIds.includes(hit.id)) state.selectedLayerIds = [hit.id];
      // Traer al frente al agarrar
      state.layers = state.layers.filter((l) => l.id !== hit.id);
      state.layers.push(hit);
    }
    state.selectedLayerId = hit.id;
    state.dragMode = 'move';
    state.dragStartBoard = bpt;
    state.dragInitialLayers = snapshotLayers(getSelectedUnlockedLayers());
  } else {
    if (!e.shiftKey) { state.selectedLayerIds = []; state.selectedLayerId = null; }
    state.dragMode = 'marquee';
    state.dragStartBoard = bpt;
    state.marqueeRect = { x: bpt.x, y: bpt.y, w: 0, h: 0 };
  }
  selectLayersUI();
}

function onPointerMove(e) {
  if (!state.pointers.has(e.pointerId)) return;
  const pt = canvasPoint(e);
  state.pointers.set(e.pointerId, pt);

  if (state.pinch) {
    if (state.pointers.size >= 2) updatePinch();
    return;
  }
  if (state.gestureLocked) return;

  if (state.isPanning) {
    const uStart = screenToUnrotated(state.panStart.x, state.panStart.y);
    const uNow = screenToUnrotated(pt.x, pt.y);
    setViewXform(getViewXform().scale, state.panOrigin.x + (uNow.x - uStart.x), state.panOrigin.y + (uNow.y - uStart.y));
    return;
  }

  if (state.mode === 'tear' && state.isDrawing) {
    // Los eventos agrupados dan un trazo más fiel en movimientos rápidos
    const events = e.getCoalescedEvents?.() || [e];
    const minStep = 4 / state.scale;
    let added = false;
    for (const ev of events.length ? events : [e]) {
      const p = canvasPoint(ev);
      const imgPt = screenToImage(p.x, p.y);
      const last = state.lassoPoints[state.lassoPoints.length - 1];
      if (!last || Math.hypot(imgPt.x - last.x, imgPt.y - last.y) >= minStep) {
        state.lassoPoints.push(imgPt);
        added = true;
      }
    }
    if (added) requestRender();
    return;
  }

  if (state.mode !== 'canvas' || !state.dragMode) return;
  const bpt = screenToBoard(pt.x, pt.y);
  const multi = state.dragInitialLayers.length > 1;

  if (state.dragMode === 'move') {
    const dx = bpt.x - state.dragStartBoard.x, dy = bpt.y - state.dragStartBoard.y;
    for (const init of state.dragInitialLayers) {
      const l = findLayer(init.id);
      if (l) { l.x = init.x + dx; l.y = init.y + dy; }
    }
  } else if (state.dragMode === 'scale') {
    const dist = Math.max(10, Math.hypot(bpt.x - state.dragCenter.x, bpt.y - state.dragCenter.y));
    const factor = dist / state.dragStartDist;
    for (const init of state.dragInitialLayers) {
      const l = findLayer(init.id);
      if (!l) continue;
      l.scale = clamp(init.scale * factor, 0.08, 8);
      if (multi) {
        l.x = state.dragCenter.x + (init.x - state.dragCenter.x) * factor;
        l.y = state.dragCenter.y + (init.y - state.dragCenter.y) * factor;
      }
    }
  } else if (state.dragMode === 'rotate') {
    const delta = Math.atan2(bpt.y - state.dragCenter.y, bpt.x - state.dragCenter.x) - state.dragStartAngle;
    const cos = Math.cos(delta), sin = Math.sin(delta);
    for (const init of state.dragInitialLayers) {
      const l = findLayer(init.id);
      if (!l) continue;
      l.rotation = init.rotation + delta;
      if (multi) {
        const dx = init.x - state.dragCenter.x, dy = init.y - state.dragCenter.y;
        l.x = state.dragCenter.x + dx * cos - dy * sin;
        l.y = state.dragCenter.y + dx * sin + dy * cos;
      }
    }
  } else if (state.dragMode === 'marquee') {
    state.marqueeRect = {
      x: Math.min(state.dragStartBoard.x, bpt.x),
      y: Math.min(state.dragStartBoard.y, bpt.y),
      w: Math.abs(bpt.x - state.dragStartBoard.x),
      h: Math.abs(bpt.y - state.dragStartBoard.y)
    };
  }
  requestRender();
}

function endInteraction() {
  canvas.classList.remove('mode-panning', 'mode-rotating', 'mode-resizing');
  if (state.isPanning) { state.isPanning = false; return; }

  if (state.isDrawing) {
    state.isDrawing = false;
    const pts = state.lassoPoints;
    state.lassoPoints = [];
    requestRender();
    if (pts.length >= 4) commitCutout(pts);
    else setStatus('Lazo cancelado');
    return;
  }

  if (state.dragMode === 'marquee' && state.marqueeRect) {
    const r = state.marqueeRect;
    const hits = state.layers.filter((l) => !l.locked && l.x >= r.x && l.x <= r.x + r.w && l.y >= r.y && l.y <= r.y + r.h);
    if (hits.length || r.w > 2 || r.h > 2) {
      const ids = new Set([...state.selectedLayerIds, ...hits.map((l) => l.id)]);
      state.selectedLayerIds = [...ids];
      state.selectedLayerId = hits[hits.length - 1]?.id ?? state.selectedLayerId;
    }
    state.marqueeRect = null;
    state.dragMode = null;
    selectLayersUI();
    return;
  }
  if (state.dragMode) {
    state.dragMode = null;
    scheduleSave();
    selectLayersUI();
  }
}

function onPointerUp(e) {
  if (!state.pointers.has(e.pointerId)) return;
  state.pointers.delete(e.pointerId);
  if (state.pinch || state.gestureLocked) {
    if (state.pointers.size < 2) state.pinch = null;
    if (state.pointers.size === 0) {
      state.gestureLocked = false;
      updateZoomUI();
    }
    return;
  }
  endInteraction();
}

function onWheel(e) {
  e.preventDefault();
  const pt = canvasPoint(e);
  // Zoom continuo: suave con trackpad (muchos eventos pequeños) y con rueda clásica
  const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
  const delta = clamp(e.deltaY * unit, -300, 300);
  // Pellizco en trackpad = ctrlKey + deltas pequeños → más sensibilidad
  const base = e.ctrlKey && Math.abs(delta) < 50 ? 1.01 : 1.0015;
  zoomAt(pt.x, pt.y, Math.pow(base, -delta));
}

// --- Teclado ---
function onKeyDown(e) {
  if (isTextEntryTarget(e.target)) return;
  const mod = e.ctrlKey || e.metaKey;

  if (e.code === 'Space') {
    // Sobre un control enfocado, Espacio conserva su función nativa
    if (isInteractiveTarget(e.target)) return;
    e.preventDefault();
    if (!state.isSpaceDown) {
      state.isSpaceDown = true;
      canvas.classList.add('mode-pan');
    }
    return;
  }
  if (mod && e.key === '0') { e.preventDefault(); fitActive(); return; }
  if (mod && !e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
    if (state.mode === 'tear' && !state.isDrawing) { e.preventDefault(); undoLastCutout(); }
    return;
  }
  if (mod || e.altKey) return;

  if (e.key === 'l' || e.key === 'L') setTool('lasso');
  else if (e.key === 'h' || e.key === 'H') setTool('pan');
  else if ((e.key === 'Backspace' || e.key === 'Delete') && state.mode === 'canvas') {
    e.preventDefault();
    deleteSelectedLayers();
  } else if (e.key === 'Escape') {
    abortInteraction();
  } else if (e.key === '+' || e.key === '=') {
    zoomAt(canvas.clientWidth / 2, canvas.clientHeight / 2, 1.2);
  } else if (e.key === '-') {
    zoomAt(canvas.clientWidth / 2, canvas.clientHeight / 2, 1 / 1.2);
  }
}

function releaseSpace() {
  if (!state.isSpaceDown) return;
  state.isSpaceDown = false;
  canvas.classList.toggle('mode-pan', state.mode === 'tear' && state.tool === 'pan');
}

// --- Arrastrar y soltar ---
const hasType = (e, type) => Array.from(e.dataTransfer?.types || []).includes(type);

function initDragAndDrop() {
  const vp = els.appViewport;
  let depth = 0;
  const clear = () => { depth = 0; els.emptyStage.classList.remove('drag-over'); };

  vp.addEventListener('dragenter', (e) => {
    if (!hasType(e, 'Files') && !hasType(e, 'application/x-scrap-id')) return;
    e.preventDefault();
    depth++;
    if (state.mode === 'tear' && hasType(e, 'Files')) els.emptyStage.classList.add('drag-over');
  });
  vp.addEventListener('dragover', (e) => {
    if (!hasType(e, 'Files') && !hasType(e, 'application/x-scrap-id')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  vp.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if (depth === 0) els.emptyStage.classList.remove('drag-over');
  });
  vp.addEventListener('drop', (e) => {
    const scrapId = e.dataTransfer?.getData('application/x-scrap-id');
    const files = Array.from(e.dataTransfer?.files || []).filter(isImageFile);
    clear();
    if (!scrapId && !files.length) return;
    e.preventDefault();

    if (scrapId) {
      const item = state.history.find((x) => String(x.id) === scrapId);
      if (!item) return;
      const pt = canvasPoint(e);
      addHistoryItemToBoard(item, state.mode === 'canvas' ? screenToBoard(pt.x, pt.y) : null);
      return;
    }
    if (state.mode === 'canvas') addReferenceFiles(files);
    else addSourceFiles(files);
  });
  // Evitar que el navegador abra la imagen si se suelta fuera del área
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => { e.preventDefault(); clear(); });
}

// --- Pegar (Ctrl+V) ---
function initPaste() {
  document.addEventListener('paste', (e) => {
    if (isTextEntryTarget(e.target)) return;
    const files = Array.from(e.clipboardData?.files || []).filter(isImageFile);
    if (!files.length) return;
    e.preventDefault();
    const stamp = new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const named = files.map((f, i) => (f.name && f.name !== 'image.png'
      ? f
      : new File([f], `Pegada ${stamp}${files.length > 1 ? ` (${i + 1})` : ''}.png`, { type: f.type })));
    if (state.mode === 'canvas') addReferenceFiles(named);
    else addSourceFiles(named);
  });
}

export function initInput() {
  canvas.addEventListener('contextmenu', (e) => { if (state.mode === 'canvas') e.preventDefault(); });
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', (e) => { if (e.code === 'Space') releaseSpace(); });
  window.addEventListener('blur', releaseSpace);

  initDragAndDrop();
  initPaste();
}
