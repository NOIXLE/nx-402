// Modo Cortar: fotos fuente (pestañas), render de la foto + lazo y creación de recortes.
import { els, h, icon } from './dom.js';
import { state, getActiveSource } from './state.js';
import { isImageFile, canvasToBlob, copyImageToClipboard } from './utils.js';
import { showToast, setStatus, getParams, updateActionButtons } from './ui.js';
import { registerBlob } from './assets.js';
import { scheduleSave, whenRestored } from './session.js';
import { applyViewTransform, fitImage, requestRender } from './viewport.js';
import { generateScrapCanvas } from './tear-engine.js';
import { renderHistory } from './history.js';

// --- Render ---
export function renderTear(ctx, view) {
  ctx.clearRect(0, 0, view.w, view.h);
  if (!state.image) return;

  ctx.save();
  applyViewTransform(ctx, view.w, view.h);
  ctx.translate(state.offsetX, state.offsetY);
  ctx.scale(state.scale, state.scale);

  ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 10;
  ctx.drawImage(state.image, 0, 0, state.imgW, state.imgH);
  ctx.shadowColor = 'transparent';

  const pts = state.lassoPoints;
  if (state.isDrawing && pts.length > 1) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
    ctx.fillStyle = 'rgba(59, 130, 246, 0.12)';
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, 2.2 / state.scale);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.stroke();
    ctx.setLineDash([6 / state.scale, 5 / state.scale]);
    ctx.strokeStyle = '#3b82f6';
    ctx.stroke();
  }
  ctx.restore();
}

// --- Pestañas de fotos fuente ---
export function renderSourceTabs() {
  const bar = els.sourceTabsBar;
  if (state.sources.length === 0) {
    bar.classList.add('hidden');
    bar.replaceChildren();
    return;
  }
  if (state.mode === 'tear') bar.classList.remove('hidden');
  bar.replaceChildren(...state.sources.map((src) => h('button', {
    type: 'button',
    class: 'source-tab' + (src.id === state.activeSourceId ? ' active' : ''),
    dataset: { id: src.id },
    'aria-pressed': String(src.id === state.activeSourceId),
    title: src.name
  },
  h('img', { src: src.url, alt: '', draggable: false, decoding: 'async' }),
  h('span', { class: 'source-tab-name' }, src.name),
  h('span', { class: 'source-tab-close', role: 'button', 'aria-label': `Cerrar ${src.name}`, title: 'Cerrar foto' }, icon('close'))
  )));
  bar.querySelector('.source-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

export function initSourceTabs() {
  els.sourceTabsBar.addEventListener('click', (e) => {
    const tab = e.target.closest('.source-tab');
    if (!tab) return;
    const id = Number(tab.dataset.id);
    if (e.target.closest('.source-tab-close')) {
      e.stopPropagation();
      closeSource(id);
    } else {
      switchActiveSource(id);
    }
  });
}

export function switchActiveSource(id) {
  const src = state.sources.find((s) => s.id === id);
  if (!src) return;
  state.activeSourceId = src.id;
  state.image = src.img;
  state.imgW = src.w;
  state.imgH = src.h;
  els.emptyStage.classList.add('hidden');
  renderSourceTabs();
  updateActionButtons();
  if (state.mode === 'tear') {
    fitImage();
    setStatus(`${src.w}×${src.h}`);
  }
}

export function closeSource(id) {
  state.sources = state.sources.filter((s) => s.id !== id);
  if (state.activeSourceId === id) {
    const next = state.sources[state.sources.length - 1];
    if (next) {
      switchActiveSource(next.id);
    } else {
      state.activeSourceId = null;
      state.image = null;
      if (state.mode === 'tear') els.emptyStage.classList.remove('hidden');
      renderSourceTabs();
      requestRender();
      setStatus('Listo');
    }
  } else {
    renderSourceTabs();
  }
  updateActionButtons();
  scheduleSave();
}

export async function addSourceFromBlob(blob, name, toastMsg) {
  await whenRestored();
  let asset;
  try {
    asset = await registerBlob(blob);
  } catch {
    showToast(`No se pudo leer: ${name}`, 'error');
    return null;
  }
  const entry = { id: state.nextSourceId++, name, assetId: asset.id, img: asset.img, url: asset.url, w: asset.w, h: asset.h };
  state.sources.push(entry);
  switchActiveSource(entry.id);
  scheduleSave();
  if (toastMsg !== false) showToast(toastMsg || `Cargada: ${name}`, 'success');
  return entry;
}

export async function addSourceFiles(fileList) {
  const files = Array.from(fileList || []).filter(isImageFile);
  if (!files.length) {
    showToast('Selecciona archivos de imagen válidos', 'error');
    return;
  }
  if (files.length === 1) {
    await addSourceFromBlob(files[0], files[0].name || 'Foto');
    return;
  }
  let loaded = 0;
  for (const f of files) {
    if (await addSourceFromBlob(f, f.name || 'Foto', false)) loaded++;
  }
  if (loaded) showToast(`${loaded} fotos cargadas`, 'success');
}

// --- Recortes ---
const roundPt = (p) => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });

/**
 * Crea un recorte a partir del trazo (o lo regenera con nueva semilla si
 * existingItem viene dado). Se llama dentro del gesto del usuario para que
 * el auto-copiado funcione también en Safari.
 */
export async function commitCutout(rawPoints, existingItem = null) {
  let src;
  if (existingItem) {
    src = existingItem.sourceId != null
      ? state.sources.find((s) => s.id === existingItem.sourceId)
      : getActiveSource();
    if (!src) {
      showToast('La foto original de este recorte ya no está abierta', 'warn');
      return;
    }
  } else {
    src = getActiveSource();
  }
  if (!src) return;

  const seed = (Math.random() * 0x7fffffff) | 0;
  const canvas = generateScrapCanvas(src.img, src.w, src.h, rawPoints, seed, getParams());
  if (!canvas) {
    showToast('Trazo demasiado pequeño', 'warn');
    setStatus('Trazo demasiado pequeño');
    return;
  }

  const blobPromise = canvasToBlob(canvas);
  const copyPromise = els.chkAutoCopy.checked ? copyImageToClipboard(blobPromise) : null;

  let asset;
  try {
    asset = await registerBlob(await blobPromise);
  } catch {
    showToast('No se pudo generar el recorte', 'error');
    return;
  }

  if (existingItem) {
    if (!state.history.includes(existingItem)) return; // se borró mientras tanto
    existingItem.assetId = asset.id;
    existingItem.seed = seed;
  } else {
    const entry = { id: state.nextId++, assetId: asset.id, rawPoints: rawPoints.map(roundPt), seed, sourceId: src.id };
    state.history.unshift(entry);
    state.selectedId = entry.id;
  }
  renderHistory();
  scheduleSave();
  setStatus(existingItem ? 'Variación generada' : 'Recorte creado');

  if (copyPromise) {
    const ok = await copyPromise;
    showToast(ok ? 'Recorte creado y copiado' : 'Recorte guardado (no se pudo copiar)', ok ? 'success' : 'warn');
  } else {
    showToast('Recorte guardado en historial', 'info');
  }
}
