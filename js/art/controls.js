/* Controls shared by every panel. The slider is one wide bar with its name and value inside:
 * press anywhere on it and drag, click the number to type, double click for the original value.
 */
import { el, clamp } from './app.js';

/**
 * o: label, min, max, get(), set(v), unit, step, log (even steps in ratio, for sizes), show(v),
 *    def (original value), title, small. Fires a bubbling "change" when an adjustment ends.
 * Returns the element; element.sync() shows the current value again.
 */
export function slider(o) {
  const { min, max, unit = '' } = o; const step = o.step || (Number.isInteger(min) ? 1 : 0.1); const both = min < 0 && max > 0;
  const toT = (v) => clamp(o.log ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min), 0, 1);
  const tidy = (v) => { v = clamp(v, min, max); return o.log ? (v < 10 ? Math.round(v * 10) / 10 : Math.round(v)) : clamp(Math.round(Math.round(v / step) * step * 100) / 100, min, max); };
  const toV = (t) => tidy(o.log ? min * (max / min) ** t : min + t * (max - min));
  const text = o.show || ((v) => `${both && v > 0 ? '+' : ''}${Math.round(v * 10) / 10}${unit}`);
  const fill = el('i', { class: 'sl-fill' }); const mark = el('i', { class: 'sl-def' }); const num = el('span', { class: 'sl-num', title: 'Click to type' });
  const box = el('div', { class: `sl${o.small ? ' small' : ''}`, role: 'slider', tabindex: '0', 'aria-label': o.label, 'aria-valuemin': String(min), 'aria-valuemax': String(max) }, fill, mark, el('span', { class: 'sl-name' }, o.label), num);
  box.title = [o.title, 'Shift + drag: finer. Click the number to type. Double click: original value.'].filter(Boolean).join('\n');
  const def = () => (typeof o.def === 'function' ? o.def() : o.def);
  const sync = () => {
    const v = o.get(); const t = toT(v) * 100; const zero = both ? toT(0) * 100 : 0; fill.style.left = `${Math.min(t, zero)}%`; fill.style.width = `${Math.abs(t - zero)}%`; fill.classList.toggle('left', t < zero);
    if (!num.firstElementChild) num.textContent = text(v); box.setAttribute('aria-valuenow', v); box.setAttribute('aria-valuetext', text(v)); const d = def(); mark.hidden = d === undefined || d === v; if (!mark.hidden) mark.style.left = `${toT(d) * 100}%`;
  };
  const put = (v) => { if (v === o.get()) return false; o.set(v); sync(); return true; }; const ended = () => box.dispatchEvent(new Event('change', { bubbles: true }));

  let drag = null;
  box.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.tagName === 'INPUT') return; e.preventDefault(); box.focus({ preventScroll: true }); box.setPointerCapture(e.pointerId);
    const r = box.getBoundingClientRect(); const onNum = e.clientX > num.getBoundingClientRect().left - 6; const from = o.get();
    drag = { id: e.pointerId, x: e.clientX, w: r.width, t: onNum || e.shiftKey ? toT(from) : (e.clientX - r.left) / r.width, from, onNum, moved: false }; if (!onNum && !e.shiftKey) put(toV(clamp(drag.t, 0, 1))); box.classList.add('on');
  });
  box.addEventListener('pointermove', (e) => {
    if (drag?.id !== e.pointerId) return; const dx = e.clientX - drag.x; if (!drag.moved && Math.abs(dx) < 3) return; drag.moved = true; drag.x = e.clientX;
    drag.t += (dx / drag.w) * (e.shiftKey ? 0.1 : 1); if (e.shiftKey) drag.t = clamp(drag.t, 0, 1); let v = toV(clamp(drag.t, 0, 1)); if (both && !e.shiftKey && Math.abs(drag.t - toT(0)) < 0.02) v = 0; put(v);
  });
  const stop = (e, cancel) => { if (drag?.id !== e.pointerId) return; const d = drag; drag = null; box.classList.remove('on'); if (cancel) put(d.from); if (d.onNum && !d.moved && !cancel) type(); else if (o.get() !== d.from) ended(); };
  box.addEventListener('pointerup', (e) => stop(e, false)); box.addEventListener('pointercancel', (e) => stop(e, true));
  // The pen went up or down: it is scrolling the panel, not setting this
  box.addEventListener('giveup', () => { if (drag) stop({ pointerId: drag.id }, true); });
  box.addEventListener('dblclick', (e) => { const d = def(); if (d === undefined || e.target.closest('.sl-num')) return; if (put(d)) ended(); });
  box.addEventListener('keydown', (e) => {
    if (e.target !== box || e.ctrlKey || e.altKey || e.metaKey) return; const v = o.get(); const n = (e.shiftKey ? 10 : 1) * (o.log ? Math.max(v < 10 ? 0.1 : 1, Math.round(v * 0.05)) : step); const to = { ArrowLeft: v - n, ArrowDown: v - n, ArrowRight: v + n, ArrowUp: v + n, Home: min, End: max }[e.key];
    if (e.key === 'Enter') { if (box.closest('#modeBar')) return; e.preventDefault(); e.stopPropagation(); type(); } else if (to !== undefined) { e.preventDefault(); e.stopPropagation(); if (put(tidy(to))) ended(); }
  });
  function type() {
    const i = el('input', { inputmode: 'decimal', 'aria-label': o.label }); i.value = String(Math.round(o.get() * 10) / 10); num.replaceChildren(i); i.focus(); i.select(); let open = true;
    const done = (keep) => { if (!open) return; open = false; const v = parseFloat(i.value.replace(',', '.')); const back = document.activeElement === i; num.textContent = ''; if (keep && Number.isFinite(v) && put(tidy(v))) ended(); sync(); if (back) box.focus({ preventScroll: true }); };
    i.addEventListener('change', (e) => e.stopPropagation()); i.addEventListener('blur', () => done(true)); i.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); done(true); } if (e.key === 'Escape') { e.preventDefault(); done(false); } });
  }
  box.sync = sync; sync(); return box;
}

/** Short choices side by side; everything is visible and takes one click. */
export function segments({ label, options, get, set }) {
  const box = el('div', { class: 'segs', role: 'group', 'aria-label': label }); const sync = () => { for (const b of box.children) b.setAttribute('aria-pressed', String(b.dataset.v === String(get()))); };
  for (const [v, text] of options) box.append(el('button', { type: 'button', 'data-v': String(v), onclick: () => { set(v); sync(); } }, text));
  sync(); const row = el('div', { class: 'param wide' }, el('span', {}, label), box); row.sync = sync; return row;
}

const seen = new Map(); const jobs = []; let working = false;
/** busy(): true while the pen is painting, so pictures wait. */
export const pictures = { busy: () => false };
/** What can be seen goes first; the rest follows. */
function nextJob() {
  for (let i = jobs.length - 1; i >= 0; i--) if (!jobs[i].c.isConnected) jobs.splice(i, 1);
  const boxes = new Map(); const seenNow = (c) => { const r = c.getBoundingClientRect(); const s = c.closest('.params, #params, #tools') || document.body; if (!boxes.has(s)) boxes.set(s, s.getBoundingClientRect()); const b = boxes.get(s); return r.width > 0 && r.bottom > Math.max(0, b.top) && r.top < Math.min(innerHeight, b.bottom); };
  const i = jobs.findIndex((j) => seenNow(j.c)); return jobs.splice(Math.max(0, i), 1)[0];
}
function work() {
  if (pictures.busy()) { setTimeout(work, 150); return; } const end = performance.now() + 12;
  do { const job = nextJob(); if (!job) { working = false; return; } paint(job); } while (performance.now() < end); setTimeout(work, 0);
}
function paint({ c, key, make }) { let d = seen.get(key); if (!d) { d = make(); if (seen.size > 600) seen.delete(seen.keys().next().value); seen.set(key, d); } c.getContext('2d').putImageData(d, 0, 0); }

/** Draws a picture ({ key, w, h, make() → ImageData }) in a canvas: now if it is known, soon if not. */
export function picture(c, p) { c.width = p.w; c.height = p.h; const job = { c, ...p }; if (seen.has(p.key)) paint(job); else { jobs.push(job); if (!working) { working = true; setTimeout(work, 0); } } return c; }

const groupOf = new Map(); // which group each picker was left on

/** Choice by picture. options: [value, name, group]; picture(value) → { key, w, h, make() → ImageData }.
 * With more than one group there are buttons to see only that one. get() can return a list: all of them are marked.
 * add: what "+" does, or [[text, title, action], …]. Pictures are drawn one by one after the panel is shown, and only once. */
export function tiles(o) {
  const groups = [...new Set(o.options.map((x) => x[2]).filter(Boolean))]; if (groups.length < 2) return grid(o);
  const chips = el('div', { class: 'chips', role: 'group', 'aria-label': `${o.label}: groups` }); const wrap = el('div', { class: 'picker' }, chips); let now = null;
  const show = () => {
    const g = groups.includes(groupOf.get(o.label)) ? groupOf.get(o.label) : ''; now?.remove(); now = grid({ ...o, options: g ? o.options.filter((x) => x[2] === g) : o.options }); wrap.append(now);
    for (const c of chips.children) c.setAttribute('aria-pressed', String(c.dataset.g === g));
  };
  for (const g of ['', ...groups]) chips.append(el('button', { type: 'button', class: 'chip', 'data-g': g, onclick: () => { groupOf.set(o.label, g); show(); } }, g || 'All'));
  show(); wrap.sync = () => now.sync(); return wrap;
}
function grid({ label, options, get, set, picture, columns = 5, add }) {
  const box = el('div', { class: 'tiles', role: 'group', 'aria-label': label }); box.style.gridTemplateColumns = `repeat(${columns}, 1fr)`;
  for (const [v, name] of options) {
    const p = picture(v); const b = el('button', { type: 'button', class: 'tile', title: name, 'aria-label': name, onclick: () => set(v) }); b.dataset.v = String(v);
    if (p) { const c = el('canvas', { width: p.w, height: p.h }); b.append(c); const job = { c, ...p }; if (seen.has(p.key)) paint(job); else jobs.push(job); } else b.append(el('span', {}, name)); box.append(b);
  }
  for (const [text, title, go] of !add ? [] : Array.isArray(add) ? add : [['+', 'Add your own images', add]]) box.append(el('button', { type: 'button', class: 'tile add', title, 'aria-label': title, onclick: go }, text));
  if (jobs.length && !working) { working = true; setTimeout(work, 0); }
  box.sync = () => { const v = [get()].flat().map(String); for (const b of box.children) if (b.dataset.v !== undefined) b.setAttribute('aria-pressed', String(v.includes(b.dataset.v))); }; box.sync(); return box;
}
