/* Reads PSD files (8 or 16 bits; RGB, CMYK or gray) and writes them (RGB, 8 or 16 bits): layers, folders,
 * masks, clipping, blend modes. Text and effects are written as pixels, so every program shows them.
 * What only this app understands (editable text, effects, adjustment layers, linework, rulers) goes in an image
 * resource of our own, which other programs skip. It is used again only for layers whose pixels didn't change.
 * No DOM in this file.
 */
import { Raster, ONE, TILE, tileKey, keyX, keyY, maskAt } from './tiles.js';
import { ArtDocument } from './document.js';
import { effectReach, paintUnder } from './effects.js';

const MODES = {
  pass: 'pass', normal: 'norm', multiply: 'mul ', screen: 'scrn', overlay: 'over', shade: 'lbrn', shine: 'lddg', shadeShine: 'lLit', burn: 'idiv', dodge: 'div ', burnDodge: 'vLit', softLight: 'sLit', hardLight: 'hLit', pinLight: 'pLit', hardMix: 'hMix',
  darken: 'dark', lighten: 'lite', darkenColor: 'dkCl', lightenColor: 'lgCl', difference: 'diff', exclude: 'smud', subtract: 'fsub', divide: 'fdiv', hue: 'hue ', saturation: 'sat ', color: 'colr', luminosity: 'lum '
};
const FROM = Object.fromEntries(Object.entries(MODES).map(([a, b]) => [b, a]));
/** These fade by opacity before blending: Photoshop calls it "Transparency Shapes Layer" off. */
const SPECIAL = new Set(['shade', 'shine', 'shadeShine', 'burn', 'dodge', 'burnDodge', 'hardMix', 'difference']);

const OURS = 4711; // resource ids 4000–4999 are free for plug-ins
const EXTRA = ['text', 'lines', 'fx', 'adjust', 'collage', 'locked', 'lockPaint', 'lockMove', 'source'];
/** Fingerprint of a layer's place and samples. of(c): samples of a channel (−1 = opacity), `step` apart from `from(c)`. */
function mark({ x, y, w, h }, of) {
  let k = 2166136261; const add = (v) => { k = Math.imul(k ^ v, 16777619); }; if (w > 0 && h > 0) [x, y, w, h].forEach(add); else return k >>> 0;
  for (const c of [-1, 0, 1, 2, 3]) { const [a, from, step] = of(c); if (a) for (let i = 0, n = w * h, j = from; i < n; i++, j += step) k = Math.imul(k ^ a[j], 16777619); } return k >>> 0;
}

class Out {
  constructor() { this.b = new Uint8Array(1 << 20); this.v = new DataView(this.b.buffer); this.n = 0; }
  room(k) { if (this.n + k <= this.b.length) return; const b = new Uint8Array(Math.max(this.b.length * 2, this.n + k)); b.set(this.b.subarray(0, this.n)); this.b = b; this.v = new DataView(b.buffer); }
  u8(x) { this.room(1); this.b[this.n++] = x; } u16(x) { this.room(2); this.v.setUint16(this.n, x); this.n += 2; } u32(x) { this.room(4); this.v.setUint32(this.n, x); this.n += 4; } i32(x) { this.room(4); this.v.setInt32(this.n, x); this.n += 4; }
  str(s) { for (const c of s) this.u8(c.charCodeAt(0)); } bytes(a) { this.room(a.length); this.b.set(a, this.n); this.n += a.length; }
  /** Writes a length before whatever fn writes, padded. */
  block(fn, pad = 1) { this.u32(0); const at = this.n; fn(); while ((this.n - at) % pad) this.u8(0); this.v.setUint32(at - 4, this.n - at); }
}
function packBits(row, out) {
  const n = row.length; let i = 0;
  while (i < n) {
    let run = 1; while (run < 128 && i + run < n && row[i + run] === row[i]) run++;
    if (run > 2) { out.push(257 - run, row[i]); i += run; continue; }
    const from = i; i += run; while (i < n && i - from < 128 && !(i + 2 < n && row[i] === row[i + 1] && row[i] === row[i + 2])) i++;
    out.push(i - from - 1); for (let k = from; k < i; k++) out.push(row[k]);
  }
}
/** One RLE channel: compression word, row lengths, rows. */
function channel(data, w, h, c, step) {
  const o = new Out(); o.u16(1); const lens = []; const body = []; const deep = data instanceof Uint16Array; const row = new Uint8Array(deep ? w * 2 : w);
  for (let y = 0; y < h; y++) { if (deep) for (let x = 0, i = y * w * step + c; x < w; x++, i += step) { row[x * 2] = data[i] >> 8; row[x * 2 + 1] = data[i] & 255; } else for (let x = 0; x < w; x++) row[x] = data[(y * w + x) * step + c]; const s = []; packBits(row, s); lens.push(s.length); body.push(Uint8Array.from(s)); }
  for (const l of lens) o.u16(l); for (const b of body) o.bytes(b); return o.b.slice(0, o.n);
}

/** Premultiplied 0–32768 → straight 0–65535 */
function straight16(s) { const d = new Uint16Array(s.length); for (let i = 0; i < s.length; i += 4) { const a = s[i + 3]; if (!a) continue; const k = 65535 / a; d[i] = Math.min(65535, s[i] * k + 0.5); d[i + 1] = Math.min(65535, s[i + 1] * k + 0.5); d[i + 2] = Math.min(65535, s[i + 2] * k + 0.5); d[i + 3] = Math.min(65535, a * 65535 / ONE + 0.5); } return d; }

/** RGBA → CMYKA, the inks stored upside down as PSD wants (full = no ink). All the grey goes to black ink, so it
 * reads back as the same colour; there is no colour profile, so other programs may show it a little different. */
function inked(s) { const TOP = s instanceof Uint16Array ? 65535 : 255; const n = s.length / 4; const d = new (TOP > 255 ? Uint16Array : Uint8Array)(n * 5); for (let i = 0, a = 0, b = 0; i < n; i++, a += 4, b += 5) { const k = Math.max(s[a], s[a + 1], s[a + 2]); for (let c = 0; c < 3; c++) d[b + c] = k ? (s[a + c] * TOP) / k + 0.5 : TOP; d[b + 3] = k; d[b + 4] = s[a + 3]; } return d; }

/** @returns {Uint8Array} */
export function writePsd(doc, { deep = false, cmyk = false } = {}) {
  const N = cmyk ? 5 : 4; const A = N - 1; // samples per pixel, opacity last
  const o = new Out(); const { width: W, height: H } = doc; const list = [];
  const pixels = (raster) => { const p = plain(raster); if (cmyk && p.w) p.data = inked(p.data); return p; };
  const plain = (raster) => { const b = raster.bounds(); return b ? { x: b[0], y: b[1], w: b[2] - b[0], h: b[3] - b[1], data: deep ? straight16(raster.copy(b[0], b[1], b[2] - b[0], b[3] - b[1])) : raster.toRGBA8(b[0], b[1], b[2] - b[0], b[3] - b[1]) } : { x: 0, y: 0, w: 0, h: 0, data: [] }; };
  const maskOf = (l) => {
    if (!l.mask) return null; const b = l.mask.bounds(); if (!b) return { x: 0, y: 0, w: 0, h: 0, data: [], off: !l.maskOn }; const w = b[2] - b[0]; const h = b[3] - b[1]; const TOP = deep ? 65535 : 255; const data = new (deep ? Uint16Array : Uint8Array)(w * h).fill(TOP);
    l.mask.forRect(...b, false, (t, tx, ty, ax, ay, bx, by) => { for (let y = ay; y < by; y++) for (let x = ax; x < bx; x++) data[(y - b[1]) * w + x - b[0]] = Math.round(maskAt(t, ((y & 63) * TILE + (x & 63)) * 4) * TOP); });
    return { x: b[0], y: b[1], w, h, data, off: !l.maskOn };
  };
  const under = (l) => doc.bake((key) => { const buf = new Float32Array(TILE * TILE * 4); const pad = effectReach(l.fx); return paintUnder(buf, l.fx, doc.opacityAround(l, key, pad), pad) ? buf : null; });
  // Rasters that the file would only have with the effects already in them
  const loose = []; let looseSize = 0; const keep = (r) => { const b = r?.bounds(); if (!b) return null; const [x, y] = b; const w = b[2] - x; const h = b[3] - y; const data = straight16(r.copy(x, y, w, h)); const len = [0, 1, 2, 3].map((c) => { const d = channel(data, w, h, c, 4); loose.push(d); looseSize += d.length; return d.length; }); return { x, y, w, h, len }; };
  const extraOf = (l) => { const e = {}; for (const k of EXTRA) if (l[k]) e[k] = l[k]; if (l.id === doc.activeId) e.active = true; if (l.fx && l.raster) { e.raster = keep(l.raster) || true; if (l.mask) { e.mask = keep(l.mask) || true; e.maskOn = l.maskOn; } const far = l.beyond && keep(l.beyond); if (far) e.beyond = { ...far, bw: l.beyond.width, bh: l.beyond.height }; } return e; };
  const add = (l) => {
    const base = { extra: extraOf(l),  name: l.name, mode: l.mode, opacity: l.opacity, clip: l.clip, hidden: !l.visible, lockAlpha: l.lockAlpha };
    if (l.kind === 'folder') {
      if (l.fx?.shadow || l.fx?.outline) list.push({ ...base, extra: { skip: true }, name: `${l.name} effects`, mode: 'normal', lockAlpha: false, px: pixels(under(l)) });
      list.push({ name: '</Layer group>', section: 3, mode: 'normal', opacity: 1, px: pixels(new Raster(W, H)) }); doc.children(l.id).forEach(add); list.push({ ...base, section: l.open ? 1 : 2, px: pixels(new Raster(W, H)), mask: maskOf(l) }); return;
    }
    // An adjustment layer is an empty one for other programs; their merged picture still shows it
    if (l.adjust) { list.push({ ...base, mode: l.mode, px: pixels(new Raster(W, H)), mask: maskOf(l) }); return; }
    // Paint outside the canvas goes along: a PSD layer may be larger than the picture
    if (!l.fx && l.beyond) { const big = doc.wide(l); const [mx, my] = doc.margins(big); const px = pixels(big); px.x -= mx; px.y -= my; list.push({ ...base, px, mask: maskOf(l) }); return; }
    const raster = l.fx ? doc.bake((key) => { const b = new Float32Array(TILE * TILE * 4); return doc.composeGroup([{ ...l, visible: true, opacity: 1, mode: 'normal', clip: false }], b, key) ? b : null; }) : l.raster;
    list.push({ ...base, px: pixels(raster), mask: l.fx ? null : maskOf(l) });
  };
  doc.children(0).forEach(add);
  o.str('8BPS'); o.u16(1); for (let i = 0; i < 6; i++) o.u8(0); o.u16(N); o.u32(H); o.u32(W); o.u16(deep ? 16 : 8); o.u16(cmyk ? 4 : 3); o.u32(0);
  o.block(() => { // image resources: only ours
    const { back, ...guides } = doc.guides || {}; const json = new TextEncoder().encode(JSON.stringify({ v: 1, guides: guides.symmetry ? guides : null, layers: list.map((l) => ({ ...l.extra, mark: mark(l.px, (c) => (c === A ? [] : [l.px.data, c < 0 ? A : c, N])) })) }));
    o.str('8BIM'); o.u16(OURS); o.u16(0); o.block(() => { o.u32(json.length); o.bytes(json); for (const d of loose) o.bytes(d); }, 2);
  });
  o.block(() => {
    const layers = () => {
      o.v.setInt16((o.u16(0), o.n - 2), -list.length); // negative: the merged picture has transparency
      const data = [];
      for (const l of list) {
        const { x, y, w, h } = l.px; const ch = [-1, 0, 1, 2, 3].slice(0, N).map((id) => [id, w ? channel(l.px.data, w, h, id < 0 ? A : id, N) : Uint8Array.of(0, 0)]); if (l.mask) ch.push([-2, l.mask.w ? channel(l.mask.data, l.mask.w, l.mask.h, 0, 1) : Uint8Array.of(0, 0)]); data.push(...ch.map((c) => c[1]));
        o.i32(y); o.i32(x); o.i32(y + h); o.i32(x + w); o.u16(ch.length); for (const [id, d] of ch) { o.u16(id & 0xffff); o.u32(d.length); }
        o.str('8BIM'); o.str(l.section === 1 || l.section === 2 ? (l.mode === 'pass' ? 'norm' : MODES[l.mode]) : MODES[l.mode] || 'norm'); o.u8(Math.round(l.opacity * 255)); o.u8(l.clip ? 1 : 0); o.u8((l.lockAlpha ? 1 : 0) | (l.hidden ? 2 : 0) | 8 | (l.section ? 16 : 0)); o.u8(0);
        o.block(() => {
          const m = l.mask; if (m) o.block(() => { o.i32(m.y); o.i32(m.x); o.i32(m.y + m.h); o.i32(m.x + m.w); o.u8(255); o.u8(m.off ? 2 : 0); o.u16(0); }); else o.u32(0);
          o.u32(0); const name = [...l.name].map((c) => (c.charCodeAt(0) < 128 ? c : '?')).join('').slice(0, 250); o.u8(name.length); o.str(name); for (let k = (4 - ((name.length + 1) % 4)) % 4; k > 0; k--) o.u8(0);
          const tag = (key, fn) => { o.str('8BIM'); o.str(key); o.block(fn, 4); };
          tag('luni', () => { o.u32(l.name.length); for (let i = 0; i < l.name.length; i++) o.u16(l.name.charCodeAt(i)); });
          if (l.section) tag('lsct', () => { o.u32(l.section); if (l.section < 3) { o.str('8BIM'); o.str(MODES[l.mode] || 'norm'); } });
          if (SPECIAL.has(l.mode)) tag('tsly', () => o.u32(0));
        });
      }
      for (const d of data) o.bytes(d);
    };
    // With 16 bits the layers go in a block of their own, after the empty usual one
    if (deep) { o.u32(0); o.u32(0); o.str('8BIM'); o.str('Lr16'); o.block(layers, 4); } else { o.block(layers, 4); o.u32(0); }
  });
  // Merged picture, on white as other programs expect behind the alpha
  const flat = deep && doc.bake((key) => doc.composite(key)); const all = deep ? null : doc.mergedRGBA8(); const rows = []; const lens = []; const row = new Uint8Array(deep ? W * 2 : W);
  for (let c = 0; c < N; c++) for (let y = 0; y < H; y++) {
    if (cmyk) { const s = deep ? flat.copy(0, y, W, 1) : null; const q = deep ? new Uint16Array(W * 4) : new Uint8Array(W * 4); for (let x = 0; x < W; x++) for (let k = 0; k < 4; k++) { const i = x * 4; const e = (y * W + x) * 4; q[i + k] = deep ? Math.min(65535, Math.round(((k === 3 ? s[i + 3] : s[i + k] + ONE - s[i + 3]) * 65535) / ONE)) : k === 3 ? all[e + 3] : (all[e + k] * all[e + 3]) / 255 + 255 - all[e + 3] + 0.5; } const d = inked(q); for (let x = 0; x < W; x++) { const v = d[x * 5 + c]; if (deep) { row[x * 2] = v >> 8; row[x * 2 + 1] = v & 255; } else row[x] = v; } } else if (deep) { const s = flat.copy(0, y, W, 1); for (let x = 0; x < W; x++) { const v = Math.min(65535, Math.round((c === 3 ? s[x * 4 + 3] : s[x * 4 + c] + ONE - s[x * 4 + 3]) * 65535 / ONE)); row[x * 2] = v >> 8; row[x * 2 + 1] = v & 255; } } else for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; const a = all[i + 3] / 255; row[x] = c === 3 ? all[i + 3] : all[i + c] * a + 255 * (1 - a); }
    const s = []; packBits(row, s); lens.push(s.length); rows.push(Uint8Array.from(s)); }
  o.u16(1); for (const l of lens) o.u16(l); for (const r of rows) o.bytes(r);
  return o.b.slice(0, o.n);
}

export const isPsd = (b) => b.length > 26 && b[0] === 0x38 && b[1] === 0x42 && b[2] === 0x50 && b[3] === 0x53;

const LEN = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258]; const LEN_X = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577]; const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
/** Lookup table of a Huffman code: next bits → symbol * 16 + length. */
function huffman(lengths) {
  const max = Math.max(1, ...lengths); const table = new Uint16Array(1 << max); let code = 0;
  for (let n = 1; n <= max; n++) { for (let s = 0; s < lengths.length; s++) if (lengths[s] === n) { let r = 0; for (let i = 0; i < n; i++) r |= ((code >> i) & 1) << (n - 1 - i); for (let i = r; i < table.length; i += 1 << n) table[i] = s * 16 + n; code++; } code <<= 1; } return { table, max };
}
/** ZIP (zlib) data into exactly `size` bytes. The browser's own unzipper only works asynchronously. */
export function inflate(src, size) {
  const out = new Uint8Array(size); let p = 2; let n = 0; let hold = 0; let have = 0; const bad = () => new Error('This PSD has damaged data');
  const bits = (k) => { while (have < k) { if (p >= src.length + 4) throw bad(); hold |= (src[p++] || 0) << have; have += 8; } const x = hold & ((1 << k) - 1); hold >>>= k; have -= k; return x; };
  const symbol = ({ table, max }) => { while (have < max) { if (p >= src.length + 4) throw bad(); hold |= (src[p++] || 0) << have; have += 8; } const e = table[hold & ((1 << max) - 1)]; const k = e & 15; if (!k) throw bad(); hold >>>= k; have -= k; return e >> 4; };
  for (let last = 0; !last && n < size;) {
    last = bits(1); const type = bits(2); if (type === 3) throw bad();
    if (type === 0) { p -= have >> 3; hold = have = 0; const k = src[p] | (src[p + 1] << 8); p += 4; out.set(src.subarray(p, p + Math.min(k, size - n)), n); p += k; n += k; continue; }
    let lit; let dist;
    if (type === 1) { lit = huffman(Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))); dist = huffman(new Array(30).fill(5)); } else {
      const nl = bits(5) + 257; const nd = bits(5) + 1; const nc = bits(4) + 4; const cl = new Array(19).fill(0); for (let i = 0; i < nc; i++) cl[ORDER[i]] = bits(3); const ct = huffman(cl); const all = [];
      while (all.length < nl + nd) { const s = symbol(ct); if (s < 16) all.push(s); else { const v = s === 16 ? all.at(-1) : 0; for (let k = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7); k > 0; k--) all.push(v); } } lit = huffman(all.slice(0, nl)); dist = huffman(all.slice(nl, nl + nd));
    }
    for (;;) { const s = symbol(lit); if (s === 256) break; if (s < 256) { if (n < size) out[n] = s; n++; if (n > size) break; continue; } const len = LEN[s - 257] + bits(LEN_X[s - 257]); const d = symbol(dist); const back = DIST[d] + bits(d < 4 ? 0 : (d >> 1) - 1); if (back > n) throw bad(); for (let k = 0; k < len && n < size; k++, n++) out[n] = out[n - back]; if (n >= size) break; }
  }
  return out;
}

/** @param {Uint8Array} bytes */
export function readPsd(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let p = 0;
  const u8 = () => v.getUint8(p++); const u16 = () => { p += 2; return v.getUint16(p - 2); }; const i16 = () => { p += 2; return v.getInt16(p - 2); }; const u32 = () => { p += 4; return v.getUint32(p - 4); }; const i32 = () => { p += 4; return v.getInt32(p - 4); }; const str = (n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(u8()); return s; };
  if (!isPsd(bytes)) throw new Error('This is not a PSD file');
  p = 4; if (u16() !== 1) throw new Error('Very large PSB files are not supported'); p += 6; const channels = u16(); const H = u32(); const W = u32(); const depth = u16(); const mode = u16();
  const inks = { 1: 1, 3: 3, 4: 4 }[mode]; if ((depth !== 8 && depth !== 16) || !inks) throw new Error('Only RGB, CMYK or gray PSD files of 8 or 16 bits can be opened. Save it again as RGB.'); const deep = depth === 16; const TOP = deep ? 65535 : 255;
  if (W > 8000 || H > 8000) throw new Error('This file is larger than 8000 px');
  const skip = () => { const n = u32(); p += n; }; // read first: the length itself moves p
  skip(); let ours = null; { const end = p + 4 + v.getUint32(p); p += 4; try { while (p + 12 <= end) { p += 4; const id = u16(); const n = u8(); p += n + (n % 2 ? 0 : 1); const size = u32(); if (id === OURS) { const k = v.getUint32(p); ours = { ...JSON.parse(new TextDecoder().decode(bytes.subarray(p + 4, p + 4 + k))), at: p + 4 + k }; } p += size + (size % 2); } } catch { ours = null; } p = end; }
  const planes = (w, h, end, deep = depth === 16) => { // one channel → samples, 0 to TOP
    const kind = u16(); const line = w * (deep ? 2 : 1); let out = new Uint8Array(line * h); const samples = () => { if (!deep) return out; const s = new Uint16Array(w * h); for (let i = 0; i < s.length; i++) s[i] = (out[i * 2] << 8) | out[i * 2 + 1]; return s; }; if (!w || !h) return samples();
    if (kind === 0) { out.set(bytes.subarray(p, p + line * h)); return samples(); }
    if (kind === 2 || kind === 3) { out = inflate(bytes.subarray(p, end), line * h); const s = samples(); if (kind === 3) for (let y = 0; y < h; y++) for (let x = 1, i = y * w + 1; x < w; x++, i++) s[i] += s[i - 1]; return s; } // 3: each sample is the difference with the one before
    if (kind !== 1) throw new Error('This PSD uses a compression that is not supported');
    let q = p + h * 2; for (let y = 0; y < h; y++) { const stop = q + v.getUint16(p + y * 2); let x = y * line; const xe = x + line; while (q < stop && q < end) { const n = v.getInt8(q++); if (n >= 0) { for (let k = 0; k <= n && x < xe; k++) out[x++] = bytes[q + k]; q += n + 1; } else if (n !== -128) { const b = bytes[q++]; for (let k = 0; k < 1 - n && x < xe; k++) out[x++] = b; } } q = stop; } return samples();
  };
  const doc = new ArtDocument(W, H, { empty: true }); const sectionEnd = p + 4 + v.getUint32(p); p += 4; const records = [];
  const infoEnd = sectionEnd - p > 4 ? p + 4 + v.getUint32(p) : sectionEnd; let found = sectionEnd - p > 4 && u32() > 0;
  if (!found && deep && infoEnd < sectionEnd) { // with 16 bits the layers are in a block of their own, further on
    p = infoEnd; skip(); while (p + 12 <= sectionEnd) { p += 4; const tag = str(4); const size = u32(); if (tag === 'Lr16') { found = size > 0; break; } p += size + ((4 - (size % 4)) % 4); }
  }
  if (found) {
    const count = Math.abs(i16());
    for (let n = 0; n < count; n++) {
      const top = i32(); const left = i32(); const bottom = i32(); const right = i32(); const ch = Array.from({ length: u16() }, () => [i16(), u32()]); p += 4; const key = str(4); const opacity = u8() / 255; const clip = !!u8(); const flags = u8(); p++;
      const end = p + 4 + v.getUint32(p); p += 4; const r = { x: left, y: top, w: right - left, h: bottom - top, ch, mode: FROM[key] || 'normal', opacity, clip, lockAlpha: !!(flags & 1), visible: !(flags & 2), section: 0, mask: null, name: '' };
      const mEnd = p + 4 + v.getUint32(p); p += 4; if (mEnd - p >= 18) { const a = i32(); const b = i32(); const c = i32(); const d = i32(); const fill = u8(); r.mask = { x: b, y: a, w: d - b, h: c - a, fill, on: !(u8() & 2) }; } p = mEnd; skip();
      const len = u8(); r.name = str(len); p += (4 - ((len + 1) % 4)) % 4;
      while (p + 12 <= end) { p += 4; const tag = str(4); const size = u32(); const next = p + size + (size % 2); if (tag === 'luni') { const k = u32(); let s = ''; for (let i = 0; i < k; i++) s += String.fromCharCode(u16()); r.name = s.replace(/\0+$/, ''); } if (tag === 'lsct' || tag === 'lsdk') { r.section = u32(); if (size >= 12) { p += 4; r.mode = FROM[str(4)] || 'normal'; } } p = next; }
      p = end; records.push(r);
    }
    for (const r of records) { r.data = new Map(); for (const [id, len] of r.ch) { const end = p + len; const m = id === -2; const w = m ? r.mask?.w || 0 : r.w; const h = m ? r.mask?.h || 0 : r.h; if (id >= -2 && id < inks && len >= 2) r.data.set(id, planes(w, h, end)); p = end; } }
  }
  p = sectionEnd;
  const open = [0]; const place = (of, x, y, w, h, r = new Raster(W, H)) => { // of(c): samples of a channel, or nothing
    if (w <= 0 || h <= 0) return r; const n = w * h; let [red, green, blue] = inks === 1 ? [of(0), of(0), of(0)] : [of(0), of(1), of(2)]; const a = of(-1);
    if (inks === 4) { const k = of(3); const ink = (c) => { const s = new (deep ? Uint16Array : Uint8Array)(n); for (let i = 0; i < n; i++) s[i] = (c ? c[i] : TOP) * (k ? k[i] : TOP) / TOP + 0.5; return s; }; [red, green, blue] = [ink(red), ink(green), ink(blue)]; } // stored upside down: full = no ink. Colours are close, not exact
    if (deep) { const d = new Uint16Array(n * 4); for (let i = 0, o = 0; i < n; i++, o += 4) { const al = a ? a[i] / TOP : 1; const k = al * ONE / TOP; if (red) d[o] = red[i] * k + 0.5; if (green) d[o + 1] = green[i] * k + 0.5; if (blue) d[o + 2] = blue[i] * k + 0.5; d[o + 3] = al * ONE + 0.5; } r.paste(x, y, w, h, d); r.version++; r.prune(); return r; }
    const d = new Uint8ClampedArray(n * 4); for (let i = 0, o = 0; i < n; i++, o += 4) { if (red) d[o] = red[i]; if (green) d[o + 1] = green[i]; if (blue) d[o + 2] = blue[i]; d[o + 3] = a ? a[i] : 255; } r.putRGBA8(d, w, h, x, y); return r;
  };
  const maskFrom = (r) => {
    const m = r.mask; if (!m) return {}; const d = r.data.get(-2); const out = new Raster(W, H);
    if (m.fill < 255) out.forRect(0, 0, W, H, true, (t, tx, ty, ax, ay, bx, by) => { for (let y = ay; y < by; y++) for (let x = ax; x < bx; x++) t[((y & 63) * TILE + (x & 63)) * 4 + 3] = ONE; });
    if (d) out.forRect(m.x, m.y, m.x + m.w, m.y + m.h, true, (t, tx, ty, ax, ay, bx, by) => { for (let y = ay; y < by; y++) for (let x = ax; x < bx; x++) { const i = ((y & 63) * TILE + (x & 63)) * 4; t[i] = t[i + 1] = t[i + 2] = 0; t[i + 3] = ONE * (1 - d[(y - m.y) * m.w + x - m.x] / TOP); } });
    out.prune(); return { mask: out, maskOn: m.on };
  };
  // Our own data, where the pixels are still the ones it was saved with
  if (ours?.layers?.length === records.length) records.forEach((r, i) => { const e = ours.layers[i]; if (e.mark === mark(r, (c) => [r.data.get(c), 0, 1])) r.extra = e; }); else ours = null;
  let at = ours?.at || 0; const loose = (e, rw = W, rh = H) => { if (!e || e === true) return new Raster(rw, rh); const { x, y, w, h, len } = e; const d = new Uint16Array(w * h * 4); const was = p; len.forEach((n, c) => { p = at; const s = planes(w, h, at + n, true); at += n; for (let i = 0; i < s.length; i++) d[i * 4 + c] = s[i]; }); const r = new Raster(rw, rh); for (let i = 0; i < d.length; i += 4) { const k = d[i + 3] * ONE / 65535 / 65535; for (let c = 0; c < 3; c++) d[i + c] = d[i + c] * k + 0.5; d[i + 3] = d[i + 3] * ONE / 65535 + 0.5; } r.paste(x, y, w, h, d); r.prune(); p = was; return r; };
  let active = 0; const extras = new Map(); if (ours) ours.layers.forEach((e, i) => { const own = {}; for (const k of EXTRA) if (e[k]) own[k] = e[k]; if (e.raster) own.raster = loose(e.raster); if (e.mask) { own.mask = loose(e.mask); own.maskOn = e.maskOn; } if (e.beyond) own.beyond = loose(e.beyond, e.beyond.bw, e.beyond.bh); extras.set(records[i], records[i].extra ? own : null); });
  for (const r of records) {
    if (r.extra?.skip) continue; const extra = extras.get(r) || {};
    if (r.section === 3) { const f = doc.makeLayer({ kind: 'folder', parent: open.at(-1) }); open.push(f.id); doc.layers.push(f); continue; } // the end marker comes first
    const props = { name: r.name || 'Layer', visible: r.visible, opacity: r.opacity, clip: r.clip, ...maskFrom(r) };
    if (r.section === 1 || r.section === 2) { const id = open.length > 1 ? open.pop() : 0; const f = doc.layers.find((l) => l.id === id); if (f) { Object.assign(f, props, { mode: r.mode, open: r.section === 1 }, extra); if (r.extra?.active) active = f.id; } continue; }
    doc.layers.push(doc.makeLayer({ ...props, parent: open.at(-1), mode: r.mode === 'pass' ? 'normal' : r.mode, lockAlpha: r.lockAlpha, ...doc.placed(r.x, r.y, r.w, r.h, (to, x, y) => place((c) => r.data.get(c), x, y, r.w, r.h, to)), ...extra })); if (r.extra?.active) active = doc.layers.at(-1).id;
  }
  if (!doc.layers.some((l) => l.kind === 'layer')) {
    // No layers: use the merged picture
    const all = planes(W, H * channels, bytes.length); const n = W * H; const of = (c) => { const k = c < 0 ? inks : c; return k < channels ? all.subarray(k * n, k * n + n) : null; };
    doc.layers.push(doc.makeLayer({ name: 'Background', raster: place(of, 0, 0, W, H) }));
  }
  doc.kids = null; doc.activeId = active || doc.layers.filter((l) => l.kind === 'layer').at(-1).id; if (ours?.guides) doc.guides = ours.guides; doc.deep = deep; doc.dirtyAll(); return doc;
}
export { keyX, keyY, tileKey };
