/* Shortcuts: the starting set follows the owner's SAI 2 setup; every one can be changed.
 * Only differences from the starting set are stored.
 */
import { $, el, icon, app } from './app.js';

const STORE = 'nx-402.keys.v1';

/** id → [label, group]. Tools are added at start (see registerTools). */
export const COMMANDS = {
  newCanvas: ['New canvas', 'File'], open: ['Open image or PSD', 'File'], openAsLayer: ['Add image as layer', 'File'], fromClipboard: ['New canvas from clipboard', 'File'],
  savePsd: ['Save PSD', 'File'], savePsdAs: ['Save PSD as…', 'File'], savePsd16: ['Save PSD with 16 bits…', 'File'], savePsdCmyk: ['Save a CMYK copy (PSD)…', 'File'], recent: ['Recent files', 'File'], exportPng: ['Export PNG', 'File'], exportJpg: ['Export JPEG', 'File'], exportWebp: ['Export WebP', 'File'], collageBoard: ['Open the collage board', 'File'],
  undo: ['Undo', 'Edit'], redo: ['Redo', 'Edit'], cut: ['Cut', 'Edit'], copy: ['Copy', 'Edit'], copyMerged: ['Copy merged', 'Edit'], paste: ['Paste', 'Edit'],
  fill: ['Fill with color', 'Edit'], clearLayer: ['Clear', 'Edit'], transform: ['Transform', 'Edit'], warp: ['Mesh warp', 'Edit'],
  paper: ['Canvas background', 'Canvas'], backChecker: ['Background: light squares', 'Canvas'], backCheckerDark: ['Background: dark squares', 'Canvas'], backWhite: ['Background: white', 'Canvas'], backBlack: ['Background: black', 'Canvas'], backGray: ['Background: gray', 'Canvas'], backColor: ['Background: a color', 'Canvas'], canvasSize: ['Canvas size', 'Canvas'], imageSize: ['Image size', 'Canvas'], cropToSelection: ['Crop to selection', 'Canvas'], turnCw: ['Turn canvas right', 'Canvas'], turnCcw: ['Turn canvas left', 'Canvas'], mirrorCanvas: ['Mirror canvas', 'Canvas'], flipCanvas: ['Flip canvas upside down', 'Canvas'],
  addLayer: ['New layer', 'Layer'], addFolder: ['New folder', 'Layer'], groupLayer: ['Put layer in a folder', 'Layer'], ungroup: ['Ungroup folder', 'Layer'], duplicateLayer: ['Copy layer', 'Layer'], removeLayer: ['Delete layer', 'Layer'],
  transferDown: ['Transfer painting down', 'Layer'], mergeDown: ['Merge down', 'Layer'], mergeVisible: ['Merge visible layers', 'Layer'], flatten: ['Flatten image', 'Layer'],
  addMask: ['Add mask', 'Layer'], applyMask: ['Apply mask', 'Layer'], removeMask: ['Delete mask', 'Layer'], editMask: ['Switch between layer and mask', 'Layer'], effects: ['Layer effects', 'Layer'], rasterize: ['Convert to pixels', 'Layer'], lumToOpacity: ['Luminance to opacity', 'Layer'],
  addAdjust: ['New adjustment layer', 'Layer'], editAdjust: ['Adjustment settings', 'Layer'], lockPaint: ['Lock painting', 'Layer'], lockMove: ['Lock moving', 'Layer'], setSource: ['Use as reference layer', 'Layer'],
  toggleClip: ['Clipping group', 'Layer'], toggleLockAlpha: ['Preserve opacity', 'Layer'], toggleVisible: ['Show or hide layer', 'Layer'], openFolder: ['Open or close folder', 'Layer'],
  layerUp: ['Move layer up', 'Layer'], layerDown: ['Move layer down', 'Layer'], layerTop: ['Move layer to the top', 'Layer'], layerBottom: ['Move layer to the bottom', 'Layer'], selectUp: ['Select layer above', 'Layer'], selectDown: ['Select layer below', 'Layer'],
  mirrorLayer: ['Mirror layer', 'Layer'], flipLayer: ['Flip layer upside down', 'Layer'],
  selectAll: ['Select all', 'Select'], deselect: ['Deselect', 'Select'], reselect: ['Select again', 'Select'], invertSelection: ['Invert selection', 'Select'], selectLayer: ['Select from layer opacity', 'Select'], hideSelection: ['Show or hide selection outline', 'Select'], growSelection: ['Expand selection 1 px', 'Select'], shrinkSelection: ['Contract selection 1 px', 'Select'], growBy: ['Expand or contract by…', 'Select'], featherBy: ['Feather…', 'Select'], strokeSelection: ['Outline selection', 'Select'],
  zoomIn: ['Zoom in', 'View'], zoomOut: ['Zoom out', 'View'], zoom100: ['Actual pixels', 'View'], fit: ['Fit to window', 'View'], rotateCw: ['Rotate view right', 'View'], rotateCcw: ['Rotate view left', 'View'], resetAngle: ['Reset angle', 'View'], resetPosition: ['Reset position', 'View'], flipView: ['Mirror view', 'View'],
  symmetry: ['Symmetry', 'View'], ruler: ['Rulers and perspective', 'View'], addRuler: ['New ruler', 'Layer'], toggleRuler: ['Turn ruler on or off', 'View'], grid: ['Grid', 'View'],
  panUp: ['Scroll up', 'View'], panDown: ['Scroll down', 'View'], panLeft: ['Scroll left', 'View'], panRight: ['Scroll right', 'View'],
  history: ['History', 'Window'], timelapse: ['Timelapse', 'Window'], reference: ['Reference picture', 'Window'], scratch: ['Scratch pad', 'Window'], straight: ['Straight lines', 'Color and brush'], autoTone: ['Auto Tone', 'Filter'], autoColor: ['Auto Color', 'Filter'],
  togglePanels: ['Show or hide panels', 'Window'], fullscreen: ['Full screen', 'Window'], nextTab: ['Next tab', 'Window'], prevTab: ['Previous tab', 'Window'], closeTab: ['Close tab', 'Window'], shortcuts: ['Keyboard shortcuts', 'Window'], palette: ['Find a command', 'Window'],
  swapColors: ['Swap colors', 'Color and brush'], transparent: ['Paint with transparency', 'Color and brush'], sizeUp: ['Bigger brush', 'Color and brush'], sizeDown: ['Smaller brush', 'Color and brush'],
  holdSize: ['Hold and drag: brush size', 'Hold a key'], holdPick: ['Hold and drag: pick a color', 'Hold a key'], holdRotate: ['Hold and drag: rotate the view', 'Hold a key'], holdZoom: ['Hold and drag: zoom', 'Hold a key'], holdPan: ['Hold and drag: move the view (Space too)', 'Hold a key'],
  selectionToLayer: ['Selection to a new layer', 'Select'], split: ['Split color and texture…', 'Filter'], second: ['Second view', 'Window'], tablet: ['Tablet and pen buttons', 'Window'],
  'card:color': ['Fold or open Color', 'Window'], 'card:tools': ['Fold or open Tools', 'Window'], 'card:brush': ['Fold or open Brush', 'Window'], 'card:navigator': ['Fold or open Navigator', 'Window'], 'card:layers': ['Fold or open Layers', 'Window'], swapSides: ['Swap the panels of both sides', 'Window'], resetPanels: ['Put the panels back in place', 'Window'],
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`density${i}`, [`Density ${i ? i * 10 : 100}%`, 'Color and brush']])),
  nudgeUp: ['Move 1 px up', 'Move'], nudgeDown: ['Move 1 px down', 'Move'], nudgeLeft: ['Move 1 px left', 'Move'], nudgeRight: ['Move 1 px right', 'Move'],
  nudgeUp8: ['Move 8 px up', 'Move'], nudgeDown8: ['Move 8 px down', 'Move'], nudgeLeft8: ['Move 8 px left', 'Move'], nudgeRight8: ['Move 8 px right', 'Move']
};

const DEFAULTS = {
  newCanvas: ['ctrl+n', 'alt+n'], open: ['ctrl+o'], fromClipboard: ['ctrl+b'], savePsd: ['ctrl+s'], exportPng: ['ctrl+shift+s'],
  undo: ['ctrl+z'], redo: ['ctrl+y', 'ctrl+shift+z'], cut: ['ctrl+x'], copy: ['ctrl+c'], copyMerged: ['ctrl+shift+c'], paste: ['ctrl+v'], fill: ['alt+delete'], clearLayer: ['delete'], transform: ['ctrl+t', 'alt+t'],
  transferDown: ['f'], mergeDown: ['ctrl+e'], layerUp: ['ctrl+['], layerDown: ['ctrl+]'], layerTop: ['ctrl+shift+['], layerBottom: ['ctrl+shift+]'], selectUp: ['alt+[', 'alt+shift+['], selectDown: ['alt+]', 'alt+shift+]'], openFolder: ['alt+\\'], groupLayer: ['ctrl+g'], ungroup: ['ctrl+shift+g'],
  selectAll: ['ctrl+a'], deselect: ['ctrl+d'], reselect: ['ctrl+shift+d'], invertSelection: ['ctrl+shift+i'], hideSelection: ['ctrl+h'], growSelection: ['ctrl+i'], shrinkSelection: ['ctrl+j'],
  'filter:hueSat': ['ctrl+u'], 'filter:levels': ['ctrl+l'], 'filter:curves': ['ctrl+m'],
  zoomIn: ['pageup', 'ctrl+='], zoomOut: ['pagedown', 'ctrl+-'], zoom100: ['ctrl+alt+0'], fit: ['ctrl+0'], rotateCcw: ['shift+pageup'], rotateCw: ['shift+pagedown'], resetAngle: ['shift+home'], resetPosition: ['home'], flipView: ['h'], toggleRuler: ['ctrl+r'],
  panUp: ['arrowup'], panDown: ['arrowdown'], panLeft: ['arrowleft'], panRight: ['arrowright'],
  togglePanels: ['tab'], fullscreen: ['f11', 'shift+tab'], nextTab: ['ctrl+tab', 'alt+pagedown'], prevTab: ['ctrl+shift+tab', 'alt+pageup'], closeTab: ['ctrl+w', 'alt+w'], shortcuts: ['f1'], palette: ['ctrl+k'],
  holdSize: ['d'], swapColors: ['x'], transparent: ['-'], sizeDown: ['[', 'shift+z'], sizeUp: [']', 'shift+x'],
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`density${i}`, [`${i}`]])),
  nudgeUp: ['ctrl+arrowup'], nudgeDown: ['ctrl+arrowdown'], nudgeLeft: ['ctrl+arrowleft'], nudgeRight: ['ctrl+arrowright'], nudgeUp8: ['ctrl+shift+arrowup'], nudgeDown8: ['ctrl+shift+arrowdown'], nudgeLeft8: ['ctrl+shift+arrowleft'], nudgeRight8: ['ctrl+shift+arrowright']
};
/** The browser keeps these for itself in a normal tab; an installed app or full screen gets more of them. */
const RESERVED = new Set(['ctrl+n', 'ctrl+t', 'ctrl+w', 'ctrl+shift+n', 'ctrl+shift+t', 'ctrl+shift+w', 'ctrl+tab', 'ctrl+shift+tab', 'alt+f4', 'ctrl+pageup', 'ctrl+pagedown']);

let own = {}; let byCombo = new Map(); let byId = new Map();
try { own = JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch { own = {}; }

function rebuild() {
  byCombo = new Map(); byId = new Map();
  for (const id of new Set([...Object.keys(COMMANDS), ...Object.keys(DEFAULTS)])) { const list = Array.isArray(own[id]) ? own[id] : DEFAULTS[id] || []; byId.set(id, list); for (const c of list) if (!byCombo.has(c)) byCombo.set(c, id); }
}
export function registerCommand(id, label, group, keys = []) { COMMANDS[id] = [label, group]; if (keys.length) DEFAULTS[id] = keys; rebuild(); }
export function forgetCommand(id) { delete COMMANDS[id]; delete DEFAULTS[id]; delete own[id]; store(); }
export const commandFor = (combo) => byCombo.get(combo);
export const keysFor = (id) => byId.get(id) || [];
function store() { try { localStorage.setItem(STORE, JSON.stringify(own)); } catch { /* storage unavailable */ } rebuild(); app.syncTools(); }

export function setKeys(id, list) {
  const base = DEFAULTS[id] || []; if (JSON.stringify(base) === JSON.stringify(list)) delete own[id]; else own[id] = list;
  store();
}
/** Gives a combination to one command and takes it from any other. */
export function assign(id, combo) {
  const other = byCombo.get(combo); if (other && other !== id) setKeys(other, keysFor(other).filter((c) => c !== combo));
  if (!keysFor(id).includes(combo)) setKeys(id, [...keysFor(id), combo]);
  return other && other !== id ? other : null;
}
export function resetKeys() { own = {}; store(); }

const NAMES = { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→', pageup: 'Page Up', pagedown: 'Page Down', delete: 'Del', '-': '−', ' ': 'Space' };
export const pretty = (combo) => { const plus = combo.endsWith('++'); return (plus ? [...combo.slice(0, -2).split('+'), '+'] : combo.split('+')).map((k) => NAMES[k] || (k.length === 1 ? k.toUpperCase() : k[0].toUpperCase() + k.slice(1))).join(' + '); };
export const hint = (id) => { const k = keysFor(id)[0]; return k ? ` (${pretty(k)})` : ''; };

/** "ctrl+alt+shift+key". Punctuation goes by the character, so it works on any keyboard layout. */
export function comboOf(e) {
  let key = e.key.toLowerCase(); const typed = key.length === 1 && !/[a-z0-9]/.test(key) && '[]-=\\,.;/\'`'.includes(key);
  if (!typed) { const m = /^(?:Key|Digit)(.)$/.exec(e.code); if (m && !/^[a-z0-9]$/.test(key)) key = m[1].toLowerCase(); else key = { BracketLeft: '[', BracketRight: ']', Backslash: '\\' }[e.code] || key; }
  const altGr = typed && e.getModifierState('AltGraph'); // AltGr is how some layouts type [ and ]
  return `${(e.ctrlKey || e.metaKey) && !altGr ? 'ctrl+' : ''}${e.altKey && !altGr ? 'alt+' : ''}${e.shiftKey ? 'shift+' : ''}${key}`;
}

// --- Shortcut window ----------------------------------------------------------
let waiting = null; let note = '';
export function openShortcuts() {
  const d = $('keysDialog'); $('keysSearch').value = ''; waiting = null; note = ''; paint(); if (!d.open) d.showModal(); $('keysSearch').focus();
}
function paint() {
  const q = $('keysSearch').value.trim().toLowerCase(); const groups = new Map();
  for (const [id, [label, group]] of Object.entries(COMMANDS)) {
    const keys = keysFor(id); if (q && !`${label} ${group} ${keys.map(pretty).join(' ')} ${keys.join(' ')}`.toLowerCase().includes(q)) continue;
    if (!groups.has(group)) groups.set(group, []); groups.get(group).push([id, label, keys]);
  }
  $('keysList').replaceChildren(...[...groups].map(([g, rows]) => el('section', {}, el('h3', {}, g), ...rows.map(([id, label, keys]) => el('div', { class: `key-row${own[id] ? ' changed' : ''}`, 'data-id': id }, el('span', {}, label),
    el('div', { class: 'key-set' }, ...keys.map((c) => el('button', { type: 'button', class: 'key-chip', title: 'Remove this shortcut', onclick: () => { setKeys(id, keysFor(id).filter((k) => k !== c)); note = `Removed ${pretty(c)} from "${label}".`; paint(); } }, pretty(c), icon('close', 'x'))),
      waiting === id ? el('span', { class: 'key-chip wait' }, 'Press the keys…') : el('button', { type: 'button', class: 'key-add', title: `Add a shortcut for ${label}`, 'aria-label': `Add a shortcut for ${label}`, onclick: () => { waiting = id; note = 'Press the new combination. Esc cancels.'; paint(); } }, icon('add', 'x')),
      own[id] && el('button', { type: 'button', class: 'key-add', title: 'Back to the original', 'aria-label': `Restore ${label}`, onclick: () => { for (const c of DEFAULTS[id] || []) { const o = byCombo.get(c); if (o && o !== id) setKeys(o, keysFor(o).filter((k) => k !== c)); } setKeys(id, DEFAULTS[id] || []); note = `Restored "${label}".`; paint(); } }, icon('undo', 'x'))))))));
  if (!groups.size) $('keysList').append(el('p', { class: 'dialog-note' }, 'Nothing matches that search.'));
  $('keysNote').textContent = note || 'Click + to add a combination, or a key to remove it.';
}
export function initShortcuts() {
  rebuild();
  $('keysSearch').addEventListener('input', paint);
  $('keysReset').addEventListener('click', () => { resetKeys(); note = 'All shortcuts are back to the original set.'; paint(); });
  $('keysDialog').addEventListener('keydown', (e) => {
    if (!waiting) return;
    e.preventDefault(); e.stopPropagation();
    if (['Control', 'Alt', 'Shift', 'Meta', 'AltGraph'].includes(e.key)) return;
    const id = waiting; waiting = null;
    if (e.key === 'Escape') { note = ''; paint(); return; }
    const combo = comboOf(e); const taken = assign(id, combo);
    note = `${pretty(combo)} now runs "${COMMANDS[id][0]}".${taken ? ` It was taken from "${COMMANDS[taken]?.[0] || taken}".` : ''}${RESERVED.has(combo) ? ' In a normal browser tab the browser may keep this one for itself; the installed app can use more of them.' : ''}`;
    paint();
  }, true);
  $('keysDialog').addEventListener('cancel', (e) => { if (waiting) e.preventDefault(); });
}

// --- Command finder -------------------------------------------------------------
export function openPalette() {
  const d = $('paletteDialog'); const input = $('paletteInput'); const list = $('paletteList'); let at = 0; let found = [];
  const show = () => {
    const q = input.value.trim().toLowerCase().split(/\s+/); found = Object.entries(COMMANDS).filter(([, [l, g]]) => q.every((w) => `${l} ${g}`.toLowerCase().includes(w))).slice(0, 9); at = Math.min(at, Math.max(0, found.length - 1));
    list.replaceChildren(...found.map(([id, [l, g]], i) => el('button', { type: 'button', class: i === at ? 'on' : '', onclick: () => go(i) }, el('span', {}, l), el('small', {}, g), el('kbd', {}, keysFor(id)[0] ? pretty(keysFor(id)[0]) : ''))));
  };
  const go = (i) => { const f = found[i]; d.close(); if (f) app.run(f[0]); };
  input.value = ''; input.oninput = () => { at = 0; show(); };
  input.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'ArrowDown') { at = Math.min(found.length - 1, at + 1); show(); e.preventDefault(); } if (e.key === 'ArrowUp') { at = Math.max(0, at - 1); show(); e.preventDefault(); } if (e.key === 'Enter') { e.preventDefault(); go(at); } };
  show(); d.showModal(); input.focus();
}
