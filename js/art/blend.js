/* Layer blend modes.
 *
 * Every formula here was checked against pixels read from PaintTool SAI 2
 * (Preview 2024.11.23) for all 26 modes, with opaque and half-transparent paint
 * over an opaque backdrop: see tools/test-art.mjs. Half-transparent BACKDROPS use
 * the standard compositing equation and have not been compared yet.
 *
 * Eight modes are "special": the paint is faded toward the mode's neutral value
 * by its own alpha BEFORE blending, instead of mixing the blended result back in.
 * (Photoshop does the same when "Transparency Shapes Layer" is off.)
 *
 * No DOM and no app state in this file.
 */
const clamp = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const div = (a, b) => (b <= 0 ? (a > 0 ? 1 : 0) : clamp(a / b));

const separable = {
  multiply: (b, s) => b * s,
  screen: (b, s) => b + s - b * s,
  overlay: (b, s) => (b < 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s)),
  softLight: (b, s) => {
    if (s < 0.5) return b - (1 - 2 * s) * b * (1 - b);
    const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
    return b + (2 * s - 1) * (d - b);
  },
  hardLight: (b, s) => (s < 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s)),
  pinLight: (b, s) => (s < 0.5 ? Math.min(b, 2 * s) : Math.max(b, 2 * s - 1)),
  darken: (b, s) => (b < s ? b : s),
  lighten: (b, s) => (b > s ? b : s),
  exclude: (b, s) => b + s - 2 * b * s,
  subtract: (b, s) => clamp(b - s),
  divide: (b, s) => div(b, s)
};

/** (backdrop, paint, paint alpha) → final colour */
const special = {
  shade: (b, s, a) => clamp(b - a * (1 - s)),
  shine: (b, s, a) => clamp(b + a * s),
  shadeShine: (b, s, a) => clamp(b + a * (2 * s - 1)),
  burn: (b, s, a) => 1 - div(1 - b, 1 - a * (1 - s)),
  dodge: (b, s, a) => div(b, 1 - a * s),
  burnDodge: (b, s, a) => {
    if (a >= 1) { if (s <= 0) return 0; if (s >= 1) return 1; }
    const q = 0.5 + (s - 0.5) * a;
    return q < 0.5 ? 1 - div(1 - b, 2 * q) : div(b, 2 - 2 * q);
  },
  hardMix: (b, s, a) => {
    if (a >= 0.99999) return b >= 1 || (b > 0 && b + s >= 1 - 1e-6) ? 1 : 0;
    return clamp((b - a * (1 - s)) / (1 - a));
  },
  difference: (b, s, a) => Math.abs(b - a * s)
};

// --- Modes that need the three channels at once -----------------------------
const lum = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
const sat = (c) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);

function setLum(c, l) {
  const d = l - lum(c);
  const o = [c[0] + d, c[1] + d, c[2] + d];
  const min = Math.min(o[0], o[1], o[2]);
  const max = Math.max(o[0], o[1], o[2]);
  if (min < 0) for (let i = 0; i < 3; i++) o[i] = l + ((o[i] - l) * l) / (l - min);
  if (max > 1) for (let i = 0; i < 3; i++) o[i] = l + ((o[i] - l) * (1 - l)) / (max - l);
  return o;
}

function setSat(c, s) {
  const min = Math.min(c[0], c[1], c[2]);
  const range = Math.max(c[0], c[1], c[2]) - min;
  return range > 0 ? [((c[0] - min) * s) / range, ((c[1] - min) * s) / range, ((c[2] - min) * s) / range] : [0, 0, 0];
}

const whole = {
  darkenColor: (b, s) => (lum(s) < lum(b) ? s : b),
  lightenColor: (b, s) => (lum(s) > lum(b) ? s : b),
  hue: (b, s) => setLum(setSat(s, sat(b)), lum(b)),
  saturation: (b, s) => setLum(setSat(b, sat(s)), lum(b)),
  color: (b, s) => setLum(s, lum(b)),
  luminosity: (b, s) => setLum(b, lum(s))
};

/** Menu order and grouping of SAI 2. `null` is a separator. */
export const BLEND_MODES = [
  ['normal', 'Normal'], null,
  ['multiply', 'Multiply'], ['screen', 'Screen'], ['overlay', 'Overlay'], null,
  ['shade', 'Shade'], ['shine', 'Shine'], ['shadeShine', 'Shade/Shine'], null,
  ['burn', 'Burn'], ['dodge', 'Dodge'], ['burnDodge', 'Burn/Dodge'], null,
  ['softLight', 'Soft Light'], ['hardLight', 'Hard Light'], ['pinLight', 'Pin Light'], ['hardMix', 'Hard Mix'], null,
  ['darken', 'Darken'], ['lighten', 'Lighten'], ['darkenColor', 'Darken Color'], ['lightenColor', 'Lighten Color'], null,
  ['difference', 'Difference'], ['exclude', 'Exclude'], ['subtract', 'Subtract'], ['divide', 'Divide'], null,
  ['hue', 'Hue'], ['saturation', 'Saturation'], ['color', 'Color'], ['luminosity', 'Luminosity']
];

const bc = [0, 0, 0];
const sc = [0, 0, 0];

/**
 * Blends `src` onto `dst`, both premultiplied RGBA floats (0–1), `count` pixels.
 * @param {number} opacity layer opacity 0–1
 * @param {boolean} keepAlpha paint only where dst already has pixels (clipping groups)
 */
export function blendBuffer(dst, src, count, mode, opacity, keepAlpha = false) {
  // The three most common ones, written out: the same sums with the divisions cancelled
  if (mode === 'normal' || mode === 'multiply' || mode === 'screen') {
    const multiply = mode === 'multiply'; const screen = mode === 'screen';
    for (let i = 0, end = count * 4; i < end; i += 4) {
      const as = src[i + 3] * opacity; if (as <= 0) continue; const ab = dst[i + 3]; if (keepAlpha && ab <= 0) continue;
      const r = src[i] * opacity; const g = src[i + 1] * opacity; const b = src[i + 2] * opacity;
      if (multiply) { const k = keepAlpha ? 0 : 1 - ab; const keep = 1 - as; dst[i] = dst[i] * (keep + r) + r * k; dst[i + 1] = dst[i + 1] * (keep + g) + g * k; dst[i + 2] = dst[i + 2] * (keep + b) + b * k; } else {
        const k = keepAlpha ? ab : 1; if (screen) { dst[i] = dst[i] * (1 - r) + r * k; dst[i + 1] = dst[i + 1] * (1 - g) + g * k; dst[i + 2] = dst[i + 2] * (1 - b) + b * k; } else { const keep = 1 - as; dst[i] = dst[i] * keep + r * k; dst[i + 1] = dst[i + 1] * keep + g * k; dst[i + 2] = dst[i + 2] * keep + b * k; }
      }
      if (!keepAlpha) dst[i + 3] = as + ab - as * ab;
    }
    return;
  }
  const f = separable[mode];
  const g = special[mode];
  const h = whole[mode];
  for (let i = 0, end = count * 4; i < end; i += 4) {
    const as = src[i + 3] * opacity;
    if (as <= 0) continue;
    const ab = dst[i + 3];
    if (keepAlpha && ab <= 0) continue;
    const outside = keepAlpha ? 0 : (1 - ab) * opacity;
    if (ab <= 0 || !(f || g || h)) {
      // Normal
      const keep = 1 - as;
      const add = keepAlpha ? ab * opacity : opacity;
      dst[i] = dst[i] * keep + src[i] * add;
      dst[i + 1] = dst[i + 1] * keep + src[i + 1] * add;
      dst[i + 2] = dst[i + 2] * keep + src[i + 2] * add;
    } else if (h) {
      for (let k = 0; k < 3; k++) { bc[k] = dst[i + k] / ab; sc[k] = src[i + k] / src[i + 3]; }
      const o = h(bc, sc);
      for (let k = 0; k < 3; k++) dst[i + k] = dst[i + k] * (1 - as) + src[i + k] * outside + o[k] * as * ab;
    } else {
      const inv = 1 / src[i + 3];
      for (let k = i; k < i + 3; k++) {
        const b = dst[k] / ab;
        const s = src[k] * inv;
        dst[k] = g ? src[k] * outside + ab * g(b, s, as) : dst[k] * (1 - as) + src[k] * outside + as * ab * f(b, s);
      }
    }
    if (!keepAlpha) dst[i + 3] = as + ab - as * ab;
  }
}
