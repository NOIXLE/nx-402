/* Shapes for the scatter tool, all drawn by code.
 * Each is a function of (x, y) in −1…1, y down, that says how solid the shape is there (0–1 or
 * true/false). A shape can have several variants; the brush picks one at random each time.
 * No DOM and no app state in this file.
 */
import { makeRandom } from './textures.js';

// --- Pieces ---------------------------------------------------------------------
const { PI, abs, hypot, sin, cos, atan2, max, min, sqrt } = Math; const TAU = PI * 2;
const spin = (x, y, a) => [x * cos(a) + y * sin(a), -x * sin(a) + y * cos(a)];
/** A pointed oval, from y = +len (foot) to −len (tip). */
const petal = (x, y, len, w) => { const t = (len - y) / (2 * len); return t > 0 && t < 1 && abs(x) < w * sin(PI * t) ** 0.8; };
/** The same with its widest part near the foot (k > 1) or near the tip (k < 1). */
const drop = (x, y, len, w, k) => { const t = (len - y) / (2 * len); return t > 0 && t < 1 && abs(x) < w * sin(PI * t ** (1 / k)) ** 0.8; };
const polar = (fn) => (x, y) => hypot(x, y) < fn(atan2(x, -y));
/** Distance to the line from a to b. */
const seg = (x, y, ax, ay, bx, by) => { const dx = bx - ax; const dy = by - ay; const t = max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))); return hypot(x - ax - dx * t, y - ay - dy * t); };
const path = (x, y, p) => { let d = 9; for (let i = 2; i < p.length; i += 2) d = min(d, seg(x, y, p[i - 2], p[i - 1], p[i], p[i + 1])); return d; };
/** Inside of a polygon. */
const poly = (...p) => (x, y) => { let c = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if (p[i + 1] > y !== p[j + 1] > y && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) c = !c; return c; };
const regular = (n, r = 0.94, turn = 0) => { const k = cos(PI / n); return polar((a) => (r * k) / cos((((a + turn) % (TAU / n)) + TAU / n) % (TAU / n) - PI / n)); };
const star = (n, inner, r = 0.96) => { const p = []; for (let i = 0; i < n * 2; i++) { const a = (i * PI) / n; const q = i & 1 ? r * inner : r; p.push(sin(a) * q, -cos(a) * q); } return poly(...p); };
const flower = (n, draw, hole = 0) => (x, y) => { if (hole && hypot(x, y) < hole) return false; for (let i = 0; i < n; i++) { const [u, v] = spin(x, y, (i * TAU) / n); if (draw(u, v)) return true; } return false; };
const soft = (d, r, s) => max(0, min(1, (r - d) / s + 0.5));
/** Smooth random numbers around a circle or along a line. */
const wobble = (rnd, n) => { const a = Array.from({ length: n }, (_, i) => [rnd() * TAU, 1 / (i + 1.5)]); return (t) => a.reduce((s, [p, w], i) => s + sin(t * (i + 1) + p) * w, 0); };
const blob = (rnd, r, rough, n = 7) => { const w = wobble(rnd, n); return polar((a) => r * (1 + w(a) * rough)); };
const heart = (x, y) => { const u = x * 1.2; const v = -y * 1.2 + 0.15; return (u * u + v * v - 0.8) ** 3 - u * u * v ** 3 < 0; };
const between = (rnd, a, b) => a + (b - a) * rnd();

/** Loose grains, denser where chance(d) says so. */
const grains = (rnd, n, chance) => { const g = Array.from({ length: n * n }, () => [between(rnd, 0.2, 0.8), between(rnd, 0.2, 0.8), between(rnd, 0.3, 0.75), rnd()]); return (x, y) => { const u = ((x + 1) * n) / 2; const v = ((y + 1) * n) / 2; const c = Math.floor(u); const r = Math.floor(v); if (c < 0 || r < 0 || c >= n || r >= n) return false; const [a, b, q, k] = g[r * n + c]; return k < chance(hypot(x, y)) && hypot(u - c - a, v - r - b) < q; }; };

// id: [name, group, variants, make(random, variant) → inside(x, y)]
const S = (name, group, inside) => [name, group, 1, () => inside]; const V = (name, group, n, make) => [name, group, n, make];
const LEAF = 'Leaves and grass'; const FLOWER = 'Flowers'; const SKY = 'Sky and light'; const PAINT = 'Paint marks'; const LINE = 'Lines and hair'; const PAPER = 'Paper'; const FORM = 'Simple shapes'; const CREATURE = 'Creatures and things'; const PATTERN = 'For patterns';

export const STAMPS = {
  dot: S('Dot', FORM, (x, y) => x * x + y * y < 0.92),
  softDot: S('Soft dot', FORM, (x, y) => max(0, 1 - hypot(x, y)) ** 1.5),
  ring: S('Ring', FORM, (x, y) => { const d = hypot(x, y); return d < 0.94 && d > 0.7; }),
  square: S('Square', FORM, (x, y) => max(abs(x), abs(y)) < 0.8),
  triangle: S('Triangle', FORM, regular(3)),
  diamond: S('Diamond', FORM, (x, y) => abs(x) * 1.5 + abs(y) < 0.96),
  hexagon: S('Hexagon', FORM, regular(6)),
  bar: S('Bar', FORM, (x, y) => abs(x) < 0.16 && abs(y) < 0.94),
  plus: S('Plus', FORM, (x, y) => min(abs(x), abs(y)) < 0.2 && max(abs(x), abs(y)) < 0.9),
  heart: S('Heart', FORM, heart),
  crescent: S('Crescent', FORM, (x, y) => hypot(x, y) < 0.94 && hypot(x - 0.42, y - 0.08) > 0.8),

  petal: S('Petal', FLOWER, (x, y) => petal(x, y, 0.95, 0.5)),
  cherryPetal: V('Cherry petal', FLOWER, 3, (r) => { const b = between(r, -0.18, 0.18); const w = between(r, 0.46, 0.62); return (x, y) => { x -= b * (1 - y * y); return drop(x, y, 0.93, w, 1.6 ** -1) && !(abs(x) < 0.09 * max(0, (-0.55 - y) / 0.38)); }; }),
  blossom: S('Blossom', FLOWER, flower(5, (u, v) => petal(u, v + 0.5, 0.45, 0.33), 0.13)),
  cherry: S('Cherry blossom', FLOWER, (x, y) => { const d = hypot(x, y); if (d < 0.07) return false; for (let i = 0; i < 5; i++) { const [u, v] = spin(x, y, (i * TAU) / 5); if (abs(u) < 0.018 && v < -0.1 && v > -0.42) return false; if (hypot(u, v + 0.45) < 0.035) return false; } return flower(5, (u, v) => drop(u, v + 0.52, 0.44, 0.36, 0.7) && !(abs(u) < 0.09 * max(0, (-0.78 - v) / 0.18)))(x, y); }),
  daisy: S('Daisy', FLOWER, (x, y) => { const d = hypot(x, y); return d < 0.19 || (d > 0.25 && flower(12, (u, v) => petal(u, v + 0.58, 0.37, 0.125))(x, y)); }),
  tulip: S('Tulip', FLOWER, (x, y) => (abs(x) < 0.035 && y > 0 && y < 0.95) || (y > 0.15 && petal(...spin(x - 0.16, y - 0.55, 0.5), 0.36, 0.09)) || (y < 0.1 && y > -0.92 && abs(x) < 0.42 * sqrt(max(0, 1 - ((y + 0.32) / 0.42) ** 2)) + (y < -0.32 ? 0.0 : 0)) || (y < -0.3 && y > -0.92 && [-0.27, 0, 0.27].some((c) => abs(x - c) < 0.17 * (1 - (-0.3 - y) / 0.62)))),
  rose: S('Rose', FLOWER, (x, y) => { const d = hypot(x, y); const a = atan2(y, x); if (d > 0.86 + 0.07 * abs(sin(a * 2.5))) return false; return ((d * 4.2 + a / TAU + 10) % 1) > 0.17 + 0.05 * sin(a * 3); }),
  fiveStar: S('Star flower', FLOWER, (x, y) => hypot(x, y) > 0.1 && flower(6, (u, v) => petal(u, v + 0.52, 0.43, 0.17))(x, y)),
  dandelion: S('Dandelion', FLOWER, (x, y) => { const d = hypot(x, y); if (d < 0.1) return true; const a = atan2(y, x); const k = abs((((a / TAU) * 26 + 100) % 1) - 0.5); return d < 0.93 && (k < 0.035 / d || (d > 0.8 && k < 0.24)); }),
  bud: S('Bud', FLOWER, (x, y) => (abs(x - 0.1 * y * y) < 0.045 && y > 0.1 && y < 0.95) || petal(x, y + 0.35, 0.55, 0.32)),

  leaf: S('Leaf', LEAF, (x, y) => petal(x, y, 0.95, 0.42) && !(abs(x) < 0.022 && y > -0.75) && !(abs(abs(x) - (0.55 - ((y + 2) % 0.3) * 1.6)) < 0.03 && abs(x) < 0.34)),
  plainLeaf: V('Plain leaf', LEAF, 4, (r) => { const b = between(r, -0.35, 0.35); const w = between(r, 0.26, 0.44); return (x, y) => { const u = x - b * (1 - y * y) + b * 0.5; return drop(u, y + 0.06, 0.88, w, 1.25) || (abs(u) < 0.03 && y > 0.7 && y < 0.97); }; }),
  willow: V('Willow leaf', LEAF, 3, (r) => { const b = between(r, -0.4, 0.4); return (x, y) => petal(x - b * (1 - y * y) + b * 0.6, y, 0.96, 0.14); }),
  maple: S('Maple leaf', LEAF, (x, y) => { if (abs(x) < 0.03 && y > 0.3 && y < 0.96) return true; const X = abs(x); return poly(0, -0.95, 0.13, -0.62, 0.3, -0.7, 0.26, -0.3, 0.42, -0.42, 0.52, -0.5, 0.58, -0.36, 0.92, -0.4, 0.78, -0.1, 0.9, 0.02, 0.48, 0.32, 0.54, 0.5, 0, 0.42, -0.1, 0.42, -0.1, -0.95)(X, y); }),
  oak: S('Oak leaf', LEAF, (x, y) => { const t = (0.7 - y) / 1.6; if (abs(x) < 0.03 && y > 0.6 && y < 0.96) return true; return t > 0 && t < 1 && abs(x) < 0.1 + sin(PI * t ** 0.8) ** 0.7 * 0.36 * (0.72 + 0.42 * cos(t * TAU * 4)); }),
  ivy: S('Ivy leaf', LEAF, (x, y) => heart(x * 1.12, -(y + 0.05) * 1.02) && !(abs(x) < 0.02 && y > -0.6)),
  clover: S('Clover', LEAF, (x, y) => seg(x, y, 0, 0, 0.12, 0.95) < 0.045 || flower(3, (u, v) => heart(u * 2.1, -(v + 0.47) * 2.1))(x, y + 0.08)),
  fern: V('Fern', LEAF, 2, (r) => { const b = between(r, -0.3, 0.3); return (x, y) => { const t = (0.95 - y) / 1.9; if (t < 0 || t > 1) return false; const c = b * t * t; const u = abs(x - c); if (u < 0.022 * (1.3 - t)) return true; const k = (t * 13 - u * 1.6 + 5) % 1; const reach = 0.62 * sin(PI * min(1, t * 0.86 + 0.14)) ** 0.9; return u < reach && abs(k - 0.5) < 0.33 * sqrt(max(0, 1 - u / reach)) + 0.05; }; }),
  twig: V('Twig', LEAF, 3, (r) => { const b = between(r, -0.25, 0.25); const s = Array.from({ length: 7 }, (_, i) => [0.75 - i * 0.25, (i & 1 ? 1 : -1) * between(r, 0.7, 1.15), between(r, 0.2, 0.3)]); return (x, y) => { const c = (v) => b * (1 - v * v); if (abs(x - c(y)) < 0.02 + 0.012 * y && y > -0.8 && y < 0.95) return true; return s.some(([v, a, l]) => { const [p, q] = spin(x - c(v), y - v, a); return petal(p, q + l, l, l * 0.42); }); }; }),
  grass: S('Grass', LEAF, (x, y) => [[-0.5, -0.55], [-0.2, -0.1], [0.12, 0.2], [0.42, 0.65]].some(([foot, lean], i) => { const t = (0.95 - y) / (1.5 + (i % 2) * 0.35); return t > 0 && t < 1 && abs(x - foot - lean * t * t) < 0.1 * (1 - t); })),
  tuft: V('Grass tuft', LEAF, 4, (r) => { const b = Array.from({ length: 11 }, () => [between(r, -0.3, 0.3), between(r, -0.75, 0.75), between(r, 0.9, 1.88), between(r, 0.035, 0.07)]); return (x, y) => b.some(([f, l, h, w]) => { const t = (0.95 - y) / h; return t > 0 && t < 1 && abs(x - f - l * t * t) < w * (1 - t) ** 0.7; }); }),
  blade: V('Grass blade', LEAF, 4, (r) => { const l = between(r, -0.7, 0.7); const w = between(r, 0.06, 0.1); return (x, y) => { const t = (0.96 - y) / 1.9; return t > 0 && t < 1 && abs(x + l * 0.4 - l * t * t) < w * (1 - t) ** 0.6; }; }),
  wheat: S('Wheat', LEAF, (x, y) => (abs(x) < 0.022 && y > -0.2 && y < 0.96) || (y < 0.32 && [0.2, 0, -0.2, -0.4].some((v) => petal(...spin(abs(x) - 0.13, y - v, 0.42), 0.17, 0.09))) || petal(x, y + 0.72, 0.2, 0.09)),
  needles: V('Pine needles', LEAF, 3, (r) => { const n = Array.from({ length: 24 }, (_, i) => [0.9 - i * 0.072, (i & 1 ? 1 : -1) * between(r, 0.5, 0.85), between(r, 0.42, 0.62)]); return (x, y) => (abs(x) < 0.025 && abs(y) < 0.9) || n.some(([v, a, l]) => seg(x, y, 0, v, sin(a) * l, v - cos(a) * l) < 0.018); }),
  pine: S('Pine tree', LEAF, (x, y) => (abs(x) < 0.06 && y > 0.6 && y < 0.95) || (y > -0.95 && y < 0.72 && abs(x) < 0.08 + ((y + 0.95) * 0.32) * (0.45 + 0.75 * (((y + 0.95) * 3) % 1)))),
  mushroom: S('Mushroom', LEAF, (x, y) => (y > -0.02 && y < 0.88 && abs(x) < 0.13 + 0.1 * y * y) || (y < 0.06 && hypot(x * 1.05, (y - 0.06) * 1.05) < 0.86 && ![[-0.35, -0.3, 0.12], [0.2, -0.5, 0.14], [0.52, -0.18, 0.09], [-0.08, -0.16, 0.08]].some(([a, b, c]) => hypot(x - a, y - b) < c))),

  star: S('Star', SKY, star(5, 0.4)),
  spark: S('Sparkle', SKY, (x, y) => sqrt(abs(x)) + sqrt(abs(y)) < 0.96),
  glint: S('Glint', SKY, (x, y) => { const d = hypot(x, y); const [u, v] = spin(x, y, PI / 4); return min(1, (0.012 / (abs(x) + 0.012)) * max(0, 1 - abs(y)) ** 2 + (0.012 / (abs(y) + 0.012)) * max(0, 1 - abs(x)) ** 2 + 0.5 * (0.01 / (min(abs(u), abs(v)) + 0.01)) * max(0, 0.5 - d) + max(0, 1 - d * 4)); }),
  burst: S('Burst', SKY, star(12, 0.34)),
  bokeh: S('Light circle', SKY, (x, y) => { const d = hypot(x, y); return soft(d, 0.92, 0.05) * (0.45 + 0.55 * max(0, (d - 0.62) / 0.3) ** 2); }),
  bokeh6: S('Light hexagon', SKY, (x, y) => (regular(6, 0.94)(x, y) ? (regular(6, 0.84)(x, y) ? 0.55 : 1) : 0)),
  glow: S('Glow', SKY, (x, y) => max(0, 1 - hypot(x, y)) ** 2.6),
  snowflake: V('Snowflake', SKY, 5, (r) => { const b = Array.from({ length: 3 }, () => [between(r, 0.2, 0.8), between(r, 0.12, 0.34)]); const e = r() < 0.5; return (x, y) => { for (let i = 0; i < 6; i++) { let [u, v] = spin(x, y, (i * PI) / 3); u = abs(u); v = -v; if (v < -0.02 || v > 0.96) continue; if (u < 0.035) return true; for (const [at, l] of b) if (seg(u, v, 0, at, l * 0.82, at + l * 0.55) < 0.03 && v < 0.96) return true; if (e && abs(v + u * 0.577 - 0.3) < 0.03 && u < 0.17) return true; } return false; }; }),
  snow: V('Snow', SKY, 3, (r) => { const f = blob(r, 0.62, 0.12); return (x, y) => soft(hypot(x, y), 0.75, 0.6) * (f(x, y) ? 1 : 0.5); }),
  rain: S('Rain', SKY, (x, y) => (abs(x) < 0.05 ? max(0, 1 - abs(y)) ** 0.6 * max(0, 1 - abs(x) / 0.05) * (0.4 + 0.6 * (y + 1) / 2) : 0)),
  raindrop: S('Drop', SKY, (x, y) => (y > 0.3 ? hypot(x, y - 0.3) < 0.6 : y > -0.95 && abs(x) < 0.6 * ((y + 0.95) / 1.25) ** 1.35) && !(hypot(x + 0.24, y - 0.34) < 0.13)),
  puff: V('Cloud puff', SKY, 4, (r) => { const b = Array.from({ length: 9 }, () => [between(r, -0.5, 0.5), between(r, -0.35, 0.3), between(r, 0.24, 0.46)]); return (x, y) => { let v = 0; for (const [a, c, q] of b) v += max(0, 1 - hypot(x - a, y - c) / q) ** 1.4 * 0.8; return min(1, v); }; }),
  smoke: V('Smoke', SKY, 4, (r) => { const w = wobble(r, 5); const q = wobble(r, 6); return (x, y) => { const d = hypot(x, y); return max(0, 1 - d) ** 1.1 * (0.55 + 0.45 * sin(w(x * 3) * 3 + q(y * 3 + x) * 3)); }; }),
  flame: V('Flame', SKY, 3, (r) => { const b = between(r, -0.3, 0.3); const p = r() * TAU; return (x, y) => { const t = (0.92 - y) / 1.85; if (t < 0 || t > 1) return 0; const u = abs(x - b * t * t - 0.12 * t * sin(t * 7 + p)); const w = 0.55 * sin(PI * t ** 0.55) ** 0.9 * (1 - t * 0.35); return u < w ? 0.55 + 0.45 * min(1, (w - u) * 4) : 0; }; }),
  bolt: V('Lightning', SKY, 4, (r) => { const p = [between(r, -0.3, 0.3), -0.96]; for (let i = 1; i < 8; i++) p.push(between(r, -0.35, 0.35), -0.96 + i * 0.27); const k = 4 + 2 * Math.floor(r() * 3); const b = [p[k], p[k + 1], p[k] + between(r, 0.2, 0.5), p[k + 1] + 0.3, p[k] + between(r, 0.3, 0.7), p[k + 1] + 0.55]; return (x, y) => path(x, y, p) < 0.05 * (1 - (y + 1) * 0.32) || path(x, y, b) < 0.022; }),
  sun: S('Sun', SKY, (x, y) => { const d = hypot(x, y); const k = abs((((atan2(y, x) / TAU) * 12 + 100) % 1) - 0.5); return d < 0.46 || (d > 0.56 && d < 0.95 && k < 0.24 * (1 - (d - 0.56) / 0.42)); }),

  splat: S('Splatter', PAINT, (x, y) => hypot(x, y) < 0.42 + 0.11 * sin(atan2(y, x) * 7) + 0.07 * sin(atan2(y, x) * 4 + 1) || [[0.72, 0.3, 0.12], [-0.68, -0.45, 0.1], [0.3, -0.78, 0.08], [-0.45, 0.72, 0.13], [0.62, -0.5, 0.06]].some(([a, b, r]) => hypot(x - a, y - b) < r)),
  inkSplat: V('Ink splash', PAINT, 6, (r) => { const w = wobble(r, 8); const arms = Array.from({ length: 9 }, () => [r() * TAU, between(r, 0.5, 0.95), between(r, 0.03, 0.09)]); const dots = Array.from({ length: 12 }, () => { const a = r() * TAU; const d = between(r, 0.5, 0.92); return [cos(a) * d, sin(a) * d, between(r, 0.015, 0.06)]; }); return (x, y) => hypot(x, y) < 0.34 * (1 + 0.22 * w(atan2(y, x))) || arms.some(([a, l, q]) => { const [u, v] = spin(x, y, a); return (u > 0 && u < l && abs(v) < q * (1.15 - (u / l) * 0.75)) || hypot(u - l + q, v) < q * 0.95; }) || dots.some(([a, b, q]) => hypot(x - a, y - b) < q); }),
  drops: V('Droplets', PAINT, 5, (r) => { const d = Array.from({ length: 16 }, () => { const a = r() * TAU; const q = sqrt(r()) * 0.85; return [cos(a) * q, sin(a) * q, 0.02 + 0.13 * r() ** 3]; }); return (x, y) => d.some(([a, b, q]) => hypot(x - a, y - b) < q); }),
  specks: V('Specks', PAINT, 5, (r) => { const d = Array.from({ length: 34 }, () => [between(r, -0.9, 0.9), between(r, -0.9, 0.9), between(r, 0.012, 0.045)]); return (x, y) => hypot(x, y) < 0.95 && d.some(([a, b, q]) => hypot(x - a, y - b) < q); }),
  chalkMark: V('Chalk chunk', PAINT, 5, (r) => { const f = blob(r, 0.72, 0.16, 9); const g = grains(r, 34, (d) => 0.97 - 0.5 * d ** 3); return (x, y) => f(x, y) && g(x, y); }),
  grit: V('Grit', PAINT, 5, (r) => { const g = grains(r, 26, (d) => 0.42 - 0.3 * d); return (x, y) => hypot(x, y) < 0.95 && g(x, y); }),
  spongeMark: V('Sponge print', PAINT, 4, (r) => { const f = blob(r, 0.78, 0.13, 8); const h = Array.from({ length: 42 }, () => [between(r, -0.85, 0.85), between(r, -0.85, 0.85), 0.03 + 0.15 * r() ** 2]); return (x, y) => f(x, y) && !h.some(([a, b, q]) => hypot(x - a, y - b) < q); }),
  dab: V('Brush dab', PAINT, 5, (r) => { const h = Array.from({ length: 26 }, () => [between(r, 0.55, 1), r() < 0.14 ? 0 : between(r, 0.5, 1), between(r, 0.6, 1)]); return (x, y) => { const i = Math.floor((x / 0.55 + 1) * 13); if (i < 0 || i > 25) return 0; const [a, v, b] = h[i]; return y < 0.94 * a * sqrt(1 - (x / 0.6) ** 2 * 0.5) && y > -0.94 * b ? v * (0.45 + 0.55 * min(1, (y + 0.94 * b) * 1.4)) : 0; }; }),
  scrape: V('Palette knife', PAINT, 4, (r) => { const h = Array.from({ length: 40 }, () => [between(r, -1, -0.45), between(r, 0.6, 1), r() < 0.2 ? 0.25 : 1]); return (x, y) => { const i = Math.floor((x / 0.8 + 1) * 20); if (i < 0 || i > 39) return 0; const [a, b, v] = h[i]; return y > a * 0.92 && y < b * 0.92 ? v : 0; }; }),
  bubble: S('Bubble', PAINT, (x, y) => { const d = hypot(x, y); return (d < 0.94 && d > 0.82) || hypot(x + 0.38, y + 0.38) < 0.13; }),
  rock: V('Rock', PAINT, 5, (r) => { const n = 7; const p = []; for (let i = 0; i < n; i++) { const a = ((i + between(r, -0.3, 0.3)) * TAU) / n; const q = between(r, 0.68, 0.95); p.push(cos(a) * q, sin(a) * q * 0.85); } const f = poly(...p); const c = [between(r, -0.2, 0.2), between(r, -0.35, 0)]; return (x, y) => (f(x, y) ? (seg(x, y, c[0], c[1], p[4], p[5]) < 0.025 || seg(x, y, c[0], c[1], p[8], p[9]) < 0.025 ? 0.35 : 1) : 0); }),
  crack: V('Crack', PAINT, 5, (r) => { const arms = Array.from({ length: 4 }, (_, i) => { const p = [0, 0]; const way = ((i + between(r, -0.3, 0.3)) * TAU) / 4; for (let k = 0; k < 5; k++) { const a = way + between(r, -0.75, 0.75); p.push(p.at(-2) + cos(a) * 0.19, p.at(-2) + sin(a) * 0.19); } return p; }); return (x, y) => arms.some((p) => path(x, y, p) < 0.04 * (1.1 - hypot(x, y))); }),

  hair: V('Hair', LINE, 5, (r) => { const b = between(r, -0.5, 0.5); return (x, y) => abs(x - b * (1 - y * y) + b * 0.5) < 0.028 * (1 - y * y * 0.96); }),
  fur: V('Fur', LINE, 5, (r) => { const h = Array.from({ length: 14 }, () => [between(r, -0.5, 0.5), between(r, -0.35, 0.35), between(r, 1.1, 1.85), between(r, 0.02, 0.045)]); return (x, y) => h.some(([f, l, len, w]) => { const t = (0.94 - y) / len; return t > 0 && t < 1 && abs(x - f - l * t * t) < w * sin(PI * min(1, t * 0.8 + 0.2)); }); }),
  scratch: V('Scratches', LINE, 5, (r) => { const l = Array.from({ length: 6 }, () => { const x = between(r, -0.6, 0.6); return [x, between(r, -0.95, -0.2), x + between(r, -0.18, 0.18), between(r, 0.2, 0.95), between(r, 0.01, 0.028)]; }); return (x, y) => l.some(([a, b, c, d, w]) => seg(x, y, a, b, c, d) < w); }),
  hatching: V('Hatching', LINE, 3, (r) => { const l = Array.from({ length: 7 }, (_, i) => [-0.78 + i * 0.26, between(r, 0.6, 0.92), between(r, 0.6, 0.92)]); return (x, y) => l.some(([a, t, b]) => abs(x - a - y * 0.12) < 0.03 && y > -t && y < b); }),
  crossMark: S('Cross-hatching', LINE, (x, y) => hypot(x, y) < 0.93 && [x + y, x - y].some((v) => abs((((v / 0.36) % 1) + 1) % 1 - 0.5) < 0.09)),
  squiggle: V('Squiggle', LINE, 4, (r) => { const p = r() * TAU; const n = between(r, 5, 9); return (x, y) => abs(y) < 0.92 && abs(x - 0.36 * sin(y * n + p)) < 0.09; }),
  curl: S('Curl', LINE, (x, y) => { const d = hypot(x, y); const t = atan2(y, x) / TAU; const k = (d * 2.6 - t + 10) % 1; return d < 0.95 && d > 0.05 && abs(k - 0.5) < 0.13; }),
  wavelet: S('Wavelet', LINE, (x, y) => abs(x) < 0.94 && abs(y - 0.2 * cos(x * PI * 1.06)) < 0.1 * cos((x * PI) / 2) ** 0.6),
  rays: S('Speed lines', LINE, (x, y) => { const d = hypot(x, y); const k = (((atan2(y, x) / TAU) * 20 + 100) % 1); return d > 0.3 && d < 0.96 && abs(k - 0.5) < 0.2 * (d - 0.3); }),

  scrap: S('Paper scrap', PAPER, polar((a) => 0.74 + 0.1 * sin(a * 3 + 1) + 0.06 * sin(a * 5) + 0.035 * sin(a * 13) + 0.03 * sin(a * 23 + 2))),
  tornPiece: V('Torn piece', PAPER, 6, (r) => { const n = 5; const p = []; for (let i = 0; i < n; i++) { const a = ((i + between(r, -0.3, 0.3)) * TAU) / n; const q = between(r, 0.66, 0.92); p.push(cos(a) * q, sin(a) * q); } const f = poly(...p); const w = wobble(r, 26); return (x, y) => { const k = 1 + 0.018 * w(atan2(y, x) * 2) * 3; return f(x * k, y * k); }; }),
  strip: V('Torn strip', PAPER, 4, (r) => { const a = wobble(r, 12); const b = wobble(r, 12); return (x, y) => x > -0.3 + a(y * 5) * 0.045 && x < 0.3 + b(y * 5) * 0.045 && abs(y) < 0.93 + a(x * 9) * 0.02; }),
  tape: S('Tape', PAPER, (x, y) => (abs(x) < 0.28 && abs(y) < 0.86 + 0.07 * abs(((x / 0.14 + 10) % 1) * 2 - 1) ? 0.6 : 0)),
  confetti: V('Confetti', PAPER, 5, (r, k) => [(x, y) => abs(x) < 0.32 && abs(y) < 0.8, (x, y) => hypot(x, y) < 0.7, (x, y) => abs(x - 0.25 * sin(y * 5)) < 0.13 && abs(y) < 0.92, regular(3, 0.85), star(5, 0.45, 0.9)][k]),
  postage: S('Postage stamp', PAPER, (x, y) => { const X = abs(x); const Y = abs(y); if (X > 0.7 || Y > 0.88) return false; const h = 0.176; const near = (v) => abs((((v / h) % 1) + 1) % 1 - 0.5) * h; return hypot(X - 0.7, near(y)) > 0.055 && hypot(Y - 0.88, near(x + 0.088)) > 0.055; }),
  label: S('Tag', PAPER, (x, y) => abs(x) < 0.45 && y < 0.92 && y > -0.92 + max(0, abs(x) - 0.18) * 1.1 && hypot(x, y + 0.68) > 0.09),
  triangleCut: V('Cut triangles', PAPER, 4, (r) => { const p = []; for (let i = 0; i < 3; i++) { const a = ((i + between(r, -0.35, 0.35)) * TAU) / 3; const q = between(r, 0.6, 0.95); p.push(cos(a) * q, sin(a) * q); } return poly(...p); }),

  butterfly: S('Butterfly', CREATURE, (x, y) => { const X = abs(x); return (X < 0.045 && y > -0.42 && y < 0.5) || seg(X, y, 0, -0.4, 0.2, -0.78) < 0.02 || petal(...spin(X - 0.45, y + 0.3, 0.95), 0.52, 0.33) || petal(...spin(X - 0.34, y - 0.36, 2.35), 0.42, 0.27); }),
  bird: V('Bird', CREATURE, 3, (r) => { const l = between(r, 0.35, 0.8); return (x, y) => { const X = abs(x); const t = X / 0.95; return t < 1 && abs(y - 0.2 + l * sin(PI * t ** 0.8) * 0.75 - 0.12 * t) < 0.1 * (1 - t) + 0.012; }; }),
  fish: S('Fish', CREATURE, (x, y) => !(hypot(x, y + 0.55) < 0.05) && ((y < 0.5 && petal(x, y + 0.2, 0.74, 0.36)) || (y > 0.36 && y < 0.92 && abs(x) < (y - 0.3) * 0.62 && abs(x) > (y - 0.62) * 0.55))),
  feather: V('Feather', CREATURE, 3, (r) => { const b = between(r, -0.25, 0.25); const cuts = Array.from({ length: 5 }, () => [between(r, -0.6, 0.5), r() < 0.5 ? -1 : 1]); return (x, y) => { const u = x - b * (1 - y * y); if (abs(u) < 0.02 && y > -0.8 && y < 0.97) return true; if (y > 0.62) return false; const q = y - abs(u) * 0.9; return drop(u, y + 0.15, 0.8, 0.3, 1.2) && abs(((q * 24) % 1 + 1) % 1 - 0.5) > 0.09 && !cuts.some(([v, s]) => u * s > 0.04 && abs(q - v) < 0.035); }; }),
  paw: S('Paw print', CREATURE, (x, y) => (hypot(x * 1.1, (y - 0.38) * 1.35) < 0.5 && !(y > 0.62 && abs(x) < 0.1)) || [[-0.68, -0.05, 0.4], [-0.27, -0.55, 0.12], [0.27, -0.55, -0.12], [0.68, -0.05, -0.4]].some(([a, b, t]) => { const [u, v] = spin(x - a, y - b, -t); return hypot(u / 0.18, v / 0.27) < 1; })),
  footprint: S('Shoe print', CREATURE, (x, y) => { const w = y < 0.1 ? 0.36 * sqrt(max(0, 1 - ((y + 0.35) / 0.6) ** 2)) : y > 0.4 ? 0.27 * sqrt(max(0, 1 - ((y - 0.62) / 0.31) ** 2)) : 0; return abs(x) < w && (((y * 9) % 1) + 1) % 1 > 0.25; }),
  shell: S('Shell', CREATURE, (x, y) => { const d = hypot(x, y - 0.75); const a = atan2(x, 0.75 - y); return (abs(x) < 0.22 && y > 0.62 && y < 0.9) || (abs(a) < 0.95 && d < 1.55 + 0.06 * cos(a * 20) && d > 0.1 && abs((((a / 0.31) + 10.5) % 1) - 0.5) > 0.07); }),
  bone: S('Bone', CREATURE, (x, y) => (abs(x) < 0.13 && abs(y) < 0.7) || hypot(abs(x) - 0.19, abs(y) - 0.72) < 0.22),
  note: S('Music note', CREATURE, (x, y) => { const [u, v] = spin(x + 0.22, y - 0.62, -0.4); return hypot(u / 0.34, v / 0.25) < 1 || (abs(x - 0.07) < 0.05 && y > -0.92 && y < 0.6) || (x > 0.05 && y > -0.92 && abs(y + 0.62 - (x - 0.05) * 0.9) < 0.26 * (1 - (x - 0.05) / 0.6) && x < 0.6); }),
  eye: S('Eye', CREATURE, (x, y) => { const lid = 0.52 * cos((x * PI) / 1.92) ** 0.9; const d = hypot(x, y); return abs(x) < 0.95 && abs(y) < lid && (abs(y) > lid - 0.07 || (d < 0.4 && d > 0.31) || (d < 0.2 && hypot(x + 0.07, y + 0.07) > 0.06)); }),
  gem: S('Gem', CREATURE, (x, y) => { const X = abs(x); if (!poly(0, 0.9, 0.9, -0.2, 0.5, -0.72, -0.1, -0.72, -0.1, 0.9)(X, y)) return false; return !(abs(y + 0.2) < 0.025 || seg(X, y, 0.34, -0.2, 0, 0.88) < 0.022 || seg(X, y, 0.34, -0.2, 0.5, -0.7) < 0.022 || seg(X, y, 0.34, -0.2, 0, -0.7) < 0.022); }),
  skull: S('Skull', CREATURE, (x, y) => { const X = abs(x); return (hypot(x * 1.12, (y + 0.2) * 1.2) < 0.82 || (X < 0.42 && y > 0.2 && y < 0.88 && !(y > 0.62 && abs(((x / 0.21 + 10.5) % 1) - 0.5) < 0.1))) && hypot(X - 0.33, y + 0.08) > 0.21 && !(y > 0.14 && y < 0.38 && X < (y - 0.1) * 0.42); }),

  chain: S('Chain link', PATTERN, (x, y) => { const e = hypot(x, max(0, abs(y) - 0.44)); return e < 0.5 && e > 0.28; }),
  stitch: S('Stitch', PATTERN, (x, y) => hypot(x, max(0, abs(y) - 0.76)) < 0.16),
  crossStitch: S('Cross stitch', PATTERN, (x, y) => min(seg(x, y, -0.68, -0.68, 0.68, 0.68), seg(x, y, 0.68, -0.68, -0.68, 0.68)) < 0.15),
  chevron: S('Chevron', PATTERN, (x, y) => abs(x) < 0.92 && abs(y + 0.45 - abs(x) * 0.85) < 0.26),
  arrow: S('Arrow', PATTERN, (x, y) => (abs(x) < 0.13 && y > -0.3 && y < 0.92) || (y > -0.94 && y < -0.15 && abs(x) < (y + 0.94) * 0.72)),
  rope: S('Rope strand', PATTERN, (x, y) => { const [u, v] = spin(x, y, -0.62); return (hypot(u / 0.34, v / 0.86) < 1 ? (hypot(u / 0.26, v / 0.76) < 1 ? 1 : 0.35) : 0); }),
  lace: S('Lace', PATTERN, (x, y) => { const d = hypot(x, y); const a = atan2(y, x); if (d > 0.84 + 0.1 * abs(cos(a * 4))) return false; for (let i = 0; i < 8; i++) { const t = (i + 0.5) * PI / 4; if (hypot(x - cos(t) * 0.64, y - sin(t) * 0.64) < 0.12) return false; } return !(d > 0.24 && d < 0.44 && abs((((a / TAU) * 8 + 10) % 1) - 0.5) > 0.14); }),
  scale: S('Scale', PATTERN, (x, y) => { const d = hypot(x, y + 0.1); const f = d < 0.92 && y > -0.1; const g = y <= -0.1 && y > -0.75 && abs(x) < 0.92; return f || g ? (f && d > 0.78 ? 0.4 : 1) : 0; }),
  brick: V('Brick', PATTERN, 4, (r) => { const w = wobble(r, 9); return (x, y) => abs(x) < 0.9 + 0.03 * w(y * 4) && abs(y) < 0.42 + 0.03 * w(x * 4 + 2); }),
  tread: S('Tire tread', PATTERN, (x, y) => (abs(x) > 0.12 && abs(x) < 0.92 && abs((((y + abs(x) * 0.6) / 0.5 + 10) % 1) - 0.5) < 0.27) || (abs(x) < 0.07 && abs(y) < 0.9)),
  barb: S('Barbed wire', PATTERN, (x, y) => (abs(x) < 0.06 && abs(y) < 0.98) || seg(x, y, -0.6, -0.42, 0.6, 0.42) < 0.05 || seg(x, y, 0.6, -0.36, -0.6, 0.36) < 0.05 || (hypot(x, y) < 0.17)),
  greek: S('Greek key', PATTERN, (x, y) => path(x, y, [-0.9, 0.7, -0.6, 0.7, -0.6, -0.7, 0.6, -0.7, 0.6, 0.35, -0.12, 0.35, -0.12, -0.2, 0.2, -0.2]) < 0.1 || path(x, y, [0.6, 0.7, 0.9, 0.7]) < 0.1 || path(x, y, [-0.6, 0.7, 0.9, 0.7]) < 0.1),
  spiral: S('Vine curl', PATTERN, (x, y) => { const d = hypot(x - 0.5, y); const t = atan2(y, x - 0.5) / TAU; return (d < 0.47 && abs(((d * 4.2 - t + 10) % 1) - 0.5) < 0.16) || (abs(x) < 0.06 && abs(y) < 0.99) || petal(...spin(x + 0.22, y + 0.35, -0.95), 0.26, 0.12); }),
  gear: S('Gear', PATTERN, (x, y) => { const d = hypot(x, y); const k = (((atan2(y, x) / TAU) * 10 + 100) % 1); return d > 0.26 && d < (abs(k - 0.5) < 0.25 ? 0.94 : 0.72); }),
  mandala: S('Mandala', PATTERN, (x, y) => { const d = hypot(x, y); return d < 0.12 || (d > 0.18 && d < 0.23) || flower(8, (u, v) => (petal(u, v + 0.44, 0.2, 0.1) || (petal(u, v + 0.68, 0.27, 0.2) && !petal(u, v + 0.66, 0.19, 0.12))))(x, y); })
};

/** One variant as SIZE × SIZE bytes. */
export function drawStamp(id, k = 0, SIZE = 192) {
  const inside = STAMPS[id][3](makeRandom(1000 + k * 77 + id.length * 13), k); const out = new Uint8Array(SIZE * SIZE); const S2 = 2;
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    let n = 0; for (let j = 0; j < S2; j++) for (let i = 0; i < S2; i++) n += +inside(((x + (i + 0.5) / S2) / SIZE) * 2 - 1, ((y + (j + 0.5) / S2) / SIZE) * 2 - 1);
    out[y * SIZE + x] = (n * 255) / (S2 * S2);
  }
  return { size: SIZE, data: out };
}
