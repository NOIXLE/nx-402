/* Textures and messy edges, all drawn by code: nothing is copied from other programs.
 * They are TEX × TEX and repeat without a seam. No DOM and no app state in this file.
 *   textures: light takes more paint, dark takes less
 *   blots:    dark pushes the edge of the brush out, light eats into it (as in SAI2)
 * Contrast and grain size of each family were chosen to behave like SAI2's own.
 */
export const TEX = 256;
const N = TEX * TEX; const M = TEX - 1;

export function makeRandom(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// --- Building blocks: every one gives TEX × TEX numbers -------------------------
/** From a function of the pixel. */
const map = (fn) => { const o = new Float32Array(N); for (let y = 0, i = 0; y < TEX; y++) for (let x = 0; x < TEX; x++, i++) o[i] = fn(x, y, i); return o; };
/** Smooth noise 0–1. cx, cy: how many bumps fit across and down (powers of two). */
function noise(seed, cx, cy = cx) {
  const rnd = makeRandom(seed); const g = Float32Array.from({ length: cx * cy }, rnd); const s = (t) => t * t * (3 - 2 * t); const out = new Float32Array(N);
  for (let y = 0, i = 0; y < TEX; y++) {
    const v = (y * cy) / TEX; const y0 = Math.floor(v); const fy = s(v - y0); const a = y0 * cx; const b = ((y0 + 1) % cy) * cx;
    for (let x = 0; x < TEX; x++, i++) { const u = (x * cx) / TEX; const x0 = Math.floor(u); const fx = s(u - x0); const x1 = (x0 + 1) % cx; out[i] = (g[a + x0] * (1 - fx) + g[a + x1] * fx) * (1 - fy) + (g[b + x0] * (1 - fx) + g[b + x1] * fx) * fy; }
  }
  return out;
}
/** Several noises added up: [bumps, weight] or [across, down, weight]. */
function layers(seed, ...list) {
  const out = new Float32Array(N); let sum = 0;
  list.forEach((l, i) => { const w = l.at(-1); const n = l.length > 2 ? noise(seed + i * 101, l[0], l[1]) : noise(seed + i * 101, l[0]); for (let k = 0; k < N; k++) out[k] += n[k] * w; sum += w; });
  for (let k = 0; k < N; k++) out[k] /= sum; return out;
}
/** Reads a field at any place, with wrap-around. */
const at = (f, x, y) => { const u = Math.floor(x); const v = Math.floor(y); const a = x - u; const b = y - v; const x0 = u & M; const x1 = (u + 1) & M; const y0 = (v & M) << 8; const y1 = ((v + 1) & M) << 8; return (f[y0 | x0] * (1 - a) + f[y0 | x1] * a) * (1 - b) + (f[y1 | x0] * (1 - a) + f[y1 | x1] * a) * b; };
/** Pushes a field around with noise. */
const warp = (f, seed, bumps, far) => { const a = noise(seed, bumps); const b = noise(seed + 7, bumps); return map((x, y, i) => at(f, x + (a[i] - 0.5) * far, y + (b[i] - 0.5) * far)); };
/** Light from one side, so bumps look raised. */
const relief = (f, dx = 1, dy = 1) => map((x, y) => f[(((y + dy) & M) << 8) | ((x + dx) & M)] - f[(((y - dy) & M) << 8) | ((x - dx) & M)]);
/** Average along a line: turns noise into fibres. */
const drag = (f, dx, dy, n) => map((x, y) => { let s = 0; for (let k = -n; k <= n; k++) s += at(f, x + dx * k, y + dy * k); return s / (2 * n + 1); });
/** Cells: distance to the nearest point, to the second nearest, and which one it is. sx: stretch. */
function cells(seed, n, sx = 1, loose = 0.9) {
  const rnd = makeRandom(seed); const nx = Math.max(1, Math.round(n / sx)); const wx = TEX / nx; const wy = TEX / n; const px = []; const py = []; const id = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < nx; i++) { px.push((i + 0.5 + (rnd() - 0.5) * loose) * wx); py.push((j + 0.5 + (rnd() - 0.5) * loose) * wy); id.push(rnd()); }
  const near = new Float32Array(N); const next = new Float32Array(N); const who = new Float32Array(N); const fit = 1 / wy; const q = wy / wx;
  for (let y = 0, k = 0; y < TEX; y++) { const cy = Math.floor((y + 0.5) / wy); for (let x = 0; x < TEX; x++, k++) {
    const cx = Math.floor((x + 0.5) / wx); let a = 1e9; let b = 1e9; let w = 0;
    for (let j = cy - 2; j <= cy + 2; j++) for (let i = cx - 2; i <= cx + 2; i++) { const ii = ((i % nx) + nx) % nx; const jj = ((j % n) + n) % n; const p = jj * nx + ii; const dx = (px[p] + (i - ii) * wx - x - 0.5) * q; const dy = py[p] + (j - jj) * wy - y - 0.5; const d = dx * dx + dy * dy; if (d < a) { b = a; a = d; w = p; } else if (d < b) b = d; }
    near[k] = Math.sqrt(a) * fit; next[k] = Math.sqrt(b) * fit; who[k] = id[w];
  } }
  return { near, next, who };
}
/** Round spots of random size, 1 inside and 0 outside with a soft edge; big ones first. */
function spots(seed, count, min, max, soft = 1) {
  const rnd = makeRandom(seed); const o = new Float32Array(N);
  for (let k = 0; k < count; k++) { const r = min + (max - min) * rnd() ** 2.5; const cx = rnd() * TEX; const cy = rnd() * TEX; const e = Math.ceil(r + soft); for (let y = -e; y <= e; y++) for (let x = -e; x <= e; x++) { const v = Math.min(1, (r - Math.hypot(x, y)) / soft + 0.5); if (v > 0) { const i = (((Math.floor(cy) + y) & M) << 8) | ((Math.floor(cx) + x) & M); if (v > o[i]) o[i] = v; } } }
  return o;
}
const mix = (...list) => map((x, y, i) => { let s = 0; for (let k = 0; k < list.length; k += 2) s += list[k][i] * list[k + 1]; return s; });
const cut = (f, from, to) => f.map((v) => Math.max(0, Math.min(1, (v - from) / (to - from))));
const TAU = Math.PI * 2; const wave = (v, times) => Math.sin((v / TEX) * TAU * times);

/** Bytes with this average and this much contrast (standard deviation). */
function tone(f, mean, sd) { let m = 0; for (const v of f) m += v; m /= f.length; let s = 0; for (const v of f) s += (v - m) ** 2; const k = sd / (Math.sqrt(s / f.length) || 1); return Uint8Array.from(f, (v) => Math.max(0, Math.min(255, mean + (v - m) * k))); }

/** Threads going over and under each other. size: px per thread, over(i, j): which one is on top. */
const weave = (seed, size, over, rough = 0.25) => { const n = noise(seed, 128); const slub = noise(seed + 1, 8, 64); const slub2 = noise(seed + 2, 64, 8); const hump = (v) => Math.sin((((v % size) + 0.5) / size) * Math.PI); return map((x, y, i) => { const a = Math.floor(x / size); const b = Math.floor(y / size); const o = over(a, b); return (o ? hump(y) * (0.55 + 0.45 * hump(x)) * (0.75 + slub[i] * 0.5) : hump(x) * (0.55 + 0.45 * hump(y)) * (0.75 + slub2[i] * 0.5)) - (o ? 0 : 0.12) + (n[i] - 0.5) * rough; }); };

/** Lets any picture repeat: near the borders it fades into itself moved by half. */
export function seamless(data, n) {
  let edge = 0; let inside = 0; for (let i = 0; i < n; i++) { edge += Math.abs(data[i * n] - data[i * n + n - 1]) + Math.abs(data[i] - data[(n - 1) * n + i]); inside += Math.abs(data[i * n + (n >> 1)] - data[i * n + (n >> 1) + 1]) + Math.abs(data[(n >> 1) * n + i] - data[((n >> 1) + 1) * n + i]); }
  if (edge <= inside * 1.8 + n * 6) return data; // it already repeats
  const band = n / 6; const h = n >> 1; const s = (t) => t * t * (3 - 2 * t);
  return Uint8Array.from(data, (v, i) => { const x = i % n; const y = (i - x) / n; const k = s(Math.min(1, Math.min(x, y, n - 1 - x, n - 1 - y) / band)); return v * k + data[((y + h) % n) * n + ((x + h) % n)] * (1 - k); });
}

// --- Textures: id: [name, group, make] --------------------------------------------
export const TEXTURES = {
  paper: ['Paper', 'Paper', () => tone(relief(layers(3, [128, 1], [64, 1], [32, 0.35])), 122, 40)],
  rough: ['Rough paper', 'Paper', () => tone(layers(11, [128, 0.7], [64, 1], [32, 0.8], [16, 0.25]), 128, 58)],
  coldPress: ['Cold press', 'Paper', () => tone(relief(warp(layers(15, [64, 1], [32, 0.9], [128, 0.3]), 16, 16, 9), 1, 2), 118, 46)],
  hotPress: ['Smooth paper', 'Paper', () => tone(layers(19, [128, 1], [64, 0.3], [8, 0.18]), 140, 26)],
  laid: ['Laid paper', 'Paper', () => { const n = layers(301, [128, 1], [64, 0.6]); return tone(map((x, y, i) => wave(y, 48) * 0.5 + (x % 64 < 2 ? -0.7 : 0) + n[i] * 1.5), 128, 42); }],
  washi: ['Washi fibers', 'Paper', () => { const a = drag(noise(305, 128), 1, 0.35, 9); const b = drag(noise(306, 128), 0.5, -1, 9); return tone(map((x, y, i) => Math.max(a[i], b[i])), 135, 44); }],
  crumpled: ['Crumpled', 'Paper', () => { const a = cells(309, 5); const b = cells(310, 11); return tone(warp(map((x, y, i) => a.who[i] * 0.6 + a.near[i] * 0.7 + b.who[i] * 0.35 + b.near[i] * 0.3), 311, 8, 26), 135, 48); }],
  cardboard: ['Cardboard', 'Paper', () => { const n = layers(313, [128, 0.8], [32, 0.4]); return tone(map((x, y, i) => wave(x, 24) * 0.45 + n[i] * 1.1), 130, 40); }],

  canvas: ['Canvas', 'Fabric', () => tone(weave(5, 4, (a, b) => (a + b) & 1), 116, 58)],
  linen: ['Linen', 'Fabric', () => { const a = layers(321, [256, 32, 1], [128, 16, 0.6]); const b = layers(323, [32, 256, 1], [16, 128, 0.6]); return tone(mix(a, 1, b, 1), 126, 52); }],
  burlap: ['Burlap', 'Fabric', () => tone(warp(weave(325, 8, (a, b) => (a + b) & 1, 0.5), 326, 16, 5), 110, 60)],
  twill: ['Twill', 'Fabric', () => { const n = noise(327, 128); return tone(map((x, y, i) => wave(x + y, 32) * (0.8 + 0.3 * wave(x - y, 64)) + n[i] * 0.7), 96, 56); }],
  herringbone: ['Herringbone', 'Fabric', () => { const n = noise(329, 128); return tone(map((x, y, i) => { const c = Math.floor(x / 16); return wave((c & 1 ? x + y : y - x) + c * 4, 32) + n[i] * 0.8; }), 120, 56); }],
  knit: ['Knit', 'Fabric', () => { const n = noise(331, 128); return tone(map((x, y, i) => { const u = (x % 16) / 16 - 0.5; const v = (y + Math.abs(u) * 18) % 16 / 16 - 0.5; return 1 - ((Math.abs(u) - 0.25) * 3.4) ** 2 - (v * 2.1) ** 2 + n[i] * 0.4; }), 130, 58); }],
  denim: ['Denim', 'Fabric', () => { const n = layers(333, [128, 256, 1], [64, 8, 0.7]); return tone(map((x, y, i) => wave(x * 2 + y, 32) * 0.5 + n[i] * 2), 108, 50); }],
  felt: ['Felt', 'Fabric', () => { const f = noise(335, 128); return tone(mix(drag(f, 1, 0.6, 5), 1, drag(noise(336, 128), -0.6, 1, 5), 1, noise(337, 16), 0.25), 138, 40); }],
  leather: ['Leather', 'Fabric', () => { const c = cells(339, 24); const d = cells(340, 40); return tone(warp(map((x, y, i) => Math.min(0.45, c.next[i] - c.near[i]) + Math.min(0.3, d.next[i] - d.near[i]) * 0.5), 341, 16, 8), 128, 52); }],

  grain: ['Grain', 'Grain', () => tone(noise(23, 128), 128, 50)],
  fineGrain: ['Fine grain', 'Grain', () => tone(noise(343, 256), 124, 40)],
  largeGrain: ['Large grain', 'Grain', () => tone(cut(warp(layers(345, [64, 1], [32, 0.8]), 346, 128, 7), 0.36, 0.64), 140, 82)],
  sand: ['Sand', 'Grain', () => { const c = cells(347, 64); return tone(map((x, y, i) => c.who[i] - c.near[i] * 0.7), 122, 48); }],
  chalk: ['Chalk', 'Grain', () => tone(cut(warp(layers(349, [128, 1], [64, 0.7], [16, 0.5]), 350, 128, 4), 0.4, 0.66), 120, 86)],
  charcoal: ['Charcoal', 'Grain', () => tone(cut(mix(drag(noise(351, 128), 1, 0.5, 2), 1, noise(352, 128), 0.5, noise(353, 16), 0.45), 0.72, 1.2), 112, 84)],
  crayon: ['Crayon', 'Grain', () => tone(cut(mix(drag(noise(355, 128), 1, -1, 3), 1, noise(356, 64), 0.6), 0.62, 0.98), 140, 80)],
  static: ['Static', 'Grain', () => { const c = cells(357, 60); return tone(map((x, y, i) => Math.max(0, 0.75 - c.near[i]) ** 2 * (0.3 + c.who[i])), 76, 44); }],
  halftone: ['Halftone', 'Grain', () => tone(map((x, y) => Math.cos(((x + y) / 16) * TAU) + Math.cos(((x - y) / 16) * TAU)), 128, 86)],

  stone: ['Stone', 'Stone and ground', () => tone(mix(layers(361, [8, 1], [16, 0.8], [32, 0.8], [64, 0.8], [128, 0.9]), 1, relief(layers(362, [64, 1], [32, 1])), 0.5), 126, 54)],
  granite: ['Granite', 'Stone and ground', () => { const a = cells(363, 40); const b = cells(364, 22); return tone(map((x, y, i) => a.who[i] * 0.7 + (b.who[i] > 0.7 ? 0.5 : 0) - (b.who[i] < 0.18 ? 0.6 : 0)), 132, 66); }],
  concrete: ['Concrete', 'Stone and ground', () => { const h = spots(365, 90, 0.8, 5); const n = layers(366, [4, 0.8], [16, 0.6], [128, 0.6]); return tone(map((x, y, i) => n[i] * 1.6 - h[i] * 0.8), 150, 42); }],
  cracked: ['Cracked earth', 'Stone and ground', () => { const c = cells(367, 7); const n = layers(368, [32, 1], [128, 1]); return tone(warp(map((x, y, i) => Math.min(0.16, c.next[i] - c.near[i]) * 5 + n[i] * 0.45), 369, 16, 14), 160, 62); }],
  crackle: ['Old paint', 'Stone and ground', () => { const c = cells(371, 16); const n = noise(372, 8); return tone(warp(map((x, y, i) => Math.min(0.1, c.next[i] - c.near[i]) * 7 + cut([n[i]], 0.45, 0.6)[0] * 0.6), 373, 32, 7), 150, 64); }],
  marble: ['Marble', 'Stone and ground', () => { const f = layers(375, [4, 1], [8, 0.6], [16, 0.4], [32, 0.25]); return tone(warp(f, 376, 4, 60).map((v) => 1 - Math.min(1, Math.abs(v - 0.5) * 9) ** 0.7), 92, 52).map((v) => 255 - v); }],
  gravel: ['Gravel', 'Stone and ground', () => { const c = cells(377, 18); return tone(map((x, y, i) => Math.min(0.4, c.next[i] - c.near[i]) * (0.6 + c.who[i])), 118, 60); }],
  rust: ['Rust', 'Stone and ground', () => { const f = layers(379, [8, 1], [16, 0.7], [32, 0.5], [64, 0.5], [128, 0.5]); return tone(cut(f, 0.42, 0.6), 118, 74); }],
  scratches: ['Scratched metal', 'Stone and ground', () => { const rnd = makeRandom(381); const o = noise(382, 128).map((v) => v * 0.25); for (let k = 0; k < 170; k++) { let x = rnd() * TEX; let y = rnd() * TEX; const a = rnd() < 0.7 ? 0.35 + rnd() * 0.3 : rnd() * TAU; const l = 15 + rnd() * 110; const v = 0.3 + rnd() * 0.7; for (let s = 0; s < l; s++) { const i = ((Math.floor(y) & M) << 8) | (Math.floor(x) & M); o[i] = Math.max(o[i], v * Math.sin((s / l) * Math.PI) + 0.2); x += Math.cos(a); y += Math.sin(a); } } return tone(o, 84, 50).map((v) => 255 - v); }],

  wood: ['Wood', 'Nature', () => { const w = noise(383, 4, 2); const f = noise(384, 128, 4); return tone(map((x, y, i) => Math.sin((x / TEX) * TAU * 14 + w[i] * 16) * 0.5 + f[i] * 1.5), 130, 44); }],
  planks: ['Rough planks', 'Nature', () => { const f = layers(385, [128, 4, 1], [64, 2, 0.8], [128, 32, 0.4]); return tone(map((x, y, i) => f[i] * 2 - (x % 64 < 2 ? 1.3 : 0) + ((x >> 6) & 1) * 0.12), 140, 48); }],
  bark: ['Bark', 'Nature', () => { const c = cells(387, 8, 0.4); const n = layers(388, [64, 16, 1], [128, 64, 0.7]); return tone(warp(map((x, y, i) => Math.min(0.35, c.next[i] - c.near[i]) * 2.2 + n[i]), 389, 16, 16), 116, 58); }],
  foliage: ['Foliage', 'Nature', () => { const a = cells(391, 14, 0.6); const b = cells(392, 22, 1.6); return tone(warp(map((x, y, i) => (a.who[i] > b.who[i] ? a.who[i] + a.near[i] * 0.4 : b.who[i] - b.near[i] * 0.4)), 393, 16, 14), 116, 62); }],
  grassField: ['Tall grass', 'Nature', () => { const a = drag(noise(395, 128), 0.25, 1, 16); const b = drag(noise(396, 128), -0.35, 1, 14); return tone(map((x, y, i) => Math.max(a[i], b[i])), 112, 60); }],
  clouds: ['Clouds', 'Nature', () => tone(layers(31, [4, 1], [8, 0.6], [16, 0.35], [32, 0.2], [64, 0.1]), 132, 66)],
  water: ['Water light', 'Nature', () => { const c = cells(397, 9); return tone(warp(map((x, y, i) => Math.max(0, 0.3 - (c.next[i] - c.near[i])) ** 1.6), 398, 8, 34), 90, 62); }],
  waves: ['Waves', 'Nature', () => { const w = noise(399, 4); const n = noise(400, 16, 64); return tone(map((x, y, i) => 1 - Math.abs(Math.sin((y / TEX) * Math.PI * 14 + Math.sin((x / TEX) * TAU * 2) * 1.2 + w[i] * 5)) + n[i] * 0.45), 120, 56); }],
  scales: ['Scales', 'Nature', () => tone(map((x, y) => { let v = 0; for (let j = 1; j >= -1; j--) { const r = Math.floor(y / 16) + j; const cx = (Math.floor((x + (r & 1) * 16) / 32) + 0.5) * 32 - (r & 1) * 16; const d = Math.hypot(x - cx, (y - r * 16)) / 19; if (d < 1 && y >= r * 16 - 1) v = 0.35 + (1 - d) * 0.9 - (d > 0.88 ? 0.4 : 0); } return v; }), 122, 56)],

  strokes: ['Dry strokes', 'Paint', () => tone(cut(mix(drag(noise(41, 128), 3, 0, 9), 1, noise(43, 64), 0.15), 0.47, 0.68), 128, 78)],
  brushed: ['Brush marks', 'Paint', () => { const a = drag(noise(403, 128), 1.5, 0.3, 14); return tone(warp(a, 404, 4, 40), 128, 56); }],
  impasto: ['Impasto', 'Paint', () => tone(relief(warp(drag(noise(405, 64), 1.6, 0.2, 9), 406, 8, 44), 1, 2), 124, 54)],
  sponge: ['Sponge', 'Paint', () => { const s = spots(407, 520, 1.5, 11, 2); const n = noise(408, 64); return tone(map((x, y, i) => 1 - s[i] + n[i] * 0.4), 140, 76); }],
  spatter: ['Spatter', 'Paint', () => tone(spots(409, 480, 0.6, 7, 1.2).map((v) => 1 - v), 200, 84)],
  roller: ['Paint roller', 'Paint', () => tone(cut(warp(mix(layers(411, [64, 1], [32, 1]), 1, noise(412, 2, 8), 0.5, noise(413, 128), 0.3), 414, 128, 7), 0.72, 0.98), 146, 84)],
  bloom: ['Watercolor bloom', 'Paint', () => { const f = warp(layers(415, [4, 1], [8, 0.7], [16, 0.3]), 416, 16, 24); const n = noise(417, 128); return tone(map((x, y, i) => { const k = (f[i] * 6) % 1; return k ** 4 * 0.9 + f[i] * 0.8 + n[i] * 0.12; }), 128, 50); }],

  hatch: ['Hatching', 'Patterns', () => { const n = noise(421, 32); return tone(map((x, y, i) => wave(x + y, 32) + n[i] * 1.2), 128, 88); }],
  crossHatch: ['Cross-hatching', 'Patterns', () => { const n = noise(423, 32); return tone(map((x, y, i) => Math.min(wave(x + y, 32), wave(x - y, 32)) + n[i] * 0.9), 128, 80); }],
  dots: ['Polka dots', 'Patterns', () => tone(map((x, y) => { const r = Math.floor(y / 16); const u = ((x + (r & 1) * 16) % 32) - 16; const v = (y % 16) - 8; return cut([Math.hypot(u, v)], 6.5, 5.5)[0]; }), 100, 92)],
  grid: ['Grid', 'Patterns', () => tone(map((x, y) => (x % 16 < 2 || y % 16 < 2 ? 0 : 1)), 190, 80)],
  bricks: ['Bricks', 'Patterns', () => { const n = layers(425, [64, 1], [16, 0.6]); return tone(map((x, y, i) => { const r = Math.floor(y / 32); const u = (x + (r & 1) * 32) % 64; return (u < 3 || y % 32 < 3 ? -0.9 : 0.3) + n[i] * 1.1; }), 144, 62); }],
  honeycomb: ['Honeycomb', 'Patterns', () => { const X = 32; const Y = 64 / 2; return tone(map((x, y) => { let a = 9e9; let b = 9e9; for (let j = -1; j <= 2; j++) for (let i = -1; i <= 1; i++) { const r = Math.floor(y / (Y / 2 * 1.0)) + j - 1; const cx = (Math.floor(x / X) + i + 0.5 + (r & 1) * 0.5) * X; const d = Math.hypot(x - cx, (y - (r + 0.5) * (Y / 2)) * 1.75); if (d < a) { b = a; a = d; } else if (d < b) b = d; } return Math.min(5, b - a); }), 176, 72); }]
};

// --- Messy edges -------------------------------------------------------------------
export const BLOTS = {
  blots: ['Blots', 'Soft', () => tone(layers(53, [4, 0.5], [8, 0.8], [16, 0.8], [32, 0.66], [64, 0.5], [128, 0.4]), 66, 23)],
  blotsNoise: ['Blots and noise', 'Soft', () => tone(layers(61, [4, 0.4], [8, 0.62], [16, 0.6], [32, 0.45], [64, 0.36], [256, 0.72]), 69, 30)],
  spread: ['Spread', 'Soft', () => tone(warp(layers(71, [8, 1], [16, 0.7], [32, 0.35], [128, 0.12]), 72, 8, 30), 66, 26)],
  wet: ['Wet edge', 'Soft', () => tone(warp(layers(75, [4, 1], [8, 0.8], [16, 0.25]), 76, 8, 40), 62, 26)],
  cloudy: ['Cloudy', 'Soft', () => { const c = cells(501, 10); const d = cells(502, 24); return tone(map((x, y, i) => c.near[i] + d.near[i] * 0.45), 66, 25); }],
  fuzzy: ['Fuzzy', 'Grainy', () => { const c = cells(503, 60); return tone(map((x, y, i) => Math.max(0, 0.75 - c.near[i]) ** 2 * (0.3 + c.who[i])), 72, 40); }],
  noise: ['Noise', 'Grainy', () => tone(noise(505, 256), 74, 44)],
  speckle: ['Speckle', 'Grainy', () => tone(cut(noise(507, 256), 0.35, 0.65), 104, 100)],
  crumbs: ['Crumbs', 'Grainy', () => { const c = cells(509, 44); return tone(map((x, y, i) => c.who[i] - c.near[i] * 0.35), 84, 52); }],
  dryEdge: ['Dry edge', 'Grainy', () => tone(cut(mix(noise(511, 128), 1, layers(512, [16, 1], [32, 0.7]), 1.1), 0.75, 1.35), 84, 58)],
  torn: ['Torn', 'Broken', () => { const c = cells(513, 14); return tone(warp(map((x, y, i) => c.who[i]), 514, 64, 7), 72, 36); }],
  shards: ['Shards', 'Broken', () => { const c = cells(515, 12, 0.45, 1); return tone(map((x, y, i) => c.who[i] + c.near[i] * 0.35), 78, 46); }],
  holes: ['Holes', 'Broken', () => { const s = spots(517, 230, 2, 14, 2); const n = noise(518, 32); return tone(map((x, y, i) => s[i] + n[i] * 0.4), 74, 58); }],
  veins: ['Veins', 'Broken', () => { const c = cells(519, 13); return tone(warp(map((x, y, i) => Math.max(0, 0.24 - (c.next[i] - c.near[i]))), 520, 16, 14), 62, 50); }],
  fibers: ['Fibers', 'Streaks', () => { const a = drag(noise(521, 128), 1, 0.25, 8); const b = drag(noise(522, 128), 0.3, 1, 8); return tone(map((x, y, i) => Math.max(a[i], b[i])), 74, 38); }],
  drips: ['Drips', 'Streaks', () => tone(layers(523, [64, 2, 1], [32, 2, 0.8], [128, 4, 0.5]), 66, 34)],
  streaks: ['Streaks', 'Streaks', () => tone(layers(525, [2, 64, 1], [4, 128, 0.8], [2, 32, 0.6]), 66, 34)],
  weaveEdge: ['Woven', 'Streaks', () => tone(weave(527, 8, (a, b) => (a + b) & 1, 0.4), 78, 42)]
};
