/* Image adjustments and filters. They work on 16-bit pixels, respect the selection and
 * leave no trace until applied (the page previews them inside one open pixel edit).
 * No DOM in this file.
 */
import { ONE, TILE, tileKey, keyX, keyY } from './tiles.js';
import { softBlur } from './effects.js';
import { makeRandom } from './shapes.js';

const cl = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lum = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
function hueTurn(c, turn, sat, light) {
  const [r, g, b] = c; const v = r > g ? (r > b ? r : b) : g > b ? g : b; const n = r < g ? (r < b ? r : b) : g < b ? g : b; const l = (v + n) / 2; const d = v - n; let h = 0; let s = 0;
  if (d) { s = d / (1 - Math.abs(2 * l - 1) || 1); h = v === r ? ((g - b) / d + 6) % 6 : v === g ? (b - r) / d + 2 : (r - g) / d + 4; }
  h = (h + turn / 60 + 6) % 6; s = cl(sat > 0 ? s + (1 - s) * sat * (d ? 1 : 0) * 0.99 : s * (1 + sat));
  const L = light > 0 ? l + (1 - l) * light : l * (1 + light); const k = (1 - Math.abs(2 * L - 1)) * s; const x = (k * (1 - Math.abs((h % 2) - 1))) + L - k / 2; const m = L - k / 2; const t = k + m;
  if (h < 1) { c[0] = t; c[1] = x; c[2] = m; } else if (h < 2) { c[0] = x; c[1] = t; c[2] = m; } else if (h < 3) { c[0] = m; c[1] = t; c[2] = x; } else if (h < 4) { c[0] = m; c[1] = x; c[2] = t; } else if (h < 5) { c[0] = x; c[1] = m; c[2] = t; } else { c[0] = t; c[1] = m; c[2] = x; }
}
/** A filter that changes each channel by itself, as a table with one spare step at the end. */
const channels = (fn) => { const table = new Float32Array(1026); for (let i = 0; i < 1025; i++) table[i] = fn(i / 1024, i); table[1025] = table[1024]; return { table, pixel: (c) => { for (let i = 0; i < 3; i++) { const f = c[i] * 1024; const j = f | 0; c[i] = table[j] + (table[j + 1] - table[j]) * (f - j); } } }; };
/** Smooth curve through points [[x, y], …] (0–1), as a 1024-step table. */
export function curveTable(points) {
  const p = [...points].sort((a, b) => a[0] - b[0]); const n = p.length; const out = new Float32Array(1025); if (n < 2) return out.map((_, i) => i / 1024);
  const d = []; const m = []; for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / Math.max(1e-6, p[i + 1][0] - p[i][0]));
  for (let i = 0; i < n; i++) m.push(i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  for (let i = 0; i < n - 1; i++) { if (!d[i]) { m[i] = m[i + 1] = 0; continue; } const a = m[i] / d[i]; const b = m[i + 1] / d[i]; const s = a * a + b * b; if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; } }
  let k = 0;
  for (let i = 0; i <= 1024; i++) {
    const x = i / 1024; if (x <= p[0][0]) { out[i] = p[0][1]; continue; } if (x >= p[n - 1][0]) { out[i] = p[n - 1][1]; continue; }
    while (x > p[k + 1][0]) k++;
    const h = p[k + 1][0] - p[k][0]; const t = (x - p[k][0]) / h; const t2 = t * t; const t3 = t2 * t;
    out[i] = cl((2 * t3 - 3 * t2 + 1) * p[k][1] + (t3 - 2 * t2 + t) * h * m[k] + (3 * t2 - 2 * t3) * p[k + 1][1] + (t3 - t2) * h * m[k + 1]);
  }
  return out;
}
const S = (key, label, min, max, value = 0, unit = '') => ({ key, label, min, max, value, unit });

/**
 * id → { name, group, params, make }. `make(values, colors)` returns either
 *  { pixel(c, x, y) } changing a straight colour [r, g, b] in place, or
 *  { pad, block(buf, w, h, x0, y0) } changing a rectangle of premultiplied 0–1 RGBA in place.
 */
export const FILTERS = {
  hueSat: { name: 'Hue/Saturation', group: 'Color', params: [S('h', 'Hue', -180, 180, 0, '°'), S('s', 'Saturation', -100, 100), S('l', 'Lightness', -100, 100)], make: (v) => ({ pixel: (c) => hueTurn(c, v.h, v.s / 100, v.l / 100) }) },
  brightness: { name: 'Brightness/Contrast', group: 'Color', params: [S('b', 'Brightness', -100, 100), S('c', 'Contrast', -100, 100)], make: (v) => { const k = v.c >= 0 ? 1 + (v.c / 100) ** 2 * 8 + v.c / 100 : 1 + v.c / 100; return channels((x) => cl((x - 0.5) * k + 0.5 + v.b / 100)); } },
  levels: { name: 'Levels', group: 'Color', params: [S('lo', 'Black point', 0, 254), S('mid', 'Midtones', 10, 300, 100, '%'), S('hi', 'White point', 1, 255, 255), S('olo', 'Output black', 0, 255), S('ohi', 'Output white', 0, 255, 255)], make: (v) => channels((x) => v.olo / 255 + cl((x * 255 - v.lo) / Math.max(1, v.hi - v.lo)) ** (100 / v.mid) * (v.ohi - v.olo) / 255) },
  curves: { name: 'Curves', group: 'Color', curve: true, params: [], make: (v) => { const t = curveTable(v.points || [[0, 0], [1, 1]]); return channels((x, i) => t[i]); } },
  balance: { name: 'Color Balance', group: 'Color', params: [S('r', 'Cyan – Red', -100, 100), S('g', 'Magenta – Green', -100, 100), S('b', 'Yellow – Blue', -100, 100), S('w', 'Shadows – Lights', -100, 100)], make: (v) => ({ pixel: (c) => { const l = lum(c); const k = 0.35 * (v.w > 0 ? 1 - v.w / 100 * (1 - l) : 1 + v.w / 100 * l); c[0] = cl(c[0] + v.r / 100 * k); c[1] = cl(c[1] + v.g / 100 * k); c[2] = cl(c[2] + v.b / 100 * k); } }) },
  warmth: { name: 'Temperature & Vibrance', group: 'Color', params: [S('t', 'Temperature', -100, 100), S('m', 'Tint', -100, 100), S('v', 'Vibrance', -100, 100)], make: (v) => ({ pixel: (c) => { c[0] = cl(c[0] * (1 + v.t / 400)); c[2] = cl(c[2] * (1 - v.t / 400)); c[1] = cl(c[1] * (1 - v.m / 400)); const l = lum(c); const s = Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]); const k = 1 + (v.v / 100) * (1 - s); for (let i = 0; i < 3; i++) c[i] = cl(l + (c[i] - l) * k); } }) },
  shadows: { name: 'Shadows/Highlights', group: 'Color', params: [S('s', 'Lift shadows', -100, 100), S('h', 'Recover highlights', -100, 100)], make: (v) => ({ pixel: (c) => { const l = lum(c); const d = v.s / 100 * (1 - l) ** 3 * 0.5 - v.h / 100 * l ** 3 * 0.5; for (let i = 0; i < 3; i++) c[i] = cl(c[i] + d); } }) },
  gradientMap: { name: 'Gradient Map', group: 'Color', params: [S('k', 'Strength', 0, 100, 100, '%')], note: 'Dark tones take the second color, light tones the painting color.', make: (v, { fg, bg }) => ({ pixel: (c) => { const l = lum(c); for (let i = 0; i < 3; i++) c[i] += (bg[i] + (fg[i] - bg[i]) * l - c[i]) * v.k / 100; } }) },
  gray: { name: 'Black & White', group: 'Color', params: [S('k', 'Strength', 0, 100, 100, '%')], make: (v) => ({ pixel: (c) => { const l = lum(c); for (let i = 0; i < 3; i++) c[i] += (l - c[i]) * v.k / 100; } }) },
  invert: { name: 'Invert Colors', group: 'Color', params: [], make: () => channels((x) => 1 - x) },
  posterize: { name: 'Posterize', group: 'Color', params: [S('n', 'Tones', 2, 24, 5)], make: (v) => ({ pixel: (c) => { for (let i = 0; i < 3; i++) c[i] = Math.min(v.n - 1, Math.floor(c[i] * v.n)) / (v.n - 1); } }) },
  threshold: { name: 'Threshold', group: 'Color', params: [S('t', 'Level', 0, 255, 128)], make: (v) => ({ pixel: (c) => { c[0] = c[1] = c[2] = lum(c) * 255 >= v.t ? 1 : 0; } }) },
  gaussian: { name: 'Gaussian Blur', group: 'Blur', params: [S('r', 'Radius', 1, 100, 6, ' px')], make: (v) => ({ pad: Math.ceil(v.r * 2.2) + 2, block: (b, w, h) => blurRGBA(b, w, h, v.r) }) },
  motion: { name: 'Motion Blur', group: 'Blur', params: [S('n', 'Distance', 2, 120, 24, ' px'), S('a', 'Angle', -90, 90, 0, '°')], make: (v) => ({ pad: Math.ceil(v.n / 2) + 1, block: (b, w, h) => motionBlur(b, w, h, v.n, v.a * Math.PI / 180) }) },
  zoomBlur: { name: 'Zoom Blur', group: 'Blur', params: [S('k', 'Amount', 1, 30, 10, '%'), S('x', 'Center X', 0, 100, 50, '%'), S('y', 'Center Y', 0, 100, 50, '%')], make: (v, { width, height }) => { const cx = width * v.x / 100; const cy = height * v.y / 100; const far = Math.max(Math.hypot(cx, cy), Math.hypot(width - cx, cy), Math.hypot(cx, height - cy), Math.hypot(width - cx, height - cy)); const pad = Math.ceil(far * v.k / 100) + 2; return { pad, block: (b, w, h, x0, y0) => { const s = b.slice(); for (let y = pad; y < h - pad; y++) for (let x = pad; x < w - pad; x++) { const dx = cx - x - x0; const dy = cy - y - y0; const n = Math.max(1, Math.min(48, Math.ceil(Math.sqrt(dx * dx + dy * dy) * v.k / 100 / 1.5))); let r = 0; let g = 0; let u = 0; let a = 0; const ex = dx / n * v.k / 100; const ey = dy / n * v.k / 100; for (let i = 0; i < n; i++) { const q = (((y + ey * i + 0.5) | 0) * w + ((x + ex * i + 0.5) | 0)) * 4; r += s[q]; g += s[q + 1]; u += s[q + 2]; a += s[q + 3]; } const o = (y * w + x) * 4; b[o] = r / n; b[o + 1] = g / n; b[o + 2] = u / n; b[o + 3] = a / n; } } }; } },
  sharpen: { name: 'Sharpen', group: 'Detail', params: [S('k', 'Amount', 0, 300, 80, '%'), S('r', 'Radius', 1, 20, 2, ' px')], make: (v) => ({ pad: Math.ceil(v.r * 2.2) + 2, block: (b, w, h) => { const s = b.slice(); blurRGBA(s, w, h, v.r); for (let i = 0; i < b.length; i += 4) for (let c = 0; c < 3; c++) b[i + c] = Math.max(0, Math.min(b[i + 3], b[i + c] + (b[i + c] - s[i + c]) * v.k / 100)); } }) },
  clarity: { name: 'Clarity', group: 'Detail', params: [S('k', 'Amount', -100, 100, 40, '%'), S('r', 'Radius', 8, 80, 30, ' px')], note: 'Brings out large shapes and texture without hard halos. Below zero it softens.', make: (v) => ({ pad: Math.ceil(v.r * 2.2) + 2, block: (b, w, h) => { const s = b.slice(); blurRGBA(s, w, h, v.r); for (let i = 0; i < b.length; i += 4) { const a = b[i + 3]; if (a <= 0) continue; const l = (0.3 * b[i] + 0.59 * b[i + 1] + 0.11 * b[i + 2]) / a; const d = (0.3 * (b[i] - s[i]) + 0.59 * (b[i + 1] - s[i + 1]) + 0.11 * (b[i + 2] - s[i + 2])) * v.k / 100 * Math.max(0, 1 - (2 * l - 1) ** 4); for (let c = 0; c < 3; c++) b[i + c] = Math.max(0, Math.min(a, b[i + c] + d)); } } }) },
  smooth: { name: 'Noise Reduction', group: 'Detail', params: [S('r', 'Radius', 1, 12, 4, ' px'), S('t', 'Threshold', 2, 80, 18)], note: 'Smooths flat areas and leaves edges alone.', make: (v) => ({ pad: v.r + 1, block: (b, w, h) => { bilateral(b, w, h, v.r, v.t / 255, 1); bilateral(b, w, h, v.r, v.t / 255, w); } }) },
  noise: { name: 'Add Grain', group: 'Detail', params: [S('k', 'Amount', 1, 100, 18, '%'), S('c', 'Color', 0, 100, 0, '%')], make: (v) => ({ pixel: (c, x, y) => { const r = makeRandom(x * 73856093 ^ y * 19349663); const n = (r() - 0.5) * v.k / 100; for (let i = 0; i < 3; i++) c[i] = cl(c[i] + n * (1 - v.c / 100) + (r() - 0.5) * v.k / 100 * (v.c / 100)); } }) },
  glow: { name: 'Glow', group: 'Stylize', params: [S('k', 'Strength', 0, 100, 50, '%'), S('r', 'Radius', 2, 80, 20, ' px'), S('t', 'From brightness', 0, 95, 55, '%')], make: (v) => ({ pad: Math.ceil(v.r * 2.2) + 2, block: (b, w, h) => { const s = b.slice(); const t = v.t / 100; for (let i = 0; i < s.length; i += 4) { const a = s[i + 3]; const l = a > 0 ? (0.3 * s[i] + 0.59 * s[i + 1] + 0.11 * s[i + 2]) / a : 0; const k = cl((l - t) / (1 - t)); s[i] *= k; s[i + 1] *= k; s[i + 2] *= k; } blurRGBA(s, w, h, v.r); for (let i = 0; i < b.length; i += 4) { const a = b[i + 3]; if (a > 0) for (let c = 0; c < 3; c++) { const x = Math.min(1, b[i + c] / a); const g = Math.min(1, s[i + c] * v.k / 50); b[i + c] = (1 - (1 - x) * (1 - g)) * a; } } } }) },
  edges: { name: 'Find Edges', group: 'Stylize', params: [S('k', 'Strength', 10, 400, 150, '%')], make: (v) => ({ pad: 2, block: (b, w, h) => { const l = new Float32Array(w * h); for (let i = 0; i < l.length; i++) l[i] = 0.3 * b[i * 4] + 0.59 * b[i * 4 + 1] + 0.11 * b[i * 4 + 2]; for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const q = y * w + x; const gx = l[q - w + 1] + 2 * l[q + 1] + l[q + w + 1] - l[q - w - 1] - 2 * l[q - 1] - l[q + w - 1]; const gy = l[q + w - 1] + 2 * l[q + w] + l[q + w + 1] - l[q - w - 1] - 2 * l[q - w] - l[q - w + 1]; const e = cl(1 - Math.hypot(gx, gy) * v.k / 200) * b[q * 4 + 3]; b[q * 4] = b[q * 4 + 1] = b[q * 4 + 2] = e; } } }) },
  emboss: { name: 'Emboss', group: 'Stylize', params: [S('n', 'Height', 1, 12, 2, ' px'), S('a', 'Light from', -180, 180, -135, '°'), S('k', 'Strength', 10, 300, 100, '%')], make: (v) => ({ pad: v.n + 1, block: (b, w, h) => { const l = new Float32Array(w * h); for (let i = 0; i < l.length; i++) l[i] = 0.3 * b[i * 4] + 0.59 * b[i * 4 + 1] + 0.11 * b[i * 4 + 2]; const o = Math.round(Math.sin(v.a * Math.PI / 180) * v.n) * w + Math.round(Math.cos(v.a * Math.PI / 180) * v.n); const p = v.n + 1; for (let y = p; y < h - p; y++) for (let x = p; x < w - p; x++) { const q = y * w + x; const e = cl(0.5 + (l[q - o] - l[q + o]) * v.k / 100) * b[q * 4 + 3]; b[q * 4] = b[q * 4 + 1] = b[q * 4 + 2] = e; } } }) },
  pixelate: { name: 'Pixelate', group: 'Stylize', params: [S('n', 'Size', 2, 64, 10, ' px')], make: (v) => ({ pad: v.n, block: (b, w, h, x0, y0) => { const n = v.n; for (let gy = Math.floor(y0 / n) * n; gy < y0 + h; gy += n) for (let gx = Math.floor(x0 / n) * n; gx < x0 + w; gx += n) { const s = [0, 0, 0, 0]; let q = 0; const xa = Math.max(0, gx - x0); const xb = Math.min(w, gx - x0 + n); const ya = Math.max(0, gy - y0); const yb = Math.min(h, gy - y0 + n); for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++, q++) for (let c = 0; c < 4; c++) s[c] += b[(y * w + x) * 4 + c]; for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) for (let c = 0; c < 4; c++) b[(y * w + x) * 4 + c] = s[c] / q; } } }) },
  aberration: { name: 'Color Fringing', group: 'Stylize', params: [S('n', 'Shift', 1, 40, 4, ' px'), S('a', 'Angle', -90, 90, 0, '°')], make: (v) => ({ pad: v.n + 1, block: (b, w, h) => { const s = b.slice(); const o = Math.round(Math.sin(v.a * Math.PI / 180) * v.n) * w + Math.round(Math.cos(v.a * Math.PI / 180) * v.n); const p = v.n + 1; for (let y = p; y < h - p; y++) for (let x = p; x < w - p; x++) { const q = y * w + x; b[q * 4] = s[(q - o) * 4]; b[q * 4 + 2] = s[(q + o) * 4 + 2]; b[q * 4 + 3] = Math.max(s[(q - o) * 4 + 3], s[q * 4 + 3], s[(q + o) * 4 + 3]); } } }) },
  halftone: { name: 'Halftone', group: 'Stylize', params: [S('n', 'Dot size', 4, 40, 10, ' px'), S('a', 'Angle', 0, 90, 45, '°'), S('k', 'Strength', 0, 100, 100, '%')], make: (v) => { const c0 = Math.cos(v.a * Math.PI / 180); const s0 = Math.sin(v.a * Math.PI / 180); return { pixel: (c, x, y) => { const u = ((x * c0 + y * s0) / v.n % 1 + 1) % 1 - 0.5; const w = ((-x * s0 + y * c0) / v.n % 1 + 1) % 1 - 0.5; const r = Math.sqrt((1 - lum(c)) / Math.PI) * 1.12; const on = cl((r - Math.hypot(u, w)) * v.n + 0.5); for (let i = 0; i < 3; i++) c[i] += ((1 - on) - c[i]) * v.k / 100; } }; } },
  vignette: { name: 'Vignette', group: 'Stylize', params: [S('k', 'Strength', -100, 100, 45, '%'), S('r', 'Reach', 10, 100, 60, '%')], make: (v, { width, height }) => ({ pixel: (c, x, y) => { const d = Math.hypot((x - width / 2) / width, (y - height / 2) / height) * 1.414; const t = cl((d - (1 - v.r / 100)) / Math.max(0.05, v.r / 100)); const k = t * t * v.k / 100; for (let i = 0; i < 3; i++) c[i] = k > 0 ? c[i] * (1 - k) : c[i] + (1 - c[i]) * -k; } }) }
};

/** Average along a line of rounded steps. Steps side by side are added in one go with running totals. */
function motionBlur(b, w, h, distance, angle) {
  const s = b.slice(); const n = Math.max(2, Math.round(distance)); const dx = Math.cos(angle); const dy = Math.sin(angle); const p = Math.ceil(distance / 2) + 1; const across = Math.abs(dx) >= Math.abs(dy);
  // [line, first, last]: steps on the same row (or column, when it is steep)
  const runs = []; for (let i = 0; i < n; i++) { const x = Math.round((i - (n - 1) / 2) * dx); const y = Math.round((i - (n - 1) / 2) * dy); const [line, at] = across ? [y, x] : [x, y]; const last = runs.at(-1); if (last && last[0] === line && at === last[2] + 1) last[2] = at; else if (last && last[0] === line && at === last[1] - 1) last[1] = at; else runs.push([line, at, at]); }
  const step = across ? 4 : w * 4; const other = across ? w * 4 : 4; const lines = across ? h : w; const len = across ? w : h; const sum = new Float64Array(b.length + step);
  for (let j = 0; j < lines; j++) { let r = 0; let g = 0; let u = 0; let a = 0; for (let i = 0, q = j * other; i < len; i++, q += step) { r += s[q]; g += s[q + 1]; u += s[q + 2]; a += s[q + 3]; sum[q] = r; sum[q + 1] = g; sum[q + 2] = u; sum[q + 3] = a; } }
  const hi = runs.map(([l, , to]) => l * other + to * step); const lo = runs.map(([l, from]) => l * other + (from - 1) * step); const k = 1 / n;
  for (let y = p; y < h - p; y++) for (let x = p; x < w - p; x++) {
    const q = (y * w + x) * 4; let r = 0; let g = 0; let u = 0; let a = 0;
    for (let i = 0; i < hi.length; i++) { const e = q + hi[i]; const o = q + lo[i]; r += sum[e] - sum[o]; g += sum[e + 1] - sum[o + 1]; u += sum[e + 2] - sum[o + 2]; a += sum[e + 3] - sum[o + 3]; }
    b[q] = r * k; b[q + 1] = g * k; b[q + 2] = u * k; b[q + 3] = a * k;
  }
}

const blurRGBA = (b, w, h, r) => softBlur(b, w, h, r, 4);

/** One direction of an edge-keeping blur; `step` is 1 for rows or w for columns. */
function bilateral(b, w, h, r, t, step) {
  const s = b.slice(); const soft = 1 / (2 * t * t); const lines = step === 1 ? h : w; const len = step === 1 ? w : h; const next = step === 1 ? w : 1;
  for (let j = 0; j < lines; j++) for (let i = 0; i < len; i++) {
    const q = (j * next + i * step) * 4; if (s[q + 3] <= 0) continue; let R = 0; let G = 0; let B = 0; let A = 0; let n = 0;
    for (let k = -r; k <= r; k++) { const m = i + k; if (m < 0 || m >= len) continue; const p = q + k * step * 4; const d = (s[p] - s[q]) ** 2 + (s[p + 1] - s[q + 1]) ** 2 + (s[p + 2] - s[q + 2]) ** 2 + (s[p + 3] - s[q + 3]) ** 2; const x = d * soft; if (x > 8) continue; const g = 1 / (1 + x + x * x * 0.5); R += s[p] * g; G += s[p + 1] * g; B += s[p + 2] * g; A += s[p + 3] * g; n += g; }
    b[q] = R / n; b[q + 1] = G / n; b[q + 2] = B / n; b[q + 3] = A / n;
  }
}

/** Filters that change each pixel on its own: the ones that can be adjustment layers. */
export const canAdjust = (id) => !!FILTERS[id] && !['Blur', 'Detail', 'Stylize'].includes(FILTERS[id].group);

/** How many pixels there are of each tone: { l, r, g, b }, 256 steps. Looks at one pixel in `every`. */
export function histogram(raster, selection = null, every = 3) {
  const h = { l: new Uint32Array(256), r: new Uint32Array(256), g: new Uint32Array(256), b: new Uint32Array(256) };
  for (const [key, t] of raster.tiles) { const m = selection && selection.tiles.get(key); if (selection && !m) continue; for (let i = 0; i < t.length; i += 4 * every) { const a = t[i + 3]; if (a < 600 || (m && m[i + 3] < ONE / 2)) continue; const k = 255 / a; const r = Math.min(255, t[i] * k); const g = Math.min(255, t[i + 1] * k); const b = Math.min(255, t[i + 2] * k); h.r[r | 0]++; h.g[g | 0]++; h.b[b | 0]++; h.l[(0.3 * r + 0.59 * g + 0.11 * b) | 0]++; } }
  return h;
}
/** Stretches the tones so the darkest and lightest are really dark and light. Inside an open pixel edit. */
export function autoTone(doc, raster, color) {
  const h = histogram(raster, doc.selection); const ends = (a) => { const all = a.reduce((x, y) => x + y, 0); let lo = 0; let hi = 255; for (let n = 0; lo < 254 && (n += a[lo]) < all * 0.004; lo++); for (let n = 0; hi > lo + 1 && (n += a[hi]) < all * 0.004; hi--); return [lo / 255, Math.max(0.02, (hi - lo) / 255)]; };
  const e = color ? [ends(h.r), ends(h.g), ends(h.b)] : Array(3).fill(ends(h.l));
  doc.eachPixel(raster, false, (t, i, x, y, k) => { const a = t[i + 3]; if (!a) return; for (let c = 0; c < 3; c++) t[i + c] += (cl((t[i + c] / a - e[c][0]) / e[c][1]) * a - t[i + c]) * k + 0.5; });
}

/** Fills what lies outside the canvas (which starts at ox, oy in the block) with its nearest pixel. */
function extend(b, w, ox, oy, width, height) {
  const x0 = Math.max(0, ox); const x1 = Math.min(w, ox + width); const y0 = Math.max(0, oy); const y1 = Math.min(w, oy + height); if (x0 >= x1 || y0 >= y1) return; const row = w * 4;
  if (x0 > 0 || x1 < w) for (let y = y0; y < y1; y++) { const r = y * row; for (let x = 0; x < x0; x++) b.copyWithin(r + x * 4, r + x0 * 4, r + x0 * 4 + 4); for (let x = x1; x < w; x++) b.copyWithin(r + x * 4, r + x1 * 4 - 4, r + x1 * 4); }
  for (let y = 0; y < y0; y++) b.copyWithin(y * row, y0 * row, y0 * row + row); for (let y = y1; y < w; y++) b.copyWithin(y * row, (y1 - 1) * row, y1 * row);
}

/** Runs a filter on a raster of the document. The caller opens and closes the pixel edit. */
export function runFilter(doc, raster, id, values, colors, lock = false) { for (const _ of filterSteps(doc, raster, id, values, colors, { lock })) { /* all of it at once */ } }

/**
 * The same work in small pieces, so a preview never holds up the pen: one tile or block per step.
 * pure: the untouched pixels, when `raster` may already hold an earlier preview.
 * center: canvas point to start from. reach: the widest margin an earlier preview may have painted.
 */
export function* filterSteps(doc, raster, id, values, colors, { lock = false, pure = null, center = null, reach = 0 } = {}) {
  const f = FILTERS[id].make(values, { ...colors, width: doc.width, height: doc.height }); const sel = doc.selection; const near = (list, at) => (center ? list.sort((a, b) => at(a) - at(b)) : list); const far = (x, y) => (x - center[0]) ** 2 + (y - center[1]) ** 2;
  if (f.pixel) {
    const c = [0, 0, 0]; const { table } = f; const src = pure || raster;
    for (const key of near([...src.tiles.keys()], (k) => far(keyX(k) * TILE + 32, keyY(k) * TILE + 32))) {
      const m = sel ? sel.tiles.get(key) : null; if (sel && !m) continue; const tx = keyX(key); const ty = keyY(key); const t = raster.writable(tx, ty); const s = pure ? src.tiles.get(key) : t;
      const xe = Math.min(TILE, doc.width - tx * TILE); const ye = Math.min(TILE, doc.height - ty * TILE);
      for (let y = 0; y < ye; y++) for (let x = 0, i = y * TILE * 4; x < xe; x++, i += 4) {
        const a = s[i + 3]; if (!a) continue; const k = m ? m[i + 3] / ONE : 1; if (!k) { if (pure) { t[i] = s[i]; t[i + 1] = s[i + 1]; t[i + 2] = s[i + 2]; } continue; }
        const inv = 1 / a; const ak = a * k; const keep = 1 - k;
        if (table) { for (let n = i; n < i + 3; n++) { const v = Math.min(1, s[n] * inv) * 1024; const j = v | 0; t[n] = s[n] * keep + (table[j] + (table[j + 1] - table[j]) * (v - j)) * ak + 0.5; } continue; }
        c[0] = Math.min(1, s[i] * inv); c[1] = Math.min(1, s[i + 1] * inv); c[2] = Math.min(1, s[i + 2] * inv); f.pixel(c, tx * TILE + x, ty * TILE + y); t[i] = s[i] * keep + c[0] * ak + 0.5; t[i + 1] = s[i + 1] * keep + c[1] * ak + 0.5; t[i + 2] = s[i + 2] * keep + c[2] * ak + 0.5;
      }
      doc.dirty.add(key); yield key;
    }
    return;
  }
  // Neighbourhood filters go in blocks with a margin, so any canvas size fits in memory
  const src = pure || raster.clone(); const b = src.bounds(); if (!b) return; const B = TILE * (f.pad < 40 ? 4 : 6); const wide = Math.max(f.pad, reach);
  const x0 = Math.max(0, b[0] - wide) >> 6; const y0 = Math.max(0, b[1] - wide) >> 6; const xe = Math.min(doc.width, b[2] + wide); const ye = Math.min(doc.height, b[3] + wide); const w = B + f.pad * 2; const buf = new Float32Array(w * w * 4); const blocks = [];
  for (let by = y0 * TILE; by < ye; by += B) for (let bx = x0 * TILE; bx < xe; bx += B) blocks.push([bx, by]);
  for (const [bx, by] of near(blocks, (q) => far(q[0] + B / 2, q[1] + B / 2))) {
    src.copy(bx - f.pad, by - f.pad, w, w, buf); let any = false; for (let i = 0; i < buf.length; i++) if (buf[i]) { any = true; buf[i] /= ONE; }
    if (!any && !pure) continue;
    if (any) { extend(buf, w, f.pad - bx, f.pad - by, doc.width, doc.height); f.block(buf, w, w, bx - f.pad, by - f.pad); }
    raster.forRect(bx, by, bx + B, by + B, true, (t, tx, ty, ax, ay, ex, ey) => {
      const key = tileKey(tx, ty); const m = sel ? sel.tiles.get(key) : null; if (sel && !m) return; doc.dirty.add(key); const s = src.tiles.get(key);
      if (!m && !lock) { for (let y = ay; y < ey; y++) for (let i = ((y & 63) * TILE + (ax & 63)) * 4, o = ((y - by + f.pad) * w + ax - bx + f.pad) * 4, e = i + (ex - ax) * 4; i < e; i++, o++) t[i] = buf[o] * ONE + 0.5; return; }
      for (let y = ay; y < ey; y++) for (let x = ax; x < ex; x++) {
        const i = ((y & 63) * TILE + (x & 63)) * 4; const o = ((y - by + f.pad) * w + x - bx + f.pad) * 4; const k = m ? m[i + 3] / ONE : 1; const own = s ? s[i + 3] : 0; const a = lock && buf[o + 3] > 0 ? own / ONE / buf[o + 3] : 1;
        for (let c = 0; c < 4; c++) { const p = s ? s[i + c] : 0; t[i + c] = c === 3 && lock ? p : p + (buf[o + c] * a * ONE - p) * k + 0.5; }
      }
    });
    yield by;
  }
}
export { keyX, keyY };
