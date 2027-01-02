/* Interactive transform: scale, rotate, distort, perspective and mesh warp.
 * While dragging, live.js shows the layers in their place in the stack; a moment after the pen is
 * lifted the real pixels are placed. Applying starts again from the original, so nothing is
 * resampled twice.
 */
import { app, $, el, Raster, selectedPart, canEdit } from './app.js';
import { Live } from './live.js';
import { TURN } from './cursors.js';
import { mapLines, renderLines } from './lines.js';
import { quadMatrix, apply3, isSound, meshFromQuad, meshPoint, lift, drawQuad, drawMesh } from './transform.js';

export const TRANSFORM_KINDS = [['free', 'Scale & rotate'], ['distort', 'Distort'], ['persp', 'Perspective'], ['mesh', 'Mesh warp']];
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** Starts a transform of the picked layers or folders, or of the active mask. `quiet`: no panel (used by the Arrange tool). */
export function startTransform(kind = 'free', { quiet = false } = {}) {
  const { doc } = app; if (!canEdit({ pixels: false })) return null;
  const a = doc.active; const nodes = doc.onMask && a.mask ? [a] : doc.chosenRoots; const many = nodes.length > 1; if (many && nodes.some((l) => doc.isLocked(l) || doc.held(l, 'lockMove'))) { app.toast('One of the picked layers is locked', 'warn'); return null; }
  const layers = [...new Set(nodes.flatMap((n) => doc.pixelLayers(n)))].filter((l) => !doc.isLocked(l) && (!many || doc.isVisible(l))); const rasters = doc.onMask && a.mask ? [a.mask] : layers.flatMap((l) => (l.mask && !doc.selection ? [l.raster, l.mask] : [l.raster]));
  if (!doc.onMask && !doc.selection) for (const f of new Set(nodes.flatMap((n) => [n, ...doc.descendants(n.id)]))) if (f.kind === 'folder' && f.mask) rasters.push(f.mask);
  const sel = doc.selection; const items = []; let box = null;
  for (const r of rasters) {
    // Paint outside the canvas takes part too: `wide` holds everything, with the canvas in the middle
    const l = !sel && doc.layers.find((x) => x.raster === r && !x.lines); const wide = l?.beyond ? doc.wide(l) : null;
    const part = selectedPart(r, sel); const b = wide ? doc.extent(l) : part.bounds(); if (!b) continue;
    const base = sel ? r.clone() : new Raster(doc.width, doc.height);
    if (sel) cutOut(base, sel);
    items.push({ r, part, base, wide, layer: l || null, full: r.tiles, box: b }); box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : b;
  }
  if (!box) { app.toast('There is nothing to transform here', 'warn'); return null; }
  const quad = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]];
  const m = new Transform({ doc, items, nodes, box, quad, kind, sel, texts: doc.onMask && a.mask ? [] : layers.filter((l) => l.text), quiet });
  // The pictures get ready before the first drag
  app.mode = m; if (!quiet) { m.panel(); app.syncTools(); setTimeout(() => { if (app.mode === m) m.stage; }, 60); } app.draw(); return m;
}
function cutOut(r, sel) { for (const key of [...r.tiles.keys()]) { const s = sel.tiles.get(key); if (!s) continue; const t = r.mine(key); for (let i = 0; i < t.length; i++) t[i] = (t[i] * (32768 - s[i | 3])) / 32768; } }

class Transform {
  constructor(o) {
    Object.assign(this, o); this.type = 'transform'; this.start = this.quad.map((p) => [...p]); this.mesh = null; this.quality = 'cubic'; this.live = false; this.touched = false;
    if (this.kind === 'mesh') this.mesh = meshFromQuad(this.quad);
    this.timer = 0; this.moved = false;
  }
  /** Canvas px → px of a big raster around it */
  outer([x0, y0, x1, y1], big) { const [mx, my] = this.doc.margins(big); return [x0 + mx, y0 + my, x1 + mx, y1 + my]; }
  /** The transformed paint of a layer on a big raster with room for all of it, split at the canvas edge. */
  spread(it) { const { doc } = this; const pts = this.mesh || this.quad; const xs = pts.map((p) => p[0]); const ys = pts.map((p) => p[1]); const big = doc.room([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]); this.render(big, this.lifted(it), this.quality, ...doc.margins(big)); return doc.split(big); }
  lifted(it) { return it.pic ||= it.wide ? { ...lift(it.wide, this.outer(this.box, it.wide)), x: this.box[0], y: this.box[1] } : lift(it.part, this.box); }
  get center() { return apply3(quadMatrix(this.quad), 0.5, 0.5); }
  setKind(kind) { this.kind = kind; this.mesh = kind === 'mesh' ? this.mesh || meshFromQuad(this.quad) : null; this.preview(); this.panel(); }

  // --- Pixels ---
  put(tiles) { this.moved = true; for (const it of this.items) { it.r.tiles = tiles(it); it.r.version++; } this.mark(); }
  /** Draws again what the pictures of the drag covered: the rest of the sheet was never touched. */
  mark() {
    const { doc, pictures } = this; if (!pictures || this.loose || doc.onMask) { doc.dirtyAll(); return; } this.spots ||= new Set();
    for (const k of pictures.touched) this.spots.add(k); const b = pictures.reach(this.surface(), this.mesh ? 16 : this.bent() ? 12 : 1); if (b) for (const k of pictures.keys([b[0] - 24, b[1] - 24, b[2] + 24, b[3] + 24].map(Math.round))) this.spots.add(k); for (const k of this.spots) doc.dirty.add(k);
  }
  /** Pictures of the stack for dragging. A mask has none: it is worked out in full each time. */
  get stage() {
    const { doc } = this; if (doc.onMask) return null; const pad = !this.mesh;
    if (!this.pictures || this.pictures.of !== doc.layers || this.pictures.pad !== pad) { if (this.moved) this.loose = true; else app.view.compose(); this.pictures = new Live({ doc, items: this.items, nodes: this.nodes, box: this.box, partial: !!this.sel, pad, sheet: this.moved ? null : app.view.sheet }); }
    return this.pictures;
  }
  /** Draws the whole painting on g, or returns a quick picture of it for the screen. */
  paint(g) { const how = [this.surface(), this.mesh ? 16 : this.bent() ? 12 : 1, this.quality !== 'nearest']; return g ? this.stage.paint(g, ...how) : this.stage.draft(...how, app.view.zoom * app.view.dpr); }
  /** Big photos take a while to work out: that waits until Apply, so every drag starts right away. */
  get big() { return this.items.reduce((n, { box: b }) => n + (b[2] - b[0]) * (b[3] - b[1]), 0) > 2e6; }
  /** From here on the screen follows the drag. */
  hold() { clearTimeout(this.timer); if (this.live) return; this.live = true; if (!this.stage) return; this.moved = true; this.spots ||= new Set(); for (const k of app.view.pending()) this.spots.add(k); app.view.drop(); app.view.live = (g) => this.paint(g); }
  /** Shows the present shape at once, and works out the real pixels when things calm down. */
  preview() { this.touched = true; if (!this.stage) { this.settle(); return; } this.hold(); clearTimeout(this.timer); this.timer = setTimeout(() => { if (app.mode === this && !app.state.action && !this.big) this.settle(); }, 160); app.draw(); }
  settle() { clearTimeout(this.timer); this.live = false; if (app.view.live) { app.view.live(app.view.sheetCtx); app.view.live = null; } this.put((it) => { const r = it.base.clone(); this.render(r, this.lifted(it), this.quality === 'nearest' ? 'nearest' : 'linear'); return r.tiles; }); app.draw(); }
  render(r, pic, quality, dx = 0, dy = 0) { const at = ([x, y]) => [x + dx, y + dy]; if (this.mesh) drawMesh(r, pic, this.mesh.map(at), quality); else drawQuad(r, pic, this.quad.map(at), quality); }
  /** [dx, dy] when it was only moved by whole pixels: then nothing needs resampling. */
  onlyMoved() { if (this.mesh) return null; const [dx, dy] = [0, 1].map((k) => this.quad[0][k] - this.start[0][k]); const whole = Math.abs(dx - Math.round(dx)) + Math.abs(dy - Math.round(dy)) < 1e-6; return whole && this.quad.every((p, i) => Math.abs(p[0] - this.start[i][0] - dx) + Math.abs(p[1] - this.start[i][1] - dy) < 1e-6) ? [Math.round(dx), Math.round(dy)] : null; }

  apply() {
    const { doc } = this; if (this.live && this.touched && app.view.live) app.view.live(app.view.sheetCtx); this.close(); if (this.moved) this.put((it) => it.full);
    if (!this.touched) return false;
    const { quality } = this; const moved = this.onlyMoved(); if (moved) { if (doc.shiftLayer(...moved, this.items.map((it) => it.r))) { this.mark(); app.changed(); return true; } app.refresh(); return false; }
    const outside = new Map(); const { width: W, height: H } = doc; const pts = this.mesh || this.quad; const leaves = pts.some(([x, y]) => x < 0 || y < 0 || x > W || y > H);
    doc.together(() => {
      for (const it of this.items) {
        if (!this.sel) {
          let out; if (it.layer && (leaves || it.wide)) { const s = this.spread(it); out = s.raster; outside.set(it.layer.id, s.beyond); } else { out = new Raster(W, H); this.render(out, this.lifted(it), quality); out.prune(); }
          doc.replacePixels(it.r, out.tiles); continue;
        }
        doc.beginPixels(it.r); { for (const key of [...it.r.tiles.keys()]) if (this.sel.tiles.has(key)) it.r.writable(key % 4096, Math.floor(key / 4096)); cutOut(it.r, this.sel); }
        // What ends up outside the canvas is kept, so it can come back
        if (it.layer && (leaves || it.wide)) { const s = this.spread(it); doc.stampOver(it.r, s.raster); outside.set(it.layer.id, s.beyond); } else this.render(it.r, this.lifted(it), quality);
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
    this.mark(); app.changed(); return true;
  }
  cancel() {
    if (this.moved && this.pictures) { this.quad = this.start; if (this.mesh) this.mesh = meshFromQuad(this.quad); app.view.drop(); this.paint(app.view.sheetCtx); }
    this.close(); if (this.moved) this.put((it) => it.full); app.refresh();
  }
  close() { clearTimeout(this.timer); app.view.live = null; app.mode = null; $('modeBar').hidden = true; app.syncTools(); }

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
  /** What a press at p would do: [action, handle]. */
  probe(p, zoom) {
    let hit = null; let best = 14 / zoom; for (const h of this.handles()) { const d = Math.hypot(h.p[0] - p[0], h.p[1] - p[1]); if (d < best) { best = d; hit = h; } } if (hit) return [hit.t, hit];
    const [u, v] = apply3(this.inverse(), p[0], p[1]); const room = (a, b) => { const l = Math.hypot(a[0] - b[0], a[1] - b[1]) * zoom; return l < 32 ? (32 - l) / 2 / Math.max(l, 0.01) : 0; }; const mu = room(this.quad[0], this.quad[1]); const mv = room(this.quad[0], this.quad[3]);
    return [u > -mu && u < 1 + mu && v > -mv && v < 1 + mv ? 'move' : 'rotate', null];
  }
  /** Mouse pointer for a place: arrows that follow the handle's direction on screen. */
  cursor(p, zoom) {
    if (this.quiet) return 'move'; const [act, hit] = this.probe(p, zoom); if (act === 'move') return 'move'; if (act === 'rotate') return TURN; if (act === 'mesh' || this.kind !== 'free') return 'grab';
    const m = app.view.matrix(); const q = this.quad; const [a, b] = act === 'edge' ? [mid(q[(hit.i + 2) % 4], q[(hit.i + 3) % 4]), hit.p] : [q[(hit.i + 2) % 4], hit.p]; const x = m.a * (b[0] - a[0]) + m.c * (b[1] - a[1]); const y = m.b * (b[0] - a[0]) + m.d * (b[1] - a[1]);
    return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][((Math.round(Math.atan2(y, x) / (Math.PI / 4)) % 4) + 4) % 4];
  }
  down(p, e, zoom) {
    const [act, hit] = this.probe(p, zoom); const from = { quad: this.quad.map((x) => [...x]), mesh: this.mesh?.map((x) => [...x]), center: this.center }; let used = false; clearTimeout(this.timer);
    return {
      type: 'mode', move: (q, ev) => { used = true; this.hold(); this.turned = 0; this.drag(act, hit, from, p, q, ev); if (!this.stage) this.settle(); this.tell(act, from, ev); app.draw(); }, up: () => { if (used || this.live) this.preview(); }, cancel: () => { this.quad = from.quad; this.mesh = from.mesh || null; if (used) this.preview(); }
    };
  }
  /** Size, angle or distance next to the pointer. */
  tell(act, from, ev) {
    if (this.quiet || act === 'mesh' || ev.clientX === undefined) return; const q = this.quad; const side = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]); const hud = $('hud'); const r = app.view.canvas.getBoundingClientRect();
    if (act !== 'move' && act !== 'rotate' && this.kind !== 'free') return;
    hud.textContent = act === 'move' ? `${Math.round(q[0][0] - from.quad[0][0])}, ${Math.round(q[0][1] - from.quad[0][1])} px` : act === 'rotate' ? `${(((this.turned % 360) + 540) % 360 - 180).toFixed(1)}°` : `${Math.round(side(q[0], q[1]))} × ${Math.round(side(q[0], q[3]))} px`;
    hud.style.left = `${ev.clientX - r.left}px`; hud.style.top = `${ev.clientY - r.top + 26}px`; hud.hidden = false;
  }
  inverse() { const m = quadMatrix(this.quad); const [a, b, c, d, e, f, g, h, i] = m; const A = e * i - f * h; const B = f * g - d * i; const C = d * h - e * g; const k = 1 / (a * A + b * B + c * C || 1e-12); return [A * k, (c * h - b * i) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, (c * d - a * f) * k, C * k, (b * g - a * h) * k, (a * e - b * d) * k]; }

  drag(act, hit, from, p, q, ev) {
    const dx = q[0] - p[0]; const dy = q[1] - p[1];
    if (act === 'mesh') { const m = from.mesh.map((x) => [...x]); m[hit.i] = [m[hit.i][0] + dx, m[hit.i][1] + dy]; const col = hit.i % 4; const row = hit.i >> 2; if ((col === 0 || col === 3) && (row === 0 || row === 3)) for (const [c, r] of [[col ? 2 : 1, row], [col, row ? 2 : 1], [col ? 2 : 1, row ? 2 : 1]]) { const k = r * 4 + c; m[k] = [m[k][0] + dx, m[k][1] + dy]; } this.mesh = m; return; } // a corner takes its neighbours along
    if (act === 'move') { let [mx, my] = [dx, dy]; if (ev.shiftKey) { if (Math.abs(mx) > Math.abs(my)) my = 0; else mx = 0; } mx = Math.round(mx); my = Math.round(my); const fn = ([x, y]) => [x + mx, y + my]; this.quad = from.quad.map(fn); if (from.mesh) this.mesh = from.mesh.map(fn); return; }
    if (act === 'rotate') { const [cx, cy] = from.center; let deg = (Math.atan2(q[1] - cy, q[0] - cx) - Math.atan2(p[1] - cy, p[0] - cx)) * 180 / Math.PI; if (ev.shiftKey) deg = Math.round(deg / 15) * 15; this.turned = deg; this.quad = from.quad; this.mesh = from.mesh || null; this.rotate(deg, from); return; }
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
    if (this.quiet) return; const at = this.surface(); const accent = '#3b82f6';
    const line = (pts, w = 1.5) => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.lineJoin = 'round'; g.strokeStyle = 'rgba(255, 255, 255, 0.75)'; g.lineWidth = (w + 1.5) / zoom; g.stroke(); g.strokeStyle = accent; g.lineWidth = w / zoom; g.stroke(); };
    const run = (fn) => Array.from({ length: 25 }, (_, i) => fn(i / 24));
    if (this.mesh) for (let i = 0; i < 4; i++) { const w = i % 3 ? 1 : 1.5; line(run((t) => at(t, i / 3)), w); line(run((t) => at(i / 3, t)), w); } else line([...this.quad, this.quad[0]]);
    // Handles turn with the box
    const q = this.quad; const turn = Math.atan2(q[1][1] - q[0][1], q[1][0] - q[0][0]); g.shadowColor = 'rgba(0, 0, 0, 0.35)'; g.shadowBlur = 3 * app.view.dpr; g.fillStyle = '#fff'; g.strokeStyle = accent; g.lineWidth = 1.5 / zoom;
    for (const h of this.handles()) { g.save(); g.translate(...h.p); g.rotate(h.t === 'edge' ? Math.atan2(q[(h.i + 1) % 4][1] - q[h.i][1], q[(h.i + 1) % 4][0] - q[h.i][0]) : turn); g.beginPath(); const [w, k] = h.t === 'edge' ? [14 / zoom, 6 / zoom] : h.t === 'mesh' ? [8 / zoom, 8 / zoom] : [10 / zoom, 10 / zoom]; g.roundRect(-w / 2, -k / 2, w, k, h.t === 'corner' ? 2.5 / zoom : 4 / zoom); g.fill(); g.shadowColor = 'transparent'; g.stroke(); g.restore(); }
  }
  bent() { const q = this.quad; return Math.hypot(q[0][0] + q[2][0] - q[1][0] - q[3][0], q[0][1] + q[2][1] - q[1][1] - q[3][1]) > 0.5; }
}
