/* Outline of the real brush tip, for the cursor. Paths are in tip units: −1…1 is the brush's
 * radius, so the same path serves any zoom, size, turn or tilt. No DOM in this file.
 */
import { getBlot, getStamp, getHairs } from './shapes.js';
import { MESS } from './brush.js';

export const CIRCLE = 'M1 0A1 1 0 1 1 -1 0A1 1 0 1 1 1 0Z';

/** Contour of value(col, row) = level over an n × n grid (marching squares), scaled to −span…span. */
export function trace(n, value, level, span = 1) {
  const at = (x, y) => (x < 0 || y < 0 || x >= n || y >= n ? 0 : value(x, y)); let d = '';
  const px = (v) => ((((v + 0.5) / n) * 2 - 1) * span).toFixed(3); const cut = (a, b) => (level - a) / (b - a);
  for (let y = -1; y < n; y++) for (let x = -1; x < n; x++) {
    const a = at(x, y); const b = at(x + 1, y); const c = at(x + 1, y + 1); const e = at(x, y + 1);
    const k = (a >= level ? 1 : 0) | (b >= level ? 2 : 0) | (c >= level ? 4 : 0) | (e >= level ? 8 : 0); if (!k || k === 15) continue;
    const top = () => `${px(x + cut(a, b))} ${px(y)}`; const right = () => `${px(x + 1)} ${px(y + cut(b, c))}`; const low = () => `${px(x + cut(e, c))} ${px(y + 1)}`; const left = () => `${px(x)} ${px(y + cut(a, e))}`;
    const go = (p, q) => { d += `M${p()}L${q()}`; };
    if (k === 1 || k === 14) go(left, top); else if (k === 2 || k === 13) go(top, right); else if (k === 4 || k === 11) go(right, low); else if (k === 8 || k === 7) go(low, left);
    else if (k === 3 || k === 12) go(left, right); else if (k === 6 || k === 9) go(top, low); else if (k === 5) { go(left, low); go(top, right); } else { go(left, top); go(right, low); }
  }
  return d;
}

const made = new Map();
function keep(key, make) {
  let d = made.get(key); if (d !== undefined) return d;
  d = make() || CIRCLE; if (made.size > 60) made.delete(made.keys().next().value); made.set(key, d); return d;
}

/** Path of a brush's tip when its radius is r canvas px. */
export function tipPath(brush, r) {
  if (brush.kind === 'scatter') {
    const id = brush.scatter?.stamp || 'petal'; const list = getStamp(id); const s = list.find((l) => l.size <= 96) || list.at(-1);
    return keep(`stamp${id}`, () => trace(s.size, (x, y) => s.data[y * s.size + x], 100));
  }
  const { shape } = brush; if (!shape?.type || ['smudge', 'blur', 'liquify'].includes(brush.kind)) return CIRCLE;
  const step = Math.round(Math.log2(Math.max(1, r)) * 8); r = 2 ** (step / 8); const mess = (shape.amount ?? 50) / 100; const n = 72; const unit = (v) => ((v + 0.5) / n) * 2 - 1;
  if (shape.type === 'blot') {
    const map = getBlot(shape.id); if (!map || mess < 0.02) return CIRCLE; const m = Math.sqrt(map.length); const S = 1.5;
    // Same formula the brush uses. The pattern belongs to the canvas, so this shows one typical spot
    return keep(`blot${shape.id}${mess}/${step}`, () => trace(n, (x, y) => { const u = unit(x) * S; const v = unit(y) * S; const g = map[(Math.floor(v * r + 128) & (m - 1)) * m + (Math.floor(u * r + 128) & (m - 1))] / 255; return 1 + (1 + mess * (MESS.out - MESS.eat * g) - Math.hypot(u, v)) * 6; }, 1, S));
  }
  const { list: h } = getHairs(shape);
  return keep(`${shape.type}${shape.id}${h.length}/${Math.min(step, 60)}`, () => { const hr = Math.max(0.5 / r, 0.8 / Math.sqrt(h.length / 3)); const span = Math.max(0, 1 - hr); return trace(n, (x, y) => { const u = unit(x); const v = unit(y); let best = 9; for (let i = 0; i < h.length; i += 3) best = Math.min(best, Math.hypot(u - h[i] * span, v - h[i + 1] * span)); return hr - best + 1; }, 1); });
}
