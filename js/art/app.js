/* What every part of the Paint window shares: the open painting, the view, the settings
 * and a few small helpers. main.js fills in the functions marked "set by main".
 */
import { Raster, ONE, TILE, tileKey, keyX, keyY } from './tiles.js';
import { SYMMETRY, upgradeGuides } from './guides.js';

export const $ = (id) => document.getElementById(id);
/** A painting's name as its tab shows it: with the file type, once it has one. */
export const labelOf = (t) => (t.ext ? `${t.name}.${t.ext}` : t.name);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const hex = (c) => `#${c.map((v) => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0')).join('')}`;
export const fromHex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

export const app = {
  /** @type {import('./document.js').ArtDocument} */
  doc: null,
  /** @type {import('./view.js').View} */
  view: null,
  tabs: [], tab: null,
  state: null,
  /** A running mode that owns the canvas until applied or cancelled: transform, filter */
  mode: null,
  /** Set by main */
  draw() {}, refresh() {}, changed() {}, toast() {}, run() {}, setColor() {}, syncTools() {}, openTab() {}
};

/** Guides of the open painting, saved with it. Rulers can be undone (doc.changeRulers); symmetry can't. */
export const guides = () => upgradeGuides(app.doc.guides ||= { symmetry: { ...SYMMETRY, x: app.doc.width / 2, y: app.doc.height / 2 }, rulers: [], rulerId: 0 });

export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k in n && typeof v !== 'string') n[k] = v; else n.setAttribute(k, v);
  }
  n.append(...kids.filter((k) => k !== null && k !== undefined && k !== false)); return n;
}
export const icon = (name, cls = 'icon-sm') => el('span', { class: `material-symbols-outlined ${cls}`, 'aria-hidden': 'true' }, name);
export const fillTrack = (i) => i.style.setProperty('--fill-pct', `${((i.value - i.min) / (i.max - i.min)) * 100}%`);

/** What stops painting on the active layer, or '' when it can be painted. */
export function whyNot({ pixels = true } = {}) {
  const { doc } = app; const l = doc.active;
  if (!l) return 'Select a layer first';
  if (!doc.isVisible(l)) return 'This layer is hidden';
  if (doc.isLocked(l)) return 'This layer is locked';
  if (pixels && doc.held(l, 'lockPaint')) return 'Painting is locked on this layer';
  if (!pixels && doc.held(l, 'lockMove')) return 'Moving is locked on this layer';
  if (pixels && l.adjust && !doc.onMask) return 'This is an adjustment layer. Paint on its mask, or pick another layer.';
  if (pixels && !doc.target) return 'This is a folder. Pick a layer inside it to paint.';
  if (pixels && l.text && !doc.onMask) return 'This is a text layer. Edit it with the Text tool, or use Layer > Convert to pixels.';
  if (pixels && l.lines && !doc.onMask) return 'This is a linework layer. Use the Linework tools, or Layer > Convert to pixels.';
  return '';
}
export function canEdit(o) { const why = whyNot(o); if (why) app.toast(why, 'warn'); return !why; }

/** Draws with Canvas 2D into a new Raster. draw(g) works in canvas px; box limits the area. */
export function sketch([x0, y0, x1, y1], draw) {
  const { doc } = app; const r = new Raster(doc.width, doc.height);
  x0 = clamp(Math.floor(x0), 0, doc.width); y0 = clamp(Math.floor(y0), 0, doc.height); x1 = clamp(Math.ceil(x1), 0, doc.width); y1 = clamp(Math.ceil(y1), 0, doc.height);
  if (x1 <= x0 || y1 <= y0) return r;
  const c = new OffscreenCanvas(x1 - x0, y1 - y0); const g = c.getContext('2d', { willReadFrequently: true }); g.translate(-x0, -y0); draw(g);
  r.putRGBA8(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, x0, y0);
  return r;
}

/** Paints a Raster onto the active layer or mask as one undo step, inside the selection. */
export function stamp(src) {
  const { doc } = app; const l = doc.active; const t = doc.target; const sel = doc.selection; const lock = l.lockAlpha && !doc.onMask; const erase = app.state.transparent;
  doc.beginPixels(t);
  for (const [key, s] of src.tiles) {
    const m = sel && sel.tiles.get(key); if (sel && !m) continue;
    const d = t.writable(keyX(key), keyY(key)); doc.dirty.add(key);
    for (let i = 0; i < d.length; i += 4) {
      const k = m ? m[i + 3] / ONE : 1; const a = (s[i + 3] / ONE) * k; if (!a) continue;
      const own = lock ? d[i + 3] / ONE : 1; const keep = 1 - a;
      if (erase) { for (let c = 0; c < 4; c++) d[i + c] *= keep; continue; }
      d[i] = d[i] * keep + s[i] * k * own; d[i + 1] = d[i + 1] * keep + s[i + 1] * k * own; d[i + 2] = d[i + 2] * keep + s[i + 2] * k * own;
      if (!lock) d[i + 3] = Math.min(ONE, d[i + 3] * keep + s[i + 3] * k + 0.5);
    }
  }
  return doc.endPixels();
}

/** Browser picture of a raster rectangle. */
export function toCanvas(raster, [x0, y0, x1, y1]) {
  const w = x1 - x0; const h = y1 - y0; const c = new OffscreenCanvas(w, h);
  c.getContext('2d').putImageData(new ImageData(raster.toRGBA8(x0, y0, w, h), w, h), 0, 0); return c;
}
/** The part of a raster inside the selection, as a new raster. */
export function selectedPart(raster, sel) {
  const part = raster.clone(); if (!sel) return part;
  for (const key of [...part.tiles.keys()]) { const s = sel.tiles.get(key); if (!s) { part.tiles.delete(key); continue; } const t = part.mine(key); for (let i = 0; i < t.length; i++) t[i] = (t[i] * s[i | 3]) / ONE + 0.5; }
  part.prune(); return part;
}
export { Raster, ONE, TILE, tileKey };
