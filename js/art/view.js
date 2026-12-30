/* The painting's view: pan, zoom, rotation, mirror, and drawing it on screen.
 * Two canvases: the picture, and a clear one on top for outlines and handles, so an
 * animated selection never redraws the picture.
 */
import { TILE, tileKey, keyX, keyY } from './tiles.js';

/** Transparency squares */
const SQUARES = { checker: ['#ffffff', '#cccccc'], checkerDark: ['#4b4f57', '#3a3d44'] };

export class View {
  constructor(canvas, over) {
    this.canvas = canvas;
    // desynchronized skips a compositor step where supported: less delay between pen and ink
    this.ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    this.over = over; this.octx = over.getContext('2d'); this.overUsed = false;
    this.sheet = document.createElement('canvas');
    this.sheetCtx = this.sheet.getContext('2d');
    /** What the screen shows: the sheet, or a stand-in while something is dragged. Draw it as big as the painting. */
    this.source = this.sheet;
    this.tile = new ImageData(TILE, TILE);
    this.x = 0; this.y = 0; // canvas point at the middle of the free area
    this.zoom = 1; this.angle = 0; this.flip = false;
    this.insets = { left: 0, right: 0, top: 0, bottom: 0 };
    this.dpr = 1;
    this.surround = '#1c222c';
    this.grid = 0;
    /** Tiles still to be redrawn */
    this.queue = new Set();
    /** Finished tiles that wait for the rest of a big change, so it shows at once instead of in pieces */
    this.ready = new Map(); this.since = 0;
    /** Set while something is dragged: live(ctx) draws the whole painting on the sheet instead of the
     * tiles; live() returns a picture of it that is good enough for the screen */
    this.live = null;
  }
  /** Forgets unfinished work: someone else has just drawn the whole sheet. */
  pending() { const out = [...this.queue, ...this.doc.dirty]; for (const b of this.ready.values()) out.push(...b.keys); return out; }
  drop() { this.queue.clear(); this.ready.clear(); this.doc.dirty.clear(); }
  /** Puts the finished tiles on the sheet, in blocks of 4 × 4 where a block is complete. */
  show() {
    if (this.ready.size) this.fresh = true;
    for (const { x, y, image, keys } of this.ready.values()) if (keys.size === 16) this.sheetCtx.putImageData(image, x, y); else for (const key of keys) this.sheetCtx.putImageData(image, x, y, keyX(key) * TILE - x, keyY(key) * TILE - y, TILE, TILE);
    this.ready.clear();
  }
  /** Keeps a finished tile out of sight for now. */
  keep(key) {
    const bx = keyX(key) >> 2; const by = keyY(key) >> 2; const id = tileKey(bx, by); let b = this.ready.get(id); if (!b) { const image = new ImageData(TILE * 4, TILE * 4); this.ready.set(id, b = { x: bx * TILE * 4, y: by * TILE * 4, image, px: new Uint32Array(image.data.buffer), keys: new Set() }); }
    this.doc.compositeRGBA8(key, this.tile.data); const px = (this.tilePx ||= new Uint32Array(this.tile.data.buffer)); const at = ((keyY(key) & 3) * TILE * 4 + (keyX(key) & 3)) * TILE;
    for (let y = 0; y < TILE; y++) b.px.set(px.subarray(y * TILE, y * TILE + TILE), at + y * TILE * 4); b.keys.add(key);
  }

  setDocument(doc) {
    this.doc = doc; this.queue.clear(); this.ready.clear(); this.live = null; this.source = this.sheet;
    this.sheet.width = doc.width; this.sheet.height = doc.height;
    doc.dirtyAll();
  }
  get place() { return { x: this.x, y: this.y, zoom: this.zoom, angle: this.angle, flip: this.flip }; }
  set place(p) { Object.assign(this, p); }

  resize() {
    this.dpr = window.devicePixelRatio || 1;
    const w = Math.round(this.canvas.clientWidth * this.dpr); const h = Math.round(this.canvas.clientHeight * this.dpr);
    for (const c of [this.canvas, this.over]) if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  }

  center() {
    const i = this.insets;
    return [(i.left + this.canvas.clientWidth - i.right) / 2, (i.top + this.canvas.clientHeight - i.bottom) / 2];
  }

  /** Canvas px → CSS px */
  matrix() {
    const [cx, cy] = this.center();
    return new DOMMatrix().translate(cx, cy).scale(this.flip ? -1 : 1, 1).rotate(this.angle).scale(this.zoom).translate(-this.x, -this.y);
  }

  toCanvas(px, py) {
    const p = this.matrix().inverse().transformPoint({ x: px, y: py });
    return [p.x, p.y];
  }

  /** Changes zoom/angle/flip keeping the canvas point under (px, py) still. */
  around(px, py, fn) {
    const [ax, ay] = this.toCanvas(px, py);
    fn();
    const [bx, by] = this.toCanvas(px, py);
    this.x += ax - bx; this.y += ay - by;
  }

  zoomBy(f, px, py) {
    if (px === undefined) [px, py] = this.center();
    this.around(px, py, () => { this.zoom = Math.max(0.02, Math.min(32, this.zoom * f)); });
  }

  panBy(dx, dy) {
    const m = this.matrix().inverse();
    this.x -= m.a * dx + m.c * dy; this.y -= m.b * dx + m.d * dy;
  }

  resetPosition() { this.x = this.doc.width / 2; this.y = this.doc.height / 2; }

  fit() {
    const i = this.insets;
    const w = this.canvas.clientWidth - i.left - i.right - 40; const h = this.canvas.clientHeight - i.top - i.bottom - 40;
    this.angle = 0;
    this.zoom = Math.max(0.02, Math.min(1, w / this.doc.width, h / this.doc.height));
    this.resetPosition();
  }

  /** Recomposites changed tiles. With a budget (ms), a big redraw stops there and returns true: call it
   * again for the rest. Small changes, like a stroke, are always finished. A big one stays out of sight until
   * everything on screen is done, or until it has taken so long that seeing it arrive is better than waiting. */
  compose(budget = 0) {
    const { doc, sheetCtx, tile, queue } = this; const put = (key) => { queue.delete(key); this.fresh = true; this.ready.get(tileKey(keyX(key) >> 2, keyY(key) >> 2))?.keys.delete(key); doc.compositeRGBA8(key, tile.data); sheetCtx.putImageData(tile, keyX(key) * TILE, keyY(key) * TILE); };
    if (doc.dirty.size) { const now = doc.takeDirty(); if (budget && now.size > 96) { if (!queue.size) this.since = performance.now(); for (const key of now) queue.add(key); } else for (const key of now) put(key); } else if (queue.size) doc.memo.clear();
    if (!budget) this.show(); if (!queue.size) { this.show(); return false; } let keys = [...queue]; if (!budget) { keys.forEach(put); return false; }
    const m = this.matrix(); const w = this.canvas.clientWidth; const h = this.canvas.clientHeight; const reach = TILE * this.zoom; const far = (key) => { const x = keyX(key) * TILE + 32; const y = keyY(key) * TILE + 32; const px = m.a * x + m.c * y + m.e; const py = m.b * x + m.d * y + m.f; return (px < -reach || py < -reach || px > w + reach || py > h + reach ? 1e9 : 0) + (px - w / 2) ** 2 + (py - h / 2) ** 2; };
    keys = keys.map((k) => [far(k), k]); if (keys.length > 8) keys.sort((a, b) => a[0] - b[0]);
    const end = performance.now() + budget; let hidden = false; let n = 0; for (const [d, key] of keys) { if (d >= 1e9 && !hidden) { hidden = true; this.show(); } queue.delete(key); this.keep(key); if ((++n & 7) === 0 && performance.now() > end) break; }
    if (!queue.size || hidden || performance.now() - this.since > 500) this.show(); return queue.size > 0;
  }

  /** wait: nothing else moves, so frames without news can be left out. Then `idle` is true and the screen is as it was. */
  render(budget = 0, wait = false) {
    this.idle = false; const { doc, ctx } = this; let more = false; this.source = this.sheet; if (this.live) { if (budget) this.source = this.live(); else this.live(this.sheetCtx); } else more = this.compose(budget);
    const look = this.live ? '' : [this.x, this.y, this.zoom, this.angle, this.flip, this.canvas.width, this.canvas.height, ...Object.values(this.insets), this.grid, this.surround, doc.guides?.back?.type, doc.guides?.back?.color].join();
    if (wait && more && !this.fresh && look === this.look) { this.idle = true; return more; } this.look = look; this.fresh = false;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = this.surround;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const m = new DOMMatrix().scale(this.dpr).multiply(this.matrix());
    ctx.setTransform(m);
    this.paper(ctx, 1 / this.zoom);
    ctx.imageSmoothingEnabled = this.zoom * this.dpr < 2;
    ctx.imageSmoothingQuality = this.zoom < 0.6 ? 'medium' : 'low';
    ctx.drawImage(this.source, 0, 0, doc.width, doc.height);
    if (this.grid) {
      ctx.beginPath(); for (let x = this.grid; x < doc.width; x += this.grid) { ctx.moveTo(x, 0); ctx.lineTo(x, doc.height); } for (let y = this.grid; y < doc.height; y += this.grid) { ctx.moveTo(0, y); ctx.lineTo(doc.width, y); }
      ctx.strokeStyle = 'rgba(80, 130, 220, 0.4)'; ctx.lineWidth = 1 / this.zoom; ctx.stroke();
    }
    return more;
  }

  /** What shows where nothing is painted. `px`: canvas px per screen px, so the squares keep their size. `plain`: white instead of squares. */
  paper(g, px, plain = false) {
    const { doc } = this; const b = doc.guides?.back; const type = b?.type || 'checker'; const pair = plain ? null : SQUARES[type]; g.fillStyle = { black: '#000', gray: '#808080', color: b?.color }[type] || '#fff';
    if (pair) { this.squares ||= {}; const c = this.squares[type] ||= document.createElement('canvas'); if (c.width !== 16) { c.width = c.height = 16; const q = c.getContext('2d'); q.fillStyle = pair[0]; q.fillRect(0, 0, 16, 16); q.fillStyle = pair[1]; q.fillRect(0, 0, 8, 8); q.fillRect(8, 8, 8, 8); } const p = g.createPattern(c, 'repeat'); p.setTransform(new DOMMatrix().scale(px)); g.fillStyle = p; }
    g.fillRect(0, 0, doc.width, doc.height);
  }

  /** Draws over the picture itself, in canvas px: it moves in the very same frame. */
  front(fn) { const g = this.ctx; g.save(); fn(g); g.restore(); }

  /** Clears the top canvas and lets fn(g) draw on it in canvas px. Pass null to leave it empty. */
  overlay(fn) {
    if (!fn && !this.overUsed) return;
    const g = this.octx; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.over.width, this.over.height); this.overUsed = !!fn;
    if (fn) { g.setTransform(new DOMMatrix().scale(this.dpr).multiply(this.matrix())); g.save(); fn(g); g.restore(); }
  }
}
