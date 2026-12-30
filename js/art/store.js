/* Saves every open painting in this browser (IndexedDB), writing only what changed. */
import { Raster, TILE, SOLID } from './tiles.js';
import { ArtDocument } from './document.js';

const DB = 'nx-402-paint';
const OLD = 'painting'; // single painting of the first version: only read, never deleted
const DOCS = 'docs';
const ASSETS = 'assets'; // the user's own shapes and textures
const FRAMES = 'frames'; // timelapse pictures: [tab id, number]
const LEN = TILE * TILE * 4;

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 4);
    req.onupgradeneeded = () => { for (const n of [OLD, ASSETS, DOCS, FRAMES]) if (!req.result.objectStoreNames.contains(n)) req.result.createObjectStore(n); };
    req.onsuccess = () => { req.result.onversionchange = () => req.result.close(); resolve(req.result); };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Close the other windows of this app and try again'));
  });
}
async function run(store, mode, fn) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => { const tx = db.transaction(store, mode); const req = fn(tx.objectStore(store)); tx.oncomplete = () => resolve(req?.result); tx.onerror = tx.onabort = () => reject(tx.error); });
  } finally { db.close(); }
}

function pack(raster) {
  const solid = Uint32Array.from([...raster.tiles.keys()].filter((k) => raster.tiles.get(k) === SOLID)); const keys = Uint32Array.from([...raster.tiles.keys()].filter((k) => raster.tiles.get(k) !== SOLID)); const data = new Uint16Array(keys.length * LEN);
  keys.forEach((key, i) => data.set(raster.tiles.get(key), i * LEN));
  return { keys, data, solid };
}
function unpack(row, w, h) { const r = new Raster(w, h); if (row) row.keys.forEach((key, i) => r.tiles.set(key, row.data.slice(i * LEN, (i + 1) * LEN))); row?.solid?.forEach((key) => r.tiles.set(key, SOLID)); return r; }

/** What is already on disk: tab id → Map(row name → [raster, version]) */
const written = new Map();

/** Writes one painting. List and pixels go in one transaction, so a crash never leaves half a painting. */
export async function saveTab(tab) {
  const { doc, id } = tab; const seen = written.get(id) || new Map(); const now = new Map(); const rows = [];
  const add = (name, raster) => { if (!raster) return; const old = seen.get(name); now.set(name, [raster, raster.version]); if (!old || old[0] !== raster || old[1] !== raster.version) rows.push([name, pack(raster)]); };
  for (const l of doc.layers) { add(`p${l.id}`, l.raster); add(`m${l.id}`, l.mask); add(`o${l.id}`, l.beyond); }
  add('sel', doc.selection);
  const meta = {
    version: 2, name: tab.name, handle: tab.handle || null, film: tab.film || null, deep: !!doc.deep, width: doc.width, height: doc.height, activeId: doc.activeId, nextId: doc.nextId, onMask: doc.onMask, guides: doc.guides || null, selected: !!doc.selection,
    layers: doc.layers.map(({ raster, mask, beyond, ...rest }) => ({ ...rest, hasMask: !!mask, hasBeyond: !!beyond }))
  };
  await run(DOCS, 'readwrite', (s) => { s.put(meta, [id, 'meta']); for (const [name, row] of rows) s.put(row, [id, name]); for (const name of seen.keys()) if (!now.has(name)) s.delete([id, name]); });
  written.set(id, now);
}
export const saveSession = (tabs, active) => run(DOCS, 'readwrite', (s) => s.put({ tabs, active }, 'session'));
export const saveFrame = (id, n, blob) => run(FRAMES, 'readwrite', (s) => s.put(blob, [id, n]));
export const readFrame = (id, n) => run(FRAMES, 'readonly', (s) => s.get([id, n]));
export const dropFrames = (id) => run(FRAMES, 'readwrite', (s) => s.delete(IDBKeyRange.bound([id], [id, []])));
/** Keeps every other picture and closes the gaps. */
export const thinFrames = (id, n) => run(FRAMES, 'readwrite', (s) => { for (let k = 0; k < n; k++) { const q = s.get([id, k]); q.onsuccess = () => { if (k && k % 2 === 0) s.put(q.result, [id, k / 2]); if (k >= Math.ceil(n / 2)) s.delete([id, k]); }; } });
export async function dropTab(id) { await dropFrames(id); await run(DOCS, 'readwrite', (s) => s.delete(IDBKeyRange.bound([id], [id, []]))); written.delete(id); }

function build(meta, rows, id = null) {
  const doc = new ArtDocument(meta.width, meta.height, { empty: true }); const now = new Map();
  const get = (name, k = 1) => { const r = unpack(rows.get(name), meta.width * k, meta.height * k); now.set(name, [r, r.version]); return r; };
  doc.layers = meta.layers.map(({ hasMask, hasBeyond, ...l }) => ({ kind: 'layer', parent: 0, mask: null, maskOn: true, fx: null, text: null, open: true, collage: false, ...l, raster: l.kind === 'folder' ? null : get(`p${l.id}`), ...(hasMask ? { mask: get(`m${l.id}`) } : {}), beyond: hasBeyond ? get(`o${l.id}`, 3) : null }));
  doc.activeId = meta.activeId; doc.nextId = meta.nextId; doc.onMask = !!meta.onMask; doc.guides = meta.guides || undefined; doc.deep = !!meta.deep;
  if (meta.selected) doc.selection = get('sel');
  if (id) written.set(id, now);
  doc.dirtyAll(); return doc;
}
async function readAll(store, range) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => { const out = new Map(); const req = db.transaction(store).objectStore(store).openCursor(range); req.onsuccess = () => { const c = req.result; if (!c) { resolve(out); return; } out.set(Array.isArray(c.key) ? c.key[1] : c.key, c.value); c.continue(); }; req.onerror = () => reject(req.error); });
  } finally { db.close(); }
}

/** Every painting of the last session: { tabs: [{ id, name, doc }], active, lost }. */
export async function loadSession() {
  const s = await run(DOCS, 'readonly', (st) => st.get('session')); const tabs = []; let lost = 0;
  for (const id of s?.tabs || []) {
    try { const rows = await readAll(DOCS, IDBKeyRange.bound([id], [id, []])); const meta = rows.get('meta'); if (!meta) { lost++; continue; } tabs.push({ id, name: meta.name, handle: meta.handle || null, film: meta.film || null, doc: build(meta, rows, id) }); } catch (err) { lost++; console.error('[Paint] could not read a painting', err); }
  }
  if (!s) {
    // First start with tabs: bring over the painting of the earlier version
    const rows = await readAll(OLD); const meta = rows.get('meta');
    if (meta) { const by = new Map([...rows].map(([k, v]) => [k === 'meta' ? k : `p${k}`, v])); tabs.push({ id: `t${Date.now().toString(36)}`, name: 'Painting', doc: build(meta, by) }); }
  }
  return { tabs, active: s?.active, lost };
}

export const loadAssets = () => run(ASSETS, 'readonly', (s) => s.getAll());
export const dropAsset = (id) => run(ASSETS, 'readwrite', (s) => s.delete(id));
export const saveAsset = (a) => run(ASSETS, 'readwrite', (s) => s.put(a, a.id));
