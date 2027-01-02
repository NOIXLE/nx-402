/* Collage inside a painting: torn pieces are normal layers in a folder marked `collage`.
 * The folder gives the whole sheet one shadow, and grabbing a piece raises it (Arrange tool).
 */
import { app, el, labelOf, Raster } from './app.js';
import { generateScrapCanvas } from '../tear-engine.js';

export const TEAR_FIELDS = [
  { key: 'rough', label: 'Roughness', type: 'range', min: 10, max: 100, value: 58, unit: '%' }, { key: 'border', label: 'Paper edge', type: 'range', min: 2, max: 28, value: 11, unit: ' px' },
  { key: 'fibers', label: 'Fibers', type: 'range', min: 0, max: 100, value: 0, unit: '%' }, { key: 'noise', label: 'Paper grain', type: 'range', min: 0, max: 100, value: 65, unit: '%' },
  { key: 'layer', label: 'Only the active layer', type: 'check', value: false, title: 'Off: tears what you see' }
];
/** One soft shadow under the whole collage, sized from the canvas. */
export function sheetShadow(w, h) { const u = Math.min(w, h) / 1000; return { x: Math.max(1, Math.round(2.4 * u)), y: Math.max(1, Math.round(4.8 * u)), blur: Math.max(1, 6 * u), opacity: 0.32, color: [0.18, 0.13, 0.09] }; }

/** The collage folder pieces go to: the active one, the last one, or a new one. */
export function collageFolder(doc) {
  for (let l = doc.active; l; l = doc.get(l.parent)) if (l.kind === 'folder' && l.collage) return l;
  const old = [...doc.layers].reverse().find((l) => l.collage); if (old) return old;
  const f = doc.makeLayer({ kind: 'folder', name: 'Collage', collage: true, mode: 'normal', fx: { shadow: sheetShadow(doc.width, doc.height) } });
  doc.change(() => { doc.layers = [...doc.layers, f]; }); return f;
}
/** Adds canvases as pieces: [{ canvas, x, y, name }]. One undo step. */
export function addPieces(doc, pieces) {
  let last = null;
  doc.together(() => {
    const f = collageFolder(doc);
    const made = pieces.map(({ canvas, x, y, name }) => { const g = canvas.getContext('2d', { willReadFrequently: true }); const { data } = g.getImageData(0, 0, canvas.width, canvas.height); return doc.makeLayer({ name, parent: f.id, ...doc.placed(Math.round(x), Math.round(y), canvas.width, canvas.height, (r, X, Y) => r.putRGBA8(data, canvas.width, canvas.height, X, Y)) }); });
    doc.change(() => { doc.layers = [...doc.layers, ...made]; last = made.at(-1); doc.activeId = last.id; doc.onMask = false; });
  });
  doc.dirtyAll(); return last;
}

/** Tears the circled area out of the picture and drops it in the chosen painting. */
export function tear(points, o) {
  const { doc, view, state } = app; if (points.length < 8) return;
  let image = view.sheet; const only = o.layer && doc.active?.raster; view.render();
  if (only) { image = document.createElement('canvas'); image.width = doc.width; image.height = doc.height; image.getContext('2d').putImageData(new ImageData(only.toRGBA8(), doc.width, doc.height), 0, 0); }
  const pts = points.map(([x, y]) => ({ x, y }));
  const out = generateScrapCanvas(image, doc.width, doc.height, pts, (Math.random() * 1e9) | 0, { roughness: o.rough / 100, borderWidth: o.border, fiberStrength: o.fibers / 100, noiseStrength: o.noise / 100 });
  if (!out) { app.toast('Circle a bigger area', 'warn'); return; }
  const xs = pts.map((p) => p.x); const ys = pts.map((p) => p.y); const cx = (Math.min(...xs) + Math.max(...xs)) / 2; const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const to = app.tabs.find((t) => t.id === state.tearTo && t.doc && t !== app.tab); const dest = to?.doc || doc;
  // In another painting the piece lands near the middle, a little apart from the previous one
  const n = dest.layers.length; const at = to ? [dest.width / 2 + Math.cos(n * 2.4) * dest.width * 0.16, dest.height / 2 + Math.sin(n * 2.4) * dest.height * 0.16] : [cx, cy];
  addPieces(dest, [{ canvas: out, x: at[0] - out.width / 2, y: at[1] - out.height / 2, name: 'Torn piece' }]);
  if (to) { app.saveTab(to); app.toast(`Piece added to "${labelOf(to)}"`, 'success'); } else app.changed();
}
/** Where torn pieces go, for the left panel. */
export function tearPanel() {
  const others = app.tabs.filter((t) => t.doc && t !== app.tab); const s = el('select', { class: 'field-select', 'aria-label': 'Send pieces to' }); s.append(new Option('This painting', '')); for (const t of others) s.append(new Option(labelOf(t), t.id));
  s.value = others.some((t) => t.id === app.state.tearTo) ? app.state.tearTo : ''; s.addEventListener('change', () => { app.state.tearTo = s.value; s.blur(); });
  return [el('label', { class: 'param wide' }, el('span', {}, 'Send to'), s), el('p', { class: 'tip' }, 'Open a photo in its own tab and send the pieces to your collage tab.')];
}

/** Pieces sent from the collage board (see js/bridge.js). */
export function receiveBoard({ width, height, pieces }) {
  const list = pieces.map((p) => { const c = document.createElement('canvas'); c.width = p.bitmap.width; c.height = p.bitmap.height; c.getContext('2d').drawImage(p.bitmap, 0, 0); p.bitmap.close(); return { canvas: c, x: p.x, y: p.y, name: p.name }; });
  app.openTab({ name: 'Collage', unsaved: true, width, height, prepare: (doc) => { doc.fill([1, 1, 1]); addPieces(doc, list); doc.undoStack.length = 0; } });
}
