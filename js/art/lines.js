/* Linework: curves that stay editable. A line is { pts: [[x, y, pressure, corner?], …], size,
 * minSize, color, closed }. The curve passes through every point. No DOM in this file.
 */
import { Raster, ONE, TILE, tileKey } from './tiles.js';
import { Stroke } from './brush.js';

const curves = new WeakMap(); // lines are never changed in place, so their curves can be kept
/** Points along the curve: [x, y, pressure, index of the point before]. */
export function curve(line, step = 3) {
  let kept = curves.get(line); if (!kept || kept.pts !== line.pts) curves.set(line, kept = { pts: line.pts }); return kept[step] ||= trace(line, step);
}
/** Canvas rectangle a line can paint on. */
export function lineBox(line) {
  curve(line); const kept = curves.get(line); if (kept.box) return kept.box; let a = Infinity; let b = Infinity; let c = -Infinity; let d = -Infinity; for (const [x, y] of kept[3]) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); }
  const m = line.size / 2 + 3; return (kept.box = [a - m, b - m, c + m, d + m]);
}
const meet = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
const join = (a, b) => (a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : b);
function trace(line, step) {
  const { pts, closed } = line; const n = pts.length; if (n < 2) return pts.map((p) => [p[0], p[1], p[2], 0]);
  const out = [[pts[0][0], pts[0][1], pts[0][2], 0]]; const at = (i) => (closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const b = at(i); const c = at(i + 1); const a = b[3] ? b : at(i - 1); const d = c[3] ? c : at(i + 2);
    // Centripetal Catmull-Rom: no loops or overshoot when the points are unevenly spaced
    const gap = (p, q) => Math.sqrt(Math.hypot(q[0] - p[0], q[1] - p[1])); const t0 = gap(a, b); const t1 = gap(b, c) || 1e-6; const t2 = gap(c, d);
    const m1 = [0, 1].map((k) => (t0 ? ((b[k] - a[k]) / t0 - (c[k] - a[k]) / (t0 + t1) + (c[k] - b[k]) / t1) * t1 : c[k] - b[k])); const m2 = [0, 1].map((k) => (t2 ? ((c[k] - b[k]) / t1 - (d[k] - b[k]) / (t1 + t2) + (d[k] - c[k]) / t2) * t1 : c[k] - b[k]));
    const s = Math.max(1, Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / step));
    for (let j = 1; j <= s; j++) { const t = j / s; const u = t * t; const v = u * t; const f = (k) => (2 * v - 3 * u + 1) * b[k] + (v - 2 * u + t) * m1[k] + (3 * u - 2 * v) * c[k] + (v - u) * m2[k]; out.push([f(0), f(1), b[2] + (c[2] - b[2]) * t, i]); }
  }
  return out;
}

export function drawLine(raster, line) {
  const s = new Stroke(raster, { kind: 'pencil', size: line.size, minSize: line.minSize, sizePressure: true, density: 100, minDensity: 0, densityPressure: false, edge: 4 }, line.color); let box = null;
  for (const [x, y, p] of curve(line)) { const b = s.to(x, y, p); if (b) box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : b; }
  return box;
}
export function renderLines(lines, width, height) { const r = new Raster(width, height); for (const l of lines) drawLine(r, l); r.prune(); return r; }

/** Some lines drawn only where they are asked for: every tile is made once, from the lines that cross it. */
export class LineSheet {
  constructor(lines, width, height) { this.lines = lines; this.width = width; this.height = height; this.done = new Set(); this.tiles = new Map(); }
  ensure(box) {
    const tx0 = Math.max(0, Math.floor(box[0])) >> 6; const ty0 = Math.max(0, Math.floor(box[1])) >> 6; const tx1 = Math.min(this.width - 1, Math.ceil(box[2])) >> 6; const ty1 = Math.min(this.height - 1, Math.ceil(box[3])) >> 6; let area = null; const want = [];
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) { const key = tileKey(tx, ty); if (this.done.has(key)) continue; want.push(key); area = join(area, [tx * TILE, ty * TILE, tx * TILE + TILE, ty * TILE + TILE]); }
    if (!want.length) return; const r = new Raster(this.width, this.height); for (const l of this.lines) if (meet(lineBox(l), area)) drawLine(r, l); r.prune();
    for (const key of want) { this.done.add(key); const t = r.tiles.get(key); if (t) this.tiles.set(key, t); }
  }
}
/** The raster of `after`, made from the one of `before` by drawing again only around the lines that differ. */
export function relined(raster, before, after) {
  const had = new Set(before); const has = new Set(after); let box = null; for (const l of before) if (!has.has(l)) box = join(box, lineBox(l)); for (const l of after) if (!had.has(l)) box = join(box, lineBox(l));
  const out = raster.clone(); if (!box) return out; const s = new LineSheet(after, raster.width, raster.height); s.ensure(box); for (const key of s.done) { const t = s.tiles.get(key); if (t) out.tiles.set(key, t); else out.tiles.delete(key); } return out;
}

/** `base` with one line over it. Only the tiles the line touches are copied. */
export function withLine(base, line) { return withLines(base, [line]); }
export function withLines(base, lines) {
  const own = new Raster(base.width, base.height); let box = null; for (const line of lines) { const b = drawLine(own, line); if (b) box = join(box, b); } const tiles = new Map(base.tiles);
  for (const [key, s] of own.tiles) { const b = base.tiles.get(key); if (!b) { tiles.set(key, s); continue; } const t = b.slice(); for (let i = 0; i < t.length; i += 4) { const a = s[i + 3]; if (!a) continue; const k = 1 - a / ONE; for (let c = 0; c < 4; c++) t[i + c] = Math.min(ONE, t[i + c] * k + s[i + c] + 0.5); } tiles.set(key, t); }
  return { tiles, box };
}

/** Moves every point with fn(x, y) → [x, y]; `scale` changes the thickness. */
export const mapLines = (lines, fn, scale = 1) => lines.map((l) => ({ ...l, size: l.size * scale, pts: l.pts.map(([x, y, ...rest]) => [...fn(x, y), ...rest]) }));

/** Fewest points that keep the path (and its pressure) within `far` px. */
export function simplify(pts, far, size = 10) {
  if (pts.length < 3) return pts; const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1; const jobs = [[0, pts.length - 1]]; const w = size / 2;
  while (jobs.length) {
    const [i, j] = jobs.pop(); const a = pts[i]; const b = pts[j]; const d = [b[0] - a[0], b[1] - a[1], (b[2] - a[2]) * w]; const len = d[0] ** 2 + d[1] ** 2 + d[2] ** 2; let worst = far; let at = 0;
    for (let k = i + 1; k < j; k++) { const q = [pts[k][0] - a[0], pts[k][1] - a[1], (pts[k][2] - a[2]) * w]; const t = len ? Math.max(0, Math.min(1, (q[0] * d[0] + q[1] * d[1] + q[2] * d[2]) / len)) : 0; const e = Math.hypot(q[0] - d[0] * t, q[1] - d[1] * t, q[2] - d[2] * t); if (e > worst) { worst = e; at = k; } }
    if (at) { keep[at] = 1; jobs.push([i, at], [at, j]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Closest line to a point: { index, distance, before, x, y, pressure } or null. */
export function nearestLine(lines, x, y, reach) {
  let best = null;
  for (let index = lines.length - 1; index >= 0; index--) {
    const l = lines[index]; const b = lineBox(l); if (x < b[0] - reach || y < b[1] - reach || x > b[2] + reach || y > b[3] + reach) continue; const c = curve(l, 4);
    for (const [cx, cy, pressure, before] of c) { const distance = Math.max(0, Math.hypot(cx - x, cy - y) - l.size / 2); if (distance < reach && (!best || distance < best.distance)) best = { index, distance, before, x: cx, y: cy, pressure }; }
  }
  return best;
}
