// Procedural torn-paper engine (pure functions, no app state).
// generateScrapCanvas() receives the source image explicitly, so "Re-roll"
// always regenerates from the cutout's original photo.
import { seededRandom } from './utils.js';

function perpDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Iterative Douglas-Peucker (no recursion, no array copies). */
export function simplifyPath(pts, epsilon) {
  const n = pts.length;
  if (n <= 2) return pts.slice();
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack = [0, n - 1];
  while (stack.length) {
    const end = stack.pop();
    const start = stack.pop();
    let maxD = 0, idx = -1;
    for (let i = start + 1; i < end; i++) {
      const d = perpDist(pts[i], pts[start], pts[end]);
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (idx !== -1 && maxD > epsilon) {
      keep[idx] = 1;
      stack.push(start, idx, idx, end);
    }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i]);
  return out;
}

const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (t) => t * t * (3 - 2 * t);

/**
 * Noise along a closed outline: t in [0, 1) is the position on the perimeter.
 * It wraps around, so there's no visible seam where the outline closes.
 */
function makeLoopNoise(seed, cells, octaves = 1) {
  const rand = seededRandom(seed);
  const layers = [];
  let count = Math.max(3, Math.round(cells)), amp = 1, norm = 0;
  for (let o = 0; o < octaves; o++) {
    const table = Float32Array.from({ length: count }, () => rand() * 2 - 1);
    layers.push({ table, amp });
    norm += amp;
    amp *= 0.5;
    count = Math.round(count * 2.15);
  }
  return (t) => {
    let sum = 0;
    for (const { table, amp: a } of layers) {
      const x = t * table.length, i = Math.floor(x);
      sum += lerp(table[i % table.length], table[(i + 1) % table.length], smoothstep(x - i)) * a;
    }
    return sum / norm;
  };
}

/** Evenly spaced points along the closed outline, with smoothed outward normals. */
function sampleOutline(basePts, step, smoothing) {
  let area = 0;
  for (let i = 0; i < basePts.length; i++) {
    const a = basePts[i], b = basePts[(i + 1) % basePts.length];
    area += a.x * b.y - b.x * a.y;
  }
  const pts = area >= 0 ? basePts : basePts.slice().reverse();
  const raw = [];
  let perimeter = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
    if (len < 0.001) continue;
    const steps = Math.max(1, Math.round(len / step));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      raw.push({ x: a.x + dx * t, y: a.y + dy * t, nx: dy / len, ny: -dx / len, d: perimeter + len * t });
    }
    perimeter += len;
  }
  // Averaging normals around corners avoids notches and spikes there
  const n = raw.length, r = Math.min(Math.round(smoothing / step), Math.floor((n - 1) / 2));
  const samples = raw.map((p, i) => {
    let nx = 0, ny = 0;
    for (let k = -r; k <= r; k++) {
      const q = raw[(i + k + n) % n];
      nx += q.nx;
      ny += q.ny;
    }
    const len = Math.hypot(nx, ny);
    return len > 0.001
      ? { x: p.x, y: p.y, nx: nx / len, ny: ny / len, t: p.d / perimeter }
      : { x: p.x, y: p.y, nx: p.nx, ny: p.ny, t: p.d / perimeter };
  });
  return { samples, perimeter };
}

/**
 * Tears the outline. Paper has two edges: where the printed photo ends (inner)
 * and where the bare white core ends (outer). The outer one follows the inner
 * one at a varying distance: tearing exposes more core on the side that is
 * pulled away and almost none on the opposite side.
 */
function buildTornEdges(basePts, seed, params) {
  const amp = 4 + params.roughness * 16;
  const { samples, perimeter } = sampleOutline(basePts, 2, amp * 0.6);
  const shape = makeLoopNoise(seed, perimeter / 20, 3);
  const grit = makeLoopNoise(seed + 101, perimeter / 4, 2);
  const band = makeLoopNoise(seed + 313, perimeter / 48, 2);
  const bandGrit = makeLoopNoise(seed + 577, perimeter / 5, 2);
  const pull = seededRandom(seed + 7919)() * Math.PI * 2;
  const px = Math.cos(pull), py = Math.sin(pull);

  const inner = [], outer = [];
  for (const { x, y, nx, ny, t } of samples) {
    const edge = shape(t) * amp * 0.62 + grit(t) * (0.5 + params.roughness * 1.4);
    const side = 0.62 + 0.38 * (nx * px + ny * py);
    const open = smoothstep(Math.min(1, Math.max(0, 0.5 + band(t) * 0.95)));
    const width = Math.max(0.7, params.borderWidth * (0.1 + 1.15 * open * side + bandGrit(t) * 0.2));
    inner.push({ x: x + nx * edge, y: y + ny * edge, nx, ny });
    outer.push({ x: x + nx * (edge + width), y: y + ny * (edge + width), nx, ny });
  }
  return { inner, outer };
}

function tracePolygon(c, pts) {
  if (!pts.length) return;
  c.beginPath();
  c.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) c.lineTo(pts[i].x, pts[i].y);
  c.closePath();
}

let cachedPaperTile = null;
function getPaperNoiseTile() {
  if (cachedPaperTile) return cachedPaperTile;
  const size = 256;
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const tctx = tile.getContext('2d');
  const imgData = tctx.createImageData(size, size);
  const d = imgData.data, rand = seededRandom(42071);
  for (let i = 0; i < d.length; i += 4) {
    const grain = (rand() - 0.5) * 34, warm = (rand() - 0.5) * 8;
    d[i] = 244 + grain + warm;             // Uint8ClampedArray already clamps to 0–255
    d[i + 1] = 240 + grain + warm * 0.5;
    d[i + 2] = 232 + grain - warm * 0.4;
    d[i + 3] = 255;
  }
  tctx.putImageData(imgData, 0, 0);
  for (let i = 0; i < 360; i++) {
    const x = rand() * size, y = rand() * size, ang = rand() * Math.PI * 2, len = 3 + rand() * 10;
    tctx.strokeStyle = rand() > 0.45 ? `rgba(255,253,248,${0.14 + rand() * 0.2})` : `rgba(148,134,114,${0.06 + rand() * 0.1})`;
    tctx.lineWidth = 0.6 + rand() * 0.7;
    tctx.beginPath();
    tctx.moveTo(x, y);
    tctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    tctx.stroke();
  }
  cachedPaperTile = tile;
  return tile;
}

/**
 * Generates the cutout with a torn-paper border (no baked-in shadow).
 * @returns {HTMLCanvasElement|null}
 */
export function generateScrapCanvas(image, imgW, imgH, rawPoints, seed, params) {
  const simplified = simplifyPath(rawPoints, Math.max(3, 11 * params.roughness));
  if (simplified.length < 3) return null;
  const { inner: innerPoly, outer: outerPoly } = buildTornEdges(simplified, seed, params);
  if (innerPoly.length < 3 || outerPoly.length < 3) return null;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of outerPoly) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  const pad = Math.ceil(6 + params.fiberStrength * 12);
  const outW = Math.max(32, Math.ceil(maxX - minX + pad * 2));
  const outH = Math.max(32, Math.ceil(maxY - minY + pad * 2));
  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const g = out.getContext('2d');

  g.save();
  g.translate(-minX + pad, -minY + pad);

  // Bare white paper core
  tracePolygon(g, outerPoly);
  g.fillStyle = '#f8f5ee';
  g.fill();

  const rand = seededRandom(seed + 1337);
  const noiseRect = [minX - 10, minY - 10, maxX - minX + 20, maxY - minY + 20];

  if (params.noiseStrength > 0.01) {
    g.save();
    tracePolygon(g, outerPoly);
    g.clip();
    const pat = g.createPattern(getPaperNoiseTile(), 'repeat');
    if (pat) {
      g.globalAlpha = Math.min(1, 0.28 + params.noiseStrength * 0.72);
      g.fillStyle = pat;
      g.fillRect(...noiseRect);
    }
    g.restore();
  }

  if (params.fiberStrength > 0.01) {
    const step = Math.max(2, Math.round(6 - params.fiberStrength * 3.6));
    g.lineCap = 'round';
    for (let i = 0; i < outerPoly.length; i += step) {
      const p = outerPoly[i];
      const flen = (2 + rand() * (5 + params.roughness * 6)) * (0.45 + params.fiberStrength * 0.85);
      const curve = (rand() - 0.5) * flen * 0.7;
      g.strokeStyle = `rgba(244, 240, 232, ${0.55 + rand() * 0.4})`;
      g.lineWidth = 0.65 + rand() * 1.1;
      g.beginPath();
      g.moveTo(p.x - p.nx * 1.1, p.y - p.ny * 1.1);
      g.quadraticCurveTo(
        p.x + p.nx * (flen * 0.55) - p.ny * (curve * 0.35),
        p.y + p.ny * (flen * 0.55) + p.nx * (curve * 0.35),
        p.x + p.nx * flen - p.ny * curve,
        p.y + p.ny * flen + p.nx * curve
      );
      g.stroke();
    }
  }

  // Paper thickness: the core gets slightly darker towards its rim, and the
  // printed ply on top leaves a hairline of shade on it
  g.save();
  tracePolygon(g, outerPoly);
  g.clip();
  g.lineJoin = 'round';
  g.lineWidth = 2.4;
  g.strokeStyle = 'rgba(112, 96, 76, 0.2)';
  g.stroke();
  tracePolygon(g, innerPoly);
  g.lineWidth = 1.6;
  g.strokeStyle = 'rgba(84, 68, 50, 0.22)';
  g.stroke();
  g.restore();

  g.save();
  tracePolygon(g, innerPoly);
  g.clip();
  g.drawImage(image, 0, 0, imgW, imgH);
  if (params.noiseStrength > 0.05) {
    const pat = g.createPattern(getPaperNoiseTile(), 'repeat');
    if (pat) {
      g.globalCompositeOperation = 'multiply';
      g.globalAlpha = 0.08 * params.noiseStrength;
      g.fillStyle = pat;
      g.fillRect(...noiseRect);
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 1;
    }
  }
  // Specks where the printed ply chipped off along the tear
  g.fillStyle = '#f8f5ee';
  for (const p of innerPoly) {
    if (rand() > 0.05 + params.roughness * 0.12) continue;
    const inset = rand() * 1.4, size = 0.4 + rand() * (0.6 + params.roughness);
    g.globalAlpha = 0.45 + rand() * 0.5;
    g.beginPath();
    g.ellipse(p.x - p.nx * inset, p.y - p.ny * inset, size * (1 + rand()), size, Math.atan2(p.nx, -p.ny), 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
  g.restore();

  g.restore();
  return out;
}
