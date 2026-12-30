/* Interactive transform: scale, rotate, distort, perspective and mesh warp.
 * While dragging, the browser's canvas shows a quick preview; when the pen is lifted the
 * real pixels are placed so layers above and blend modes look right. Applying starts
 * again from the original, so nothing is resampled twice.
 */
import { app, $, el, Raster, selectedPart, toCanvas, canEdit, clamp } from './app.js';
import { mapLines, renderLines } from './lines.js';
import { quadMatrix, apply3, isSound, meshFromQuad, meshPoint, lift, drawQuad, drawMesh } from './transform.js';

export const TRANSFORM_KINDS = [['free', 'Scale & rotate'], ['distort', 'Distort'], ['persp', 'Perspective'], ['mesh', 'Mesh warp']];
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** Starts a transform of the active layer, folder or mask. `quiet`: no panel (used by the Arrange tool). */
export function startTransform(kind = 'free', { quiet = false } = {}) {
  const { doc } = app; if (!canEdit({ pixels: false })) return null;
  const a = doc.active; const layers = doc.pixelLayers(a).filter((l) => !doc.isLocked(l)); const rasters = doc.onMask && a.mask ? [a.mask] : layers.flatMap((l) => (l.mask && !doc.selection ? [l.raster, l.mask] : [l.raster]));
  if (a.kind === 'folder' && a.mask && !doc.onMask && !doc.selection) rasters.push(a.mask);
  const sel = doc.selection; const items = []; let box = null;
  for (const r of rasters) {
    // Paint outside the canvas takes part too: `wide` holds everything, with the canvas in the middle
    const l = !sel && doc.layers.find((x) => x.raster === r && !x.lines); const wide = l?.beyond ? doc.wide(l) : null;
    const part = selectedPart(r, sel); const b = wide ? wide.bounds()?.map((v, i) => v - (i % 2 ? doc.height : doc.width)) : part.bounds(); if (!b) continue;
    const base = sel ? r.clone() : new Raster(doc.width, doc.height);
    if (sel) cutOut(base, sel);
    items.push({ r, part, base, wide, layer: l || null, full: r.tiles }); box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : b;
  }
  if (!box) { app.toast('There is nothing to transform here', 'warn'); return null; }
  const quad = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]];
  const m = new Transform({ doc, items, box, quad, kind, sel, texts: a.text && !doc.onMask ? [a] : layers.filter((l) => l.text), quiet });
  app.mode = m; if (!quiet) { m.panel(); app.syncTools(); } app.draw(); return m;
}
function cutOut(r, sel) { for (const [key, t] of r.tiles) { const s = sel.tiles.get(key); if (!s) continue; for (let i = 0; i < t.length; i++) t[i] = (t[i] * (32768 - s[i | 3])) / 32768; } }

class Transform {
  constructor(o) {
    Object.assign(this, o); this.type = 'transform'; this.start = this.quad.map((p) => [...p]); this.mesh = null; this.quality = 'cubic'; this.live = false; this.touched = false;
    if (this.kind === 'mesh') this.mesh = meshFromQuad(this.quad);
    // One preview picture of everything being moved
    const [x0, y0, x1, y1] = this.box; const k = Math.min(1, 1600 / Math.max(x1 - x0, y1 - y0)); const c = document.createElement('canvas'); c.width = Math.max(1, Math.round((x1 - x0) * k)); c.height = Math.max(1, Math.round((y1 - y0) * k)); const g = c.getContext('2d');
    for (const it of this.items) if (!this.doc.layers.some((l) => l.mask === it.r) || this.items.length === 1) g.drawImage(it.wide ? toCanvas(it.wide, this.outer(this.box)) : toCanvas(it.part, this.box), 0, 0, c.width, c.height);
    this.picture = c;
  }
  /** Canvas px → px of the big raster around it */
  outer([x0, y0, x1, y1]) { const { width: W, height: H } = this.doc; return [x0 + W, y0 + H, x1 + W, y1 + H]; }
  lifted(it) { return it.pic ||= it.wide ? { ...lift(it.wide, this.outer(this.box)), x: this.box[0], y: this.box[1] } : lift(it.part, this.box); }
  get center() { return apply3(quadMatrix(this.quad), 0.5, 0.5); }
  setKind(kind) { this.kind = kind; this.mesh = kind === 'mesh' ? this.mesh || meshFromQuad(this.quad) : null; this.preview(); this.panel(); }

  // --- Pixels ---
  put(tiles) { for (const it of this.items) { it.r.tiles = tiles(it); it.r.version++; } this.doc.dirtyAll(); }
  hold() { if (this.live) return; this.live = true; this.put((it) => it.base.tiles); }
  preview() { this.touched = true; this.live = false; this.put((it) => { const r = it.base.clone(); this.render(r, this.lifted(it), this.quality === 'nearest' ? 'nearest' : 'linear'); return r.tiles; }); app.draw(); }
  render(r, pic, quality, dx = 0, dy = 0) { const at = ([x, y]) => [x + dx, y + dy]; if (this.mesh) drawMesh(r, pic, this.mesh.map(at), quality); else drawQuad(r, pic, this.quad.map(at), quality); }
  /** [dx, dy] when it was only moved by whole pixels: then nothing needs resampling. */
  onlyMoved() { if (this.mesh) return null; const [dx, dy] = [0, 1].map((k) => this.quad[0][k] - this.start[0][k]); const whole = Math.abs(dx - Math.round(dx)) + Math.abs(dy - Math.round(dy)) < 1e-6; return whole && this.quad.every((p, i) => Math.abs(p[0] - this.start[i][0] - dx) + Math.abs(p[1] - this.start[i][1] - dy) < 1e-6) ? [Math.round(dx), Math.round(dy)] : null; }

  apply() {
    const { doc } = this; this.close(); this.put((it) => it.full);
    if (!this.touched) return false;
    const { quality } = this; const moved = this.onlyMoved(); if (moved) { if (doc.shiftLayer(...moved, this.items.map((it) => it.r))) { doc.dirtyAll(); app.changed(); return true; } app.refresh(); return false; }
    const outside = new Map(); const { width: W, height: H } = doc; const pts = this.mesh || this.quad; const leaves = pts.some(([x, y]) => x < 0 || y < 0 || x > W || y > H);
    doc.together(() => {
      for (const it of this.items) {
        doc.beginPixels(it.r); if (this.sel) { for (const key of [...it.r.tiles.keys()]) if (this.sel.tiles.has(key)) it.r.writable(key % 4096, Math.floor(key / 4096)); cutOut(it.r, this.sel); } else for (const key of [...it.r.tiles.keys()]) it.r.writable(key % 4096, Math.floor(key / 4096)).fill(0);
        // What ends up outside the canvas is kept, so it can come back
        if (it.layer && (leaves || it.wide)) { const big = new Raster(W * 3, H * 3); this.render(big, this.lifted(it), quality, W, H); const s = doc.split(big); doc.stampOver(it.r, s.raster); outside.set(it.layer.id, s.beyond); } else this.render(it.r, this.lifted(it), quality);
        doc.endPixels();
      }
      const text = new Set(this.texts.map((l) => l.id));
      doc.change(() => {
        if (outside.size) doc.layers = doc.layers.map((l) => (outside.has(l.id) ? { ...l, beyond: outside.get(l.id) } : l));
        if (text.size) doc.layers = doc.layers.map((l) => (text.has(l.id) ? { ...l, text: null } : l)); // its shape no longer matches the typed text
        // Linework follows the transform point by point and is drawn again: it stays sharp and editable
        const used = new Set(this.items.map((it) => it.r)); const [x0, y0, x1, y1] = this.box; const at = this.surface(); const size = (q) => Math.abs((q[2][0] - q[0][0]) * (q[3][1] - q[1][1]) - (q[3][0] - q[1][0]) * (q[2][1] - q[0][1])) / 2; const grow = this.mesh ? 1 : Math.sqrt(size(this.quad) / Math.max(1, size(this.start)));
        doc.layers = doc.layers.map((l) => { if (!l.lines || !used.has(l.raster)) return l; if (this.sel) return { ...l, lines: null }; const lines = mapLines(l.lines, (x, y) => at((x - x0) / Math.max(1, x1 - x0), (y - y0) / Math.max(1, y1 - y0)).slice(0, 2), grow); return { ...l, lines, raster: renderLines(lines, doc.width, doc.height) }; });
        if (this.sel) { const s = new Raster(doc.width, doc.height); this.render(s, lift(this.sel, this.box), 'linear'); s.trim().prune(); doc.selection = s.tiles.size ? s : null; }
      });
    });
    doc.dirtyAll(); app.changed(); return true;
  }
  cancel() { this.close(); this.put((it) => it.full); app.refresh(); }
  close() { app.mode = null; $('modeBar').hidden = true; app.syncTools(); }

  // --- Shape changes ---
  move(fn) { this.quad = this.quad.map(fn); if (this.mesh) this.mesh = this.mesh.map(fn); }
  rotate(deg, from = null) { const [cx, cy] = this.center; const c = Math.cos(deg * Math.PI / 180); const s = Math.sin(deg * Math.PI / 180); const fn = ([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]; if (from) { this.quad = from.quad.map(fn); this.mesh = from.mesh?.map(fn) || null; } else this.move(fn); }
  scale(kx, ky) { const [cx, cy] = this.center; this.move(([x, y]) => [cx + (x - cx) * kx, cy + (y - cy) * ky]); }
  reset() { this.quad = this.start.map((p) => [...p]); if (this.mesh) this.mesh = meshFromQuad(this.quad); this.preview(); }

  panel() {
    const bar = $('modeBar'); const b = (label, fn, cls = '') => el('button', { type: 'button', class: `btn btn-xs ${cls}`, onclick: fn }, label);
    const kinds = el('div', { class: 'seg' }, ...TRANSFORM_KINDS.map(([id, label]) => el('button', { type: 'button', 'aria-pressed': String(id === this.kind), onclick: () => this.setKind(id) }, label)));
    const q = el('select', { class: 'field-select', 'aria-label': 'Quality', title: 'How pixels are resampled when applying', onchange: () => { this.quality = q.value; this.preview(); } }, new Option('Smooth', 'cubic'), new Option('Soft', 'linear'), new Option('Hard pixels', 'nearest')); q.value = this.quality;
    bar.replaceChildren(kinds, b('Mirror', () => { this.scale(-1, 1); this.preview(); }), b('Flip', () => { this.scale(1, -1); this.preview(); }), b('−90°', () => { this.rotate(-90); this.preview(); }), b('+90°', () => { this.rotate(90); this.preview(); }), q, b('Reset', () => this.reset()), b('Cancel', () => this.cancel()), b('Apply', () => this.apply(), 'btn-primary'));
    bar.hidden = false;
  }

  // --- Handles ---
  handles() {
    if (this.kind === 'mesh') return this.mesh.map((p, i) => ({ p, i, t: 'mesh' }));
    const q = this.quad; const out = q.map((p, i) => ({ p, i, t: 'corner' })); for (let i = 0; i < 4; i++) { const p = mid(q[i], q[(i + 1) % 4]); const o = mid(q[(i + 2) % 4], q[(i + 3) % 4]); if (Math.hypot(p[0] - o[0], p[1] - o[1]) * app.view.zoom >= 32) out.push({ p, i, t: 'edge' }); } return out; // on thin things they would leave no room to grab it
  }
  down(p, e, zoom) {
    const near = 14 / zoom; let hit = null; let best = near; for (const h of this.handles()) { const d = Math.hypot(h.p[0] - p[0], h.p[1] - p[1]); if (d < best) { best = d; hit = h; } }
    const [u, v] = apply3(this.inverse(), p[0], p[1]); const room = (a, b) => { const l = Math.hypot(a[0] - b[0], a[1] - b[1]) * zoom; return l < 32 ? (32 - l) / 2 / Math.max(l, 0.01) : 0; }; const mu = room(this.quad[0], this.quad[1]); const mv = room(this.quad[0], this.quad[3]); const inside = u > -mu && u < 1 + mu && v > -mv && v < 1 + mv;
    const from = { quad: this.quad.map((x) => [...x]), mesh: this.mesh?.map((x) => [...x]), center: this.center }; const act = hit ? hit.t : inside ? 'move' : 'rotate'; this.hold();
    return {
      type: 'mode', move: (q, ev) => { this.drag(act, hit, from, p, q, ev); app.draw(); }, up: () => this.preview(), cancel: () => { this.quad = from.quad; this.mesh = from.mesh || null; this.preview(); }
    };
  }
  inverse() { const m = quadMatrix(this.quad); const [a, b, c, d, e, f, g, h, i] = m; const A = e * i - f * h; const B = f * g - d * i; const C = d * h - e * g; const k = 1 / (a * A + b * B + c * C || 1e-12); return [A * k, (c * h - b * i) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, (c * d - a * f) * k, C * k, (b * g - a * h) * k, (a * e - b * d) * k]; }

  drag(act, hit, from, p, q, ev) {
    const dx = q[0] - p[0]; const dy = q[1] - p[1];
    if (act === 'mesh') { const m = from.mesh.map((x) => [...x]); m[hit.i] = [m[hit.i][0] + dx, m[hit.i][1] + dy]; const col = hit.i % 4; const row = hit.i >> 2; if ((col === 0 || col === 3) && (row === 0 || row === 3)) for (const [c, r] of [[col ? 2 : 1, row], [col, row ? 2 : 1], [col ? 2 : 1, row ? 2 : 1]]) { const k = r * 4 + c; m[k] = [m[k][0] + dx, m[k][1] + dy]; } this.mesh = m; return; } // a corner takes its neighbours along
    if (act === 'move') { let [mx, my] = [dx, dy]; if (ev.shiftKey) { if (Math.abs(mx) > Math.abs(my)) my = 0; else mx = 0; } mx = Math.round(mx); my = Math.round(my); const fn = ([x, y]) => [x + mx, y + my]; this.quad = from.quad.map(fn); if (from.mesh) this.mesh = from.mesh.map(fn); return; }
    if (act === 'rotate') { const [cx, cy] = from.center; let deg = (Math.atan2(q[1] - cy, q[0] - cx) - Math.atan2(p[1] - cy, p[0] - cx)) * 180 / Math.PI; if (ev.shiftKey) deg = Math.round(deg / 15) * 15; this.quad = from.quad; this.mesh = from.mesh || null; this.rotate(deg, from); return; }
    const Q = from.quad.map((x) => [...x]); const i = hit.i; const mode = ev.ctrlKey && this.kind === 'free' ? 'distort' : this.kind;
    if (mode === 'distort') { for (const k of act === 'corner' ? [i] : [i, (i + 1) % 4]) Q[k] = [Q[k][0] + dx, Q[k][1] + dy]; if (isSound(Q)) this.quad = Q; return; }
    // Own axes of the box: works at any rotation
    const ux = [Q[1][0] - Q[0][0], Q[1][1] - Q[0][1]]; const uy = [Q[3][0] - Q[0][0], Q[3][1] - Q[0][1]]; const lx = Math.hypot(...ux) || 1; const ly = Math.hypot(...uy) || 1; const ax = [ux[0] / lx, ux[1] / lx]; const ay = [uy[0] / ly, uy[1] / ly];
    if (mode === 'persp') {
      if (act === 'corner') { const along = Math.abs(dx * ax[0] + dy * ax[1]) > Math.abs(dx * ay[0] + dy * ay[1]) ? ax : ay; const t = dx * along[0] + dy * along[1]; const other = along === ax ? [1, 0, 3, 2][i] : [3, 2, 1, 0][i]; Q[i] = [Q[i][0] + along[0] * t, Q[i][1] + along[1] * t]; Q[other] = [Q[other][0] - along[0] * t, Q[other][1] - along[1] * t]; } else for (const k of [i, (i + 1) % 4]) Q[k] = [Q[k][0] + dx, Q[k][1] + dy];
      if (isSound(Q)) this.quad = Q; return;
    }
    const sx = act === 'corner' ? (i === 1 || i === 2 ? 1 : -1) : i === 1 ? 1 : i === 3 ? -1 : 0; const sy = act === 'corner' ? (i > 1 ? 1 : -1) : i === 2 ? 1 : i === 0 ? -1 : 0; const fromCenter = ev.altKey ? 2 : 1;
    let kx = sx ? 1 + (dx * ax[0] + dy * ax[1]) * sx * fromCenter / lx : 1; let ky = sy ? 1 + (dx * ay[0] + dy * ay[1]) * sy * fromCenter / ly : 1;
    if (act === 'corner' && !ev.shiftKey) { const k = Math.abs(kx - 1) > Math.abs(ky - 1) ? kx : ky; kx = ky = k; } // proportions stay unless Shift is held
    if (Math.abs(kx * lx) < 1) kx = Math.sign(kx || 1) / lx; if (Math.abs(ky * ly) < 1) ky = Math.sign(ky || 1) / ly;
    const anchor = fromCenter === 2 ? from.center : apply3(quadMatrix(from.quad), sx > 0 ? 0 : sx < 0 ? 1 : 0.5, sy > 0 ? 0 : sy < 0 ? 1 : 0.5);
    this.quad = Q.map(([x, y]) => { const a = (x - anchor[0]) * ax[0] + (y - anchor[1]) * ax[1]; const b = (x - anchor[0]) * ay[0] + (y - anchor[1]) * ay[1]; return [anchor[0] + ax[0] * a * kx + ay[0] * b * ky, anchor[1] + ax[1] * a * kx + ay[1] * b * ky]; });
  }

  /** (0–1, 0–1) inside the original box → canvas point */
  surface() { return this.mesh ? (u, v) => meshPoint(this.mesh, u, v) : ((m) => (u, v) => apply3(m, u, v))(quadMatrix(this.quad)); }

  /** g is already in canvas px. */
  overlay(g, zoom) {
    const at = this.surface();
    if (this.live) drawWarped(g, this.picture, at, this.mesh ? 14 : this.kind === 'free' && !this.bent() ? 1 : 10);
    if (this.quiet) return;
    g.lineWidth = 1 / zoom; const line = (pts) => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.strokeStyle = '#000a'; g.lineWidth = 3 / zoom; g.stroke(); g.strokeStyle = '#fff'; g.lineWidth = 1 / zoom; g.stroke(); };
    const run = (fn) => Array.from({ length: 25 }, (_, i) => fn(i / 24));
    if (this.mesh) for (let i = 0; i < 4; i++) { line(run((t) => at(t, i / 3))); line(run((t) => at(i / 3, t))); } else line([...this.quad, this.quad[0]]);
    const s = 5 / zoom; for (const h of this.handles()) { g.beginPath(); if (h.t === 'edge') g.arc(...h.p, s * 0.8, 0, 7); else g.rect(h.p[0] - s, h.p[1] - s, s * 2, s * 2); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = '#3b82f6'; g.lineWidth = 1.5 / zoom; g.stroke(); }
  }
  bent() { const q = this.quad; return Math.hypot(q[0][0] + q[2][0] - q[1][0] - q[3][0], q[0][1] + q[2][1] - q[1][1] - q[3][1]) > 0.5; }
}

/** Draws a picture through any surface with small triangles. */
export function drawWarped(g, img, at, n) {
  const w = img.width; const h = img.height; const grow = n > 1 ? 0.4 : 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u0 = i / n; const v0 = j / n; const u1 = (i + 1) / n; const v1 = (j + 1) / n; const a = at(u0, v0); const b = at(u1, v0); const c = at(u1, v1); const d = at(u0, v1);
    if (n === 1) { g.save(); g.transform((b[0] - a[0]) / w, (b[1] - a[1]) / w, (d[0] - a[0]) / h, (d[1] - a[1]) / h, a[0], a[1]); g.drawImage(img, 0, 0); g.restore(); return; }
    for (const [p, q, r, s, t] of [[a, b, d, 0, 0], [c, d, b, 1, 1]]) {
      g.save(); g.beginPath(); const mx = (p[0] + q[0] + r[0]) / 3; const my = (p[1] + q[1] + r[1]) / 3; for (const z of [p, q, r]) { const l = Math.hypot(z[0] - mx, z[1] - my) || 1; g.lineTo(z[0] + (z[0] - mx) / l * grow, z[1] + (z[1] - my) / l * grow); } g.closePath(); g.clip();
      const cw = w / n; const ch = h / n; const k = s ? -1 : 1; g.transform((q[0] - p[0]) / cw * k, (q[1] - p[1]) / cw * k, (r[0] - p[0]) / ch * k, (r[1] - p[1]) / ch * k, p[0], p[1]); g.drawImage(img, -(i + s) * cw, -(j + t) * ch); g.restore();
    }
  }
}
export const zoomClamp = clamp;
