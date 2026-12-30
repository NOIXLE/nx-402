#!/usr/bin/env node
// Draws the NX-402 icon (an "NX" monogram in plain sans-serif strokes) and writes icons/icon.svg and the PWA's PNG icons.
// No dependencies: rasterizes and encodes the PNG by hand.
//   node tools/generate-icons.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BG = [0x1c, 0x22, 0x2c];
const WHITE = [0xf4, 0xf6, 0xfa];
const BLUE = [0x60, 0xa5, 0xfa];
// The letters, on a 192 px side. Every stroke has the same weight; diagonals are cut level with the letters.
const TOP = 61; const BOTTOM = 131; const WEIGHT = 13; const N = [33, 85]; const X = [99, 159];
/** Slanted stroke from (a, TOP) to (b, BOTTOM): its outer corners sit at a and b. */
function slant(a, b) {
  const h = BOTTOM - TOP; let w = WEIGHT; for (let i = 0; i < 20; i++) w = WEIGHT * Math.hypot(Math.abs(b - a) - w, h) / h;
  const s = Math.sign(b - a) * w; return [[a, TOP], [a + s, TOP], [b, BOTTOM], [b - s, BOTTOM]];
}
const bar = (x) => [[x, TOP], [x + WEIGHT, TOP], [x + WEIGHT, BOTTOM], [x, BOTTOM]];
const SHAPES = [
  { color: BLUE, points: slant(X[1], X[0]) },
  { color: WHITE, points: slant(X[0], X[1]) }, { color: WHITE, points: bar(N[0]) }, { color: WHITE, points: slant(N[0], N[1]) }, { color: WHITE, points: bar(N[1] - WEIGHT) }
];

function renderSVG() {
  const hex = (c) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  const n = (v) => String(Math.round(v * 100) / 100);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192"><rect width="192" height="192" rx="44" fill="${hex(BG)}"/>${SHAPES.map((s) => `<path fill="${hex(s.color)}" d="M${s.points.map((p) => p.map(n).join(' ')).join('L')}Z"/>`).join('')}</svg>\n`;
}
const inside = (pts, x, y) => { let sign = 0; for (let i = 0; i < pts.length; i++) { const [ax, ay] = pts[i]; const [bx, by] = pts[(i + 1) % pts.length]; const c = (bx - ax) * (y - ay) - (by - ay) * (x - ax); if (c && sign && Math.sign(c) !== sign) return false; if (c) sign = Math.sign(c); } return true; };

/**
 * @param size     side length in px
 * @param radius   background corner radius (fraction of the side; 0 = full square)
 * @param spread   logo scale vs. the original design (maskable < 1 to fit the safe zone)
 */
function renderIcon(size, { radius = 44 / 192, spread = 1 } = {}) {
  const SS = 4; // 4×4 supersampling for antialiasing
  const px = new Uint8Array(size * size * 4);
  const u = size / 192;
  const shapes = [...SHAPES].reverse(); // the last one drawn is on top
  const rr = radius * size;

  const insideRoundRect = (x, y) => {
    if (rr <= 0) return true;
    const dx = Math.max(rr - x, 0, x - (size - rr));
    const dy = Math.max(rr - y, 0, y - (size - rr));
    return dx * dx + dy * dy <= rr * rr;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const fx = x + (sx + 0.5) / SS, fy = y + (sy + 0.5) / SS;
          if (!insideRoundRect(fx, fy)) continue;
          let cr = BG[0], cg = BG[1], cb = BG[2];
          const lx = 96 + (fx / u - 96) / spread, ly = 96 + (fy / u - 96) / spread;
          const top = shapes.find((q) => inside(q.points, lx, ly));
          if (top) [cr, cg, cb] = top.color;
          r += cr; g += cg; b += cb; a += 255;
        }
      }
      const n = SS * SS, o = (y * size + x) * 4;
      // Non-premultiplied color
      px[o] = a ? Math.round((r / a) * 255) : 0;
      px[o + 1] = a ? Math.round((g / a) * 255) : 0;
      px[o + 2] = a ? Math.round((b / a) * 255) : 0;
      px[o + 3] = Math.round(a / n);
    }
  }
  return encodePNG(size, size, px);
}

// --- Minimal PNG encoder (8-bit RGBA) ---
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePNG(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;  // bits per channel
  ihdr[9] = 6;  // RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0; // filter: none
    Buffer.from(rgba.buffer, y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

const outputs = [
  ['icons/icon.svg', Buffer.from(renderSVG())],
  ['icons/icon-192.png', renderIcon(192)],
  ['icons/icon-512.png', renderIcon(512)],
  // Maskable: full-bleed background, logo inside the safe zone (80% circle)
  ['icons/icon-maskable-512.png', renderIcon(512, { radius: 0, spread: 0.78 })],
  // iOS rounds the corners itself: full square background
  ['icons/apple-touch-icon.png', renderIcon(180, { radius: 0, spread: 0.9 })]
];

for (const [rel, buf] of outputs) {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, buf);
  console.log(`✓ ${rel} (${buf.length} bytes)`);
}
