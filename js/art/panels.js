/* Floating panel for filters, layer effects, guides and sizes. The canvas stays visible,
 * and filters and effects show the real result while you adjust them.
 */
import { app, $, el, icon, guides, canEdit, whyNot, hex, fromHex, stamp, clamp } from './app.js';
import { FILTERS, runFilter, filterSteps, canAdjust, histogram } from './filters.js';
import { fieldRow } from './tools.js';
import { grow, combine, invert, feather } from './selection.js';
import { listAssets } from './shapes.js';
import { sheetShadow } from './collage.js';
import { BACKS, RULERS, defaultRuler, rulerOf, rulerName, addRuler } from './guides.js';
import { drawQuad, lift } from './transform.js';
import { Raster } from './tiles.js';

let current = null;
/** Opens the panel. Buttons: [label, fn, class]. `close` runs on Esc or ×. */
export function openPanel({ id, title, rows, buttons = [], close }) {
  closePanel(); current = { id, close };
  $('panelTitle').textContent = title; $('panelBody').replaceChildren(...rows); $('panelButtons').replaceChildren(...buttons.map(([label, fn, cls = '']) => el('button', { type: 'button', class: `btn btn-xs ${cls}`, onclick: fn }, label))); $('panelButtons').hidden = !buttons.length; $('panel').hidden = false;
}
export function closePanel() { const c = current; current = null; $('panel').hidden = true; c?.close?.(); }
export const panelOpen = (id) => (id ? current?.id === id : !!current);
export function initPanel() {
  $('panelClose').addEventListener('click', closePanel); const p = $('panel');
  $('panelHead').addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return; const r = p.getBoundingClientRect(); const dx = e.clientX - r.left; const dy = e.clientY - r.top; $('panelHead').setPointerCapture(e.pointerId);
    $('panelHead').onpointermove = (ev) => { p.style.left = `${clamp(ev.clientX - dx, 0, innerWidth - 80)}px`; p.style.top = `${clamp(ev.clientY - dy, 0, innerHeight - 40)}px`; p.style.right = 'auto'; }; $('panelHead').onpointerup = () => { $('panelHead').onpointermove = null; };
  });
}
const range = (key, label, min, max, unit = '') => ({ key, label, type: 'range', min, max, unit });

// --- Filters --------------------------------------------------------------------
const remembered = {};
export function openFilter(id) {
  if (app.mode || !canEdit()) return;
  const { doc } = app; const f = FILTERS[id]; const raster = doc.target; if (!raster.tiles.size) { app.toast('This layer is empty', 'warn'); return; }
  const values = { ...Object.fromEntries(f.params.map((p) => [p.key, p.value])), ...remembered[id] }; let timer = 0; let on = true; let stale = false;
  const pure = raster.clone(); const colors = { fg: app.state.fg, bg: app.state.bg }; let steps = null; let reach = 0;
  /** Works for a few ms per frame. Moving a slider starts over, over the earlier preview, so nothing flashes. */
  const go = () => { timer = 0; if (!steps) return; const end = performance.now() + 14; let over = false; do over = steps.next().done; while (!over && performance.now() < end); if (over) steps = null; else timer = requestAnimationFrame(go); app.draw(); };
  const show = () => {
    stale = false; if (!doc.edit) doc.beginPixels(raster); if (!on) { steps = null; doc.cancelPixels(); doc.beginPixels(raster); app.draw(); return; }
    reach = Math.max(reach, f.make({ ...values }, { ...colors, width: doc.width, height: doc.height }).pad || 0); const v = app.view; steps = filterSteps(doc, raster, id, { ...values }, colors, { lock: doc.active.lockAlpha, pure, reach, center: [v.x, v.y] }); if (!timer) timer = requestAnimationFrame(go);
  };
  const later = () => { if (stale) return; stale = true; requestAnimationFrame(() => { if (stale) show(); }); };
  const finish = (keep) => { cancelAnimationFrame(timer); if (keep && (stale || !on)) { on = true; show(); cancelAnimationFrame(timer); } stale = false; if (keep && steps) for (const _ of steps) { /* the rest at once */ } steps = null; app.mode = null; if (keep) { remembered[id] = { ...values }; doc.endPixels(); } else doc.cancelPixels(); current = null; $('panel').hidden = true; if (keep) app.changed(); else app.refresh(); };
  if (!f.params.length && !f.curve) { doc.beginPixels(raster); runFilter(doc, raster, id, values, { fg: app.state.fg, bg: app.state.bg }); doc.endPixels(); app.changed(); return; }
  const before = histogram(raster, doc.selection);
  const rows = () => [...(id === 'levels' ? [histogramView(before)] : []), ...(f.curve ? [curveEditor(values, later, before)] : []), ...f.params.map((p) => fieldRow({ ...p, type: 'range' }, () => values[p.key], (v) => { values[p.key] = v; later(); })), f.note && el('p', { class: 'tip' }, f.note), fieldRow({ type: 'check', label: 'Preview' }, () => on, (v) => { on = v; later(); })].filter(Boolean);
  openPanel({ id: 'filter', title: f.name, rows: rows(), close: () => finish(false), buttons: [['Reset', () => { for (const p of f.params) values[p.key] = p.value; delete values.points; $('panelBody').replaceChildren(...rows()); later(); }], ['Cancel', () => finish(false)], ['Apply', () => finish(true), 'btn-primary']] });
  app.mode = { type: 'filter', apply: () => finish(true), cancel: () => finish(false) }; show();
}
/** Bars of how much there is of each tone; the colors are drawn over each other. */
function drawHistogram(g, w, h, data) {
  g.save(); for (const [k, color] of [['l', 'rgba(140, 140, 150, 0.55)'], ['r', 'rgba(239, 68, 68, 0.4)'], ['g', 'rgba(34, 197, 94, 0.4)'], ['b', 'rgba(59, 130, 246, 0.45)']]) { const a = data[k]; const top = [...a].sort((x, y) => y - x)[4] || 1; g.fillStyle = color; g.beginPath(); g.moveTo(0, h); for (let i = 0; i < 256; i++) g.lineTo(i / 255 * w, h - Math.min(1, Math.sqrt(a[i] / top)) * h); g.lineTo(w, h); g.fill(); } g.restore();
}
function histogramView(data) { const c = el('canvas', { class: 'histogram', width: 480, height: 140, 'aria-label': 'Histogram' }); drawHistogram(c.getContext('2d'), 480, 140, data); return c; }
function curveEditor(values, change, data = null) {
  values.points ||= [[0, 0], [1, 1]]; const c = el('canvas', { class: 'curve', width: 220, height: 220, title: 'Click to add a point, drag it, drag it out to remove it' }); const g = c.getContext('2d'); let drag = -1;
  import('./filters.js').then(({ curveTable }) => {
    const paint = () => { const s = getComputedStyle(document.documentElement); g.clearRect(0, 0, 220, 220); if (data) { g.globalAlpha = 0.6; drawHistogram(g, 220, 220, data); g.globalAlpha = 1; } g.strokeStyle = s.getPropertyValue('--border-strong'); g.lineWidth = 1; g.beginPath(); for (let i = 0; i <= 4; i++) { g.moveTo(i * 55, 0); g.lineTo(i * 55, 220); g.moveTo(0, i * 55); g.lineTo(220, i * 55); } g.stroke(); const t = curveTable(values.points); g.strokeStyle = s.getPropertyValue('--accent'); g.lineWidth = 2; g.beginPath(); for (let i = 0; i <= 220; i++) g.lineTo(i, 220 - t[Math.round(i / 220 * 1024)] * 220); g.stroke(); g.fillStyle = s.getPropertyValue('--text-primary'); for (const [x, y] of values.points) { g.beginPath(); g.arc(x * 220, 220 - y * 220, 4.5, 0, 7); g.fill(); } }; paint();
    const at = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height]; };
    c.onpointerdown = (e) => { c.setPointerCapture(e.pointerId); const p = at(e); drag = values.points.findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.07); if (drag < 0) { values.points = [...values.points, p]; drag = values.points.length - 1; } paint(); change(); };
    c.onpointermove = (e) => { if (drag < 0) return; const p = at(e); const end = values.points[drag][0] === 0 || values.points[drag][0] === 1; if (!end && values.points.length > 2 && (p[1] < -0.12 || p[1] > 1.12)) { values.points = values.points.filter((_, i) => i !== drag); drag = -1; } else { values.points = values.points.map((q, i) => (i === drag ? [end ? q[0] : clamp(p[0], 0.002, 0.998), clamp(p[1], 0, 1)] : q)); } paint(); change(); }; c.onpointerup = () => { drag = -1; };
  });
  return c;
}

// --- Layer effects ----------------------------------------------------------------
const FX = {
  outline: ['Outline', () => ({ size: 6, color: [...app.state.bg], place: 'outside' }), [range('size', 'Width', 1, 80, ' px'), { key: 'color', label: 'Color', type: 'color' }, { key: 'place', label: 'Position', type: 'choice', options: [['outside', 'Outside'], ['inside', 'Inside']] }]],
  shadow: ['Shadow', () => { const s = sheetShadow(app.doc.width, app.doc.height); return { ...s, x: s.x * 2, y: s.y * 2, blur: Math.round(s.blur * 2), opacity: 0.45 }; }, [range('x', 'Right', -100, 100, ' px'), range('y', 'Down', -100, 100, ' px'), range('blur', 'Softness', 0, 80, ' px'), { ...range('opacity', 'Strength', 0, 100, '%'), scale: 100 }, { key: 'color', label: 'Color', type: 'color' }]],
  binary: ['Hard pixels', () => ({ level: 50 }), [range('level', 'From opacity', 1, 100, '%')]],
  fringe: ['Watercolor edge', () => ({ width: 6, amount: 55 }), [range('width', 'Width', 1, 40, ' px'), range('amount', 'Strength', 0, 100, '%')]],
  paper: ['Paper texture', () => ({ id: 'paper', amount: 40, scale: 100 }), [{ key: 'id', label: 'Texture', type: 'choice', options: () => listAssets('texture') }, range('amount', 'Strength', 0, 100, '%'), range('scale', 'Scale', 25, 400, '%')]]
};
export function openEffects() {
  const l = app.doc.active; if (!l) return; if (app.doc.isLocked(l)) { app.toast('This layer is locked', 'warn'); return; } const { id } = l;
  const get = () => app.doc.get(id)?.fx || {}; const put = (fx, tag) => { app.doc.setProp(id, { fx: Object.keys(fx).length ? fx : null }, tag); app.changed(); };
  const rows = () => Object.entries(FX).flatMap(([k, [label, make, fields]]) => [
    fieldRow({ type: 'check', label }, () => !!get()[k], (v) => { const fx = { ...get() }; if (v) fx[k] = make(); else delete fx[k]; put(fx); $('panelBody').replaceChildren(...rows()); }),
    ...(get()[k] ? fields.map((f) => { const s = f.scale || 1; const row = fieldRow({ ...f, options: typeof f.options === 'function' ? f.options() : f.options }, () => (f.type === 'color' ? hex(get()[k].color) : f.type === 'range' ? (get()[k]?.[f.key] ?? 0) * s : get()[k]?.[f.key]), (v) => put({ ...get(), [k]: { ...get()[k], [f.key]: f.type === 'color' ? fromHex(v) : f.type === 'range' ? v / s : v } }, `fx${id}${k}${f.key}`)); row.addEventListener('change', () => app.doc.settle()); row.classList.add('inner'); return row; }) : [])
  ]);
  openPanel({ id: 'effects', title: `Effects: ${l.name}`, rows: rows() });
}

// --- Adjustment layers ----------------------------------------------------------------
/** Pictures of what each one does would need the painting; a plain list is quicker to read. */
export function openAddAdjustment() {
  openPanel({ id: 'adjust', title: 'New adjustment layer', rows: [el('p', { class: 'tip' }, 'Changes everything under it without touching the pixels. Paint its mask with black to hide the change.'), el('div', { class: 'pick-list' }, ...Object.keys(FILTERS).filter(canAdjust).map((id) => el('button', { type: 'button', 'data-adjust': id, onclick: () => { closePanel(); addAdjustment(id); } }, FILTERS[id].name)))] });
}
export function addAdjustment(id) {
  const { doc, state } = app; const f = FILTERS[id]; doc.note = `New ${f.name}`;
  doc.together(() => { doc.addLayer({ name: f.name, adjust: { id, values: Object.fromEntries(f.params.map((p) => [p.key, p.value])), fg: [...state.fg], bg: [...state.bg] } }); doc.addMask(); }); doc.note = ''; app.changed(); if (f.params.length || f.curve) openAdjustment();
}
export function openAdjustment() {
  const l = app.doc.active; if (!l?.adjust) { app.toast('Pick an adjustment layer first', 'warn'); return; } const f = FILTERS[l.adjust.id]; if (!f || (!f.params.length && !f.curve)) { app.toast('This adjustment has no settings'); return; }
  const { id } = l; const now = () => app.doc.get(id)?.adjust; const put = (values) => { const a = now(); if (!a) return; app.doc.setProp(id, { adjust: { ...a, values } }, `adjust${id}`); app.changed({ list: false }); app.draw(); }; let timer = 0; const curve = { points: now().values.points };
  const rows = () => [...(f.curve ? [curveEditor(curve, () => { timer ||= setTimeout(() => { timer = 0; put({ ...now()?.values, points: curve.points }); }, 30); })] : []), ...f.params.map((p) => { const r = fieldRow({ ...p, type: 'range' }, () => now()?.values[p.key] ?? p.value, (v) => put({ ...now()?.values, [p.key]: v })); r.addEventListener('change', () => app.doc.settle()); return r; }), f.note && el('p', { class: 'tip' }, f.note)].filter(Boolean);
  openPanel({ id: 'adjustment', title: l.name, rows: rows(), close: () => app.doc.settle(), buttons: [['Reset', () => { delete curve.points; put(Object.fromEntries(f.params.map((p) => [p.key, p.value]))); app.doc.settle(); $('panelBody').replaceChildren(...rows()); }], ['Done', closePanel, 'btn-primary']] });
}

// --- History ----------------------------------------------------------------------------
export function openHistory() { openPanel({ id: 'history', title: 'History', rows: [el('div', { class: 'history', role: 'listbox', 'aria-label': 'History' })] }); syncHistoryPanel(); }
export function syncHistoryPanel() {
  if (!panelOpen('history')) return; const { undoStack: done, redoStack: gone } = app.doc; const box = $('panelBody').firstElementChild; const now = done.length;
  const row = (name, at) => el('button', { type: 'button', role: 'option', 'aria-selected': String(at === now), class: at > now ? 'gone' : '', onclick: () => app.jump(at) }, name);
  box.replaceChildren(row('Start', 0), ...done.map((s, i) => row(s.name || 'Change', i + 1)), ...[...gone].reverse().map((s, i) => row(s.name || 'Change', now + i + 1))); box.children[now]?.scrollIntoView({ block: 'nearest' });
}

// --- What shows behind the painting ---------------------------------------------------------
export const backOf = () => guides().back || { type: 'checker', color: '#f4ead5' };
/** Changes it for this painting, and for new ones from now on. */
export function setBack(p) { const g = guides(); g.back = { ...backOf(), ...p }; app.state.back = { ...g.back }; app.changed({ list: false }); app.syncBack(); app.draw(); }
export function openPaper() {
  openPanel({ id: 'paper', title: 'Canvas background', rows: [fieldRow({ type: 'choice', label: 'Show', options: BACKS }, () => backOf().type, (v) => { setBack({ type: v }); openPaper(); }), ...(backOf().type === 'color' ? [fieldRow({ type: 'color', label: 'Color' }, () => backOf().color, (v) => setBack({ color: v }))] : []), el('p', { class: 'tip' }, 'Only for looking at: it is not saved in the exported picture. New canvases start with the same one.')] });
}

// --- Symmetry and rulers ------------------------------------------------------------
export function openGuides(which) {
  const redo = () => openGuides(which); const g = guides(); const save = () => { app.draw(); app.changed({ list: false }); };
  if (which === 'symmetry') {
    const s = g.symmetry; if (!panelOpen('symmetry')) { s.on = true; save(); }
    openPanel({ id: 'symmetry', title: 'Symmetry', rows: [fieldRow({ type: 'check', label: 'Paint with symmetry' }, () => s.on, (v) => { s.on = v; save(); }), fieldRow({ type: 'check', label: 'Mirror' }, () => s.mirror, (v) => { s.mirror = v; save(); }), fieldRow(range('', 'Sectors', 1, 20), () => s.sectors, (v) => { s.sectors = v; save(); }), fieldRow(range('', 'Angle', -90, 90, '°'), () => s.angle, (v) => { s.angle = v; save(); }), el('p', { class: 'tip' }, 'Drag the round handle to move the center.')], buttons: [['Center it', () => { s.x = app.doc.width / 2; s.y = app.doc.height / 2; save(); }]] });
    return;
  }
  const { doc } = app; const r = rulerOf(g); const now = () => rulerOf(guides());
  /** Whole changes refresh the list of layers, where the rulers are too; a slider only redraws. */
  const put = (fn, tag = null) => { doc.note = 'Ruler'; doc.changeRulers(fn, tag); doc.note = ''; if (tag) save(); else app.changed(); }; const amount = (field, key) => { const row = fieldRow(field, () => now()[key], (v) => put((q) => { const x = rulerOf(q); if (x.id) x[key] = v; }, `ruler${r.id}${key}`)); row.addEventListener('change', () => doc.settle()); return row; };
  openPanel({ id: 'ruler', title: 'Rulers and perspective', rows: [fieldRow({ type: 'choice', label: 'Ruler', options: RULERS }, () => r.type, (v) => { put((q) => { const x = rulerOf(q); if (v === 'none') q.rulerId = 0; else if (!x.id) addRuler(q, v, doc.width, doc.height); else Object.assign(x, defaultRuler(v, doc.width, doc.height), { name: x.name.replace(/ \d+$/, '') === rulerName(x.type) ? rulerName(v) : x.name }); }); redo(); }),
    ...(r.type === 'none' ? [] : [fieldRow({ type: 'check', label: 'Strokes follow the ruler' }, () => now().on, (v) => put((q) => { rulerOf(q).on = v; }))]), ...(r.type === 'line' || r.type === 'ellipse' ? [amount(range('', 'Angle', -90, 90, '°'), 'angle')] : []), ...(r.type === 'ellipse' ? [amount(range('', 'Roundness', 5, 100, '%'), 'ratio')] : []),
    el('p', { class: 'tip' }, r.type.startsWith('persp') ? 'Drag the vanishing points. Each stroke follows the line closest to its first movement.' : 'Drag the round handle to place it.'), el('p', { class: 'tip' }, 'You can keep several: they are at the top of the layer list. Click one there to use it.')],
    buttons: r.id ? [['Another one', () => { put((q) => addRuler(q, r.type, doc.width, doc.height)); redo(); }], ['Delete', () => { put((q) => { q.rulers = q.rulers.filter((x) => x.id !== r.id); q.rulerId = q.rulers.at(-1)?.id || 0; }); redo(); }]] : [] });
}

// --- Sizes and selection amounts --------------------------------------------------------
const num = (label, value, max = 8000, min = 1) => { const i = el('input', { type: 'number', min: String(min), max: String(max), 'aria-label': label }); i.value = value; i.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') $('panelButtons').lastChild.click(); if (e.key === 'Escape') closePanel(); }); return [i, el('label', { class: 'num-field' }, el('span', {}, label), i)]; };
const good = (...v) => { if (v.every((n) => Number.isFinite(n) && n >= 16 && n <= 8000)) return true; app.toast('Use sizes from 16 to 8000 px', 'warn'); return false; };
export function openCanvasSize() {
  const { doc } = app; const [w, wr] = num('W', doc.width); const [h, hr] = num('H', doc.height); let ax = 0.5; let ay = 0.5;
  const grid = el('div', { class: 'anchor', role: 'group', 'aria-label': 'Where the picture stays' }, ...[0, 0.5, 1].flatMap((y) => [0, 0.5, 1].map((x) => { const b = el('button', { type: 'button', 'aria-label': `${['Top', 'Middle', 'Bottom'][y * 2]} ${['left', 'center', 'right'][x * 2]}`, 'aria-pressed': String(x === ax && y === ay) }); b.addEventListener('click', () => { ax = x; ay = y; for (const k of grid.children) k.setAttribute('aria-pressed', String(k === b)); }); return b; })));
  openPanel({ id: 'size', title: 'Canvas size', rows: [el('div', { class: 'size-row' }, wr, hr), grid, el('p', { class: 'tip' }, 'Layers are not cut: what falls outside is kept. Move the layer or enlarge the canvas to see it.')], buttons: [['Cancel', closePanel], ['Apply', () => { const W = Math.round(+w.value); const H = Math.round(+h.value); if (!good(W, H)) return; closePanel(); resize(W, H, Math.round((W - doc.width) * ax), Math.round((H - doc.height) * ay)); }, 'btn-primary']] });
}
export function resize(w, h, dx, dy) { app.doc.resizeCanvas(w, h, dx, dy); app.sized(); }
export function openImageSize() {
  const { doc } = app; const [w, wr] = num('W', doc.width); const [h, hr] = num('H', doc.height); let k = doc.width / doc.height; let linked = true;
  w.addEventListener('input', () => { if (linked) h.value = Math.round(w.value / k); }); h.addEventListener('input', () => { if (linked) w.value = Math.round(h.value * k); });
  let how = 'cubic';
  // Ticking it again keeps the proportions typed by then, not the ones from before
  const link = fieldRow({ type: 'check', label: 'Keep aspect ratio' }, () => linked, (v) => { linked = v; if (v && +w.value > 0 && +h.value > 0) k = w.value / h.value; });
  openPanel({ id: 'size', title: 'Image size', rows: [el('div', { class: 'size-row' }, wr, hr), link, fieldRow({ type: 'choice', label: 'Pixels', options: [['cubic', 'Smooth'], ['linear', 'Soft'], ['nearest', 'Hard']] }, () => how, (v) => { how = v; }), el('p', { class: 'tip' }, 'Scales the whole painting. Text becomes pixels.')], buttons: [['Cancel', closePanel], ['Apply', () => { const W = Math.round(+w.value); const H = Math.round(+h.value); if (!good(W, H)) return; closePanel(); scaleImage(W, H, how); }, 'btn-primary']] });
}
function scaleImage(W, H, how) {
  const { doc } = app; const sx = W / doc.width; const sy = H / doc.height;
  /** Draws `from` (whose canvas starts at ox, oy) scaled onto `out` (whose canvas starts at mx, my). */
  const draw = (out, from, ox = 0, oy = 0, mx = 0, my = 0) => { const b = from.bounds(); if (!b) return out; const at = (x, y) => [(x - ox) * sx + mx, (y - oy) * sy + my]; drawQuad(out, lift(from, b), [at(b[0], b[1]), at(b[2], b[1]), at(b[2], b[3]), at(b[0], b[3])], how); out.trim().prune(); return out; };
  doc.remake(W, H, (r) => draw(new Raster(W, H), r), null, (x, y) => [x * sx, y * sy], Math.sqrt(sx * sy), (l) => {
    if (!l.beyond) return { raster: draw(new Raster(W, H), l.raster), beyond: null };
    const big = doc.wide(l); const [ox, oy] = doc.margins(big); const b = doc.extent(l);
    const out = doc.room(b && [b[0] * sx, b[1] * sy, b[2] * sx, b[3] * sy], W, H);
    return doc.split(draw(out, big, ox, oy, ...doc.margins(out, W, H)), W, H);
  });
  app.sized();
}
export function openGrow() {
  const { doc } = app; if (!doc.selection) { app.toast('Nothing is selected', 'warn'); return; } let n = 10; openPanel({ id: 'grow', title: 'Expand or contract selection', rows: [fieldRow(range('', 'Pixels', -100, 100, ' px'), () => n, (v) => { n = v; })], buttons: [['Cancel', closePanel], ['Apply', () => { closePanel(); if (n) { doc.select(grow(doc.selection, n)); app.changed(); } }, 'btn-primary']] });
}
export function openSplit() {
  if (!canEdit()) return; const { doc } = app; if (!doc.active.raster?.tiles.size) { app.toast('This layer is empty', 'warn'); return; } let n = 8;
  openPanel({ id: 'split', title: 'Split color and texture', rows: [fieldRow(range('', 'Texture size', 1, 60, ' px'), () => n, (v) => { n = v; }), el('p', { class: 'tip' }, 'Makes two layers that together look the same. Smooth skin or stains on Color without losing detail, and fix pores or grain on Texture with Clone or Heal.')], buttons: [['Cancel', closePanel], ['Split', () => { closePanel(); if (doc.splitFrequencies(n)) app.changed(); }, 'btn-primary']] });
}
export function openFeather() {
  const { doc } = app; if (!doc.selection) { app.toast('Nothing is selected', 'warn'); return; } let n = 8; openPanel({ id: 'feather', title: 'Feather selection', rows: [fieldRow(range('', 'Softness', 1, 100, ' px'), () => n, (v) => { n = v; })], buttons: [['Cancel', closePanel], ['Apply', () => { closePanel(); if (doc.selection) { doc.select(feather(doc.selection, n)); app.changed(); } }, 'btn-primary']] });
}
export function openStroke() {
  const { doc } = app; if (!doc.selection) { app.toast('Nothing is selected', 'warn'); return; } if (whyNot()) { canEdit(); return; } const o = { size: 6, place: 'center' };
  openPanel({ id: 'stroke', title: 'Outline selection', rows: [fieldRow(range('', 'Width', 1, 100, ' px'), () => o.size, (v) => { o.size = v; }), fieldRow({ type: 'choice', label: 'Position', options: [['center', 'Centered'], ['outside', 'Outside'], ['inside', 'Inside']] }, () => o.place, (v) => { o.place = v; })], buttons: [['Cancel', closePanel], ['Apply', () => {
    closePanel(); const s = doc.selection; const out = o.place === 'inside' ? s : grow(s, o.place === 'center' ? o.size / 2 : o.size); const inn = o.place === 'outside' ? s : grow(s, -(o.place === 'center' ? o.size / 2 : o.size)); const ring = combine(out, inn, 'subtract'); if (!ring) return;
    for (const t of ring.tiles.values()) for (let i = 0; i < t.length; i += 4) for (let c = 0; c < 3; c++) t[i + c] = t[i + 3] * app.state.fg[c];
    doc.selection = null; try { stamp(ring); } finally { doc.selection = s; } app.changed();
  }, 'btn-primary']] });
}
export { invert, icon };
