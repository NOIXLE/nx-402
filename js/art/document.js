/* A painting: layer tree, selection, compositing and undo. No DOM in this file.
 *
 * `layers` is one list from bottom to top. Folders are entries too; `parent` says which
 * folder an entry is in (0 = none), and the order among entries of the same folder is
 * their order in the list. Selecting never changes the order: only explicit moves do.
 * The one exception is a folder marked `collage`: see raiseInCollage.
 */
import { Raster, TILE, ONE, SOLID, tileKey, keyX, keyY, maskAt, isOpaque } from './tiles.js';
import { blendBuffer } from './blend.js';
import { renderLines, mapLines } from './lines.js';
import { effectReach, paintUnder, paintInside } from './effects.js';
import { FILTERS, runFilter } from './filters.js';
import { moveRuler, moveMeasure } from './guides.js';

const PX = TILE * TILE;
const UNDO_STEPS = 100;
const UNDO_BYTES = 600 * 1024 * 1024;
const COVER = 2000; // cached tiles, 64 KB each
const REACH = 8000; // how far past the canvas paint is kept, unless the canvas itself is bigger
/** What decides how an entry looks. The rest (name, locks…) never needs a redraw. */
const LOOK = ['id', 'kind', 'parent', 'visible', 'opacity', 'mode', 'clip', 'adjust', 'mask', 'maskOn', 'fx', 'raster'];
const alike = (a, b) => LOOK.every((k) => a[k] === b[k]);

/** Text settings moved to another place, with the line it follows. */
export const movedText = (t, dx, dy) => ({ ...t, x: t.x + dx, y: t.y + dy, ...(t.path?.pts ? { path: { ...t.path, pts: t.path.pts.map(([x, y]) => [x + dx, y + dy]) } } : {}) });

export class ArtDocument {
  constructor(width, height, { empty = false } = {}) {
    this.width = width;
    this.height = height;
    this.layers = [];
    this.activeId = 0;
    /** Ids picked together in the layer list. Only counts while the active layer is one of them (see chosen). */
    this.picked = new Set();
    this.nextId = 1;
    /** Painting goes to the active layer's mask */
    this.onMask = false;
    /** @type {Raster | null} null = nothing selected, paint anywhere */
    this.selection = null;
    this.undoStack = [];
    this.redoStack = [];
    /** Names the present state. Undo brings back the earlier number, so it tells if anything differs from the saved file */
    this.rev = 0; this.revs = 0;
    this.edit = null;
    /** Tile keys whose composite is out of date */
    this.dirty = new Set();
    this.pool = [];
    this.memo = new Map();
    this.kids = null;
    /** Tiles already merged below the layer being painted; only valid during one pixel edit */
    this.below = new Map();
    this.belowEnd = 0;
    this.accum = new Float32Array(PX * 4);
    if (!empty) { const l = this.makeLayer(); this.layers = [l]; this.activeId = l.id; }
    this.dirtyAll();
  }

  get active() { return this.get(this.activeId); }
  get(id) { return this.layers.find((l) => l.id === id) || null; }
  /** Every entry picked in the layer list, bottom to top; just the active one most of the time. */
  get chosen() { const a = this.active; if (!a) return []; return this.picked.size > 1 && this.picked.has(a.id) ? this.layers.filter((l) => this.picked.has(l.id)) : [a]; }
  /** The same without what is inside a picked folder: it goes along with the folder. */
  get chosenRoots() { const all = this.chosen; return all.filter((l) => !all.some((f) => f !== l && this.isInside(l.id, f.id))); }
  indexOf(id) { return this.layers.findIndex((l) => l.id === id); }
  /** What brushes paint on: the layer's pixels or its mask. Null for folders without a mask in use. */
  get target() { const l = this.active; if (!l) return null; return this.onMask && l.mask ? l.mask : l.raster; }

  makeLayer(props = {}) {
    const id = this.nextId++;
    const folder = props.kind === 'folder';
    return {
      id, kind: 'layer', name: `${folder ? 'Folder' : 'Layer'} ${id}`, parent: 0, visible: true, opacity: 1, mode: folder ? 'pass' : 'normal', clip: false,
      lockAlpha: false, lockPaint: false, lockMove: false, locked: false, source: false, adjust: null, mask: null, maskOn: true, fx: null, text: null, lines: null, open: true, collage: false,
      /** Paint outside the canvas: a raster with the same margin left and right, and above and below, so the canvas is in its middle (see margins). Never changed, only replaced. */
      beyond: null,
      raster: folder ? null : new Raster(this.width, this.height), ...props
    };
  }

  // --- Tree -------------------------------------------------------------------
  children(parent) {
    if (!this.kids || this.kids.of !== this.layers) {
      const map = new Map(); for (const l of this.layers) { if (!map.has(l.parent)) map.set(l.parent, []); map.get(l.parent).push(l); }
      let reach = 0; let plain = true;
      for (const l of this.layers) { reach = Math.max(reach, effectReach(l.fx)); if (l.kind !== 'layer' || l.mask || l.fx || l.adjust) plain = false; }
      this.kids = { of: this.layers, map, reach, plain };
    }
    return this.kids.map.get(parent) || [];
  }
  descendants(id) { return this.children(id).flatMap((l) => [l, ...this.descendants(l.id)]); }
  isInside(id, folder) { for (let l = this.get(id); l; l = this.get(l.parent)) if (l.parent === folder) return true; return false; }
  isLocked(l) { return this.held(l, 'locked'); }
  /** A lock on the entry itself or on a folder around it: 'locked', 'lockPaint' or 'lockMove'. */
  held(l, lock) { for (let n = l; n; n = this.get(n.parent)) if (n[lock]) return true; return false; }
  isVisible(l) { for (let n = l; n; n = this.get(n.parent)) if (!n.visible) return false; return true; }
  /** The layer itself, or every layer inside a folder. */
  pixelLayers(l) { return l.kind === 'folder' ? this.descendants(l.id).filter((d) => d.kind === 'layer') : [l]; }

  // --- Undo -------------------------------------------------------------------
  /** Pixel edits: every tile of the raster about to change is kept once. */
  beginPixels(raster = this.target) {
    this.endPixels();
    const before = new Map();
    raster.onTouch = (key, tile) => { if (!before.has(key)) before.set(key, tile ? tile.slice() : null); };
    this.edit = { raster, before };
    this.below.clear();
    // Everything under the painted layer, at the top level, can't change during the stroke
    this.belowEnd = 0;
    let l = this.layers.find((n) => n.raster === raster || n.mask === raster);
    while (l?.parent) l = this.get(l.parent);
    if (l) { const top = this.children(0); let i = top.indexOf(l); while (i > 0 && top[i].clip) i--; this.belowEnd = i; }
  }

  /** Closes the pixel edit. Returns true if something was stored. */
  endPixels() {
    const e = this.edit;
    if (!e) return false;
    this.edit = null; this.below.clear(); e.raster.onTouch = null;
    if (!e.before.size) return false;
    e.raster.prune([...e.before.keys()]);
    this.push({ type: 'pixels', raster: e.raster, tiles: e.before });
    return true;
  }

  /** Swaps the whole contents of a raster as one undo step. The old tiles go to the history as they are: nothing is copied. */
  replacePixels(raster, next) {
    this.endPixels(); const before = new Map(); const { tiles } = raster;
    for (const [key, tile] of tiles) if (next.get(key) !== tile) before.set(key, tile);
    for (const key of next.keys()) if (!tiles.has(key)) before.set(key, null);
    if (!before.size) return false;
    for (const key of before.keys()) { const t = next.get(key); if (t) tiles.set(key, t); else tiles.delete(key); this.dirty.add(key); }
    raster.version++; this.push({ type: 'pixels', raster, tiles: before }); return true;
  }

  cancelPixels() {
    const e = this.edit;
    if (!e) return;
    this.edit = null; this.below.clear(); e.raster.onTouch = null;
    this.swapTiles(e.raster, e.before);
  }

  push(step) {
    step.name ??= this.note || (step.type === 'list' ? 'Layer settings' : 'Paint'); // for the history list
    step.was = this.rev; this.rev = ++this.revs;
    this.undoStack.push(step);
    this.redoStack.length = 0;
    let bytes = 0;
    for (let i = this.undoStack.length - 1; i >= 0; i--) {
      bytes += stepBytes(this.undoStack[i]);
      if (this.undoStack.length - i > UNDO_STEPS || bytes > UNDO_BYTES) { this.undoStack.splice(0, i + 1); break; }
    }
  }

  swapTiles(raster, tiles) {
    const other = new Map();
    for (const [key, tile] of tiles) {
      other.set(key, raster.tiles.get(key) || null);
      if (tile) raster.tiles.set(key, tile); else raster.tiles.delete(key);
      this.dirty.add(key);
    }
    raster.version++;
    return other;
  }

  /** Everything except pixels. Rasters are shared, not copied: pixel steps restore their contents. */
  listState() { return { layers: this.layers.map((l) => ({ ...l })), activeId: this.activeId, width: this.width, height: this.height, selection: this.selection, onMask: this.onMask }; }

  /** Runs a change to the list, properties, selection or canvas size as one undo step. */
  change(fn, tag = null) {
    this.endPixels();
    const before = this.listState();
    const result = fn();
    this.kids = null; this.dirtySince(before);
    const top = this.undoStack.at(-1);
    if (tag && top?.tag === tag && !this.redoStack.length) { this.rev = ++this.revs; return result; } // dragging one slider is one step
    this.push({ type: 'list', state: before, tag });
    return result;
  }

  /** Changes the rulers as one undo step. fn(guides) may edit them in place. */
  changeRulers(fn, tag = null) {
    this.endPixels(); const g = this.guides; const { rulers, rulerId } = g; g.rulers = structuredClone(rulers); const result = fn(g);
    const top = this.undoStack.at(-1); if (tag && top?.tag === tag && !this.redoStack.length) { this.rev = ++this.revs; return result; }
    this.push({ type: 'rulers', rulers, rulerId, tag, name: this.note || 'Ruler' }); return result;
  }

  /** Changes the measurements as one undo step. fn(guides) may edit them in place. */
  changeMeasures(fn, tag = null) {
    this.endPixels(); const g = this.guides;
    const measures = structuredClone(g.measures || []); const measureId = g.measureId || 0; const measureScale = g.measureScale ? structuredClone(g.measureScale) : null;
    g.measures = structuredClone(measures); g.measureId = measureId; g.measureScale = measureScale ? structuredClone(measureScale) : null;
    const result = fn(g);
    const top = this.undoStack.at(-1); if (tag && top?.tag === tag && !this.redoStack.length) { this.rev = ++this.revs; return result; }
    this.push({ type: 'measures', measures, measureId, measureScale, tag, name: this.note || 'Measure' }); return result;
  }

  /** Ends the merging of repeated changes (call when a slider is released). */
  settle() { const top = this.undoStack.at(-1); if (top) top.tag = null; }

  travel(from, to) {
    this.endPixels();
    const step = from.pop();
    if (!step) return false;
    const { rev } = this; this.rev = step.was;
    to.push({ ...this.applyStep(step), name: step.name, was: rev });
    return true;
  }

  applyStep(step) {
    if (step.type === 'group') return { type: 'group', steps: step.steps.map((s) => this.applyStep(s)).reverse() };
    if (step.type === 'rulers') { const g = this.guides; const now = { type: 'rulers', rulers: g.rulers, rulerId: g.rulerId }; g.rulers = step.rulers; g.rulerId = step.rulerId; return now; }
    if (step.type === 'measures') { const g = this.guides; const now = { type: 'measures', measures: g.measures || [], measureId: g.measureId || 0, measureScale: g.measureScale || null }; g.measures = step.measures; g.measureId = step.measureId; g.measureScale = step.measureScale; return now; }
    if (step.type === 'pixels') return { type: 'pixels', raster: step.raster, tiles: this.swapTiles(step.raster, step.tiles) };
    const now = this.listState();
    Object.assign(this, step.state);
    this.kids = null; this.dirtySince(now);
    return { type: 'list', state: now };
  }

  undo() { return this.travel(this.undoStack, this.redoStack); }
  redo() { return this.travel(this.redoStack, this.undoStack); }

  /** Makes everything `fn` stores a single undo step. */
  together(fn) {
    this.endPixels();
    const own = Object.hasOwn(this, 'push'); const outer = this.push; const steps = [];
    this.push = (s) => steps.push(s);
    try { fn(); this.endPixels(); } finally { if (own) this.push = outer; else delete this.push; }
    if (steps.length) this.push({ type: 'group', steps: steps.reverse() });
    return steps.length > 0;
  }

  // --- Layers -----------------------------------------------------------------
  /** Puts new entries right above the active one, in the same folder (or inside an open folder). */
  insert(entries) {
    const a = this.active;
    const into = a?.kind === 'folder' && a.open && !entries.some((e) => e.kind === 'folder') ? a.id : a?.parent || 0;
    const at = a && into === a.parent ? this.indexOf(a.id) + 1 : this.layers.length;
    this.change(() => {
      const ids = new Set(entries.map((e) => e.id));
      for (const e of entries) if (!ids.has(e.parent)) e.parent = into;
      const next = [...this.layers]; next.splice(at, 0, ...entries); this.layers = next;
      this.activeId = entries.at(-1).id; this.onMask = false;
    });
    return entries.at(-1);
  }

  addLayer(props = {}) { return this.insert([this.makeLayer(props)]); }

  removeLayer(id = this.activeId) {
    const l = this.get(id); if (!l) return false;
    const gone = new Set([id, ...this.descendants(id).map((d) => d.id)]);
    const left = this.layers.filter((x) => !gone.has(x.id));
    if (!left.some((x) => x.kind === 'layer')) return false;
    const sib = this.children(l.parent); const i = sib.indexOf(l); const near = sib[i - 1] || sib[i + 1] || this.get(l.parent);
    this.change(() => { this.layers = left; if (gone.has(this.activeId)) this.activeId = (near && !gone.has(near.id) ? near : left.at(-1)).id; this.onMask = false; });
    return true;
  }

  /** Deletes several entries as one step. */
  removeLayers(ids) {
    if (ids.length === 1) return this.removeLayer(ids[0]);
    const gone = new Set(ids.flatMap((id) => [id, ...this.descendants(id).map((d) => d.id)])); const left = this.layers.filter((l) => !gone.has(l.id)); if (!left.some((l) => l.kind === 'layer')) return false;
    const low = this.layers.findIndex((l) => gone.has(l.id)); this.change(() => { this.layers = left; this.activeId = (left[low - 1] || left[0]).id; this.onMask = false; }); return true;
  }
  /** Copies several entries, each right above its original, and picks the copies. */
  duplicateLayers(ids) { const made = []; this.together(() => { for (const id of ids) made.push(this.duplicateLayer(id).id); }); this.picked = new Set(made); return made; }

  /** Moves entries into `parent`, together and in the order they have, right above `below` (0 = at the bottom). */
  placeAll(ids, parent, below) {
    if (ids.includes(parent) || ids.some((id) => this.isInside(parent, id))) return false;
    const sib = this.children(parent); if (ids.includes(below)) below = sib.slice(0, sib.findIndex((l) => l.id === below)).filter((l) => !ids.includes(l.id)).at(-1)?.id || 0;
    return this.together(() => { for (const id of ids) { this.place(id, parent, below); below = id; } });
  }
  /** One step up or down, or all the way, keeping the entries in order. */
  stepAll(ids, dir, far = false) {
    if (ids.length === 1) return this.step(ids[0], dir, far); const order = (dir > 0) !== far ? [...ids].reverse() : ids;
    return this.together(() => { for (const id of order) { const l = this.get(id); const sib = this.children(l.parent); if (far || !ids.includes(sib[sib.indexOf(l) + dir]?.id)) this.step(id, dir, far); } });
  }

  /** Copies a layer or a whole folder. */
  duplicateLayer(id = this.activeId) {
    const src = this.get(id); const list = [src, ...this.descendants(id)]; const ids = new Map();
    const copies = this.layers.filter((l) => list.includes(l)).map((l) => { const c = { ...l, id: this.nextId++, raster: l.raster?.clone() || null, mask: l.mask?.clone() || null }; ids.set(l.id, c.id); return c; });
    for (const c of copies) if (ids.has(c.parent)) c.parent = ids.get(c.parent);
    const top = copies.find((c) => c.id === ids.get(id)); top.name = `${src.name} copy`;
    this.change(() => { const next = [...this.layers]; next.splice(this.indexOf(id) + 1, 0, ...copies); this.layers = next; this.activeId = top.id; });
    return top;
  }

  /** Moves an entry into `parent`, right above sibling `below` (0 = at the bottom). */
  place(id, parent, below) {
    const l = this.get(id);
    if (!l || id === parent || this.isInside(parent, id) || below === id) return false;
    const sib = this.children(l.parent); const under = sib[sib.indexOf(l) - 1]?.id || 0;
    if (l.parent === parent && under === below) return false;
    this.change(() => {
      const next = this.layers.filter((x) => x.id !== id); const moved = { ...l, parent };
      if (below) next.splice(next.findIndex((x) => x.id === below) + 1, 0, moved);
      else { const first = next.findIndex((x) => x.parent === parent); next.splice(first < 0 ? next.length : first, 0, moved); }
      this.layers = next;
    });
    return true;
  }

  /** One step up or down among its siblings, or all the way. */
  step(id, dir, far = false) {
    const l = this.get(id); const sib = this.children(l.parent); const i = sib.indexOf(l); const to = far ? (dir > 0 ? sib.length - 1 : 0) : i + dir;
    if (to < 0 || to >= sib.length || to === i) return false;
    const rest = sib.filter((x) => x !== l);
    return this.place(id, l.parent, to ? rest[to - 1].id : 0);
  }

  /** Collage folders only: grabbing a piece of paper puts it on top. */
  raiseInCollage(id) {
    const l = this.get(id);
    return !!l && !!this.get(l.parent)?.collage && this.step(id, 1, true);
  }

  /** Wraps the active entry in a new folder. */
  group(id = this.activeId, props = {}) {
    const l = this.get(id); const f = this.makeLayer({ kind: 'folder', parent: l.parent, ...props });
    this.change(() => { const next = this.layers.map((x) => (x.id === id ? { ...x, parent: f.id, clip: false } : x)); next.splice(this.indexOf(id) + 1, 0, f); this.layers = next; this.activeId = f.id; });
    return f;
  }

  /** Gathers several entries in a new folder, where the highest one was. */
  groupAll(ids) {
    if (ids.length === 1) return this.group(ids[0]);
    const top = this.get(ids.at(-1)); const f = this.makeLayer({ kind: 'folder', parent: top.parent }); const inside = this.layers.filter((l) => ids.includes(l.id)).map((l, i) => ({ ...l, parent: f.id, clip: i ? l.clip : false }));
    this.change(() => { this.layers = this.layers.flatMap((l) => (l.id === top.id ? [...inside, f] : ids.includes(l.id) ? [] : [l])); this.activeId = f.id; this.onMask = false; }); return f;
  }

  ungroup(id = this.activeId) {
    const f = this.get(id); if (f?.kind !== 'folder') return false;
    const inside = this.children(id);
    this.change(() => {
      const next = []; for (const x of this.layers) { if (x.id === id) next.push(...inside.map((k) => ({ ...k, parent: f.parent }))); else if (x.parent !== id) next.push(x); }
      if (!next.length) next.push(this.makeLayer());
      this.layers = next; this.activeId = inside.at(-1)?.id || next.at(-1).id;
    });
    return true;
  }

  setProp(id, props, tag = null) { this.setProps([id], props, tag); }
  setProps(ids, props, tag = null) {
    this.change(() => { this.layers = this.layers.map((l) => (ids.includes(l.id) ? { ...l, ...props } : l)); }, tag);
  }

  addMask(id = this.activeId) {
    const l = this.get(id); if (!l || l.mask) return false;
    const mask = new Raster(this.width, this.height);
    if (this.selection) {
      // Hide what isn't selected
      const s = this.selection;
      mask.forRect(0, 0, this.width, this.height, true, (tile, tx, ty) => { const t = s.tiles.get(tileKey(tx, ty)); for (let i = 3; i < tile.length; i += 4) tile[i] = ONE - (t ? t[i] : 0); });
      mask.prune();
    }
    this.change(() => { this.layers = this.layers.map((x) => (x.id === id ? { ...x, mask, maskOn: true } : x)); this.onMask = true; this.selection = null; });
    return true;
  }

  removeMask(apply = false, id = this.activeId) {
    const l = this.get(id); if (!l?.mask) return false;
    this.together(() => {
      if (apply && l.raster && l.maskOn) {
        this.beginPixels(l.raster);
        for (const [key, m] of l.mask.tiles) { if (!l.raster.tiles.has(key)) continue; const t = l.raster.writable(keyX(key), keyY(key)); this.dirty.add(key); for (let i = 0; i < t.length; i += 4) { const k = maskAt(m, i); t[i] *= k; t[i + 1] *= k; t[i + 2] *= k; t[i + 3] *= k; } }
      }
      this.setProp(id, apply ? { mask: null, text: null, lines: null } : { mask: null }); this.onMask = false;
    });
    return true;
  }

  // --- Merging ----------------------------------------------------------------
  /** A new raster with what `layers` look like together. */
  bake(render) {
    const out = new Raster(this.width, this.height);
    for (let ty = 0; ty * TILE < this.height; ty++) for (let tx = 0; tx * TILE < this.width; tx++) {
      const buf = render(tileKey(tx, ty)); if (!buf) continue;
      let used = false; for (let i = 3; i < buf.length; i += 4) if (buf[i] > 0) { used = true; break; }
      if (!used) continue;
      const t = out.writable(tx, ty); for (let i = 0; i < t.length; i++) t[i] = buf[i] * ONE + 0.5;
    }
    this.memo.clear();
    return out.trim();
  }

  /** Turns text, effects, masks or a whole folder into plain pixels. */
  rasterize(id = this.activeId) {
    const l = this.get(id); if (!l || l.adjust) return false;
    const raster = this.bake((key) => { const out = new Float32Array(PX * 4); this.composeGroup([{ ...l, visible: true, opacity: 1, mode: 'normal', clip: false }], out, key); return out; });
    const gone = new Set(this.descendants(id).map((d) => d.id));
    this.change(() => { this.layers = this.layers.filter((x) => !gone.has(x.id)).map((x) => (x.id === id ? { ...x, kind: 'layer', raster, beyond: null, mask: null, fx: null, text: null, lines: null, collage: false, mode: x.mode === 'pass' ? 'normal' : x.mode } : x)); this.onMask = false; });
    this.dirtyAll();
    return true;
  }

  /** What several entries look like together, on nothing. */
  bakeTogether(ids) { const list = this.layers.filter((l) => ids.includes(l.id)).map((l, i) => (i ? l : { ...l, clip: false })); return this.bake((key) => { const out = new Float32Array(PX * 4); return this.composeGroup(list, out, key) ? out : null; }); }
  /** Merges several entries into one layer, where the highest one was. */
  mergeAll(ids) {
    if (ids.some((id) => [this.get(id), ...this.descendants(id)].some((l) => this.isLocked(l)))) return false;
    const top = this.get(ids.at(-1)); const gone = new Set(ids.flatMap((id) => [id, ...this.descendants(id).map((d) => d.id)])); const l = this.makeLayer({ name: top.name, parent: top.parent, raster: this.bakeTogether(ids) });
    this.change(() => { this.layers = this.layers.flatMap((x) => (x.id === top.id ? [l] : gone.has(x.id) ? [] : [x])); this.activeId = l.id; this.onMask = false; }); this.dirtyAll(); return true;
  }

  /** Paints the active entry onto the one below. `keep` leaves the (emptied) layer: SAI's "Transfer Painting". */
  mergeDown(keep = false) {
    const top = this.active; if (!top) return false;
    if (top.kind === 'folder') return keep ? false : this.rasterize(top.id);
    const sib = this.children(top.parent); const below = sib[sib.indexOf(top) - 1];
    if (!below || below.kind !== 'layer' || this.isLocked(below) || this.isLocked(top) || below.text || below.lines || below.adjust || (keep && (top.text || top.lines || top.adjust))) return false;
    this.together(() => {
      this.beginPixels(below.raster);
      if (top.adjust) {
        const buf = new Float32Array(PX * 4);
        for (const key of [...below.raster.tiles.keys()]) { const t = below.raster.writable(keyX(key), keyY(key)); load(buf, t); this.adjustTile(buf, top, key); for (let k = 0; k < t.length; k++) t[k] = buf[k] * ONE + 0.5; }
      }
      const dst = new Float32Array(PX * 4); const keys = new Set(top.raster.tiles.keys());
      if (top.fx) for (let ty = 0; ty * TILE < this.height; ty++) for (let tx = 0; tx * TILE < this.width; tx++) keys.add(tileKey(tx, ty));
      for (const key of keys) {
        const src = this.take(); const has = this.composeGroup([{ ...top, visible: true, opacity: 1, mode: 'normal', clip: false }], src, key);
        if (has) {
          const out = below.raster.writable(keyX(key), keyY(key)); this.dirty.add(key); load(dst, out);
          blendBuffer(dst, src, PX, top.mode, top.opacity, top.clip && !below.clip);
          for (let k = 0; k < out.length; k++) out[k] = dst[k] * ONE + 0.5;
        }
        this.give(src);
      }
      this.memo.clear(); this.endPixels();
      if (keep) this.clear(top.raster);
      else this.change(() => { this.layers = this.layers.filter((l) => l.id !== top.id); this.activeId = below.id; this.onMask = false; });
    });
    this.dirtyAll();
    return true;
  }

  /** Merges every visible layer, or everything. Hidden layers stay when merging visible ones. */
  flatten(visibleOnly) {
    const raster = this.bake((key) => this.composite(key));
    const l = this.makeLayer({ name: 'Merged', raster });
    this.change(() => { this.layers = visibleOnly ? [...this.layers.filter((x) => !this.isVisible(x) && x.kind === 'layer').map((x) => ({ ...x, parent: 0, visible: false })), l] : [l]; this.activeId = l.id; this.onMask = false; });
    this.dirtyAll();
  }

  // --- Whole-layer pixel operations (they respect the selection) ----------------
  /** fn(tile, i, x, y, k) for each pixel; k = how selected it is. Create missing tiles with `all`. */
  eachPixel(raster, all, fn) {
    const sel = this.selection;
    const run = (tx, ty) => {
      const key = tileKey(tx, ty); const s = sel ? sel.tiles.get(key) : null; if (sel && !s) return;
      const tile = raster.writable(tx, ty); const xe = Math.min(TILE, this.width - tx * TILE); const ye = Math.min(TILE, this.height - ty * TILE);
      for (let y = 0; y < ye; y++) for (let x = 0, i = y * TILE * 4; x < xe; x++, i += 4) { const k = s ? s[i + 3] / ONE : 1; if (k > 0) fn(tile, i, tx * TILE + x, ty * TILE + y, k); }
      this.dirty.add(key);
    };
    if (all) for (let ty = 0; ty * TILE < this.height; ty++) for (let tx = 0; tx * TILE < this.width; tx++) run(tx, ty);
    else for (const key of [...raster.tiles.keys()]) run(keyX(key), keyY(key));
  }

  clear(raster = this.target) {
    if (raster?.tiles.size && !this.selection && !this.layers.some((x) => x.raster === raster && x.beyond)) return this.replacePixels(raster, new Map());
    const l = !this.selection && raster && this.layers.find((x) => x.raster === raster && x.beyond);
    if (l) return this.together(() => { this.change(() => { this.layers = this.layers.map((x) => (x === l ? { ...x, beyond: null } : x)); }); this.clear(raster); });
    if (!raster?.tiles.size) return false;
    this.beginPixels(raster);
    this.eachPixel(raster, false, (t, i, x, y, k) => { const m = 1 - k; t[i] *= m; t[i + 1] *= m; t[i + 2] *= m; t[i + 3] *= m; });
    return this.endPixels();
  }

  fill(color, { raster = this.target, lock = false } = {}) {
    if (!lock && !this.selection) {
      const one = new Uint16Array(PX * 4); for (let i = 0; i < one.length; i += 4) { one[i] = color[0] * ONE + 0.5; one[i + 1] = color[1] * ONE + 0.5; one[i + 2] = color[2] * ONE + 0.5; one[i + 3] = ONE; } const white = one.every((v) => v === ONE);
      const all = new Raster(this.width, this.height); for (let ty = 0; ty * TILE < this.height; ty++) for (let tx = 0; tx * TILE < this.width; tx++) all.tiles.set(tileKey(tx, ty), white ? SOLID : one.slice()); return this.replacePixels(raster, all.trim().tiles);
    }
    this.beginPixels(raster);
    const c = color.map((v) => v * ONE);
    this.eachPixel(raster, !lock, (t, i, x, y, k) => {
      const a = lock ? t[i + 3] / ONE : 1;
      for (let n = 0; n < 3; n++) t[i + n] += (c[n] * a - t[i + n]) * k + 0.5;
      if (!lock) t[i + 3] += (ONE - t[i + 3]) * k + 0.5;
    });
    return this.endPixels();
  }

  /** Dark becomes opaque and light transparent: for scanned line art. */
  luminanceToOpacity(raster = this.target) {
    this.beginPixels(raster);
    this.eachPixel(raster, false, (t, i, x, y, k) => { const l = 0.3 * t[i] + 0.59 * t[i + 1] + 0.11 * t[i + 2]; const a = Math.max(0, t[i + 3] - l); t[i] *= 1 - k; t[i + 1] *= 1 - k; t[i + 2] *= 1 - k; t[i + 3] += (a - t[i + 3]) * k; });
    return this.endPixels();
  }

  /** Where the canvas starts inside a raster that also holds what is around it. */
  margins(big, W = this.width, H = this.height) { return [(big.width - W) / 2, (big.height - H) / 2]; }
  /** An empty raster for a W × H canvas, with room for `box` (canvas px) and at least one canvas around it. */
  room(box = null, W = this.width, H = this.height) {
    const side = (size, lo, hi) => Math.min(Math.max(size, REACH), Math.max(size, Math.ceil(-lo), Math.ceil(hi - size)));
    const [x0, y0, x1, y1] = box || [0, 0, W, H];
    return new Raster(W + 2 * side(W, x0, x1), H + 2 * side(H, y0, y1));
  }
  /** The box of all of a layer's paint, inside and outside the canvas, in canvas px. Null when empty. */
  extent(l) {
    const a = l.raster.bounds(); if (!l.beyond) return a;
    const [mx, my] = this.margins(l.beyond); const f = l.beyond.bounds()?.map((v, i) => v - (i % 2 ? my : mx));
    if (!a || !f) return a || f || null;
    return [Math.min(a[0], f[0]), Math.min(a[1], f[1]), Math.max(a[2], f[2]), Math.max(a[3], f[3])];
  }
  /** A layer's paint together with what lies outside the canvas, moved by (dx, dy), on one big raster
   * around a W × H canvas. */
  wide(l, dx = 0, dy = 0, W = this.width, H = this.height) {
    const b = this.extent(l); const big = this.room(b && [b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy], W, H); const [mx, my] = this.margins(big, W, H);
    if (l.beyond) { const [ox, oy] = this.margins(l.beyond); big.blit(l.beyond, mx - ox + dx, my - oy + dy); }
    return big.blit(l.raster, mx + dx, my + dy);
  }
  /** The opposite: what is inside the canvas, and the rest (null when nothing is outside). Empties the middle of `big`. */
  split(big, W = this.width, H = this.height) {
    const [mx, my] = this.margins(big, W, H); const raster = new Raster(W, H).blit(big, -mx, -my); raster.prune();
    big.forRect(mx, my, mx + W, my + H, false, (tile, tx, ty, ax, ay, bx, by) => {
      const t = tile === SOLID ? big.mine(tileKey(tx, ty)) : tile; // the shared white tile is never written to
      for (let y = ay; y < by; y++) { const i = ((y & 63) * TILE + (ax & 63)) * 4; t.fill(0, i, i + (bx - ax) * 4); }
    });
    big.prune();
    return { raster, beyond: big.tiles.size ? big : null };
  }
  /** A w × h picture with its corner at (x, y), which may reach past the canvas: nothing is cut off.
   * write(raster, x, y) puts it there. Returns what a layer needs: { raster, beyond }. */
  placed(x, y, w, h, write) {
    if (x >= 0 && y >= 0 && x + w <= this.width && y + h <= this.height) { const raster = new Raster(this.width, this.height); write(raster, x, y); return { raster, beyond: null }; }
    const big = this.room([x, y, x + w, y + h]); const [mx, my] = this.margins(big); write(big, x + mx, y + my);
    return this.split(big);
  }

  /** Shifts whole pixels of a raster; what leaves it is lost (see wide). */
  shifted(raster, dx, dy) {
    const out = new Raster(raster.width, raster.height).blit(raster, dx, dy);
    out.prune();
    return out;
  }

  /** Moves pixels by whole pixels: the selected part (and the selection with it), or the whole raster. */
  shiftLayer(dx, dy, rasters = this.target ? [this.target] : []) {
    const ownerOf = (r) => this.layers.find((l) => l.raster === r); rasters = rasters.filter((r) => r?.tiles.size || (r && !this.selection && ownerOf(r)?.beyond));
    if ((!dx && !dy) || !rasters.length) return false;
    const sel = this.selection; const outside = new Map();
    return this.together(() => {
      for (const r of rasters) {
        const l = !sel && ownerOf(r); const b = r.bounds();
        if (l && !l.lines && (l.beyond || (b && (b[0] + dx < 0 || b[1] + dy < 0 || b[2] + dx > this.width || b[3] + dy > this.height)))) {
          const { raster, beyond } = this.split(this.wide(l, dx, dy)); outside.set(l.id, beyond); this.replacePixels(r, raster.tiles); continue;
        }
        if (!sel) { this.replacePixels(r, this.shifted(r, dx, dy).tiles); continue; }
        const part = r.clone();
        for (const key of [...part.tiles.keys()]) { const s = sel.tiles.get(key); if (!s) { part.tiles.delete(key); continue; } const t = part.mine(key); for (let i = 0; i < t.length; i++) t[i] = (t[i] * s[i | 3]) / ONE + 0.5; }
        const moved = this.shifted(part, dx, dy);
        this.beginPixels(r);
        this.eachPixel(r, false, (t, i, x, y, k) => { const m = 1 - k; t[i] *= m; t[i + 1] *= m; t[i + 2] *= m; t[i + 3] *= m; });
        this.stampOver(r, moved);
        this.endPixels();
      }
      const own = (l) => (l.text || l.lines) && rasters.includes(l.raster);
      if (sel || outside.size || this.layers.some(own)) this.change(() => {
        if (sel) this.selection = this.shifted(sel, dx, dy);
        this.layers = this.layers.map((l) => {
          if (outside.has(l.id)) return { ...l, beyond: outside.get(l.id), text: l.text && movedText(l.text, dx, dy) }; if (!own(l)) return l; if (sel) return { ...l, text: null, lines: null }; const lines = l.lines && mapLines(l.lines, (x, y) => [x + dx, y + dy]);
          return { ...l, text: l.text && movedText(l.text, dx, dy), lines, raster: lines ? renderLines(lines, this.width, this.height) : l.raster }; // drawn again: a line can come back from outside
        });
      });
    });
  }

  /** Draws one raster over another, normal blending. Inside an open pixel edit. */
  stampOver(raster, src) {
    for (const [key, s] of src.tiles) {
      const t = raster.writable(keyX(key), keyY(key)); this.dirty.add(key);
      for (let i = 0; i < t.length; i += 4) { const a = s[i + 3]; if (!a) continue; const k = 1 - a / ONE; for (let c = 0; c < 4; c++) t[i + c] = Math.min(ONE, t[i + c] * k + s[i + c] + 0.5); }
    }
  }

  /** Splits a layer in two for retouching: soft color below, fine texture above (they add up to the original). */
  splitFrequencies(radius, id = this.activeId) {
    const l = this.get(id); if (!l?.raster?.tiles.size) return false; const low = l.raster.clone(); const was = this.dirty; const sel = this.selection; this.selection = null; runFilter(this, low, 'gaussian', { r: radius }, {}, true); this.selection = sel; this.dirty = was;
    const high = new Raster(this.width, this.height);
    for (const [key, s] of l.raster.tiles) { const b = low.tiles.get(key); const t = high.writable(keyX(key), keyY(key)); for (let i = 0; i < t.length; i += 4) { const a = s[i + 3]; if (!a) continue; t[i + 3] = a; for (let c = 0; c < 3; c++) t[i + c] = Math.max(0, Math.min(a, (s[i + c] - b[i + c] + a) / 2 + 0.5)); } }
    const plain = { mask: null, fx: null, text: null, lines: null, clip: false, opacity: 1, mode: 'normal' };
    const folder = this.makeLayer({ kind: 'folder', name: `${l.name} split`, parent: l.parent, mode: l.mode === 'normal' ? 'normal' : l.mode, opacity: l.opacity, clip: l.clip, mask: l.mask, maskOn: l.maskOn, fx: l.fx });
    const color = this.makeLayer({ ...plain, name: 'Color', raster: low, parent: folder.id }); const detail = this.makeLayer({ ...plain, name: 'Texture', raster: high, parent: folder.id, mode: 'shadeShine', clip: true });
    this.change(() => { const next = [...this.layers]; next.splice(this.indexOf(id), 1, color, detail, folder); this.layers = next; this.activeId = color.id; this.onMask = false; }); this.dirtyAll(); return true;
  }

  // --- Selection and canvas -----------------------------------------------------
  select(raster) {
    if (raster) { raster.prune(); if (!raster.tiles.size) raster = null; }
    if (!raster && !this.selection) return false;
    this.change(() => { this.selection = raster; });
    return true;
  }

  /** Rebuilds every raster with `fn(raster) → raster` and a new canvas size. One undo step.
   * `at(x, y)` says where a point ends up, so linework stays sharp and editable.
   * `pixels(layer, oldWidth, oldHeight) → { raster, beyond }` does a layer's own paint, to keep what is
   * outside the canvas; without it that is cut off. */
  remake(width, height, fn, text = null, at = null, scale = 1, pixels = null) {
    this.change(() => {
      const old = [this.width, this.height]; const make = (r) => (r ? fn(r, ...old) : null);
      this.layers = this.layers.map((l) => {
        const lines = l.lines && at ? mapLines(l.lines, (x, y) => at(x, y, ...old), scale) : null;
        const paint = lines ? { raster: renderLines(lines, width, height), beyond: null } : l.raster && pixels ? pixels(l, ...old) : { raster: make(l.raster), beyond: null };
        return { ...l, ...paint, mask: make(l.mask), text: l.text && text ? text(l.text) : null, lines };
      });
      this.selection = make(this.selection); if (this.selection && !this.selection.tiles.size) this.selection = null;
      this.width = width; this.height = height;
    });
    this.dirty.clear(); this.dirtyAll();
  }

  /** Changes the canvas size, moving the picture by (dx, dy). Paint that no longer fits is kept outside
   * the canvas, unless `keep` is false (cropping). */
  resizeCanvas(width, height, dx, dy, { keep = true } = {}) {
    const hasR = this.guides?.rulers?.length;
    const hasM = this.guides?.measures?.length;
    if ((hasR || hasM) && (dx || dy)) {
      this.together(() => {
        if (hasR) this.changeRulers((g) => { g.rulers = g.rulers.map((r) => moveRuler(r, dx, dy)); });
        if (hasM) this.changeMeasures((g) => { g.measures = g.measures.map((m) => moveMeasure(m, dx, dy)); });
        this.cropTo(width, height, dx, dy, keep);
      });
      this.dirty.clear(); this.dirtyAll();
    } else this.cropTo(width, height, dx, dy, keep);
  }
  /** A bigger canvas brings back the paint that was outside. */
  cropTo(width, height, dx, dy, keep = true) {
    const move = (r) => { const out = new Raster(width, height).blit(r, dx, dy); out.prune(); return out; };
    this.remake(width, height, move, (t) => movedText(t, dx, dy), (x, y) => [x + dx, y + dy], 1, (l) => {
      if (keep) return this.split(this.wide(l, dx, dy, width, height), width, height);
      const out = new Raster(width, height); if (l.beyond) { const [ox, oy] = this.margins(l.beyond); out.blit(l.beyond, dx - ox, dy - oy); }
      out.blit(l.raster, dx, dy); out.prune(); return { raster: out, beyond: null };
    });
  }

  /** how: 'h' or 'v' mirror, 'cw' or 'ccw' quarter turn. */
  turnCanvas(how) {
    const side = how === 'cw' || how === 'ccw';
    this.remake(side ? this.height : this.width, side ? this.width : this.height, (r, w, h) => turned(r, w, h, how), null, (x, y, w, h) => ({ h: [w - x, y], v: [x, h - y], cw: [h - y, x], ccw: [y, w - x] }[how]), 1,
      (l, w, h) => ({ raster: turned(l.raster, w, h, how), beyond: l.beyond ? turned(l.beyond, l.beyond.width, l.beyond.height, how) : null }));
  }

  // --- Compositing --------------------------------------------------------------
  dirtyRect([x0, y0, x1, y1]) {
    const tx1 = Math.min(this.width - 1, Math.ceil(x1)) >> 6; const ty1 = Math.min(this.height - 1, Math.ceil(y1)) >> 6;
    for (let ty = Math.max(0, Math.floor(y0)) >> 6; ty <= ty1; ty++) for (let tx = Math.max(0, Math.floor(x0)) >> 6; tx <= tx1; tx++) this.dirty.add(tileKey(tx, ty));
  }
  dirtyAll() { this.dirtyRect([0, 0, this.width, this.height]); }

  /** Marks only the tiles that can look different from the way they did in `before` (see listState). */
  dirtySince(before) {
    const a = before.layers; const b = this.layers; if (before.width !== this.width || before.height !== this.height) { this.dirtyAll(); return; }
    let was; let now;
    if (a.length === b.length && a.every((l, i) => l.id === b[i].id)) { was = a.filter((l, i) => !alike(l, b[i])); now = b.filter((l, i) => !alike(l, a[i])); } else {
      // Entries came, went or moved: whatever lies between the first and the last difference
      let i = 0; while (i < a.length && i < b.length && alike(a[i], b[i])) i++; let n = 0; while (n < a.length - i && n < b.length - i && alike(a[a.length - 1 - n], b[b.length - 1 - n])) n++;
      was = a.slice(i, a.length - n); now = b.slice(i, b.length - n);
    }
    if (this.markEntries(a, was) || this.markEntries(b, now)) this.dirtyAll();
  }
  /** Marks where some entries of `list` have paint. Returns true if that could be anywhere. */
  markEntries(list, some) {
    if (!some.length) return false; const by = new Map(list.map((l) => [l.id, l])); const kids = new Map(); for (const l of list) { if (!kids.has(l.parent)) kids.set(l.parent, []); kids.get(l.parent).push(l); }
    const shown = (l) => { for (let n = l; n; n = by.get(n.parent)) if (!n.visible || !n.opacity) return false; return true; }; const done = new Set();
    const mark = (l, reach) => {
      if (!l.visible || !l.opacity) return false; if (l.adjust) return true; reach += effectReach(l.fx);
      if (l.kind === 'folder') return (kids.get(l.id) || []).some((k) => mark(k, reach));
      if (done.has(l)) return false; if (!reach) done.add(l); const n = Math.ceil(reach / TILE); const mx = (this.width - 1) >> 6; const my = (this.height - 1) >> 6;
      for (const key of l.raster.tiles.keys()) { if (!n) { this.dirty.add(key); continue; } for (let y = Math.max(0, keyY(key) - n); y <= Math.min(my, keyY(key) + n); y++) for (let x = Math.max(0, keyX(key) - n); x <= Math.min(mx, keyX(key) + n); x++) this.dirty.add(tileKey(x, y)); }
      return false;
    };
    for (const l of some) {
      if (l.parent && !(by.has(l.parent) && shown(by.get(l.parent)))) continue; if (mark(l, 0)) return true;
      // What is clipped to it depends on it too
      const sib = kids.get(l.parent); for (let i = sib.indexOf(l) + 1; i < sib.length && sib[i].clip; i++) if (mark(sib[i], 0)) return true;
    }
    return false;
  }

  /** Hands over the tiles to redraw. Effects reach beyond the tile that changed. */
  takeDirty() {
    this.children(0); this.memo.clear();
    const out = this.dirty; this.dirty = new Set();
    const n = Math.ceil(this.kids.reach / TILE);
    if (!n) return out;
    const wide = new Set(); const mx = (this.width - 1) >> 6; const my = (this.height - 1) >> 6;
    for (const key of out) for (let y = Math.max(0, keyY(key) - n); y <= Math.min(my, keyY(key) + n); y++) for (let x = Math.max(0, keyX(key) - n); x <= Math.min(mx, keyX(key) + n); x++) wide.add(tileKey(x, y));
    return wide;
  }

  take() { return this.pool.pop()?.fill(0) || new Float32Array(PX * 4); }
  give(b) { if (this.pool.length < 24) this.pool.push(b); }

  /** The entry's own pixels in one tile, with mask but without opacity. Null when empty. Give the buffer back. */
  content(node, key, bare = false) {
    let buf = null;
    if (node.kind === 'folder') { buf = this.take(); if (!this.composeGroup(this.children(node.id), buf, key)) { this.give(buf); return null; } } else {
      const t = node.raster.tiles.get(key); if (!t) return null;
      buf = this.take(); load(buf, t);
    }
    const m = node.maskOn && node.mask?.tiles.get(key);
    if (m) for (let i = 0; i < buf.length; i += 4) { const k = maskAt(m, i); buf[i] *= k; buf[i + 1] *= k; buf[i + 2] *= k; buf[i + 3] *= k; }
    // No half-transparent pixels: everything is fully there or not at all
    if (node.fx?.binary) for (let i = 0; i < buf.length; i += 4) { const a = buf[i + 3]; const k = a * 100 >= node.fx.binary.level && a > 0 ? 1 / a : 0; buf[i] *= k; buf[i + 1] *= k; buf[i + 2] *= k; buf[i + 3] = k ? 1 : 0; }
    if (!bare && node.fx && (node.fx.paper?.id || node.fx.fringe || node.fx.outline?.place === 'inside')) {
      const pad = effectReach(node.fx); paintInside(buf, node.fx, this.opacityAround(node, key, pad), pad, key, keyX(key), keyY(key));
    }
    return buf;
  }

  /** An adjustment layer: changes what is already in `buf`, through its mask, opacity and blend mode. */
  adjustTile(buf, node, key) {
    this.made ||= new WeakMap(); let m = this.made.get(node.adjust);
    if (!m || m.w !== this.width || m.h !== this.height) { m = { w: this.width, h: this.height, f: FILTERS[node.adjust.id]?.make(node.adjust.values, { fg: node.adjust.fg, bg: node.adjust.bg, width: this.width, height: this.height }) }; this.made.set(node.adjust, m); }
    if (!m.f?.pixel) return; const mask = node.maskOn && node.mask?.tiles.get(key); const c = [0, 0, 0]; const ox = keyX(key) * TILE; const oy = keyY(key) * TILE; const { f } = m;
    if (node.mode === 'normal' || node.mode === 'pass') {
      const { table } = f; const { opacity } = node;
      for (let i = 0, y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++, i += 4) {
        const a = buf[i + 3]; if (a <= 0) continue; const k = (mask ? maskAt(mask, i) : 1) * opacity; if (k <= 0) continue; const inv = 1 / a; const keep = 1 - k; const ak = a * k;
        if (table) { for (let n = i; n < i + 3; n++) { const v = Math.min(1, buf[n] * inv) * 1024; const j = v | 0; buf[n] = buf[n] * keep + (table[j] + (table[j + 1] - table[j]) * (v - j)) * ak; } continue; }
        c[0] = Math.min(1, buf[i] * inv); c[1] = Math.min(1, buf[i + 1] * inv); c[2] = Math.min(1, buf[i + 2] * inv); f.pixel(c, ox + x, oy + y); buf[i] = buf[i] * keep + c[0] * ak; buf[i + 1] = buf[i + 1] * keep + c[1] * ak; buf[i + 2] = buf[i + 2] * keep + c[2] * ak;
      }
      return;
    }
    const src = this.take();
    for (let i = 0, y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++, i += 4) {
      const a = buf[i + 3]; if (a <= 0) continue; const k = mask ? maskAt(mask, i) : 1; if (k <= 0) continue;
      c[0] = Math.min(1, buf[i] / a); c[1] = Math.min(1, buf[i + 1] / a); c[2] = Math.min(1, buf[i + 2] / a); f.pixel(c, ox + x, oy + y); src[i] = c[0] * k; src[i + 1] = c[1] * k; src[i + 2] = c[2] * k; src[i + 3] = k;
    }
    blendBuffer(buf, src, PX, node.mode, node.opacity, true); this.give(src);
  }

  /** The entry's opacity in a tile plus `pad` pixels around it. */
  opacityAround(node, key, pad) {
    const w = TILE + pad * 2; const out = new Float32Array(w * w); const n = Math.ceil(pad / TILE); const cx = keyX(key); const cy = keyY(key);
    const mx = (this.width - 1) >> 6; const my = (this.height - 1) >> 6;
    for (let ty = Math.max(0, cy - n); ty <= Math.min(my, cy + n); ty++) for (let tx = Math.max(0, cx - n); tx <= Math.min(mx, cx + n); tx++) {
      const k = tileKey(tx, ty); const id = `${node.id}:${k}`; let a = this.memo.get(id);
      if (a === undefined) {
        const buf = this.content(node, k, true); a = null;
        if (buf) { a = new Float32Array(PX); for (let i = 0; i < PX; i++) a[i] = buf[i * 4 + 3]; this.give(buf); }
        this.memo.set(id, a);
      }
      if (!a) continue;
      const ox = (tx - cx) * TILE + pad; const oy = (ty - cy) * TILE + pad; const x0 = Math.max(0, -ox); const x1 = Math.min(TILE, w - ox);
      if (x1 <= x0) continue;
      for (let y = Math.max(0, -oy); y < Math.min(TILE, w - oy); y++) out.set(a.subarray(y * TILE + x0, y * TILE + x1), (y + oy) * w + ox + x0);
    }
    return out;
  }

  /** Draws a list of siblings onto `out`. Returns true if anything was drawn. `under`: there may already be something on it. */
  composeGroup(list, out, key, from = 0, until = -1, under = out !== this.accum || from > 0) {
    let used = false;
    // Nothing under a layer that covers the whole tile can show: start there
    for (let j = list.length - 1; j > from; j--) { const l = list[j]; if (l.clip || l.kind !== 'layer' || !l.visible || l.opacity !== 1 || l.mode !== 'normal' || l.fx || l.mask || l.adjust || list[j + 1]?.clip) continue; const t = l.raster.tiles.get(key); if (t && isOpaque(t)) { from = j; if (from >= until) until = -1; break; } }
    for (let i = from; i < list.length;) {
      if (i === until) { if (this.below.size > COVER) this.below.clear(); this.below.set(key, out.slice()); }
      const base = list[i]; let end = i + 1;
      while (end < list.length && list[end].clip) end++;
      if (base.visible && base.opacity > 0) {
        if (base.adjust) { if (used || until < 0) this.adjustTile(out, base, key); } else if (base.kind === 'folder' && base.mode === 'pass' && base.opacity === 1 && !base.mask && !base.fx && end === i + 1) {
          if (this.composeGroup(this.children(base.id), out, key, 0, -1, used || under)) used = true;
        } else {
          const { fx } = base;
          if (fx && (fx.shadow || (fx.outline && fx.outline.place !== 'inside'))) {
            const pad = effectReach(fx); const u = this.take();
            if (paintUnder(u, fx, this.opacityAround(base, key, pad), pad)) { blendBuffer(out, u, PX, 'normal', base.opacity); used = true; }
            this.give(u);
          }
          // A plain layer goes straight from its tile to the picture
          if (base.kind === 'layer' && base.mode === 'normal' && !fx && !base.mask && end === i + 1) { const t = base.raster.tiles.get(key); if (t) { over(out, t, base.opacity, used || under); used = true; } i = end; continue; }
          const buf = this.content(base, key);
          if (buf) {
            for (let j = i + 1; j < end; j++) {
              const l = list[j]; if (l.adjust) { if (l.visible && l.opacity > 0) this.adjustTile(buf, l, key); continue; } const c = l.visible && this.content(l, key);
              if (c) { blendBuffer(buf, c, PX, l.mode === 'pass' ? 'normal' : l.mode, l.opacity, true); this.give(c); }
            }
            blendBuffer(out, buf, PX, base.mode === 'pass' ? 'normal' : base.mode, base.opacity); this.give(buf); used = true;
          }
        }
      }
      i = end;
    }
    return used;
  }

  /** Composites one tile. Returns premultiplied floats (reused buffer). */
  composite(key) {
    const out = this.accum.fill(0); const top = this.children(0); const stop = this.edit ? this.belowEnd : 0;
    const kept = stop > 1 && this.below.get(key);
    if (kept) out.set(kept);
    this.composeGroup(top, out, key, kept ? stop : 0, stop > 1 && !kept ? stop : -1);
    return out;
  }

  /** Writes a tile as 8-bit straight RGBA. */
  compositeRGBA8(key, out) {
    // One plain layer in this tile (very common): no blending needed
    this.children(0);
    if (this.kids.plain) {
      let only = null; let count = 0;
      for (let i = this.layers.length - 1; i >= 0; i--) { const l = this.layers[i]; const t = l.visible && l.raster.tiles.get(key); if (!t) continue; only = l; count++; if (count > 1) break; if (l.mode === 'normal' && l.opacity === 1 && !l.clip && isOpaque(t)) break; }
      if (!count) return out.fill(0);
      if (count === 1 && !only.clip && only.opacity === 1) {
        const t = only.raster.tiles.get(key); const px = new Uint32Array(out.buffer, out.byteOffset, PX);
        for (let i = 0, j = 0; j < PX; i += 4, j++) {
          const a = t[i + 3];
          if (a === ONE) { px[j] = BYTES[t[i]] | (BYTES[t[i + 1]] << 8) | (BYTES[t[i + 2]] << 16) | 0xff000000; continue; }
          if (a === 0) { px[j] = 0; continue; }
          const k = 255 / a; out[i] = t[i] * k; out[i + 1] = t[i + 1] * k; out[i + 2] = t[i + 2] * k; out[i + 3] = a * (255 / ONE);
        }
        return out;
      }
    }
    return toBytes(this.composite(key), out);
  }

  /** The merged picture as 8-bit straight RGBA. */
  mergedRGBA8() {
    const out = new Uint8ClampedArray(this.width * this.height * 4); const tile = new Uint8ClampedArray(PX * 4); this.memo.clear();
    for (let ty = 0; ty * TILE < this.height; ty++) for (let tx = 0; tx * TILE < this.width; tx++) {
      this.compositeRGBA8(tileKey(tx, ty), tile); const w = Math.min(TILE, this.width - tx * TILE); const h = Math.min(TILE, this.height - ty * TILE);
      for (let y = 0; y < h; y++) out.set(tile.subarray(y * TILE * 4, (y * TILE + w) * 4), ((ty * TILE + y) * this.width + tx * TILE) * 4);
    }
    this.memo.clear();
    return out;
  }

  /** Straight RGBA 0–1 of the merged image, or of one layer. */
  colorAt(x, y, layer = null) {
    x = Math.floor(x); y = Math.floor(y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return null;
    let p;
    if (layer) p = layer.raster.pixel(x, y).map((v) => v / ONE);
    else { this.memo.clear(); const i = ((y & 63) * TILE + (x & 63)) * 4; p = [...this.composite(tileKey(x >> 6, y >> 6)).subarray(i, i + 4)]; }
    return p[3] > 0 ? [p[0] / p[3], p[1] / p[3], p[2] / p[3], p[3]] : null;
  }

  /** Topmost visible layer with paint at a point, optionally only inside one folder. */
  layerAt(x, y, folder = 0) {
    x = Math.floor(x); y = Math.floor(y);
    const look = (parent) => {
      for (const l of [...this.children(parent)].reverse()) {
        if (!l.visible) continue;
        if (l.kind === 'folder') { const r = look(l.id); if (r) return r; } else if (l.raster.pixel(x, y)[3] > ONE * 0.1) return l;
      }
      return null;
    };
    return look(folder);
  }
}

function turned(r, w, h, how) {
  const side = how === 'cw' || how === 'ccw'; const out = new Raster(side ? h : w, side ? w : h);
  for (const [key, tile] of r.tiles) {
    const tx = keyX(key) * TILE; const ty = keyY(key) * TILE; const n = Math.min(TILE, w - tx); const m = Math.min(TILE, h - ty);
    const bw = side ? m : n; const bh = side ? n : m; const buf = new Uint16Array(bw * bh * 4);
    // Where the first pixel goes, and how far apart neighbours end up
    const [start, right, down] = { h: [n - 1, -1, bw], v: [(m - 1) * bw, 1, -bw], cw: [m - 1, bw, -1], ccw: [(n - 1) * bw, -bw, 1] }[how];
    for (let y = 0; y < m; y++) for (let x = 0, i = y * TILE * 4, o = (start + y * down) * 4; x < n; x++, i += 4, o += right * 4) { buf[o] = tile[i]; buf[o + 1] = tile[i + 1]; buf[o + 2] = tile[i + 2]; buf[o + 3] = tile[i + 3]; }
    const [ox, oy] = how === 'h' ? [w - tx - n, ty] : how === 'v' ? [tx, h - ty - m] : how === 'cw' ? [h - ty - m, tx] : [ty, w - tx - n];
    out.paste(ox, oy, bw, bh, buf);
  }
  return out;
}

/** 0–32768 → 0–255 */
const BYTES = new Uint8Array(ONE + 1).map((_, i) => Math.round(i * 255 / ONE));
/** Premultiplied floats → 8-bit straight RGBA. */
export function toBytes(c, out) {
  const px = new Uint32Array(out.buffer, out.byteOffset, PX);
  for (let i = 0, j = 0; j < PX; i += 4, j++) {
    const a = c[i + 3]; if (a <= 0) { px[j] = 0; continue; } const k = a >= 1 ? 255 : 255 / a; const r = c[i] * k + 0.5; const g = c[i + 1] * k + 0.5; const b = c[i + 2] * k + 0.5;
    px[j] = (r >= 255 ? 255 : r) | ((g >= 255 ? 255 : g) << 8) | ((b >= 255 ? 255 : b) << 16) | ((a >= 1 ? 255 : a * 255 + 0.5) << 24);
  }
  return out;
}

/** Normal blending of a 16-bit tile over premultiplied floats. `full` = there may be something under it. */
function over(out, tile, opacity, full) {
  const k = opacity / ONE; const n = tile.length;
  if (!full) { for (let i = 0; i < n; i++) out[i] = tile[i] * k; return; }
  for (let i = 0; i < n; i += 4) {
    const a = tile[i + 3]; if (a === 0) continue; if (a === ONE && opacity === 1) { out[i] = tile[i] * k; out[i + 1] = tile[i + 1] * k; out[i + 2] = tile[i + 2] * k; out[i + 3] = 1; continue; }
    const keep = 1 - a * k; out[i] = out[i] * keep + tile[i] * k; out[i + 1] = out[i + 1] * keep + tile[i + 1] * k; out[i + 2] = out[i + 2] * keep + tile[i + 2] * k; out[i + 3] = out[i + 3] * keep + a * k;
  }
}

function load(out, tile) { const k = 1 / ONE; for (let i = 0; i < tile.length; i++) out[i] = tile[i] * k; }

function stepBytes(step) {
  if (step.type === 'group') return step.steps.reduce((n, s) => n + stepBytes(s), 0);
  if (step.type !== 'pixels') return 2000;
  let n = 0; for (const t of step.tiles.values()) if (t) n += t.byteLength; return n;
}
