/* Help for setting up the buttons of a tablet and its pen: what to assign, with the shortcuts in use
 * right now, and a tester that says what each button really sends.
 */
import { el } from './app.js';
import { openPanel, panelOpen } from './panels.js';
import { keysFor, commandFor, comboOf, pretty, COMMANDS } from './keys.js';

const KEYS = [['undo', 'Undo'], ['redo', 'Redo'], ['holdSize', 'Brush size: hold it and drag'], ['Space', 'Move the canvas: hold it and drag'], ['tool:eraser', 'Eraser: hold it to erase, let go to return'], ['swapColors', 'Switch to the second color'], ['flipView', 'Mirror the view'], ['clearLayer', 'Clear the layer']];
const PEN = [['Right click', 'Pick a color from the canvas'], ['holdSize', 'Brush size: hold it and drag']];
let heard = null;
const keyOf = (id) => (/^[A-Z]/.test(id) ? id : keysFor(id)[0] ? pretty(keysFor(id)[0]) : 'no key yet');

export function openTablet() {
  heard = el('p', { class: 'heard', 'aria-live': 'polite' }, 'Press a button of the tablet, or touch here with a pen button held.'); const table = (rows) => el('div', { class: 'tablet-list' }, ...rows.map(([id, what], i) => el('div', {}, el('i', {}, String(i + 1)), el('span', {}, what), el('kbd', {}, keyOf(id)))));
  openPanel({ id: 'tablet', title: 'Tablet and pen buttons', rows: [heard, el('h3', { class: 'param-head' }, 'Pen buttons'), table(PEN), el('h3', { class: 'param-head' }, 'Keys on the tablet'), table(KEYS), el('p', { class: 'tip' }, 'Assign these keys in the driver of your tablet. If you change a shortcut here (F1), this list follows it.')] });
}
const say = (text) => { if (heard) heard.textContent = text; };
window.addEventListener('keydown', (e) => {
  if (!panelOpen('tablet') || e.repeat) return; if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) { say(`${e.key} is held`); return; }
  const combo = comboOf(e); const id = commandFor(combo); say(`${pretty(combo)}: ${e.code === 'Space' ? 'move the canvas' : id ? COMMANDS[id][0] : 'nothing assigned'}`);
}, true);
window.addEventListener('pointerdown', (e) => {
  if (!panelOpen('tablet') || e.pointerType !== 'pen') return; const what = { 0: 'Pen tip', 1: 'Middle click: move the canvas', 2: 'Right click: pick a color', 5: 'Eraser end' }[e.button] || `Button ${e.button}`; say(`${what}. Pressure ${Math.round(e.pressure * 100)}%, tilt ${Math.round(Math.hypot(e.tiltX || 0, e.tiltY || 0))}°`);
}, true);
