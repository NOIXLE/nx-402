/* Symmetry and rulers. They only transform or snap stroke points: any brush works with them.
 * No DOM and no app state in this file. Coordinates are canvas px, angles are degrees.
 */
export const SYMMETRY = { on: false, x: 0, y: 0, angle: 0, sectors: 1, mirror: true };
export const RULERS = [['none', 'No ruler'], ['line', 'Parallel lines'], ['ellipse', 'Concentric ellipses'], ['radial', 'Radial lines'], ['persp1', 'Perspective, 1 point'], ['persp2', 'Perspective, 2 points'], ['persp3', 'Perspective, 3 points']];
export const RULER = { type: 'none', on: true, x: 0, y: 0, angle: 0, ratio: 100, points: [] };

/** What strokes follow when there is no ruler in use. */
const NONE = Object.freeze({ ...RULER, on: false });
export const rulerName = (type) => RULERS.find((r) => r[0] === type)?.[1] || 'Ruler';
/** The ruler in use. A painting can keep several: g.rulers, with g.rulerId telling which one strokes follow. */
export const rulerOf = (g) => g.rulers.find((r) => r.id === g.rulerId) || NONE;
/** What can show behind the painting: [type, name]. */
export const BACKS = [['checker', 'Light squares'], ['checkerDark', 'Dark squares'], ['white', 'White'], ['black', 'Black'], ['gray', 'Gray'], ['color', 'A color']];

/** Brings the guides of older paintings, with a single ruler, up to date. */
export function upgradeGuides(g) {
  if (!g.rulers) {
    const { ruler } = g; delete g.ruler; g.rulers = ruler && ruler.type !== 'none' ? [{ ...ruler, id: 1, name: rulerName(ruler.type), visible: true }] : []; g.rulerId = g.rulers.length ? 1 : 0;
  }
  if (!Array.isArray(g.measures)) g.measures = [];
  if (g.measureId == null) g.measureId = Math.max(0, ...g.measures.map((m) => m.id || 0));
  if (g.measureScale === undefined) g.measureScale = null;
  return g;
}
/** Moves a measurement line by (dx, dy). */
export function moveMeasure(m, dx, dy) { return { ...m, x1: m.x1 + dx, y1: m.y1 + dy, x2: m.x2 + dx, y2: m.y2 + dy }; }
/** Adds a ruler and puts it in use. */
export function addRuler(g, type, w, h) {
  const id = Math.max(0, ...g.rulers.map((r) => r.id)) + 1; const base = rulerName(type); let name = base; for (let k = 2; g.rulers.some((r) => r.name === name); k++) name = `${base} ${k}`; const r = { ...defaultRuler(type, w, h), id, name, visible: true }; g.rulers = [...g.rulers, r]; g.rulerId = id; return r;
}
export function moveRuler(r, dx, dy) { return { ...r, x: r.x + dx, y: r.y + dy, points: r.points.map(([x, y]) => [x + dx, y + dy]) }; }

const RAD = Math.PI / 180;

/** Starting ruler for a canvas size. */
export function defaultRuler(type, w, h) {
  const points = type === 'persp1' ? [[w / 2, h * 0.4]] : type === 'persp2' ? [[-w * 0.25, h * 0.4], [w * 1.25, h * 0.4]] : type === 'persp3' ? [[-w * 0.25, h * 0.3], [w * 1.25, h * 0.3], [w / 2, h * 1.8]] : [];
  return { ...RULER, type, x: w / 2, y: h / 2, points };
}

/** Affine transforms [a, b, c, d, e, f, turn, flip] for every copy of the stroke; the first is the stroke itself. */
export function copies(s) {
  const out = [[1, 0, 0, 1, 0, 0, 0, false]];
  if (!s?.on) return out;
  const n = Math.max(1, Math.min(20, Math.round(s.sectors)));
  for (let i = 0; i < n; i++) for (const flip of s.mirror ? [false, true] : [false]) {
    if (!i && !flip) continue;
    const t = (i * 2 * Math.PI) / n; const axis = (s.angle + 90) * RAD; // angle 0 = vertical axis
    // Mirror over the axis first, then rotate around the centre
    const c0 = flip ? Math.cos(2 * axis) : 1; const s0 = flip ? Math.sin(2 * axis) : 0; const m = flip ? [c0, s0, s0, -c0] : [1, 0, 0, 1];
    const c = Math.cos(t); const k = Math.sin(t);
    const a = c * m[0] - k * m[1]; const b = k * m[0] + c * m[1]; const C = c * m[2] - k * m[3]; const d = k * m[2] + c * m[3];
    out.push([a, b, C, d, s.x - a * s.x - C * s.y, s.y - b * s.x - d * s.y, t + (flip ? 2 * axis : 0), flip]);
  }
  return out;
}
export const place = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
/** Where a direction (radians) points after the transform. */
export const turnDir = (m, dir) => (m[7] ? m[6] - dir : m[6] + dir);

/** Snaps one stroke to the ruler. The direction is chosen from the first pixels of movement. */
export class Snap {
  constructor(ruler, { still = 5 } = {}) { this.r = ruler; this.start = null; this.dir = null; this.wait = still; this.active = !!ruler && ruler.on && ruler.type !== 'none'; }

  /** Returns [x, y], or null while the direction isn't decided yet. */
  at(x, y) {
    if (!this.active) return [x, y];
    const { r } = this;
    if (!this.start) { this.start = [x, y]; if (r.type === 'ellipse') this.radius = this.reach(x, y); return r.type === 'ellipse' ? [x, y] : null; }
    if (r.type === 'ellipse') {
      const now = this.reach(x, y); const k = now > 1e-6 ? this.radius / now : 1;
      return [r.x + (x - r.x) * k, r.y + (y - r.y) * k];
    }
    const [sx, sy] = this.start; const dx = x - sx; const dy = y - sy;
    if (!this.dir) {
      if (Math.hypot(dx, dy) < this.wait) return null;
      let best = -1;
      for (const [u, v] of this.directions(sx, sy)) { const k = Math.abs(u * dx + v * dy); if (k > best) { best = k; this.dir = [u, v]; } }
    }
    const t = dx * this.dir[0] + dy * this.dir[1];
    return [sx + this.dir[0] * t, sy + this.dir[1] * t];
  }

  directions(x, y) {
    const { r } = this; const to = ([px, py]) => { const n = Math.hypot(px - x, py - y) || 1; return [(px - x) / n, (py - y) / n]; };
    if (r.type === 'line') return [[Math.cos(r.angle * RAD), Math.sin(r.angle * RAD)]];
    if (r.type === 'radial') return [to([r.x, r.y])];
    const out = r.points.map(to);
    if (r.type === 'persp1') out.push([1, 0], [0, 1]); // one point: horizontals and verticals stay straight
    if (r.type === 'persp2') out.push([0, 1]);
    return out;
  }

  reach(x, y) {
    const { r } = this; const c = Math.cos(r.angle * RAD); const s = Math.sin(r.angle * RAD); const dx = x - r.x; const dy = y - r.y;
    return Math.hypot(dx * c + dy * s, (-dx * s + dy * c) / (r.ratio / 100));
  }
}
