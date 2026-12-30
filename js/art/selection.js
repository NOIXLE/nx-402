/* Selections: combining, growing, flood fill and their outline. A selection is a Raster
 * whose alpha says how selected each pixel is. No DOM and no app state in this file.
 */
import { Raster, TILE, ONE, tileKey, keyX, keyY } from './tiles.js';
import { distanceTo, softBlur } from './effects.js';

const setAll = (t, i, v) => { t[i] = t[i + 1] = t[i + 2] = t[i + 3] = v; };

/** op: 'new' | 'add' | 'subtract' | 'intersect'. Returns a new selection (or null when empty). */
export function combine(a, b, op) {
  if (op === 'new' || !a) return op === 'subtract' || op === 'intersect' ? (a ? null : op === 'intersect' ? null : a) : b;
  if (!b) return op === 'intersect' ? null : a;
  const out = new Raster(a.width, a.height);
  for (const key of new Set([...a.tiles.keys(), ...b.tiles.keys()])) {
    const p = a.tiles.get(key); const q = b.tiles.get(key);
    if (op === 'intersect' && !(p && q)) continue;
    if (op === 'subtract' && !p) continue;
    const t = out.writable(keyX(key), keyY(key));
    for (let i = 0; i < t.length; i += 4) {
      const u = p ? p[i + 3] : 0; const v = q ? q[i + 3] : 0;
      setAll(t, i, op === 'add' ? Math.max(u, v) : op === 'subtract' ? (u * (ONE - v)) / ONE : (u * v) / ONE);
    }
  }
  out.trim().prune();
  return out.tiles.size ? out : null;
}

export function invert(sel, width, height) {
  const all = Raster.solid(width, height);
  return sel ? combine(all, sel, 'subtract') : all;
}

/** From one byte per pixel (0–255). */
export function fromBytes(bytes, width, height) {
  const out = new Raster(width, height);
  for (let ty = 0; ty * TILE < height; ty++) for (let tx = 0; tx * TILE < width; tx++) {
    const w = Math.min(TILE, width - tx * TILE); const h = Math.min(TILE, height - ty * TILE); let used = false;
    for (let y = 0; y < h && !used; y++) { const s = (ty * TILE + y) * width + tx * TILE; for (let x = 0; x < w; x++) if (bytes[s + x]) { used = true; break; } }
    if (!used) continue;
    const t = out.writable(tx, ty);
    for (let y = 0; y < h; y++) { const s = (ty * TILE + y) * width + tx * TILE; for (let x = 0; x < w; x++) setAll(t, (y * TILE + x) * 4, (bytes[s + x] * ONE) / 255); }
  }
  return out;
}

/** Softens the stair steps of a hard-edged area (one byte per pixel), without moving its edge. */
export function soften(bytes, w, h) {
  const out = bytes.slice();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; const v = bytes[i]; const l = x ? bytes[i - 1] : v; const r = x < w - 1 ? bytes[i + 1] : v; const u = y ? bytes[i - w] : v; const d = y < h - 1 ? bytes[i + w] : v; if ((l === v && r === v) || (u === v && d === v)) continue; // straight borders stay sharp
    let n = 0; let c = 0; for (let b = Math.max(0, y - 1); b <= Math.min(h - 1, y + 1); b++) for (let a = Math.max(0, x - 1); a <= Math.min(w - 1, x + 1); a++) { n += bytes[b * w + a]; c++; } out[i] = n / c;
  }
  return out;
}

/** Fades the edge of a selection over about `r` pixels to each side. */
export function feather(sel, r) {
  const { width: w, height: h } = sel; const b = sel.bounds(); if (!b) return sel; const pad = Math.ceil(r * 2) + 2; const x0 = Math.max(0, b[0] - pad); const y0 = Math.max(0, b[1] - pad); const x1 = Math.min(w, b[2] + pad); const y1 = Math.min(h, b[3] + pad); const W = x1 - x0; const H = y1 - y0;
  // Room around it, where the canvas edge counts as selected if its last pixel is
  const P = pad; const a = new Float32Array((W + P * 2) * (H + P * 2)); const src = sel.copy(x0, y0, W, H); for (let y = 0; y < H + P * 2; y++) for (let x = 0; x < W + P * 2; x++) a[y * (W + P * 2) + x] = src[(Math.max(0, Math.min(H - 1, y - P)) * W + Math.max(0, Math.min(W - 1, x - P))) * 4 + 3];
  softBlur(a, W + P * 2, H + P * 2, r); const out = new Raster(w, h); const buf = new Uint16Array(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) setAll(buf, (y * W + x) * 4, a[(y + P) * (W + P * 2) + x + P] + 0.5); out.paste(x0, y0, W, H, buf); out.prune(); return out;
}

/** The opacity of a layer as a selection. */
export function fromOpacity(raster) {
  const out = new Raster(raster.width, raster.height);
  for (const [key, s] of raster.tiles) { const t = out.writable(keyX(key), keyY(key)); for (let i = 0; i < t.length; i += 4) setAll(t, i, s[i + 3]); }
  return out;
}

/** Expands (r > 0) or contracts (r < 0) by |r| pixels, with round corners. */
export function grow(sel, r) {
  if (r < 0) { const o = invert(sel, sel.width, sel.height); const g = o && grow(o, -r); return g ? invert(g, sel.width, sel.height) : sel; }
  const pad = Math.ceil(r) + 2; const w = TILE + pad * 2; const n = Math.ceil(pad / TILE); const out = new Raster(sel.width, sel.height); const keys = new Set();
  const mx = (sel.width - 1) >> 6; const my = (sel.height - 1) >> 6;
  for (const k of sel.tiles.keys()) for (let y = Math.max(0, keyY(k) - n); y <= Math.min(my, keyY(k) + n); y++) for (let x = Math.max(0, keyX(k) - n); x <= Math.min(mx, keyX(k) + n); x++) keys.add(tileKey(x, y));
  const buf = new Uint16Array(w * w * 4); const a = new Float32Array(w * w);
  for (const key of keys) {
    const tx = keyX(key); const ty = keyY(key); sel.copy(tx * TILE - pad, ty * TILE - pad, w, w, buf);
    for (let i = 0; i < a.length; i++) a[i] = buf[i * 4 + 3] / ONE;
    const d = distanceTo(a, w, w); const t = out.writable(tx, ty);
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) { const q = (y + pad) * w + x + pad; setAll(t, (y * TILE + x) * 4, Math.max(a[q], Math.min(1, Math.max(0, r + 1 - d[q]))) * ONE); }
  }
  out.trim().prune();
  return out;
}

/**
 * Flood fill over an 8-bit RGBA picture.
 * @param {{mode: 'transparent'|'color'|'all', tolerance: number, gap?: number}} o tolerance 0–255;
 *   gap closes openings up to that many pixels wide; 'all' takes every similar pixel, connected or not.
 * @returns {Uint8Array} 255 where filled
 */
export function flood(rgba, w, h, sx, sy, { mode, tolerance, gap = 0 }) {
  const out = new Uint8Array(w * h); const s = (sy * w + sx) * 4; const [R, G, B, A] = rgba.subarray(s, s + 4);
  const like = mode === 'transparent' ? (i) => rgba[i * 4 + 3] <= tolerance : (i) => {
    const k = i * 4; const a = rgba[k + 3]; if (Math.abs(a - A) > tolerance) return false;
    return A === 0 || (Math.abs(rgba[k] - R) <= tolerance && Math.abs(rgba[k + 1] - G) <= tolerance && Math.abs(rgba[k + 2] - B) <= tolerance);
  };
  if (mode === 'all') { for (let i = 0; i < out.length; i++) if (like(i)) out[i] = 255; return out; }
  let open = new Uint8Array(w * h); for (let i = 0; i < open.length; i++) open[i] = like(i) ? 1 : 0;
  if (!open[sy * w + sx]) return out;
  let wide = null;
  if (gap > 0) {
    // Fill only where a disc of half the gap fits, then grow back to the real edge
    const f = new Float32Array(w * h); for (let i = 0; i < f.length; i++) f[i] = open[i] ? 0 : 1;
    const d = distanceTo(f, w, h); const r = gap / 2; wide = open; open = new Uint8Array(w * h);
    for (let i = 0; i < open.length; i++) open[i] = d[i] > r ? 1 : 0;
    if (!open[sy * w + sx]) open = wide;
  }
  const stack = [sx, sy];
  while (stack.length) {
    const y = stack.pop(); let x = stack.pop(); let i = y * w + x;
    if (out[i] || !open[i]) continue;
    while (x > 0 && open[i - 1] && !out[i - 1]) { x--; i--; }
    let up = false; let down = false;
    for (; x < w && open[i] && !out[i]; x++, i++) {
      out[i] = 255;
      if (y > 0) { const n = open[i - w] && !out[i - w]; if (n && !up) stack.push(x, y - 1); up = n; }
      if (y < h - 1) { const n = open[i + w] && !out[i + w]; if (n && !down) stack.push(x, y + 1); down = n; }
    }
  }
  if (wide && open !== wide) {
    const f = new Float32Array(w * h); for (let i = 0; i < f.length; i++) f[i] = out[i] ? 1 : 0;
    const d = distanceTo(f, w, h); for (let i = 0; i < out.length; i++) if (wide[i] && d[i] <= gap / 2 + 1.5) out[i] = 255;
  }
  return out;
}

/** Outline as line pieces [x0, y0, x1, y1, …] along pixel borders, longest runs joined. */
export function outline(sel) {
  const b = sel.bounds(); if (!b) return new Float32Array(0);
  const [x0, y0, x1, y1] = b; const w = x1 - x0 + 2; const h = y1 - y0 + 2; const on = new Uint8Array(w * h); const half = ONE / 2;
  sel.forRect(x0, y0, x1, y1, false, (t, tx, ty, ax, ay, bx, by) => { for (let y = ay; y < by; y++) for (let x = ax; x < bx; x++) if (t[((y - ty * TILE) * TILE + x - tx * TILE) * 4 + 3] >= half) on[(y - y0 + 1) * w + x - x0 + 1] = 1; });
  const out = [];
  for (let y = 1; y < h; y++) { let from = -1; for (let x = 0; x <= w; x++) { const edge = x < w && on[y * w + x] !== on[(y - 1) * w + x]; if (edge && from < 0) from = x; if (!edge && from >= 0) { out.push(from + x0 - 1, y + y0 - 1, x + x0 - 1, y + y0 - 1); from = -1; } } }
  for (let x = 1; x < w; x++) { let from = -1; for (let y = 0; y <= h; y++) { const edge = y < h && on[y * w + x] !== on[y * w + x - 1]; if (edge && from < 0) from = y; if (!edge && from >= 0) { out.push(x + x0 - 1, from + y0 - 1, x + x0 - 1, y + y0 - 1); from = -1; } } }
  return Float32Array.from(out);
}
