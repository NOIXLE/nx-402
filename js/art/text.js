/* Text layers: the words stay editable until the layer is converted to pixels. */
import { app, el, hex, fromHex, Raster, clamp } from './app.js';
import { movedText } from './document.js';

const FONTS = ['Google Sans', 'Arial', 'Verdana', 'Trebuchet MS', 'Georgia', 'Times New Roman', 'Courier New', 'Impact', 'Comic Sans MS', 'Segoe UI', 'Segoe Script', 'DejaVu Sans', 'Liberation Serif', 'Ubuntu'];
let fonts = null;
/** Installed fonts from the usual list, or every font if the browser allows it. */
async function allFonts(ask) {
  if (ask && 'queryLocalFonts' in window) { try { fonts = [...new Set((await window.queryLocalFonts()).map((f) => f.family))].sort(); return fonts; } catch { /* not allowed: use the short list */ } }
  if (!fonts) { const g = new OffscreenCanvas(8, 8).getContext('2d'); const w = (f) => { g.font = `40px ${f}`; return g.measureText('mmmWWli10').width; }; const plain = [w('monospace'), w('serif')]; fonts = FONTS.filter((f, i) => !i || w(`"${f}", monospace`) !== plain[0] || w(`"${f}", serif`) !== plain[1]); }
  return fonts;
}

/** Columns from right to left, one letter under the other. */
function drawVertical(t, width, height) {
  const r = new Raster(width, height); const font = `${t.italic ? 'italic ' : ''}${t.bold ? 700 : 400} ${t.size}px "${t.font}", sans-serif`; const lines = t.content.split('\n').map((l) => [...l]); const col = t.size * t.line / 100; const row = t.size * 1.08 + t.spacing; const tall = Math.max(1, ...lines.map((l) => l.length)) * row; const pad = Math.ceil(t.size * 0.6) + 4;
  const x0 = clamp(Math.floor(t.x - pad), 0, width); const y0 = clamp(Math.floor(t.y - pad), 0, height); const x1 = clamp(Math.ceil(t.x + col * lines.length + pad), 0, width); const y1 = clamp(Math.ceil(t.y + tall + pad), 0, height); if (x1 <= x0 || y1 <= y0) return r;
  const c = new OffscreenCanvas(x1 - x0, y1 - y0); const g = c.getContext('2d', { willReadFrequently: true }); g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = hex(t.color);
  lines.forEach((l, i) => { const x = t.x - x0 + col * (lines.length - i - 0.5); const gap = tall - l.length * row; const top = t.y - y0 + (t.align === 'center' ? gap / 2 : t.align === 'right' ? gap : 0);
    l.forEach((ch, k) => { const y = top + (k + 0.5) * row; if (/[ー—–~〜…()（）「」『』【】\[\]<>-]/.test(ch)) { g.save(); g.translate(x, y); g.rotate(Math.PI / 2); g.fillText(ch, 0, 0); g.restore(); } else if (/[、。，．]/.test(ch)) g.fillText(ch, x + t.size * 0.55, y - t.size * 0.55); else g.fillText(ch, x, y); }); });
  r.putRGBA8(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, x0, y0); return r;
}

/** Even steps and no pen jitter, so letters sit calmly on a line drawn by hand. */
function calm(pts, soft) {
  const out = [pts[0]]; for (const p of pts.slice(1)) { let l = out.at(-1); let d = Math.hypot(p[0] - l[0], p[1] - l[1]); while (d >= 4) { l = [l[0] + (p[0] - l[0]) * 4 / d, l[1] + (p[1] - l[1]) * 4 / d]; out.push(l); d -= 4; } }
  const n = Math.max(1, Math.round(soft / 4)); let a = out; for (let k = 0; k < 2; k++) a = a.map((_, i) => { const w = Math.min(n, i, a.length - 1 - i); let x = 0; let y = 0; for (let j = i - w; j <= i + w; j++) { x += a[j][0]; y += a[j][1]; } return [x / (2 * w + 1), y / (2 * w + 1)]; }); return a;
}
/** Text on a curve: where the baseline is after `s` px, and which way it points. The curve starts at 0. */
function baseline(t, wide) {
  if (t.path.type === 'arc') {
    const x = t.x + (t.align === 'center' ? 0 : t.align === 'right' ? -wide / 2 : wide / 2); const y = t.y + t.size * 0.8; const turn = clamp(t.path.bend / 100, -1, 1) * Math.PI * 1.92; if (Math.abs(turn) < 0.02) return { length: wide, at: (s, off) => [x - wide / 2 + s, y + off, 0] }; const R = wide / turn;
    return { length: wide, at(s, off) { const a = (s - wide / 2) / R; return [x + (R - off) * Math.sin(a), y + R - (R - off) * Math.cos(a), a]; } };
  }
  const pts = calm(t.path.pts, t.size / 2); if (t.path.under) pts.reverse(); const far = [0]; for (let i = 1; i < pts.length; i++) far.push(far[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); const length = far.at(-1);
  const on = (s) => { let i = 1; if (s >= length) i = pts.length - 1; else while (i < pts.length - 1 && far[i] < s) i++; const k = (s - far[i - 1]) / (far[i] - far[i - 1] || 1); return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k]; }; // past the ends it goes on straight
  return { length, at(s, off) { const [x, y] = on(s); const r = t.size * 0.3; const p = on(s - r); const q = on(s + r); const a = Math.atan2(q[1] - p[1], q[0] - p[0]); return [x - Math.sin(a) * off, y + Math.cos(a) * off, a]; } };
}
function drawAlong(t, width, height) {
  const r = new Raster(width, height); const font = `${t.italic ? 'italic ' : ''}${t.bold ? 700 : 400} ${t.size}px "${t.font}", sans-serif`; const m = new OffscreenCanvas(8, 8).getContext('2d'); m.font = font; const w = (s) => m.measureText(s).width;
  const rows = t.content.split('\n').map((line) => { const chars = [...line]; const ends = chars.map((_, i) => w(chars.slice(0, i + 1).join('')) + t.spacing * i); return { chars, ends, wide: ends.at(-1) || 0 }; }); const wide = Math.max(1, ...rows.map((l) => l.wide)); const line = baseline(t, wide); const put = [];
  rows.forEach(({ chars, ends, wide: own }, i) => { const from = (t.align === 'center' ? (line.length - own) / 2 : t.align === 'right' ? line.length - own : 0) + (t.path.start || 0) / 100 * line.length; chars.forEach((ch, k) => { if (!ch.trim()) return; const a = k ? ends[k - 1] + t.spacing : 0; put.push([ch, ...line.at(from + (a + ends[k]) / 2, i * t.size * t.line / 100)]); }); });
  if (!put.length) return r; const pad = t.size * 1.2 + 4; const xs = put.map((p) => p[1]); const ys = put.map((p) => p[2]); const x0 = clamp(Math.floor(Math.min(...xs) - pad), 0, width); const y0 = clamp(Math.floor(Math.min(...ys) - pad), 0, height); const x1 = clamp(Math.ceil(Math.max(...xs) + pad), 0, width); const y1 = clamp(Math.ceil(Math.max(...ys) + pad), 0, height); if (x1 <= x0 || y1 <= y0) return r;
  const c = new OffscreenCanvas(x1 - x0, y1 - y0); const g = c.getContext('2d', { willReadFrequently: true }); g.font = font; g.textAlign = 'center'; g.fillStyle = hex(t.color); for (const [ch, x, y, a] of put) { g.setTransform(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), x - x0, y - y0); g.fillText(ch, 0, 0); }
  r.putRGBA8(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, x0, y0); return r;
}

export function drawText(t, width, height) {
  if (t.path) return drawAlong(t, width, height);
  if (t.vertical) return drawVertical(t, width, height);
  const r = new Raster(width, height); const font = `${t.italic ? 'italic ' : ''}${t.bold ? 700 : 400} ${t.size}px "${t.font}", sans-serif`; const m = new OffscreenCanvas(8, 8).getContext('2d'); m.font = font; m.letterSpacing = `${t.spacing}px`;
  const lines = t.content.split('\n'); const step = t.size * t.line / 100; const wide = Math.max(1, ...lines.map((l) => m.measureText(l).width)); const pad = Math.ceil(t.size * 0.6) + 4;
  const left = t.x - (t.align === 'center' ? wide / 2 : t.align === 'right' ? wide : 0); const x0 = clamp(Math.floor(left - pad), 0, width); const y0 = clamp(Math.floor(t.y - pad), 0, height); const x1 = clamp(Math.ceil(left + wide + pad), 0, width); const y1 = clamp(Math.ceil(t.y + step * lines.length + pad), 0, height);
  if (x1 <= x0 || y1 <= y0) return r;
  const c = new OffscreenCanvas(x1 - x0, y1 - y0); const g = c.getContext('2d', { willReadFrequently: true }); g.font = font; g.letterSpacing = `${t.spacing}px`; g.textAlign = t.align; g.textBaseline = 'top'; g.fillStyle = hex(t.color);
  lines.forEach((l, i) => g.fillText(l, t.x - x0, t.y - y0 + i * step)); r.putRGBA8(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, x0, y0); return r;
}

export function textLayerAt(p) {
  const { doc } = app;
  return [...doc.layers].reverse().find((l) => { if (!l.text || !doc.isVisible(l) || doc.isLocked(l)) return false; const b = l.raster.bounds(); return b && p[0] >= b[0] - 6 && p[0] <= b[2] + 6 && p[1] >= b[1] - 6 && p[1] <= b[3] + 6; });
}
export function newText(p) {
  const { doc, state } = app; const last = state.textStyle || {}; const t = { content: 'Text', x: Math.round(p[0]), y: Math.round(p[1]), font: 'Google Sans', size: Math.max(12, Math.round(doc.height / 18)), bold: false, italic: false, align: 'left', line: 120, spacing: 0, ...last, color: state.fg };
  doc.addLayer({ name: 'Text', text: t, raster: drawText(t, doc.width, doc.height) }); app.changed(); app.syncTools(); setTimeout(() => { const a = document.querySelector('#textContent'); a?.focus(); a?.select(); }, 0);
}
export function editText(l) { app.doc.activeId = l.id; app.doc.onMask = false; app.refresh(); app.syncTools(); setTimeout(() => document.querySelector('#textContent')?.focus(), 0); }

function update(props) {
  const l = app.doc.active; if (!l?.text) return; const text = { ...l.text, ...props }; const { content, x, y, color, path, ...style } = text; app.state.textStyle = style;
  app.doc.setProp(l.id, { text, raster: drawText(text, app.doc.width, app.doc.height), beyond: null, name: (text.content.split('\n')[0] || 'Text').slice(0, 30) }, `text${l.id}`); app.changed();
}
/** Freehand line for the text to follow, after "Draw the line". */
export function pathAction(p) {
  const pts = [p]; app.state.drawPath = false; return { move(q) { const l = pts.at(-1); if (Math.hypot(q[0] - l[0], q[1] - l[1]) > 1) pts.push(q); }, up() { const t = app.doc.active?.text; const long = pts.reduce((n, q, i) => (i ? n + Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) : 0), 0); if (!t || long < 20) { app.toast('Draw a longer line', 'warn'); app.syncTools(); return; } update({ vertical: false, path: { start: 0, ...(t.path?.pts ? t.path : {}), type: 'drawn', pts } }); app.doc.settle(); app.syncTools(); }, draw(g, zoom) { for (const [w, c] of [[4, '#fff'], [2, '#8b5cf6']]) { g.beginPath(); pts.forEach((q, i) => (i ? g.lineTo(...q) : g.moveTo(...q))); g.lineWidth = w / zoom; g.strokeStyle = c; g.stroke(); } } };
}
/** Settings of the selected text layer, for the left panel. */
export function textPanel(fieldRow) {
  const l = app.doc.active; if (!l?.text) return [el('p', { class: 'tip' }, 'Click on the canvas to write.')];
  const t = () => app.doc.active?.text || l.text; const area = el('textarea', { id: 'textContent', rows: '3', 'aria-label': 'Text' }); area.value = t().content; area.addEventListener('input', () => update({ content: area.value })); area.addEventListener('change', () => app.doc.settle()); area.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') area.blur(); });
  const sel = el('select', { class: 'field-select', 'aria-label': 'Font' }); const list = (names) => { sel.replaceChildren(...[...new Set([t().font, ...names])].map((f) => new Option(f, f)), ...('queryLocalFonts' in window && fonts?.length < 40 ? [new Option('All installed fonts…', '+')] : [])); sel.value = t().font; };
  allFonts(false).then(list); sel.addEventListener('change', async () => { if (sel.value === '+') { list(await allFonts(true)); return; } update({ font: sel.value }); app.doc.settle(); });
  const range = (key, label, min, max, unit) => fieldRow({ type: 'range', label, min, max, unit }, () => t()[key], (v) => update({ [key]: v })); const check = (key, label) => fieldRow({ type: 'check', label }, () => t()[key], (v) => { update({ [key]: v }); app.doc.settle(); });
  return [area, el('label', { class: 'param wide' }, el('span', {}, 'Font'), sel), range('size', 'Size', 6, 600, ' px'), range('spacing', 'Spacing', -20, 100, ' px'), range('line', 'Line height', 60, 250, '%'),
    fieldRow({ type: 'choice', label: 'Align', options: [['left', 'Left'], ['center', 'Center'], ['right', 'Right']] }, () => t().align, (v) => { update({ align: v }); app.doc.settle(); }), fieldRow({ type: 'color', label: 'Color' }, () => hex(t().color), (v) => update({ color: fromHex(v) })), check('bold', 'Bold'), check('italic', 'Italic'), ...(t().path ? [] : [check('vertical', 'Vertical')]),
    fieldRow({ type: 'choice', label: 'Follows', options: [['', 'Straight'], ['arc', 'Arc'], ['drawn', 'My line']] }, () => t().path?.type || '', (v) => { app.state.drawPath = v === 'drawn' && !t().path?.pts; if (app.state.drawPath) app.toast('Now draw the line on the canvas'); else update({ vertical: false, path: v === 'arc' ? { ...t().path, type: 'arc', bend: t().path?.bend ?? 40 } : v ? { ...t().path, type: 'drawn' } : null }); app.doc.settle(); app.syncTools(); }),
    ...(t().path?.type === 'arc' ? [fieldRow({ type: 'range', label: 'Bend', min: -100, max: 100, unit: '%' }, () => t().path?.bend ?? 0, (v) => update({ path: { ...t().path, bend: v } }))] : []),
    ...(t().path?.type === 'drawn' ? [fieldRow({ type: 'range', label: 'Along the line', min: -100, max: 100, unit: '%' }, () => t().path?.start ?? 0, (v) => update({ path: { ...t().path, start: v } })), fieldRow({ type: 'check', label: 'Other side of the line' }, () => t().path?.under, (v) => { update({ path: { ...t().path, under: v } }); app.doc.settle(); }), el('button', { type: 'button', class: 'btn btn-xs', onclick: () => { app.state.drawPath = true; app.toast('Now draw the line on the canvas'); } }, 'Draw it again')] : []),
    el('p', { class: 'tip' }, 'Ctrl + drag moves it. Transforming it or painting on it needs pixels.')];
}
/** Moves text by whole pixels and keeps it editable. */
export function moveText(l, dx, dy) { const text = movedText(l.text, dx, dy); app.doc.setProp(l.id, { text, beyond: null, raster: drawText(text, app.doc.width, app.doc.height) }); }
