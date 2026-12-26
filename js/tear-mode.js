// Cut mode: source photos (tabs), photo + lasso rendering and cutout creation.
import { els, h, icon } from './dom.js';
import { state, getActiveSource } from './state.js';
import { isImageFile, canvasToBlob, copyImageToClipboard } from './utils.js';
import { showToast, setStatus, getParams, updateActionButtons } from './ui.js';
import { registerBlob } from './assets.js';
import { scheduleSave, whenRestored } from './session.js';
import { checkpoint } from './undo.js';
import { applyViewTransform, fitImage, requestRender } from './viewport.js';
import { generateScrapCanvas } from './tear-engine.js';
import { renderHistory } from './history.js';

// --- Rendering ---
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

// --- Source photo tabs ---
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
  h('span', { class: 'source-tab-close', role: 'button', 'aria-label': `Close ${src.name}`, title: 'Close photo' }, icon('close'))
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

/**
 * Makes the UI match state.sources after they changed (close, undo/redo).
 * Keeps the current view if the active photo didn't change.
 */
export function syncActiveSource(preferredId) {
  const target = state.sources.find((s) => s.id === preferredId) || state.sources[state.sources.length - 1] || null;
  if (!target) {
    state.activeSourceId = null;
    state.image = null;
    state.imgW = 0;
    state.imgH = 0;
    if (state.mode === 'tear') {
      els.emptyStage.classList.remove('hidden');
      setStatus('Ready');
    }
    renderSourceTabs();
    updateActionButtons();
    requestRender();
    return;
  }
  if (target.id === state.activeSourceId && state.image === target.img) {
    renderSourceTabs();
    updateActionButtons();
    requestRender();
    return;
  }
  switchActiveSource(target.id);
}

export function closeSource(id) {
  if (!state.sources.some((s) => s.id === id)) return;
  checkpoint('Close photo');
  const wasActive = state.activeSourceId === id;
  state.sources = state.sources.filter((s) => s.id !== id);
  syncActiveSource(wasActive ? null : state.activeSourceId);
  scheduleSave();
}

export async function addSourceFromBlob(blob, name, toastMsg) {
  await whenRestored();
  let asset;
  try {
    asset = await registerBlob(blob);
  } catch {
    showToast(`Couldn't read: ${name}`, 'error');
    return null;
  }
  checkpoint('Open photo');
  const entry = { id: state.nextSourceId++, name, assetId: asset.id, img: asset.img, url: asset.url, w: asset.w, h: asset.h };
  state.sources.push(entry);
  switchActiveSource(entry.id);
  scheduleSave();
  if (toastMsg !== false) showToast(toastMsg || `Opened: ${name}`, 'success');
  return entry;
}

export async function addSourceFiles(fileList) {
  const files = Array.from(fileList || []).filter(isImageFile);
  if (!files.length) {
    showToast('Choose valid image files', 'error');
    return;
  }
  if (files.length === 1) {
    await addSourceFromBlob(files[0], files[0].name || 'Photo');
    return;
  }
  let loaded = 0;
  for (const f of files) {
    if (await addSourceFromBlob(f, f.name || 'Photo', false)) loaded++;
  }
  if (loaded) showToast(`${loaded} photos opened`, 'success');
}

// --- Cutouts ---
const roundPt = (p) => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });

/**
 * Creates a cutout from the lasso stroke (or re-rolls it with a new seed when
 * existingItem is given). Called inside the user gesture so auto-copy also
 * works in Safari.
 */
export async function commitCutout(rawPoints, existingItem = null) {
  let src;
  if (existingItem) {
    src = existingItem.sourceId != null
      ? state.sources.find((s) => s.id === existingItem.sourceId)
      : getActiveSource();
    if (!src) {
      showToast("This cutout's original photo is no longer open", 'warn');
      return;
    }
  } else {
    src = getActiveSource();
  }
  if (!src) return;

  const seed = (Math.random() * 0x7fffffff) | 0;
  const canvas = generateScrapCanvas(src.img, src.w, src.h, rawPoints, seed, getParams());
  if (!canvas) {
    showToast('Selection too small', 'warn');
    setStatus('Selection too small');
    return;
  }

  const blobPromise = canvasToBlob(canvas);
  const copyPromise = els.chkAutoCopy.checked ? copyImageToClipboard(blobPromise) : null;

  let asset;
  try {
    asset = await registerBlob(await blobPromise);
  } catch {
    showToast("Couldn't create the cutout", 'error');
    return;
  }

  if (existingItem) {
    // The item may have been deleted (or replaced by undo) in the meantime
    const live = state.history.find((x) => x.id === existingItem.id);
    if (!live) return;
    checkpoint('Re-roll cutout');
    live.assetId = asset.id;
    live.seed = seed;
  } else {
    checkpoint('Cutout');
    const entry = { id: state.nextId++, assetId: asset.id, rawPoints: rawPoints.map(roundPt), seed, sourceId: src.id };
    state.history.unshift(entry);
    state.selectedId = entry.id;
  }
  renderHistory();
  scheduleSave();
  setStatus(existingItem ? 'New variation' : 'Cutout created');

  if (copyPromise) {
    const ok = await copyPromise;
    showToast(ok ? 'Cutout created and copied' : 'Cutout saved (copy failed)', ok ? 'success' : 'warn');
  } else {
    showToast('Cutout saved to history', 'info');
  }
}
