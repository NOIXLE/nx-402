#!/usr/bin/env node
// Genera los iconos PNG de la PWA a partir del diseño de icons/icon.svg
// (matriz de puntos 3×3). Sin dependencias: rasteriza y codifica el PNG a mano.
//   node tools/generate-icons.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BG = [0x0e, 0x0e, 0x10];
const DOT = [0x3b, 0x82, 0xf6];
// Opacidad de cada punto (fila a fila), igual que el logotipo de la app
const PATTERN = [1, 0.4, 1, 0.4, 1, 0.4, 0.4, 0.4, 1];

/**
 * @param size     lado en px
 * @param radius   radio de las esquinas del fondo (fracción del lado; 0 = cuadrado completo)
 * @param spread   escala de la matriz respecto al diseño original (maskable < 1 para la zona segura)
 */
function renderIcon(size, { radius = 44 / 192, spread = 1 } = {}) {
  const SS = 4; // supermuestreo 4×4 para antialiasing
  const px = new Uint8Array(size * size * 4);
  const u = size / 192;
  const dots = PATTERN.map((alpha, i) => ({
    cx: (96 + ((i % 3) - 1) * 36 * spread) * u,
    cy: (96 + (Math.floor(i / 3) - 1) * 36 * spread) * u,
    r: 14 * spread * u,
    alpha
  }));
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
          for (const d of dots) {
            const ddx = fx - d.cx, ddy = fy - d.cy;
            if (ddx * ddx + ddy * ddy <= d.r * d.r) {
              cr = cr + (DOT[0] - cr) * d.alpha;
              cg = cg + (DOT[1] - cg) * d.alpha;
              cb = cb + (DOT[2] - cb) * d.alpha;
              break;
            }
          }
          r += cr; g += cg; b += cb; a += 255;
        }
      }
      const n = SS * SS, o = (y * size + x) * 4;
      // Color sin premultiplicar
      px[o] = a ? Math.round((r / a) * 255) : 0;
      px[o + 1] = a ? Math.round((g / a) * 255) : 0;
      px[o + 2] = a ? Math.round((b / a) * 255) : 0;
      px[o + 3] = Math.round(a / n);
    }
  }
  return encodePNG(size, size, px);
}

// --- Codificador PNG mínimo (RGBA 8 bits) ---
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
  ihdr[8] = 8;  // bits por canal
  ihdr[9] = 6;  // RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0; // filtro: ninguno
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
  ['icons/icon-192.png', renderIcon(192)],
  ['icons/icon-512.png', renderIcon(512)],
  // Maskable: fondo a sangre y matriz dentro de la zona segura (círculo del 80 %)
  ['icons/icon-maskable-512.png', renderIcon(512, { radius: 0, spread: 0.78 })],
  // iOS redondea las esquinas por su cuenta: fondo cuadrado completo
  ['icons/apple-touch-icon.png', renderIcon(180, { radius: 0, spread: 0.9 })]
];

for (const [rel, buf] of outputs) {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, buf);
  console.log(`✓ ${rel} (${buf.length} bytes)`);
}
