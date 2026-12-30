/* What you see while layers are being moved or transformed.
 *
 * The painting is split once, when the drag starts, into flat pictures: everything under the moving
 * layers, the moving layers themselves, and what lies over them. Each frame only puts those pictures
 * together again, so the layers stay in their real place in the stack, with their opacity, blend mode
 * and clipping, however big they are. The exact pixels are worked out later (see transform-mode.js).
 */
import { TILE, tileKey, keyX, keyY } from './tiles.js';
import { effectReach } from './effects.js';
import { toCanvas } from './app.js';

/** Closest blend mode of the browser. Those without a match look slightly different until released. */
const OPS = {
  multiply: 'multiply', screen: 'screen', overlay: 'overlay', shade: 'multiply', shine: 'screen', shadeShine: 'hard-light', burn: 'color-burn', dodge: 'color-dodge', burnDodge: 'hard-light',
  softLight: 'soft-light', hardLight: 'hard-light', pinLight: 'hard-light', hardMix: 'hard-light', darken: 'darken', lighten: 'lighten', darkenColor: 'darken', lightenColor: 'lighten',
  difference: 'difference', exclude: 'exclusion', subtract: 'difference', divide: 'color-dodge', hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity'
};
const opOf = (l) => OPS[l.mode] || 'source-over';
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w); c.height = Math.max(1, h); return c; };
const plain = (l) => ({ ...l, visible: true, opacity: 1, mode: 'normal', clip: false });
const join = (a, b) => (a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : [...b]);

export class Live {
  /**
   * items: the rasters that move (see startTransform). nodes: the layers and folders they belong to.
   * box: what the transform's (0–1, 0–1) covers. pad: false leaves out shadows around the edge.
   * sheet: the painting as it is on screen now, when nothing has moved yet; saves drawing it all again.
   */
  constructor({ doc, items, nodes, box, partial = false, pad = true, sheet = null }) {
    Object.assign(this, { doc, items, box, partial, pad }); this.ids = new Set(nodes.map((n) => n.id)); this.of = doc.layers; this.touched = new Set();
    const steps = this.plan(); const first = steps.findIndex((s) => s.kind === 'moving'); const room = Math.max(1, Math.floor(100e6 / (doc.width * doc.height)));
    const later = (i) => steps.slice(i + 1).filter((s) => s.kind === 'adjust').map((s) => s.entries[0]);
    this.parts = []; let run = null; const endRun = () => { if (run) { this.parts.push({ base: { still: this.flat(run.list, run.adjusts), op: 'source-over', alpha: 1 } }); run = null; } };
    steps.forEach((s, i) => {
      if (i < first || first < 0) return; const adjusts = later(i);
      if (s.kind === 'adjust') { endRun(); return; }
      if (s.kind === 'moving') { endRun(); this.parts.push(...this.moving(s, adjusts)); return; }
      const [base, ...clips] = s.entries; const op = opOf(base);
      if (op === 'source-over' || this.parts.length >= room) { run ||= { list: [], adjusts }; run.list.push({ ...base, mode: 'normal', clip: false, opacity: base.opacity * s.alpha }, ...clips); return; }
      endRun(); this.parts.push({ base: { still: this.flat([plain(base), ...clips], adjusts), op, alpha: base.opacity * s.alpha } });
    });
    endRun();
    const below = (first < 0 ? steps : steps.slice(0, first)).flatMap((s) => s.entries.map((e, k) => (k ? e : { ...e, clip: false, opacity: e.opacity * s.alpha })));
    this.under = canvas(doc.width, doc.height); const g = this.under.getContext('2d'); if (sheet) g.drawImage(sheet, 0, 0);
    this.holding('base', () => this.bake(g, below, first < 0 ? [] : later(first), sheet ? [...this.touched] : this.keys([0, 0, doc.width, doc.height])));
    this.spare = [null, null];
  }

  /** The stack from bottom to top. Folders that only gather layers are opened up. */
  plan() {
    const { doc, ids } = this; const out = []; const holds = (l) => ids.has(l.id) || (l.kind === 'folder' && doc.descendants(l.id).some((d) => ids.has(d.id)));
    const walk = (list, alpha) => {
      for (let i = 0; i < list.length;) {
        const base = list[i]; let end = i + 1; while (end < list.length && list[end].clip) end++;
        const entries = list.slice(i, end); i = end; if (!base.visible || !base.opacity) continue;
        const open = base.kind === 'folder' && !ids.has(base.id) && entries.length === 1; const some = entries.some(holds);
        if (open && (some || (base.mode === 'pass' && base.opacity === 1 && !base.mask && !base.fx))) walk(doc.children(base.id), alpha * base.opacity);
        else out.push({ kind: some ? 'moving' : base.adjust ? 'adjust' : 'still', entries, alpha });
      }
    };
    walk(doc.children(0), 1); return out;
  }

  moving({ entries, alpha }, adjusts) {
    const [base, ...clips] = entries; const own = clips.filter((c) => c.adjust && c.visible); const out = [];
    const piece = (l, extra = []) => {
      const look = { op: opOf(l), alpha: l.opacity * (l === base ? alpha : 1) }; const all = [...extra, ...adjusts];
      return this.ids.has(l.id) ? { ...this.lift(l, all), ...look } : { still: this.holding('base', () => this.flat([plain(l)], all)), ...look };
    };
    const rest = (l) => ({ still: this.holding('base', () => this.flat([plain(l)], adjusts)), op: opOf(l), alpha: l.opacity * (l === base ? alpha : 1) }); // what a selection leaves behind
    if (this.partial && this.ids.has(base.id)) out.push({ base: rest(base) });
    const shown = clips.filter((c) => !c.adjust && c.visible && c.opacity); out.push({ base: piece(base, own), clips: shown.length ? shown.flatMap((c) => (this.partial && this.ids.has(c.id) ? [rest(c), piece(c)] : [piece(c)])) : null });
    return out;
  }

  /** Picture of a moving layer or folder, with its effects and the adjustment layers over it. */
  lift(l, adjusts) {
    const { doc } = this; const all = [l, ...doc.descendants(l.id)]; const mine = this.items.filter((it) => all.some((x) => x.raster === it.r || x.mask === it.r)); let b = null; for (const it of mine) b = join(b, it.box); if (!b) return { still: canvas(1, 1) };
    const inside = (r) => [Math.max(0, r[0]), Math.max(0, r[1]), Math.min(doc.width, r[2]), Math.min(doc.height, r[3])].map(Math.round); const pad = this.pad ? Math.ceil(Math.max(0, ...all.map((x) => effectReach(x.fx)))) : 0; const area = inside([b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad]);
    const keys = this.keys(area); for (const k of keys) this.touched.add(k);
    const wide = l.kind === 'layer' && mine.find((it) => it.wide); if (wide) return { picture: toCanvas(wide.wide, [b[0] + doc.width, b[1] + doc.height, b[2] + doc.width, b[3] + doc.height]), area: b };
    if (area[2] <= area[0] || area[3] <= area[1]) return { still: canvas(1, 1) };
    const c = canvas(area[2] - area[0], area[3] - area[1]); this.holding('part', () => this.bake(c.getContext('2d'), [plain(l)], adjusts.filter((a) => !a.mask?.tiles.size), keys, area[0], area[1])); return { picture: c, area };
  }

  keys([x0, y0, x1, y1]) { const out = []; for (let ty = Math.max(0, y0) >> 6; ty * TILE < Math.min(y1, this.doc.height); ty++) for (let tx = Math.max(0, x0) >> 6; tx * TILE < Math.min(x1, this.doc.width); tx++) out.push(tileKey(tx, ty)); return out; }
  /** A picture as big as the canvas with layers that stay where they are. */
  flat(list, adjusts) { const { width, height } = this.doc; const c = canvas(width, height); for (const k of this.bake(c.getContext('2d'), list, adjusts, this.keys([0, 0, width, height]))) this.touched.add(k); return c; }

  /** Runs fn while the painting holds only what moves ('part') or only what stays ('base'). */
  holding(which, fn) {
    const was = this.items.map((it) => it.r.tiles); for (const it of this.items) it.r.tiles = it[which].tiles; this.doc.memo.clear();
    try { return fn(); } finally { this.items.forEach((it, i) => { it.r.tiles = was[i]; }); this.doc.memo.clear(); }
  }
  /** Draws tiles of `list`; returns the ones that hold something. */
  bake(g, list, adjusts, keys, ox = 0, oy = 0) {
    const { doc } = this; const image = new ImageData(TILE, TILE); const { data } = image; const hit = [];
    for (const key of keys) {
      const buf = doc.take(); const has = doc.composeGroup(list, buf, key);
      if (has) { hit.push(key); for (const a of adjusts) if (a.visible && a.opacity) doc.adjustTile(buf, a, key); for (let i = 0; i < buf.length; i += 4) { const a = buf[i + 3]; const k = a > 0 ? 255 / a : 0; data[i] = buf[i] * k + 0.5; data[i + 1] = buf[i + 1] * k + 0.5; data[i + 2] = buf[i + 2] * k + 0.5; data[i + 3] = a * 255 + 0.5; } } else data.fill(0);
      g.putImageData(image, keyX(key) * TILE - ox, keyY(key) * TILE - oy); doc.give(buf);
    }
    return hit;
  }

  /** A picture of the whole canvas at k times its size (1, 0.5 or 0.25). */
  small(c, k) {
    if (k === 1) return c; this.less ||= new Map(); const id = c; let m = this.less.get(id); if (!m) this.less.set(id, m = {}); if (m[k]) return m[k];
    const s = canvas(Math.ceil(c.width * k), Math.ceil(c.height * k)); const g = s.getContext('2d'); g.imageSmoothingQuality = 'medium'; g.drawImage(c, 0, 0, c.width * k, c.height * k); return (m[k] = s);
  }
  scratch(i, g0) { const { width, height } = g0.canvas; let c = this.spare[i]; if (!c || c.width !== width || c.height !== height) c = this.spare[i] = canvas(width, height); const g = c.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.clearRect(...this.region); return g; }
  /** Where a point of a moving picture is now. */
  placer(piece, at) { const [x0, y0, x1, y1] = this.box; const [a, b, c, d] = piece.area; return (u, v) => at((a + (c - a) * u - x0) / (x1 - x0), (b + (d - b) * v - y0) / (y1 - y0)); }
  put(g, piece, op, alpha, at, n, smooth, k) {
    const r = this.region; let from = piece.still;
    if (from) { if (from.width === 1) { if (op === 'destination-in') g.clearRect(...r); return; } from = this.small(from, k); } else {
      const place = this.placer(piece, at); const warp = (to) => { to.save(); to.imageSmoothingEnabled = smooth; to.imageSmoothingQuality = 'medium'; to.scale(k, k); drawWarped(to, piece.picture, place, n); to.restore(); };
      if (n === 1) { g.globalAlpha = alpha; g.globalCompositeOperation = op; warp(g); return; }
      const s = this.scratch(1, g); warp(s); from = s.canvas; // in one go, so the small triangles never show
    }
    g.globalAlpha = alpha; g.globalCompositeOperation = op; g.drawImage(from, ...r, ...r);
  }
  /** Canvas px the moving pictures cover now. */
  reach(at, n) {
    let b = null; for (const p of this.parts.flatMap(({ base, clips }) => [base, ...(clips || [])])) if (p.picture) { const place = this.placer(p, at); for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const [x, y] = place(i / n, j / n); b = join(b, [x, y, x, y]); } }
    return b;
  }
  /** Puts the painting together on g. at(u, v): where a point of the box is now, in canvas px. n: 1 for flat
   * shapes, more for bent ones. k: size of g against the canvas. only: canvas px that need it; everything if null. */
  paint(g, at, n = 1, smooth = true, k = 1, only = null) {
    const { width, height } = g.canvas; const r = only ? [Math.max(0, Math.floor(only[0] * k) - 3), Math.max(0, Math.floor(only[1] * k) - 3), Math.min(width, Math.ceil(only[2] * k) + 3), Math.min(height, Math.ceil(only[3] * k) + 3)] : [0, 0, width, height];
    if (r[2] <= r[0] || r[3] <= r[1]) return; const area = this.region = [r[0], r[1], r[2] - r[0], r[3] - r[1]];
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.beginPath(); g.rect(...area); g.clip(); g.clearRect(...area); g.drawImage(this.small(this.under, k), ...area, ...area);
    for (const { base, clips } of this.parts) {
      if (!clips) { this.put(g, base, base.op, base.alpha, at, n, smooth, k); continue; }
      const s = this.scratch(0, g); s.save(); s.beginPath(); s.rect(...area); s.clip(); this.put(s, base, 'source-over', 1, at, n, smooth, k); for (const c of clips) this.put(s, c, c.op, c.alpha, at, n, smooth, k); this.put(s, base, 'destination-in', 1, at, n, smooth, k); s.restore();
      g.globalAlpha = base.alpha; g.globalCompositeOperation = base.op; g.drawImage(s.canvas, ...area, ...area);
    }
    g.restore();
  }
  /** The painting for the screen, at about the size it is shown (scale: screen px per canvas px). Only draws again what changed. */
  draft(at, n, smooth, scale) {
    const k = scale <= 0.25 ? 0.25 : scale <= 0.5 ? 0.5 : 1; const w = Math.ceil(this.doc.width * k); const h = Math.ceil(this.doc.height * k); let d = this.last; if (d?.k !== k) d = this.last = { k, canvas: canvas(w, h), was: null, all: true };
    const now = this.reach(at, n); if (d.all || now) this.paint(d.canvas.getContext('2d'), at, n, smooth, k, d.all ? null : d.was ? join(d.was, now) : now); d.all = false; d.was = now; return d.canvas;
  }
}

/** Draws a picture through any surface with small triangles. */
export function drawWarped(g, img, at, n) {
  const w = img.width; const h = img.height;
  if (n === 1) { const a = at(0, 0); const b = at(1, 0); const d = at(0, 1); g.save(); g.transform((b[0] - a[0]) / w, (b[1] - a[1]) / w, (d[0] - a[0]) / h, (d[1] - a[1]) / h, a[0], a[1]); g.drawImage(img, 0, 0); g.restore(); return; }
  const grow = 0.4;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u0 = i / n; const v0 = j / n; const u1 = (i + 1) / n; const v1 = (j + 1) / n; const a = at(u0, v0); const b = at(u1, v0); const c = at(u1, v1); const d = at(u0, v1);
    for (const [p, q, r, s, t] of [[a, b, d, 0, 0], [c, d, b, 1, 1]]) {
      g.save(); g.beginPath(); const mx = (p[0] + q[0] + r[0]) / 3; const my = (p[1] + q[1] + r[1]) / 3; for (const z of [p, q, r]) { const l = Math.hypot(z[0] - mx, z[1] - my) || 1; g.lineTo(z[0] + (z[0] - mx) / l * grow, z[1] + (z[1] - my) / l * grow); } g.closePath(); g.clip();
      const cw = w / n; const ch = h / n; const k = s ? -1 : 1; g.transform((q[0] - p[0]) / cw * k, (q[1] - p[1]) / cw * k, (r[0] - p[0]) / ch * k, (r[1] - p[1]) / ch * k, p[0], p[1]); g.drawImage(img, -(i + s) * cw, -(j + t) * ch); g.restore();
    }
  }
}
