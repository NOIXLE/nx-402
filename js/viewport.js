// View: canvas size, transforms, zoom/fit and the render scheduler.
// All rendering goes through requestRender(), which batches changes into a
// single frame (requestAnimationFrame) instead of redrawing on every event.
import { els } from './dom.js';
import { state } from './state.js';
import { clamp } from './utils.js';
import { drawHalftoneBackground } from './halftone.js';
import { renderTear } from './tear-mode.js';
import { renderBoard } from './board.js';

export const ctx = els.mainCanvas.getContext('2d');
export const view = { w: 1, h: 1, dpr: 1 };

const ZOOM_LIMITS = { tear: [0.15, 6], canvas: [0.05, 5] };
const SIDEBAR_PAD = 352;
const EDGE_PAD = 36;

let renderRaf = 0;
let resizeRaf = 0;

export function requestRender() {
  if (!renderRaf) renderRaf = requestAnimationFrame(renderNow);
}

export function renderNow() {
  if (renderRaf) {
    cancelAnimationFrame(renderRaf);
    renderRaf = 0;
  }
  if (state.mode === 'tear') renderTear(ctx, view);
  else renderBoard(ctx, view);
}

export function resizeCanvas() {
  const rect = els.appViewport.getBoundingClientRect();
  view.w = Math.max(1, rect.width);
  view.h = Math.max(1, rect.height);
  view.dpr = Math.min(window.devicePixelRatio || 1, 2);
  els.mainCanvas.width = Math.round(view.w * view.dpr);
  els.mainCanvas.height = Math.round(view.h * view.dpr);
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  drawHalftoneBackground(view);
  renderNow();
}

export function initViewport() {
  const schedule = () => {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(() => { resizeRaf = 0; resizeCanvas(); });
  };
  if ('ResizeObserver' in window) new ResizeObserver(schedule).observe(els.appViewport);
  else window.addEventListener('resize', schedule);
  // Pixel density changes (moving the window to another monitor)
  const watchDpr = () => {
    const mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    mq.addEventListener?.('change', () => { schedule(); watchDpr(); }, { once: true });
  };
  watchDpr();
  resizeCanvas();
}

export function redrawBackground() {
  drawHalftoneBackground(view);
}

// --- Transforms ---
export function applyViewTransform(target, w, h) {
  if (Math.abs(state.viewRotation) < 0.0001) return;
  target.translate(w / 2, h / 2);
  target.rotate(state.viewRotation);
  target.translate(-w / 2, -h / 2);
}

export function screenToUnrotated(sx, sy) {
  if (Math.abs(state.viewRotation) < 0.0001) return { x: sx, y: sy };
  const cx = view.w / 2, cy = view.h / 2;
  const dx = sx - cx, dy = sy - cy;
  const cos = Math.cos(-state.viewRotation), sin = Math.sin(-state.viewRotation);
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

export function screenToImage(sx, sy) {
  const u = screenToUnrotated(sx, sy);
  return { x: (u.x - state.offsetX) / state.scale, y: (u.y - state.offsetY) / state.scale };
}

export function screenToBoard(sx, sy) {
  const u = screenToUnrotated(sx, sy);
  return { x: (u.x - state.boardOffsetX) / state.boardScale, y: (u.y - state.boardOffsetY) / state.boardScale };
}

// --- Zoom & fit ---
export function getViewXform() {
  return state.mode === 'tear'
    ? { scale: state.scale, x: state.offsetX, y: state.offsetY }
    : { scale: state.boardScale, x: state.boardOffsetX, y: state.boardOffsetY };
}

export function setViewXform(scale, x, y) {
  if (state.mode === 'tear') {
    state.scale = scale; state.offsetX = x; state.offsetY = y;
  } else {
    state.boardScale = scale; state.boardOffsetX = x; state.boardOffsetY = y;
  }
  updateZoomUI();
  requestRender();
}

export function zoomLimits() {
  return ZOOM_LIMITS[state.mode];
}

export function canNavigate() {
  return state.mode === 'canvas' || !!state.image;
}

export function zoomAt(sx, sy, factor) {
  if (!canNavigate()) return;
  const [min, max] = zoomLimits();
  const cur = getViewXform();
  const next = clamp(cur.scale * factor, min, max);
  const ratio = next / cur.scale;
  const u = screenToUnrotated(sx, sy);
  setViewXform(next, u.x - (u.x - cur.x) * ratio, u.y - (u.y - cur.y) * ratio);
}

export function zoomCenter(factor) {
  zoomAt(view.w / 2, view.h / 2, factor);
}

function availableArea(minSize, padTop) {
  const isDesktop = window.innerWidth > 900;
  const padRight = isDesktop && state.sidebarOpen ? SIDEBAR_PAD : EDGE_PAD;
  // Phones: bottom sheet (40vh) + compact dock above it
  const padBottom = isDesktop ? 76 : (state.sidebarOpen ? Math.round(view.h * 0.4) + 84 : 84);
  return {
    left: EDGE_PAD,
    top: padTop,
    w: Math.max(minSize, view.w - EDGE_PAD - padRight),
    h: Math.max(minSize, view.h - padTop - padBottom)
  };
}

export function fitImage() {
  if (!state.image) { requestRender(); return; }
  const a = availableArea(120, state.sources.length > 0 ? 148 : 88);
  state.scale = Math.min(a.w / state.imgW, a.h / state.imgH, 1.5);
  state.offsetX = a.left + (a.w - state.imgW * state.scale) / 2;
  state.offsetY = a.top + (a.h - state.imgH * state.scale) / 2;
  updateZoomUI();
  requestRender();
}

export function fitBoard() {
  const a = availableArea(160, 88);
  state.boardScale = Math.min(a.w / state.boardW, a.h / state.boardH, 1.25);
  state.boardOffsetX = a.left + (a.w - state.boardW * state.boardScale) / 2;
  state.boardOffsetY = a.top + (a.h - state.boardH * state.boardScale) / 2;
  updateZoomUI();
  requestRender();
}

export function fitActive() {
  if (state.mode === 'tear') fitImage(); else fitBoard();
}

export function updateZoomUI() {
  els.zoomReadout.textContent = `${Math.round(getViewXform().scale * 100)}%`;
}

export function setViewRotation(rad) {
  state.viewRotation = rad;
  els.btnViewRotReset.textContent = `${Math.round((rad * 180) / Math.PI)}°`;
  requestRender();
}
