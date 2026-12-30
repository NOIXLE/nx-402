/* Photo retouching with a brush: clone, heal, and lighten / darken / color strength.
 * The brush only says how much each pixel is covered; the change is always worked out from the
 * picture as it was before the stroke, so going over the same place twice never piles up.
 * No DOM and no app state in this file.
 */
import { Raster, ONE, TILE, tileKey, keyX, keyY } from './tiles.js';
import { Stroke } from './brush.js';
import { distanceTo } from './effects.js';

export const isRetouch = (b) => ['clone', 'heal', 'tone'].includes(b?.kind);
export const TONES = [['dodge', 'Lighten'], ['burn', 'Darken'], ['saturate', 'More color'], ['desaturate', 'Less color'], ['redeye', 'Remove red eye']];
export const RANGES = [['all', 'All tones'], ['shadows', 'Shadows'], ['mid', 'Midtones'], ['lights', 'Highlights']];
const MARK = [0.55, 0.36, 0.96]; // shows where an automatic heal will act

export class Retouch {
  /**
   * @param {{doc: object, selection?: Raster, lockAlpha?: boolean, offset?: number[] | null}} opts
   *   offset: from the source to the painted place. Null lets the healing brush find its own source.
   * @param {object} shared strokes that mirror each other use the same one
   */
  constructor(raster, brush, opts, shared = {}) {
    shared.wash ||= new Raster(raster.width, raster.height); shared.before ||= new Map(); shared.seen ||= new Map();
    Object.assign(this, { raster, brush, shared, doc: opts.doc, lock: !!opts.lockAlpha, offset: opts.offset?.map(Math.round) || null });
    this.s = new Stroke(shared.wash, { ...brush, kind: brush.kind === 'tone' ? 'pencil' : 'marker', blending: 0, persistence: 0, mode: '' }, [1, 1, 1], { selection: opts.selection });
  }

  /** The layer's tile as it was before the stroke. */
  old(key) { const { before } = this.shared; return before.has(key) ? before.get(key) : this.raster.tiles.get(key) || null; }

  /** What is copied from: this layer, or everything visible, always from before the stroke. */
  source(key) {
    if (!this.brush.merged) return this.old(key);
    const { seen } = this.shared; if (seen.has(key)) return seen.get(key);
    const { tiles } = this.raster; const now = tiles.get(key); const was = this.old(key); if (was) tiles.set(key, was); else tiles.delete(key);
    this.doc.memo.clear(); const c = this.doc.composite(key); const t = new Uint16Array(c.length); for (let i = 0; i < c.length; i++) t[i] = Math.min(ONE, c[i] * ONE + 0.5);
    if (now) tiles.set(key, now); else tiles.delete(key); this.doc.memo.clear(); seen.set(key, t); return t;
  }

  to(...p) {
    const box = this.s.to(...p); if (!box) return null; const { wash, before } = this.shared; const { brush, offset } = this; const px = [0, 0, 0];
    const change = brush.kind === 'tone' ? toneOf(brush) : null; const { width, height } = this.raster;
    wash.forRect(...box, false, (own, tx, ty, ax, ay, bx, by) => {
      const key = tileKey(tx, ty); if (!before.has(key)) before.set(key, this.raster.tiles.get(key)?.slice() || null);
      const old = before.get(key); if (change && !old) return; const out = this.raster.writable(tx, ty); let sk = -1; let st = null;
      for (let y = ay; y < by; y++) for (let x = ax, i = ((y - ty * TILE) * TILE + ax - tx * TILE) * 4; x < bx; x++, i += 4) {
        const m = own[i + 3] / ONE; if (!m) continue; const a = old ? old[i + 3] : 0;
        if (change) { if (!a) continue; for (let c = 0; c < 3; c++) px[c] = Math.min(1, old[i + c] / a); change(px); for (let c = 0; c < 3; c++) out[i + c] = old[i + c] + (px[c] * a - old[i + c]) * m + 0.5; continue; }
        if (!offset) { for (let c = 0; c < 4; c++) { const o = old ? old[i + c] : 0; out[i + c] = o + ((c < 3 ? MARK[c] : 1) * ONE - o) * m * 0.45; } continue; }
        const u = x - offset[0]; const v = y - offset[1]; if (u < 0 || v < 0 || u >= width || v >= height) continue;
        const k = tileKey(u >> 6, v >> 6); if (k !== sk) { sk = k; st = this.source(k); } const j = ((v & 63) * TILE + (u & 63)) * 4; const sa = st ? st[j + 3] : 0;
        if (this.lock) { if (!sa) continue; for (let c = 0; c < 3; c++) out[i + c] = old ? old[i + c] + (st[j + c] / sa * a - old[i + c]) * m + 0.5 : 0; } else for (let c = 0; c < 4; c++) { const o = old ? old[i + c] : 0; out[i + c] = o + ((st ? st[j + c] : 0) - o) * m + 0.5; }
      }
    });
    return box;
  }

  /** Healing happens when the pen is lifted: the copied detail takes the color and light around it. */
  finish() {
    if (this.brush.kind !== 'heal' || this.shared.done) return null; this.shared.done = true;
    const { wash } = this.shared; wash.prune(); const b = wash.bounds(); if (!b) return null; const { width, height } = this.raster; const pad = 14;
    const x0 = Math.max(0, b[0] - pad); const y0 = Math.max(0, b[1] - pad); const x1 = Math.min(width, b[2] + pad); const y1 = Math.min(height, b[3] + pad); const w = x1 - x0; const h = y1 - y0;
    const cover = new Float32Array(w * h); const at = (get, x, y) => { const t = get.call(this, tileKey(x >> 6, y >> 6)); return t ? [t, ((y & 63) * TILE + (x & 63)) * 4] : null; };
    wash.forRect(x0, y0, x1, y1, false, (t, tx, ty, ax, ay, bx, by) => { for (let y = ay; y < by; y++) for (let x = ax; x < bx; x++) cover[(y - y0) * w + x - x0] = t[((y & 63) * TILE + (x & 63)) * 4 + 3] / ONE; });
    const offset = this.offset || this.search(cover, x0, y0, w, h, at); const base = new Float32Array(w * h * 4); const from = new Float32Array(w * h * 4); const gap = new Float32Array(w * h * 4); const known = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const q = y * w + x; const i = q * 4; const p = at(this.source, x + x0, y + y0); if (p) for (let c = 0; c < 4; c++) base[i + c] = p[0][p[1] + c];
      const u = x + x0 - offset[0]; const v = y + y0 - offset[1]; if (u < 0 || v < 0 || u >= width || v >= height) { from.set(base.subarray(i, i + 4), i); continue; }
      const s = at(this.source, u, v); if (s) for (let c = 0; c < 4; c++) from[i + c] = s[0][s[1] + c];
      if (cover[q] < 0.01) { known[q] = 1; for (let c = 0; c < 4; c++) gap[i + c] = base[i + c] - from[i + c]; }
    }
    spread(gap, known, w, h);
    for (const key of wash.tiles.keys()) {
      const tx = keyX(key) * TILE; const ty = keyY(key) * TILE; const old = this.old(key); const out = this.raster.writable(keyX(key), keyY(key));
      for (let y = Math.max(ty, y0); y < Math.min(ty + TILE, y1); y++) for (let x = Math.max(tx, x0); x < Math.min(tx + TILE, x1); x++) {
        const q = (y - y0) * w + x - x0; const m = cover[q]; const i = ((y - ty) * TILE + x - tx) * 4; const g = q * 4; const oa = old ? old[i + 3] : 0; if (!m) { for (let c = 0; c < 4; c++) out[i + c] = old ? old[i + c] : 0; continue; }
        const A = Math.max(0, Math.min(ONE, from[g + 3] + gap[g + 3])); const k = this.lock ? (A ? oa / A : 0) : 1;
        for (let c = 0; c < 3; c++) { const o = old ? old[i + c] : 0; out[i + c] = o + (Math.max(0, Math.min(A, from[g + c] + gap[g + c])) * k - o) * m + 0.5; } if (!this.lock) out[i + 3] = oa + (A - oa) * m + 0.5;
      }
    }
    return [x0, y0, x1, y1];
  }

  /** Nearby place whose surroundings look most like the ones of the painted spot. */
  search(cover, x0, y0, w, h, at) {
    const hole = cover.map((v) => (v >= 0.01 ? 1 : 0)); const d = distanceTo(hole, w, h); const ring = []; for (let i = 0; i < d.length; i++) if (d[i] > 0 && d[i] < 9) ring.push(i);
    const step = Math.max(1, Math.floor(ring.length / 700)); const picks = ring.filter((_, i) => i % step === 0); const inner = []; for (let i = 0; i < hole.length; i += Math.max(1, Math.floor(hole.length / 900))) if (hole[i]) inner.push(i);
    const { width, height } = this.raster; const size = this.s.size(1); let best = [size * 1.5, 0]; let least = Infinity;
    for (const far of [1.15, 1.6, 2.3, 3.4]) for (let n = 0; n < 16; n++) {
      const a = n * Math.PI / 8 + far; const o = [Math.round(Math.cos(a) * size * far), Math.round(Math.sin(a) * size * far)]; const mean = [0, 0, 0, 0]; const diffs = []; let bad = 0;
      for (const i of inner) { const x = i % w - o[0]; const y = Math.floor(i / w) - o[1]; if (x + x0 < 0 || y + y0 < 0 || x + x0 >= width || y + y0 >= height || (x >= 0 && y >= 0 && x < w && y < h && hole[y * w + x])) bad++; }
      if (bad > inner.length * 0.02) continue;
      for (const i of picks) { const x = i % w + x0; const y = Math.floor(i / w) + y0; const u = x - o[0]; const v = y - o[1]; if (u < 0 || v < 0 || u >= width || v >= height) continue; const p = at(this.source, x, y); const s = at(this.source, u, v); const e = [0, 1, 2, 3].map((c) => ((p ? p[0][p[1] + c] : 0) - (s ? s[0][s[1] + c] : 0)) / ONE); diffs.push(e); for (let c = 0; c < 4; c++) mean[c] += e[c]; }
      if (diffs.length < picks.length / 2) continue; let score = far * 0.0004;
      for (const e of diffs) for (let c = 0; c < 4; c++) score += (e[c] - mean[c] / diffs.length) ** 2 / diffs.length; for (const m of mean) score += (m / diffs.length) ** 2 * 0.3;
      if (score < least) { least = score; best = o; }
    }
    return best.map(Math.round);
  }
}

function toneOf({ tone = 'dodge', range = 'all', amount = 40 }) {
  const k = amount / 100; const part = { all: () => 1, shadows: (l) => (1 - l) ** 2, mid: (l) => 4 * l * (1 - l), lights: (l) => l * l }[range] || (() => 1);
  return (c) => {
    const l = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]; const t = k * part(l);
    if (tone === 'redeye') { const calm = Math.max(c[1], c[2]); const red = Math.max(0, Math.min(1, (c[0] / Math.max(0.02, calm) - 1.3) * 2)) * t; const dark = (c[1] + c[2]) / 2; c[0] += (dark - c[0]) * red; return; } for (let i = 0; i < 3; i++) c[i] = tone === 'dodge' ? c[i] + (1 - c[i]) * t * (0.25 + 0.75 * l) : tone === 'burn' ? c[i] * (1 - t * 0.8) : Math.max(0, Math.min(1, l + (c[i] - l) * (tone === 'saturate' ? 1 + t * 1.5 : 1 - t)));
  };
}

/** Fills the unknown pixels smoothly from the known ones around them (4 channels, in place). */
function spread(v, known, w, h) {
  if (w < 2 && h < 2) return; const W = Math.ceil(w / 2); const H = Math.ceil(h / 2); const small = new Float32Array(W * H * 4); const n = new Float32Array(W * H); let open = false;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const q = y * w + x; if (!known[q]) { open = true; continue; } const o = (y >> 1) * W + (x >> 1); n[o]++; for (let c = 0; c < 4; c++) small[o * 4 + c] += v[q * 4 + c]; }
  if (!open) return; let some = false; for (let i = 0; i < n.length; i++) if (n[i]) { some = true; for (let c = 0; c < 4; c++) small[i * 4 + c] /= n[i]; n[i] = 1; } if (!some) return;
  spread(small, n, W, H);
  const free = []; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const q = y * w + x; if (known[q]) continue; free.push(q); const fx = Math.max(0, Math.min(W - 1, (x - 0.5) / 2)); const fy = Math.max(0, Math.min(H - 1, (y - 0.5) / 2)); const ix = Math.min(W - 1, fx | 0); const iy = Math.min(H - 1, fy | 0); const jx = Math.min(W - 1, ix + 1); const jy = Math.min(H - 1, iy + 1); const tx = fx - ix; const ty = fy - iy;
    for (let c = 0; c < 4; c++) v[q * 4 + c] = (small[(iy * W + ix) * 4 + c] * (1 - tx) + small[(iy * W + jx) * 4 + c] * tx) * (1 - ty) + (small[(jy * W + ix) * 4 + c] * (1 - tx) + small[(jy * W + jx) * 4 + c] * tx) * ty;
  }
  // A few passes at each size settle it into a smooth surface that meets its borders
  for (let pass = 0; pass < 6; pass++) for (const q of free) { const x = q % w; const l = x ? q - 1 : q; const r = x < w - 1 ? q + 1 : q; const u = q >= w ? q - w : q; const d = q < w * (h - 1) ? q + w : q; for (let c = 0; c < 4; c++) v[q * 4 + c] = (v[l * 4 + c] + v[r * 4 + c] + v[u * 4 + c] + v[d * 4 + c]) / 4; }
}
