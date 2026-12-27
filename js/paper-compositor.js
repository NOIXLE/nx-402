// Paper compositor: turns a stack of layers into one glued "sheet" of paper and
// lets that sheet, as a whole, cast a single shadow on the canvas.
//
// No app state or DOM lookups here: everything comes in as arguments.
//
//  - Sheet shadow: cast once by the union of every cutout, so its darkness
//    never depends on how many cutouts are stacked.
//  - Piece depth: a faint contact shade where one cutout sits on another. Each
//    piece is shaded once by the union of everything above it (not once per
//    piece above), and never spills onto the canvas.
//
// Shadow sizes are in canvas units (relative to the canvas size), so they look
// the same at any zoom and in the exported PNG.

const SHADE = '46, 34, 24'; // warm, like a shadow on real paper
const ANGLE_X = 0.45;       // light comes from the top left
const ANGLE_Y = 0.9;

/** Every shadow size derives from this: 1/1000 of the canvas' short side. */
const paperUnit = (boardW, boardH) => Math.min(boardW, boardH) / 1000;

/** How far (in canvas px) a shadow can reach beyond the paper. */
export const shadowReach = (boardW, boardH) => 40 * paperUnit(boardW, boardH);

function makeCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, w);
  canvas.height = Math.max(1, h);
  return canvas;
}

/**
 * Draws ONLY the shadow of `src`: the image itself is painted outside the
 * target and the shadow offset brings the shadow back.
 */
function drawShadowOnly(g, src, [sx, sy, sw, sh], dx, dy, { alpha, blur, ox, oy }) {
  const away = g.canvas.width + sw + 1000;
  g.shadowColor = `rgba(${SHADE}, ${alpha})`;
  g.shadowBlur = blur;
  g.shadowOffsetX = away + ox;
  g.shadowOffsetY = oy;
  // The shift must be in device pixels, like shadowOffset (both ignore the transform)
  const m = g.getTransform();
  g.setTransform(m.a, m.b, m.c, m.d, m.e - away, m.f);
  g.drawImage(src, sx, sy, sw, sh, dx, dy, sw, sh);
  g.setTransform(m);
  g.shadowColor = 'transparent';
  g.shadowBlur = g.shadowOffsetX = g.shadowOffsetY = 0;
}

function drawLayerImage(g, layer, frame, offX = 0, offY = 0) {
  g.save();
  g.globalAlpha = layer.opacity;
  g.translate(frame.tx - offX, frame.ty - offY);
  g.scale(frame.scale, frame.scale);
  g.translate(layer.x, layer.y);
  g.rotate(layer.rotation);
  g.scale(layer.scale, layer.scale);
  g.drawImage(layer.img, -layer.w / 2, -layer.h / 2, layer.w, layer.h);
  g.restore();
}

/** Pixel box of a layer inside the frame, clipped to it (null if not visible). */
function layerBox(layer, frame) {
  const cos = Math.abs(Math.cos(layer.rotation)), sin = Math.abs(Math.sin(layer.rotation));
  const k = (layer.scale * frame.scale) / 2;
  const hw = (layer.w * cos + layer.h * sin) * k, hh = (layer.w * sin + layer.h * cos) * k;
  const cx = layer.x * frame.scale + frame.tx, cy = layer.y * frame.scale + frame.ty;
  const x0 = Math.max(0, Math.floor(cx - hw) - 1), y0 = Math.max(0, Math.floor(cy - hh) - 1);
  const x1 = Math.min(frame.w, Math.ceil(cx + hw) + 1), y1 = Math.min(frame.h, Math.ceil(cy + hh) + 1);
  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
}

/** Glues consecutive cutouts into one sheet, working from front to back. */
function composeSheet(layers, frame, unit, depth) {
  const sheet = makeCanvas(frame.w, frame.h);
  const s = sheet.getContext('2d');
  s.imageSmoothingQuality = frame.quality;
  s.globalCompositeOperation = 'destination-over';

  const u = unit * frame.scale;
  const shade = { alpha: 0.6 * depth, blur: 5 * u, ox: 1.6 * ANGLE_X * u, oy: 1.6 * ANGLE_Y * u };
  const reach = Math.ceil(shade.blur * 1.5 + 2 * u) + 1;
  const above = [];
  let piece = null, p = null;

  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i];
    const box = layerBox(layer, frame);
    if (!box) continue;
    const covered = depth > 0.01 && above.some((b) => (
      b.x0 < box.x1 + reach && b.x1 > box.x0 - reach && b.y0 < box.y1 + reach && b.y1 > box.y0 - reach
    ));
    above.push(box);
    if (!covered) {
      drawLayerImage(s, layer, frame);
      continue;
    }

    const w = box.x1 - box.x0, h = box.y1 - box.y0;
    if (!piece || piece.width < w || piece.height < h) {
      piece = makeCanvas(Math.max(w, piece?.width || 0), Math.max(h, piece?.height || 0));
      p = piece.getContext('2d');
      p.imageSmoothingQuality = frame.quality;
    }
    p.clearRect(0, 0, piece.width, piece.height);
    drawLayerImage(p, layer, frame, box.x0, box.y0);

    // Shade this piece with whatever is already glued above it
    const sx = Math.max(0, box.x0 - reach), sy = Math.max(0, box.y0 - reach);
    const sw = Math.min(frame.w, box.x1 + reach) - sx, sh = Math.min(frame.h, box.y1 + reach) - sy;
    p.globalCompositeOperation = 'source-atop';
    drawShadowOnly(p, sheet, [sx, sy, sw, sh], sx - box.x0, sy - box.y0, shade);
    p.globalCompositeOperation = 'source-over';

    s.drawImage(piece, 0, 0, w, h, box.x0, box.y0, w, h);
  }
  return sheet;
}

/** Splits the stack into runs of cutouts and single reference images. */
function splitRuns(layers) {
  const runs = [];
  for (const layer of layers) {
    const last = runs.at(-1);
    if (layer.isReference) runs.push({ ref: layer });
    else if (last?.layers) last.layers.push(layer);
    else runs.push({ layers: [layer] });
  }
  return runs;
}

function buildStack(layers, frame, unit, depth) {
  const runs = splitRuns(layers);
  const sheets = [];
  for (const run of runs) {
    if (!run.layers) continue;
    run.sheet = composeSheet(run.layers, frame, unit, depth);
    sheets.push(run.sheet);
  }
  let silhouette = sheets[0] || null;
  if (sheets.length > 1) {
    // A reference sits between cutouts: they still cast one common shadow
    silhouette = makeCanvas(frame.w, frame.h);
    const g = silhouette.getContext('2d');
    for (const sheet of sheets) g.drawImage(sheet, 0, 0);
  }
  return { runs, silhouette };
}

let cached = null; // last on-screen stack: selecting or drawing a marquee doesn't recompose it

function stackKey(layers, frame, unit, depth) {
  return JSON.stringify([
    frame, unit, depth,
    layers.map((l) => [l.id, l.assetId, l.x, l.y, l.scale, l.rotation, l.opacity, l.isReference])
  ]);
}

export function clearCompositorCache() {
  cached = null;
}

/**
 * Paints the layers with their paper shadows.
 *
 * `g` must already be transformed so that frame pixel (0, 0) lands in the right
 * place at 1:1 scale (a rotation is fine: pass its angle in `rotation`).
 * frame: { w, h, scale, tx, ty, quality } maps canvas units to frame pixels.
 */
export function paintLayers(g, layers, { frame, boardW, boardH, shadow, depth, rotation = 0, cache = false }) {
  if (!layers.length || frame.w < 1 || frame.h < 1) return;
  const unit = paperUnit(boardW, boardH);

  let stack;
  if (cache) {
    const key = stackKey(layers, frame, unit, depth);
    if (cached?.key !== key) cached = { key, stack: buildStack(layers, frame, unit, depth) };
    stack = cached.stack;
  } else {
    stack = buildStack(layers, frame, unit, depth);
  }

  let shadowPending = shadow > 0.01;
  for (const run of stack.runs) {
    if (run.ref) {
      drawLayerImage(g, run.ref, frame);
      continue;
    }
    if (shadowPending) {
      shadowPending = false;
      const u = unit * frame.scale;
      const cos = Math.cos(rotation), sin = Math.sin(rotation);
      const cast = (alpha, blur, dist) => {
        const x = dist * ANGLE_X * u, y = dist * ANGLE_Y * u;
        drawShadowOnly(g, stack.silhouette, [0, 0, frame.w, frame.h], 0, 0, {
          alpha: alpha * shadow, blur: blur * u, ox: x * cos - y * sin, oy: x * sin + y * cos
        });
      };
      cast(0.34, 20, 8);  // soft falloff
      cast(0.62, 5, 2.6); // defined contact edge
    }
    g.drawImage(run.sheet, 0, 0);
  }
}
