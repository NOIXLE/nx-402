/* Makes the interface comfortable with a pen or a finger.
 *
 * Taps: right after a stroke, Chrome on Windows sends the pen's press and release but not the
 * "click" (measured with a real Windows pen device). So for pens and fingers the click is made
 * here, on release, and the browser's own one is ignored when it does come.
 * Drags: a pen drag scrolls the list under it, with a little glide at the end.
 * Lists: sortable() reorders by dragging, with any kind of pointer.
 */
const START = 10; const TAP = 12; const DOUBLE = 420; const HOLD = 280;
/** These follow the pointer by themselves; a slider still lets a vertical drag scroll. */
const PAPER = '#paper, #mainCanvas'; // the painting and the collage board
const OWN = '#paper, #mainCanvas, #nav, .sl, .cbar, .sv, .wheel, .mix-bar, .curve, .win-body, .segs-drag, [data-drag], textarea, input:not([type=checkbox]):not([type=color])';
const TEXT = 'textarea, input:not([type=checkbox]):not([type=color]):not([type=file])';

let press = null; let last = 'mouse'; let before = null; let faking = false; let muteUntil = 0; let glide = 0;
const fake = (type, target, e, detail) => { faking = true; try { target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, clientX: e.clientX, clientY: e.clientY, detail, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey })); } finally { faking = false; } };

function scroller(from, axis) {
  for (let n = from; n && n !== document.body; n = n.parentElement) {
    const s = getComputedStyle(n); const [size, room, flow] = axis === 'y' ? [n.clientHeight, n.scrollHeight, s.overflowY] : [n.clientWidth, n.scrollWidth, s.overflowX];
    if (room > size + 1 && (flow === 'auto' || flow === 'scroll')) return n;
  }
  return null;
}
const roll = (s, d) => { const k = s.axis === 'y' ? 'scrollTop' : 'scrollLeft'; const was = s.box[k]; s.box[k] = was - d; return s.box[k] !== was; };
function stopGlide() { cancelAnimationFrame(glide); glide = 0; }
function startGlide(s, speed) {
  let v = speed; let t = performance.now(); const go = (now) => { const dt = Math.min(40, now - t); t = now; v *= Math.exp(-dt / 260); if (Math.abs(v) < 0.02 || !roll(s, v * dt)) { glide = 0; return; } glide = requestAnimationFrame(go); }; glide = requestAnimationFrame(go);
}

window.addEventListener('pointerdown', (e) => {
  last = e.pointerType; stopGlide(); if (e.pointerType === 'mouse') { press = null; return; } if (press && press.id !== e.pointerId) return;
  const t = e.target; press = { id: e.pointerId, t, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, at: e.timeStamp, button: e.button, own: t.closest(OWN), bar: t.closest('.sl'), paper: t.matches(PAPER), scroll: null, moved: false, claimed: false, far: 0, v: 0, vt: e.timeStamp };
  if (t.closest('select')) e.preventDefault(); // the list is opened on release, so a drag can start on it
}, true);

window.addEventListener('pointermove', (e) => {
  const p = press; if (!p || p.id !== e.pointerId || p.paper) return; const dx = e.clientX - p.x; const dy = e.clientY - p.y; p.far = Math.max(p.far, Math.hypot(dx, dy));
  if (!p.moved && p.far > START) {
    p.moved = true;
    if (!p.claimed && p.button !== 2 && (!p.own || (p.bar && Math.abs(dy) > Math.abs(dx) * 1.3))) {
      const axis = Math.abs(dy) >= Math.abs(dx) ? 'y' : 'x'; const box = scroller(p.t, axis); if (box) { p.scroll = { box, axis }; p.bar?.dispatchEvent(new Event('giveup')); }
    }
  }
  if (!p.scroll) return; const d = p.scroll.axis === 'y' ? e.clientY - p.ly : e.clientX - p.lx; p.lx = e.clientX; p.ly = e.clientY; roll(p.scroll, d);
  const dt = Math.max(1, e.timeStamp - p.vt); p.vt = e.timeStamp; p.v += (d / dt - p.v) * Math.min(1, dt / 40);
}, true);

function tap(e, p) {
  let t = p.t.isConnected ? p.t : document.elementFromPoint(e.clientX, e.clientY); if (!t) return;
  const again = before && e.timeStamp - before.at < DOUBLE && Math.hypot(e.clientX - before.x, e.clientY - before.y) < 16;
  if (!p.paper && !t.closest(':disabled')) {
    const list = t.closest('select'); const text = t.closest(TEXT);
    if (list) { list.focus({ preventScroll: true }); try { list.showPicker(); } catch { /* older browsers: the arrow keys still work */ } } else { if (text && document.activeElement !== text) text.focus({ preventScroll: true }); fake('click', t, e, again ? 2 : 1); }
  }
  if (again) { before = null; t = document.elementFromPoint(e.clientX, e.clientY) || t; fake('dblclick', t, e, 2); } else before = { at: e.timeStamp, x: e.clientX, y: e.clientY };
}
// On the way up, so the control's own release handler has already run
window.addEventListener('pointerup', (e) => {
  const p = press; if (!p || p.id !== e.pointerId) return; press = null; if (p.claimed || p.button === 2) return; const quick = e.timeStamp - p.at < 220;
  const same = !p.own && !p.scroll && p.t.closest('button, label, a, .layer, .tab, select, [role=option]')?.contains(document.elementFromPoint(e.clientX, e.clientY));
  if (p.far <= TAP || (!p.own && quick && p.far < 22) || same) tap(e, p); else if (p.scroll && e.timeStamp - p.vt < 60 && Math.abs(p.v) > 0.15) startGlide(p.scroll, p.v);
});
window.addEventListener('pointercancel', (e) => { if (press?.id === e.pointerId) press = null; }, true);

for (const type of ['click', 'dblclick']) window.addEventListener(type, (e) => {
  if (faking || !e.isTrusted || e.detail === 0) return; // detail 0: from the keyboard
  if (performance.now() < muteUntil || (last !== 'mouse' && !e.target.matches?.(PAPER))) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);

/** The drag in progress belongs to someone else: no scrolling and no tap for it. */
export function claim() { if (press) { press.claimed = true; press.scroll = null; } }

/**
 * Follows a drag wherever it goes. begin(e) runs once it really moves and may return false to refuse.
 * wait: a pen has to hold still for a moment first, so that a plain drag can scroll.
 */
export function follow(e, { begin, move, end, wait = false, lifted = null, slop = 6 }) {
  const mouse = e.pointerType === 'mouse'; let on = false; let ready = mouse || !wait; const { clientX: x, clientY: y, pointerId: id } = e;
  const timer = ready ? 0 : setTimeout(() => { ready = true; claim(); lifted?.classList.add('lifted'); }, HOLD);
  const stop = () => { clearTimeout(timer); lifted?.classList.remove('lifted'); for (const [t, f] of on3) window.removeEventListener(t, f, true); };
  const onMove = (ev) => {
    if (ev.pointerId !== id) return; if (!on) { const far = Math.hypot(ev.clientX - x, ev.clientY - y); if (!ready) { if (far > START) stop(); return; } if (far < slop) return; if (begin?.(ev) === false) { stop(); return; } on = true; claim(); }
    move(ev);
  };
  const finish = (ev, ok) => { if (ev.pointerId !== undefined && ev.pointerId !== id) return; stop(); if (!on) return; if (mouse) muteUntil = performance.now() + 60; end?.(ev, ok); };
  const on3 = [['pointermove', onMove], ['pointerup', (ev) => finish(ev, true)], ['pointercancel', (ev) => finish(ev, false)], ['keydown', (ev) => { if (ev.key === 'Escape' && on) { ev.stopPropagation(); finish({}, false); } }]];
  for (const [t, f] of on3) window.addEventListener(t, f, true);
}

function nearestItem(box, item, from, axis, ev) {
  const direct = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(item);
  if (direct && box.contains(direct) && direct !== from) return direct;
  const items = [...box.querySelectorAll(item)].filter((el) => el !== from);
  if (!items.length) return null;
  const pos = axis === 'y' ? ev.clientY : ev.clientX;
  let best = null; let bestDist = Infinity;
  for (const el of items) {
    const r = el.getBoundingClientRect();
    const a = axis === 'y' ? r.top : r.left;
    const b = axis === 'y' ? r.bottom : r.right;
    const dist = pos < a ? a - pos : pos > b ? pos - b : 0;
    if (dist < bestDist) { bestDist = dist; best = el; }
  }
  return best;
}

/**
 * Reorders the entries of a list by dragging. item: selector of an entry. grip: part of it that drags at
 * once with a pen; elsewhere the pen holds for a moment first when the list can scroll.
 * over(row, e) marks where it would land and drop(from, row) does it; clear() removes the marks.
 */
export function sortable(box, { item, axis = 'y', grip = '', name, start, over, drop, clear }) {
  box.addEventListener('contextmenu', (e) => { if (press?.claimed) { e.preventDefault(); e.stopPropagation(); } }, true);
  box.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button, input')) return; const from = e.target.closest(item); if (!from) return; const room = axis === 'y' ? box.scrollHeight > box.clientHeight + 2 : box.scrollWidth > box.clientWidth + 2; let at = null; let ghost = null; let edge = 0; let timer = 0;
    follow(e, {
      wait: room && !(grip && e.target.closest(grip)), lifted: from,
      begin() { if (start?.(from) === false) return false; from.classList.add('dragged'); ghost = document.createElement('div'); ghost.className = 'drag-ghost'; ghost.textContent = name(from); (document.getElementById('app') || document.body).append(ghost); timer = setInterval(() => { if (edge) box[axis === 'y' ? 'scrollTop' : 'scrollLeft'] += edge; }, 16); return true; },
      move(ev) {
        ghost.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY + 8}px)`; const r = box.getBoundingClientRect(); const [p, a, b] = axis === 'y' ? [ev.clientY, r.top, r.bottom] : [ev.clientX, r.left, r.right]; edge = p < a + 34 ? -8 : p > b - 34 ? 8 : 0;
        clear(); const overSelf = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(item) === from;
        at = overSelf ? null : nearestItem(box, item, from, axis, ev); if (at) over(at, ev);
      },
      end(ev, ok) { clearInterval(timer); ghost.remove(); from.classList.remove('dragged'); drop(from, ok ? at : null); clear(); }
    });
  });
}
