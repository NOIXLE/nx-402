/* Tools that aren't brushes. Each has:
 *   down(p, e) → an action { move(p, e), up(p, e), cancel(), draw(g, zoom) } or null
 *   fields → its settings, shown in the left panel (kept in app.state.opts[tool id])
 * Points are canvas px.
 */
import { app, el, clamp, hex, canEdit, sketch, stamp, Raster, ONE } from './app.js';
import { combine, fromBytes, flood, soften, grow as growRaster } from './selection.js';
import { barMode, dragHandle, drawHandles, startCrop } from './crop.js';
import { Stroke, Stabilizer } from './brush.js';
import { startTransform } from './transform-mode.js';
import { textLayerAt, editText, newText, moveText, pathAction } from './text.js';
import { tear, TEAR_FIELDS } from './collage.js';
import { linePen, lineEdit, lineOverlay } from './linework.js';
import { MEASURE_FIELDS, measureDown } from './measure.js';
import { slider, segments } from './controls.js';

const R = (key, label, min, max, value, unit = '') => ({ key, label, type: 'range', min, max, value, unit });
const C = (key, label, options, value) => ({ key, label, type: 'choice', options, value });
const B = (key, label, value, title = '') => ({ key, label, type: 'check', value, title });
const HOW = C('op', 'Action', [['new', 'New selection'], ['add', 'Add'], ['subtract', 'Subtract'], ['intersect', 'Intersect']], 'new');
const SOURCE = C('from', 'Look at', [['merged', 'Whole image'], ['layer', 'Active layer'], ['source', 'Reference layer']], 'merged');
const opt = () => app.state.opts[app.state.toolId];

/** Shift adds, Alt subtracts, both intersect. */
const opFor = (e) => (e.shiftKey && e.altKey ? 'intersect' : e.shiftKey ? 'add' : e.altKey ? 'subtract' : opt().op);
function setSelection(raster, op) { const { doc } = app; if (doc.select(combine(doc.selection, raster?.tiles.size ? raster : null, op))) app.changed(); else app.draw(); }

function boxOf(p, q, e) {
  let dx = q[0] - p[0]; let dy = q[1] - p[1]; if (e.shiftKey && opt().op === 'new' && e.held) { const m = Math.max(Math.abs(dx), Math.abs(dy)); dx = m * Math.sign(dx || 1); dy = m * Math.sign(dy || 1); }
  return [Math.min(p[0], p[0] + dx), Math.min(p[1], p[1] + dy), Math.max(p[0], p[0] + dx), Math.max(p[1], p[1] + dy)];
}
const dashed = (g, zoom, path) => { g.beginPath(); path(); g.lineWidth = 1 / zoom; g.setLineDash([]); g.strokeStyle = '#000'; g.stroke(); g.setLineDash([4 / zoom, 4 / zoom]); g.strokeStyle = '#fff'; g.stroke(); g.setLineDash([]); };
const poly = (g, pts) => pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
const around = (pts, m = 2) => { let a = Infinity; let b = Infinity; let c = -Infinity; let d = -Infinity; for (const [x, y] of pts) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); } return [a - m, b - m, c + m, d + m]; };

function marquee(round) {
  return (p, e) => {
    const op = opFor(e); let box = null;
    return {
      move(q, ev) { box = boxOf(p, q, { shiftKey: ev.shiftKey, held: !e.shiftKey }); },
      up() {
        if (!box || box[2] - box[0] < 1 || box[3] - box[1] < 1) { if (op === 'new') setSelection(null, 'new'); return; }
        const [x0, y0, x1, y1] = round ? box : box.map(Math.round);
        setSelection(sketch([x0 - 1, y0 - 1, x1 + 1, y1 + 1], (g) => { g.fillStyle = '#fff'; g.beginPath(); if (round) g.ellipse((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2, 0, 0, 7); else g.rect(x0, y0, x1 - x0, y1 - y0); g.fill(); }), op);
      },
      draw(g, zoom) { if (box) dashed(g, zoom, () => { const [a, b, c, d] = box; if (round) g.ellipse((a + c) / 2, (b + d) / 2, (c - a) / 2, (d - b) / 2, 0, 0, 7); else g.rect(a, b, c - a, d - b); }); }
    };
  };
}
const polygonSelection = (pts) => sketch(around(pts), (g) => { g.fillStyle = '#fff'; g.beginPath(); poly(g, pts); g.fill(); });

/** Freehand path; `done(points, e)` on release. `steady` smooths it with the stabilizer, as brushes do. */
export function freehand(done, steady = false) {
  return (p, e) => { const pts = [p]; const add = (q) => { const l = pts.at(-1); if (Math.hypot(q[0] - l[0], q[1] - l[1]) > 0.7) pts.push(q); }; const stab = steady ? new Stabilizer(app.state.stabilizer) : null; const take = (list) => { for (const q of list) add([q.x, q.y]); }; if (stab) take(stab.push(...p, 1, e.timeStamp)); return { move(q, ev) { if (stab) take(stab.push(...q, 1, ev.timeStamp)); else add(q); }, up() { if (stab) take(stab.finish()); done(pts, e); }, draw(g, zoom) { dashed(g, zoom, () => { poly(g, pts); g.closePath(); }); } }; };
}

/** Selection pen and eraser: brushes that paint on the selection. */
function selectionPen(erase) {
  return (p, e) => {
    const { doc } = app; const work = doc.selection ? doc.selection.clone() : new Raster(doc.width, doc.height);
    const s = new Stroke(work, { kind: erase ? 'eraser' : 'marker', size: opt().size, minSize: opt().min, sizePressure: true, density: 100, minDensity: 0, densityPressure: false, edge: opt().soft ? 1 : 4, blending: 0, persistence: 0, dilution: 0 }, [1, 1, 1]);
    const at = (q, ev) => s.to(q[0], q[1], ev.pointerType === 'pen' ? ev.pressure : 1); at(p, e); app.state.previewSelection = work;
    return { move: at, up() { app.state.previewSelection = null; work.prune(); if (doc.select(work)) app.changed(); }, cancel() { app.state.previewSelection = null; } };
  };
}

function picture() {
  const { doc } = app;
  if (opt().from === 'merged') return doc.mergedRGBA8();
  if (opt().from === 'source') {
    const l = doc.layers.find((x) => x.source); if (!l) { app.toast('Mark a layer as Reference first (the bookmark under its opacity)', 'warn'); return null; }
    return doc.bake((key) => { const b = new Float32Array(64 * 64 * 4); return doc.composeGroup([{ ...l, visible: true, opacity: 1, mode: 'normal', clip: false }], b, key) ? b : null; }).toRGBA8();
  }
  const l = doc.active; if (!l.raster) { app.toast('Pick a layer, not a folder', 'warn'); return null; }
  return l.raster.toRGBA8();
}
function fillArea(p) {
  const { doc } = app; const x = Math.floor(p[0]); const y = Math.floor(p[1]); if (x < 0 || y < 0 || x >= doc.width || y >= doc.height) return null;
  const rgba = picture(); if (!rgba) return null; const o = opt();
  const area = flood(rgba, doc.width, doc.height, x, y, { mode: o.match, tolerance: o.tolerance, gap: o.gap }); return fromBytes(o.smooth ? soften(area, doc.width, doc.height) : area, doc.width, doc.height);
}
const MATCH = C('match', 'Area', [['color', 'Similar color, connected'], ['transparent', 'Transparent, connected'], ['all', 'Similar color, anywhere']], 'color');

/** Colours a coverage raster in place (its channels all hold the coverage). */
function tint(r, color) { for (const key of [...r.tiles.keys()]) { const t = r.mine(key); for (let i = 0; i < t.length; i += 4) { const a = t[i + 3]; t[i] = a * color[0]; t[i + 1] = a * color[1]; t[i + 2] = a * color[2]; } } return r; }

export function gradientStops(o) {
  const { fg, bg } = app.state; const a = [...fg, 1]; const b = o.colors === 'clear' ? [...fg, 0] : [...bg, 1]; return o.reverse ? [b, a] : [a, b];
}
const sCurve = (u) => u * u * (3 - 2 * u);
/** The gradient's own colors along a line, for the preview. */
function gradientStyle(g, p, q, o) {
  const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; const gr = o.shape === 'radial' ? g.createRadialGradient(...p, 0, ...p, len) : g.createLinearGradient(...p, ...q); const [a, b] = gradientStops(o);
  for (let i = 0; i <= 16; i++) { const t = i / 16; let u = o.shape === 'mirror' ? 1 - Math.abs(2 * t - 1) : t; if (o.smooth) u = sCurve(u); const c = a.map((v, k) => v + (b[k] - v) * u); gr.addColorStop(t, `rgba(${c.slice(0, 3).map((v) => Math.round(v * 255))},${c[3]})`); } return gr;
}
function paintGradient(p, q, o) {
  const { doc } = app; const len2 = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2; if (len2 < 1) return; const [A, Z] = gradientStops(o); const lock = doc.active.lockAlpha && !doc.onMask; const erase = app.state.transparent; const alpha = o.opacity / 100;
  doc.beginPixels();
  doc.eachPixel(doc.target, !lock && !erase, (t, i, x, y, k) => {
    const dx = x + 0.5 - p[0]; const dy = y + 0.5 - p[1]; let u = clamp(o.shape === 'linear' || o.shape === 'mirror' ? (dx * (q[0] - p[0]) + dy * (q[1] - p[1])) / len2 : Math.sqrt((dx * dx + dy * dy) / len2), 0, 1); if (o.shape === 'mirror') u = 1 - Math.abs(2 * u - 1); if (o.smooth) u = sCurve(u);
    const a = (A[3] + (Z[3] - A[3]) * u) * k * alpha; const keep = 1 - a; if (erase) { for (let c = 0; c < 4; c++) t[i + c] *= keep; return; }
    const own = lock ? t[i + 3] : ONE; for (let c = 0; c < 3; c++) t[i + c] = t[i + c] * keep + (A[c] + (Z[c] - A[c]) * u) * a * own + 0.5; if (!lock) t[i + 3] = Math.min(ONE, t[i + 3] * keep + a * ONE + 0.5);
  });
  doc.endPixels(); app.changed();
}
function gradient(p) {
  if (!canEdit()) return null; const o = opt(); const pts = [p, p]; const snap = (from, r, e) => { if (!e.shiftKey) return r; const a = Math.round(Math.atan2(r[1] - from[1], r[0] - from[0]) / (Math.PI / 12)) * Math.PI / 12; const l = Math.hypot(r[0] - from[0], r[1] - from[1]); return [from[0] + Math.cos(a) * l, from[1] + Math.sin(a) * l]; };
  const draw = (g, zoom) => { const { doc } = app; g.save(); g.globalAlpha = 0.9 * o.opacity / 100; g.fillStyle = gradientStyle(g, ...pts, o); g.fillRect(0, 0, doc.width, doc.height); g.restore(); dashed(g, zoom, () => { g.moveTo(...pts[0]); g.lineTo(...pts[1]); }); };
  return {
    move(r, ev) { pts[1] = snap(p, r, ev); },
    up() {
      if (Math.hypot(pts[1][0] - p[0], pts[1][1] - p[1]) < 1) return; if (!o.adjust) { paintGradient(...pts, o); return; }
      barMode({ down: (q, e, zoom) => dragHandle(() => pts, (i, r, ev) => { pts[i] = snap(pts[1 - i], r, ev); }, q, zoom), overlay(g, zoom) { draw(g, zoom); drawHandles(g, pts, zoom); }, apply: () => paintGradient(...pts, o) }, [el('span', { class: 'bar-text' }, 'Drag the ends. The settings on the left still work.')]);
    },
    draw
  };
}

export function shapePath(g, kind, [x0, y0, x1, y1], o, line) {
  const w = x1 - x0; const h = y1 - y0; const cx = (x0 + x1) / 2; const cy = (y0 + y1) / 2; g.beginPath();
  if (kind === 'line') { g.moveTo(...line[0]); g.lineTo(...line[1]); } else if (kind === 'rect') g.roundRect(x0, y0, w, h, Math.min(w, h) / 2 * o.round / 100); else if (kind === 'ellipse') g.ellipse(cx, cy, w / 2, h / 2, 0, 0, 7);
  else { const n = Math.round(o.sides); const star = kind === 'star'; const m = star ? n * 2 : n; for (let i = 0; i < m; i++) { const a = i * 2 * Math.PI / m - Math.PI / 2; const k = star && i % 2 ? o.inner / 100 : 1; g.lineTo(cx + Math.cos(a) * w / 2 * k, cy + Math.sin(a) * h / 2 * k); } g.closePath(); }
}
function shape(p, e) {
  if (!canEdit()) return null; const o = opt(); let box = null; let line = [p, p];
  const paint = (g) => { shapePath(g, o.kind, box, o, line); g.lineJoin = o.kind === 'rect' && !o.round ? 'miter' : 'round'; g.lineCap = 'round'; const fg = hex(app.state.fg); const bg = hex(app.state.bg); if (o.kind !== 'line' && o.paint !== 'outline') { g.fillStyle = fg; g.fill(); } if (o.kind === 'line' || o.paint !== 'fill') { g.lineWidth = o.width; g.strokeStyle = o.paint === 'both' && o.kind !== 'line' ? bg : fg; g.stroke(); } };
  return {
    move(q, ev) {
      if (o.kind === 'line') { let r = q; if (ev.shiftKey) { const a = Math.round(Math.atan2(q[1] - p[1], q[0] - p[0]) / (Math.PI / 12)) * Math.PI / 12; const l = Math.hypot(q[0] - p[0], q[1] - p[1]); r = [p[0] + Math.cos(a) * l, p[1] + Math.sin(a) * l]; } line = [p, r]; box = around(line, 0); return; }
      let dx = q[0] - p[0]; let dy = q[1] - p[1]; if (ev.shiftKey) { const m = Math.max(Math.abs(dx), Math.abs(dy)); dx = m * Math.sign(dx || 1); dy = m * Math.sign(dy || 1); } const c = ev.altKey ? 1 : 0; box = around([[p[0] - dx * c, p[1] - dy * c], [p[0] + dx, p[1] + dy]], 0);
    },
    up() { if (!box) return; const m = o.width * 2 + 4; if (stamp(sketch([box[0] - m, box[1] - m, box[2] + m, box[3] + m], paint))) app.changed(); },
    draw(g) { if (box) paint(g); }
  };
}

function moveLayer(p) {
  const { doc } = app; if (!canEdit({ pixels: false })) return null; const l = doc.active; const text = l.text && !doc.selection && !doc.onMask && doc.chosen.length === 1; // written again where it lands
  const m = startTransform('free', { quiet: true }); if (!m) return null; const c = m.center; const a = m.down(c, {}, 1e9); let far = false;
  return { type: 'mode', move(q, e) { if (!far && Math.hypot(q[0] - p[0], q[1] - p[1]) < 2) return; far = true; a.move([c[0] + q[0] - p[0], c[1] + q[1] - p[1]], e); }, up() { const d = m.onlyMoved(); if (far && text && d) { m.close(); if (d[0] || d[1]) moveText(l, ...d); doc.dirtyAll(); app.changed(); } else if (far) { m.touched = true; m.apply(); } else m.cancel(); }, cancel() { m.cancel(); } };
}
/** Collage: grab a piece and it comes to the front (only inside a collage folder). Right drag turns it. */
function arrange(p, e) {
  const { doc } = app; const boards = doc.layers.filter((l) => l.collage && doc.isVisible(l)).reverse(); let hit = null; if (boards.length) { for (const f of boards) hit ||= doc.layerAt(p[0], p[1], f.id); } else hit = doc.layerAt(p[0], p[1]); if (!hit) { app.toast('There is no piece here', 'warn'); return null; }
  if (!doc.chosen.includes(hit)) doc.picked.clear(); doc.activeId = hit.id; doc.onMask = false; if (doc.isLocked(hit)) { app.refresh(); app.toast('This layer is locked', 'warn'); return null; }
  if (doc.raiseInCollage(hit.id)) app.changed(); else app.refresh();
  if (e.button !== 2) return moveLayer(p);
  const m = startTransform('free', { quiet: true }); if (!m) return null; const from = { quad: m.quad.map((x) => [...x]) }; const c = m.center; const a0 = Math.atan2(p[1] - c[1], p[0] - c[0]); let turned = false;
  return { type: 'mode', move(q, ev) { let d = (Math.atan2(q[1] - c[1], q[0] - c[0]) - a0) * 180 / Math.PI; if (ev.shiftKey) d = Math.round(d / 15) * 15; turned = Math.abs(d) > 0.3; m.hold(); m.quad = from.quad; m.rotate(d, from); m.touched = turned; app.draw(); }, up() { if (turned) m.apply(); else m.cancel(); }, cancel() { m.cancel(); } };
}

const at = (view, p) => { const m = view.matrix().transformPoint({ x: p[0], y: p[1] }); return [m.x, m.y]; };

export const CANVAS_TOOLS = [
  { id: 'marquee', name: 'Rectangle selection', icon: 'select', key: 'm', select: true, fields: [HOW], down: marquee(false), tip: 'Shift adds, Alt subtracts' },
  { id: 'oval', name: 'Ellipse selection', icon: 'ink_selection', key: 'shift+m', select: true, fields: [HOW], down: marquee(true), tip: 'Shift adds, Alt subtracts' },
  { id: 'lasso', name: 'Lasso', icon: 'lasso_select', key: 'l', select: true, fields: [HOW], down: freehand((pts, e) => { if (pts.length > 2) setSelection(polygonSelection(pts), opFor(e)); else if (opFor(e) === 'new') setSelection(null, 'new'); }, true), tip: 'Shift adds, Alt subtracts. The stabilizer smooths it.' },
  { id: 'polygon', name: 'Polygon selection', icon: 'polyline', key: 'shift+l', select: true, fields: [HOW], multi: true, tip: 'Click each corner. Double click or Enter closes it.',
    down(p, e) {
      const s = app.state; if (!s.path) s.path = { pts: [], op: opFor(e), close() { const { pts, op } = s.path; s.path = null; if (pts.length > 2) setSelection(polygonSelection(pts), op); else app.draw(); } };
      const { pts } = s.path; const near = pts.length > 2 && Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]) < 8 / app.view.zoom; if (near || (e.detail > 1 && pts.length > 2)) s.path.close(); else pts.push(p); return null;
    } },
  { id: 'wand', name: 'Magic wand', icon: 'wand_stars', key: 'w', select: true, fields: [HOW, MATCH, SOURCE, R('tolerance', 'Range', 0, 255, 24), R('gap', 'Close gaps', 0, 30, 0, ' px'), B('smooth', 'Smooth edges', true)], tip: 'Shift adds, Alt subtracts', down(p, e) { const r = fillArea(p); if (r) setSelection(r, opFor(e)); return null; } },
  { id: 'selpen', name: 'Selection pen', icon: 'ink_pen', key: 'a', select: true, sized: true, fields: [R('size', 'Size', 1, 300, 30, ' px'), R('min', 'Min size', 0, 100, 20, '%'), B('soft', 'Soft edge', false)], down: selectionPen(false) },
  { id: 'selers', name: 'Selection eraser', icon: 'ink_eraser', key: 's', select: true, sized: true, fields: [R('size', 'Size', 1, 300, 30, ' px'), R('min', 'Min size', 0, 100, 20, '%'), B('soft', 'Soft edge', false)], down: selectionPen(true) },
  { id: 'move', name: 'Move', icon: 'open_with', key: '', fields: [], down: moveLayer, tip: 'Ctrl + drag does the same with any brush' },
  { id: 'bucket', name: 'Bucket', icon: 'format_color_fill', key: 'g', fields: [{ ...MATCH, value: 'transparent' }, SOURCE, R('tolerance', 'Range', 0, 255, 24), R('gap', 'Close gaps', 0, 30, 0, ' px'), R('grow', 'Expand', 0, 10, 1, ' px'), B('smooth', 'Smooth edges', true)],
    down(p) { if (!canEdit()) return null; let r = fillArea(p); if (!r) return null; const { grow } = opt(); if (grow) r = growRaster(r, grow); if (stamp(tint(r, app.state.fg))) app.changed(); return null; } },
  { id: 'gradient', name: 'Gradient', icon: 'gradient', key: 'shift+g', fields: [C('shape', 'Shape', [['linear', 'Line'], ['radial', 'Circle'], ['mirror', 'Mirrored line']], 'linear'), C('colors', 'Colors', [['two', 'First to second'], ['clear', 'First to transparent']], 'two'), R('opacity', 'Opacity', 1, 100, 100, '%'), B('reverse', 'Reverse', false), B('smooth', 'Gentle ends', false, 'Starts and ends slowly instead of at a steady pace'), B('adjust', 'Adjust before applying', false)], down: gradient },
  { id: 'shape', name: 'Shapes', icon: 'shapes', key: 'u', fields: [C('kind', 'Shape', [['line', 'Line'], ['rect', 'Rectangle'], ['ellipse', 'Ellipse'], ['polygon', 'Polygon'], ['star', 'Star']], 'rect'), C('paint', 'Paint', [['fill', 'Fill'], ['outline', 'Outline'], ['both', 'Fill, outline in 2nd color']], 'fill'), R('width', 'Line width', 1, 200, 8, ' px'), R('round', 'Corners', 0, 100, 0, '%'), R('sides', 'Sides', 3, 20, 5), R('inner', 'Star depth', 5, 95, 45, '%')], down: shape, tip: 'Shift keeps proportions, Alt draws from the center' },
  { id: 'linepen', name: 'Linework pen', icon: 'line_curve', key: 'shift+p', fields: [C('how', 'Draw', [['free', 'Freehand'], ['points', 'Point by point']], 'free'), R('size', 'Size', 1, 200, 8, ' px'), R('min', 'Min size', 0, 100, 10, '%'), R('smooth', 'Smoothing', 0.3, 8, 1.2), B('taper', 'Thin ends', false)], down: linePen, tip: 'Lines stay editable. Point by point: click each point, then Enter or click the last one again. Click the first one to close the shape.' },
  { id: 'lineedit', name: 'Edit linework', icon: 'conversion_path', key: 'shift+o', ownKeys: true, overlay: lineOverlay, fields: [C('how', 'Action', [['points', 'Move points'], ['pressure', 'Thickness at a point'], ['line', 'Select and move lines'], ['cut', 'Cut a line'], ['trim', 'Erase to the crossings'], ['join', 'Join two ends'], ['style', 'Apply size and color'], ['delete', 'Delete a line']], 'points')], down: lineEdit, tip: 'Drag a point, or drag the line to add one. Select: click a line, Shift + click for more, or drag a box around them; then drag to move them all, or press Delete. Alt + click removes a point, Shift + click makes it a corner. Thickness: drag up or down. Join: drag from the end of a line to another end. Erase to the crossings: click the piece you do not want.' },
  { id: 'text', name: 'Text', icon: 'title', key: 't', fields: [], custom: 'text', tip: 'Click to write, or click existing text to edit it', down(p) { if (app.state.drawPath && app.doc.active?.text) return pathAction(p); const l = textLayerAt(p); if (l) editText(l); else newText(p); return null; } },
  { id: 'measure', name: 'Measure', icon: 'square_foot', key: 'shift+u', fields: MEASURE_FIELDS, custom: 'measure', tip: 'Drag across something to measure it and set a label. Hold Shift to snap 15°. Double-click a label to edit, Del to remove.', down: measureDown },
  { id: 'tear', name: 'Torn cut', icon: 'content_cut', key: 'shift+c', fields: TEAR_FIELDS, custom: 'tear', tip: 'Circle something: it is torn out like paper and becomes a collage piece', down: freehand((pts) => tear(pts, opt())) },
  { id: 'arrange', name: 'Arrange collage', icon: 'near_me', key: 'shift+a', fields: [], arrange: true, tip: 'Drag a piece to move it, right drag to turn it. In a collage folder the piece you grab comes to the front.', down: arrange },
  { id: 'crop', name: 'Crop and straighten', icon: 'crop', key: 'shift+r', fields: [], tip: 'Drag a box, or click to start with the whole canvas. Then adjust it and press Enter.',
    down(p) { let box = null; return { move(q) { box = around([p, q], 0); }, up() { startCrop(box && box[2] - box[0] > 15 && box[3] - box[1] > 15 ? box : null); }, draw(g, zoom) { if (box) dashed(g, zoom, () => g.rect(box[0], box[1], box[2] - box[0], box[3] - box[1])); } }; } },
  { id: 'dropper', name: 'Eyedropper', icon: 'colorize', key: 'i', fields: [C('from', 'Take from', [['merged', 'Image'], ['layer', 'Layer']], 'merged')], tip: 'Alt + click or right click does the same with any brush. Keep it pressed and drag to compare.', down: () => null },
  { id: 'zoom', name: 'Zoom', icon: 'zoom_in', key: 'z', fields: [C('how', 'Drag', [['smooth', 'Sideways'], ['box', 'A box']], 'smooth')], tip: 'Click to get closer, Alt + click to step back.',
    down(p, e) { let box = null; return { move(q) { box = around([p, q], 0); }, up() { const v = app.view; if (!box || (box[2] - box[0]) * v.zoom < 6) { v.zoomBy(e.altKey ? 1 / 1.5 : 1.5, ...at(v, p)); return; } const i = v.insets; v.zoom = clamp(Math.min((v.canvas.clientWidth - i.left - i.right) / (box[2] - box[0]), (v.canvas.clientHeight - i.top - i.bottom) / (box[3] - box[1])), 0.02, 32); v.x = (box[0] + box[2]) / 2; v.y = (box[1] + box[3]) / 2; }, draw(g, zoom) { if (box) dashed(g, zoom, () => g.rect(box[0], box[1], box[2] - box[0], box[3] - box[1])); } }; } },
  { id: 'turn', name: 'Rotate view', icon: 'rotate_right', key: 'r', fields: [], tip: 'Drag around the middle. Alt + Space does the same with any tool.', down: () => null },
  { id: 'hand', name: 'Hand', icon: 'pan_tool', key: '', fields: [], tip: 'Space does the same with any tool', down: () => null }
];

export const defaultOptions = () => Object.fromEntries(CANVAS_TOOLS.map((t) => [t.id, Object.fromEntries(t.fields.map((f) => [f.key, f.value]))]));
export const canvasTool = (id = app.state.toolId) => CANVAS_TOOLS.find((t) => t.id === id) || null;

/** One settings row for a field; `get`/`set` read and write its value. */
export function fieldRow(f, get, set) {
  if (f.type === 'range') return slider({ ...f, get, set, def: f.value });
  if (f.type === 'choice' && f.options.length <= 3 && f.options.reduce((n, o) => n + o[1].length, 0) <= 22) return segments({ ...f, get, set });
  if (f.type === 'choice') { const s = el('select', { class: 'field-select', 'aria-label': f.label }); for (const [v, t] of f.options) s.append(new Option(t, v)); s.value = get(); s.addEventListener('change', () => { set(s.value); s.blur(); }); return el('label', { class: 'param wide' }, el('span', {}, f.label), s); }
  if (f.type === 'color') { const c = el('input', { type: 'color', class: 'color-well', 'aria-label': f.label }); c.value = get(); c.addEventListener('input', () => set(c.value)); return el('label', { class: 'param wide' }, el('span', {}, f.label), c); }
  const c = el('input', { type: 'checkbox' }); c.checked = !!get(); c.addEventListener('change', () => set(c.checked)); return el('label', { class: 'check', title: f.title || '' }, c, ` ${f.label}`);
}
