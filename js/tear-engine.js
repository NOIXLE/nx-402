// Motor procedural de papel rasgado (funciones puras, sin estado de la app).
// generateScrapCanvas() recibe la imagen fuente de forma explícita, así
// "Semilla" regenera siempre a partir de la foto original del recorte.
import { seededRandom } from './utils.js';

function perpDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Douglas-Peucker iterativo (sin recursión ni copias de arrays). */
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

function makeNoise1D(seed) {
  const rand = seededRandom(seed);
  const table = new Float32Array(256);
  for (let i = 0; i < 256; i++) table[i] = rand() * 2 - 1;
  return (x) => {
    const xi = Math.floor(x), xf = x - xi, u = xf * xf * (3 - 2 * xf);
    const a = table[xi & 255];
    const b = table[(xi + 1) & 255];
    return a + (b - a) * u;
  };
}

function fbm1D(noiseFn, x, octaves = 4) {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noiseFn(x * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.15;
  }
  return sum / norm;
}

function buildTornPolygon(basePts, seed, stepPx, ampPx, extraOffset = 0) {
  const noise = makeNoise1D(seed);
  const rand = seededRandom(seed + 7919);
  let area = 0;
  for (let i = 0; i < basePts.length; i++) {
    const a = basePts[i], b = basePts[(i + 1) % basePts.length];
    area += a.x * b.y - b.x * a.y;
  }
  const pts = area >= 0 ? basePts : basePts.slice().reverse();
  const res = [];
  let acc = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const dx = b.x - a.x, dy = b.y - a.y, segLen = Math.hypot(dx, dy);
    if (segLen < 0.001) continue;
    const nx = dy / segLen, ny = -dx / segLen;
    const steps = Math.max(1, Math.round(segLen / stepPx));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const n = fbm1D(noise, (acc + segLen * t) * 0.055, 4);
      const disp = extraOffset + (n + (rand() - 0.5) * 0.35) * ampPx;
      res.push({ x: a.x + dx * t + nx * disp, y: a.y + dy * t + ny * disp, nx, ny });
    }
    acc += segLen;
  }
  return res;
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
    d[i] = 244 + grain + warm;             // Uint8ClampedArray ya recorta a 0–255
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
 * Genera el recorte con borde de papel rasgado (sin sombra horneada).
 * @returns {HTMLCanvasElement|null}
 */
export function generateScrapCanvas(image, imgW, imgH, rawPoints, seed, params) {
  const simplified = simplifyPath(rawPoints, Math.max(3, 11 * params.roughness));
  if (simplified.length < 3) return null;
  const amp = 4 + params.roughness * 16;
  const innerPoly = buildTornPolygon(simplified, seed, 5.5, amp * 0.72, 0);
  const outerPoly = buildTornPolygon(simplified, seed + 313, 4.2, amp * 1.18, params.borderWidth + 2);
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

  // Papel hueso base
  tracePolygon(g, outerPoly);
  g.fillStyle = '#f4f0e8';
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
    const step = Math.max(1, Math.round(3 - params.fiberStrength * 1.8));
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
  g.lineWidth = 2.0;
  g.strokeStyle = 'rgba(255, 250, 240, 0.55)';
  tracePolygon(g, innerPoly);
  g.stroke();
  g.restore();

  g.restore();
  return out;
}
