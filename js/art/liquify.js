/* Liquify: pushes, swells, pinches or twirls the picture under the pen. The whole stroke keeps one
 * map of where each pixel comes from and always reads the untouched original, so going over
 * the same spot many times doesn't blur it. Same interface as Stroke. No DOM in this file.
 */
import { TILE, ONE, tileKey, Raster } from './tiles.js';

export const LIQUIFY_MODES = [['push', 'Push'], ['grow', 'Swell'], ['pinch', 'Pinch'], ['twirl', 'Twirl right'], ['twirlLeft', 'Twirl left'], ['restore', 'Undo warp']];

export class Liquify {
  constructor(raster, brush, _color, { selection = null } = {}) {
    this.raster = raster; this.b = brush; this.sel = selection; this.src = new Raster(raster.width, raster.height); this.src.tiles = new Map(raster.tiles); this.map = new Map(); this.last = null; this.key = null; this.tile = undefined;
  }

  to(x, y, pressure = 1) {
    const r = Math.max(2, this.b.size / 2); const step = Math.max(1, r * 0.12); const push = (this.b.liquify || 'push') === 'push';
    if (!this.last) { this.last = [x, y]; return push ? null : this.run([[x, y, 0, 0]], r, pressure); }
    const [ax, ay] = this.last; const len = Math.hypot(x - ax, y - ay); const n = Math.floor(len / step);
    if (!n) return !push && len < 0.01 ? this.run([[x, y, 0, 0]], r, pressure) : null;
    const dx = ((x - ax) / len) * step; const dy = ((y - ay) / len) * step; let box = null;
    this.last = [ax + dx * n, ay + dy * n];
    // Long jumps go in parts, so the working area stays small
    for (let i = 1; i <= n; i += 8) {
      const dabs = []; for (let j = i; j < Math.min(n + 1, i + 8); j++) dabs.push([ax + dx * j, ay + dy * j, dx, dy]);
      const b = this.run(dabs, r, pressure); if (b) box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : b;
    }
    return box;
  }

  /** Moves a rectangle of displacements between the tiles and a flat buffer. */
  exchange(x0, y0, w, h, buf, save) {
    for (let ty = y0 >> 6; ty <= (y0 + h - 1) >> 6; ty++) for (let tx = x0 >> 6; tx <= (x0 + w - 1) >> 6; tx++) {
      const key = tileKey(tx, ty); let t = this.map.get(key); if (save && !t) { t = new Float32Array(TILE * TILE * 2); this.map.set(key, t); }
      const ax = Math.max(x0, tx * TILE); const ex = Math.min(x0 + w, (tx + 1) * TILE);
      for (let y = Math.max(y0, ty * TILE); y < Math.min(y0 + h, (ty + 1) * TILE); y++) {
        const i = ((y - y0) * w + ax - x0) * 2; const j = ((y & 63) * TILE + (ax & 63)) * 2; const n = (ex - ax) * 2;
        if (save) t.set(buf.subarray(i, i + n), j); else if (t) buf.set(t.subarray(j, j + n), i); else buf.fill(0, i, i + n);
      }
    }
  }

  /** Applies the dabs to the displacements, then redraws the touched pixels once. */
  run(dabs, r, pressure) {
    const { width, height } = this.raster; let x0 = Infinity; let y0 = Infinity; let x1 = 0; let y1 = 0;
    for (const [cx, cy] of dabs) { x0 = Math.min(x0, Math.floor(cx - r)); y0 = Math.min(y0, Math.floor(cy - r)); x1 = Math.max(x1, Math.ceil(cx + r)); y1 = Math.max(y1, Math.ceil(cy + r)); }
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(width, x1); y1 = Math.min(height, y1); if (x1 <= x0 || y1 <= y0) return null;
    const w = x1 - x0; const h = y1 - y0; const size = w * h * 2;
    if (!this.now || this.now.length < size) { this.now = new Float32Array(size); this.next = new Float32Array(size); }
    const { now, next } = this; this.exchange(x0, y0, w, h, now, false);
    const force = (this.b.density / 100) * pressure; const mode = this.b.liquify || 'push'; const rr = 1 / (r * r);
    for (const [cx, cy, dx, dy] of dabs) {
      const ya = Math.max(y0, Math.floor(cy - r)); const yb = Math.min(y1, Math.ceil(cy + r));
      const span = (y) => { const v = y + 0.5 - cy; const s = Math.sqrt(Math.max(0, r * r - v * v)); return [Math.max(x0, Math.floor(cx - s)), Math.min(x1, Math.ceil(cx + s))]; };
      for (let y = ya; y < yb; y++) {
        const [xa, xb] = span(y); const v = y + 0.5 - cy;
        for (let x = xa, k = ((y - y0) * w + xa - x0) * 2; x < xb; x++, k += 2) {
          const u = x + 0.5 - cx; const q = (u * u + v * v) * rr; if (q >= 1) { next[k] = now[k]; next[k + 1] = now[k + 1]; continue; }
          const f = (1 - q) * (1 - q) * force; let mx; let my;
          if (mode === 'restore') { next[k] = now[k] * (1 - f * 0.3); next[k + 1] = now[k + 1] * (1 - f * 0.3); continue; }
          if (mode === 'push') { mx = -dx * f; my = -dy * f; } else if (mode === 'grow' || mode === 'pinch') { const s = (mode === 'grow' ? -0.05 : 0.05) * f; mx = u * s; my = v * s; } else { const a = (mode === 'twirl' ? -0.07 : 0.07) * f; const c = Math.cos(a) - 1; const s = Math.sin(a); mx = u * c - v * s; my = u * s + v * c; }
          // The displacement already stored where this pixel's paint comes from, interpolated
          const px = Math.max(0, Math.min(w - 1, x - x0 + mx)); const py = Math.max(0, Math.min(h - 1, y - y0 + my)); const ix = Math.min(px | 0, Math.max(0, w - 2)); const iy = Math.min(py | 0, Math.max(0, h - 2)); const fx = px - ix; const fy = py - iy;
          const a = (iy * w + ix) * 2; const right = w > 1 ? 2 : 0; const b = h > 1 ? a + w * 2 : a; const k0 = (1 - fx) * (1 - fy); const k1 = fx * (1 - fy); const k2 = (1 - fx) * fy; const k3 = fx * fy;
          next[k] = mx + now[a] * k0 + now[a + right] * k1 + now[b] * k2 + now[b + right] * k3; next[k + 1] = my + now[a + 1] * k0 + now[a + right + 1] * k1 + now[b + 1] * k2 + now[b + right + 1] * k3;
        }
      }
      for (let y = ya; y < yb; y++) { const [xa, xb] = span(y); if (xb > xa) { const i = ((y - y0) * w + xa - x0) * 2; now.set(next.subarray(i, i + (xb - xa) * 2), i); } }
    }
    this.exchange(x0, y0, w, h, now, true); this.key = null;
    for (let ty = y0 >> 6; ty <= (y1 - 1) >> 6; ty++) for (let tx = x0 >> 6; tx <= (x1 - 1) >> 6; tx++) { const key = tileKey(tx, ty); const own = this.raster.tiles.get(key); if (own && this.src.tiles.get(key) === own) this.src.tiles.set(key, own.slice()); } // the original is copied only where it changes
    for (let ty = y0 >> 6; ty <= (y1 - 1) >> 6; ty++) for (let tx = x0 >> 6; tx <= (x1 - 1) >> 6; tx++) {
      const sl = this.sel ? this.sel.tiles.get(tileKey(tx, ty)) : null; if (this.sel && !sl) continue;
      const tile = this.raster.writable(tx, ty); const ax = Math.max(x0, tx * TILE); const ex = Math.min(x1, (tx + 1) * TILE);
      for (let y = Math.max(y0, ty * TILE); y < Math.min(y1, (ty + 1) * TILE); y++) for (let x = ax, k = ((y - y0) * w + ax - x0) * 2, i = ((y & 63) * TILE + (ax & 63)) * 4; x < ex; x++, k += 2, i += 4) {
        const lim = sl ? sl[i + 3] / ONE : 1; this.sample(x + now[k] * lim, y + now[k + 1] * lim, tile, i);
      }
    }
    return [x0, y0, x1, y1];
  }

  tileAt(x, y) { const key = tileKey(x >> 6, y >> 6); if (key !== this.key) { this.key = key; this.tile = this.src.tiles.get(key); } return this.tile; }

  /** Writes the original picture at (u, v), counted from pixel centers, into out[i..i+3]. */
  sample(u, v, out, i) {
    const x0 = Math.floor(u); const y0 = Math.floor(v); const fx = u - x0; const fy = v - y0; const { src } = this;
    if (x0 >= 0 && y0 >= 0 && (x0 & 63) < 63 && (y0 & 63) < 63 && x0 + 1 < src.width && y0 + 1 < src.height) { // all four neighbours in one tile
      const t = this.tileAt(x0, y0); if (!t) { out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0; return; }
      const a = ((y0 & 63) * TILE + (x0 & 63)) * 4; const b = a + TILE * 4; const k0 = (1 - fx) * (1 - fy); const k1 = fx * (1 - fy); const k2 = (1 - fx) * fy; const k3 = fx * fy;
      for (let c = 0; c < 4; c++) out[i + c] = t[a + c] * k0 + t[a + 4 + c] * k1 + t[b + c] * k2 + t[b + 4 + c] * k3 + 0.5;
      return;
    }
    let r = 0.5; let g = 0.5; let bl = 0.5; let al = 0.5;
    for (let j = 0; j < 2; j++) for (let n = 0; n < 2; n++) { const x = x0 + n; const y = y0 + j; if (x < 0 || y < 0 || x >= src.width || y >= src.height) continue; const k = (n ? fx : 1 - fx) * (j ? fy : 1 - fy); if (!k) continue; const t = this.tileAt(x, y); if (!t) continue; const q = ((y & 63) * TILE + (x & 63)) * 4; r += t[q] * k; g += t[q + 1] * k; bl += t[q + 2] * k; al += t[q + 3] * k; }
    out[i] = r; out[i + 1] = g; out[i + 2] = bl; out[i + 3] = al;
  }
}
