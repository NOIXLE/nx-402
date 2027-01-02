/* Modes that own the canvas with a bar on top: crop with straighten, and the gradient's handles. */
import { app, $, el, Raster, clamp } from './app.js';
import { slider } from './controls.js';
import { drawQuad, lift } from './transform.js';

/** Starts a mode. `mode`: { down(p, e, zoom), overlay(g, zoom), apply(), cancel?() }; `rows`: what goes in the bar. */
export function barMode(mode, rows) {
  const close = () => { app.mode = null; $('modeBar').hidden = true; app.syncTools(); }; const button = (label, fn, cls = '') => el('button', { type: 'button', class: `btn btn-xs ${cls}`, onclick: fn }, label);
  const m = { type: 'transform', leave: mode.leave, down: mode.down, overlay: mode.overlay, apply() { close(); mode.apply(); app.refresh(); }, cancel() { close(); mode.cancel?.(); app.refresh(); } };
  $('modeBar').replaceChildren(...rows, button('Cancel', () => m.cancel()), button('Apply', () => m.apply(), 'btn-primary')); $('modeBar').hidden = false; app.mode = m; app.syncTools(); app.draw(); return m;
}
/** Round handles that can be dragged: `list()` gives points, `set(i, p, e)` moves one. */
export function dragHandle(list, set, p, zoom) {
  let at = -1; let best = 16 / zoom; list().forEach((q, i) => { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < best) { best = d; at = i; } }); if (at < 0) return null;
  return { type: 'mode', move: (q, e) => { set(at, q, e); app.draw(); }, up() {}, cancel() {} };
}
export function drawHandles(g, pts, zoom) { for (const p of pts) { g.beginPath(); g.arc(p[0], p[1], 6 / zoom, 0, 7); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 1.5 / zoom; g.strokeStyle = '#3b82f6'; g.stroke(); } }

const RATIOS = [['', 'Free'], ['same', 'Original'], ['1', '1 : 1'], ['0.8', '4 : 5'], ['1.5', '3 : 2'], ['0.6667', '2 : 3'], ['1.7778', '16 : 9'], ['0.5625', '9 : 16']];

/** Crop box over the painting. The picture is turned under the box, so the result is always upright. */
export function startCrop(box = null) {
  const { doc } = app; let [x0, y0, x1, y1] = box || [0, 0, doc.width, doc.height]; let deg = 0; let ratio = '';
  const keep = () => (ratio === 'same' ? doc.width / doc.height : +ratio || 0); const mid = () => [(x0 + x1) / 2, (y0 + y1) / 2];
  const turn = ([x, y], a) => { const [cx, cy] = mid(); const c = Math.cos(a); const s = Math.sin(a); return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]; };
  const rad = () => -deg * Math.PI / 180; const corners = () => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map((p) => turn(p, rad())); const sides = () => { const c = corners(); return c.map((p, i) => [(p[0] + c[(i + 1) % 4][0]) / 2, (p[1] + c[(i + 1) % 4][1]) / 2]); };
  const shape = () => { const k = keep(); if (!k) return; const [cx, cy] = mid(); let w = x1 - x0; let h = y1 - y0; if (w / h > k) w = h * k; else h = w / k; x0 = cx - w / 2; x1 = cx + w / 2; y0 = cy - h / 2; y1 = cy + h / 2; };
  const angle = slider({ label: 'Straighten', min: -45, max: 45, step: 0.1, unit: '°', def: 0, get: () => deg, set: (v) => { deg = v; app.draw(); } }); angle.classList.add('bar-wide');
  const sel = el('select', { class: 'field-select', 'aria-label': 'Proportions', onchange: () => { ratio = sel.value; shape(); app.draw(); } }, ...RATIOS.map(([v, t]) => new Option(t, v)));
  return barMode({
    leave: 'cancel', // picking another tool doesn't crop
    down(p, e, zoom) {
      const start = [x0, y0, x1, y1]; const [ox, oy] = mid(); const handles = [...corners(), ...sides()];
      // Everything is measured in the box's own directions, around where it was when the drag began
      const flat = (q) => { const c = Math.cos(-rad()); const s = Math.sin(-rad()); return [ox + (q[0] - ox) * c - (q[1] - oy) * s, oy + (q[0] - ox) * s + (q[1] - oy) * c]; };
      const put = (b) => { const nx = (b[0] + b[2]) / 2; const ny = (b[1] + b[3]) / 2; const c = Math.cos(rad()); const s = Math.sin(rad()); const mx = ox + (nx - ox) * c - (ny - oy) * s; const my = oy + (nx - ox) * s + (ny - oy) * c; const w = b[2] - b[0]; const h = b[3] - b[1]; x0 = mx - w / 2; x1 = mx + w / 2; y0 = my - h / 2; y1 = my + h / 2; };
      const grab = dragHandle(() => handles, (i, q, ev) => {
        const [u, v] = flat(q); const b = [...start]; const L = i === 0 || i === 3 || i === 7; const R = i === 1 || i === 2 || i === 5; const T = i === 0 || i === 1 || i === 4; const B = i === 2 || i === 3 || i === 6;
        if (L) b[0] = Math.min(u, b[2] - 16); if (R) b[2] = Math.max(u, b[0] + 16); if (T) b[1] = Math.min(v, b[3] - 16); if (B) b[3] = Math.max(v, b[1] + 16);
        const k = keep() || (ev.shiftKey ? (start[2] - start[0]) / (start[3] - start[1]) : 0); if (k) { if (i > 3 ? T || B : (b[2] - b[0]) / (b[3] - b[1]) < k) { const w = (b[3] - b[1]) * k; if (L) b[0] = b[2] - w; else b[2] = b[0] + w; } else { const h = (b[2] - b[0]) / k; if (T) b[1] = b[3] - h; else b[3] = b[1] + h; } }
        put(b);
      }, p, zoom); if (grab) return grab;
      const f = flat(p); if (f[0] < x0 || f[0] > x1 || f[1] < y0 || f[1] > y1) { const a0 = Math.atan2(p[1] - oy, p[0] - ox); const d0 = deg; return { type: 'mode', move: (q) => { let d = d0 - (Math.atan2(q[1] - oy, q[0] - ox) - a0) * 180 / Math.PI; d = ((d + 540) % 360) - 180; deg = Math.round(clamp(d, -45, 45) * 10) / 10; angle.sync(); app.draw(); }, up() {}, cancel() {} }; }
      return { type: 'mode', move: (q) => { x0 = start[0] + q[0] - p[0]; x1 = start[2] + q[0] - p[0]; y0 = start[1] + q[1] - p[1]; y1 = start[3] + q[1] - p[1]; app.draw(); }, up() {}, cancel() {} };
    },
    overlay(g, zoom) {
      const c = corners(); const far = (doc.width + doc.height) * 2; g.beginPath(); g.rect(-far, -far, far * 2 + doc.width, far * 2 + doc.height); c.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.closePath(); g.fillStyle = 'rgba(10, 10, 14, 0.6)'; g.fill('evenodd');
      g.beginPath(); const at = (u, v) => turn([x0 + (x1 - x0) * u, y0 + (y1 - y0) * v], rad()); for (let i = 1; i < 3; i++) { g.moveTo(...at(i / 3, 0)); g.lineTo(...at(i / 3, 1)); g.moveTo(...at(0, i / 3)); g.lineTo(...at(1, i / 3)); } g.strokeStyle = '#ffffff70'; g.lineWidth = 1 / zoom; g.stroke();
      g.beginPath(); c.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.closePath(); g.strokeStyle = '#fff'; g.lineWidth = 1.5 / zoom; g.stroke(); drawHandles(g, [...c, ...sides()], zoom);
    },
    apply() {
      const W = Math.round(x1 - x0); const H = Math.round(y1 - y0); if (W < 16 || H < 16 || W > 8000 || H > 8000) { app.toast('The result must measure from 16 to 8000 px per side', 'warn'); return; }
      if (!deg) { const dx = -Math.round(x0); const dy = -Math.round(y0); if (dx || dy || W !== doc.width || H !== doc.height) { doc.resizeCanvas(W, H, dx, dy, { keep: false }); app.sized(); } return; }
      const place = (x, y) => { const [a, b] = turn([x, y], -rad()); return [a - x0, b - y0]; };
      doc.remake(W, H, (r) => { const out = new Raster(W, H); const b = r.bounds(); if (b) drawQuad(out, lift(r, b), [place(b[0], b[1]), place(b[2], b[1]), place(b[2], b[3]), place(b[0], b[3])]); out.trim().prune(); return out; }, null, place); app.sized();
    }
  }, [sel, angle]);
}
