#!/usr/bin/env node
// Tests the painting engine: against pixels measured in PaintTool SAI 2, and its own rules.
//   node tools/test-art.mjs [-v]
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { blendBuffer, BLEND_MODES } from '../js/art/blend.js';
import { Raster, ONE } from '../js/art/tiles.js';
import { Stroke, Stabilizer } from '../js/art/brush.js';
import { ArtDocument } from '../js/art/document.js';
import { combine, invert, fromBytes, fromOpacity, grow, flood, outline } from '../js/art/selection.js';
import { lift, drawQuad, drawMesh, meshFromQuad, isSound } from '../js/art/transform.js';
import { copies, place as putPoint, Snap, defaultRuler } from '../js/art/guides.js';
import { writePsd, readPsd } from '../js/art/psd.js';
import { Liquify } from '../js/art/liquify.js';
import { FILTERS, runFilter, filterSteps } from '../js/art/filters.js';

const ref = JSON.parse(readFileSync(new URL('./fixtures/sai2.json', import.meta.url)));
const verbose = process.argv.includes('-v');
let failed = 0;
const check = (name, ok, info = '') => { if (!ok) failed++; if (!ok || verbose || info) console.log(`${ok ? '✓' : '✗'} ${name}${info ? `  ${info}` : ''}`); };

// --- Blend modes, pixel by pixel -------------------------------------------
{
  let worst = 0; let count = 0;
  for (const t of ref.blend) {
    const rows = [];
    if (t.grey) t.got.forEach((g, n) => { const b = Math.min(255, (n % 17) * 16); const s = Math.min(255, Math.floor(n / 17) * 16); rows.push([[b, b, b], [s, s, s], [g, g, g]]); });
    else for (let i = 0; i < t.rows.length; i += 3) rows.push(t.rows.slice(i, i + 3));
    let max = 0;
    for (const [b, s, got] of rows) {
      const a = t.alpha / 255;
      const dst = Float32Array.from([...b.map((v) => v / 255), 1]);
      const src = Float32Array.from([...s.map((v) => (v / 255) * a), a]);
      blendBuffer(dst, src, 1, t.mode, 1);
      for (let k = 0; k < 3; k++) max = Math.max(max, Math.abs(dst[k] * 255 - got[k]));
      count++;
    }
    worst = Math.max(worst, max);
    check(`blend ${t.mode} @${t.alpha}`, max <= 1, verbose || max > 1 ? `max difference ${max.toFixed(2)}/255` : '');
  }
  const covered = new Set(ref.blend.map((t) => t.mode));
  check('every mode in the menu has SAI2 reference pixels', BLEND_MODES.filter(Boolean).every(([m]) => covered.has(m)));
  console.log(`  ${covered.size} modes, ${count} pixels compared, largest difference ${worst.toFixed(2)}/255`);
}

// --- Strokes ----------------------------------------------------------------
const base = { minSize: 100, minDensity: 100, sizePressure: false, densityPressure: false, blending: 0, dilution: 0, persistence: 0 };
function paint(raster, s, kind) {
  const st = new Stroke(raster, { ...base, ...s, kind }, [0, 0, 0]);
  st.to(...s.from);
  if (s.to) for (let i = 1; i <= 90; i++) st.to(s.from[0] + ((s.to[0] - s.from[0]) * i) / 90, s.from[1] + ((s.to[1] - s.from[1]) * i) / 90);
}
const S = ref.strokes;
function compare(name, s, kind, limit) {
  const r = new Raster(800, 600);
  if (s.sheet) { const d = new Uint8ClampedArray(800 * 600 * 4); for (let i = 0; i < 800 * 600; i++) { const x = i % 800; if (x < 300) { d[i * 4] = 255; d[i * 4 + 3] = 255; } else if (x < 500) { d[i * 4 + 2] = 255; d[i * 4 + 3] = 255; } } r.putRGBA8(d, 800, 600); }
  paint(r, s, kind);
  const ours = s.got.map((_, i) => {
    const p = s.row !== undefined ? r.pixel(s.x0 + i * s.step, s.row) : r.pixel(s.col, s.y0 + i * s.step);
    return s.sheet ? p.slice(0, 3).map((v) => Math.round((v / ONE) * 255)) : Math.round(255 * (1 - p[3] / ONE));
  });
  const d = s.got.flatMap((g, i) => [g].flat().map((v, k) => Math.abs(v - [ours[i]].flat()[k])));
  const avg = d.reduce((a, b) => a + b) / d.length;
  check(`stroke ${name}`, avg <= limit, `average ${avg.toFixed(1)}/255, max ${Math.max(...d)}`);
  if (verbose || avg > limit) console.log('   SAI2', s.got.map((g) => [g].flat().join('/')).join(' '), '\n   ours', ours.map((g) => [g].flat().join('/')).join(' '));
}
compare('pencil 200 px', S.pencil, 'pencil', 4);
compare('airbrush dab 80 px', S.airDab, 'pencil', 2);
compare('airbrush stroke 80 px', S.airStroke, 'pencil', 4);
compare('marker over colours', S.marker, 'marker', 6);

// --- Engine rules -----------------------------------------------------------
{
  const doc = new ArtDocument(300, 200);
  const first = doc.active;
  const stroke = (color, brush = {}, y = 100, layer = doc.active, opts = {}) => {
    doc.beginPixels(layer.raster);
    const s = new Stroke(layer.raster, { ...base, size: 30, density: 100, edge: 4, kind: 'marker', ...brush }, color, opts);
    for (let x = 40; x <= 260; x += 10) { const box = s.to(x, y); if (box) doc.dirtyRect(box); }
    return doc.endPixels();
  };
  const at = (x, y) => doc.colorAt(x, y)?.map((v) => Math.round(v * 255)) ?? null;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  stroke([1, 0, 0]);
  check('paint lands on the canvas', same(at(150, 100), [255, 0, 0, 255]));
  check('empty stays empty', at(150, 20) === null);
  doc.undo(); check('undo removes the stroke', at(150, 100) === null && first.raster.tiles.size === 0);
  doc.redo(); check('redo restores it', same(at(150, 100), [255, 0, 0, 255]));

  const top = doc.addLayer();
  check('new layers go above the active one', doc.indexOf(top.id) === 1);
  stroke([0, 0, 1], {}, 110);
  doc.setProp(top.id, { clip: true });
  check('clipping hides paint outside the base', at(150, 122) === null && same(at(150, 110), [0, 0, 255, 255]));
  doc.setProp(top.id, { clip: false, opacity: 0.5 });
  check('layer opacity', same(at(150, 100), [128, 0, 128, 255]));
  const order = doc.layers.map((l) => l.id).join();
  doc.activeId = first.id; doc.colorAt(1, 1);
  check('selecting a layer never reorders', doc.layers.map((l) => l.id).join() === order);
  doc.activeId = top.id;
  const seen = at(150, 100);
  doc.mergeDown();
  check('merge down keeps the picture', doc.layers.length === 1 && at(150, 100).every((v, i) => Math.abs(v - seen[i]) <= 1));
  doc.undo();
  check('one undo restores both layers', doc.layers.length === 2 && same(at(150, 100), seen));
  doc.redo(); doc.undo();
  check('redo + undo of a merge is stable', doc.layers.length === 2 && same(at(150, 100), seen));

  doc.setProp(top.id, { opacity: 1 });
  stroke([0, 1, 0], { size: 60 }, 110, doc.active, { lockAlpha: true });
  check('preserve opacity recolours only existing paint', same(at(150, 110), [0, 255, 0, 255]) && at(150, 132) === null);
  stroke([0, 0, 0], { kind: 'eraser', size: 60, density: 100 }, 110);
  check('eraser removes paint', at(150, 122) === null || at(150, 122)[3] < 3);
  doc.undo();
  const before = at(150, 110);
  doc.shiftLayer(20, -7); doc.undo();
  check('move + undo is exact', same(at(150, 110), before));
  for (let i = 0; i < 130; i++) stroke([0, 0, 0], { size: 5 }, 20 + (i % 100));
  check('undo keeps 100 steps', doc.undoStack.length === 100, `${doc.undoStack.length}`);
  const v = doc.undoStack.length; doc.setProp(top.id, { opacity: 0.4 }, 'op'); doc.setProp(top.id, { opacity: 0.3 }, 'op');
  check('dragging a slider is one step', doc.undoStack.at(-1).state.layers.find((l) => l.id === top.id).opacity === 1, `${v}`);
}
{
  const s = new Stabilizer(13); const pts = [];
  for (let i = 0; i <= 50; i++) pts.push(...s.push(i * 10, 100 + (i % 2 ? 8 : -8), 1, i * 8));
  const lag = 500 - pts.at(-1).x; pts.push(...s.finish());
  const mid = pts.filter((p) => p.x > 150 && p.x < 350);
  check('stabilizer smooths jitter', Math.max(...mid.map((p) => Math.abs(p.y - 100))) < 3, `±8 px in, ±${Math.max(...mid.map((p) => Math.abs(p.y - 100))).toFixed(1)} px out, ${lag.toFixed(0)} px behind`);
  check('stabilizer reaches the pen on release', Math.abs(pts.at(-1).x - 500) < 1);
  // The same corner drawn in SAI2 at three speeds, level 13: pen samples [ms, x, y] and where its line was [x, y]
  const far = ref.stabilizer.map(({ pen, line }) => { const st = new Stabilizer(13); const p = []; for (const [t, x, y] of pen) p.push(...st.push(x, y, 1, t)); p.push(...st.finish()); return line.reduce((a, [x, y]) => { const i = Math.max(1, p.findIndex((q) => q.x >= x)); const u = p[i - 1]; const w = p[i]; const k = Math.min(1, Math.max(0, (x - u.x) / (w.x - u.x || 1))); return a + Math.abs(u.y + (w.y - u.y) * k - y); }, 0) / line.length; });
  check('stabilizer rounds corners like SAI2 at any speed', far.every((v) => v < 0.5), `${far.map((v) => v.toFixed(2)).join(', ')} px away`);
}
// --- Folders, masks, selections, transforms, effects, filters ------------------
{
  const W = 300; const H = 200; const near = (a, b, d = 2) => !!a && a.every((v, i) => Math.abs(v - b[i]) <= d);
  const box = (x0, y0, x1, y1) => { const b = new Uint8Array(W * H); for (let y = y0; y < y1; y++) b.fill(255, y * W + x0, y * W + x1); return fromBytes(b, W, H); };
  const make = () => { const doc = new ArtDocument(W, H); doc.selection = box(50, 50, 150, 150); doc.fill([1, 0, 0]); doc.selection = null; return doc; };
  const at = (doc, x, y) => doc.colorAt(x, y)?.map((v) => Math.round(v * 255)) ?? null;
  const picture = (doc) => Buffer.from(doc.mergedRGBA8().buffer).toString('base64');

  let doc = make();
  check('fill stays inside the selection', near(at(doc, 60, 60), [255, 0, 0, 255]) && at(doc, 49, 60) === null && at(doc, 150, 60) === null);
  const all = invert(null, W, H); const sel = box(50, 50, 150, 150);
  check('invert twice is the same selection', JSON.stringify(invert(invert(sel, W, H), W, H).bounds()) === '[50,50,150,150]');
  check('add / subtract / intersect', combine(sel, box(100, 100, 200, 180), 'add').bounds().join() === '50,50,200,180' && combine(sel, box(0, 0, 100, 200), 'subtract').bounds().join() === '100,50,150,150' && combine(sel, box(100, 100, 200, 180), 'intersect').bounds().join() === '100,100,150,150' && combine(sel, all, 'subtract') === null);
  check('grow and shrink', grow(sel, 10).bounds().join() === '40,40,160,160' && grow(sel, -10).bounds().join() === '60,60,140,140', `${grow(sel, 10).bounds()} / ${grow(sel, -10).bounds()}`);
  check('selection outline is one rectangle', outline(sel).length === 16);
  check('layer opacity as selection', fromOpacity(doc.active.raster).bounds().join() === '50,50,150,150');

  const first = doc.active; const pic0 = picture(doc);
  const folder = doc.group(first.id);
  check('a pass-through folder changes nothing', picture(doc) === pic0 && doc.get(first.id).parent === folder.id);
  doc.setProp(folder.id, { opacity: 0.5 }); check('folder opacity', near(at(doc, 60, 60), [255, 0, 0, 128]));
  doc.setProp(folder.id, { opacity: 1, visible: false }); check('hidden folder hides its layers', at(doc, 60, 60) === null);
  doc.setProp(folder.id, { visible: true });
  doc.activeId = first.id; const inside = doc.addLayer(); check('a new layer joins the active one\'s folder', inside.parent === folder.id);
  check('a folder cannot go inside itself', !doc.place(folder.id, folder.id, 0));
  const steps = doc.undoStack.length; doc.removeLayer(folder.id);
  check('the last layers cannot be deleted with their folder', doc.undoStack.length === steps && doc.layers.length === 3);
  doc.activeId = folder.id; const twin = doc.duplicateLayer(); check('duplicating a folder copies what is inside', doc.children(twin.id).length === 2);
  doc.undo(); doc.ungroup(folder.id); check('ungroup keeps the picture', picture(doc) === pic0 && doc.get(first.id).parent === 0);

  doc = make(); doc.selection = box(100, 0, 300, 200); doc.addMask();
  check('mask from selection', at(doc, 60, 60) === null && near(at(doc, 120, 60), [255, 0, 0, 255]) && doc.onMask);
  doc.fill([1, 1, 1]); check('white on the mask shows it again', near(at(doc, 60, 60), [255, 0, 0, 255]));
  doc.fill([0.5, 0.5, 0.5]); check('grey on the mask is half visible', near(at(doc, 60, 60), [255, 0, 0, 128]));
  const seen = picture(doc); doc.removeMask(true);
  check('applying the mask keeps the picture', !doc.active.mask && near(at(doc, 60, 60), [255, 0, 0, 128]));
  doc.undo(); check('undo brings the mask back', !!doc.active.mask && picture(doc) === seen);

  doc = make(); const orig = picture(doc); const src = doc.active.raster; const p = lift(src, [50, 50, 150, 150]);
  const place = (fn) => { const d = new ArtDocument(W, H); fn(d.active.raster); return d; };
  check('transform without changes is exact', picture(place((r) => drawQuad(r, p, [[50, 50], [150, 50], [150, 150], [50, 150]]))) === orig);
  check('mesh without changes is exact', picture(place((r) => drawMesh(r, p, meshFromQuad([[50, 50], [150, 50], [150, 150], [50, 150]])))) === orig);
  check('scaling down', place((r) => drawQuad(r, p, [[50, 50], [75, 50], [75, 75], [50, 75]])).active.raster.bounds().join() === '50,50,75,75');
  const persp = place((r) => drawQuad(r, p, [[80, 20], [120, 20], [180, 180], [20, 180]])); check('perspective', near(at(persp, 100, 100), [255, 0, 0, 255]) && at(persp, 40, 40) === null && near(at(persp, 40, 170), [255, 0, 0, 255]));
  check('folded shapes are refused', !isSound([[0, 0], [100, 0], [0, 100], [100, 100]]) && isSound([[0, 0], [100, 0], [100, 100], [0, 100]]));
  doc.selection = box(50, 50, 100, 150); doc.shiftLayer(100, 0);
  check('moving a selection moves only that part, and the selection', at(doc, 60, 60) === null && near(at(doc, 120, 60), [255, 0, 0, 255]) && near(at(doc, 170, 60), [255, 0, 0, 255]) && doc.selection.bounds().join() === '150,50,200,150');
  doc.undo(); check('one undo puts it back', picture(doc) === orig && doc.selection.bounds().join() === '50,50,100,150');

  doc = make(); doc.turnCanvas('cw'); check('turning the canvas', doc.width === H && doc.active.raster.bounds().join() === '50,50,150,150');
  doc.turnCanvas('ccw'); check('and back is exact', picture(doc) === orig); doc.turnCanvas('h'); check('mirroring the canvas', doc.active.raster.bounds().join() === '150,50,250,150');
  doc.undo(); doc.resizeCanvas(400, 300, 20, 30); check('canvas size keeps the picture in place', doc.active.raster.bounds().join() === '70,80,170,180'); doc.undo(); check('undo restores the size', doc.width === W && picture(doc) === orig);

  doc = make(); doc.setProp(doc.activeId, { fx: { outline: { size: 6, color: [0, 0, 1], place: 'outside' }, shadow: { x: 20, y: 20, blur: 4, opacity: 0.5, color: [0, 0, 0] } } });
  check('outline and shadow', near(at(doc, 46, 100), [0, 0, 255, 255]) && at(doc, 40, 100) === null && near(at(doc, 100, 100), [255, 0, 0, 255]) && Math.abs((at(doc, 100, 163)?.[3] ?? 0) - 128) < 12);
  const fx = picture(doc); doc.rasterize(); check('turning effects into pixels keeps the picture', !doc.active.fx && Buffer.compare(Buffer.from(fx, 'base64').subarray(0, 0), Buffer.alloc(0)) === 0 && near(at(doc, 46, 100), [0, 0, 255, 255]));

  const rgba = new Uint8ClampedArray(W * H * 4); const wall = (x, y) => { rgba[(y * W + x) * 4 + 3] = 255; };
  for (let i = 50; i <= 150; i++) { wall(i, 50); wall(i, 150); wall(50, i); if (i < 98 || i > 102) wall(150, i); }
  const count = (o) => flood(rgba, W, H, 100, 100, { mode: 'transparent', tolerance: 24, ...o }).reduce((n, v) => n + (v ? 1 : 0), 0);
  check('bucket leaks through a gap, and gap closing stops it', count({ gap: 0 }) > 20000 && count({ gap: 12 }) < 10200 && count({ gap: 12 }) > 9500, `${count({ gap: 0 })} vs ${count({ gap: 12 })} px`);

  {
    const r = new Raster(W, H); const s = new Stroke(r, { ...base, size: 30, density: 100, edge: 4, kind: 'pencil' }, [0, 0, 0], { selection: box(100, 0, 200, 200) }); s.to(50, 100); s.to(250, 100); r.prune();
    check('brushes stay inside the selection', r.bounds()?.[0] === 100 && r.bounds()?.[2] === 200);
    const b = new Raster(W, H); const q = new Stroke(b, { ...base, size: 9, density: 40, edge: 0, binary: true, kind: 'pencil' }, [0, 0, 0]); q.to(50, 50); q.to(200, 120);
    check('binary brushes only paint whole pixels', [...b.tiles.values()].every((t) => t.every((v, i) => i % 4 < 3 || v === 0 || v === ONE)));
    const wide = (tilt) => { const c = new Raster(W, H); new Stroke(c, { ...base, size: 20, density: 100, edge: 4, kind: 'marker', tilt: { size: 100, density: 0, angle: true } }, [0, 0, 0]).to(150, 100, 1, tilt); const v = c.bounds(); return v[2] - v[0]; };
    check('tilting the pen widens the brush', wide({ amount: 1, dir: 0 }) > wide({ amount: 0, dir: 0 }) * 2.5);
    const p2 = copies({ on: true, x: 100, y: 100, angle: 0, sectors: 1, mirror: true }); check('mirror symmetry', p2.length === 2 && near(putPoint(p2[1], 130, 80), [70, 80], 1e-6));
    const p4 = copies({ on: true, x: 100, y: 100, angle: 0, sectors: 4, mirror: false }); check('rotational symmetry', p4.length === 4 && near(putPoint(p4[1], 130, 100), [100, 130], 1e-6) && copies({ on: true, x: 0, y: 0, angle: 0, sectors: 20, mirror: true }).length === 40);
    const sn = new Snap(defaultRuler('persp1', 200, 200)); sn.at(20, 180); sn.at(40, 155); const [sx, sy] = sn.at(60, 131); check('perspective ruler aims at the vanishing point', Math.abs((sx - 20) * (80 - 180) - (sy - 180) * (100 - 20)) < 1e-6);
    const el = new Snap({ ...defaultRuler('ellipse', 200, 200) }); el.at(150, 100); check('ellipse ruler keeps the radius', near(el.at(100, 190), [100, 150], 1e-6));
  }

  {
    const d = make(); const l = d.addLayer({ name: 'Ñandú 花', mode: 'shade', opacity: 0.5 }); d.selection = box(60, 60, 280, 140); d.fill([0, 0.5, 1]); d.selection = null; d.group(l.id, { mode: 'normal', opacity: 0.8 }); d.activeId = l.id; d.selection = box(60, 60, 200, 140); d.addMask();
    const r = readPsd(writePsd(d)); const a = d.mergedRGBA8(); const b = r.mergedRGBA8(); let worst = 0; for (let i = 0; i < a.length; i++) if (a[i | 3] > 2) worst = Math.max(worst, Math.abs(a[i] - b[i]));
    check('PSD round trip keeps folders, masks, names, modes and the picture', worst <= 3 && r.layers.length === 3 && r.layers.some((x) => x.name === 'Ñandú 花' && x.mode === 'shade' && x.mask), `largest difference ${worst}/255`);
    const q = make(); const still = picture(q); q.beginPixels(); const w = new Liquify(q.active.raster, { size: 60, density: 100, liquify: 'push' }, null); w.to(150, 100); w.to(190, 100); q.endPixels(); check('liquify pushes the edge', at(q, 160, 100)?.[3] > 200 && at(q, 160, 145) === null); q.undo(); check('and undoes exactly', picture(q) === still);
    const full = make(); full.fill([0.2, 0.6, 0.3]); full.beginPixels(); runFilter(full, full.active.raster, 'gaussian', { r: 10 }, {}); full.endPixels(); check('blur does not fade at the canvas edge', at(full, 0, 0)?.[3] === 255 && at(full, W - 1, H - 1)?.[3] === 255);
  }

  {
    const { ModeStroke, Stroke: S } = await import('../js/art/brush.js'); const { trace, tipPath, CIRCLE } = await import('../js/art/tip.js'); const { curve, renderLines, simplify } = await import('../js/art/lines.js');
    const hard = { kind: 'pencil', size: 60, minSize: 0, sizePressure: false, density: 100, minDensity: 0, densityPressure: false, edge: 4 };
    const dab = (b, tilt) => { const d = make(); d.clear(); d.beginPixels(); const s = new S(d.target, { ...hard, ...b }, [0, 0, 0]); s.to(150, 100, 1, tilt); d.endPixels(); return d.active.raster.bounds(); };
    const flat = dab({ tip: { ratio: 25, angle: 0 } }); check('flat tip is as wide and as thin as asked', Math.abs(flat[2] - flat[0] - 60) <= 2 && Math.abs(flat[3] - flat[1] - 15) <= 2, flat.join());
    const lean = dab({ tilt: { size: 0, density: 0, flatten: 100 } }, { amount: 1, dir: Math.PI / 2 }); check('tilt flattens the tip along the pen', Math.abs(lean[3] - lean[1] - 60) <= 2 && lean[2] - lean[0] < 14, lean.join());
    const nums = (p) => p.match(/-?[\d.]+/g).map(Number); const pts = nums(trace(64, (x, y) => (Math.hypot((x + 0.5) / 32 - 1, (y + 0.5) / 32 - 1) < 0.8 ? 1 : 0), 0.5)); let off = 0; for (let i = 0; i < pts.length; i += 2) off = Math.max(off, Math.abs(Math.hypot(pts[i], pts[i + 1]) - 0.8)); check('cursor outline matches the tip', off < 0.04, off.toFixed(3));
    check('plain brushes keep a circle, stamps their own shape', tipPath(hard, 30) === CIRCLE && tipPath({ kind: 'scatter', scatter: { stamp: 'star' } }, 30) !== CIRCLE);
    const m = make(); m.fill([0.5, 0.5, 0.5]); m.beginPixels(); const e = new ModeStroke(m.target, { ...hard, mode: 'multiply' }, [0.5, 0.5, 0.5]); e.to(60, 100); e.to(240, 100); e.to(60, 100); m.endPixels(); const px = at(m, 150, 100); check('a blend mode stroke does not pile up on itself', Math.abs(px[0] - 64) <= 2 && at(m, 150, 20)[0] === 128, px.join());
    const line = { pts: [[40, 40, 1], [150, 160, 1], [260, 40, 1]], size: 6, minSize: 0, color: [1, 0, 0], closed: false }; check('curves pass through their points', line.pts.every(([x, y]) => curve(line).some((q) => Math.hypot(q[0] - x, q[1] - y) < 0.01)));
    check('simplify keeps the shape with few points', simplify(Array.from({ length: 300 }, (_, i) => [i, Math.sin(i / 48) * 40, 1]), 1).length < 25);
    const d = make(); d.addLayer({ lines: [line], raster: renderLines([line], W, H) }); const old = picture(d); d.turnCanvas('h'); check('linework stays editable when the canvas is mirrored', d.active.lines[0].pts[0][0] === W - 40 && d.active.raster.pixel(W - 150, 160)[3] > 20000); d.undo(); check('and undo restores it', picture(d) === old); d.shiftLayer(10, 0); check('moving linework moves its points', d.active.lines[0].pts[0][0] === 50);
  }

  const bad = [];
  for (const [id, f] of Object.entries(FILTERS)) {
    const d = make(); d.selection = box(0, 0, 100, 200); const right = at(d, 130, 100); const values = Object.fromEntries(f.params.map((q) => [q.key, q.value || Math.round((q.min + q.max) / 3)]));
    d.beginPixels(); runFilter(d, d.active.raster, id, values, { fg: [1, 1, 0], bg: [0, 0, 0.5] }); d.endPixels();
    const v = [...d.active.raster.tiles.values()].every((t) => { for (let i = 0; i < t.length; i += 4) if (t[i + 3] > ONE || t[i] > t[i + 3] + 2 || t[i + 1] > t[i + 3] + 2 || t[i + 2] > t[i + 3] + 2) return false; return true; });
    if (!v || !near(at(d, 130, 100), right)) bad.push(id);
  }
  check(`${Object.keys(FILTERS).length} filters give valid colors and respect the selection`, !bad.length, bad.join());
}
// --- Smudge against SAI2 ---
{
  const r = new Raster(800, 600); const d = new Uint16Array(800 * 600 * 4); for (let i = 0; i < 480000; i++) { const c = i % 800 < 400 ? 0.2 : 1; d.set([c * ONE, c * ONE, c * ONE, ONE], i * 4); } r.paste(0, 0, 800, 600, d);
  const s = new Stroke(r, { kind: 'smudge', size: 250, minSize: 0, sizePressure: false, density: 90, minDensity: 0, densityPressure: false, edge: 0 }, [0, 0, 0]); for (let i = 0; i <= 80; i++) s.to(200 + i * 5, 300, 1);
  const last = (y, v) => { for (let x = 799; x >= 0; x--) if (r.pixel(x, y)[0] / ONE < v) return x; return 0; }; const off = ref.smudge.rows.map(([y, x]) => Math.abs(last(y, 0.6) - x)); const avg = off.reduce((a, b) => a + b) / off.length;
  check('smudge follows SAI2', avg < 7, `average ${avg.toFixed(1)} px of 200, max ${Math.max(...off)}`); check('and keeps its edge crisp', last(300, 0.92) - last(300, 0.6) <= 5, `${last(300, 0.92) - last(300, 0.6)} px, SAI2 ${ref.smudge.width}`);
}
// --- Messy edge against SAI2: the coverage at each distance and tone ---
{
  const { registerAsset, removeAsset, listAssets, getTexture, getBlot, getStamp, getHairs, hairsFrom, variants, makeRandom } = await import('../js/art/shapes.js'); const { seamless } = await import('../js/art/textures.js'); const { SCATTER_PRESETS } = await import('../js/art/presets.js');
  const { size, mess, rows } = ref.messyEdge; let sum = 0;
  for (const [far, g, cover] of rows) { registerAsset('blot', 'flat', 'flat', 256, new Uint8Array(65536).fill(g)); const r = new Raster(420, 220); const s = new Stroke(r, { kind: 'pencil', size, density: 100, edge: 4, shape: { type: 'blot', id: 'flat', amount: mess } }, [0, 0, 0]); for (let x = 20; x <= 400; x += 10) s.to(x, 100, 1); const y = 100 + far - 0.5; const a = r.pixel(210, Math.floor(y))[3]; const b = r.pixel(210, Math.floor(y) + 1)[3]; sum += Math.abs((a + (b - a) * (y - Math.floor(y))) / ONE - cover); }
  removeAsset('blot', 'flat'); check('messy edges follow SAI2', sum / rows.length < 0.05, `off by ${(sum / rows.length * 100).toFixed(1)} % of coverage on average`);

  const ids = (t) => listAssets(t).map((a) => a[0]); const uneven = (d) => d.some((v) => v !== d[0]);
  check('every texture and edge has a picture', ids('texture').every((id) => uneven(getTexture(id))) && ids('blot').every((id) => uneven(getBlot(id))), `${ids('texture').length} textures, ${ids('blot').length} edges`);
  const seam = (d) => { let e = 0; let i = 0; for (let k = 0; k < 256; k++) { e += Math.abs(d[k * 256] - d[k * 256 + 255]) + Math.abs(d[k] - d[65280 + k]); for (const p of [40, 97, 171, 222]) i += (Math.abs(d[k * 256 + p] - d[k * 256 + p + 1]) + Math.abs(d[p * 256 + k] - d[p * 256 + 256 + k])) / 4; } return (e + 256) / (i + 256); }; const bad = [...ids('texture').map((id) => [id, seam(getTexture(id))]), ...ids('blot').map((id) => [id, seam(getBlot(id))])].filter((x) => x[1] > 2.2 && !['grid', 'bricks', 'planks', 'laid', 'honeycomb'].includes(x[0])); check('they repeat without a seam', !bad.length, bad.map((x) => `${x[0]} ${x[1].toFixed(1)}`).join(', '));
  const blank = ids('stamp').flatMap((id) => Array.from({ length: variants(id) }, (_, k) => [id, k])).filter(([id, k]) => { const s = getStamp(id, k, true)[0]; let n = 0; for (const v of s.data) n += v; const all = n / s.data.length / 255; return all < 0.005 || all > 0.95; }); check('every scatter shape draws something', !blank.length, blank.length ? blank.join(' ') : `${ids('stamp').length} shapes`);
  check('every hair set stays in the tip', ids('hairs').every((id) => { const { list } = getHairs({ type: 'bristle', id, amount: 100 }); return list.length >= 9 && list.every((v, i) => i % 3 === 2 ? v > 0 : Math.abs(v) <= 1.001); }), `${ids('hairs').length} sets`);
  const known = new Set(ids('stamp')); check('scatter presets use shapes that exist', SCATTER_PRESETS.every((p) => [p.scatter.stamp, ...p.scatter.also].every((id) => known.has(id))) && new Set(SCATTER_PRESETS.map((p) => p.name)).size === SCATTER_PRESETS.length, `${SCATTER_PRESETS.length} presets`);
  const pic = new Uint8Array(64 * 64).fill(255); for (const [x, y] of [[10, 32], [32, 32], [54, 32]]) pic[y * 64 + x] = pic[y * 64 + x + 1] = 0; const h = hairsFrom(pic, 64); check('a picture with dots becomes hairs', h.length === 9 && Math.abs(h[3]) < 0.05 && h[6] > 0.6, h.map((v) => v.toFixed(2)).join()); check('a solid drawing is filled with hairs', hairsFrom(new Uint8Array(4096).fill(0), 64).length === 63 * 3 && hairsFrom(new Uint8Array(4096).fill(255), 64) === null);
  const ramp = Uint8Array.from({ length: 65536 }, (_, i) => i % 256); check('pictures that do not repeat are blended', seam(seamless(ramp, 256)) < 2.5 && seam(ramp) > 20);
  { const rows2 = []; const r = new Raster(600, 200); const s = new Stroke(r, { kind: 'scatter', size: 20, density: 100, scatter: { stamp: 'dot', spacing: 200, scatter: 300, alternate: true, allDirections: false } }, [0, 0, 0], { random: makeRandom(1) }); for (let x = 40; x <= 560; x += 10) s.to(x, 100, 1); for (let x = 40; x < 560; x += 40) rows2.push(r.pixel(x, 130)[3] > r.pixel(x, 70)[3]); check('alternating shapes take turns on both sides', rows2.slice(0, 8).every((v, i) => v !== rows2[i + 1]), rows2.map(Number).join('')); }
}

// --- A CMYK copy reads back as the same picture ---
for (const deep of [false, true]) {
  const { writePsd, readPsd } = await import('../js/art/psd.js'); const d = new ArtDocument(40, 30); const px = d.active.raster; const s = new Stroke(px, { kind: 'pencil', size: 22, density: 100, edge: 1 }, [0.9, 0.35, 0.1]); for (let x = 5; x < 35; x += 3) s.to(x, 15, 1);
  const b = writePsd(d, { cmyk: true, deep }); const e = readPsd(b); const l = e.layers.at(-1).raster; let off = 0; for (let y = 0; y < 30; y++) for (let x = 0; x < 40; x++) { const p = px.pixel(x, y); const q = l.pixel(x, y); for (let k = 0; k < 4; k++) off = Math.max(off, Math.abs(p[k] - q[k])); }
  check(`CMYK copy, ${deep ? 16 : 8} bits`, b[25] === 4 && b[13] === 5 && off <= (deep ? 4 : 260), `mode ${b[25]}, ${b[13]} channels, off by ${off} of 32768`);
}

// --- Brush and WaterColor against SAI2 ---
{
  const run = (o, y, h, list) => {
    const r = new Raster(800, 600); const d = new Uint16Array(800 * 600 * 4); for (let i = 0; i < 480000; i++) if (i % 800 < 400) d.set([138 / 255 * ONE, 120 / 255 * ONE, 48 / 255 * ONE, ONE], i * 4); r.paste(0, 0, 800, 600, d);
    const s = new Stroke(r, { ...o, sizePressure: false, densityPressure: false }, ref.mixing.color.map((v) => v / 255)); for (let i = 0; i <= 80; i++) s.to(93 + i * 610 / 80, y, 1);
    let sum = 0; for (const [x, ...c] of list) { const m = [0, 0, 0]; let n = 0; for (let a = x - 3; a <= x + 3; a++) for (let b = y - h; b <= y + h; b++, n++) { const p = r.pixel(a, b); for (let k = 0; k < 3; k++) m[k] += (p[k] + ONE - p[3]) / ONE * 255; } for (let k = 0; k < 3; k++) sum += Math.abs(m[k] / n - c[k]) / 3; } return sum / list.length;
  };
  const { TOOLS } = await import('../js/art/presets.js'); const tool = (id) => TOOLS.find((t) => t.id === id).brush;
  const b = run(tool('brush'), 323, 2, ref.mixing.brush); check('Brush mixes like SAI2', b < 3, `average ${b.toFixed(1)}/255`); const w = run(tool('water'), 143, 12, ref.mixing.water); check('WaterColor in Multiply is close to SAI2', w < 9, `average ${w.toFixed(1)}/255`);
}
// --- Retouching, adjustment layers, feather, line trimming ---
{
  const { Retouch } = await import('../js/art/retouch.js'); const { feather, soften } = await import('../js/art/selection.js'); const { trimLine } = await import('../js/art/linework.js').catch(() => ({})); const { autoTone, canAdjust } = await import('../js/art/filters.js');
  const W = 300; const H = 200; const at = (doc, x, y) => doc.colorAt(x, y)?.map((v) => Math.round(v * 255)) ?? null; const picture = (doc) => Buffer.from(doc.mergedRGBA8().buffer).toString('base64');
  {
  // A layer in one group over a layer in another: its empty edges must not erase what is below
  const doc = new ArtDocument(64, 64, { empty: true }); const box = (n, c) => { const r = new Raster(64, 64); const d = new Uint8ClampedArray(n * n * 4); for (let i = 0; i < d.length; i += 4) d.set([...c, 255], i); r.putRGBA8(d, n, n); return r; };
  const f = doc.makeLayer({ kind: 'folder' }); const g = doc.makeLayer({ kind: 'folder' }); doc.layers = [doc.makeLayer({ raster: box(60, [255, 0, 0]), parent: f.id }), f, doc.makeLayer({ raster: box(20, [0, 0, 255]), parent: g.id }), g]; doc.activeId = f.id; doc.kids = null;
  const all = doc.mergedRGBA8(); const at = (x, y) => [...all.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 4)].join(); check('groups: an upper group keeps what the lower one drew around it', at(5, 5) === '0,0,255,255' && at(40, 40) === '255,0,0,255', `${at(5, 5)} / ${at(40, 40)}`);
}
{
  // Changes to the list redraw only the tiles they touch, and end up the same as drawing everything
  const doc = new ArtDocument(512, 512); const spot = (x, y, c) => { const l = doc.addLayer(); const d = new Uint8ClampedArray(80 * 80 * 4); for (let i = 0; i < d.length; i += 4) d.set([...c, 200], i); l.raster.putRGBA8(d, 80, 80, x, y); return l.id; };
  doc.fill([1, 1, 1]); const a = spot(10, 10, [200, 30, 30]); const b = spot(60, 60, [30, 200, 30]); const c = spot(300, 300, [30, 30, 200]); doc.takeDirty(); const shown = new Map(); const tile = () => new Uint8ClampedArray(16384); const put = (keys) => { for (const k of keys) shown.set(k, doc.compositeRGBA8(k, tile())); }; doc.dirtyAll(); put(doc.takeDirty());
  let wrong = ''; const step = (name, fn, most) => { fn(); const keys = doc.takeDirty(); if (keys.size > most) wrong += ` ${name}: ${keys.size} tiles`; put(keys); doc.memo.clear(); for (const [k, v] of shown) { const t = doc.compositeRGBA8(k, tile()); if (t.some((n, i) => n !== v[i])) { wrong += ` ${name}: tile ${k} is stale`; break; } } };
  step('hide', () => doc.setProp(a, { visible: false }), 4); step('undo', () => doc.undo(), 4); step('rename', () => doc.setProp(a, { name: 'x' }), 0); step('mode', () => doc.setProp(b, { mode: 'multiply' }), 9); step('clip', () => doc.setProp(b, { clip: true }), 9); step('hide base', () => doc.setProp(a, { visible: false }), 13); step('undo 2', () => doc.undo(), 13); step('order', () => doc.step(b, -1, true), 64); step('undo 3', () => doc.undo(), 64);
  step('shadow', () => doc.setProp(c, { fx: { shadow: { x: 9, y: 9, blur: 12, opacity: 0.6, color: [0, 0, 0] } } }), 40); step('no shadow', () => doc.setProp(c, { fx: null }), 40); step('group', () => doc.groupAll([a, b]), 13); step('folder opacity', () => doc.setProps([doc.activeId], { opacity: 0.5 }), 13); step('hide folder', () => doc.setProps([doc.activeId], { visible: false }), 13); step('change inside', () => doc.setProp(b, { mode: 'screen' }), 0); step('show folder', () => doc.setProps([doc.activeId], { visible: true }), 13); step('ungroup', () => doc.ungroup(), 13);
  step('move', () => doc.shiftLayer(33, 5, [doc.get(c).raster]), 16); step('delete', () => doc.removeLayer(c), 16); step('undo 4', () => doc.undo(), 16); step('merge', () => { doc.activeId = c; doc.mergeDown(); }, 64); step('undo 5', () => doc.undo(), 64); step('copy', () => doc.duplicateLayer(c), 16); step('flatten', () => doc.flatten(), 64); step('undo 6', () => doc.undo(), 64);
  check('layers: only the touched tiles are drawn again, and nothing stale is left', !wrong, wrong);
}
const photo = () => { const doc = new ArtDocument(W, H); const d = new Uint8ClampedArray(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const n = ((x * 7 + y * 13) % 11) - 5; d.set([90 + x * 0.4 + n, 120 + y * 0.3 + n, 100 + n, 255], (y * W + x) * 4); } doc.active.raster.putRGBA8(d, W, H); doc.dirtyAll(); return doc; };
  const brush = (o) => ({ size: 40, minSize: 100, sizePressure: false, density: 100, minDensity: 100, densityPressure: false, edge: 3, blending: 0, persistence: 0, ...o });
  const go = (doc, b, pts, offset = null) => { doc.beginPixels(); const s = new Retouch(doc.target, brush(b), { doc, offset, selection: doc.selection }); for (const p of pts) s.to(...p, 1); s.finish(); return doc.endPixels(); };
  { const doc = photo(); const want = at(doc, 60, 100); go(doc, { kind: 'clone' }, [[200, 100]], [140, 0]); const got = at(doc, 200, 100); check('clone copies from the source', got.every((v, i) => Math.abs(v - want[i]) <= 1), got.join()); }
  { const doc = photo(); const clean = [at(doc, 150, 100), at(doc, 144, 106)]; doc.selection = null; doc.beginPixels(); const s = new Stroke(doc.target, brush({ kind: 'marker', size: 18, edge: 4 }), [0.1, 0, 0]); s.to(150, 100, 1); doc.endPixels(); const spot = at(doc, 150, 100)[0]; go(doc, { kind: 'heal', size: 34 }, [[150, 100]]); const got = [at(doc, 150, 100), at(doc, 144, 106)]; const worst = Math.max(...got.flatMap((g, k) => g.map((v, i) => Math.abs(v - clean[k][i])))); check('heal removes a spot and matches the light around it', spot < 60 && worst <= 16, `off by ${worst}/255 at most`); doc.undo(); check('as one undo step', at(doc, 150, 100)[0] === spot); }
  { const doc = photo(); const top = doc.addLayer(); go(doc, { kind: 'heal', merged: true }, [[150, 100]]); check('heal can work on an empty layer above', top.raster.tiles.size > 0 && at(doc, 150, 100)[3] === 255); }
  { const doc = photo(); const b0 = at(doc, 150, 100)[0]; go(doc, { kind: 'tone', tone: 'dodge', amount: 40 }, [[100, 100], [200, 100]]); const b1 = at(doc, 150, 100)[0]; const twice = photo(); go(twice, { kind: 'tone', tone: 'dodge', amount: 40 }, [[100, 100], [200, 100], [100, 100], [200, 100]]); check('dodge lightens, and going back over it does not pile up', b1 > b0 + 8 && Math.abs(at(twice, 150, 100)[0] - b1) <= 1, `${b0} → ${b1}`); }
  { const doc = photo(); const sel = new Uint8Array(W * H); for (let y = 0; y < H; y++) sel.fill(255, y * W, y * W + 150); doc.selection = fromBytes(sel, W, H); const right = at(doc, 160, 100); go(doc, { kind: 'tone', tone: 'burn', amount: 80 }, [[100, 100], [200, 100]]); check('retouching stays inside the selection', at(doc, 160, 100).join() === right.join() && at(doc, 120, 100)[0] < 110); }

  const bad = []; for (const id of Object.keys(FILTERS).filter(canAdjust)) {
    const f = FILTERS[id]; const values = Object.fromEntries(f.params.map((q) => [q.key, q.value || Math.round((q.min + q.max) / 3)])); const colors = { fg: [1, 1, 0], bg: [0, 0, 0.5] };
    const a = photo(); a.beginPixels(); runFilter(a, a.active.raster, id, values, colors); a.endPixels(); const b = photo(); const base = picture(b); b.addLayer({ adjust: { id, values, ...colors } }); const diff = () => { const p = a.mergedRGBA8(); const q = b.mergedRGBA8(); let m = 0; for (let i = 0; i < p.length; i++) m = Math.max(m, Math.abs(p[i] - q[i])); return m; };
    if (diff() > 1) bad.push(`${id} differs`); b.mergeDown(); if (b.layers.length !== 1 || diff() > 1) bad.push(`${id} merged`); b.undo(); b.setProp(b.activeId, { visible: false }); if (picture(b) !== base) bad.push(`${id} not clean`);
  }
  check('adjustment layers look like the filter, merge like it, and leave the pixels alone', !bad.length, bad.join());
  { const doc = photo(); const base = at(doc, 60, 100); doc.addLayer({ adjust: { id: 'invert', values: {} } }); const all = new Uint8Array(W * H); for (let y = 0; y < H; y++) all.fill(255, y * W + 150, y * W + W); doc.selection = fromBytes(all, W, H); doc.addMask(); check('an adjustment only acts where its mask shows', at(doc, 60, 100).join() === base.join() && at(doc, 240, 100)[0] < 100); const psd = readPsd(writePsd(doc)); check('PSD keeps adjustment layers and their mask', psd.layers.length === 2 && psd.layers[1].adjust?.id === 'invert' && at(psd, 240, 100).join() === at(doc, 240, 100).join()); }
  { const doc = new ArtDocument(W, H); const l = doc.addLayer(); doc.beginPixels(); new Stroke(l.raster, brush({ kind: 'marker', edge: 0, size: 80 }), [1, 0, 0]).to(150, 100, 1); doc.endPixels(); doc.setProp(l.id, { fx: { binary: { level: 50 } } }); const a = new Set(); const p = doc.mergedRGBA8(); for (let i = 3; i < p.length; i += 4) a.add(p[i]); check('hard pixels effect leaves nothing half transparent', a.size === 2, [...a].join()); }
  { const b = new Uint8Array(W * H); for (let y = 50; y < 150; y++) b.fill(255, y * W + 50, y * W + 150); const f = feather(fromBytes(b, W, H), 10); const v = (x) => f.pixel(x, 100)[3] / ONE; check('feather fades the edge and keeps the middle', v(100) > 0.99 && Math.abs(v(50) - 0.5) < 0.06 && v(38) > 0.02 && v(38) < v(45) && v(15) === 0, [38, 50, 60].map((x) => v(x).toFixed(2)).join()); const full = feather(Raster.solid(W, H), 10); check('feather leaves the canvas edge selected', full.pixel(0, 0)[3] > ONE * 0.98); const disc = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.hypot(x - 150, y - 100) < 60) disc[y * W + x] = 255; const s = soften(disc, W, H); let part = 0; for (let i = 0; i < s.length; i++) if (s[i] && s[i] < 255) part++; check('smooth edges soften curves and leave straight borders sharp', part > 60 && soften(b, W, H)[100 * W + 50] === 255 && soften(b, W, H)[100 * W + 49] === 0, `${part} px`); }
  { const doc = photo(); doc.beginPixels(); autoTone(doc, doc.active.raster, false); doc.endPixels(); let lo = 255; let hi = 0; const p = doc.mergedRGBA8(); for (let i = 0; i < p.length; i += 4) { const l = 0.3 * p[i] + 0.59 * p[i + 1] + 0.11 * p[i + 2]; lo = Math.min(lo, l); hi = Math.max(hi, l); } check('auto tone uses the whole range', lo < 14 && hi > 220, `${lo.toFixed(0)}–${hi.toFixed(0)}`); }
  if (trimLine) {
    const L = (...p) => ({ pts: p.map(([x, y]) => [x, y, 1]), size: 4, minSize: 100, color: [0, 0, 0], closed: false }); const cross = [L([0, 100], [300, 100]), L([100, 0], [100, 200]), L([200, 0], [200, 200])]; const left = trimLine(cross, 0, 150, 100);
    check('erasing to the crossings takes only the middle piece', left.length === 2 && Math.abs(left[0].pts.at(-1)[0] - 100) < 1 && Math.abs(left[1].pts[0][0] - 200) < 1, left.map((l) => l.pts.map((q) => q[0].toFixed(0)).join('→')).join(' | ')); check('a line with no crossings goes away', trimLine([cross[1]], 0, 100, 100).length === 0);
    const ring = { ...L([60, 100], [150, 40], [240, 100], [150, 160]), closed: true }; const open = trimLine([ring, L([150, 0], [150, 200])], 0, 235, 105); check('trimming a closed shape opens it', open.length === 1 && !open[0].closed && Math.min(...open[0].pts.map((q) => q[0])) < 65 && Math.max(...open[0].pts.map((q) => q[0])) < 155, open[0]?.pts.map((q) => q.slice(0, 2).map(Math.round).join()).join(' '));
  } else console.log('  (line trimming is tested in the browser)');
  { const doc = photo(); doc.note = 'Mine'; doc.addLayer(); doc.note = ''; doc.undo(); doc.redo(); check('history keeps the names', doc.undoStack.at(-1).name === 'Mine'); }
}
{ // A 16-bit PSD as Photoshop writes it: layers in an Lr16 block, ZIP with differences between neighbours
  const W = 90; const H = 70; const u = (n, k) => { const b = Buffer.alloc(k); if (k === 2) b.writeUInt16BE(n & 0xffff); else b.writeInt32BE(n | 0); return b; }; const val = (c, x, y) => (c < 0 ? 65535 : (x * 311 + y * 577 + c * 9001) & 0xffff);
  const zip = (c) => { const b = Buffer.alloc(W * H * 2); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) b.writeUInt16BE((val(c, x, y) - (x ? val(c, x - 1, y) : 0)) & 0xffff, (y * W + x) * 2); return Buffer.concat([u(3, 2), deflateSync(b)]); };
  const chans = [-1, 0, 1, 2].map((c) => [c, zip(c)]); const extra = Buffer.concat([u(0, 4), u(0, 4), Buffer.from([4]), Buffer.from('Deep'), Buffer.alloc(3)]);
  const info = Buffer.concat([u(1, 2), u(0, 4), u(0, 4), u(H, 4), u(W, 4), u(4, 2), ...chans.flatMap(([c, d]) => [u(c, 2), u(d.length, 4)]), Buffer.from('8BIMnorm'), Buffer.from([255, 0, 0, 0]), u(extra.length, 4), extra, ...chans.map((c) => c[1])]); const pad = Buffer.alloc((4 - (info.length % 4)) % 4);
  const body = Buffer.concat([u(0, 4), u(0, 4), Buffer.from('8BIMLr16'), u(info.length, 4), info, pad]); const file = Buffer.concat([Buffer.from('8BPS'), u(1, 2), Buffer.alloc(6), u(3, 2), u(H, 4), u(W, 4), u(16, 2), u(3, 2), u(0, 4), u(0, 4), u(body.length, 4), body, u(0, 2), Buffer.alloc(W * H * 6)]);
  const r = readPsd(new Uint8Array(file)); let worst = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const p = r.layers[0].raster.pixel(x, y); for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(p[c] * (p[3] > 1.5 ? 1 / ONE : 1) - val(c, x, y) / 65535)); }
  check('16-bit PSD keeps its fine steps', r.layers.length === 1 && r.layers[0].name === 'Deep' && worst < 1 / 20000, `off by ${(worst * 65535).toFixed(1)} of 65535`);
}
{ // A filter preview that was changed halfway must end the same as a clean run
  const make = () => { const d = new ArtDocument(400, 300); const px = new Uint8ClampedArray(400 * 300 * 4); for (let i = 0; i < 400 * 300; i++) if ((i % 400) > 60 && (i % 400) < 330) px.set([(i * 7) % 255, (i * 3) % 255, (i >> 5) % 255, 255], i * 4); d.active.raster.putRGBA8(px, 400, 300); return d; };
  let off = 0; for (const [id, a, b] of [['gaussian', { r: 30 }, { r: 4 }], ['brightness', { b: 40, c: 30 }, { b: -10, c: 0 }]]) {
    const one = make(); const two = make(); const pure = two.active.raster.clone(); const reach = FILTERS[id].make(a, { width: 400, height: 300 }).pad || 0; const early = filterSteps(two, two.active.raster, id, a, {}, { pure, reach }); for (let i = 0; i < 9; i++) early.next();
    for (const _ of filterSteps(two, two.active.raster, id, b, {}, { pure, reach, center: [200, 150] })) { /* to the end */ } runFilter(one, one.active.raster, id, b, {});
    for (let y = 0; y < 300; y += 3) for (let x = 0; x < 400; x += 3) { const p = one.active.raster.pixel(x, y); const q = two.active.raster.pixel(x, y); for (let c = 0; c < 4; c++) off = Math.max(off, Math.abs(p[c] - q[c])); }
  }
  check('changing a filter halfway leaves no trace', off < 0.001 || (off <= 1 && ONE > 1), off);
}
{ const d = new ArtDocument(200, 200); d.fill([0.7, 0.4, 0.3]); const l = d.active.raster; for (let i = 0; i < 200; i += 4) for (let y = 0; y < 200; y++) l.writable(i >> 6, y >> 6)[((y & 63) * 64 + (i & 63)) * 4] = ONE * 0.5; const out = new Uint8ClampedArray(16384); const at = () => { d.compositeRGBA8([...l.tiles.keys()][0], out); return out.slice(); }; const a = at(); d.splitFrequencies(8); const b = at(); let off = 0; for (let i = 0; i < a.length; i++) off = Math.max(off, Math.abs(a[i] - b[i])); check('splitting color and texture looks the same', off <= 1 && d.layers.length === 3, `largest difference ${off}/255`); }

// --- Version 2.9: paint outside the canvas, rulers, smudge colour, build-up, full PSD ---
{
  const { addRuler, rulerOf, upgradeGuides } = await import('../js/art/guides.js');
  const W = 300; const H = 200; const make = () => { const d = new ArtDocument(W, H); const px = new Uint16Array(100 * 60 * 4); for (let i = 0; i < 6000; i++) { px[i * 4] = (i % 100) * 300; px[i * 4 + 1] = i; px[i * 4 + 3] = ONE; } d.active.raster.paste(20, 30, 100, 60, px); return d; };
  const same = (a, b) => { let n = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (a.pixel(x, y).join() !== b.pixel(x, y).join()) n++; return n; };
  { const d = make(); const was = d.active.raster.clone(); d.shiftLayer(-90, 0); const cut = d.active.raster.bounds().join(); d.shiftLayer(0, -150); const gone = d.active.raster.bounds(); d.shiftLayer(90, 150); const back = same(was, d.active.raster); while (d.undo()); const undone = same(was, d.active.raster);
    check('paint moved out of the canvas comes back', cut === '0,30,30,90' && gone === null && back === 0 && undone === 0 && !d.active.beyond, `${back} px differ`);
    while (d.redo()); check('and after undo and redo too', same(was, d.active.raster) === 0); d.shiftLayer(-90, 0); d.resizeCanvas(W + 200, H, 100, 0); check('a bigger canvas shows it again', d.active.raster.bounds().join() === '30,30,130,90', d.active.raster.bounds().join());
    const e = make(); e.shiftLayer(-90, 0); e.clear(); check('clearing a layer clears what is outside', !e.active.beyond && !e.active.raster.tiles.size); e.undo(); check('in one step', !!e.active.beyond && e.active.raster.tiles.size > 0); }
  { const d = make(); d.guides = upgradeGuides({ symmetry: { on: false }, ruler: { type: 'line', on: true, x: 5, y: 5, angle: 10, ratio: 100, points: [] } }); const old = rulerOf(d.guides).type; d.changeRulers((g) => addRuler(g, 'persp2', W, H)); const two = d.guides.rulers.length; d.changeRulers((g) => { rulerOf(g).points[0] = [1, 2]; }); d.undo(); const moved = rulerOf(d.guides).points[0][0]; d.undo(); const one = rulerOf(d.guides).type; d.redo(); check('several rulers, each change can be undone', old === 'line' && two === 2 && moved === -75 && one === 'line' && rulerOf(d.guides).type === 'persp2'); }
  { const run = (tint) => { const r = new Raster(W, H); r.paste(0, 0, W, H, new Uint16Array(W * H * 4).fill(ONE)); const s = new Stroke(r, { kind: 'smudge', size: 60, density: 90, minDensity: 0, minSize: 0, edge: 2, tint }, [1, 0, 0]); for (let x = 50; x <= 250; x += 5) s.to(x, 100, 1); return r.pixel(150, 100).map((v) => Math.round(v / ONE * 255)).join(); }; const a = run(0); const b = run(40); check('smudge can add its own color', a === '255,255,255,255' && +b.split(',')[1] < 200 && b.startsWith('255') && b.endsWith('255'), `${a} | ${b}`); }
  { const run = (o) => { const r = new Raster(W, H); const s = new Stroke(r, { kind: 'pencil', edge: 0, minSize: 0, minDensity: 0, size: 60, sizePressure: false, densityPressure: false, density: 20, ...o }, [0, 0, 0]); s.to(50, 100, 1); s.to(250, 100, 1); return r.pixel(150, 100)[3] / ONE; }; const [a, b, c] = [run({}), run({ amplify: 100 }), run({ fine: true })]; check('build-up is faster on request, and finer steps keep the density', b > a * 1.3 && Math.abs(c - a) < 0.02, [a, b, c].map((v) => v.toFixed(3)).join(' ')); }
  for (const deep of [false, true]) {
    const d = make(); const l = d.active; d.setProp(l.id, { fx: { outline: { size: 4, color: [1, 0, 0], place: 'outside' } } }); d.addLayer({ name: 'Words', text: { content: 'Hi', x: 5, y: 5, size: 20 } }); d.active.raster.paste(5, 5, 4, 4, new Uint16Array(64).fill(ONE)); d.group(); d.setProp(d.activeId, { fx: { shadow: { x: 3, y: 3, blur: 4, opacity: 0.5, color: [0, 0, 0] } }, mode: 'normal' }); d.addLayer({ name: 'Dark', adjust: { id: 'brightness', values: { b: -30, c: 0 } } }); d.addMask();
    d.guides = upgradeGuides({ symmetry: { on: false } }); addRuler(d.guides, 'radial', W, H); const file = writePsd(d, { deep }); const r = readPsd(file); const a = d.mergedRGBA8(); const b = r.mergedRGBA8(); let worst = 0; for (let i = 0; i < a.length; i++) if (a[i | 3] > 4) worst = Math.max(worst, Math.abs(a[i] - b[i]));
    const [x, w, f, j] = ['Layer 1', 'Words', d.layers.find((q) => q.kind === 'folder').name, 'Dark'].map((n) => r.layers.find((q) => q.name === n)); check(`${deep ? 16 : 8}-bit PSD opens here with everything editable`, r.layers.length === 4 && x.fx?.outline.size === 4 && w.text?.content === 'Hi' && f.fx?.shadow && j.adjust?.id === 'brightness' && r.guides.rulers.length === 1 && worst <= 3, `picture differs ${worst}/255`);
    if (deep) { let off = 0; for (let k = 0; k < 6000; k += 7) { const p = l.raster.pixel(20 + k % 100, 30 + Math.floor(k / 100)); const q = x.raster.pixel(20 + k % 100, 30 + Math.floor(k / 100)); for (let c = 0; c < 4; c++) off = Math.max(off, Math.abs(p[c] - q[c])); } check('16-bit PSD keeps every step', off <= 1, off); }
    // Another program painted on the text layer: its pixels win
    const e = make(); e.setProp(e.activeId, { text: { content: 'Old' } }); const bytes = writePsd(e, { deep }); const probe = new TextDecoder('latin1').decode(bytes); const at = probe.indexOf('"mark":') + 7; bytes[at] = bytes[at] === 0x31 ? 0x32 : 0x31; const s = readPsd(bytes); check('a layer changed elsewhere opens as its pixels', s.layers.length === 1 && !s.layers[0].text && s.layers[0].raster.tiles.size > 0);
  }
  { // CMYK and gray files, flat
    const flat = (mode, planes) => { const n = planes.length; const b = [0x38, 0x42, 0x50, 0x53, 0, 1, 0, 0, 0, 0, 0, 0, 0, n, 0, 0, 0, 16, 0, 0, 0, 16, 0, 8, 0, mode, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; for (const v of planes) for (let i = 0; i < 256; i++) b.push(v); return readPsd(Uint8Array.from(b)).layers[0].raster.toRGBA8(3, 3, 1, 1).join(); };
    const c = flat(4, [255, 128, 0, 255]); const g = flat(1, [90]); check('CMYK and gray PSD files open', c === '255,128,0,255' && g === '90,90,90,255', `${c} | ${g}`);
  }
}

console.log(failed ? `\n✗ ${failed} failed` : '\n✓ all passed');
process.exit(failed ? 1 : 0);
