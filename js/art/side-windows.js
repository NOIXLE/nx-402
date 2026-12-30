/* Small windows that stay open while you paint: the reference picture and the scratch pad. */
import { app, $, el, icon, clamp, Raster } from './app.js';
import { Stroke } from './brush.js';
import { isRetouch } from './retouch.js';
import { saveAsset } from './store.js';
import { follow } from './pen-ui.js';

const PLACES = 'nx-402.windows.v1'; let places = {}; try { places = JSON.parse(localStorage.getItem(PLACES) || '{}') || {}; } catch { places = {}; }
const remember = () => { try { localStorage.setItem(PLACES, JSON.stringify(places)); } catch { /* storage unavailable */ } };

/** A window you can drag by its head and resize by its corner. */
function makeWindow(id, title, buttons, body, size) {
  const head = el('header', {}, el('b', {}, title), ...buttons.map(([name, label, fn]) => el('button', { type: 'button', title: label, 'aria-label': label, 'data-act': name, onclick: fn }, icon(name))), el('button', { type: 'button', title: 'Close', 'aria-label': `Close ${title}`, onclick: () => show(false) }, icon('close')));
  const win = el('div', { class: 'side-win halftone-panel', id, role: 'dialog', 'aria-label': title }, head, body); win.hidden = true; $('app').append(win); const at = { ...size, ...places[id] };
  if (!places[id]) { const { left, right } = app.view.insets; at.x = clamp(at.x, left + 8, Math.max(left + 8, innerWidth - right - at.w - 8)); }
  const grip = el('div', { class: 'win-grip', 'data-drag': '', title: 'Drag to change the size' }); win.append(grip); grip.addEventListener('pointerdown', (e) => { if (e.button) return; e.preventDefault(); const w = win.offsetWidth; const h = win.offsetHeight; follow(e, { slop: 2, move(ev) { win.style.width = `${w + ev.clientX - e.clientX}px`; win.style.height = `${h + ev.clientY - e.clientY}px`; }, end: () => {} }); });
  const put = () => { win.style.left = `${clamp(at.x, 0, innerWidth - 80)}px`; win.style.top = `${clamp(at.y, 0, innerHeight - 40)}px`; win.style.width = `${at.w}px`; win.style.height = `${at.h}px`; };
  const save = () => { places[id] = { ...at, open: !win.hidden }; remember(); };
  head.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) return; const dx = e.clientX - at.x; const dy = e.clientY - at.y; head.setPointerCapture(e.pointerId); head.onpointermove = (ev) => { at.x = ev.clientX - dx; at.y = ev.clientY - dy; put(); }; head.onpointerup = () => { head.onpointermove = null; save(); }; });
  new ResizeObserver(() => { if (win.hidden || !win.offsetWidth) return; at.w = win.offsetWidth; at.h = win.offsetHeight; win.dispatchEvent(new Event('sized')); save(); }).observe(win);
  function show(on = win.hidden) { win.hidden = !on; if (on) { put(); win.dispatchEvent(new Event('sized')); } save(); }
  return { win, show, wasOpen: !!places[id]?.open };
}

// --- Reference picture -------------------------------------------------------------------
let ref = null;
function reference() {
  if (ref) return ref; const c = el('canvas', { 'aria-label': 'Reference picture', title: 'Click takes a color. Drag moves it, the wheel zooms.' }); const input = el('input', { type: 'file', accept: 'image/*' }); input.hidden = true; const hint = el('p', { class: 'tip' }, 'Drop a picture here, or open one.');
  let img = null; let x = 0; let y = 0; let zoom = 1; let flip = false; let gray = false;
  const draw = () => { const k = devicePixelRatio || 1; c.width = c.clientWidth * k; c.height = c.clientHeight * k; const g = c.getContext('2d', { willReadFrequently: true }); if (!img || !c.width) return; g.filter = gray ? 'grayscale(1)' : 'none'; g.setTransform(k * zoom * (flip ? -1 : 1), 0, 0, k * zoom, c.width / 2 + x * k, c.height / 2 + y * k); g.imageSmoothingQuality = 'high'; g.drawImage(img, -img.width / 2, -img.height / 2); };
  const fit = () => { if (!img) return; zoom = Math.min(c.clientWidth / img.width, c.clientHeight / img.height) || 1; x = y = 0; draw(); };
  const load = async (blob, keep = true) => { try { img = await createImageBitmap(blob); hint.hidden = true; fit(); if (keep) await saveAsset({ id: 'reference', type: 'reference', blob }); } catch (err) { console.error('[Paint] reference failed', err); app.toast('That picture could not be opened', 'error'); } };
  const w = makeWindow('refWin', 'Reference', [['file_open', 'Open a picture', () => input.click()], ['flip', 'Mirror', () => { flip = !flip; draw(); }], ['contrast', 'See only light and dark', () => { gray = !gray; draw(); }], ['fit_screen', 'Fit', fit]], el('div', { class: 'win-body' }, c, hint, input), { x: Math.round(innerWidth / 2) - 160, y: 130, w: 320, h: 280 });
  input.addEventListener('change', () => { if (input.files[0]) load(input.files[0]); input.value = ''; });
  w.win.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); }); w.win.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); const f = [...e.dataTransfer.files].find((q) => q.type.startsWith('image/')); if (f) load(f); });
  let first = true; w.win.addEventListener('sized', () => { if (first) { first = false; fit(); } else draw(); });
  c.addEventListener('wheel', (e) => { e.preventDefault(); const r = c.getBoundingClientRect(); const px = e.clientX - r.left - r.width / 2; const py = e.clientY - r.top - r.height / 2; const k = clamp(zoom * Math.exp(-e.deltaY * 0.0016), 0.02, 30) / zoom; x = px - (px - x) * k; y = py - (py - y) * k; zoom *= k; draw(); }, { passive: false });
  c.addEventListener('pointerdown', (e) => {
    c.setPointerCapture(e.pointerId); const from = [e.clientX, e.clientY, x, y]; let moved = false;
    c.onpointermove = (ev) => { const dx = ev.clientX - from[0]; const dy = ev.clientY - from[1]; if (!moved && Math.hypot(dx, dy) < 5) return; moved = true; x = from[2] + dx; y = from[3] + dy; draw(); };
    c.onpointerup = (ev) => { c.onpointermove = c.onpointerup = null; if (moved || !img) return; const r = c.getBoundingClientRect(); const k = c.width / r.width; const d = c.getContext('2d').getImageData((ev.clientX - r.left) * k, (ev.clientY - r.top) * k, 1, 1).data; if (d[3]) app.setColor([d[0] / 255, d[1] / 255, d[2] / 255]); };
  });
  c.addEventListener('contextmenu', (e) => e.preventDefault()); ref = { ...w, load }; return ref;
}

// --- Scratch pad ---------------------------------------------------------------------------
let pad = null; const PW = 640; const PH = 420;
function scratch() {
  if (pad) return pad; const c = el('canvas', { width: PW, height: PH, 'aria-label': 'Scratch pad', title: 'Paint with the brush in use. Right click or Alt + click takes a color.' }); const r = new Raster(PW, PH); const g = c.getContext('2d'); let s = null; let timer = 0;
  const show = ([x0, y0, x1, y1] = [0, 0, PW, PH]) => { x0 = clamp(Math.floor(x0), 0, PW); y0 = clamp(Math.floor(y0), 0, PH); x1 = clamp(Math.ceil(x1), 0, PW); y1 = clamp(Math.ceil(y1), 0, PH); if (x1 > x0 && y1 > y0) g.putImageData(new ImageData(r.toRGBA8(x0, y0, x1 - x0, y1 - y0), x1 - x0, y1 - y0), x0, y0); };
  const save = () => { clearTimeout(timer); timer = setTimeout(() => saveAsset({ id: 'scratch', type: 'scratch', data: r.toRGBA8(0, 0, PW, PH) }).catch((err) => console.error('[Paint] scratch pad not saved', err)), 800); };
  const at = (e) => { const b = c.getBoundingClientRect(); return [(e.clientX - b.left) * PW / b.width, (e.clientY - b.top) * PH / b.height]; };
  const w = makeWindow('padWin', 'Scratch pad', [['delete', 'Clear the pad', () => { r.tiles.clear(); r.version++; show(); save(); }]], el('div', { class: 'win-body' }, c), { x: 280, y: Math.max(130, innerHeight - 330), w: 340, h: 260 });
  const pick = (e) => { const p = r.pixel(...at(e).map(Math.floor)); if (p[3] > 300) app.setColor([p[0] / p[3], p[1] / p[3], p[2] / p[3]]); };
  c.addEventListener('pointerdown', (e) => {
    e.preventDefault(); c.setPointerCapture(e.pointerId); if (e.button === 2 || e.altKey) { pick(e); c.onpointermove = pick; return; } const t = app.state.tools.find((q) => q.id === app.state.toolId); if (!t || t.brush.kind === 'liquify' || isRetouch(t.brush)) { app.toast('Pick a painting brush to use the pad', 'warn'); return; }
    s = new Stroke(r, t.brush, app.state.fg, { second: app.state.bg, transparent: app.state.transparent }); const go = (ev) => { for (const q of ev.getCoalescedEvents?.().length ? ev.getCoalescedEvents() : [ev]) { const b = s.to(...at(q), q.pointerType === 'pen' ? q.pressure : 1); if (b) show(b); } }; go(e); c.onpointermove = go;
  });
  c.addEventListener('pointerup', () => { c.onpointermove = null; if (s) { s = null; r.prune(); save(); } }); c.addEventListener('contextmenu', (e) => e.preventDefault());
  pad = { ...w, load: (data) => { r.putRGBA8(data, PW, PH); show(); } }; return pad;
}

// --- Second view -------------------------------------------------------------------------------
let second = null; let secondDue = false;
/** The same painting from closer, further or mirrored. It follows every stroke, and you can paint in it too. */
function secondView() {
  if (second) return second; const c = el('canvas', { 'aria-label': 'Second view', title: 'Paint here with the brush in use. Right click takes a color, the wheel zooms.' }); let paint = true; const g = c.getContext('2d'); let own = null; let flip = false; let of = null;
  const fit = () => { own = null; draw(); }; const place = () => own || { x: app.doc.width / 2, y: app.doc.height / 2, z: Math.min(c.clientWidth / app.doc.width, c.clientHeight / app.doc.height) * 0.96 };
  const draw = () => {
    if (!app.doc || !c.clientWidth) return; if (of !== app.doc) { of = app.doc; own = null; } const k = devicePixelRatio || 1; const W = Math.round(c.clientWidth * k); const H = Math.round(c.clientHeight * k); if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } const p = place();
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H); g.setTransform(k * p.z * (flip ? -1 : 1), 0, 0, k * p.z, W / 2 - k * p.z * p.x * (flip ? -1 : 1), H / 2 - k * p.z * p.y); app.view.paper(g, 1 / p.z); g.imageSmoothingEnabled = p.z * k < 2; g.drawImage(app.view.source, 0, 0, app.doc.width, app.doc.height);
  };
  const zoom = (f) => { const p = place(); own = { ...p, z: clamp(p.z * f, 0.02, 32) }; draw(); };
  const w = makeWindow('viewWin', 'Second view', [['zoom_in', 'Closer', () => zoom(1.4)], ['remove', 'Further', () => zoom(1 / 1.4)], ['flip', 'Mirror', () => { flip = !flip; draw(); }], ['fit_screen', 'Fit', fit], ['pan_tool', 'Drag to move instead of painting', () => { paint = !paint; const b = w.win.querySelector('[data-act=pan_tool]'); b.setAttribute('aria-pressed', String(!paint)); c.classList.toggle('grab', !paint); }]], el('div', { class: 'win-body' }, c), { x: Math.max(300, innerWidth - 640), y: 130, w: 320, h: 300 });
  c.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(-e.deltaY * 0.0016)); }, { passive: false }); c.addEventListener('dblclick', () => { if (!paint) fit(); });
  /** Event → canvas px, with this window's own zoom and mirror */
  const at = (e) => { const r = c.getBoundingClientRect(); const p = place(); return [p.x + (e.clientX - r.left - r.width / 2) / p.z * (flip ? -1 : 1), p.y + (e.clientY - r.top - r.height / 2) / p.z]; };
  c.addEventListener('pointerdown', (e) => {
    c.setPointerCapture(e.pointerId); const own2 = paint && e.pointerType !== 'touch' && e.button !== 1 && !app.state.space;
    if (own2 && (e.button === 2 || e.altKey)) { const pick = (ev) => { const q = app.doc.colorAt(...at(ev)); if (q) app.setColor(q.slice(0, 3)); }; pick(e); c.onpointermove = pick; c.onpointerup = c.onpointercancel = () => { c.onpointermove = null; }; return; }
    if (own2 && app.paint.brush()) { e.preventDefault(); if (!own) own = place(); if (!app.paint.start(e, at, { flip, angle: 0 })) { c.onpointermove = null; return; } c.onpointermove = (ev) => app.paint.move(ev); c.onpointerup = (ev) => { c.onpointermove = null; app.paint.end(ev); }; c.onpointercancel = (ev) => { c.onpointermove = null; app.paint.end(ev, true); }; return; }
    const from = place(); const { clientX: x, clientY: y } = e; c.onpointermove = (ev) => { if (!own && Math.hypot(ev.clientX - x, ev.clientY - y) < 4) return; own = { ...from, x: from.x - (ev.clientX - x) / from.z * (flip ? -1 : 1), y: from.y - (ev.clientY - y) / from.z }; draw(); }; c.onpointerup = c.onpointercancel = () => { c.onpointermove = null; };
  });
  c.addEventListener('contextmenu', (e) => e.preventDefault()); w.win.addEventListener('sized', draw); second = { ...w, draw }; return second;
}
export const toggleSecond = () => secondView().show();
/** After the main view was drawn. At most every other frame, so painting keeps its speed. */
export function drawSecond() { if (!second || second.win.hidden || secondDue) return; secondDue = true; requestAnimationFrame(() => { secondDue = false; second.draw(); }); }

export const toggleReference = () => reference().show();
export const toggleScratch = () => scratch().show();
/** Brings back what was open. `saved`: rows of the asset store that belong here. */
export function restoreWindows(saved) {
  for (const a of saved) { if (a.type === 'reference' && a.blob) reference().load(a.blob, false); if (a.type === 'scratch' && a.data?.length === PW * PH * 4) scratch().load(a.data); }
  if (places.refWin?.open) reference().show(true); if (places.padWin?.open) scratch().show(true); if (places.viewWin?.open) secondView().show(true);
}
