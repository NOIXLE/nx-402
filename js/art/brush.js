/* Brush engine: turns stroke points (x, y, pressure) into dabs on a Raster.
 *
 * Numbers marked (SAI2) were fitted to strokes measured in PaintTool SAI 2; the
 * rest are our own choices. No DOM and no app state in this file.
 */
import { ONE, TILE, tileKey, Raster } from './tiles.js';
import { blendBuffer } from './blend.js';
import { getTexture, getBlot, blotRange, getStamp, hasStamp, getHairs, variants } from './shapes.js';

const DAB_OPACITY = 0.38;   // one hard dab at density 100 (SAI2, pencil at 200 px)
// Paint builds up with distance: this much travel (× size) adds as much as one full dab
const HARD_TRAVEL = 0.0725;  // hardest edge (SAI2, pencil at 200 px)
const SOFT_TRAVEL = 0.2;     // softest edge (SAI2, airbrush at 80 px)
const STEP = 0.02;           // actual distance between dabs, × size; soft edges can use longer steps
/** How colour is picked up and carried, fitted to single SAI2 strokes: marker 40 px (blending 50,
 * persistence 80), Brush 12 px and WaterColor 120 px (wash: tips without hairs) over paint and emptiness. How it scales at
 * other settings is still our guess. */
/** Measured against SAI2 strokes; exported for the comparison scripts. */
export const MIX = { pickUp: 0.44, thin: 0.5, marker: { hold: 1.64, reach: 1.15 }, brush: { hold: 2.64, reach: 0.39 }, wash: { hold: 1.9, reach: 0.8 } };
/** Messy edges: a spot of tone g (0–1) moves the edge to radius × (1 + mess × (out − eat × g)), with
 * `steep` as the slope there. Fitted to a WaterColor stroke of 120 px (SAI2); on another one it
 * misses the coverage by 3 %. Thin brushes get a gentler slope, fitted to a 5 px one. */
export const MESS = { out: 0.5, eat: 2, steep: 9, thin: 0.6 };
const SOFT_SIGMA = 0.467;    // Gaussian width of the softest edge, × radius (SAI2)
const CORE = [0, 0.3, 0.55, 0.8, 1]; // fully covered part of the radius, per edge shape

/** Coverage by squared distance, one table per edge shape. The hardest edge is antialiased instead. */
const LUT_SIZE = 1024;
const REACH = 1.4;
const luts = CORE.slice(0, 4).map((core) => {
  const lut = new Float32Array(LUT_SIZE + 1);
  const sigma = (1 - core) * SOFT_SIGMA;
  const g = (t) => (t <= core ? 1 : Math.exp(-((t - core) ** 2) / (2 * sigma * sigma)));
  const edge = g(REACH);
  for (let i = 0; i <= LUT_SIZE; i++) lut[i] = Math.max(0, (g(Math.sqrt(i / LUT_SIZE) * REACH) - edge) / (1 - edge));
  return lut;
});

const SMUDGE = 1.65; // how much narrower the smudge pull is than a painted dab (SAI2, 250 px)

const pulls = luts.map((l) => l.map((v) => v ** SMUDGE));

export const BRUSH_KINDS = ['pencil', 'eraser', 'brush', 'marker', 'smudge', 'blur', 'scatter'];

/** Scatter settings and their ranges (same as SAI2's scatter .ini files). */
export const SCATTER = {
  stamp: 'petal', also: [], spacing: 25, scatter: 0, count: 1, countJitter: 0, sizeJitter: 0, sizeAbsolute: false,
  angleMode: 'path', angle: 0, angleJitter: 0, ratio: 100, ratioJitter: 0, allDirections: true, gaussian: false,
  colorJitter: 0, hueJitter: 0, satJitter: 0, valJitter: 0, eachShape: true,
  // Ours. also: more shapes to mix in. alternate: one side, then the other. flip: some mirrored.
  // fade: smaller far from the stroke. The last two: how much a light touch takes away
  alternate: false, flip: false, fade: 0, densityJitter: 0, pressSpread: 0, pressCount: 0
};

const lerp = (a, b, t) => a + (b - a) * t;
/** How far a tone moves the edge, in radii. */
const shift = (mess, g) => mess * (MESS.out - MESS.eat * g);

export class Stroke {
  /**
   * @param {import('./tiles.js').Raster} raster
   * @param {object} brush size, minSize, density, minDensity, edge (0 soft – 4 hard), kind, sizePressure,
   *   densityPressure, blending, dilution, persistence, keepOpacity, blurPressure, blurWidth (all 0–100)
   *   Optional: shape {type: 'blot'|'bristle'|'flat', id, amount}, texture {id, amount, scale, invert},
   *   scatter (see SCATTER; its stamps are as big as the brush size)
   *   tip {ratio, angle}: a round tip can be an ellipse. pressCurve −100 (soft pen) – 100 (hard pen)
   * @param {number[]} color straight RGB 0–1
   *   amplify 0–100: paint builds up faster. fine: dabs twice as close. tint 0–100: how much of its own colour a smudge adds
   *   binary: true paints whole pixels, no soft edge. tilt {size, density, flatten, angle}: what leaning the pen changes
   * @param {{lockAlpha?: boolean, transparent?: boolean, second?: number[], random?: () => number, selection?: Raster}} opts
   */
  constructor(raster, brush, color, opts = {}) {
    this.raster = raster;
    this.b = brush;
    this.color = color.map((c) => c * ONE);
    this.erase = brush.kind === 'eraser' || !!opts.transparent;
    this.lock = !!opts.lockAlpha;
    this.sel = opts.selection || null;
    this.bin = !!brush.binary;
    this.lean = 0; // how far the pen leans: 0 upright – 1 flat
    this.leanDir = 0;
    this.leaned = false;
    this.carry = null;
    this.last = null;
    this.left = 0;
    this.box = null;
    this.tmp = null;
    this.drag = [0, 0];
    this.started = false;
    this.rgb = color;
    this.second = opts.second || color;
    this.random = opts.random || Math.random;
    this.dir = 0;
    const { shape, texture } = brush;
    this.tex = texture?.id ? getTexture(texture.id) : null;
    this.texSide = this.tex ? Math.sqrt(this.tex.length) : 0; // a power of two
    this.texAmount = (texture?.amount ?? 50) / 100;
    this.texStep = 100 / (texture?.scale || 100);
    this.texFlip = texture?.invert ? 255 : 0;
    this.mess = (shape?.amount ?? 50) / 100;
    this.blot = shape?.type === 'blot' && this.mess >= 0.02 ? getBlot(shape.id) : null;
    this.blotSide = this.blot ? Math.sqrt(this.blot.length) : 0;
    this.ends = this.blot ? blotRange(shape.id).map((g) => 1 + shift(this.mess, g)) : null; // farthest and nearest the edge can be
    const hairs = shape?.type === 'bristle' || shape?.type === 'flat' ? getHairs(shape) : null;
    this.hairs = hairs?.list || null; this.turns = !!hairs?.turns;
    this.sc = brush.kind === 'scatter' ? { ...SCATTER, ...brush.scatter } : null;
    this.small = !!opts.small; // for little pictures in the panels
    this.stamps = this.sc ? [this.sc.stamp, ...(this.sc.also || [])].flatMap((id) => Array.from({ length: variants(id) }, (_, k) => [id, k])) : null;
    if (this.sc && !this.small) { const ready = this.stamps.filter((s) => hasStamp(...s)); if (ready.length) this.stamps = ready; } // the rest are still being drawn: don't make the pen wait
    this.side = 1;
    this.curve = 2 ** ((brush.pressCurve || 0) / 50);
    this.gain = 1 + (brush.amplify || 0) / 50;
    this.aim();
  }

  /** Adds a point and paints the dabs up to it. Returns the changed rectangle [x0,y0,x1,y1] or null. */
  to(x, y, pressure = 1, tilt = null) {
    this.box = null;
    if (this.curve !== 1) pressure **= this.curve;
    if (tilt) this.leanTo(tilt);
    const p = { x, y, pressure };
    if (!this.last) {
      this.last = p;
      if (this.b.kind !== 'smudge') this.dab(x, y, pressure);
      this.left = this.spacing(pressure);
      return this.box;
    }
    const from = this.last;
    const len = Math.hypot(x - from.x, y - from.y);
    if (len > 0.01) this.dir = Math.atan2(y - from.y, x - from.x);
    let at = this.left;
    let prev = 0;
    while (at <= len) {
      const t = at / len;
      const pr = lerp(from.pressure, pressure, t);
      if (this.b.kind === 'smudge') this.pull((x - from.x) * (at - prev) / len, (y - from.y) * (at - prev) / len);
      this.dab(lerp(from.x, x, t), lerp(from.y, y, t), pr);
      prev = at;
      at += this.spacing(pr);
    }
    if (this.b.kind === 'smudge' && len > 0) this.pull((x - from.x) * (len - prev) / len, (y - from.y) * (len - prev) / len);
    this.left = at - len;
    this.last = p;
    return this.box;
  }

  leanTo(tilt) { this.lean = tilt.amount; this.leanDir = tilt.dir; this.leaned = tilt.amount > 0.05; this.aim(); }

  /** Shape of a round tip right now: how flat it is (1 = circle) and where its long side points. */
  aim() {
    const { tip, tilt } = this.b; let flat = 1; let turn = 0;
    if (!this.hairs && !this.sc && this.b.kind !== 'smudge' && this.b.kind !== 'blur') {
      flat = (tip?.ratio ?? 100) / 100; turn = ((tip?.angle || 0) * Math.PI) / 180;
      if (this.leaned) { if (tilt?.flatten) flat *= 1 - this.lean * tilt.flatten * 0.0085; if (tilt?.flatten || tilt?.angle) turn = this.leanDir; }
    }
    this.flat = Math.max(0.05, Math.min(1, flat)); this.turn = turn; this.tc = Math.cos(turn); this.ts = Math.sin(turn);
  }

  /** What the cursor needs: how the tip is turned and squashed. */
  pose() {
    if (this.sc) return { turn: (this.sc.angle * Math.PI) / 180 + (this.sc.angleMode === 'path' ? this.facing() + Math.PI / 2 : 0), sx: Math.max(0.05, this.sc.ratio / 100), sy: 1 };
    if (this.hairs) return { turn: this.turns ? this.facing() + Math.PI / 2 : 0, sx: 1, sy: 1 };
    return { turn: this.turn, sx: 1, sy: this.flat };
  }

  pull(dx, dy) { this.drag[0] += dx; this.drag[1] += dy; }

  size(pressure) {
    const { size, minSize, sizePressure } = this.b;
    const d = Math.max(0.5, sizePressure ? size * lerp(minSize / 100, 1, pressure) : size);
    return this.lean && this.b.tilt?.size ? d * (1 + this.lean * this.b.tilt.size / 50) : d;
  }

  spacing(pressure) {
    const d = this.size(pressure);
    if (this.sc) return Math.max(1, (d * this.sc.spacing) / 100);
    if (this.hairs) return Math.max(0.5, this.hairSize(d) * 0.3);
    if (this.b.kind === 'smudge') return Math.max(1, d * 0.08);
    if (this.b.kind === 'blur') return Math.max(1, d * 0.15);
    return Math.max(0.35, Math.min(d * this.flat * lerp(0.05, STEP, this.b.edge / 4) * (this.b.fine ? 0.5 : 1), d));
  }

  /** Direction the tip faces: where the pen leans if the tool follows tilt, otherwise the path. */
  facing() { return this.b.tilt?.angle && this.leaned ? this.leanDir : this.dir; }

  hairSize(d) { return Math.max(1, (d / Math.sqrt(this.hairs.length / 3)) * 0.8); }

  /** Share of a full dab that one step is worth. */
  share(pressure) {
    let travel = this.size(pressure) * lerp(SOFT_TRAVEL, HARD_TRAVEL, this.b.edge / 4);
    if (this.flat < 1) travel /= Math.hypot(Math.cos(this.dir - this.turn), Math.sin(this.dir - this.turn) / this.flat); // a flat tip is shorter across
    return Math.min(1, this.spacing(pressure) / travel);
  }

  density(pressure) {
    const { density, minDensity, densityPressure } = this.b;
    const d = (density / 100) * (densityPressure ? lerp(minDensity / 100, 1, pressure) : 1);
    return this.lean && this.b.tilt?.density ? d * (1 - this.lean * this.b.tilt.density / 100) : d;
  }

  mark(x0, y0, x1, y1) {
    const b = this.box;
    if (!b) this.box = [x0, y0, x1, y1];
    else { b[0] = Math.min(b[0], x0); b[1] = Math.min(b[1], y0); b[2] = Math.max(b[2], x1); b[3] = Math.max(b[3], y1); }
  }

  dab(cx, cy, pressure) {
    const r = this.size(pressure) / 2;
    const density = this.density(pressure);
    const kind = this.b.kind;
    if (this.sc) { this.scatterDab(cx, cy, r, density, pressure); return; }
    if (kind === 'smudge' || kind === 'blur') { this.filterDab(cx, cy, r, density, kind); return; }

    // Density 37 lays down 11 % per dab and 100 lays down 38 % (SAI2): a power curve joins them
    if (this.bin) { this.layBinary(cx, cy, r, this.erase ? [0, 0, 0, 0] : [this.color[0], this.color[1], this.color[2], ONE]); return; }
    const share = this.started ? this.share(pressure) : 1; // the first touch is a full dab
    let rate = 1 - (1 - DAB_OPACITY * density ** 1.25) ** (this.started ? share * this.gain : 1);
    this.started = true;
    if (kind === 'marker') rate = density;
    let target;
    if (this.erase) target = [0, 0, 0, 0];
    else if (kind === 'brush' || kind === 'marker') target = this.mix(cx, cy, r, pressure, share);
    else target = [this.color[0], this.color[1], this.color[2], ONE];
    if (this.hairs) this.hairDab(cx, cy, r, 1 - (1 - 0.3 * density) ** (kind === 'marker' ? 3 : this.gain), target);
    else this.lay(cx, cy, r, rate, target);
  }

  /** Every hair is a small dab, so the stroke shows streaks. Flat brushes stay across the path. */
  hairDab(cx, cy, r, rate, target) {
    const h = this.hairs; const hr = this.hairSize(r * 2) / 2;
    const a = this.turns ? this.facing() + Math.PI / 2 : 0; const c = Math.cos(a); const s = Math.sin(a); const span = Math.max(0, r - hr);
    for (let i = 0; i < h.length; i += 3) this.lay(cx + (h[i] * c - h[i + 1] * s) * span, cy + (h[i] * s + h[i + 1] * c) * span, hr, rate * h[i + 2], target);
  }

  /** One scatter step: several stamps with their own place, size, angle and colour. */
  scatterDab(cx, cy, r, density, pressure = 1) {
    const o = this.sc; const rnd = this.random; const both = () => rnd() * 2 - 1;
    const spread = o.gaussian ? () => (both() + both() + both()) / 1.6 : both;
    const light = (k) => 1 - (k / 100) * (1 - pressure);
    const n = Math.max(1, Math.round(o.count * light(o.pressCount) * (1 - rnd() * o.countJitter / 100)));
    let target = this.jitter();
    for (let i = 0; i < n; i++) {
      if (i && o.eachShape) target = this.jitter();
      const far = (r * 2 * o.scatter * light(o.pressSpread)) / 100; let side = spread() * far; const along = o.allDirections ? spread() * far : 0; let sign = 1;
      if (o.alternate) { sign = this.side; this.side = -sign; side = sign * far * 0.5; } // both sides of the stroke, by turns
      const c = Math.cos(this.dir); const s = Math.sin(this.dir);
      let size = r * (1 - rnd() * o.sizeJitter / 100); if (o.fade && far) size *= Math.max(0.08, 1 - (o.fade / 100) * Math.min(1, Math.hypot(side, along) / far));
      const way = o.angleMode === 'path' ? this.facing() + Math.PI / 2 : o.angleMode === 'out' ? Math.atan2(s * along + c * side, c * along - s * side) + Math.PI / 2 : 0;
      const turn = (o.angle * Math.PI * sign) / 180 + both() * Math.PI * (o.angleJitter / 100) + way;
      let flat = Math.max(0.05, (o.ratio / 100) * (1 - rnd() * o.ratioJitter / 100)) * sign; if (o.flip && rnd() < 0.5) flat = -flat;
      const rate = o.densityJitter ? density * (1 - rnd() * o.densityJitter / 100) : density; const [id, k] = this.stamps.length > 1 ? this.stamps[Math.floor(rnd() * this.stamps.length)] : this.stamps[0];
      this.stampAt(cx + c * along - s * side, cy + s * along + c * side, Math.max(0.5, size), turn, flat, rate, target, getStamp(id, k, this.small));
    }
  }

  jitter() {
    if (this.erase) return [0, 0, 0, 0];
    const o = this.sc; const rnd = this.random; const both = () => rnd() * 2 - 1;
    let [r, g, b] = this.rgb;
    if (o.colorJitter) { const t = rnd() * o.colorJitter / 100; r = lerp(r, this.second[0], t); g = lerp(g, this.second[1], t); b = lerp(b, this.second[2], t); }
    if (o.hueJitter || o.satJitter || o.valJitter) {
      const v = Math.max(r, g, b); const d = v - Math.min(r, g, b);
      let h = d ? 60 * (v === r ? ((g - b) / d + 6) % 6 : v === g ? (b - r) / d + 2 : (r - g) / d + 4) : 0;
      h = (h + both() * 1.8 * o.hueJitter + 360) % 360;
      const s = Math.max(0, Math.min(1, (v ? d / v : 0) + both() * o.satJitter / 100)); const w = Math.max(0, Math.min(1, v + both() * o.valJitter / 100));
      const f = (k) => { const q = (k + h / 60) % 6; return w - w * s * Math.max(0, Math.min(q, 4 - q, 1)); };
      r = f(5); g = f(3); b = f(1);
    }
    return [r * ONE, g * ONE, b * ONE, ONE];
  }

  stampAt(cx, cy, r, turn, flat, rate, [R, G, B, A], stamp) {
    let level = stamp[0];
    for (const l of stamp) if (l.size >= r * 2) level = l; else break;
    const { size, data } = level; const c = Math.cos(turn); const s = Math.sin(turn);
    const ex = Math.abs(c * r * flat) + Math.abs(s * r) + 1; const ey = Math.abs(s * r * flat) + Math.abs(c * r) + 1;
    const x0 = Math.floor(cx - ex); const y0 = Math.floor(cy - ey); const x1 = Math.ceil(cx + ex); const y1 = Math.ceil(cy + ey);
    // Canvas px → stamp px
    const ux = (c / (r * flat)) * (size / 2); const uy = (s / (r * flat)) * (size / 2); const vx = (-s / r) * (size / 2); const vy = (c / r) * (size / 2);
    const { lock, tex, sel } = this; const half = size / 2 - 0.5; const top = size - 1;
    this.mark(x0, y0, x1, y1);
    this.raster.forRect(x0, y0, x1, y1, true, (tile, tx, ty, ax, ay, bx, by) => {
      const sl = sel ? sel.tiles.get(tileKey(tx, ty)) : null; if (sel && !sl) return;
      for (let y = ay; y < by; y++) {
        const dy = y + 0.5 - cy; let i = ((y - ty * TILE) * TILE + (ax - tx * TILE)) * 4;
        let u = (ax + 0.5 - cx) * ux + dy * uy + half; let v = (ax + 0.5 - cx) * vx + dy * vy + half;
        for (let x = ax; x < bx; x++, i += 4, u += ux, v += vx) {
          if (u <= -1 || v <= -1 || u >= size || v >= size) continue;
          const iu = Math.floor(u); const iv = Math.floor(v); const fu = u - iu; const fv = v - iv;
          const l = iu >= 0; const q = iu < top; const p = iv * size + iu;
          const a = iv >= 0 ? (l ? data[p] * (1 - fu) : 0) + (q ? data[p + 1] * fu : 0) : 0;
          const b = iv < top ? (l ? data[p + size] * (1 - fu) : 0) + (q ? data[p + size + 1] * fu : 0) : 0;
          let m = ((a * (1 - fv) + b * fv) / 255) * rate;
          if (m <= 0) continue;
          if (tex) m *= this.grain(x, y);
          if (sl) m *= sl[i + 3] / ONE;
          const k = lock ? (A > 0 ? tile[i + 3] / A : 1) : 1;
          tile[i] += (R * k - tile[i]) * m + 0.5; tile[i + 1] += (G * k - tile[i + 1]) * m + 0.5; tile[i + 2] += (B * k - tile[i + 2]) * m + 0.5;
          if (!lock) tile[i + 3] += (A - tile[i + 3]) * m + 0.5;
        }
      }
    });
  }

  /** Texture coverage at a canvas pixel. It belongs to the canvas, so strokes line up with each other. */
  grain(x, y) {
    const n = this.texSide; const t = this.tex[((y * this.texStep) & (n - 1)) * n + ((x * this.texStep) & (n - 1))] ^ this.texFlip;
    return 1 - this.texAmount * (1 - t / 255);
  }

  /** Colour to lay down after picking up what is under the brush. */
  mix(cx, cy, r, pressure, share) {
    const { blending, persistence, dilution = 0, keepOpacity, blurPressure = 0, kind } = this.b;
    const { hold: keep, reach } = MIX[kind === 'brush' && !this.hairs ? 'wash' : kind]; const under = this.pick(cx, cy, r * reach);
    let pickUp = (blending / 100) ** MIX.pickUp; let thin = kind === 'marker' || keepOpacity ? 0 : (dilution / 100) ** MIX.thin;
    const hold = (1 - (1 - persistence / 100) ** keep) ** share;
    if (!this.carry) this.carry = under;
    else for (let i = 0; i < 4; i++) this.carry[i] = lerp(under[i], this.carry[i], hold);
    // Light pressure only blurs: no new paint
    if (kind === 'brush' && blurPressure > 0) { const t = Math.min(1, pressure / (blurPressure / 100)); pickUp = lerp(1, pickUp, t); if (!keepOpacity) thin = lerp(1, thin, t); }
    // Blending only mixes colours and dilution only thins (SAI2): emptiness has no colour to pick up
    const c = this.carry; const ca = c[3] / ONE; const paint = this.tinted(c); const own = 1 - pickUp; const sum = own + pickUp * ca; const a = (1 - thin) + thin * ca; const k = sum > 0 ? a / sum : 0;
    return [(paint[0] * own + c[0] * pickUp) * k, (paint[1] * own + c[1] * pickUp) * k, (paint[2] * own + c[2] * pickUp) * k, ONE * a];
  }

  /** The brush colour after its blend mode, which works on the colour the brush has picked up (SAI2). */
  tinted(c) {
    const { mode } = this.b; if (!mode || mode === 'normal') return this.color; const d = (this.one ||= new Float32Array(4)); const p = (this.two ||= new Float32Array(4));
    for (let i = 0; i < 4; i++) { d[i] = c[i] / ONE; p[i] = i < 3 ? this.color[i] / ONE : 1; } blendBuffer(d, p, 1, mode, 1, false); return [d[0] * ONE, d[1] * ONE, d[2] * ONE];
  }

  /** Average premultiplied colour under the brush. */
  pick(cx, cy, r) {
    const step = Math.max(1, Math.floor(r / 8));
    const x0 = Math.max(0, Math.floor(cx - r)); const y0 = Math.max(0, Math.floor(cy - r));
    const xe = Math.min(this.raster.width - 1, cx + r); const ye = Math.min(this.raster.height - 1, cy + r); const r2 = r * r; const { tiles } = this.raster;
    let R = 0; let G = 0; let B = 0; let A = 0; let n = 0;
    for (let y = y0; y <= ye; y += step) {
      const dy = (y + 0.5 - cy) ** 2; let key = -1; let tile = null;
      for (let x = x0; x <= xe; x += step) {
        const dx = x + 0.5 - cx;
        if (dx * dx + dy > r2) continue;
        n++;
        const k = tileKey(x >> 6, y >> 6);
        if (k !== key) { key = k; tile = tiles.get(k); }
        if (!tile) continue;
        const i = ((y & 63) * TILE + (x & 63)) * 4;
        R += tile[i]; G += tile[i + 1]; B += tile[i + 2]; A += tile[i + 3];
      }
    }
    if (!n) return this.raster.pixel(Math.floor(cx), Math.floor(cy));
    return [R / n, G / n, B / n, A / n];
  }

  /** Moves every covered pixel toward `target` by rate × coverage. */
  lay(cx, cy, r, rate, target) {
    if (this.flat < 1) { this.layFlat(cx, cy, r, rate, target); return; }
    const hard = this.b.edge >= 4;
    const { blot, ends, blotSide } = this; const steep = Math.min(MESS.steep, Math.max(0.8, r * MESS.thin));
    const reach = hard ? (blot ? Math.max(0.5, r * ends[0]) : r + 0.5) : r * REACH;
    const lut = hard ? null : luts[Math.max(0, this.b.edge | 0)];
    const toLut = LUT_SIZE / (reach * reach);
    const reach2 = reach * reach; const whole2 = blot ? (r * Math.max(0, ends[1] - 1 / steep)) ** 2 : 0; // closer than this the edge never eats
    let far2 = null; let near2 = null; // per tone: squared distance where the paint ends, and where it is whole
    if (blot) { far2 = (this.far2 ||= new Float32Array(256)); near2 = (this.near2 ||= new Float32Array(256)); if (this.edgeR !== r) { this.edgeR = r; for (let g = 0; g < 256; g++) { const e = 1 + shift(this.mess, g / 255); far2[g] = Math.max(0, r * e) ** 2; near2[g] = Math.max(0, r * (e - 1 / steep)) ** 2; } } }
    const inner2 = Math.max(0, r - 0.5) ** 2;
    if (r < 0.5) rate *= r * 2;
    const x0 = Math.floor(cx - reach); const y0 = Math.floor(cy - reach);
    const x1 = Math.ceil(cx + reach) + 1; const y1 = Math.ceil(cy + reach) + 1;
    const [R, G, B, A] = target;
    const { lock, tex, mess, sel, texStep, texFlip, texSide } = this; const skin = !!(tex || blot); const texMask = texSide - 1; const texTop = 1 - this.texAmount; const texGain = this.texAmount / 255;
    const simple = !lock && !sel && !skin; const grainy = !lock && !sel && tex && !blot; const keep1 = 1 - rate; const r1 = R * rate + 0.5; const g1 = G * rate + 0.5; const b1 = B * rate + 0.5; const a1 = A * rate + 0.5;
    this.mark(x0, y0, x1, y1);
    this.raster.forRect(x0, y0, x1, y1, true, (tile, tx, ty, ax, ay, bx, by) => {
      const sl = sel ? sel.tiles.get(tileKey(tx, ty)) : null; if (sel && !sl) return;
      for (let y = ay; y < by; y++) {
        const dy = y + 0.5 - cy; const dy2 = dy * dy;
        if (dy2 >= reach2) continue;
        const span = Math.sqrt(reach2 - dy2);
        const xs = Math.max(ax, Math.ceil(cx - span - 0.5)); const xe = Math.min(bx, Math.floor(cx + span - 0.5) + 1);
        let i = ((y - ty * TILE) * TILE + (xs - tx * TILE)) * 4;
        if (simple) {
          // Nothing to look up per pixel: the shortest possible loop, which big brushes need
          if (lut) for (let x = xs; x < xe; x++, i += 4) { const dx = x + 0.5 - cx; const m = rate * lut[((dx * dx + dy2) * toLut) | 0]; const keep = 1 - m; tile[i] = tile[i] * keep + R * m + 0.5; tile[i + 1] = tile[i + 1] * keep + G * m + 0.5; tile[i + 2] = tile[i + 2] * keep + B * m + 0.5; tile[i + 3] = tile[i + 3] * keep + A * m + 0.5; }
          else for (let x = xs; x < xe; x++, i += 4) {
            const dx = x + 0.5 - cx; const d2 = dx * dx + dy2; if (d2 > inner2) { const e = reach - Math.sqrt(d2); if (e <= 0) continue; const m = e < 1 ? rate * e : rate; tile[i] += (R - tile[i]) * m + 0.5; tile[i + 1] += (G - tile[i + 1]) * m + 0.5; tile[i + 2] += (B - tile[i + 2]) * m + 0.5; tile[i + 3] += (A - tile[i + 3]) * m + 0.5; continue; }
            tile[i] = tile[i] * keep1 + r1; tile[i + 1] = tile[i + 1] * keep1 + g1; tile[i + 2] = tile[i + 2] * keep1 + b1; tile[i + 3] = tile[i + 3] * keep1 + a1;
          }
          continue;
        }
        if (grainy) { // texture and nothing else
          const row = ((y * texStep) & texMask) * texSide;
          for (let x = xs; x < xe; x++, i += 4) {
            const dx = x + 0.5 - cx; const d2 = dx * dx + dy2; let m = rate; if (lut) m *= lut[(d2 * toLut) | 0]; else if (d2 > inner2) { const e = reach - Math.sqrt(d2); if (e <= 0) continue; if (e < 1) m *= e; }
            m *= texTop + texGain * (tex[row + ((x * texStep) & texMask)] ^ texFlip); const keep = 1 - m; tile[i] = tile[i] * keep + R * m + 0.5; tile[i + 1] = tile[i + 1] * keep + G * m + 0.5; tile[i + 2] = tile[i + 2] * keep + B * m + 0.5; tile[i + 3] = tile[i + 3] * keep + A * m + 0.5;
          }
          continue;
        }
        const texRow = tex ? ((y * texStep) & texMask) * texSide : 0; const blotRow = blot ? (y & (blotSide - 1)) * blotSide : 0;
        for (let x = xs; x < xe; x++, i += 4) {
          const dx = x + 0.5 - cx; const d2 = dx * dx + dy2;
          let m = rate;
          if (lut) m *= lut[(d2 * toLut) | 0];
          else if (!blot && d2 > inner2) m *= Math.max(0, Math.min(1, reach - Math.sqrt(d2)));
          if (skin) {
            if (blot && d2 > whole2) {
              const g = blot[blotRow + (x & (blotSide - 1))];
              if (d2 >= far2[g]) continue;
              if (d2 > near2[g]) m *= (1 + shift(mess, g / 255) - Math.sqrt(d2) / r) * steep;
            }
            if (tex) m *= texTop + texGain * (tex[texRow + ((x * texStep) & texMask)] ^ texFlip); // same as grain()
          }
          if (sl) m *= sl[i + 3] / ONE;
          if (lock) {
            if (A <= 0) continue;
            const k = tile[i + 3] / A; // keep the pixel's own opacity
            tile[i] += (R * k - tile[i]) * m + 0.5;
            tile[i + 1] += (G * k - tile[i + 1]) * m + 0.5;
            tile[i + 2] += (B * k - tile[i + 2]) * m + 0.5;
          } else {
            tile[i] += (R - tile[i]) * m + 0.5;
            tile[i + 1] += (G - tile[i + 1]) * m + 0.5;
            tile[i + 2] += (B - tile[i + 2]) * m + 0.5;
            tile[i + 3] += (A - tile[i + 3]) * m + 0.5;
          }
        }
      }
    });
  }

  /** Same as lay, for a tip that isn't a circle. */
  layFlat(cx, cy, r, rate, [R, G, B, A]) {
    const { flat, tc, ts, lock, tex, blot, blotSide, ends, mess, sel } = this; const steep = Math.min(MESS.steep, Math.max(0.8, r * MESS.thin)); const hard = this.b.edge >= 4; const lut = hard ? null : luts[Math.max(0, this.b.edge | 0)];
    const reach = hard ? (blot ? Math.max(0.5, r * ends[0]) : r + 0.5 / flat) : r * REACH; const reach2 = reach * reach; const toLut = LUT_SIZE / reach2; if (r * flat < 0.5) rate *= Math.max(0.1, r * flat * 2);
    const ex = reach * Math.hypot(tc, ts * flat); const ey = reach * Math.hypot(ts, tc * flat); const x0 = Math.floor(cx - ex); const y0 = Math.floor(cy - ey); const x1 = Math.ceil(cx + ex) + 1; const y1 = Math.ceil(cy + ey) + 1;
    // Each row only visits the ellipse; closer than `whole2` a hard tip is always full
    const f2 = 1 / (flat * flat); const qa = tc * tc + ts * ts * f2; const qb = tc * ts * (1 - f2); const qc = ts * ts + tc * tc * f2; const whole2 = hard && !blot ? Math.max(0, r - 0.5 / flat) ** 2 : 0; const plain = !blot && !tex && !sel && !lock;
    this.mark(x0, y0, x1, y1);
    this.raster.forRect(x0, y0, x1, y1, true, (tile, tx, ty, ax, ay, bx, by) => {
      const sl = sel ? sel.tiles.get(tileKey(tx, ty)) : null; if (sel && !sl) return;
      for (let y = ay; y < by; y++) {
        const dy = y + 0.5 - cy; const root = (qb * dy) ** 2 - qa * (qc * dy * dy - reach2); if (root < 0) continue; const mid = cx - (qb * dy) / qa - 0.5; const wide = Math.sqrt(root) / qa + 1; const xs = Math.max(ax, Math.floor(mid - wide)); const xe = Math.min(bx, Math.ceil(mid + wide) + 1); let i = ((y - ty * TILE) * TILE + (xs - tx * TILE)) * 4;
        for (let x = xs; x < xe; x++, i += 4) {
          const dx = x + 0.5 - cx; const u = dx * tc + dy * ts; const v = (dy * tc - dx * ts) / flat; const d2 = u * u + v * v; if (d2 >= reach2) continue;
          if (plain && (lut || d2 < whole2)) { const m = lut ? rate * lut[(d2 * toLut) | 0] : rate; const keep = 1 - m; tile[i] = tile[i] * keep + R * m + 0.5; tile[i + 1] = tile[i + 1] * keep + G * m + 0.5; tile[i + 2] = tile[i + 2] * keep + B * m + 0.5; tile[i + 3] = tile[i + 3] * keep + A * m + 0.5; continue; }
          let m = rate; const d = Math.sqrt(d2);
          if (lut) m *= lut[(d2 * toLut) | 0]; else if (d > 0 && !blot) { const edge = ((r - d) * d) / Math.sqrt(u * u + (v / flat) ** 2) + 0.5; if (edge <= 0) continue; if (edge < 1) m *= edge; }
          if (blot) { const k = (1 + shift(mess, blot[(y & (blotSide - 1)) * blotSide + (x & (blotSide - 1))] / 255) - d / r) * steep; if (k <= 0) continue; if (k < 1) m *= k; }
          if (tex) m *= this.grain(x, y);
          if (sl) m *= sl[i + 3] / ONE;
          if (lock && A <= 0) continue; const k = lock ? tile[i + 3] / A : 1;
          tile[i] += (R * k - tile[i]) * m + 0.5; tile[i + 1] += (G * k - tile[i + 1]) * m + 0.5; tile[i + 2] += (B * k - tile[i + 2]) * m + 0.5; if (!lock) tile[i + 3] += (A - tile[i + 3]) * m + 0.5;
        }
      }
    });
  }

  /** Whole pixels, fully on or off: for clean fills and pixel art. */
  layBinary(cx, cy, r, [R, G, B, A]) {
    const r2 = Math.max(0.51, r) ** 2; const x0 = Math.floor(cx - r - 1); const y0 = Math.floor(cy - r - 1); const x1 = Math.ceil(cx + r) + 1; const y1 = Math.ceil(cy + r) + 1;
    const { lock, tex, sel, tc, ts, flat } = this; this.mark(x0, y0, x1, y1);
    this.raster.forRect(x0, y0, x1, y1, true, (tile, tx, ty, ax, ay, bx, by) => {
      const sl = sel ? sel.tiles.get(tileKey(tx, ty)) : null; if (sel && !sl) return;
      for (let y = ay; y < by; y++) for (let x = ax; x < bx; x++) {
        const dx = x + 0.5 - cx; const dy = y + 0.5 - cy; if ((dx * tc + dy * ts) ** 2 + ((dy * tc - dx * ts) / flat) ** 2 > r2) continue;
        const i = ((y - ty * TILE) * TILE + x - tx * TILE) * 4;
        if ((sl && sl[i + 3] < ONE / 2) || (tex && this.grain(x, y) < 0.5)) continue;
        const k = lock ? tile[i + 3] / (A || ONE) : 1; tile[i] = R * k; tile[i + 1] = G * k; tile[i + 2] = B * k; if (!lock) tile[i + 3] = A;
      }
    });
  }

  /** Smudge drags the pixels themselves (SAI2); blur averages each pixel's surroundings. */
  filterDab(cx, cy, r, density, kind) {
    if (kind === 'smudge') { this.smudgeDab(cx, cy, r, density); return; }
    const pad = Math.max(1, Math.round(r * (this.b.blurWidth ?? 50) / 400));
    const hard = this.b.edge >= 4;
    const reach = hard ? r + 0.5 : r * REACH;
    const lut = hard ? null : luts[this.b.edge | 0];
    const x0 = Math.floor(cx - reach); const y0 = Math.floor(cy - reach);
    const x1 = Math.ceil(cx + reach) + 1; const y1 = Math.ceil(cy + reach) + 1;
    const w = x1 - x0 + pad * 2; const h = y1 - y0 + pad * 2; const reach2 = reach * reach; const toLut = LUT_SIZE / reach2;
    if (!this.tmp || this.tmp.length < w * h * 4) this.tmp = new Float32Array(w * h * 4);
    const src = this.raster.read(x0 - pad, y0 - pad, w, h, this.tmp);
    this.boxBlur(src, w, h, pad);
    const { lock, sel } = this;
    this.mark(x0, y0, x1, y1);
    this.raster.forRect(x0, y0, x1, y1, true, (tile, tx, ty, ax, ay, bx, by) => {
      const sl = sel ? sel.tiles.get(tileKey(tx, ty)) : null; if (sel && !sl) return;
      for (let y = ay; y < by; y++) {
        const ddy = y + 0.5 - cy; const ddy2 = ddy * ddy;
        if (ddy2 >= reach2) continue;
        const span = Math.sqrt(reach2 - ddy2);
        const xs = Math.max(ax, Math.ceil(cx - span - 0.5)); const xe = Math.min(bx, Math.floor(cx + span - 0.5) + 1);
        let i = ((y - ty * TILE) * TILE + (xs - tx * TILE)) * 4;
        let s = ((y - y0 + pad) * w + (xs - x0 + pad)) * 4;
        for (let x = xs; x < xe; x++, i += 4, s += 4) {
          const ddx = x + 0.5 - cx; const d2 = ddx * ddx + ddy2;
          const m = (sl ? sl[i + 3] / ONE : 1) * density * (lut ? lut[(d2 * toLut) | 0] : Math.max(0, Math.min(1, reach - Math.sqrt(d2))));
          if (lock) {
            if (src[s + 3] <= 0) continue;
            const k = tile[i + 3] / src[s + 3];
            for (let c = 0; c < 3; c++) tile[i + c] += (src[s + c] * k - tile[i + c]) * m + 0.5;
          } else {
            tile[i] += (src[s] - tile[i]) * m + 0.5; tile[i + 1] += (src[s + 1] - tile[i + 1]) * m + 0.5;
            tile[i + 2] += (src[s + 2] - tile[i + 2]) * m + 0.5; tile[i + 3] += (src[s + 3] - tile[i + 3]) * m + 0.5;
          }
        }
      }
    });
  }

  /** Every pixel comes from where the drag took it, so edges stay crisp however long the stroke is. */
  smudgeDab(cx, cy, r, density) {
    const [dx, dy] = this.drag; if (Math.abs(dx) + Math.abs(dy) < 0.01) return; this.drag = [0, 0];
    const hard = this.b.edge >= 4; const reach = hard ? r + 0.5 : r * REACH; const reach2 = reach * reach; const toLut = LUT_SIZE / reach2; const table = hard ? null : pulls[this.b.edge | 0]; const [R, G, B] = this.color; const dye = this.b.tint && !this.erase ? 1 - (1 - Math.min(0.98, this.b.tint / 100)) ** (Math.hypot(dx, dy) / Math.max(1, r * 2)) : 0; const top = this.raster.width - 1; const low = this.raster.height - 1;
    const pad = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))) + 1; const x0 = Math.floor(cx - reach); const y0 = Math.floor(cy - reach); const x1 = Math.ceil(cx + reach) + 1; const y1 = Math.ceil(cy + reach) + 1; const w = x1 - x0 + pad * 2; const h = y1 - y0 + pad * 2;
    if (!this.tmp || this.tmp.length < w * h * 4) this.tmp = new Uint16Array(w * h * 4);
    const src = this.raster.copy(x0 - pad, y0 - pad, w, h, this.tmp); const { lock, sel } = this; const row = w * 4; const ox = pad - x0; const oy = pad - y0;
    this.mark(x0, y0, x1, y1);
    this.raster.forRect(x0, y0, x1, y1, true, (tile, tx, ty, ax, ay, bx, by) => {
      const sl = sel ? sel.tiles.get(tileKey(tx, ty)) : null; if (sel && !sl) return;
      for (let y = ay; y < by; y++) {
        const ddy = y + 0.5 - cy; const ddy2 = ddy * ddy; if (ddy2 >= reach2) continue; const span = Math.sqrt(reach2 - ddy2);
        const xs = Math.max(ax, Math.ceil(cx - span - 0.5)); const xe = Math.min(bx, Math.floor(cx + span - 0.5) + 1); let i = ((y - ty * TILE) * TILE + (xs - tx * TILE)) * 4;
        for (let x = xs; x < xe; x++, i += 4) {
          const ddx = x + 0.5 - cx; const d2 = ddx * ddx + ddy2; const c = table ? table[(d2 * toLut) | 0] : Math.max(0, Math.min(1, reach - Math.sqrt(d2)));
          const m = density * c * (sl ? sl[i + 3] / ONE : 1); if (m < 0.002) continue;
          // Canvas edges repeat, so dragging inwards never brings in emptiness
          const px = Math.max(0, Math.min(top, x - dx * m)) + ox; const py = Math.max(0, Math.min(low, y - dy * m)) + oy;
          const u = px | 0; const v = py | 0; const fu = px - u; const fv = py - v; const s = (v * w + u) * 4;
          const a = (1 - fu) * (1 - fv); const b = fu * (1 - fv); const e = (1 - fu) * fv; const g = fu * fv; const A = src[s + 3] * a + src[s + 7] * b + src[s + row + 3] * e + src[s + row + 7] * g;
          if (lock && A <= 0) continue; const k = lock ? tile[i + 3] / A : 1;
          tile[i] = (src[s] * a + src[s + 4] * b + src[s + row] * e + src[s + row + 4] * g) * k + 0.5; tile[i + 1] = (src[s + 1] * a + src[s + 5] * b + src[s + row + 1] * e + src[s + row + 5] * g) * k + 0.5; tile[i + 2] = (src[s + 2] * a + src[s + 6] * b + src[s + row + 2] * e + src[s + row + 6] * g) * k + 0.5;
          if (!lock) tile[i + 3] = A + 0.5;
          if (dye) { const q = dye * m; const own = lock ? tile[i + 3] / ONE : 1; tile[i] += (R * own - tile[i]) * q + 0.5; tile[i + 1] += (G * own - tile[i + 1]) * q + 0.5; tile[i + 2] += (B * own - tile[i + 2]) * q + 0.5; if (!lock) tile[i + 3] += (ONE - tile[i + 3]) * q + 0.5; }
        }
      }
    });
  }

  /** Average of each pixel's surroundings, in place; the border repeats. A whole row at a time, also downwards. */
  boxBlur(buf, w, h, rad) {
    const W = w * 4; const k = 1 / (rad * 2 + 1); const line = new Float32Array(W); const sum = new Float64Array(W); const end = W - 4;
    for (let y = 0; y < h; y++) {
      const o = y * W; for (let i = 0; i < W; i++) line[i] = buf[o + i]; let r = 0; let g = 0; let b = 0; let a = 0;
      for (let i = -rad; i <= rad; i++) { const q = Math.min(w - 1, Math.max(0, i)) * 4; r += line[q]; g += line[q + 1]; b += line[q + 2]; a += line[q + 3]; }
      for (let i = 0; i < W; i += 4) { buf[o + i] = r * k; buf[o + i + 1] = g * k; buf[o + i + 2] = b * k; buf[o + i + 3] = a * k; let p = i + rad * 4 + 4; if (p > end) p = end; let q = i - rad * 4; if (q < 0) q = 0; r += line[p] - line[q]; g += line[p + 1] - line[q + 1]; b += line[p + 2] - line[q + 2]; a += line[p + 3] - line[q + 3]; }
    }
    if (!this.old || this.old.length < W * h) this.old = new Float32Array(W * h); const { old } = this; old.set(buf.subarray(0, W * h));
    for (let i = -rad; i <= rad; i++) { const o = Math.min(h - 1, Math.max(0, i)) * W; for (let x = 0; x < W; x++) sum[x] += old[o + x]; }
    for (let y = 0; y < h; y++) { const o = y * W; const p = Math.min(h - 1, y + rad + 1) * W; const q = Math.max(0, y - rad) * W; for (let x = 0; x < W; x++) { const v = sum[x]; buf[o + x] = v * k; sum[x] = v + old[p + x] - old[q + x]; } }
  }
}

/** Paints with a layer blend mode (SAI2's Effect Pen): the stroke builds up on its own sheet, which is
 * blended over what was there before. Strokes that mirror each other share `shared`. */
export class ModeStroke {
  constructor(raster, brush, color, opts = {}, shared = {}) {
    shared.wash ||= new Raster(raster.width, raster.height); shared.before ||= new Map(); Object.assign(this, { raster, shared, mode: brush.mode, lock: !!opts.lockAlpha });
    this.s = new Stroke(shared.wash, brush, color, { ...opts, lockAlpha: false }); this.dst = new Float32Array(TILE * TILE * 4); this.src = new Float32Array(TILE * TILE * 4);
  }

  to(...p) {
    const box = this.s.to(...p); if (!box) return null; const { wash, before } = this.shared; const { dst, src } = this;
    wash.forRect(...box, false, (own, tx, ty, ax, ay, bx, by) => {
      const key = tileKey(tx, ty); if (!before.has(key)) before.set(key, this.raster.tiles.get(key)?.slice() || null);
      const old = before.get(key); const out = this.raster.writable(tx, ty); const w = (bx - ax) * 4; const n = (bx - ax) * (by - ay); let k = 0;
      for (let y = ay; y < by; y++) for (let i = ((y - ty * TILE) * TILE + ax - tx * TILE) * 4, e = i + w; i < e; i++, k++) { src[k] = own[i] / ONE; dst[k] = old ? old[i] / ONE : 0; }
      blendBuffer(dst, src, n, this.mode, 1, this.lock); k = 0;
      for (let y = ay; y < by; y++) for (let i = ((y - ty * TILE) * TILE + ax - tx * TILE) * 4, e = i + w; i < e; i++, k++) out[i] = dst[k] * ONE + 0.5;
    });
    return box;
  }
}
/** Tools that can paint with a blend mode. The ones that mix colours do it themselves, without a ModeStroke. */
export const mixes = (b) => b.kind === 'brush' || b.kind === 'marker';
export const canBlend = (b) => (b.kind === 'pencil' || b.kind === 'scatter' || mixes(b)) && !b.binary;

/**
 * Stabilizer. Level 0 is off, 1–15 are light, 16–22 are SAI's S-1 to S-7.
 * The brush follows the pen like a weight on a spring, in fixed time steps, so the
 * result doesn't depend on how often the tablet reports.
 */
export class Stabilizer {
  /** The brush goes where the pen was on average over the last moments. Measured in SAI2 at level 13: 112 ms,
   *  at any speed. Levels above 15 are the S ones, which hold on for much longer (our own scale). */
  constructor(level) {
    this.size = level <= 0 ? 1 : Math.max(2, Math.round((level <= 15 ? level * 8.6 : 129 + (level - 15) * 45) / 4)); // samples, 4 ms each
    this.past = []; this.next = 0; this.sum = [0, 0, 0];
    this.pen = null;
    this.debt = 0;
  }

  /** Feeds a pen sample; returns the points the brush should visit. */
  push(x, y, pressure, time, tilt = null) {
    this.tilt = tilt;
    const pen = { x, y, pressure, time };
    if (!this.pen) { this.pen = pen; this.past = Array.from({ length: this.size }, () => [x, y, pressure]); this.sum = [x, y, pressure].map((v) => v * this.size); return [{ x, y, pressure, tilt }]; }
    if (this.size === 1) { this.pen = pen; return [{ x, y, pressure, tilt }]; }
    const out = [];
    const span = Math.max(1, time - this.pen.time);
    const steps = Math.min(200, Math.floor((this.debt + span) / 4));
    this.debt = steps === 200 ? 0 : this.debt + span - steps * 4;
    for (let i = 1; i <= steps; i++) out.push(this.step(lerp(this.pen.x, x, i / steps), lerp(this.pen.y, y, i / steps), lerp(this.pen.pressure, pressure, i / steps)));
    this.pen = pen;
    return out;
  }

  step(x, y, pressure) {
    const old = this.past[this.next]; const { sum, size } = this;
    sum[0] += x - old[0]; sum[1] += y - old[1]; sum[2] += pressure - old[2];
    old[0] = x; old[1] = y; old[2] = pressure; this.next = (this.next + 1) % size;
    return { x: sum[0] / size, y: sum[1] / size, pressure: sum[2] / size, tilt: this.tilt };
  }

  /** The pen was lifted: the brush travels the rest of the way. */
  finish() {
    const out = [];
    if (!this.pen || this.size === 1) return out;
    for (let i = 0; i < this.size; i++) out.push(this.step(this.pen.x, this.pen.y, this.pen.pressure));
    return out;
  }
}
