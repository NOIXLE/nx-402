/* Non-destructive layer effects, computed tile by tile from the layer's opacity.
 * No DOM and no app state in this file.
 *
 * node.fx = { outline: {size, color, place}, shadow: {x, y, blur, opacity, color},
 *             fringe: {width, amount}, paper: {id, amount, scale} }, each optional.
 */
import { TILE } from './tiles.js';
import { getTexture } from './shapes.js';

const FAR = 1e9;

/** Exact squared distance to the nearest zero of `f` (Felzenszwalb), in place, w × h. */
export function distances(f, w, h) {
  const n = Math.max(w, h); const d = new Float32Array(n); const v = new Int32Array(n); const z = new Float32Array(n + 1);
  const line = (start, step, len) => {
    let k = 0; v[0] = 0; z[0] = -FAR; z[1] = FAR;
    for (let q = 1; q < len; q++) {
      const fq = f[start + q * step] + q * q; let s;
      do { const p = v[k]; s = (fq - f[start + p * step] - p * p) / (2 * q - 2 * p); } while (s <= z[k] && --k >= 0);
      if (k < 0) { k = 0; z[0] = -FAR; } else { k++; z[k] = s; }
      v[k] = q; z[k + 1] = FAR;
    }
    k = 0;
    for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; const p = v[k]; d[q] = (q - p) ** 2 + f[start + p * step]; }
    for (let q = 0; q < len; q++) f[start + q * step] = d[q];
  };
  for (let x = 0; x < w; x++) line(x, w, h);
  for (let y = 0; y < h; y++) line(y * w, 1, w);
  return f;
}

/** Distance from each pixel to the painted area, using partial opacity for smooth edges. */
export function distanceTo(alpha, w, h, invert = false) {
  const f = new Float32Array(w * h);
  for (let i = 0; i < f.length; i++) { const a = invert ? 1 - alpha[i] : alpha[i]; f[i] = a >= 0.999 ? 0 : a > 0.02 ? (1 - a) ** 2 : 1e6; }
  distances(f, w, h);
  for (let i = 0; i < f.length; i++) f[i] = Math.sqrt(f[i]);
  return f;
}

let spare = new Float32Array(0); // kept between calls: making a big one is slow

/** Three box passes ≈ Gaussian, in place. `ch` channels side by side. Columns are done a whole row at a
 * time: jumping down one column after another is several times slower. */
export function softBlur(buf, w, h, radius, ch = 1) {
  const r = Math.max(1, Math.round(radius / 1.7)); const k = 1 / (2 * r + 1); const W = w * ch; const line = new Float32Array(W); if (spare.length < W * h) spare = new Float32Array(W * h); const from = spare; const sum = new Float64Array(W); if (buf.length > W * h) buf = buf.subarray(0, W * h);
  for (let n = 0; n < 3; n++) {
    for (let y = 0; y < h; y++) {
      const o = y * W; for (let i = 0; i < W; i++) line[i] = buf[o + i];
      if (ch === 4) { // the four channels together
        let a = 0; let b = 0; let c = 0; let d = 0; for (let i = 0, e = Math.min(W, (r + 1) * 4); i < e; i += 4) { a += line[i]; b += line[i + 1]; c += line[i + 2]; d += line[i + 3]; }
        const add = (r + 1) * 4; const sub = r * 4;
        for (let i = 0; i < W; i += 4) {
          buf[o + i] = a * k; buf[o + i + 1] = b * k; buf[o + i + 2] = c * k; buf[o + i + 3] = d * k;
          const p = i + add; if (p < W) { a += line[p]; b += line[p + 1]; c += line[p + 2]; d += line[p + 3]; } if (i >= sub) { const q = i - sub; a -= line[q]; b -= line[q + 1]; c -= line[q + 2]; d -= line[q + 3]; }
        }
        continue;
      }
      for (let c = 0; c < ch; c++) {
        let s = 0; for (let i = c, e = Math.min(W, (r + 1) * ch); i < e; i += ch) s += line[i];
        const add = (r + 1) * ch; const sub = r * ch;
        for (let i = c; i < W; i += ch) { buf[o + i] = s * k; if (i + add < W) s += line[i + add]; if (i >= sub) s -= line[i - sub]; }
      }
    }
    from.set(buf); sum.fill(0); for (let y = 0; y <= r && y < h; y++) { const o = y * W; for (let i = 0; i < W; i++) sum[i] += from[o + i]; }
    for (let y = 0; y < h; y++) {
      const o = y * W; const a = (y + r + 1) * W; const b = (y - r) * W; const more = y + r + 1 < h; const less = y >= r;
      if (more && less) for (let i = 0; i < W; i++) { const v = sum[i]; buf[o + i] = v * k; sum[i] = v + from[a + i] - from[b + i]; } else if (more) for (let i = 0; i < W; i++) { const v = sum[i]; buf[o + i] = v * k; sum[i] = v + from[a + i]; } else if (less) for (let i = 0; i < W; i++) { const v = sum[i]; buf[o + i] = v * k; sum[i] = v - from[b + i]; } else for (let i = 0; i < W; i++) buf[o + i] = sum[i] * k;
    }
  }
  return buf;
}

/** How far around a tile the effects look. */
export function effectReach(fx) {
  if (!fx) return 0;
  let r = 0;
  if (fx.outline) r = Math.max(r, Math.ceil(fx.outline.size) + 2);
  if (fx.shadow) r = Math.max(r, Math.ceil(fx.shadow.blur * 1.8 + Math.max(Math.abs(fx.shadow.x), Math.abs(fx.shadow.y))) + 3);
  if (fx.fringe) r = Math.max(r, Math.ceil(fx.fringe.width) + 2);
  return r;
}

/** What goes UNDER the layer: shadow, then outer outline. Adds to `out` (premultiplied 0–1). */
export function paintUnder(out, fx, region, pad) {
  const w = TILE + pad * 2; let used = false;
  const over = (o, a, c) => { const k = 1 - a; out[o] = out[o] * k + c[0] * a; out[o + 1] = out[o + 1] * k + c[1] * a; out[o + 2] = out[o + 2] * k + c[2] * a; out[o + 3] = out[o + 3] * k + a; };
  if (fx.shadow) {
    const s = fx.shadow; const b = Float32Array.from(region);
    if (s.blur > 0) softBlur(b, w, w, s.blur);
    const dx = Math.round(s.x); const dy = Math.round(s.y);
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
      const a = b[(y + pad - dy) * w + x + pad - dx] * s.opacity;
      if (a > 0.0005) { over((y * TILE + x) * 4, Math.min(1, a), s.color); used = true; }
    }
  }
  if (fx.outline && fx.outline.place !== 'inside') {
    const d = distanceTo(region, w, w); const { size, color } = fx.outline;
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
      const a = Math.min(1, size + 1 - d[(y + pad) * w + x + pad]);
      if (a > 0) { over((y * TILE + x) * 4, a, color); used = true; }
    }
  }
  return used;
}

/** What changes the layer's own pixels: paper, fringe, inner outline. */
export function paintInside(buf, fx, region, pad, key, tx, ty) {
  if (fx.paper?.id) {
    const t = getTexture(fx.paper.id); const step = 100 / (fx.paper.scale || 100); const amount = fx.paper.amount / 100;
    const n = t ? Math.sqrt(t.length) : 0;
    if (t) for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
      const v = t[((ty * TILE + y) * step & (n - 1)) * n + ((tx * TILE + x) * step & (n - 1))] / 255; const k = 1 - amount * (1 - v); const o = (y * TILE + x) * 4;
      buf[o] *= k; buf[o + 1] *= k; buf[o + 2] *= k;
    }
  }
  const inner = fx.outline?.place === 'inside' ? fx.outline : null;
  if (!fx.fringe && !inner) return;
  const w = TILE + pad * 2; const d = distanceTo(region, w, w, true);
  for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
    const o = (y * TILE + x) * 4; if (buf[o + 3] <= 0) continue;
    const near = d[(y + pad) * w + x + pad];
    if (fx.fringe && near < fx.fringe.width) {
      // Pigment gathers at the edge, like dried watercolor
      const k = 1 - (fx.fringe.amount / 100) * (1 - near / fx.fringe.width) ** 1.5 * 0.75;
      buf[o] *= k; buf[o + 1] *= k; buf[o + 2] *= k;
    }
    if (inner) {
      const a = Math.min(1, inner.size + 1 - near);
      if (a > 0) for (let c = 0; c < 3; c++) buf[o + c] = buf[o + c] * (1 - a) + inner.color[c] * buf[o + 3] * a;
    }
  }
}
