/* Sparse 16-bit raster: premultiplied RGBA, 0–32768 per channel, in square tiles.
 * Only tiles that hold paint exist. No DOM and no app state in this file.
 *
 * Layers, layer masks and selections are all Rasters, so every brush works on all three:
 *  - selection: the alpha channel is how selected a pixel is
 *  - mask: nothing painted = visible, black = hidden, white = visible (see maskAt)
 */
export const TILE = 64;
export const ONE = 32768;
const SHIFT = 6;
const STRIDE = TILE * 4;
const LEN = TILE * TILE * 4;

/** Shared solid tile: a full selection or a white layer costs no memory. Never written to (see writable and mine). */
export const SOLID = new Uint16Array(LEN).fill(ONE);

export const tileKey = (tx, ty) => ty * 4096 + tx;
export const keyX = (key) => key % 4096;
export const keyY = (key) => Math.floor(key / 4096);

export class Raster {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    /** @type {Map<number, Uint16Array>} */
    this.tiles = new Map();
    /** Called with (key, tile | undefined) before a tile changes for the first time in an edit */
    this.onTouch = null;
    /** Goes up with every change: tells the autosave what is new */
    this.version = 0;
    /** Tiles changed in place since the last autosave (replaced ones are noticed by themselves) */
    this.fresh = new Set();
  }

  static solid(width, height) {
    const r = new Raster(width, height);
    for (let ty = 0; ty * TILE < height; ty++) for (let tx = 0; tx * TILE < width; tx++) r.tiles.set(tileKey(tx, ty), SOLID);
    return r.trim();
  }

  /** Tile ready for writing (created when missing). */
  writable(tx, ty) {
    const key = tileKey(tx, ty);
    let tile = this.tiles.get(key);
    if (this.onTouch) this.onTouch(key, tile);
    this.version++; this.fresh.add(key);
    if (!tile) { tile = new Uint16Array(LEN); this.tiles.set(key, tile); } else if (tile === SOLID) { tile = SOLID.slice(); this.tiles.set(key, tile); }
    return tile;
  }

  /** An existing tile of a copy that is about to be changed in place, outside of any edit. */
  mine(key) { this.fresh.add(key); let t = this.tiles.get(key); if (t === SOLID) this.tiles.set(key, t = SOLID.slice()); return t; }

  /** Calls fn(tile, tx, ty, x0, y0, x1, y1) for each tile that touches the rectangle; bounds are canvas px, exclusive end. */
  forRect(x0, y0, x1, y1, write, fn) {
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(this.width, x1); y1 = Math.min(this.height, y1);
    if (x0 >= x1 || y0 >= y1) return;
    for (let ty = y0 >> SHIFT; ty <= (y1 - 1) >> SHIFT; ty++) {
      for (let tx = x0 >> SHIFT; tx <= (x1 - 1) >> SHIFT; tx++) {
        const tile = write ? this.writable(tx, ty) : this.tiles.get(tileKey(tx, ty));
        if (!tile) continue;
        const ox = tx << SHIFT; const oy = ty << SHIFT;
        fn(tile, tx, ty, Math.max(x0, ox), Math.max(y0, oy), Math.min(x1, ox + TILE), Math.min(y1, oy + TILE));
      }
    }
  }

  /** Copies a rectangle into `out` (premultiplied, 0–32768), whole rows at once. Outside the canvas reads as empty. */
  copy(x0, y0, w, h, out = new Uint16Array(w * h * 4)) {
    out.fill(0, 0, w * h * 4);
    this.forRect(x0, y0, x0 + w, y0 + h, false, (tile, tx, ty, ax, ay, bx, by) => {
      const n = (bx - ax) * 4;
      for (let y = ay; y < by; y++) {
        const i = ((y - ty * TILE) * TILE + (ax - tx * TILE)) * 4;
        out.set(tile.subarray(i, i + n), ((y - y0) * w + (ax - x0)) * 4);
      }
    });
    return out;
  }

  read(x0, y0, w, h, out = new Float32Array(w * h * 4)) { return this.copy(x0, y0, w, h, out); }

  /** Writes a rectangle of premultiplied 0–32768 values, replacing what is there. */
  paste(x0, y0, w, h, data) {
    this.forRect(x0, y0, x0 + w, y0 + h, true, (tile, tx, ty, ax, ay, bx, by) => {
      for (let y = ay; y < by; y++) {
        const o = ((y - y0) * w + (ax - x0)) * 4;
        tile.set(data.subarray(o, o + (bx - ax) * 4), ((y - ty * TILE) * TILE + (ax - tx * TILE)) * 4);
      }
    });
  }

  pixel(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return [0, 0, 0, 0];
    const tile = this.tiles.get(tileKey(x >> SHIFT, y >> SHIFT));
    if (!tile) return [0, 0, 0, 0];
    const i = (y & (TILE - 1)) * STRIDE + (x & (TILE - 1)) * 4;
    return [tile[i], tile[i + 1], tile[i + 2], tile[i + 3]];
  }

  /** Writes 8-bit straight RGBA (ImageData layout) at x0,y0, replacing what is there. */
  putRGBA8(data, w, h, x0 = 0, y0 = 0) {
    this.forRect(x0, y0, x0 + w, y0 + h, true, (tile, tx, ty, ax, ay, bx, by) => {
      for (let y = ay; y < by; y++) {
        let i = ((y - ty * TILE) * TILE + (ax - tx * TILE)) * 4;
        let o = ((y - y0) * w + (ax - x0)) * 4;
        for (let x = ax; x < bx; x++, i += 4, o += 4) {
          const a = data[o + 3] / 255;
          const k = (a * ONE) / 255;
          tile[i] = data[o] * k + 0.5;
          tile[i + 1] = data[o + 1] * k + 0.5;
          tile[i + 2] = data[o + 2] * k + 0.5;
          tile[i + 3] = a * ONE + 0.5;
        }
      }
    });
    this.prune();
  }

  /** 8-bit straight RGBA of a rectangle. */
  toRGBA8(x0 = 0, y0 = 0, w = this.width, h = this.height) {
    const out = new Uint8ClampedArray(w * h * 4);
    this.forRect(x0, y0, x0 + w, y0 + h, false, (tile, tx, ty, ax, ay, bx, by) => {
      for (let y = ay; y < by; y++) {
        let i = ((y - ty * TILE) * TILE + (ax - tx * TILE)) * 4;
        let o = ((y - y0) * w + (ax - x0)) * 4;
        for (let x = ax; x < bx; x++, i += 4, o += 4) {
          const a = tile[i + 3];
          if (!a) continue;
          const k = 255 / a;
          out[o] = tile[i] * k; out[o + 1] = tile[i + 1] * k; out[o + 2] = tile[i + 2] * k; out[o + 3] = (a * 255) / ONE;
        }
      }
    });
    return out;
  }

  /** Smallest rectangle [x0, y0, x1, y1] that holds paint, or null. */
  bounds() {
    let x0 = Infinity; let y0 = Infinity; let x1 = -1; let y1 = -1;
    for (const [key, tile] of this.tiles) {
      const ox = keyX(key) * TILE; const oy = keyY(key) * TILE;
      if (ox >= x0 && oy >= y0 && ox + TILE <= x1 && oy + TILE <= y1) continue; // already covered
      if (tile === SOLID) { x0 = Math.min(x0, ox); y0 = Math.min(y0, oy); x1 = Math.max(x1, ox + TILE); y1 = Math.max(y1, oy + TILE); continue; }
      // Only looks at the rows and columns that could make it bigger
      const row = (y) => { for (let i = y * STRIDE + 3, e = i + STRIDE; i < e; i += 4) if (tile[i]) return true; return false; };
      const column = (x) => { for (let i = x * 4 + 3; i < LEN; i += STRIDE) if (tile[i]) return true; return false; };
      for (let y = 0; y < TILE && oy + y < y0; y++) if (row(y)) { y0 = oy + y; break; }
      for (let y = TILE - 1; y >= 0 && oy + y >= y1; y--) if (row(y)) { y1 = oy + y + 1; break; }
      for (let x = 0; x < TILE && ox + x < x0; x++) if (column(x)) { x0 = ox + x; break; }
      for (let x = TILE - 1; x >= 0 && ox + x >= x1; x--) if (column(x)) { x1 = ox + x + 1; break; }
    }
    return x1 < 0 ? null : [x0, y0, Math.min(x1, this.width), Math.min(y1, this.height)];
  }

  /** Clears what lies outside the canvas in the edge tiles. */
  trim() {
    const { width, height } = this;
    for (const key of [...this.tiles.keys()]) {
      const w = width - keyX(key) * TILE; const h = height - keyY(key) * TILE;
      if (w >= TILE && h >= TILE) continue;
      const t = this.writable(keyX(key), keyY(key));
      if (h < TILE) t.fill(0, Math.max(0, h) * TILE * 4);
      if (w < TILE) for (let y = 0; y < TILE; y++) t.fill(0, (y * TILE + Math.max(0, w)) * 4, (y + 1) * TILE * 4);
    }
    return this;
  }

  /** Puts the whole of `src` here with its corner at (dx, dy), replacing what is there. Goes from tile to tile, without a big copy in between. */
  blit(src, dx, dy) {
    const { width, height } = this; const even = !(dx & 63) && !(dy & 63);
    for (const [key, from] of src.tiles) {
      const sx = keyX(key) * TILE; const sy = keyY(key) * TILE; const w = Math.min(TILE, src.width - sx); const h = Math.min(TILE, src.height - sy); const x0 = Math.max(0, sx + dx); const y0 = Math.max(0, sy + dy); const x1 = Math.min(width, sx + dx + w); const y1 = Math.min(height, sy + dy + h); if (x0 >= x1 || y0 >= y1) continue;
      if (even && x1 - x0 === TILE && y1 - y0 === TILE) { const k = tileKey(x0 >> SHIFT, y0 >> SHIFT); this.tiles.set(k, from === SOLID ? SOLID : from.slice()); this.version++; continue; }
      for (let ty = y0 >> SHIFT; ty <= (y1 - 1) >> SHIFT; ty++) for (let tx = x0 >> SHIFT; tx <= (x1 - 1) >> SHIFT; tx++) {
        const to = this.writable(tx, ty); const ox = tx * TILE; const oy = ty * TILE; const ax = Math.max(x0, ox); const n = (Math.min(x1, ox + TILE) - ax) * 4;
        for (let y = Math.max(y0, oy), e = Math.min(y1, oy + TILE); y < e; y++) { const i = ((y - dy - sy) * TILE + ax - dx - sx) * 4; to.set(from.subarray(i, i + n), ((y - oy) * TILE + ax - ox) * 4); }
      }
    }
    return this;
  }

  /** Drops tiles that hold no paint. */
  prune(keys = [...this.tiles.keys()]) {
    for (const key of keys) {
      const tile = this.tiles.get(key);
      if (!tile || tile === SOLID) continue;
      let used = false;
      for (let i = 3; i < tile.length; i += 4) if (tile[i]) { used = true; break; }
      if (!used) this.tiles.delete(key);
    }
  }

  clone() {
    const copy = new Raster(this.width, this.height);
    for (const [key, tile] of this.tiles) copy.tiles.set(key, tile === SOLID ? SOLID : tile.slice());
    return copy;
  }
}

/** True when nothing under this tile can show through. */
export function isOpaque(tile) { if (tile === SOLID) return true; for (let i = 3; i < LEN; i += 4) if (tile[i] !== ONE) return false; return true; }

/** How visible a masked pixel is (0–1). `i` is the pixel's index in the mask tile. */
export const maskAt = (tile, i) => 1 - (tile[i + 3] - 0.3 * tile[i] - 0.59 * tile[i + 1] - 0.11 * tile[i + 2]) / ONE;
