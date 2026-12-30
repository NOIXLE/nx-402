/* The shelf where brushes find their textures, messy edges, stamps and hairs: ours (drawn in
 * textures.js and stamps.js when first needed) and the images the user adds.
 * Greyscale, 0–255. No DOM and no app state in this file.
 */
import { TEX, TEXTURES, BLOTS, makeRandom } from './textures.js';
import { STAMPS, drawStamp } from './stamps.js';

export { TEX, makeRandom };

// --- Hairs: where each one sits in a disc of radius 1, as [x, y, strength, …] -----------------
const TAU = Math.PI * 2; const put = (o, x, y, w) => { const d = Math.hypot(x, y); if (d > 1) { x /= d; y /= d; } o.push(x, y, w); };
const each = (n, fn) => (rnd) => { const o = []; for (let i = 0; i < n; i++) { const [x, y, w = 0.35 + rnd() * 0.65] = fn(i, (i + 0.5) / n, rnd); put(o, x, y, w); } return o; };
const near = (rnd, s) => (rnd() - 0.5) * s; const tufts = (list, spread) => (i, t, r) => { const [x, y] = list[i % list.length]; return [x + near(r, spread), y + near(r, spread)]; };
// id: [name, turns with the stroke, make(count) → (random) → list]
const HAIRS = {
  '': ['Bristle', false, (n) => each(n, (i, t, r) => { const a = i * 2.39996; const d = Math.sqrt(t); return [Math.cos(a) * d + near(r, 0.12), Math.sin(a) * d + near(r, 0.12)]; })],
  pointy: ['Pointed', false, (n) => each(n, (i, t, r) => { const a = i * 2.39996; const d = t ** 1.5; return [Math.cos(a) * d, Math.sin(a) * d, 0.4 + 0.6 * (1 - d)]; })],
  hollow: ['Hollow', false, (n) => each(n, (i, t, r) => { const a = i * 2.39996; const d = 0.74 + r() * 0.26; return [Math.cos(a) * d, Math.sin(a) * d]; })],
  rough: ['Rough round', false, (n) => each(n, tufts([[0, 0], [0.62, 0.2], [-0.5, 0.5], [0.1, -0.72], [-0.68, -0.32], [0.45, 0.72], [0.62, -0.5]], 0.3))],
  uneven: ['Uneven', false, (n) => each(n, (i, t, r) => { const a = r() * TAU; const d = r() ** 0.4; return [Math.cos(a) * d, Math.sin(a) * d, 0.15 + 0.85 * r() ** 2]; })],
  soft: ['Soft mop', false, (n) => each(n, (i, t, r) => { const a = i * 2.39996; const d = Math.sqrt(t); return [Math.cos(a) * d, Math.sin(a) * d, 0.9 - 0.75 * d]; })],
  wide: ['Wide flat', true, (n) => each(n, (i, t, r) => [t * 2 - 1, near(r, 0.06), 0.55 + r() * 0.45])],
  double: ['Double row', true, (n) => each(n, (i, t, r) => [t * 2 - 1, (i & 1 ? 0.16 : -0.16) + near(r, 0.08)])],
  roughFlat: ['Rough flat', true, (n) => each(n, (i, t, r) => [t * 2 - 1 + near(r, 0.1), near(r, 0.34), 0.2 + 0.8 * r() ** 1.5])],
  fan: ['Fan', true, (n) => each(n, (i, t, r) => { const a = (t - 0.5) * 2.2; return [Math.sin(a) * 0.98, 0.55 - Math.cos(a) * 0.85 + near(r, 0.06), 0.3 + r() * 0.7]; })],
  filbert: ['Filbert', true, (n) => each(n, (i, t, r) => { const a = i * 2.39996; const d = Math.sqrt(t); return [Math.cos(a) * d, Math.sin(a) * d * 0.34]; })],
  angled: ['Angled', true, (n) => each(n, (i, t, r) => { const x = t * 2 - 1; return [x * 0.9, x * 0.42 + near(r, 0.1), 0.4 + 0.6 * t]; })],
  comb: ['Comb', true, (n) => { const m = Math.max(3, Math.round(n / 4)); return each(m, (i, t) => [m > 1 ? (i / (m - 1)) * 1.9 - 0.95 : 0, 0, 1]); }],
  tufts: ['Three tufts', true, (n) => each(n, tufts([[-0.8, 0], [0, 0.05], [0.8, 0]], 0.26))],
  claw: ['Claw', true, () => each(4, (i) => [[-0.85, 0.2, 0.7], [-0.3, -0.08, 1], [0.3, -0.08, 1], [0.85, 0.2, 0.7]][i])],
  stringy: ['Stringy', true, (n) => each(n, (i, t, r) => { const x = t * 2 - 1; return [x, 0.32 * Math.sin(x * 9) + near(r, 0.05), 0.25 + r() * 0.75]; })],
  split: ['Split', true, (n) => each(n, (i, t, r) => { const x = t * 2 - 1; return [Math.sign(x || 1) * (0.32 + Math.abs(x) * 0.66), near(r, 0.2)]; })],
  half: ['Half round', true, (n) => each(n, (i, t) => { const a = Math.PI * t; return [Math.cos(a) * 0.95, Math.sin(a) * 0.95 - 0.35, 0.8]; })],
  cross: ['Cross', false, (n) => each(n, (i, t) => { const v = t * 2 - 1; return i & 1 ? [v * 0.7, v * 0.7, 0.9] : [v * 0.7, -v * 0.7, 0.9]; })],
  arrowhead: ['Arrowhead', true, (n) => each(n, (i, t) => { const x = t * 2 - 1; return [x * 0.85, Math.abs(x) * 0.8 - 0.4, 0.9]; })],
  starry: ['Star', false, (n) => each(n, (i, t) => { const a = ((i % 5) * TAU) / 5 - Math.PI / 2; const d = 0.15 + 0.85 * t; return [Math.cos(a) * d, Math.sin(a) * d, 1.05 - d * 0.6]; })],
  spiral: ['Spiral', false, (n) => each(n, (i, t) => { const a = t * TAU * 2.4; return [Math.cos(a) * t, Math.sin(a) * t, 0.8]; })]
};
const flatHairs = (count) => { const rnd = makeRandom(97 + count); const o = []; for (let i = 0; i < count; i++) o.push(((i + 0.5 + (rnd() - 0.5) * 0.7) / count) * 2 - 1, (rnd() - 0.5) * 0.22, 0.35 + rnd() * 0.65); return o; };

// --- The shelf ------------------------------------------------------------------
const own = { texture: new Map(), blot: new Map(), stamp: new Map(), hairs: new Map() };
const made = new Map(); const YOURS = 'Yours';

/** Adds the user's own image. data: square greyscale bytes; for hairs, a list like the ones above. */
export function registerAsset(type, id, name, size, data) { own[type].set(id, { name, size, data }); forget(type, id); }
export function removeAsset(type, id) { own[type].delete(id); forget(type, id); }
const forget = (type, id) => { for (const k of made.keys()) if (k === `${type}:${id}` || k.startsWith(`${type}:${id}:`)) made.delete(k); };

/** [[id, name, group], …] for the menus, the user's own last. */
export function listAssets(type) {
  const base = type === 'hairs' ? Object.entries(HAIRS).map(([id, [name, turns]]) => [id, name, turns ? 'Flat' : 'Round']) : Object.entries({ texture: TEXTURES, blot: BLOTS, stamp: STAMPS }[type]).map(([id, [name, group]]) => [id, name, group]);
  return [...base, ...[...own[type]].map(([id, a]) => [id, a.name, YOURS])];
}
export const isOwn = (type, id) => own[type].has(id);

function build(key, create) { if (!made.has(key)) made.set(key, create()); return made.get(key); }
/** Square bytes whose side is a power of two (TEX for ours), or null. */
export const getTexture = (id) => own.texture.get(id)?.data || (TEXTURES[id] ? build(`texture:${id}`, TEXTURES[id][2]) : null);
export const getBlot = (id) => own.blot.get(id)?.data || (BLOTS[id] ? build(`blot:${id}`, BLOTS[id][2]) : null);
/** Darkest and lightest tone of a blot map: how far the edge can go out and in. */
export const blotRange = (id) => build(`blot:${id}:range`, () => { let a = 255; let b = 0; for (const v of getBlot(id)) { if (v < a) a = v; if (v > b) b = v; } return [a / 255, b / 255]; });

export const variants = (id) => (own.stamp.has(id) ? 1 : STAMPS[id]?.[2] || 1);
export const hasStamp = (id, k = 0) => made.has(`stamp:${id}:${k}`);
/** Stamp as a list of halving sizes, so small stamps stay smooth and cheap. small: only for pictures, much quicker to draw. */
export function getStamp(id, k = 0, small = false) {
  if (!own.stamp.has(id) && !STAMPS[id]) id = 'dot';
  return build(`stamp:${id}:${k}${small ? 's' : ''}`, () => {
    const list = [own.stamp.get(id) || drawStamp(id, k, small ? 48 : 192)];
    while (list.at(-1).size > 4) {
      const { size, data } = list.at(-1); const n = size >> 1; const d = new Uint8Array(n * n);
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const i = (y * 2) * size + x * 2; d[y * n + x] = (data[i] + data[i + 1] + data[i + size] + data[i + size + 1] + 2) >> 2; }
      list.push({ size: n, data: d });
    }
    return list;
  });
}

/** Hairs of a brush shape {type: 'bristle' | 'flat', id, amount, turn}: { list, turns } */
export function getHairs({ type, id = '', amount = 50, turn }) {
  const count = Math.max(3, Math.round(3 + (amount / 100) * 40)); const mine = own.hairs.get(id); const kind = HAIRS[id] || HAIRS[''];
  const list = build(`hairs:${type}${id}:${mine ? '' : count}`, () => Float32Array.from(type === 'flat' ? flatHairs(count) : mine ? mine.data : kind[2](count)(makeRandom(97 + count))));
  return { list, turns: turn ?? (type === 'flat' || (!mine && kind[1])) };
}

/** Finds hairs in a picture: every dark spot is one. A solid drawing is filled with hairs instead. */
export function hairsFrom(data, size, most = 63) {
  const dark = Uint8Array.from(data, (v) => (v < 128 ? 1 : 0)); const found = []; const stack = []; let area = 0;
  for (let i = 0; i < dark.length; i++) {
    if (dark[i] !== 1) continue; let sx = 0; let sy = 0; let n = 0; stack.push(i); dark[i] = 2;
    while (stack.length) { const p = stack.pop(); const x = p % size; const y = (p - x) / size; sx += x; sy += y; n++; for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) { const a = x + u; const b = y + v; if (a >= 0 && b >= 0 && a < size && b < size && dark[b * size + a] === 1) { dark[b * size + a] = 2; stack.push(b * size + a); } } }
    found.push([sx / n, sy / n]); area += n;
  }
  if (!area) return null; const unit = (v) => ((v + 0.5) / size) * 2 - 1; let pick = found;
  if (found.length > most || area / found.length > (size / 14) ** 2) {
    // Too many or too big: spread hairs evenly over what is dark, farthest point first
    const all = []; for (let i = 0; i < dark.length; i++) if (dark[i]) all.push([i % size, Math.floor(i / size)]);
    const dist = new Float32Array(all.length).fill(1e9); pick = []; let next = 0; const n = Math.min(most, all.length);
    while (pick.length < n) { const q = all[next]; pick.push(q); let far = -1; for (let i = 0; i < all.length; i++) { const d = (all[i][0] - q[0]) ** 2 + (all[i][1] - q[1]) ** 2; if (d < dist[i]) dist[i] = d; if (dist[i] > far) { far = dist[i]; next = i; } } if (far <= 0) break; }
  }
  const o = []; for (const [x, y] of pick) put(o, unit(x), unit(y), 0.9); return o;
}
