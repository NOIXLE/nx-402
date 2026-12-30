/* The panels around the canvas. Each one is a card that can be dragged by its title to any of four
 * columns, folded, and given more or less room. The arrangement is kept in this browser.
 */
import { $, el, icon, clamp } from './app.js';
import { follow } from './pen-ui.js';

const STORE = 'artStudio.dock.v1'; const COLS = ['l1', 'l2', 'r2', 'r1']; const MIN = 168; const MAX = 480;
/** Wide screens get the brush settings in a column of their own. */
const standard = () => (innerWidth >= 1240
  ? { cols: { l1: ['color', 'tools'], l2: ['brush'], r2: [], r1: ['navigator', 'layers'] }, w: { l1: 214, l2: 236, r2: 236, r1: 240 }, h: {}, shut: {} }
  : { cols: { l1: ['color', 'tools'], l2: [], r2: [], r1: ['navigator', 'brush', 'layers'] }, w: { l1: 200, l2: 220, r2: 220, r1: 224 }, h: {}, shut: { navigator: true } });
let state = standard(); let cards = {}; let cols = {}; let changed = () => {};

function read() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) || 'null'); if (!s?.cols) return; const ids = Object.keys(cards); const seen = new Set(); const next = { cols: {}, w: {}, h: {}, shut: {} };
    for (const c of COLS) { next.cols[c] = (s.cols[c] || []).filter((id) => ids.includes(id) && !seen.has(id) && seen.add(id)); next.w[c] = clamp(+s.w?.[c] || state.w[c], MIN, MAX); }
    for (const id of ids) { if (!seen.has(id)) next.cols[COLS.find((c) => state.cols[c].includes(id))].push(id); if (+s.h?.[id] > 0) next.h[id] = +s.h[id]; next.shut[id] = !!s.shut?.[id]; } state = next;
  } catch { /* unreadable: keep the standard arrangement */ }
}
const save = () => { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch { /* storage unavailable */ } };

function apply() {
  for (const c of COLS) {
    const { box, list } = cols[c]; const ids = state.cols[c]; const now = [...list.children].map((n) => n.dataset.card); if (now.join() !== ids.join()) list.replaceChildren(...ids.map((id) => cards[id].node));
    box.classList.toggle('empty', !ids.length); box.style.width = `${state.w[c]}px`; const open = ids.filter((id) => !state.shut[id]); box.classList.toggle('all-shut', !!ids.length && !open.length);
    for (const id of ids) {
      const { node, fold, split } = cards[id]; const shut = !!state.shut[id]; const end = id === open.at(-1); node.classList.toggle('shut', shut); fold.setAttribute('aria-expanded', String(!shut)); fold.title = shut ? 'Open this panel' : 'Fold this panel'; split.hidden = shut || end;
      node.style.flex = shut ? '0 0 auto' : end ? '1 1 0' : state.h[id] ? `0 1 ${state.h[id]}px` : id === 'color' ? '0 0.2 auto' : id === 'brush' ? '1.5 1 0' : '0 1 auto';
    }
  }
  changed();
}
const place = (id, col, at) => { for (const c of COLS) { const i = state.cols[c].indexOf(id); if (i >= 0) { state.cols[c].splice(i, 1); if (c === col && i < at) at--; } } state.cols[col].splice(at, 0, id); state.shut[id] = false; save(); apply(); };

/** Where a card would land: the nearest column, and between which of its cards. */
function spot(e) {
  let best = null; for (const c of COLS) { const r = cols[c].box.getBoundingClientRect(); const d = Math.max(r.left - e.clientX, e.clientX - r.right, 0); if (!best || d < best.d) best = { c, d }; }
  const kids = [...cols[best.c].list.children]; let at = kids.findIndex((n) => { const r = n.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; }); if (at < 0) at = kids.length; return { col: best.c, at, kids };
}
function carry(e, id) {
  const app = $('app'); const { node } = cards[id]; const mark = el('div', { class: 'dock-mark' }); const ghost = el('div', { class: 'drag-ghost' }, node.dataset.title); let to = null;
  follow(e, {
    begin() { app.classList.add('docking'); node.classList.add('dragged'); app.append(ghost, mark); },
    move(ev) {
      ghost.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY + 8}px)`; to = spot(ev); const r = cols[to.col].box.getBoundingClientRect(); const y = to.kids[to.at] ? to.kids[to.at].getBoundingClientRect().top : to.kids.length ? to.kids.at(-1).getBoundingClientRect().bottom : r.top + 6; mark.style.left = `${r.left + 4}px`; mark.style.width = `${r.width - 8}px`; mark.style.top = `${clamp(y - 2, r.top + 2, r.bottom - 4)}px`;
    },
    end(ev, ok) { app.classList.remove('docking'); node.classList.remove('dragged'); ghost.remove(); mark.remove(); if (ok && to) place(id, to.col, to.at); }
  });
}

/** onChange runs after every change of size or place. */
export function initDock(onChange) {
  changed = onChange;
  for (const node of [...$('cards').children]) {
    const id = node.dataset.card; const title = el('b', {}, node.dataset.title); const fold = el('button', { type: 'button', class: 'card-fold', 'aria-label': `Fold or open ${node.dataset.title}`, onclick: () => toggleCard(id) }, icon('expand_more', 'icon-sm')); const head = el('header', { class: 'card-head', 'data-drag': '', title: 'Drag to move this panel. Double click folds it.' }, title, fold); const split = el('div', { class: 'card-split', 'data-drag': '', title: 'Drag to share the height. Double click: automatic.' });
    head.addEventListener('pointerdown', (e) => { if (e.button === 0 && !e.target.closest('button')) carry(e, id); }); head.addEventListener('dblclick', (e) => { if (!e.target.closest('button')) toggleCard(id); });
    split.addEventListener('pointerdown', (e) => { if (e.button) return; e.preventDefault(); const from = node.offsetHeight; const room = node.parentNode.clientHeight; follow(e, { slop: 2, move(ev) { state.h[id] = Math.round(clamp(from + ev.clientY - e.clientY, 70, room - 90)); apply(); }, end: save }); });
    split.addEventListener('dblclick', () => { delete state.h[id]; save(); apply(); });
    node.prepend(head); node.append(split); cards[id] = { node, title, fold, split };
  }
  for (const c of COLS) {
    const list = el('div', { class: 'col-list' }); const left = c[0] === 'l'; const edge = el('div', { class: `col-edge ${left ? 'at-right' : 'at-left'}`, 'data-drag': '', title: 'Drag to make this column wider or narrower. Double click: original width.' }); const box = el('div', { class: 'art-panel halftone-panel col', 'data-col': c }, list, edge);
    edge.addEventListener('pointerdown', (e) => { if (e.button) return; e.preventDefault(); const from = box.offsetWidth; follow(e, { slop: 2, move(ev) { state.w[c] = Math.round(clamp(from + (ev.clientX - e.clientX) * (left ? 1 : -1), MIN, Math.min(MAX, innerWidth * 0.42))); apply(); }, end: save }); });
    edge.addEventListener('dblclick', () => { state.w[c] = standard().w[c]; save(); apply(); }); $(left ? 'left' : 'right').append(box); cols[c] = { box, list };
  }
  read(); apply();
}
export function toggleCard(id, open = !!state.shut[id]) { state.shut[id] = !open; save(); apply(); }
export const cardOpen = (id) => !state.shut[id];
export function setTitle(id, text) { cards[id].title.textContent = text; }
export function resetDock() { state = standard(); save(); apply(); }
/** For left-handed use: what was on one side goes to the other. */
export function swapSides() { const { cols: c, w } = state; state.cols = { l1: c.r1, l2: c.r2, r2: c.l2, r1: c.l1 }; state.w = { l1: w.r1, l2: w.r2, r2: w.l2, r1: w.l1 }; save(); apply(); }
