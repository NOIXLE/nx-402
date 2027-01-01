// When the collage board runs as a tab of the Paint window, it can hand its cutouts over as layers,
// and the window's undo buttons and shortcuts work on it too.
import { state } from './state.js';
import { showToast } from './ui.js';
import { undo, redo } from './undo.js';

const inside = window.parent !== window && (() => { try { return window.parent.location.origin === window.location.origin; } catch { return false; } })();

async function pieceOf(layer) {
  const c = document.createElement('canvas');
  const cos = Math.abs(Math.cos(layer.rotation)), sin = Math.abs(Math.sin(layer.rotation));
  c.width = Math.max(1, Math.ceil((layer.w * cos + layer.h * sin) * layer.scale) + 2);
  c.height = Math.max(1, Math.ceil((layer.w * sin + layer.h * cos) * layer.scale) + 2);
  const x = Math.round(layer.x - c.width / 2), y = Math.round(layer.y - c.height / 2);
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.globalAlpha = layer.opacity;
  g.translate(layer.x - x, layer.y - y);
  g.rotate(layer.rotation);
  g.scale(layer.scale, layer.scale);
  g.drawImage(layer.img, -layer.w / 2, -layer.h / 2, layer.w, layer.h);
  return { name: layer.name, x, y, bitmap: await createImageBitmap(c) };
}

function shareControls() {
  let now = { undo: false, redo: false };
  window.nxEyeBoard = { undo, redo, state: () => now };
  const shell = () => window.parent.nxEye?.app;
  window.addEventListener('undo-state', (e) => { now = e.detail; shell()?.boardChanged?.(); });
  // Keys the board has no use for, like changing tabs, go to the window
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.target.matches?.('input:not([type=range]):not([type=checkbox]), textarea')) return;
    if ((e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key)) && shell()?.boardKey?.(e)) e.preventDefault();
  });
}

export function initBridge() {
  if (!inside) return;
  shareControls();
  // The window around the board already shows the app's name
  const title = document.querySelector('.topbar .brand-title');
  if (title) title.textContent = 'Collage board';
  const link = document.querySelector('a.mode-btn[href="art.html"]');
  if (!link) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'mode-btn';
  btn.id = 'btnSendToPaint';
  btn.title = 'Open this collage as a painting: every cutout becomes a layer';
  btn.innerHTML = '<span class="material-symbols-outlined icon-sm" aria-hidden="true">brush</span><span>Send to Paint</span>';
  link.replaceWith(btn);
  btn.addEventListener('click', async () => {
    const layers = state.layers.filter((l) => !l.isReference);
    if (!layers.length) { showToast('The canvas has no cutouts yet', 'warn'); return; }
    const pieces = await Promise.all(layers.map(pieceOf));
    window.parent.postMessage({ type: 'collage-pieces', width: state.boardW, height: state.boardH, pieces }, window.location.origin, pieces.map((p) => p.bitmap));
  });
}
