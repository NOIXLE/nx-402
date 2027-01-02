/* The Paint window: tabs, menus, pen input, brush settings and layers. */
import { ArtDocument } from './document.js';
import { Stroke, ModeStroke, canBlend, mixes, Stabilizer } from './brush.js';
import { slider, picture, pictures } from './controls.js';
import { initBrushPanel, toolPicture } from './brush-panel.js';
import { sortable } from './pen-ui.js';
import { initDock, toggleCard, setTitle, resetDock, swapSides } from './dock.js';
import { canOpen, canSave, pickFiles, pickPlace, allowed, write, remember, loadRecent, openRecent, formatOf, dropped, stampOf } from './files.js';
import { openTablet } from './tablet.js';
import { deletePicked, clearLines } from './linework.js';
import { tipPath, CIRCLE } from './tip.js';
import { initPicker, toHsv } from './color.js';
import { Liquify } from './liquify.js';
import { Retouch, isRetouch } from './retouch.js';
import { toggleReference, toggleScratch, toggleSecond, drawSecond, restoreWindows } from './side-windows.js';
import { registerAsset, removeAsset, hairsFrom, listAssets, getStamp, variants, makeRandom, TEX } from './shapes.js';
import { seamless } from './textures.js';
import { BLEND_MODES } from './blend.js';
import { ONE, maskAt, tileKey } from './tiles.js';
import { TURN, DOT, PICK } from './cursors.js';
import { View } from './view.js';
import { TOOLS, SIZES, STABILIZER_LEVELS, STABILIZER_DEFAULT } from './presets.js';
import { saveTab, saveSession, dropTab, loadSession, loadAssets, saveAsset, dropAsset } from './store.js';
import { app, $, clamp, el, icon, hex, guides, whyNot, canEdit, toCanvas, selectedPart, labelOf, Raster } from './app.js';
import { registerCommand, forgetCommand, commandFor, keysFor, comboOf, pretty, hint, initShortcuts, openShortcuts, openPalette, COMMANDS } from './keys.js';
import { CANVAS_TOOLS, canvasTool, defaultOptions, fieldRow } from './tools.js';
import { textPanel } from './text.js';
import { closeFontList } from './fontpicker.js';
import { drawMeasures, measurePanel, deleteSelectedMeasure, closeMeasureEditor } from './measure.js';
import { tearPanel, receiveBoard, collageFolder } from './collage.js';
import { startTransform } from './transform-mode.js';
import { initPanel, openPanel, closePanel, panelOpen, openFilter, openEffects, openGuides, openCanvasSize, openImageSize, openGrow, openFeather, openStroke, openSplit, openAddAdjustment, openAdjustment, openHistory, syncHistoryPanel, openPaper, setBack, backOf, resize } from './panels.js';
import { FILTERS, autoTone } from './filters.js';
import { invert, grow, fromOpacity, outline } from './selection.js';
import { copies, place, turnDir, Snap, rulerOf, rulerName, addRuler, upgradeGuides, SYMMETRY, BACKS } from './guides.js';
import { filmed, openTimelapse } from './timelapse.js';
import { writePsd, readPsd, isPsd } from './psd.js';

const SETTINGS = 'nx-eye.paint.v1';
const MOD_GRACE_MS = 300; // as in SAI: right after Ctrl+Z, a stroke must not become a layer move
const paper = $('paper');
const view = new View(paper, $('over'));
let doc = null;
const state = {
  tools: structuredClone(TOOLS), toolId: 'pencil', opts: defaultOptions(), fg: [0, 0, 0], bg: [0.96, 0.87, 0.68], recent: [], transparent: false,
  hsv: [0, 0, 0], stabilizer: STABILIZER_DEFAULT, space: false, action: null, lastPoint: null, comboAt: -1e9,
  hover: null, engineMs: 0, path: null, previewSelection: null, hideSelection: false, clipboard: null, tearTo: '', lastSelection: null,
  tilt: null, dir: 0, dirFrom: null, straight: false, cloneFrom: null, cloneOffset: null, picker: { wheel: false, rgb: false, hsv: true, mixer: false, swatches: false }, swatches: [], mix: ['#000000', '#ffffff'],
  sections: { mix: true, presets: true, scatter: true }, sizes: [], back: null,
  /** Key held for a drag: { code, what }. Tool chosen by a key that is still down: { code, from, used } */
  hold: null, spring: null
};
Object.assign(app, { view, state });

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS) || 'null');
    if (!s) return;
    for (const t of state.tools) Object.assign(t.brush, s.brushes?.[t.id]);
    for (const t of s.custom || []) if (t?.id && t.brush?.kind) state.tools.push({ id: t.id, name: String(t.name), key: '', brush: t.brush, custom: true, from: t.from });
    if (state.tools.some((t) => t.id === s.toolId) || canvasTool(s.toolId)) state.toolId = s.toolId;
    if (s.fg) state.fg = s.fg;
    if (s.bg) state.bg = s.bg;
    Object.assign(state.picker, s.picker); Object.assign(state.sections, s.sections); const isHex = (c) => /^#[0-9a-f]{6}$/i.test(c);
    if (Array.isArray(s.swatches)) state.swatches = s.swatches.filter(isHex).slice(0, 96); if (Array.isArray(s.mix) && s.mix.length === 2 && s.mix.every(isHex)) state.mix = s.mix;
    if (Array.isArray(s.sizes)) state.sizes = s.sizes.filter((q) => q.w >= 16 && q.h >= 16 && q.w <= 8000 && q.h <= 8000).slice(0, 20);
    if (BACKS.some(([t]) => t === s.back?.type) && isHex(s.back.color)) state.back = { type: s.back.type, color: s.back.color };
    if (Array.isArray(s.recent)) state.recent = s.recent.slice(0, 12);
    for (const [id, o] of Object.entries(s.opts || {})) if (state.opts[id]) Object.assign(state.opts[id], o);
    if (Number.isInteger(s.stabilizer)) state.stabilizer = clamp(s.stabilizer, 0, STABILIZER_LEVELS.length - 1);
  } catch { /* unreadable settings: keep the defaults */ }
}
let settingsTimer = 0;
function saveSettings() {
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(() => {
    try { localStorage.setItem(SETTINGS, JSON.stringify({ toolId: state.toolId, opts: state.opts, sizes: state.sizes, back: state.back, recent: state.recent, picker: state.picker, swatches: state.swatches, mix: state.mix, sections: state.sections, fg: state.fg, bg: state.bg, stabilizer: state.stabilizer, custom: state.tools.filter((t) => t.custom), brushes: Object.fromEntries(state.tools.map((t) => [t.id, t.brush])) })); } catch { /* storage unavailable */ }
  }, 300);
}

// ---------------------------------------------------------------------------
// Tabs and saving
// ---------------------------------------------------------------------------
const pending = new Set(); let saveTimer = 0; let saving = Promise.resolve(); let saveFailed = false; let sessionStale = false;
function queueSave(tab = app.tab) { if (tab?.doc) { pending.add(tab); filmed(tab); } clearTimeout(saveTimer); saveTimer = setTimeout(flush, 1200); setStatus(); }
app.saveTab = queueSave;
const busy = () => state.action || app.mode || doc?.edit;
function flush() {
  clearTimeout(saveTimer);
  // Never save the middle of a stroke, transform or filter preview
  if (busy()) { saveTimer = setTimeout(flush, 600); return saving; }
  const list = [...pending]; pending.clear(); const session = sessionStale; sessionStale = false; if (!list.length && !session) return saving;
  saving = saving.then(async () => {
    for (const t of list) if (app.tabs.includes(t)) await saveTab(t);
    await saveSession(app.tabs.filter((t) => t.doc).map((t) => t.id), app.tab?.id);
  }).then(() => { saveFailed = false; setStatus(); }, (err) => {
    list.forEach((t) => pending.add(t)); sessionStale = true;
    if (!saveFailed) toast('Your work could not be saved in this browser. Save it as PSD to keep it.', 'error');
    saveFailed = true; console.error('[Paint] save failed', err); setStatus();
  });
  return saving;
}
const extOf = (name) => /\.([^.]+)$/.exec(name || '')?.[1] || '';
const newId = () => `t${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

/** True while the painting differs from its file (or was never saved to one). */
const modified = (t) => !!t?.doc && t.saved !== t.doc.rev;
/** The dot on the tabs, their tooltips and the window title. */
function syncFile() {
  for (const b of $('tabs').querySelectorAll('.tab')) {
    const t = app.tabs.find((x) => x.id === b.dataset.tab); if (!t?.doc) continue; const m = modified(t); b.querySelector('.tab-dot').hidden = !m;
    b.title = `${labelOf(t)}, ${t.doc.width} × ${t.doc.height}\n${t.handle ? `File: ${t.handle.name}` : 'Not linked to a file'}${m ? '\nUnsaved changes' : ''}\nDouble click to rename`;
  }
  document.title = app.tab ? `${modified(app.tab) ? '● ' : ''}${app.tab.board ? 'Collage board' : labelOf(app.tab)} - nx-eye` : 'nx-eye';
}
function openTab({ name, width, height, prepare, document: ready, handle = null, stamp = 0, unsaved = false, ext = '' }) {
  const d = ready || new ArtDocument(width, height); prepare?.(d); const tab = { id: newId(), name: uniqueName(name || 'Untitled', ext), ext, doc: d, place: null, handle, stamp, saved: unsaved ? -1 : d.rev };
  app.tabs.push(tab); showTab(tab); queueSave(tab); return tab;
}
function uniqueName(n, ext) { let k = 2; let out = n; while (app.tabs.some((t) => labelOf(t) === labelOf({ name: out, ext }))) out = `${n} ${k++}`; return out; }

function showTab(tab) {
  if (state.action) return;
  app.mode?.cancel(); closePanel(); doc?.endPixels();
  if (app.tab?.doc) app.tab.place = view.place;
  app.tab = tab; state.path = null; state.lastPoint = null; state.cloneFrom = state.cloneOffset = null; sessionStale = true; $('app').classList.toggle('board', !!tab.board);
  if (tab.board) { tab.frame ||= $('app').appendChild(el('iframe', { class: 'board-frame', src: './index.html', title: 'Collage board' })); setTimeout(() => tab.frame.contentWindow?.focus(), 0); }
  for (const t of app.tabs) if (t.frame) t.frame.hidden = t !== tab;
  if (tab.doc) { doc = tab.doc; app.doc = doc; view.setDocument(doc); layout(); if (tab.place) view.place = tab.place; else view.fit(); thumbs.clear(); syncTools(); refresh(); }
  syncTabs(); if (doc) syncHistory(); clearTimeout(saveTimer); saveTimer = setTimeout(flush, 1200);
}
function syncTabs() {
  $('tabs').replaceChildren(...app.tabs.map((t) => {
    const b = el('div', { class: `tab${t === app.tab ? ' on' : ''}`, role: 'tab', 'aria-selected': String(t === app.tab), tabindex: '0', title: t.board ? 'Collage board' : labelOf(t) }, icon(t.board ? 'dashboard' : 'image', 'x'), el('span', {}, t.name), t.ext && el('span', { class: 'tab-ext' }, `.${t.ext}`), el('i', { class: 'tab-dot', role: 'img', 'aria-label': 'Unsaved changes', hidden: '' }), el('button', { type: 'button', 'aria-label': `Close ${labelOf(t)}`, title: `Close${hint('closeTab')}`, onclick: (e) => { e.stopPropagation(); closeTab(t); } }, icon('close', 'x')));
    b.addEventListener('click', () => { if (t !== app.tab) showTab(t); }); b.addEventListener('auxclick', (e) => { if (e.button === 1) closeTab(t); }); b.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === b) showTab(t); });
    b.addEventListener('dblclick', () => { if (t.board) return; const i = el('input', { value: t.name, maxlength: '40', 'aria-label': 'Painting name' }); b.children[1].replaceWith(i); i.focus(); i.select(); let open = true; const done = (keep) => { if (!open) return; open = false; if (keep && i.value.trim()) { t.name = i.value.trim(); queueSave(t); } syncTabs(); }; i.addEventListener('blur', () => done(true)); i.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); }); });
    b.dataset.tab = t.id;
    return b;
  }), el('button', { type: 'button', class: 'tab-add', title: `New canvas${hint('newCanvas')}`, 'aria-label': 'New canvas', onclick: () => run('newCanvas') }, icon('add', 'x')));
  syncFile();
}
sortable($('tabs'), {
  item: '.tab', axis: 'x', name: (b) => app.tabs.find((t) => t.id === b.dataset.tab)?.name || '', clear: () => $('tabs').querySelectorAll('.over-in').forEach((n) => n.classList.remove('over-in')), over: (b) => b.classList.add('over-in'),
  drop(a, b) { const id = (n) => app.tabs.findIndex((t) => t.id === n?.dataset.tab); const from = id(a); const to = id(b); if (from < 0 || to < 0) return; app.tabs.splice(to, 0, app.tabs.splice(from, 1)[0]); sessionStale = true; queueSave(); syncTabs(); }
});
async function closeTab(t = app.tab) {
  if (state.action) return; app.mode?.cancel();
  if (modified(t) && (t.handle || !untouched(t.doc))) {
    const answer = await ask(`Save changes to "${t.handle?.name || labelOf(t)}"?`, t.handle ? 'If you don\'t save, the changes since the last save are lost.' : 'It is not saved to any file yet. If you don\'t save it, it is lost.', 'Save', 'Don\'t save');
    if (answer === 'cancel' || (answer === 'ok' && !await saveFile(false, t))) return;
  }
  const i = app.tabs.indexOf(t); if (i < 0) return; app.tabs.splice(i, 1); t.frame?.remove(); pending.delete(t);
  if (t.doc) { saving = saving.then(() => dropTab(t.id)).catch((err) => console.error('[Paint] could not delete a closed painting', err)); }
  sessionStale = true;
  if (!app.tabs.some((x) => x.doc)) openTab({ name: 'Untitled', width: 1800, height: 1800, prepare: whitePaper });
  else if (t === app.tab) showTab(app.tabs[Math.min(i, app.tabs.length - 1)]); else syncTabs();
}
/** Start of a new canvas: the background chosen last, and nothing to undo. */
function ready(d) { if (state.back) d.guides = upgradeGuides({ symmetry: { ...SYMMETRY, x: d.width / 2, y: d.height / 2 }, rulers: [], rulerId: 0, back: { ...state.back } }); d.undoStack.length = 0; }
/** A new painting starts with one white layer. */
function whitePaper(d) { const l = d.layers[0]; l.name = 'Background'; l.raster = Raster.solid(d.width, d.height); d.dirtyAll(); ready(d); }
/** Nothing but empty or plain white: can be closed without asking. */
function untouched(d) {
  const full = d.layers.filter((l) => l.kind !== 'layer' || l.raster.tiles.size); if (!full.length) return true; if (d.layers.length > 1 || full[0].text || full[0].beyond) return false;
  for (const t of full[0].raster.tiles.values()) for (let i = 0; i < t.length; i++) if (t[i] !== ONE && t[i | 3]) return false; return true;
}
/** Swatches under the navigator, to change the background with one click. */
function syncBack() {
  const row = $('backRow'); const now = backOf(); if (row.children.length < 2) row.append(...BACKS.map(([type, name]) => el('button', { type: 'button', class: 'back-chip', 'data-back': type, onclick: () => run(`back${type[0].toUpperCase()}${type.slice(1)}`), title: name, 'aria-label': name })));
  for (const b of row.querySelectorAll('.back-chip')) { const t = b.dataset.back; b.setAttribute('aria-pressed', String(t === now.type)); if (!t.startsWith('checker')) b.style.setProperty('--back', { white: '#fff', black: '#000', gray: '#808080' }[t] || now.color); }
}
/** Answers true or false; with `no` there is a third button, and it answers 'ok', 'no' or 'cancel'. */
function ask(title, text, yes, no = '') { const d = $('askDialog'); $('askTitle').textContent = title; $('askText').textContent = text; $('askYes').textContent = yes; $('askNo').hidden = !no; $('askNo').textContent = no; d.returnValue = ''; d.showModal(); if (no) $('askYes').focus(); return new Promise((r) => { d.onclose = () => r(no ? d.returnValue || 'cancel' : d.returnValue === 'ok'); }); }

// ---------------------------------------------------------------------------
// Drawing on screen
// ---------------------------------------------------------------------------
let frameId = 0;
function draw() { if (!frameId) frameId = requestAnimationFrame(frame); }
function frame(now) {
  frameId = 0;
  if (!view.doc || app.tab?.board) return;
  const a = state.action;
  // The stabilizer keeps following a pen that is held still
  if (a?.type === 'paint' && a.stab.size > 1) { feed(a, a.pen.x, a.pen.y, a.pen.pressure, Math.max(now, a.stab.pen.time), a.pen.tilt); draw(); }
  const more = view.render(a || app.mode ? 24 : 34, !a && !app.mode); if (view.idle) { placeRing(); draw(); return; } if (app.mode?.type === 'transform') view.front((g) => app.mode.overlay(g, view.zoom)); drawOverlay(); drawNavigator(); placeRing(); drawSecond(); if (more) draw(); // a big redraw goes on in the next frame
}

const ants = { raster: null, version: -1, path: null, at: 0 };
/** Selection outline, handles, guides and the running tool. */
function drawOverlay() {
  const a = state.action; const sel = state.previewSelection || (state.hideSelection || app.mode?.type === 'filter' ? null : doc.selection); const g0 = guides(); const sym = g0.symmetry.on; const ruler = g0.rulers.some((r) => r.visible);
  const measures = g0.measures?.some((m) => m.visible !== false);
  const own = app.mode ? null : canvasTool()?.overlay; const hover = state.hover && view.toCanvas(state.hover.x, state.hover.y);
  const from = !app.mode && state.cloneFrom && ['clone', 'heal'].includes(brushOf()?.kind) ? state.cloneOffset && hover ? [hover[0] - state.cloneOffset[0], hover[1] - state.cloneOffset[1]] : state.cloneFrom : null;
  const moving = app.mode?.type === 'transform'; // its frame is drawn with the picture
  if (!a?.draw && (!sel || moving) && (!app.mode?.overlay || moving) && !state.path && !sym && !ruler && !measures && !own && !from) { view.overlay(null); return; }
  const z = view.zoom;
  view.overlay((g) => {
    if (sym) drawSymmetry(g, g0.symmetry, z); if (ruler) for (const r of g0.rulers) if (r.visible) drawRuler(g, r, z, r.id === g0.rulerId);
    if (measures) drawMeasures(g, z, !app.mode && state.toolId === 'measure');
    if (!moving) app.mode?.overlay?.(g, z); own?.(g, z, hover); a?.draw?.(g, z);
    if (from) for (const [w, c] of [[3, '#000a'], [1.2, '#fff']]) { const l = 9 / z; g.beginPath(); g.moveTo(from[0] - l, from[1]); g.lineTo(from[0] + l, from[1]); g.moveTo(from[0], from[1] - l); g.lineTo(from[0], from[1] + l); g.lineWidth = w / z; g.strokeStyle = c; g.stroke(); }
    if (state.path?.draw) state.path.draw(g, z, hover); else if (state.path) { const { pts } = state.path; g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); if (state.hover) g.lineTo(...view.toCanvas(state.hover.x, state.hover.y)); g.strokeStyle = '#000'; g.lineWidth = 3 / z; g.stroke(); g.strokeStyle = '#fff'; g.lineWidth = 1 / z; g.stroke(); }
    if (!sel || app.mode?.type === 'transform') return;
    const now = performance.now();
    if (ants.raster !== sel || (ants.version !== sel.version && now - ants.at > 60)) { ants.raster = sel; ants.version = sel.version; ants.at = now; ants.path = new Path2D(); const s = outline(sel); for (let i = 0; i < s.length; i += 4) { ants.path.moveTo(s[i], s[i + 1]); ants.path.lineTo(s[i + 2], s[i + 3]); } }
    g.lineWidth = 1 / z; g.strokeStyle = '#fff'; g.stroke(ants.path); g.setLineDash([4 / z, 4 / z]); g.lineDashOffset = -(now / 90 % 8) / z; g.strokeStyle = '#000'; g.stroke(ants.path);
  });
}
setInterval(() => { if (doc?.selection && !state.hideSelection && !state.action && !app.mode && !document.hidden && !app.tab?.board) drawOverlay(); }, 130);

const handleDot = (g, x, y, z) => { g.beginPath(); g.arc(x, y, 7 / z, 0, 7); g.fillStyle = '#ffffffd0'; g.fill(); g.lineWidth = 2 / z; g.strokeStyle = '#8b5cf6'; g.stroke(); };
const ray = (g, x, y, a) => { const l = (doc.width + doc.height) * 4; g.moveTo(x - Math.cos(a) * l, y - Math.sin(a) * l); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); };
function drawSymmetry(g, s, z) {
  g.beginPath(); const n = Math.round(s.sectors); const l = doc.width + doc.height; if (s.mirror || n > 1) for (let i = 0; i < n * (s.mirror ? 2 : 1); i++) { const a = (s.angle + 90) * Math.PI / 180 + i * Math.PI * (s.mirror ? 1 : 2) / n; g.moveTo(s.x, s.y); g.lineTo(s.x + Math.cos(a) * l, s.y + Math.sin(a) * l); }
  g.strokeStyle = '#8b5cf6a0'; g.lineWidth = 1.2 / z; g.stroke(); handleDot(g, s.x, s.y, z);
}
function drawRuler(g, r, z, used) {
  g.beginPath(); g.lineWidth = 1 / z; g.strokeStyle = used && r.on ? '#8b5cf680' : '#8b5cf638'; const a = r.angle * Math.PI / 180;
  if (r.type === 'line') { const d = Math.hypot(doc.width, doc.height); for (let i = -12; i <= 12; i++) ray(g, r.x - Math.sin(a) * i * d / 24, r.y + Math.cos(a) * i * d / 24, a); } else if (r.type === 'ellipse') { const m = Math.max(doc.width, doc.height); for (let i = 1; i <= 10; i++) { g.moveTo(r.x + Math.cos(a) * i * m / 14, r.y + Math.sin(a) * i * m / 14); g.ellipse(r.x, r.y, i * m / 14, i * m / 14 * r.ratio / 100, a, 0, 7); } } else for (const [x, y] of r.type === 'radial' ? [[r.x, r.y]] : r.points) for (let i = 0; i < 24; i++) ray(g, x, y, i * Math.PI / 24);
  g.stroke(); if (used && panelOpen('ruler')) for (const [x, y] of rulerHandles(r)) handleDot(g, x, y, z);
}
const rulerHandles = (r) => (r.type === 'none' ? [] : r.points.length ? r.points : [[r.x, r.y]]);
/** Dragging a guide's round handle; only while its panel is open, so it never gets in the way. */
function guideAction(p) {
  const near = (q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 14 / view.zoom; const g = guides(); let set = null; let up = () => queueSave();
  if (panelOpen('symmetry') && near([g.symmetry.x, g.symmetry.y])) set = (q) => { [g.symmetry.x, g.symmetry.y] = q; };
  if (panelOpen('ruler')) { const i = rulerHandles(rulerOf(g)).findIndex(near); if (i >= 0) { set = (q) => { doc.note = 'Move ruler'; doc.changeRulers((h) => { const r = rulerOf(h); if (r.points.length) r.points[i] = q; else [r.x, r.y] = q; }, 'ruler-drag'); }; up = () => { doc.settle(); changed(); }; } }
  return set && { type: 'guide', move: set, up };
}

function setStatus() {
  syncFile();
  if (!doc) return; if (app.tab?.board) { $('status').textContent = ''; return; }
  $('status').textContent = [`${doc.width} × ${doc.height}`, state.engineMs ? `stroke ${state.engineMs.toFixed(1)} ms` : '', saveFailed ? 'browser backup failed' : '', modified(app.tab) ? 'unsaved changes' : app.tab?.handle ? 'saved' : ''].filter(Boolean).join('  ·  ');
}

const nav = $('nav'); const navCtx = nav.getContext('2d');
function navScale() { return Math.min(nav.clientWidth / doc.width, nav.clientHeight / doc.height); }
function drawNavigator() {
  if (!nav.clientWidth) return;
  const dpr = view.dpr; const w = Math.round(nav.clientWidth * dpr); const h = Math.round(nav.clientHeight * dpr);
  if (nav.width !== w || nav.height !== h) { nav.width = w; nav.height = h; }
  const s = navScale(); const ox = (nav.clientWidth - doc.width * s) / 2; const oy = (nav.clientHeight - doc.height * s) / 2;
  navCtx.setTransform(1, 0, 0, 1, 0, 0); navCtx.clearRect(0, 0, w, h);
  navCtx.setTransform(s * dpr, 0, 0, s * dpr, ox * dpr, oy * dpr);
  view.paper(navCtx, 1 / s);
  navCtx.drawImage(view.source, 0, 0, doc.width, doc.height);
  const i = view.insets; const x1 = paper.clientWidth - i.right; const y1 = paper.clientHeight - i.bottom;
  navCtx.beginPath();
  [[i.left, i.top], [x1, i.top], [x1, y1], [i.left, y1]].forEach((p, n) => { const q = view.toCanvas(...p); if (n) navCtx.lineTo(...q); else navCtx.moveTo(...q); });
  navCtx.closePath(); navCtx.lineWidth = 1.5 / s; navCtx.strokeStyle = '#ef4444'; navCtx.stroke();
}
nav.addEventListener('pointerdown', (e) => {
  nav.setPointerCapture(e.pointerId);
  const go = (ev) => {
    const r = nav.getBoundingClientRect(); const s = navScale();
    view.x = clamp((ev.clientX - r.left - (r.width - doc.width * s) / 2) / s, 0, doc.width);
    view.y = clamp((ev.clientY - r.top - (r.height - doc.height * s) / 2) / s, 0, doc.height);
    draw();
  };
  go(e); nav.onpointermove = go; nav.onpointerup = nav.onpointercancel = () => { nav.onpointermove = null; };
});

const POINTERS = { move: 'move', arrange: 'move', hand: 'grab', zoom: 'zoom-in', turn: TURN, text: 'text', dropper: PICK };
const DOING = { pan: 'grabbing', rotate: TURN, zoom: 'zoom-in', pick: PICK }; const HELD = { size: 'ew-resize', pick: PICK, rotate: TURN, zoom: 'zoom-in', pan: 'grab' };
/** The mouse pointer says what a press would do now. d: the tip's size on screen. */
function pointerFor(d) {
  const a = state.action; const tool = canvasTool(); if (DOING[a?.type]) return DOING[a.type];
  if (a?.cursor) return a.cursor;
  if (!a && state.space) return 'grab'; if (!a && state.hold && !app.mode) return HELD[state.hold.what];
  if (app.mode) { if (app.mode.type !== 'transform') return 'not-allowed'; if (!app.mode.cursor) return DOT; return a || !state.hover ? paper.style.cursor : app.mode.cursor(view.toCanvas(state.hover.x, state.hover.y), view.zoom); }
  if (!a && state.alt && !tool?.select && !tool?.ownKeys && tool?.id !== 'shape') return PICK;
  if (!tool && !a && whyNot()) return 'not-allowed'; // hidden, locked, a folder…
  if (tool?.cursor && state.hover) return tool.cursor(view.toCanvas(state.hover.x, state.hover.y), view.zoom);
  return !tool || tool.sized ? (d >= 14 ? 'none' : DOT) : POINTERS[tool.id] || DOT;
}

const ring = $('ring'); let ghost = null; let ringKey = '';
/** The cursor is the real tip: same shape, size, turn and tilt the engine would paint with. */
function placeRing() {
  const h = state.hover; const b = brushOf(); const a = state.action; const plain = b ? 0 : canvasTool()?.sized ? state.opts[state.toolId].size : 0;
  let r = plain / 2; let pose = { turn: 0, sx: 1, sy: 1 }; let path = CIRCLE; let far = 0;
  if (b?.kind === 'liquify') r = b.size / 2;
  else if (b) {
    let s = a?.type === 'paint' ? a.strokes[0].s || a.strokes[0] : null; let p = 1; // floating above the canvas it shows full pressure
    if (s) p = (s.last?.pressure ?? 1); else { if (ghost?.b !== b || ghost.stamp0 !== String([b.scatter?.stamp, b.scatter?.also]) || ghost.shape0 !== b.shape) { ghost = new Stroke(null, b, [0, 0, 0]); ghost.stamp0 = String([b.scatter?.stamp, b.scatter?.also]); ghost.shape0 = b.shape; } s = ghost; if (s.sc) Object.assign(s.sc, b.scatter); s.dir = state.dir; s.leanTo(state.tilt || { amount: 0, dir: 0 }); }
    r = s.size(p) / 2; pose = s.pose(); path = tipPath(s.b, r); if (s.sc?.scatter) far = r * (1 + s.sc.scatter / 50);
  }
  const d = r * 2 * view.zoom; const show = h && d && !app.mode && !state.space && (!a || ['paint', 'size', 'tool'].includes(a.type));
  const cursor = pointerFor(d); if (paper.style.cursor !== cursor) paper.style.cursor = cursor;
  const seen = show && d >= 8 && cursor !== 'not-allowed'; ring.style.display = seen ? 'block' : 'none'; if (!seen) return;
  const at = a?.type === 'size' ? a.start : h; const m = view.matrix(); const c = Math.cos(pose.turn); const s = Math.sin(pose.turn); const x = r * pose.sx; const y = r * pose.sy;
  $('ringTip').setAttribute('transform', `matrix(${[(m.a * c + m.c * s) * x, (m.b * c + m.d * s) * x, (m.c * c - m.a * s) * y, (m.d * c - m.b * s) * y, at.x, at.y].map((v) => v.toFixed(3)).join()})`);
  const f = $('ringFar'); f.style.display = far && !a ? '' : 'none'; if (far) { f.setAttribute('cx', at.x); f.setAttribute('cy', at.y); f.setAttribute('r', far * view.zoom); }
  if (path !== ringKey) { ringKey = path; for (const n of $('ringTip').children) n.setAttribute('d', path); }
}

// ---------------------------------------------------------------------------
// Pen, mouse and touch
// ---------------------------------------------------------------------------
const currentTool = () => state.tools.find((t) => t.id === state.toolId) || null;
const brushOf = () => currentTool()?.brush || null;
const local = (e) => { const r = paper.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
const pressureOf = (e) => (e.pointerType === 'pen' ? e.pressure : 1);
/** How the pen leans, in canvas directions. Null for a mouse or a tablet without tilt. */
function tiltOf(e, look = view) {
  if (e.pointerType !== 'pen') return null;
  let lean; let dir;
  if (e.tiltX || e.tiltY) { const x = Math.tan((e.tiltX || 0) * Math.PI / 180); const y = Math.tan((e.tiltY || 0) * Math.PI / 180); lean = Math.atan(Math.hypot(x, y)); dir = Math.atan2(y, x); } else if (e.altitudeAngle !== undefined && e.altitudeAngle < 1.55) { lean = Math.PI / 2 - e.altitudeAngle; dir = e.azimuthAngle; } else return { amount: 0, dir: 0 };
  if (look.flip) dir = Math.PI - dir;
  return { amount: clamp((lean - 0.12) / 0.9, 0, 1), dir: dir - look.angle * Math.PI / 180 };
}

function feed(a, x, y, pressure, time, tilt = null) {
  const t0 = performance.now(); for (const p of a.stab.push(x, y, pressure, time, tilt)) paintTo(a, p); state.engineMs = Math.max(state.engineMs * 0.9, performance.now() - t0);
}
function paintTo(a, p) {
  const q = a.snap.at(p.x, p.y); if (!q) return;
  a.strokes.forEach((s, i) => { const m = a.copies[i]; const [x, y] = i ? place(m, ...q) : q; const box = s.to(x, y, p.pressure, p.tilt && i ? { amount: p.tilt.amount, dir: turnDir(m, p.tilt.dir) } : p.tilt); if (box) doc.dirtyRect(box); });
}

const HOLDS = { holdSize: 'size', holdPick: 'pick', holdRotate: 'rotate', holdZoom: 'zoom', holdPan: 'pan' };
/** What the size drag changes: the brush, or a canvas tool with a size of its own. */
const sizedNow = () => brushOf() || (canvasTool()?.sized ? state.opts[state.toolId] : null);
const sizeAction = (start) => { const o = sizedNow(); return o && { type: 'size', start, size: o.size, density: o.density }; };
function startAction(e) {
  const [px, py] = local(e); const start = { x: px, y: py }; const grace = performance.now() - state.comboAt < MOD_GRACE_MS;
  const ctrl = (e.ctrlKey || e.metaKey) && !grace; const alt = e.altKey && !grace; const p = view.toCanvas(px, py); const tool = canvasTool();
  if (state.spring) state.spring.used = true;
  if (state.hold && e.button !== 1 && !app.mode) {
    const { what } = state.hold; if (what === 'size') return sizeAction(start); if (what === 'pick') { pickAt(px, py); return { type: 'pick' }; } return { type: what, start, out: alt, moved: false };
  }
  if (e.button === 1 || state.space || (tool?.id === 'hand' && e.button === 0 && !app.mode)) {
    if (state.space && ctrl) return { type: 'zoom', start, out: alt, moved: false };
    return { type: state.space && alt ? 'rotate' : 'pan', start };
  }
  if (app.mode?.type === 'transform') return e.button === 0 ? app.mode.down(p, e, view.zoom) : null;
  if (app.mode) { toast('Apply or cancel the open panel first', 'warn'); return null; }
  const guide = guideAction(p); if (guide) return guide;
  if (e.button === 0) {
    if (tool?.id === 'dropper') { pickAt(px, py); return { type: 'pick' }; }
    if (tool?.id === 'turn') return { type: 'rotate', start };
    if (tool?.id === 'zoom' && state.opts.zoom.how === 'smooth') return { type: 'zoom', start, out: alt, moved: false };
    if (alt && !ctrl && ['clone', 'heal'].includes(brushOf()?.kind)) { state.cloneFrom = p; state.cloneOffset = null; return { type: 'tool' }; }
  }
  if ((e.button === 2 && !tool?.arrange) || (alt && !ctrl && !tool?.select && !tool?.ownKeys && !(tool?.id === 'shape'))) { pickAt(px, py); return { type: 'pick' }; }
  if (ctrl && alt && sizedNow()) return sizeAction(start);
  if (e.button !== 0 && e.button !== 5 && !(e.button === 2 && tool?.arrange)) return null;
  if (ctrl && tool?.id !== 'move') return toolAction(CANVAS_TOOLS.find((t) => t.id === 'move'), p, e);
  if (tool) return toolAction(tool, p, e);

  if (!canEdit()) return null;
  const flipped = e.button === 5 || (e.buttons & 32); // the pen's eraser end
  const { brush } = flipped ? state.tools.find((t) => t.id === 'eraser') : currentTool();
  if (brush.kind === 'clone' && !state.cloneFrom) { toast('Alt + click first, where you want to copy from', 'warn'); return null; }
  if (state.straight && !e.shiftKey && brush.kind !== 'liquify') return straightLine(brush, p, e);
  const a = paintAction(brush, p); const [x, y] = p; const pressure = pressureOf(e); const tilt = tiltOf(e);
  // Shift + click: straight line from the last point
  if (e.shiftKey && state.lastPoint) { a.snap.active = false; paintTo(a, state.lastPoint); paintTo(a, { x, y, pressure }); }
  a.pen = { x, y, pressure, tilt }; feed(a, x, y, pressure, e.timeStamp, tilt); return a;
}
/** Opens a stroke of `brush` on the active layer, starting at p. */
function paintAction(brush, p) {
  const layer = doc.active; const fix = isRetouch(brush); const g = guides(); const list = brush.kind === 'liquify' || (fix && brush.kind !== 'tone') ? [null] : copies(g.symmetry); doc.beginPixels();
  const opts = { lockAlpha: layer.lockAlpha && !doc.onMask, transparent: state.transparent, second: state.bg, selection: doc.selection }; const shared = {}; if (doc.onMask && brush.mode) brush = { ...brush, mode: '' }; const blends = canBlend(brush) && !mixes(brush) && brush.mode && brush.mode !== 'normal' && !state.transparent && !doc.onMask;
  if (fix && brush.kind !== 'tone' && state.cloneFrom) state.cloneOffset ||= [p[0] - state.cloneFrom[0], p[1] - state.cloneFrom[1]];
  const make = () => (brush.kind === 'liquify' ? new Liquify(doc.target, brush, null, { selection: doc.selection }) : fix ? new Retouch(doc.target, brush, { ...opts, doc, offset: state.cloneFrom ? state.cloneOffset : null }, shared) : blends ? new ModeStroke(doc.target, brush, state.fg, opts, shared) : new Stroke(doc.target, brush, state.fg, opts));
  if (brush.kind !== 'eraser' && !fix && !state.transparent) useColor();
  return { type: 'paint', strokes: list.map(make), copies: list, snap: new Snap(rulerOf(g).visible ? rulerOf(g) : null, { still: 6 / view.zoom }), stab: new Stabilizer(state.stabilizer), pen: null };
}
function finishPaint(a) {
  for (const s of a.strokes) { const box = s.finish?.(); if (box) doc.dirtyRect(box); }
  state.lastPoint = a.pen; if (doc.endPixels()) painted();
}
/** Straight line mode: the line is painted when the pen is lifted, with the hardest pressure used. */
function straightLine(brush, p, e) {
  let to = p; let force = pressureOf(e); const tilt = tiltOf(e);
  return {
    type: 'tool',
    move(q, ev) { to = q; if (ev.ctrlKey || ev.shiftKey) { const a = Math.round(Math.atan2(q[1] - p[1], q[0] - p[0]) / (Math.PI / 12)) * Math.PI / 12; const l = Math.hypot(q[0] - p[0], q[1] - p[1]); to = [p[0] + Math.cos(a) * l, p[1] + Math.sin(a) * l]; } force = Math.max(force, pressureOf(ev)); },
    up() { const a = paintAction(brush, p); a.snap.active = false; a.pen = { x: to[0], y: to[1], pressure: force, tilt }; paintTo(a, { x: p[0], y: p[1], pressure: force, tilt }); paintTo(a, a.pen); finishPaint(a); },
    draw(g, z) { for (const [w, c] of [[3, '#000a'], [1.2, '#fff']]) { g.beginPath(); g.moveTo(...p); g.lineTo(...to); g.lineWidth = w / z; g.strokeStyle = c; g.stroke(); } }
  };
}
/** Painting from another window (the second view). map(e) → canvas px; look: how that window shows the canvas. */
app.paint = {
  brush: brushOf,
  start(e, map, look) {
    if (state.action || app.tab?.board) return false; if (app.mode) { toast('Apply or cancel the open panel first', 'warn'); return false; } if (!canEdit()) return false; const { brush } = e.button === 5 ? state.tools.find((t) => t.id === 'eraser') : currentTool(); if (brush.kind === 'clone' && !state.cloneFrom) { toast('Alt + click first in the main view, where you want to copy from', 'warn'); return false; }
    doc.note = currentTool().name; const p = map(e); const a = paintAction(brush, p); Object.assign(a, { id: e.pointerId, map, look, last: { x: 0, y: 0 } }); const pressure = pressureOf(e); const tilt = tiltOf(e, look); a.pen = { x: p[0], y: p[1], pressure, tilt }; state.hover = null; state.action = a; feed(a, ...p, pressure, e.timeStamp, tilt); draw(); return true;
  },
  move: onMove, end: endAction
};
function toolAction(tool, p, e) { const a = tool.down(p, e); draw(); return a && { type: 'tool', ...a }; }

paper.addEventListener('pointerdown', (e) => {
  if (state.action || app.tab?.board) return;
  e.preventDefault(); document.activeElement?.blur?.(); closeMenus();
  const [x, y] = local(e); state.hover = { x, y };
  doc.note = currentTool()?.name || canvasTool()?.name || ''; const a = startAction(e); if (!a) { if (!app.mode) doc.note = ''; return; }
  a.id = e.pointerId; a.last = { x, y }; state.action = a; paper.setPointerCapture(e.pointerId); draw();
});

function onMove(e) {
  const a = state.action;
  if (!a || a.id !== e.pointerId || a.type !== 'paint') return;
  const list = e.getCoalescedEvents?.() || [];
  for (const ev of list.length ? list : [e]) { const [x, y] = a.map ? a.map(ev) : view.toCanvas(...local(ev)); const pressure = pressureOf(ev); const tilt = tiltOf(ev, a.look); a.pen = { x, y, pressure, tilt }; feed(a, x, y, pressure, ev.timeStamp, tilt); }
  draw();
}
// Raw updates arrive before the next frame, not once per frame: less delay where supported
const raw = 'onpointerrawupdate' in window;
if (raw) paper.addEventListener('pointerrawupdate', onMove);

paper.addEventListener('pointermove', (e) => {
  const [x, y] = local(e); state.hover = { x, y }; const a = state.action; state.tilt = tiltOf(e); followPen(x, y);
  if (!raw) onMove(e); if (a?.id === e.pointerId && !e.buttons) { endLost(); return; }
  if (!a || a.id !== e.pointerId || a.type === 'paint') { draw(); return; }
  const dx = x - a.last.x; const dy = y - a.last.y; a.last = { x, y };
  if (a.type === 'pan') view.panBy(dx, dy);
  else if (a.type === 'rotate') { const [cx, cy] = view.center(); const turn = Math.atan2(y - cy, x - cx) - Math.atan2(y - dy - cy, x - dx - cx); view.around(cx, cy, () => { view.angle += (turn * 180 / Math.PI) * (view.flip ? -1 : 1); }); } else if (a.type === 'zoom') { if (Math.hypot(x - a.start.x, y - a.start.y) > 4) a.moved = true; if (a.moved) view.zoomBy(Math.exp(dx * 0.008), a.start.x, a.start.y); } else if (a.type === 'pick') pickAt(x, y);
  else if (a.type === 'size') quickAdjust(a, x - a.start.x, y - a.start.y);
  else for (const ev of a.move && e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) a.move?.(view.toCanvas(...local(ev)), ev);
  viewChanged();
});

/** Ctrl + Alt + drag: sideways for size, up and down for density. The first movement decides which. */
function quickAdjust(a, dx, dy) {
  const o = sizedNow(); if (!o) return; const has = o.density !== undefined && !o.binary; if (!a.axis) { if (Math.hypot(dx, dy) < 5) return; a.axis = has && Math.abs(dy) > Math.abs(dx) * 1.2 ? 'density' : 'size'; }
  const put = (v) => { if (brushOf()) setBrush(v); else { Object.assign(o, v); saveSettings(); a.late = true; draw(); } };
  if (a.axis === 'size') put({ size: brushOf() ? roundSize(clamp(a.size + dx * 2 / view.zoom, 0.7, 1000)) : Math.round(clamp(a.size + dx * 2 / view.zoom, 1, 300)) }); else put({ density: Math.round(clamp(a.density - dy / 2, 0, 100)) });
  const hud = $('hud'); hud.textContent = a.axis === 'size' ? `Size ${o.size} px` : `Density ${o.density}%`; hud.style.left = `${a.start.x}px`; hud.style.top = `${a.start.y + 26}px`; hud.hidden = false;
}

/** Direction of travel while floating, so tips that follow the stroke already point the right way. */
function followPen(x, y) {
  const f = state.dirFrom; if (!f) { state.dirFrom = [x, y]; return; } if (Math.hypot(x - f[0], y - f[1]) < 6) return;
  const p = view.toCanvas(...f); const q = view.toCanvas(x, y); state.dir = Math.atan2(q[1] - p[1], q[0] - p[0]); state.dirFrom = [x, y];
}

function endAction(e, cancel = false) {
  const a = state.action;
  if (!a || a.id !== e.pointerId) return;
  state.action = null; $('hud').hidden = true; if (e.pointerId !== undefined && paper.hasPointerCapture?.(e.pointerId)) paper.releasePointerCapture(e.pointerId); if (a.late) buildParams();
  if (a.type === 'paint') {
    if (cancel) doc.cancelPixels();
    else {
      const t0 = performance.now(); for (const p of a.stab.finish()) paintTo(a, p); state.engineMs = Math.max(state.engineMs, performance.now() - t0);
      if (a.snap.active && !a.snap.dir && a.snap.r.type !== 'ellipse') { a.snap.active = false; paintTo(a, a.pen); } // a tap with a ruler is a dot
      finishPaint(a);
    }
  } else if (a.type === 'zoom' && !a.moved) view.zoomBy(a.out ? 1 / 1.5 : 1.5, a.start.x, a.start.y);
  else if (cancel) a.cancel?.(); else a.up?.(view.toCanvas(...local(e)), e);
  if (!app.mode) doc.note = ''; viewChanged(); syncHistory(); setStatus(); if (state.spring?.over) springBack();
}
/** The release of a press sometimes never arrives (another window or the pen driver kept it). Ends it where it
 * was last seen; otherwise every later press would be ignored. */
function endLost() { const a = state.action; if (!a) return; const r = paper.getBoundingClientRect(); const { x, y } = a.last || { x: 0, y: 0 }; endAction({ pointerId: a.id, clientX: r.left + x, clientY: r.top + y }); }
const isLost = () => !!state.action && !state.action.map && !paper.hasPointerCapture(state.action.id);
window.addEventListener('pointerdown', (e) => { if (isLost() || state.action?.id === e.pointerId) endLost(); }, true);
paper.addEventListener('lostpointercapture', (e) => { if (state.action?.id === e.pointerId && !state.action.map) endLost(); });
/** A tool key held while painting was a short visit: go back to the tool before it. */
function springBack() { const s = state.spring; state.spring = null; if (s?.used && s.from !== state.toolId) selectTool(s.from); }
paper.addEventListener('pointerup', (e) => endAction(e));
paper.addEventListener('pointercancel', (e) => endAction(e, true));
paper.addEventListener('pointerleave', () => { if (!state.action) { state.hover = null; draw(); } });
paper.addEventListener('dblclick', () => { if (state.path) state.path.close(); });
paper.addEventListener('contextmenu', (e) => e.preventDefault());
paper.addEventListener('wheel', (e) => { e.preventDefault(); if (state.action) return; view.zoomBy(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0016)), ...local(e)); viewChanged(); }, { passive: false });
function pickAt(px, py) { const own = state.toolId === 'dropper' && state.opts.dropper.from === 'layer' && doc.active.raster ? doc.active : null; const c = doc.colorAt(...view.toCanvas(px, py), own); if (c) setColor(c.slice(0, 3)); }

// ---------------------------------------------------------------------------
// Color
// ---------------------------------------------------------------------------
function setColor(rgb, hsv = toHsv(rgb, state.hsv)) { state.fg = rgb; state.hsv = hsv; state.transparent = false; syncColor(); saveSettings(); }
/** Remembers colors that were really painted with. */
function useColor() { const c = hex(state.fg); if (state.recent[0] === c) return; state.recent = [c, ...state.recent.filter((x) => x !== c)].slice(0, 12); syncRecent(); saveSettings(); }
function syncRecent() { $('recent').replaceChildren(...state.recent.map((c) => { const b = el('button', { type: 'button', class: 'swatch', title: c, 'aria-label': `Recent color ${c}`, onclick: () => setColor([1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255)) }); b.style.background = c; return b; })); }
function syncColor() {
  syncPicker();
  $('fg').style.background = hex(state.fg); $('bg').style.background = hex(state.bg); if (document.activeElement !== $('hexIn')) $('hexIn').value = hex(state.fg).slice(1).toUpperCase();
  drawPreview(); $('fg').classList.toggle('active', !state.transparent); $('clear').classList.toggle('active', state.transparent); $('clear').setAttribute('aria-pressed', state.transparent);
}
$('fg').addEventListener('click', () => { state.transparent = false; syncColor(); });
$('bg').addEventListener('click', () => run('swapColors'));
$('hexIn').addEventListener('input', () => { const m = /^#?([0-9a-f]{6})$/i.exec($('hexIn').value.trim()); if (m) setColor([0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255)); });
$('hexIn').addEventListener('blur', syncColor);

// ---------------------------------------------------------------------------
// Tools and brush settings
// ---------------------------------------------------------------------------
const syncPicker = initPicker({ state, set: setColor, views: state.picker, saveViews: () => saveSettings() });
const roundSize = (v) => (v < 10 ? Math.round(v * 10) / 10 : Math.round(v));

let warm = false;
/** The browser compiles Liquify the first time it runs; doing that here avoids a hitch in the first stroke. */
pictures.busy = () => !!state.action;
let stampTimer = 0;
/** Draws the scatter shapes in use before they are needed, one at a time, so the first stroke doesn't wait. */
function warmStamps() { clearTimeout(stampTimer); const b = brushOf(); if (b?.kind !== 'scatter') return; const list = [b.scatter?.stamp || 'petal', ...(b.scatter?.also || [])].flatMap((id) => Array.from({ length: variants(id) }, (_, k) => [id, k])); const next = () => { const q = list.shift(); if (!q) return; if (!state.action) getStamp(...q); else list.push(q); stampTimer = setTimeout(next, state.action ? 200 : 8); }; getStamp(...list[0]); stampTimer = setTimeout(next, 60); }
function warmUp() { warmStamps(); if (warm || brushOf()?.kind !== 'liquify') return; warm = true; setTimeout(() => { const r = new Raster(256, 256); r.paste(0, 0, 256, 256, new Uint16Array(256 * 256 * 4).fill(ONE)); for (const liquify of ['push', 'grow', 'twirl']) { const s = new Liquify(r, { size: 160, density: 60, liquify }, null); for (let i = 0; i < 12; i++) s.to(60 + i * 12, 128, 1); } }, 60); }
/** Picking a tool finishes what is open and keeps what is on screen. A crop is left undone. */
function leaveMode() { const m = app.mode; if (m) m[m.leave || 'apply'](); }
function selectTool(id) { leaveMode(); closeMeasureEditor(); if (state.path && id !== state.toolId) state.path = null; state.toolId = id; syncTools(); saveSettings(); draw(); warmUp(); }
function setBrush(props) { if (!brushOf()) return; Object.assign(brushOf(), props); warmStamps(); syncParams(); syncPicture(); saveSettings(); draw(); }

const TOOL_ICONS = { clone: 'approval', heal: 'healing', dodge: 'light_mode', burn: 'dark_mode' }; let pictureTimer = 0;
/** The button of the tool in use follows its settings, once they settle. */
function syncPicture() { clearTimeout(pictureTimer); pictureTimer = setTimeout(() => { const t = currentTool(); const c = t && !state.action && $('tools').querySelector(`[data-tool="${t.id}"] canvas`); const p = c && toolPicture(t); if (p) picture(c, p); else if (t && state.action) syncPicture(); }, 350); }
function syncTools() {
  if (!doc) return;
  $('canvasTools').replaceChildren(...CANVAS_TOOLS.map((t) => { const b = el('button', { type: 'button', class: 'mini-tool', 'data-tool': t.id, role: 'radio', 'aria-checked': String(t.id === state.toolId), title: `${t.name}${hint(`tool:${t.id}`)}${t.tip ? `\n${t.tip}` : ''}`, 'aria-label': t.name, onclick: () => selectTool(t.id) }, icon(t.icon)); return b; }));
  $('tools').replaceChildren(...state.tools.map((t) => {
    const k = keysFor(`tool:${t.id}`)[0]; const p = toolPicture(t); const b = el('button', { type: 'button', class: 'tool', 'data-tool': t.id, role: 'radio', 'aria-checked': String(t.id === state.toolId), 'aria-label': t.name, onclick: () => selectTool(t.id) }, p ? picture(el('canvas'), p) : icon(TOOL_ICONS[t.brush.kind === 'tone' ? t.brush.tone : t.brush.kind] || 'contrast', 'tool-icon'), el('span', { class: 'tool-label' }, el('span', {}, t.name), k && el('kbd', {}, pretty(k).replaceAll(' ', ''))));
    b.title = `${t.name}${hint(`tool:${t.id}`)}`; return b;
  }));
  buildParams();
}

const brushPanel = initBrushPanel({ state, currentTool, setBrush, importAsset: (set) => importAsset(set), dropAsset: (type, id) => { const a = listAssets(type).find((x) => x[0] === id); removeAsset(type, id); dropAsset(id).catch((err) => console.error('[Paint] shape not removed', err)); toast(`Removed "${a?.[1]}"`); }, save: () => saveSettings() });
/** Rows for the settings the current tool really uses. */
function buildParams() {
  closeFontList();
  const tool = currentTool(); setTitle('brush', tool?.name || canvasTool().name); $('sizeBox').hidden = !tool; $('toolActions').hidden = !tool; $('preview').hidden = !tool || ['smudge', 'blur', 'liquify', 'clone', 'heal', 'tone'].includes(tool.brush.kind);
  if (tool) { brushPanel.build(); syncParams(); return; }
  brushPanel.clear(); const t = canvasTool(); const o = state.opts[t.id];
  $('params').replaceChildren(...(t.custom === 'text' ? textPanel(fieldRow) : []), ...t.fields.map((f) => fieldRow(f, () => o[f.key], (v) => { o[f.key] = v; saveSettings(); draw(); })), ...(t.custom === 'measure' ? measurePanel() : []), ...(t.custom === 'tear' ? tearPanel() : []), ...(t.tip && t.custom !== 'text' ? [el('p', { class: 'tip' }, t.tip)] : []));
}
// --- The user's own shapes and textures: any image, kept in this browser ---
let assetTarget = null;
function importAsset(set) { assetTarget = set; $('assetFile').click(); }
$('assetFile').addEventListener('change', async () => {
  const files = [...$('assetFile').files]; $('assetFile').value = ''; const set = assetTarget; if (!files.length || !set) return; let last = null; const failed = [];
  for (const file of files) try {
    const bmp = await createImageBitmap(file); const short = Math.min(bmp.width, bmp.height); const n = set.type === 'stamp' || set.type === 'hairs' ? 256 : short >= 900 ? 1024 : short >= 400 ? 512 : TEX;
    const c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high';
    const s = set.type === 'stamp' || set.type === 'hairs' ? Math.min(n / bmp.width, n / bmp.height) : 0; const w = s ? bmp.width * s : n; const h = s ? bmp.height * s : n;
    g.drawImage(bmp, (n - w) / 2, (n - h) / 2, w, h); bmp.close();
    const d = g.getImageData(0, 0, n, n).data; let data = new Uint8Array(n * n); const gray = (i) => 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];
    if (set.type === 'stamp') {
      // The shape is whatever isn't background: transparency if there is any, otherwise the color of the edges
      const x0 = Math.ceil((n - w) / 2); const y0 = Math.ceil((n - h) / 2); const corner = (y0 * n + x0) * 4;
      let clear = false; for (let y = y0; y < y0 + h - 1 && !clear; y++) for (let x = x0; x < x0 + w - 1; x++) if (d[(y * n + x) * 4 + 3] < 250) { clear = true; break; }
      const light = gray(corner) > 127; for (let i = 0; i < data.length; i++) { const a = d[i * 4 + 3]; data[i] = clear ? a : a < 128 ? 0 : light ? 255 - gray(i * 4) : gray(i * 4); }
    } else for (let i = 0; i < data.length; i++) data[i] = 255 - ((255 - gray(i * 4)) * d[i * 4 + 3]) / 255;
    if (set.type === 'hairs') { data = hairsFrom(data, n); if (!data) throw new Error('no dark dots in it'); } else if (set.type !== 'stamp') data = seamless(data, n);
    const asset = { id: `own-${Date.now().toString(36)}${files.indexOf(file)}`, type: set.type, name: file.name.replace(/\.[^.]+$/, '').slice(0, 40), size: n, data, dark: true };
    registerAsset(asset.type, asset.id, asset.name, n, data); await saveAsset(asset); last = asset;
  } catch (err) { console.error('[Paint] import failed', file.name, err); failed.push(file.name); }
  const good = files.length - failed.length;
  if (last) { set({ blot: 'blot:', hairs: 'bristle:' }[last.type] ? `${{ blot: 'blot:', hairs: 'bristle:' }[last.type]}${last.id}` : last.id); buildParams(); saveSettings(); }
  if (failed.length) toast(`Could not add ${failed.length === 1 ? `"${failed[0]}"` : `${failed.length} images`}${good ? `. Added ${good}.` : ''}`, 'error'); else toast(good === 1 ? `Added "${last.name}"` : `Added ${good} images`, 'success');
});

// --- The user's own tools ---
$('toolCopy').addEventListener('click', () => {
  const t = currentTool(); const n = { id: `own-${Date.now().toString(36)}`, name: `My ${t.name.replace(/^My /, '')}`, key: '', brush: structuredClone(t.brush), custom: true, from: t.from || t.id };
  state.tools.push(n); registerCommand(`tool:${n.id}`, n.name, 'Tools'); selectTool(n.id); toast('New tool created. Its settings are independent.', 'success');
});
$('toolRename').addEventListener('click', () => {
  const t = currentTool(); const b = $('tools').querySelector(`[data-tool="${t.id}"]`); const i = el('input', { class: 'tool-name', value: t.name, maxlength: '24', 'aria-label': 'Tool name' }); b.replaceWith(i); i.focus(); i.select(); let open = true;
  const done = (keep) => { if (!open) return; open = false; if (keep && i.value.trim()) { t.name = i.value.trim(); registerCommand(`tool:${t.id}`, t.name, 'Tools'); } syncTools(); saveSettings(); };
  i.addEventListener('blur', () => done(true)); i.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); });
});
$('toolDelete').addEventListener('click', () => { const t = currentTool(); if (!t.custom) return; const i = state.tools.indexOf(t); state.tools.splice(i, 1); selectTool(state.tools[Math.max(0, i - 1)].id); forgetCommand(`tool:${t.id}`); toast(`Deleted "${t.name}"`); });
$('toolReset').addEventListener('click', () => { const t = currentTool(); const o = TOOLS.find((x) => x.id === t.id); if (!o) return; t.brush = structuredClone(o.brush); syncTools(); saveSettings(); draw(); });

let previewId = 0;
/** A sample stroke with the current settings, painted by the real engine. */
function drawPreview() {
  if (!previewId) previewId = requestAnimationFrame(() => {
    previewId = 0; const c = $('preview'); const b = brushOf(); if (!b || c.hidden || !c.clientWidth) return; const w = c.width = c.clientWidth * 2; const h = c.height = 88; const r = new Raster(w, h); const erase = b.kind === 'eraser'; const lum = 0.3 * state.fg[0] + 0.59 * state.fg[1] + 0.11 * state.fg[2];
    if (erase) r.paste(0, 0, w, h, new Uint16Array(w * h * 4).map((_, i) => (i % 4 === 3 ? ONE : ONE * 0.35)));
    const s = new Stroke(r, { ...b, size: clamp(b.size * 1.5, 2, b.kind === 'scatter' ? 40 : 58) }, lum > 0.85 ? [0.45, 0.45, 0.45] : state.fg, { random: makeRandom(4), second: state.bg, small: true });
    for (let i = 0; i <= 40; i++) { const t = i / 40; s.to(36 + (w - 72) * t, h / 2 + Math.sin(t * 6.28) * 14, Math.sin(t * 3.14)); }
    c.getContext('2d').putImageData(new ImageData(r.toRGBA8(), w, h), 0, 0);
  });
}
let nearSize = null;
function syncParams() {
  const b = brushOf(); if (!b) return; brushPanel.sync(); drawPreview(); let near = null;
  for (const n of $('sizes').children) { const s = +n.dataset.size; n.classList.toggle('active', s === b.size); if (!near || Math.abs(Math.log(s / b.size)) < Math.abs(Math.log(near.dataset.size / b.size))) near = n; }
  if (near !== nearSize) { nearSize = near; const box = $('sizes'); if (!state.sections.sizes) box.scrollLeft = near.offsetLeft - box.offsetLeft - box.clientWidth / 2 + near.offsetWidth / 2; }
}
function buildSizes() {
  $('sizes').replaceChildren(...SIZES.map((s) => { const dot = el('i'); dot.style.width = dot.style.height = `${clamp(s * 0.9, 1, 16)}px`; return el('button', { type: 'button', class: 'size', 'data-size': String(s), 'aria-label': `Size ${s}`, onclick: () => setBrush({ size: s }) }, dot, `${s}`); }));
  const show = () => { $('sizeBox').classList.toggle('open', !!state.sections.sizes); $('sizesMore').setAttribute('aria-expanded', String(!!state.sections.sizes)); nearSize = null; };
  $('sizesMore').addEventListener('click', () => { state.sections.sizes = !state.sections.sizes; show(); syncParams(); saveSettings(); }); show();
  $('sizes').addEventListener('wheel', (e) => { if (state.sections.sizes) return; e.preventDefault(); $('sizes').scrollLeft += e.deltaY || e.deltaX; }, { passive: false });
}

// ---------------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------------
const modeName = { ...Object.fromEntries(BLEND_MODES.filter(Boolean)), pass: 'Pass through' };
const thumbs = new Map(); let thumbTimer = 0; // raster → { version, canvas }
function painted() { queueSave(); clearTimeout(thumbTimer); thumbTimer = setTimeout(() => { if (!state.action) syncLayers(); }, 250); }
/** A layer shows only what it holds, as big as it fits. A mask shows the whole canvas, to see where it hides. */
function thumb(raster, mask, beyond = null) {
  let t = thumbs.get(raster); if (t?.version === raster.version && t.beyond === beyond) return t.canvas;
  const W = 80; const H = 64; const { width: dw, height: dh } = doc; const c = t?.canvas || el('canvas', { width: W, height: H }); const g = c.getContext('2d'); const im = g.createImageData(W, H);
  let box = mask ? [0, 0, dw, dh] : raster.bounds(); const [mx, my] = beyond ? doc.margins(beyond) : [0, 0]; const far = beyond?.bounds(); if (far) { const f = [far[0] - mx, far[1] - my, far[2] - mx, far[3] - my]; box = box ? [Math.min(box[0], f[0]), Math.min(box[1], f[1]), Math.max(box[2], f[2]), Math.max(box[3], f[3])] : f; }
  if (box) {
    const edge = mask ? 0 : 3; const s = Math.max((box[2] - box[0]) / (W - edge * 2), (box[3] - box[1]) / (H - edge * 2), 0.25); const ox = (box[0] + box[2]) / 2 - W / 2 * s; const oy = (box[1] + box[3]) / 2 - H / 2 * s; const N = s > 1 ? 3 : 1; // several samples per dot keep photos smooth
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let r = 0; let gr = 0; let b = 0; let a = 0; let n = 0;
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const px = Math.floor(ox + (x + (i + 0.5) / N) * s); const py = Math.floor(oy + (y + (j + 0.5) / N) * s); const inside = px >= 0 && py >= 0 && px < dw && py < dh; if (mask && !inside) continue;
        const p = inside ? raster.pixel(px, py) : beyond ? beyond.pixel(px + mx, py + my) : null; if (!p) continue; n++;
        if (mask) { const v = maskAt(p, 0) * ONE; r += v; gr += v; b += v; a += ONE; } else { r += p[0]; gr += p[1]; b += p[2]; a += p[3]; }
      }
      if (a) im.data.set([r / a * 255, gr / a * 255, b / a * 255, a / (mask ? n : N * N) / ONE * 255], (y * W + x) * 4);
    }
  }
  g.putImageData(im, 0, 0); thumbs.set(raster, { version: raster.version, beyond, canvas: c }); return c;
}
const iconButton = (name, label, fn) => el('button', { type: 'button', title: label, 'aria-label': label, onclick: (e) => { e.stopPropagation(); fn(); } }, icon(name, ''));
let sorting = false; let renaming = false;
/** Rows are kept while nothing in them changes: making them all again flickers, and is slow with many layers. */
let rows0 = new Map(); let rowsOf = null; const marks = new WeakMap(); let markId = 0;
const markOf = (r) => { if (!r) return 0; if (!marks.has(r)) marks.set(r, ++markId); return `${marks.get(r)}.${r.version}`; };
function keptRow(l, depth, canClip, kept) {
  const on = l.id === doc.activeId; const sign = JSON.stringify([depth, canClip, on, on && doc.onMask, doc.chosen.includes(l), doc.isVisible(l), l.name, l.kind, l.visible, l.opacity, l.mode, l.clip, l.locked, l.open, l.collage, l.maskOn, l.lockAlpha, l.source, !!l.fx, !!l.text, !!l.lines, !!l.adjust, markOf(l.raster), markOf(l.beyond), markOf(l.mask)]);
  const old = rows0.get(l.id); const now = old?.sign === sign ? old : { sign, row: layerRow(l, depth, canClip) }; kept.set(l.id, now); return now.row;
}
function syncLayers() {
  if (renaming || sorting || !doc) return; const rows = []; const kept = new Map(); if (rowsOf !== doc) { rowsOf = doc; rows0.clear(); }
  const walk = (parent, depth) => {
    const list = doc.children(parent);
    for (let i = list.length - 1; i >= 0; i--) { const l = list[i]; rows.push(keptRow(l, depth, i > 0, kept)); if (l.kind === 'folder' && l.open) walk(l.id, depth + 1); }
  };
  walk(0, 0); rows.unshift(...guides().rulers.map(rulerRow)); const box = $('layers'); const top = box.scrollTop; rows0 = kept; const stay = new Set(rows); for (const n of [...box.children]) if (!stay.has(n)) n.remove(); rows.forEach((r, i) => { if (box.children[i] !== r) box.insertBefore(r, box.children[i] || null); }); if (box.scrollTop !== top) box.scrollTop = top;
  for (const r of thumbs.keys()) if (!doc.layers.some((l) => l.raster === r || l.mask === r)) thumbs.delete(r);
}
/** Rulers sit above the layers. A click uses one, or stops using it. */
function rulerRow(r) {
  const used = r.id === guides().rulerId; const put = (note, fn) => { doc.note = note; doc.changeRulers(fn); changed(); if (panelOpen('ruler')) openGuides('ruler'); }; const one = (g) => g.rulers.find((x) => x.id === r.id);
  const name = el('b', {}, r.name); const text = el('div', { class: 'layer-text' }, name, el('small', {}, used && r.on ? 'Strokes follow it' : rulerName(r.type)));
  const row = el('div', { class: `ruler-row${used && r.on ? ' active' : ''}${r.visible ? '' : ' off'}`, 'data-ruler': String(r.id), role: 'option', 'aria-selected': 'false', title: 'Click to use this ruler, or to stop using it' }, iconButton(r.visible ? 'visibility' : 'visibility_off', r.visible ? 'Hide ruler' : 'Show ruler', () => put('Show or hide ruler', (g) => { one(g).visible = !r.visible; })), icon('straighten', 'folder-icon'), text, iconButton('tune', 'Ruler settings', () => { if (!used) put('Use ruler', (g) => { g.rulerId = r.id; }); openGuides('ruler'); }), iconButton('delete', 'Delete ruler', () => put('Delete ruler', (g) => { g.rulers = g.rulers.filter((x) => x.id !== r.id); if (used) g.rulerId = 0; })));
  row.addEventListener('click', () => put('Use ruler', (g) => { const q = one(g); if (used) q.on = !q.on; else { g.rulerId = r.id; q.on = true; } if (q.on) q.visible = true; })); text.addEventListener('dblclick', (e) => { e.stopPropagation(); rename(r, $('layers').querySelector(`[data-ruler="${r.id}"] b`), (v) => put('Rename ruler', (g) => { one(g).name = v; })); }); return row;
}
let anchor = 0;
/** Click picks one; Ctrl adds or takes away; Shift picks everything from the last click to here. The last one clicked is the active one. */
function pickLayer(l, e) {
  const ctrl = e?.ctrlKey || e?.metaKey; const now = new Set(doc.chosen.map((x) => x.id));
  if (e?.shiftKey) {
    const ids = [...$('layers').querySelectorAll('.layer')].map((r) => +r.dataset.id); let from = ids.indexOf(anchor); if (from < 0 || !now.has(anchor)) { anchor = doc.activeId; from = ids.indexOf(anchor); } const to = ids.indexOf(l.id); if (from < 0) from = to;
    doc.picked = new Set([...(ctrl ? now : []), ...ids.slice(Math.min(from, to), Math.max(from, to) + 1)]); doc.activeId = l.id; return;
  }
  anchor = l.id;
  if (ctrl && now.has(l.id)) { if (now.size > 1) { now.delete(l.id); if (doc.activeId === l.id) doc.activeId = [...now].at(-1); anchor = doc.activeId; } doc.picked = now; return; }
  doc.picked = new Set([...(ctrl ? now : []), l.id]); doc.activeId = l.id;
}
function layerRow(l, depth, canClip) {
  const on = l.id === doc.activeId; const chosen = doc.chosen.includes(l); const folder = l.kind === 'folder'; const row = el('div', { class: 'layer', 'data-id': String(l.id), role: 'option', 'aria-selected': String(chosen) }); row.style.marginLeft = `${depth * 12 + (l.clip && canClip ? 11 : 0)}px`;
  row.classList.toggle('active', on); row.classList.toggle('chosen', chosen); row.classList.toggle('clipped', l.clip && canClip); row.classList.toggle('off', !doc.isVisible(l)); row.classList.toggle('folder', folder);
  const name = el('b', {}, l.name); const text = el('div', { class: 'layer-text' }, name, el('small', {}, `${modeName[l.mode]} · ${Math.round(l.opacity * 100)}%${l.fx ? ' · fx' : ''}${l.lockAlpha ? ' · preserve' : ''}${l.source ? ' · reference' : ''}`));
  const choose = (mask, e = null) => { pickLayer(l, e); doc.onMask = mask && doc.chosen.length === 1; if (l.text) doc.onMask = false; refresh(); if (state.toolId === 'text') buildParams(); };
  row.append(iconButton(l.visible ? 'visibility' : 'visibility_off', l.visible ? 'Hide' : 'Show', () => { doc.setProp(l.id, { visible: !l.visible }); changed(); }));
  if (folder) row.append(iconButton(l.open ? 'expand_more' : 'chevron_right', l.open ? 'Close folder' : 'Open folder', () => toggleFolder(l)), icon(l.collage ? 'content_cut' : 'folder', 'folder-icon'));
  else if (l.adjust) row.append(iconButton('tune', 'Adjustment settings', () => { choose(!!l.mask); openAdjustment(); }));
  else { const t = thumb(l.raster, false, l.beyond); t.classList.toggle('picked', on && !doc.onMask && !!l.mask); t.onclick = (e) => { e.stopPropagation(); choose(false, e); }; row.append(t); if (l.text || l.lines) row.append(icon(l.text ? 'title' : 'line_curve', 'folder-icon')); }
  if (l.mask) { const m = thumb(l.mask, true); m.classList.add('mask'); m.classList.toggle('picked', on && doc.onMask); m.classList.toggle('disabled', !l.maskOn); m.title = 'Click to paint on the mask: black hides, white shows. Shift + click turns it off.'; m.onclick = (e) => { e.stopPropagation(); if (e.ctrlKey || e.metaKey) choose(false, e); else if (e.shiftKey) { doc.setProp(l.id, { maskOn: !l.maskOn }); changed(); } else choose(true); }; row.append(m); }
  row.append(text, iconButton(l.locked ? 'lock' : 'lock_open', l.locked ? 'Unlock' : 'Lock', () => { doc.setProp(l.id, { locked: !l.locked }); changed(); }));
  // Selecting never reorders: that belongs to collage folders only (see tools.js, arrange)
  row.addEventListener('click', (e) => choose(on && doc.onMask, e));
  text.addEventListener('dblclick', (e) => { if (!e.shiftKey && !e.ctrlKey && !e.metaKey) rename(l, name); });
  row.addEventListener('contextmenu', (e) => { e.preventDefault(); if (chosen && doc.chosen.length > 1) { doc.activeId = l.id; refresh(); } else choose(false); openMenu(MENUS.Layer, e.clientX, e.clientY); });
  return row;
}
const layerMarks = ['over-in', 'over-top', 'over-bottom']; const layerOf = (row) => doc.get(+row.dataset.id);
sortable($('layers'), {
  item: '.layer', grip: 'canvas, .folder-icon', name: (row) => { const l = layerOf(row); const n = doc.chosen.includes(l) ? doc.chosenRoots.length : 1; return n > 1 ? `${n} layers` : l?.name || ''; }, start: () => { if (state.action || app.mode || renaming) return false; sorting = true; return true; },
  clear: () => { for (const row of $('layers').children) row.classList.remove(...layerMarks); },
  over(row, e) {
    const l = layerOf(row); const r = row.getBoundingClientRect(); const y = (e.clientY - r.top) / r.height;
    const isFolder = l?.kind === 'folder';
    const into = isFolder && y > 0.3 && y < 0.7;
    row.classList.add(into ? 'over-in' : y < 0.5 ? 'over-top' : 'over-bottom');
  },
  drop(from, row) {
    sorting = false; rows0.clear(); const id = +from.dataset.id; const l = row && layerOf(row); const where = row && layerMarks.find((c) => row.classList.contains(c)); if (!l || !where) { syncLayers(); return; }
    const group = doc.chosen.some((x) => x.id === id) ? doc.chosenRoots.map((x) => x.id) : [id];
    if (group.length > 1) { const sib = doc.children(l.parent); doc.note = 'Move layers'; if (where === 'over-in' ? doc.placeAll(group, l.id, doc.children(l.id).at(-1)?.id || 0) : doc.placeAll(group, l.parent, where === 'over-top' ? l.id : sib[sib.indexOf(l) - 1]?.id || 0)) changed(); else { doc.note = ''; syncLayers(); } return; }
    const rest = doc.children(l.parent).filter((x) => x.id !== id); const i = rest.indexOf(l); doc.note = 'Move layer';
    const ok = where === 'over-in' ? doc.place(id, l.id, doc.children(l.id).filter((x) => x.id !== id).at(-1)?.id || 0) : doc.place(id, l.parent, where === 'over-top' ? l.id : rest[i - 1]?.id || 0); if (ok) changed(); else { doc.note = ''; syncLayers(); }
  }
});
function toggleFolder(l) { doc.layers = doc.layers.map((x) => (x.id === l.id ? { ...x, open: !x.open } : x)); syncLayers(); queueSave(); } // opening isn't worth an undo step
function rename(layer, node, put = (v) => { doc.setProp(layer.id, { name: v }); changed(); }) {
  renaming = true; rows0.delete(layer.id); const i = el('input', { value: layer.name, maxlength: '60', 'aria-label': 'Layer name' }); node.replaceWith(i); i.focus(); i.select();
  const done = (keep) => { if (!renaming) return; renaming = false; const v = i.value.trim(); if (keep && v && v !== layer.name) put(v); else syncLayers(); };
  i.addEventListener('blur', () => done(true)); i.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); });
}
function syncLayerProps() {
  const l = doc.active; const pass = $('mode').querySelector('option[value=pass]'); pass.hidden = pass.disabled = l.kind !== 'folder'; const collage = l.kind === 'folder';
  $('mode').value = l.mode; opacityBar.sync(); $('lockAlpha').checked = l.lockAlpha; $('lockAlpha').disabled = collage; $('clip').checked = l.clip; for (const [id, k] of [['lockPaint', 'lockPaint'], ['lockMove', 'lockMove'], ['setSource', 'source']]) document.querySelector(`.lock-row [data-cmd=${id}]`).setAttribute('aria-pressed', String(!!l[k])); $('collageRow').hidden = !collage; $('isCollage').checked = l.collage;
}
/** After anything that changes the painting. */
function changed({ list = true } = {}) { if (!app.mode && !state.action && doc) doc.note = ''; queueSave(); if (list) refresh(); }
function syncHistory() { if (app.tab?.board) { const s = boardOf()?.state() || {}; $('undo').disabled = !s.undo; $('redo').disabled = !s.redo; return; } syncHistoryPanel(); $('undo').disabled = !doc.undoStack.length; $('redo').disabled = !doc.redoStack.length; }
function viewChanged() { $('zoom').textContent = `${Math.round(view.zoom * 100)}%`; $('angle').textContent = `${Math.round(((view.angle % 360) + 540) % 360 - 180)}°`; $('flip').setAttribute('aria-pressed', view.flip); draw(); }
function refresh() { if (!doc) return; syncBack(); syncLayers(); syncLayerProps(); syncHistory(); setStatus(); $('symBtn').setAttribute('aria-pressed', guides().symmetry.on); $('rulerBtn').setAttribute('aria-pressed', rulerOf(guides()).on); $('app').classList.toggle('on-mask', doc.onMask && !!doc.active?.mask); viewChanged(); }

$('mode').append(new Option('Pass through', 'pass')); for (const m of BLEND_MODES) { if (!m) { $('mode').append(document.createElement('hr')); continue; } $('mode').append(new Option(m[1], m[0])); }
/** Picked entries a setting makes sense for. */
const chosenFor = (key, value) => doc.chosen.filter((l) => !(l.kind === 'folder' ? key === 'lockAlpha' : key === 'mode' && (value ?? $('mode').value) === 'pass')).map((l) => l.id);
const prop = (id, key, read) => $(id).addEventListener('change', () => { doc.note = { mode: 'Blend mode', lockAlpha: 'Preserve opacity', clip: 'Clipping group' }[id] || ''; doc.setProps(key === 'collage' ? [doc.activeId] : chosenFor(key), { [key]: read() }); doc.note = ''; $(id).blur(); changed(); });
prop('mode', 'mode', () => $('mode').value); prop('lockAlpha', 'lockAlpha', () => $('lockAlpha').checked); prop('clip', 'clip', () => $('clip').checked); prop('isCollage', 'collage', () => $('isCollage').checked);
const opacityBar = slider({ label: 'Opacity', min: 0, max: 100, unit: '%', def: 100, get: () => Math.round((doc?.active?.opacity ?? 1) * 100), set: (v) => { doc.note = 'Layer opacity'; doc.setProps(chosenFor('opacity'), { opacity: v / 100 }, `opacity${doc.activeId}`); doc.note = ''; queueSave(); draw(); } }); $('opacity').replaceWith(opacityBar);
opacityBar.addEventListener('change', () => { doc.settle(); refresh(); });

// ---------------------------------------------------------------------------
// Files, clipboard
// ---------------------------------------------------------------------------
const plainName = (f) => (f.name || 'Image').replace(/\.[^.]+$/, '').slice(0, 40);
async function pictureOf(blob, W = 8000, H = 8000) {
  const bmp = await createImageBitmap(blob); const s = Math.min(1, W / bmp.width, H / bmp.height); const w = Math.max(1, Math.round(bmp.width * s)); const h = Math.max(1, Math.round(bmp.height * s));
  const c = new OffscreenCanvas(w, h); const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, w, h); bmp.close(); return { w, h, whole: s === 1, data: g.getImageData(0, 0, w, h).data };
}
async function openFile(file, asLayer = false, handle = null, unsaved = false) {
  try {
    const head = new Uint8Array(await file.slice(0, 32).arrayBuffer()); const stamp = file.lastModified;
    if (handle && (!asLayer || isPsd(head))) for (const t of app.tabs) if (t.handle && await t.handle.isSameEntry(handle).catch(() => false)) { if (t !== app.tab) showTab(t); toast(t.stamp && t.stamp !== stamp ? `"${handle.name}" is already open, and has changed on disk since. Close its tab and open it again to see that version.` : `"${handle.name}" is already open`, 'info'); return; }
    if (isPsd(head)) { openTab({ name: plainName(file), ext: extOf(file.name) || 'psd', document: readPsd(new Uint8Array(await file.arrayBuffer())), handle, stamp }); if (handle) remember(handle); return; }
    if (asLayer) { const { w, h, data } = await pictureOf(file); const layer = doc.makeLayer({ name: plainName(file), ...doc.placed(Math.round((doc.width - w) / 2), Math.round((doc.height - h) / 2), w, h, (r, x, y) => r.putRGBA8(data, w, h, x, y)) }); doc.insert([layer]); changed(); return; }
    const { w, h, data, whole } = await pictureOf(file); const own = whole && w >= 16 && h >= 16 && formatOf(handle?.name) ? handle : null; /* a reduced picture must not replace the original */ openTab({ name: plainName(file), ext: unsaved ? '' : extOf(file.name), handle: own, stamp, unsaved, width: Math.max(16, w), height: Math.max(16, h), prepare: (d) => { d.active.raster.putRGBA8(data, w, h); d.layers[0].name = plainName(file); } }); if (handle) remember(handle);
  } catch (err) { console.error('[Paint] open failed', err); toast(/PSD|8000|PSB/.test(err.message) ? err.message : 'That file could not be opened as an image', 'error'); }
}
async function openFiles(files, asLayer) { for (const f of files) await openFile(f.file || f, asLayer, f.handle || null); }
$('file').addEventListener('change', () => { const f = [...$('file').files]; $('file').value = ''; openFiles(f, false); });
$('layerFile').addEventListener('change', () => { const f = [...$('layerFile').files]; $('layerFile').value = ''; openFiles(f, true); });
const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener('drop', (e) => { if (!hasFiles(e)) return; e.preventDefault(); const asLayer = !e.target.closest?.('.tab-strip'); dropped(e.dataTransfer).then((list) => openFiles(list, asLayer)); }); // on the tabs: a new tab; on the canvas: a layer

function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); }
const fileName = (tab = app.tab) => tab.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'painting';
/** One plain layer can go back to a PNG, JPEG or WebP without losing anything; the rest needs a PSD. */
function fitsPicture(d, type) {
  const [l, more] = d.layers; if (more || d.deep || l.kind !== 'layer' || !l.visible || l.opacity !== 1 || l.mode !== 'normal' || l.mask || l.fx || l.text || l.lines || l.adjust || l.beyond) return false; if (type !== 'image/jpeg') return true;
  for (let y = 0; y < d.height; y += 64) for (let x = 0; x < d.width; x += 64) { const t = l.raster.tiles.get(tileKey(x >> 6, y >> 6)); if (!t) return false; const w = Math.min(64, d.width - x); const h = Math.min(64, d.height - y); for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) if (t[(v * 64 + u) * 4 + 3] < ONE) return false; } return true;
}
function pictureBlob(d, type) {
  const c = new OffscreenCanvas(d.width, d.height); c.getContext('2d').putImageData(new ImageData(d.mergedRGBA8(), d.width, d.height), 0, 0);
  if (type !== 'image/jpeg') return c.convertToBlob({ type, quality: 0.95 });
  // JPEG has no transparency: what is see-through becomes white
  const white = new OffscreenCanvas(d.width, d.height); const g = white.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, d.width, d.height); g.drawImage(c, 0, 0); return white.convertToBlob({ type, quality: 0.95 });
}
/** True when a file of this name keeps everything in the painting. */
const holds = (d, name) => !formatOf(name) || fitsPicture(d, formatOf(name));
const contentsFor = (d, name) => (formatOf(name) ? pictureBlob(d, formatOf(name)) : writePsd(d, { deep: !!d.deep }));
function savedToast(d, name) {
  if (formatOf(name)) { toast(`"${name}" saved`, 'success'); return; }
  const kind = d.deep ? '16-bit PSD saved' : 'PSD saved'; const adj = d.layers.some((l) => l.adjust);
  toast(adj ? `${kind}. Other programs show the adjustment layers as empty: flatten a copy for them.` : d.layers.some((l) => l.text || l.fx || l.lines) ? `${kind}. Text and effects stay editable here; other programs see pixels.` : kind, adj ? 'warn' : 'success');
}
const copyToast = (name) => toast(`"${name}" saved as a flattened copy. Save as PSD to keep the layers.`, 'info');
/** The painting is now what is in the file: its tab takes the file's name and type. */
function finishSave(tab, rev) { tab.saved = rev; syncTabs(); queueSave(tab); return true; }
function nameTab(tab, name) { tab.ext = extOf(name); tab.name = name.slice(0, name.length - (tab.ext ? tab.ext.length + 1 : 0)).slice(0, 40) || tab.name; }
/** Where the browser can't ask for a place, the file is downloaded under this name. */
async function downloadAs(tab, name) {
  const { doc: d } = tab; const { rev } = d; const whole = holds(d, name); const data = await contentsFor(d, name);
  download(data instanceof Blob ? data : new Blob([data], { type: 'image/vnd.adobe.photoshop' }), name);
  if (!whole) { copyToast(name); return false; }
  nameTab(tab, name); savedToast(d, name); return finishSave(tab, rev);
}
/** "Save as" without a file picker: asks for the type; the place is the browser's download folder. */
function askFormat(tab) {
  let ext = TYPES.includes(tab.ext?.toLowerCase()) ? tab.ext.toLowerCase() : 'psd';
  openPanel({ id: 'saveAs', title: 'Save as', rows: [fieldRow({ type: 'choice', label: 'File type', options: [['psd', 'PSD'], ['png', 'PNG'], ['jpg', 'JPEG'], ['webp', 'WebP']] }, () => ext, (v) => { ext = v; }), el('p', { class: 'tip' }, 'The file is downloaded. Only a PSD keeps layers.')], buttons: [['Cancel', closePanel], ['Save', () => { closePanel(); downloadAs(tab, `${fileName(tab)}.${ext}`).catch((err) => { console.error('[Paint] save failed', err); toast('The file could not be saved', 'error'); }); }, 'btn-primary']] });
}
const TYPES = ['psd', 'png', 'jpg', 'jpeg', 'webp'];
/** Saves over the painting's own file. Without one, or with `as`, it asks where and in which type.
 * `only` limits the types. Returns true when everything is saved (a flattened copy is not). */
async function saveFile(as = false, tab = app.tab, only = '') {
  const { doc: d } = tab; if (tab.saving) return false;
  const ext = tab.ext?.toLowerCase(); const usual = !only && TYPES.includes(ext) && holds(d, `x.${ext}`) ? tab.ext : 'psd';
  if (!canSave() && as && !only) { askFormat(tab); return false; }
  tab.saving = true;
  try {
    if (!canSave()) return await downloadAs(tab, `${fileName(tab)}.${usual}`);
    let to = as ? null : tab.handle; if (to && !holds(d, to.name)) { to = null; toast('This painting now has things only a PSD can keep, so it needs a new file', 'info'); }
    if (to) {
      if (!await allowed(to, 'readwrite')) { toast('The browser needs your permission to save over that file', 'warn'); return false; }
      const stamp = await stampOf(to); if (stamp === null) { toast(`"${to.name}" was moved or deleted. Choose where to save it.`, 'warn'); to = null; } else if (tab.stamp && stamp !== tab.stamp && !await ask(`Replace "${to.name}"?`, 'Another program changed this file after you opened or saved it here. Saving replaces that version.', 'Replace')) return false;
    }
    const first = !to; if (first) { to = await pickPlace(`${fileName(tab)}.${usual}`, only); if (!to) return false; }
    const { rev } = d; const whole = holds(d, to.name); await write(to, await contentsFor(d, to.name)); // what is painted meanwhile still counts as unsaved
    remember(to);
    // A picture that can't hold the layers is a copy: the painting stays linked to its own file, and unsaved
    if (!whole) { copyToast(to.name); return false; }
    tab.handle = to; tab.stamp = await stampOf(to).catch(() => 0) || 0; if (first) nameTab(tab, to.name); savedToast(d, to.name); return finishSave(tab, rev);
  } catch (err) { console.error('[Paint] save failed', err); toast('The file could not be saved', 'error'); return false; } finally { tab.saving = false; }
}
/** A copy for printing. The painting itself stays in RGB, and keeps saving to its own file. */
async function saveCmyk() {
  try { const blob = new Blob([writePsd(doc, { deep: !!doc.deep, cmyk: true })], { type: 'image/vnd.adobe.photoshop' }); const name = `${fileName()} CMYK.psd`; if (canSave()) { const to = await pickPlace(name, 'psd'); if (!to) return; await write(to, blob); } else download(blob, name); toast('CMYK copy saved. It has no color profile, so check the colors with your printer.', 'success'); } catch (err) { console.error('[Paint] CMYK failed', err); toast('The CMYK copy could not be saved', 'error'); }
}
async function openPicker() { if (!canOpen()) { $('file').click(); return; } try { for (const { file, handle } of await pickFiles()) await openFile(file, false, handle); } catch (err) { console.error('[Paint] open failed', err); $('file').click(); } }
/** Keeps a copy with its place, and also puts it on the system clipboard. */
function copy(merged) {
  let part; let origin = [0, 0]; // where the canvas starts inside `part`
  if (merged) { const all = new Raster(doc.width, doc.height); all.putRGBA8(doc.mergedRGBA8(), doc.width, doc.height); part = selectedPart(all, doc.selection); } else if (doc.chosen.length > 1) part = selectedPart(doc.bakeTogether(doc.chosenRoots.map((l) => l.id)), doc.selection); else {
    const l = doc.active; if (!l.raster) { toast('Pick a layer, not a folder. Copy merged takes everything.', 'warn'); return false; }
    // Without a selection the whole layer is copied, also what is outside the canvas
    if (!doc.selection && l.beyond) { part = doc.wide(l); origin = doc.margins(part); } else part = selectedPart(l.raster, doc.selection);
  }
  const box = part.bounds(); if (!box) { toast('There is nothing to copy here', 'warn'); return false; }
  state.clipboard = { part, box, origin, width: doc.width, height: doc.height };
  try { navigator.clipboard?.write?.([new ClipboardItem({ 'image/png': toCanvas(part, box).convertToBlob() })])?.catch(() => {}); } catch { /* clipboard not available: the inner copy still works */ }
  return true;
}
function pasteInner() {
  const { part, box, origin, width, height } = state.clipboard; const w = box[2] - box[0]; const h = box[3] - box[1]; const same = doc.width === width && doc.height === height;
  const x = same ? box[0] - origin[0] : Math.round((doc.width - w) / 2); const y = same ? box[1] - origin[1] : Math.round((doc.height - h) / 2);
  const layer = doc.makeLayer({ name: 'Pasted', ...doc.placed(x, y, w, h, (r, X, Y) => { r.paste(X, Y, w, h, part.copy(box[0], box[1], w, h)); r.prune(); }) }); doc.insert([layer]); doc.selection = null; changed();
}
window.addEventListener('blur', () => { if (state.clipboard) state.clipboard.left = true; });
window.addEventListener('paste', (e) => {
  if (e.target.matches?.('input, textarea') || busy() || document.querySelector('dialog[open]')) return;
  const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
  if (state.clipboard && (!state.clipboard.left || !f)) { e.preventDefault(); pasteInner(); } else if (f) { e.preventDefault(); openFile(new File([f], 'Pasted.png', { type: f.type }), true); }
});

function toast(text, kind = 'info') {
  const t = el('div', { class: `toast ${kind}` }, el('span', { class: 'toast-dot' }), el('span', { class: 'toast-msg' }, text)); $('toastStack').append(t); while ($('toastStack').children.length > 4) $('toastStack').firstChild.remove(); setTimeout(() => { t.classList.add('leaving'); setTimeout(() => t.remove(), 220); }, 3200);
}

// ---------------------------------------------------------------------------
// Commands, menus and keys
// ---------------------------------------------------------------------------
const stepSize = (d) => { const o = brushOf() || (canvasTool()?.sized && state.opts[state.toolId]); if (!o) return; const i = d > 0 ? SIZES.findIndex((v) => v > o.size) : SIZES.findLastIndex((v) => v < o.size); if (i < 0) return; if (brushOf()) setBrush({ size: SIZES[i] }); else { o.size = SIZES[i]; buildParams(); draw(); } };
const travel = (fn) => () => { const { width, height } = doc; if (!fn()) return; if (doc.width !== width || doc.height !== height) sized(); if (state.toolId === 'text') buildParams(); changed(); };
const nudge = (x, y) => () => { if (!canEdit({ pixels: false })) return; const l = doc.active; const many = doc.chosen.length > 1 && !doc.onMask; if (l.text && !doc.selection && !many) { import('./text.js').then((t) => { t.moveText(l, x, y); changed(); }); return; } if (many && doc.chosen.some((x) => doc.isLocked(x) || doc.held(x, 'lockMove'))) { toast('One of the picked layers is locked', 'warn'); return; } const r = doc.onMask ? [l.mask] : [...new Set(doc.chosenRoots.flatMap((x) => doc.pixelLayers(x)))].flatMap((k) => (k.mask ? [k.raster, k.mask] : [k.raster])); if (doc.shiftLayer(x, y, r)) changed(); };
const done = (ok, why) => { if (ok) changed(); else if (why) toast(why, 'warn'); };
/** Next entry as the panel shows it, going into open folders. */
const pick = (d) => () => { const ids = [...$('layers').querySelectorAll('.layer')].map((r) => +r.dataset.id); const id = ids[ids.indexOf(doc.activeId) - d]; if (id) { doc.activeId = id; doc.onMask = false; refresh(); } };
const look = (fn) => () => { fn(); viewChanged(); };
const toggle = (key) => () => { doc.setProps(chosenFor(key), { [key]: !doc.active[key] }); changed(); };
const ids = () => doc.chosenRoots.map((l) => l.id);
const order = (dir, far) => () => done(doc.stepAll(ids(), dir, far));
/** Empties every picked layer. */
const clearAll = () => { const list = doc.chosen.flatMap((l) => doc.pixelLayers(l)); if (list.some((l) => doc.isLocked(l) || doc.held(l, 'lockPaint') || l.text || l.lines || l.adjust)) { toast('Some of the picked layers are locked, or are text or linework', 'warn'); return false; } return doc.together(() => { for (const l of new Set(list)) doc.clear(l.raster); }); };
/** Goes back or forward to a point of the history. */
app.jump = (at) => { if (state.action || app.mode) return; travel(() => { let ok = false; while (doc.undoStack.length > at && doc.undo()) ok = true; while (doc.undoStack.length < at && doc.redo()) ok = true; return ok; })(); };
const auto = (color) => () => { if (!canEdit()) return; if (!doc.target.tiles.size) { toast('This layer is empty', 'warn'); return; } doc.beginPixels(); autoTone(doc, doc.target, color); done(doc.endPixels()); };
const needSel = (fn) => () => { if (doc.selection) fn(); else toast('Nothing is selected', 'warn'); };
const flipLayer = (kx, ky) => () => { const m = startTransform('free', { quiet: true }); if (!m) return; m.scale(kx, ky); m.touched = true; m.apply(); };
const turn = (how) => () => { doc.turnCanvas(how); sized(); };
/** The canvas size changed: new sheet, guides stay inside. */
function sized() { view.setDocument(doc); view.fit(); const g = doc.guides; if (g) { g.symmetry.x = clamp(g.symmetry.x, 0, doc.width); g.symmetry.y = clamp(g.symmetry.y, 0, doc.height); } syncTabs(); changed(); }

const commands = {
  newCanvas: () => { $('newDialog').returnValue = ''; listSizes(); showSize(); $('newDialog').showModal(); }, open: openPicker, recent: () => openRecent((file, handle) => openFile(file, false, handle)), openAsLayer: () => $('layerFile').click(),
  fromClipboard: async () => { try { for (const it of await navigator.clipboard.read()) { const t = it.types.find((x) => x.startsWith('image/')); if (t) { await openFile(new File([await it.getType(t)], 'Clipboard.png', { type: t }), false, null, true); return; } } toast('There is no image on the clipboard', 'warn'); } catch { toast('The browser did not allow reading the clipboard', 'warn'); } },
  savePsdCmyk: () => saveCmyk(), savePsd: () => saveFile(), savePsdAs: () => saveFile(true), savePsd16: async () => { const was = doc.deep; const { tab } = app; const before = tab.handle; doc.deep = true; await saveFile(true, tab, 'psd'); if (canSave() && tab.handle === before) tab.doc.deep = was; },
  timelapse: openTimelapse, addRuler: () => { doc.changeRulers((g) => addRuler(g, 'line', doc.width, doc.height)); changed(); openGuides('ruler'); },
  collageBoard: () => { const old = app.tabs.find((t) => t.board); if (old) { showTab(old); return; } const t = { id: 'board', name: 'Collage board', board: true }; app.tabs.push(t); showTab(t); },
  undo: travel(() => doc.undo()), redo: travel(() => doc.redo()), copy: () => copy(false), copyMerged: () => copy(true), cut: () => { if (doc.chosen.length > 1) { if (copy(false)) done(clearAll()); } else if (canEdit() && copy(false)) done(doc.clear()); }, paste: () => { if (state.clipboard) pasteInner(); else toast('Nothing to paste. Use Ctrl + V for images from other programs.', 'warn'); },
  clearLayer: () => { if (deleteSelectedMeasure()) return; if (deletePicked()) return; if (doc.chosen.length > 1) { done(clearAll()); return; } if (doc.active.lines && !doc.onMask) { clearLines(); return; } if (canEdit()) done(doc.clear()); },
  selectionToLayer: needSel(() => { const sel = doc.selection; const l = doc.makeLayer({ name: 'From selection' }); doc.together(() => { doc.insert([l]); doc.selection = sel; doc.fill(state.fg); }); changed(); }), split: openSplit, second: toggleSecond, tablet: openTablet, swapSides, resetPanels: resetDock,
  ...Object.fromEntries(['color', 'tools', 'brush', 'navigator', 'layers'].map((id) => [`card:${id}`, () => toggleCard(id)])), fill: () => { if (!canEdit()) return; done(state.transparent ? doc.clear() : doc.fill(state.fg, { lock: doc.active.lockAlpha && !doc.onMask })); }, transform: () => startTransform('free'), warp: () => startTransform('mesh'),
  addAdjust: openAddAdjustment, editAdjust: openAdjustment, history: () => (panelOpen('history') ? closePanel() : openHistory()), reference: toggleReference, scratch: toggleScratch, paper: openPaper, ...Object.fromEntries(BACKS.map(([type]) => [`back${type[0].toUpperCase()}${type.slice(1)}`, () => { setBack({ type }); saveSettings(); if (type === 'color' || panelOpen('paper')) openPaper(); }])), featherBy: openFeather, autoTone: auto(false), autoColor: auto(true),
  lockPaint: toggle('lockPaint'), lockMove: toggle('lockMove'), setSource: () => { const { active } = doc; doc.change(() => { doc.layers = doc.layers.map((l) => ({ ...l, source: l.id === active.id && !active.source })); }); changed(); },
  straight: () => { state.straight = !state.straight; $('straightBtn').setAttribute('aria-pressed', String(state.straight)); },
  canvasSize: openCanvasSize, imageSize: openImageSize, cropToSelection: needSel(() => { const [x0, y0, x1, y1] = doc.selection.bounds(); if (x1 - x0 < 16 || y1 - y0 < 16) { toast('Select an area of at least 16 × 16 px', 'warn'); return; } doc.together(() => { doc.select(null); doc.resizeCanvas(x1 - x0, y1 - y0, -x0, -y0, { keep: false }); }); sized(); }), turnCw: turn('cw'), turnCcw: turn('ccw'), mirrorCanvas: turn('h'), flipCanvas: turn('v'),
  addLayer: () => { doc.addLayer(); changed(); }, addLinework: () => { doc.addLayer({ name: 'Linework', lines: [] }); changed(); selectTool('linepen'); }, addFolder: () => { if (doc.chosen.length > 1) doc.groupAll(ids()); else doc.addLayer({ kind: 'folder' }); changed(); }, groupLayer: () => { doc.groupAll(ids()); changed(); }, ungroup: () => done(doc.ungroup(), 'Pick a folder first'), duplicateLayer: () => { doc.duplicateLayers(ids()); changed(); }, removeLayer: () => done(doc.removeLayers(ids()), 'A painting needs at least one layer'),
  mergeDown: () => (doc.chosen.length > 1 ? done(doc.mergeAll(ids()), 'One of the picked layers is locked') : done(doc.mergeDown(), 'There is no unlocked paint layer below to merge into')), transferDown: () => done(doc.mergeDown(true), 'There is no unlocked paint layer below to paint into'), mergeVisible: () => { doc.flatten(true); changed(); }, flatten: () => { doc.flatten(false); changed(); },
  addMask: () => done(doc.addMask(), 'This layer already has a mask'), removeMask: () => done(doc.removeMask(false), 'This layer has no mask'), applyMask: () => { if (doc.active.kind === 'folder') { toast('Folder masks stay as they are. Convert the folder to pixels to apply it.', 'warn'); return; } done(doc.removeMask(true), 'This layer has no mask'); }, editMask: () => { if (!doc.active.mask) { toast('This layer has no mask', 'warn'); return; } doc.onMask = !doc.onMask; refresh(); },
  effects: openEffects, rasterize: () => { if (doc.active.adjust) { toast('Merge an adjustment layer down to apply it', 'warn'); return; } doc.rasterize(); changed(); if (state.toolId === 'text') buildParams(); }, lumToOpacity: () => { if (canEdit()) done(doc.luminanceToOpacity()); },
  toggleClip: toggle('clip'), toggleLockAlpha: toggle('lockAlpha'), toggleVisible: toggle('visible'), openFolder: () => { const l = doc.active.kind === 'folder' ? doc.active : doc.get(doc.active.parent); if (l) { toggleFolder(l); if (l.open) { doc.activeId = l.id; refresh(); } } },
  layerUp: order(1), layerDown: order(-1), layerTop: order(1, true), layerBottom: order(-1, true), selectUp: pick(1), selectDown: pick(-1), mirrorLayer: flipLayer(-1, 1), flipLayer: flipLayer(1, -1),
  selectAll: () => done(doc.select(Raster.solid(doc.width, doc.height))), deselect: () => { if (doc.selection) state.lastSelection = doc.selection; done(doc.select(null)); }, reselect: () => { const s = state.lastSelection; if (s && s.width === doc.width && s.height === doc.height) done(doc.select(s.clone())); else toast('There is no earlier selection', 'warn'); }, invertSelection: () => done(doc.select(invert(doc.selection, doc.width, doc.height))), selectLayer: () => { const t = doc.target; if (!t) { toast('Pick a layer, not a folder', 'warn'); return; } done(doc.select(fromOpacity(t))); },
  hideSelection: () => { state.hideSelection = !state.hideSelection; draw(); }, growSelection: needSel(() => done(doc.select(grow(doc.selection, 1)))), shrinkSelection: needSel(() => done(doc.select(grow(doc.selection, -1)))), growBy: openGrow, strokeSelection: openStroke,
  swapColors: () => { const { fg, bg } = state; state.bg = fg; setColor(bg); }, transparent: () => { state.transparent = !state.transparent; syncColor(); }, sizeUp: () => stepSize(1), sizeDown: () => stepSize(-1),
  flipView: look(() => { const c = view.center(); view.around(...c, () => { view.flip = !view.flip; }); }), zoomIn: look(() => view.zoomBy(1.25, state.hover?.x, state.hover?.y)), zoomOut: look(() => view.zoomBy(0.8, state.hover?.x, state.hover?.y)),
  rotateCw: look(() => { view.angle += 15; }), rotateCcw: look(() => { view.angle -= 15; }), resetAngle: look(() => { view.angle = 0; }), resetPosition: look(() => view.resetPosition()), fit: look(() => view.fit()), zoom100: look(() => { view.zoom = 1; }),
  symmetry: () => { if (panelOpen('symmetry')) { guides().symmetry.on = false; closePanel(); queueSave(); refresh(); } else { openGuides('symmetry'); refresh(); } }, ruler: () => { if (panelOpen('ruler')) closePanel(); else openGuides('ruler'); }, toggleRuler: () => { if (!rulerOf(guides()).id) openGuides('ruler'); else { doc.changeRulers((g) => { const r = rulerOf(g); r.on = !r.on; if (r.on) r.visible = true; }); changed(); } }, grid: look(() => { view.grid = view.grid ? 0 : Math.max(8, Math.round(Math.min(doc.width, doc.height) / 12)); }),
  panUp: look(() => view.panBy(0, 60)), panDown: look(() => view.panBy(0, -60)), panLeft: look(() => view.panBy(60, 0)), panRight: look(() => view.panBy(-60, 0)),
  nudgeUp: nudge(0, -1), nudgeDown: nudge(0, 1), nudgeLeft: nudge(-1, 0), nudgeRight: nudge(1, 0), nudgeUp8: nudge(0, -8), nudgeDown8: nudge(0, 8), nudgeLeft8: nudge(-8, 0), nudgeRight8: nudge(8, 0),
  togglePanels: () => { $('app').classList.toggle('panels-hidden'); layout(); viewChanged(); }, fullscreen: () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().then(() => navigator.keyboard?.lock?.()).catch(() => toast('Full screen is not available here', 'warn')); },
  nextTab: () => { const t = app.tabs; showTab(t[(t.indexOf(app.tab) + 1) % t.length]); }, prevTab: () => { const t = app.tabs; showTab(t[(t.indexOf(app.tab) + t.length - 1) % t.length]); }, closeTab: () => closeTab(), shortcuts: openShortcuts, palette: openPalette
};
for (let i = 0; i < 10; i++) commands[`density${i}`] = () => setBrush({ density: i ? i * 10 : 100 });
for (const [id, f] of Object.entries(FILTERS)) { registerCommand(`filter:${id}`, f.name, 'Filter', keysFor(`filter:${id}`)); commands[`filter:${id}`] = () => openFilter(id); }

registerCommand('addLinework', 'New linework layer', 'Layer');
const ALWAYS = new Set(['zoomIn', 'zoomOut', 'zoom100', 'fit', 'rotateCw', 'rotateCcw', 'resetAngle', 'resetPosition', 'flipView', 'panUp', 'panDown', 'panLeft', 'panRight', 'togglePanels', 'fullscreen', 'shortcuts', 'hideSelection', 'grid', 'reference', 'second', 'tablet', 'swapSides', 'resetPanels', 'card:color', 'card:tools', 'card:brush', 'card:navigator', 'card:layers']);
const TABS = new Set(['newCanvas', 'open', 'nextTab', 'prevTab', 'closeTab', 'collageBoard', 'shortcuts', 'palette', 'fullscreen', 'fromClipboard']);
/** The collage board's own undo. The buttons and keys here act on whichever tab is in front. */
const boardOf = () => { try { return app.tab?.frame?.contentWindow?.nxEyeBoard || null; } catch { return null; } };
app.boardChanged = () => { if (app.tab?.board) syncHistory(); };
/** A key pressed inside the board that belongs to the window. True when it was used. */
app.boardKey = (e) => { const id = commandFor(comboOf(e)); if (!id || !TABS.has(id)) return false; run(id); return true; };
function run(id) {
  if (isLost()) endLost(); if (state.action) return; closeMenus();
  if (app.tab?.board && (id === 'undo' || id === 'redo')) { boardOf()?.[id](); syncHistory(); return; }
  if (app.tab?.board && !TABS.has(id)) { toast('Go to a painting tab first', 'warn'); return; }
  if (app.mode && !ALWAYS.has(id) && !id.startsWith('tool:')) { if (id === 'undo') { app.mode.cancel(); return; } toast('Apply (Enter) or cancel (Esc) first', 'warn'); return; }
  if (id.startsWith('tool:')) { selectTool(id.slice(5)); return; }
  if (doc) doc.note = COMMANDS[id]?.[0].replace('…', '') || ''; commands[id]?.(); if (doc && !app.mode) doc.note = '';
}
document.querySelectorAll('[data-cmd]').forEach((b) => b.addEventListener('click', () => run(b.dataset.cmd)));

const byGroup = (g) => Object.keys(FILTERS).filter((id) => FILTERS[id].group === g).map((id) => `filter:${id}`);
const MENUS = {
  File: ['newCanvas', 'open', 'recent', 'openAsLayer', 'fromClipboard', '', 'savePsd', 'savePsdAs', 'savePsd16', 'savePsdCmyk', 'timelapse', '', 'collageBoard', '', 'closeTab'],
  Edit: ['undo', 'redo', '', 'cut', 'copy', 'copyMerged', 'paste', '', 'fill', 'clearLayer', 'strokeSelection', '', 'transform', 'warp'],
  Canvas: ['canvasSize', 'imageSize', 'tool:crop', 'cropToSelection', 'paper', '', 'turnCw', 'turnCcw', 'mirrorCanvas', 'flipCanvas'],
  Layer: ['addLayer', 'addLinework', 'addFolder', 'addRuler', 'groupLayer', 'ungroup', 'duplicateLayer', 'removeLayer', '', 'transferDown', 'mergeDown', 'mergeVisible', 'flatten', '', 'addAdjust', 'editAdjust', '', 'addMask', 'editMask', 'applyMask', 'removeMask', '', 'effects', 'rasterize', 'lumToOpacity', 'selectLayer', '', 'mirrorLayer', 'flipLayer'],
  Select: ['selectAll', 'deselect', 'reselect', 'invertSelection', 'selectLayer', '', 'growSelection', 'shrinkSelection', 'growBy', 'featherBy', '', 'selectionToLayer', 'hideSelection', 'strokeSelection'],
  Filter: ['autoTone', 'autoColor', 'split', '', ...byGroup('Color'), '', ...byGroup('Blur'), ...byGroup('Detail'), '', ...byGroup('Stylize')],
  View: ['zoomIn', 'zoomOut', 'zoom100', 'fit', '', 'rotateCcw', 'rotateCw', 'resetAngle', 'flipView', '', 'symmetry', 'ruler', 'toggleRuler', 'grid'],
  Window: ['history', 'timelapse', 'reference', 'scratch', 'second', '', 'card:color', 'card:tools', 'card:brush', 'card:navigator', 'card:layers', 'swapSides', 'resetPanels', '', 'togglePanels', 'fullscreen', 'nextTab', 'prevTab', '', 'palette', 'shortcuts', 'tablet']
};
let menuOpen = '';
function closeMenus() { menuOpen = ''; $('menu').hidden = true; document.querySelectorAll('.menu-btn').forEach((b) => b.setAttribute('aria-expanded', 'false')); }
function openMenu(items, x, y) {
  const m = $('menu'); m.replaceChildren(...items.map((id) => (id ? el('button', { type: 'button', role: 'menuitem', 'data-id': id, onclick: () => run(id) }, el('span', {}, COMMANDS[id][0]), el('kbd', {}, keysFor(id)[0] ? pretty(keysFor(id)[0]) : '')) : el('hr')))); m.hidden = false;
  m.style.left = `${Math.min(x, innerWidth - m.offsetWidth - 8)}px`; m.style.top = `${Math.max(8, Math.min(y, innerHeight - m.offsetHeight - 8))}px`;
}
function buildMenus() {
  $('menus').replaceChildren(...Object.keys(MENUS).map((name) => { const b = el('button', { type: 'button', class: 'menu-btn', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, name); const show = () => { closeMenus(); menuOpen = name; b.setAttribute('aria-expanded', 'true'); const r = b.getBoundingClientRect(); openMenu(MENUS[name], r.left, r.bottom + 4); }; b.addEventListener('click', () => (menuOpen === name ? closeMenus() : show())); b.addEventListener('pointerenter', () => { if (menuOpen && menuOpen !== name) show(); }); return b; }));
}
window.addEventListener('pointerdown', (e) => { if (!$('menu').hidden && !e.target.closest('#menu, .menu-btn')) closeMenus(); }, true);
$('menu').addEventListener('keydown', (e) => { const list = [...$('menu').querySelectorAll('button')]; const i = list.indexOf(document.activeElement); if (e.key === 'ArrowDown') list[(i + 1) % list.length].focus(); else if (e.key === 'ArrowUp') list[(i + list.length - 1) % list.length].focus(); else return; e.preventDefault(); e.stopPropagation(); });

window.addEventListener('keydown', (e) => {
  if (e.target.matches?.('input:not([type=range]):not([type=checkbox]):not([type=color]), textarea, select') || document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape') { if (!$('menu').hidden) closeMenus(); else if (state.action) { const a = state.action; endAction({ pointerId: a.id }, true); } else if (app.mode) app.mode.cancel(); else if (state.path) { state.path = null; draw(); } else if (panelOpen()) closePanel(); return; }
  if (e.key === 'Enter' && !e.target.closest?.('button, a, .tab')) { if (app.mode) { app.mode.apply(); e.preventDefault(); return; } if (state.path) { state.path.close(); return; } }
  if (e.code === 'Space') { if (e.target.closest?.('button, a')) e.target.blur(); e.preventDefault(); state.space = true; draw(); return; }
  if (e.key === 'Alt') { e.preventDefault(); state.alt = true; draw(); return; }
  const combo = comboOf(e); if (e.target.matches?.('input[type=range]') && /^arrow/.test(combo)) return;
  const id = commandFor(combo); if (!id) return;
  if (HOLDS[id]) { e.preventDefault(); if (!e.repeat && !state.action) { state.hold = { code: e.code, what: HOLDS[id] }; draw(); } return; }
  if (id.startsWith('tool:') && !e.repeat && !state.action && !app.mode) state.spring = { code: e.code, from: state.spring && !state.spring.used ? state.spring.from : state.toolId, used: false };
  if (id === 'paste') return; // the browser's paste event brings the clipboard with it
  e.preventDefault(); if (state.action || (e.repeat && !/^(pan|nudge|zoom|size|rotate|undo|redo)/.test(id))) return; // never change things in the middle of a stroke
  if (e.ctrlKey || e.altKey) state.comboAt = performance.now();
  run(id);
});
const letGo = () => { state.hold = null; draw(); };
window.addEventListener('keyup', (e) => {
  if (state.hold?.code === e.code) letGo();
  if (state.spring?.code === e.code) { if (state.action) state.spring.over = true; else springBack(); }
  if (e.code === 'Space') { state.space = false; draw(); } if (e.key === 'Alt') { e.preventDefault(); state.alt = false; draw(); } });
window.addEventListener('blur', () => { state.spring = null; state.space = state.alt = false; letGo(); });

// --- New canvas ---
const UNIT = { px: 1, mm: 1 / 25.4, cm: 1 / 2.54, in: 1 }; // inches per unit, except px
const newSize = () => { const u = $('newUnit').value; const k = u === 'px' ? 1 : UNIT[u] * (+$('newDpi').value || 300); return [Math.round(+$('newW').value * k), Math.round(+$('newH').value * k)]; }; const okSize = ([w, h]) => w >= 16 && h >= 16 && w <= 8000 && h <= 8000;
const showSize = () => { const s = newSize(); const u = $('newUnit').value; $('newDpiRow').hidden = u === 'px'; $('newInfo').textContent = !okSize(s) ? 'Use a size from 16 to 8000 px on each side' : u === 'px' ? '' : `${s[0]} × ${s[1]} px`; const key = `${s.join('x')}`; $('newForget').hidden = !state.sizes.some((q) => `${q.w}x${q.h}` === key); $('newKeep').disabled = !okSize(s) || [...$('newPreset').options].some((o) => o.value === key); };
function listSizes() { $('newPreset').querySelector('optgroup')?.remove(); if (state.sizes.length) { const g = el('optgroup', { label: 'Yours' }); g.append(...state.sizes.map((q) => new Option(`${q.w} × ${q.h}`, `${q.w}x${q.h}`))); $('newPreset').prepend(g); } }
$('newPreset').addEventListener('change', () => { const m = /^(\d+)x(\d+)$/.exec($('newPreset').value); if (m) { $('newUnit').value = unitWas = 'px'; $('newW').value = m[1]; $('newH').value = m[2]; } showSize(); });
let unitWas = 'px'; $('newUnit').addEventListener('change', () => { const u = $('newUnit').value; const per = (x) => (x === 'px' ? 1 : UNIT[x] * (+$('newDpi').value || 300)); for (const id of ['newW', 'newH']) $(id).value = String(+(+$(id).value * per(unitWas) / per(u)).toFixed(u === 'px' ? 0 : 2)); unitWas = u; showSize(); });
for (const id of ['newW', 'newH', 'newDpi']) $(id).addEventListener('input', () => { if (id !== 'newDpi') $('newPreset').value = ''; showSize(); });
$('newKeep').addEventListener('click', () => { const [w, h] = newSize(); state.sizes.unshift({ w, h }); state.sizes.length = Math.min(20, state.sizes.length); listSizes(); $('newPreset').value = `${w}x${h}`; saveSettings(); showSize(); }); $('newForget').addEventListener('click', () => { const [w, h] = newSize(); state.sizes = state.sizes.filter((q) => q.w !== w || q.h !== h); listSizes(); saveSettings(); showSize(); });
$('newDialog').addEventListener('close', () => {
  if ($('newDialog').returnValue !== 'ok') return; const [w, h] = newSize(); if (!okSize([w, h])) { toast('Use a size from 16 to 8000 px on each side', 'warn'); return; } const kind = $('newKind').value;
  openTab({ name: $('newName').value.trim() || (kind === 'collage' ? 'Collage' : 'Untitled'), width: w, height: h, prepare: (d) => { if (kind === 'collage') { d.layers[0].name = 'Paper'; d.fill([0.98, 0.97, 0.94]); const f = collageFolder(d); d.activeId = f.id; } if (kind === 'paint') whitePaper(d); else ready(d); } }); if (kind === 'collage') selectTool('arrange');
});

const stabilizerBar = slider({ label: 'Stabilizer', min: 0, max: STABILIZER_LEVELS.length - 1, def: STABILIZER_DEFAULT, title: 'Smooths the stroke. S levels are much stronger.', show: (v) => STABILIZER_LEVELS[v], get: () => state.stabilizer, set: (v) => { state.stabilizer = v; saveSettings(); } }); $('stabilizer').replaceWith(stabilizerBar);

const THEME_KEY = 'nx-eye.settings.v2'; // shared with the collage board
function syncTheme() { const dark = document.documentElement.dataset.theme !== 'light'; $('themeIcon').textContent = dark ? 'light_mode' : 'dark_mode'; view.surround = getComputedStyle(document.documentElement).getPropertyValue('--bg-base').trim(); draw(); }
$('theme').addEventListener('click', () => { const theme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'; document.documentElement.dataset.theme = theme; try { localStorage.setItem(THEME_KEY, JSON.stringify({ ...JSON.parse(localStorage.getItem(THEME_KEY) || '{}'), theme })); } catch { /* storage unavailable */ } for (const t of app.tabs) if (t.frame?.contentDocument) t.frame.contentDocument.documentElement.dataset.theme = theme; syncTheme(); });

function layout() {
  view.resize(); const hidden = $('app').classList.contains('panels-hidden'); const side = (id) => (hidden || !$(id).offsetWidth ? 8 : $(id).offsetWidth + 16); view.insets = { left: side('left'), right: side('right'), top: 92, bottom: 8 };
  $('app').style.setProperty('--dl', `${view.insets.left}px`); $('app').style.setProperty('--dr', `${view.insets.right}px`); draw();
}
window.addEventListener('resize', layout);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
window.addEventListener('pagehide', flush);
window.addEventListener('message', (e) => { if (e.origin === location.origin && e.data?.type === 'collage-pieces' && app.tabs.some((t) => t.frame?.contentWindow === e.source)) { receiveBoard(e.data); toast('Every cutout is now a layer. Use Arrange to move them.', 'success'); selectTool('arrange'); } });

Object.assign(app, { syncBack, draw, refresh, changed, toast, run, setColor, syncTools, openTab, sized, download, fileName, ask });

async function start() {
  for (const t of [...CANVAS_TOOLS, ...TOOLS]) registerCommand(`tool:${t.id}`, t.name, 'Tools', t.key ? [t.key] : []);
  loadSettings(); for (const t of state.tools) if (t.custom) registerCommand(`tool:${t.id}`, t.name, 'Tools');
  initDock(() => { layout(); nearSize = null; if (doc) { viewChanged(); syncParams(); } });
  state.hsv = toHsv(state.fg); warmUp(); stabilizerBar.sync(); initShortcuts(); initPanel(); buildMenus();
  document.querySelectorAll('[data-cmd][title]').forEach((b) => { b.title += hint(b.dataset.cmd); });
  let extra = []; try { const all = await loadAssets(); loadRecent(all); extra = all.filter((a) => ['reference', 'scratch', 'recent'].includes(a.type)); for (const a of all) if (!extra.includes(a)) { if (a.type === 'blot' && !a.dark) a.data = a.data.map((v) => 255 - v); /* kept before 2.10, when light pushed the edge out */ registerAsset(a.type, a.id, a.name, a.size, a.data); } } catch (err) { console.error('[Paint] could not read your shapes', err); }
  buildSizes(); syncColor(); syncRecent(); layout(); syncTheme();
  let s = { tabs: [] }; try { s = await loadSession(); if (s.lost) toast(`${s.lost} saved painting${s.lost > 1 ? 's' : ''} could not be read`, 'error'); } catch (err) { console.error('[Paint] could not read the saved paintings', err); toast(err.message?.startsWith('Close') ? err.message : 'The saved paintings could not be read', 'error'); }
  app.tabs = s.tabs.map((t) => ({ ...t, place: null }));
  if (app.tabs.length) { showTab(app.tabs.find((t) => t.id === s.active) || app.tabs[0]); if (!s.active) app.tabs.forEach(queueSave); } else openTab({ name: 'Untitled', width: 1800, height: 1800, prepare: whitePaper });
  restoreWindows(extra);
  window.launchQueue?.setConsumer(async (p) => { if (p.files?.length) for (const h of p.files) await openFile(await h.getFile(), false, h); });
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }).catch(() => {});
  window.nxEye = { get doc() { return doc; }, app, view, state, flush, commands, run, whyNot }; // for tests and the console
}
start();
export { resize };
