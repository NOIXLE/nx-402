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
  const w = Math.max(1, p.w >> 1); const h = Math.max(1, p.h >> 1); const d = new Uint16Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) {
    const i = (y * 2 * p.w + x * 2) * 4 + c; const r = p.w > 1 ? 4 : 0; const b = p.h > 1 ? p.w * 4 : 0;
    d[(y * w + x) * 4 + c] = (p.data[i] + p.data[i + r] + p.data[i + b] + p.data[i + r + b] + 2) >> 2;
  }
  return { ...p, w, h, data: d };
}

/** Reads p at (u, v) in its own pixels (pixel centres at .5) into o. Outside is empty. */
function makeSampler(p, quality) {
  const { w, h, data } = p; const o = new Float32Array(4);
  const nearest = (u, v) => { const x = Math.floor(u); const y = Math.floor(v); if (x < 0 || y < 0 || x >= w || y >= h) return false; const i = (y * w + x) * 4; for (let c = 0; c < 4; c++) o[c] = data[i + c]; return true; };
  const linear = (u, v) => {
    u -= 0.5; v -= 0.5; const x = Math.floor(u); const y = Math.floor(v); if (x < -1 || y < -1 || x >= w || y >= h) return false;
    const fx = u - x; const fy = v - y; o.fill(0);
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const px = x + i; const py = y + j; if (px < 0 || py < 0 || px >= w || py >= h) continue; const k = (i ? fx : 1 - fx) * (j ? fy : 1 - fy); const q = (py * w + px) * 4; o[0] += data[q] * k; o[1] += data[q + 1] * k; o[2] += data[q + 2] * k; o[3] += data[q + 3] * k; }
    return true;
  };
  const kx = new Float32Array(4); const ky = new Float32Array(4);
  const cubic = (t, k) => { const t2 = t * t; const t3 = t2 * t; k[0] = (-t3 + 2 * t2 - t) / 2; k[1] = (3 * t3 - 5 * t2 + 2) / 2; k[2] = (-3 * t3 + 4 * t2 + t) / 2; k[3] = (t3 - t2) / 2; };
  const bicubic = (u, v) => {
    u -= 0.5; v -= 0.5; const x = Math.floor(u); const y = Math.floor(v); if (x < -2 || y < -2 || x > w || y > h) return false;
    cubic(u - x, kx); cubic(v - y, ky); o.fill(0);
    for (let j = 0; j < 4; j++) { const py = y + j - 1; if (py < 0 || py >= h) continue; for (let i = 0; i < 4; i++) { const px = x + i - 1; if (px < 0 || px >= w) continue; const k = kx[i] * ky[j]; const q = (py * w + px) * 4; o[0] += data[q] * k; o[1] += data[q + 1] * k; o[2] += data[q + 2] * k; o[3] += data[q + 3] * k; } }
    o[3] = Math.max(0, Math.min(ONE, o[3])); for (let c = 0; c < 3; c++) o[c] = Math.max(0, Math.min(o[3], o[c])); // no halos
    return true;
  };
  return { o, at: quality === 'nearest' ? nearest : quality === 'linear' ? linear : bicubic };
}

function shrinkFor(pic, areaRatio, quality) { let p = pic; if (quality !== 'nearest') while (areaRatio > 3 && p.w > 1 && p.h > 1) { p = half(p); areaRatio /= 4; } return p; }

/** Draws the picture over `raster` with its corners at `quad`. quality: 'nearest' | 'linear' | 'cubic'. */
export function drawQuad(raster, pic, quad, quality = 'cubic') {
  const area = Math.abs((quad[2][0] - quad[0][0]) * (quad[3][1] - quad[1][1]) - (quad[3][0] - quad[1][0]) * (quad[2][1] - quad[0][1])) / 2;
  const p = shrinkFor(pic, (pic.w * pic.h) / Math.max(1, area), quality); const inv = invert3(quadMatrix(quad)); const { o, at } = makeSampler(p, quality);
  const xs = quad.map((q) => q[0]); const ys = quad.map((q) => q[1]); const box = [Math.floor(Math.min(...xs)) - 1, Math.floor(Math.min(...ys)) - 1, Math.ceil(Math.max(...xs)) + 1, Math.ceil(Math.max(...ys)) + 1];
  raster.forRect(...box, true, (tile, tx, ty, ax, ay, bx, by) => {
    for (let y = ay; y < by; y++) for (let x = ax; x < bx; x++) {
      const X = x + 0.5; const Y = y + 0.5; const w = inv[6] * X + inv[7] * Y + inv[8]; if (w <= 0) continue;
      if (!at(((inv[0] * X + inv[1] * Y + inv[2]) / w) * p.w, ((inv[3] * X + inv[4] * Y + inv[5]) / w) * p.h) || o[3] < 0.5) continue;
      over(tile, ((y & 63) * 64 + (x & 63)) * 4, o);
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
  const p = shrinkFor(pic, (pic.w * pic.h) / Math.max(1, area), quality); const { o, at } = makeSampler(p, quality);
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
      if (at(u * p.w, v * p.h) && o[3] >= 0.5) over(raster.writable(x >> 6, y >> 6), ((y & 63) * 64 + (x & 63)) * 4, o);
    }
  };
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const a = at4(i, j); const b = at4(i + 1, j); const c = at4(i + 1, j + 1); const d = at4(i, j + 1); const u0 = i / N; const u1 = (i + 1) / N; const v0 = j / N; const v1 = (j + 1) / N;
    tri(a, b, c, [u0, v0], [u1, v0], [u1, v1]); tri(a, c, d, [u0, v0], [u1, v1], [u0, v1]);
  }
  return box;
}
