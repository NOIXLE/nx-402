/* Transforms: affine, perspective and mesh warp, with good resampling.
 * No DOM and no app state in this file. Coordinates are canvas px.
 */
import { ONE } from './tiles.js';

/** 3×3 matrix (row by row) that sends the unit square to four points: top-left, top-right, bottom-right, bottom-left. */
export function quadMatrix([[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const dx1 = x1 - x2; const dx2 = x3 - x2; const sx = x0 - x1 + x2 - x3; const dy1 = y1 - y2; const dy2 = y3 - y2; const sy = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1 || 1e-9; const g = (sx * dy2 - dx2 * sy) / den; const h = (dx1 * sy - sx * dy1) / den;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}
export function invert3([a, b, c, d, e, f, g, h, i]) {
  const A = e * i - f * h; const B = f * g - d * i; const C = d * h - e * g; const det = a * A + b * B + c * C || 1e-12;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det);
}
export const apply3 = (m, x, y) => { const w = m[6] * x + m[7] * y + m[8]; return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w]; };

/** True when the four corners form a shape that can be drawn (convex, not folded). */
export function isSound(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) { const [ax, ay] = q[i]; const [bx, by] = q[(i + 1) % 4]; const [cx, cy] = q[(i + 2) % 4]; const c = (bx - ax) * (cy - by) - (by - ay) * (cx - bx); if (Math.abs(c) < 0.5) return false; if (sign && Math.sign(c) !== sign) return false; sign = Math.sign(c); }
  return true;
}

/** Flat 4 × 4 control mesh over a quad, 16 points row by row. */
export function meshFromQuad(quad) {
  const m = quadMatrix(quad); const out = [];
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) out.push(apply3(m, i / 3, j / 3));
  return out;
}
const bez = (t) => { const s = 1 - t; return [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t]; };
/** Point of the warped surface; u, v in 0–1. */
export function meshPoint(mesh, u, v) {
  const a = bez(u); const b = bez(v); let x = 0; let y = 0;
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { const k = a[i] * b[j]; x += mesh[j * 4 + i][0] * k; y += mesh[j * 4 + i][1] * k; }
  return [x, y];
}

/** Picture to transform: a rectangle of premultiplied values. */
export function lift(raster, [x0, y0, x1, y1]) { return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, data: raster.copy(x0, y0, x1 - x0, y1 - y0) }; }

function half(p) {
  const w = Math.max(1, p.w >> 1); const h = Math.max(1, p.h >> 1); const d = new Uint16Array(w * h * 4); const { data } = p; const r = p.w > 1 ? 4 : 0; const b = p.h > 1 ? p.w * 4 : 0;
  for (let y = 0; y < h; y++) for (let x = 0, i = y * 2 * p.w * 4, o = y * w * 4; x < w; x++, i += 8, o += 4) {
    d[o] = (data[i] + data[i + r] + data[i + b] + data[i + r + b] + 2) >> 2; d[o + 1] = (data[i + 1] + data[i + r + 1] + data[i + b + 1] + data[i + r + b + 1] + 2) >> 2;
    d[o + 2] = (data[i + 2] + data[i + r + 2] + data[i + b + 2] + data[i + r + b + 2] + 2) >> 2; d[o + 3] = (data[i + 3] + data[i + r + 3] + data[i + b + 3] + data[i + r + b + 3] + 2) >> 2;
  }
  return { ...p, w, h, data: d };
}

// Samplers: read p at (u, v) in its own pixels (pixel centres at .5) into o. Outside is empty.
function nearestAt({ w, h, data }, u, v, o) { const x = Math.floor(u); const y = Math.floor(v); if (x < 0 || y < 0 || x >= w || y >= h) return false; const i = (y * w + x) * 4; o[0] = data[i]; o[1] = data[i + 1]; o[2] = data[i + 2]; o[3] = data[i + 3]; return true; }
function linearAt({ w, h, data }, u, v, o) {
  u -= 0.5; v -= 0.5; const x = Math.floor(u); const y = Math.floor(v); if (x < -1 || y < -1 || x >= w || y >= h) return false; const fx = u - x; const fy = v - y;
  if (x >= 0 && y >= 0 && x + 1 < w && y + 1 < h) {
    const a = (1 - fx) * (1 - fy); const b = fx * (1 - fy); const c = (1 - fx) * fy; const d = fx * fy; const q = (y * w + x) * 4; const r = q + w * 4;
    o[0] = data[q] * a + data[q + 4] * b + data[r] * c + data[r + 4] * d; o[1] = data[q + 1] * a + data[q + 5] * b + data[r + 1] * c + data[r + 5] * d; o[2] = data[q + 2] * a + data[q + 6] * b + data[r + 2] * c + data[r + 6] * d; o[3] = data[q + 3] * a + data[q + 7] * b + data[r + 3] * c + data[r + 7] * d; return true;
  }
  o.fill(0);
  for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const px = x + i; const py = y + j; if (px < 0 || py < 0 || px >= w || py >= h) continue; const k = (i ? fx : 1 - fx) * (j ? fy : 1 - fy); const q = (py * w + px) * 4; o[0] += data[q] * k; o[1] += data[q + 1] * k; o[2] += data[q + 2] * k; o[3] += data[q + 3] * k; }
  return true;
}
const cubic = (t, k) => { const t2 = t * t; const t3 = t2 * t; k[0] = (-t3 + 2 * t2 - t) / 2; k[1] = (3 * t3 - 5 * t2 + 2) / 2; k[2] = (-3 * t3 + 4 * t2 + t) / 2; k[3] = (t3 - t2) / 2; };
const kx = new Float64Array(4); const ky = new Float64Array(4);
function cubicAt({ w, h, data }, u, v, o) {
  u -= 0.5; v -= 0.5; const x = Math.floor(u); const y = Math.floor(v); if (x < -2 || y < -2 || x > w || y > h) return false; let r; let g; let b; let a;
  if (x >= 1 && y >= 1 && x + 2 < w && y + 2 < h) {
    // All sixteen pixels are there: one row after another
    const t = u - x; const t2 = t * t; const t3 = t2 * t; const a0 = (-t3 + 2 * t2 - t) / 2; const a1 = (3 * t3 - 5 * t2 + 2) / 2; const a2 = (-3 * t3 + 4 * t2 + t) / 2; const a3 = (t3 - t2) / 2;
    const s = v - y; const s2 = s * s; const s3 = s2 * s; const b0 = (-s3 + 2 * s2 - s) / 2; const b1 = (3 * s3 - 5 * s2 + 2) / 2; const b2 = (-3 * s3 + 4 * s2 + s) / 2; const b3 = (s3 - s2) / 2;
    const n = w * 4; const p = ((y - 1) * w + x - 1) * 4; const q = p + n; const c = q + n; const d = c + n;
    a = b0 * (data[p + 3] * a0 + data[p + 7] * a1 + data[p + 11] * a2 + data[p + 15] * a3) + b1 * (data[q + 3] * a0 + data[q + 7] * a1 + data[q + 11] * a2 + data[q + 15] * a3) + b2 * (data[c + 3] * a0 + data[c + 7] * a1 + data[c + 11] * a2 + data[c + 15] * a3) + b3 * (data[d + 3] * a0 + data[d + 7] * a1 + data[d + 11] * a2 + data[d + 15] * a3);
    if (a < 0.5) return false;
    r = b0 * (data[p] * a0 + data[p + 4] * a1 + data[p + 8] * a2 + data[p + 12] * a3) + b1 * (data[q] * a0 + data[q + 4] * a1 + data[q + 8] * a2 + data[q + 12] * a3) + b2 * (data[c] * a0 + data[c + 4] * a1 + data[c + 8] * a2 + data[c + 12] * a3) + b3 * (data[d] * a0 + data[d + 4] * a1 + data[d + 8] * a2 + data[d + 12] * a3);
    g = b0 * (data[p + 1] * a0 + data[p + 5] * a1 + data[p + 9] * a2 + data[p + 13] * a3) + b1 * (data[q + 1] * a0 + data[q + 5] * a1 + data[q + 9] * a2 + data[q + 13] * a3) + b2 * (data[c + 1] * a0 + data[c + 5] * a1 + data[c + 9] * a2 + data[c + 13] * a3) + b3 * (data[d + 1] * a0 + data[d + 5] * a1 + data[d + 9] * a2 + data[d + 13] * a3);
    b = b0 * (data[p + 2] * a0 + data[p + 6] * a1 + data[p + 10] * a2 + data[p + 14] * a3) + b1 * (data[q + 2] * a0 + data[q + 6] * a1 + data[q + 10] * a2 + data[q + 14] * a3) + b2 * (data[c + 2] * a0 + data[c + 6] * a1 + data[c + 10] * a2 + data[c + 14] * a3) + b3 * (data[d + 2] * a0 + data[d + 6] * a1 + data[d + 10] * a2 + data[d + 14] * a3);
  } else {
    cubic(u - x, kx); cubic(v - y, ky); r = g = b = a = 0;
    for (let j = 0; j < 4; j++) { const py = y + j - 1; if (py < 0 || py >= h) continue; for (let i = 0; i < 4; i++) { const px = x + i - 1; if (px < 0 || px >= w) continue; const k = kx[i] * ky[j]; const q = (py * w + px) * 4; r += data[q] * k; g += data[q + 1] * k; b += data[q + 2] * k; a += data[q + 3] * k; } }
  }
  if (a < 0) a = 0; else if (a > ONE) a = ONE; o[0] = r < 0 ? 0 : r > a ? a : r; o[1] = g < 0 ? 0 : g > a ? a : g; o[2] = b < 0 ? 0 : b > a ? a : b; o[3] = a; // no halos
  return true;
}
const samplerFor = (quality) => (quality === 'nearest' ? nearestAt : quality === 'linear' ? linearAt : cubicAt);

/** Plain scaling and mirroring, without turning: first across, then down. The same result as cubicAt with a fraction of the work. */
function drawScaled(raster, p, [sx, , ox, , sy, oy], box) {
  const x0 = Math.max(0, box[0]); const y0 = Math.max(0, box[1]); const x1 = Math.min(raster.width, box[2]); const y1 = Math.min(raster.height, box[3]); const W = x1 - x0; if (W <= 0 || y1 <= y0) return; const { w, h, data } = p; const n = W * 4;
  const from = new Int32Array(n); const part = new Float64Array(n); const k = new Float64Array(4); let first = W; let last = 0;
  for (let x = 0; x < W; x++) { const u = (sx * (x + x0 + 0.5) + ox) * w - 0.5; const at = Math.floor(u); if (at < -2 || at > w) continue; first = Math.min(first, x); last = x + 1; cubic(u - at, k); for (let i = 0; i < 4; i++) { const px = at + i - 1; if (px >= 0 && px < w) { from[x * 4 + i] = px * 4; part[x * 4 + i] = k[i]; } } }
  if (first >= last) return; const kept = Array.from({ length: 4 }, () => ({ y: -9, row: new Float64Array(n) })); const none = new Float64Array(n);
  const row = (y) => {
    if (y < 0 || y >= h) return none; const s = kept[y & 3]; if (s.y === y) return s.row; s.y = y; const out = s.row; const o = y * w * 4;
    for (let i = first * 4, e = last * 4; i < e; i += 4) { const a = o + from[i]; const b = o + from[i + 1]; const c = o + from[i + 2]; const d = o + from[i + 3]; const ka = part[i]; const kb = part[i + 1]; const kc = part[i + 2]; const kd = part[i + 3]; out[i] = data[a] * ka + data[b] * kb + data[c] * kc + data[d] * kd; out[i + 1] = data[a + 1] * ka + data[b + 1] * kb + data[c + 1] * kc + data[d + 1] * kd; out[i + 2] = data[a + 2] * ka + data[b + 2] * kb + data[c + 2] * kc + data[d + 2] * kd; out[i + 3] = data[a + 3] * ka + data[b + 3] * kb + data[c + 3] * kc + data[d + 3] * kd; }
    return out;
  };
  for (let y = y0; y < y1; y++) {
    const v = (sy * (y + 0.5) + oy) * h - 0.5; const at = Math.floor(v); if (at < -2 || at > h) continue; cubic(v - at, k); const [k0, k1, k2, k3] = k; const A = row(at - 1); const B = row(at); const C = row(at + 1); const D = row(at + 2);
    for (let tx = (x0 + first) >> 6; tx <= (x0 + last - 1) >> 6; tx++) {
      const tile = raster.writable(tx, y >> 6); const ax = Math.max(x0 + first, tx * 64); const bx = Math.min(x0 + last, tx * 64 + 64);
      for (let x = ax, i = (ax - x0) * 4, t = ((y & 63) * 64 + (ax & 63)) * 4; x < bx; x++, i += 4, t += 4) {
        let a = A[i + 3] * k0 + B[i + 3] * k1 + C[i + 3] * k2 + D[i + 3] * k3; if (a < 0.5) continue; if (a > ONE) a = ONE; const r = A[i] * k0 + B[i] * k1 + C[i] * k2 + D[i] * k3; const g = A[i + 1] * k0 + B[i + 1] * k1 + C[i + 1] * k2 + D[i + 1] * k3; const b = A[i + 2] * k0 + B[i + 2] * k1 + C[i + 2] * k2 + D[i + 2] * k3;
        const keep = 1 - a / ONE; tile[t] = tile[t] * keep + (r < 0 ? 0 : r > a ? a : r) + 0.5; tile[t + 1] = tile[t + 1] * keep + (g < 0 ? 0 : g > a ? a : g) + 0.5; tile[t + 2] = tile[t + 2] * keep + (b < 0 ? 0 : b > a ? a : b) + 0.5; tile[t + 3] = Math.min(ONE, tile[t + 3] * keep + a + 0.5);
      }
    }
  }
}

function shrinkFor(pic, areaRatio, quality) { let p = pic; if (quality !== 'nearest') while (areaRatio > 3 && p.w > 1 && p.h > 1) { p = half(p); areaRatio /= 4; } return p; }

/** Draws the picture over `raster` with its corners at `quad`. quality: 'nearest' | 'linear' | 'cubic'. */
export function drawQuad(raster, pic, quad, quality = 'cubic') {
  const area = Math.abs((quad[2][0] - quad[0][0]) * (quad[3][1] - quad[1][1]) - (quad[3][0] - quad[1][0]) * (quad[2][1] - quad[0][1])) / 2;
  const p = shrinkFor(pic, (pic.w * pic.h) / Math.max(1, area), quality); const inv = invert3(quadMatrix(quad)); const at = samplerFor(quality); const o = new Float64Array(4);
  const xs = quad.map((q) => q[0]); const ys = quad.map((q) => q[1]); const box = [Math.floor(Math.min(...xs)) - 1, Math.floor(Math.min(...ys)) - 1, Math.ceil(Math.max(...xs)) + 1, Math.ceil(Math.max(...ys)) + 1];
  if (quality !== 'nearest' && quality !== 'linear' && [inv[1], inv[3], inv[6], inv[7]].every((v) => Math.abs(v) < 1e-13)) { drawScaled(raster, p, inv.map((v) => v / inv[8]), box); return box; }
  const flat = Math.abs(inv[6]) + Math.abs(inv[7]) < 1e-15; const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = inv; const { w: pw, h: ph } = p;
  raster.forRect(...box, true, (tile, tx, ty, ax, ay, bx, by) => {
    for (let y = ay; y < by; y++) {
      const Y = y + 0.5; let i = ((y & 63) * 64 + (ax & 63)) * 4;
      for (let x = ax; x < bx; x++, i += 4) {
        const X = x + 0.5; const w = flat ? m8 : m6 * X + m7 * Y + m8; if (w <= 0) continue;
        if (at(p, ((m0 * X + m1 * Y + m2) / w) * pw, ((m3 * X + m4 * Y + m5) / w) * ph, o) && o[3] >= 0.5) over(tile, i, o);
      }
    }
  });
  return box;
}

function over(tile, i, o) { const k = 1 - o[3] / ONE; tile[i] = tile[i] * k + o[0] + 0.5; tile[i + 1] = tile[i + 1] * k + o[1] + 0.5; tile[i + 2] = tile[i + 2] * k + o[2] + 0.5; tile[i + 3] = Math.min(ONE, tile[i + 3] * k + o[3] + 0.5); }

/** Draws the picture through a 4 × 4 control mesh. */
export function drawMesh(raster, pic, mesh, quality = 'cubic') {
  const xs = mesh.map((q) => q[0]); const ys = mesh.map((q) => q[1]); const box = [Math.floor(Math.min(...xs)) - 1, Math.floor(Math.min(...ys)) - 1, Math.ceil(Math.max(...xs)) + 1, Math.ceil(Math.max(...ys)) + 1];
  const N = Math.max(8, Math.min(96, Math.ceil(Math.max(box[2] - box[0], box[3] - box[1]) / 14)));
  const g = []; for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) g.push(meshPoint(mesh, i / N, j / N));
  let area = 0; const at4 = (i, j) => g[j * (N + 1) + i];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = at4(i, j); const c = at4(i + 1, j + 1); const b = at4(i + 1, j); const d = at4(i, j + 1); area += Math.abs((c[0] - a[0]) * (d[1] - b[1]) - (d[0] - b[0]) * (c[1] - a[1])) / 2; }
  const p = shrinkFor(pic, (pic.w * pic.h) / Math.max(1, area), quality); const at = samplerFor(quality); const o = new Float64Array(4); let near = -1; let tile = null;
  // Each pixel is written once: neighbouring triangles share edges
  const W = box[2] - box[0]; const H = box[3] - box[1]; const done = new Uint8Array(W * H);
  const tri = (P, Q, R, up, uq, ur) => {
    const den = (Q[0] - P[0]) * (R[1] - P[1]) - (R[0] - P[0]) * (Q[1] - P[1]); if (Math.abs(den) < 1e-6) return;
    const x0 = Math.max(0, Math.floor(Math.min(P[0], Q[0], R[0]) - 0.5)); const x1 = Math.min(raster.width - 1, Math.ceil(Math.max(P[0], Q[0], R[0]))); const y0 = Math.max(0, Math.floor(Math.min(P[1], Q[1], R[1]) - 0.5)); const y1 = Math.min(raster.height - 1, Math.ceil(Math.max(P[1], Q[1], R[1])));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - P[0]; const dy = y + 0.5 - P[1]; const s = (dx * (R[1] - P[1]) - (R[0] - P[0]) * dy) / den; const t = ((Q[0] - P[0]) * dy - dx * (Q[1] - P[1])) / den;
      if (s < -1e-4 || t < -1e-4 || s + t > 1.0001) continue;
      const k = (y - box[1]) * W + x - box[0]; if (done[k]) continue; done[k] = 1;
      const u = up[0] + (uq[0] - up[0]) * s + (ur[0] - up[0]) * t; const v = up[1] + (uq[1] - up[1]) * s + (ur[1] - up[1]) * t;
      if (!at(p, u * p.w, v * p.h, o) || o[3] < 0.5) continue; const id = (y >> 6) * 4096 + (x >> 6); if (id !== near) { near = id; tile = raster.writable(x >> 6, y >> 6); } over(tile, ((y & 63) * 64 + (x & 63)) * 4, o);
    }
  };
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const a = at4(i, j); const b = at4(i + 1, j); const c = at4(i + 1, j + 1); const d = at4(i, j + 1); const u0 = i / N; const u1 = (i + 1) / N; const v0 = j / N; const v1 = (j + 1) / N;
    tri(a, b, c, [u0, v0], [u1, v0], [u1, v1]); tri(a, c, d, [u0, v0], [u1, v1], [u0, v1]);
  }
  return box;
}
