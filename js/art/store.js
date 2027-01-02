/* Saves every open painting in this browser (IndexedDB), writing only what changed. */
import { Raster, TILE, SOLID, keyX, keyY } from './tiles.js';
import { ArtDocument } from './document.js';
import { adopt } from '../migrate.js';

const DB = 'nx-eye-paint';
const OLD = 'painting'; // single painting of the first version: only read, never deleted
const DOCS = 'docs';
const ASSETS = 'assets'; // the user's own shapes and textures
const FRAMES = 'frames'; // timelapse pictures: [tab id, number]
const LEN = TILE * TILE * 4;

async function open() {
  await adopt('nx-402-paint', DB, 4, [OLD, ASSETS, DOCS, FRAMES]);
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

/** Rasters are stored in squares of 8 × 8 tiles, so a stroke only writes the squares it went through. */
const squareOf = (key) => (keyY(key) >> 3) * 512 + (keyX(key) >> 3);
/** What has to be written: { head, parts: [[square, row]], gone: [square], squares }. `old`: what is on disk already. */
function pack(raster, old, fresh) {
  const solid = []; const squares = new Map(); const changed = new Set();
  for (const [key, t] of raster.tiles) { if (t === SOLID) solid.push(key); else { const q = squareOf(key); if (!squares.has(q)) squares.set(q, []); squares.get(q).push(key); } if (!old?.squares || old.tiles.get(key) !== t || fresh.has(key)) changed.add(squareOf(key)); }
  if (old?.squares) for (const key of old.tiles.keys()) if (!raster.tiles.has(key)) changed.add(squareOf(key));
  const parts = []; for (const q of changed) { const keys = squares.get(q); if (!keys) continue; const data = new Uint16Array(keys.length * LEN); keys.forEach((key, i) => data.set(raster.tiles.get(key), i * LEN)); parts.push([q, { keys: Uint32Array.from(keys), data }]); }
  return { head: { solid: Uint32Array.from(solid), squares: Uint32Array.from(squares.keys()) }, parts, gone: [...(old?.squares || [])].filter((q) => !squares.has(q)), squares: new Set(squares.keys()) };
}
/** Also reads paintings of earlier versions, with all the tiles in one row. */
function unpack(row, w, h, part = () => null) { const r = new Raster(w, h); const add = (p) => p?.keys?.forEach((key, i) => r.tiles.set(key, p.data.slice(i * LEN, (i + 1) * LEN))); add(row); row?.squares?.forEach((q) => add(part(q))); row?.solid?.forEach((key) => r.tiles.set(key, SOLID)); return r; }

/** What is already on disk: tab id → Map(row name → { raster, version, tiles, squares }) */
const written = new Map();

/** Writes one painting. List and pixels go in one transaction, so a crash never leaves half a painting. */
export async function saveTab(tab) {
  const { doc, id } = tab; const seen = written.get(id) || new Map(); const now = new Map(); const rows = []; const parts = []; const gone = []; const taken = [];
  const add = (name, raster) => {
    if (!raster) return; const old = seen.get(name); if (old && old.raster === raster && old.version === raster.version) { now.set(name, old); return; }
    const { fresh } = raster; raster.fresh = new Set(); taken.push([raster, fresh]); const p = pack(raster, old?.raster === raster ? old : old && { ...old, tiles: new Map() }, fresh);
    now.set(name, { raster, version: raster.version, tiles: new Map(raster.tiles), squares: p.squares }); rows.push([name, p.head]); for (const [q, row] of p.parts) parts.push([`${name}#${q}`, row]); for (const q of p.gone) gone.push(`${name}#${q}`);
  };
  for (const l of doc.layers) { add(`p${l.id}`, l.raster); add(`m${l.id}`, l.mask); add(`o${l.id}`, l.beyond); }
  add('sel', doc.selection);
  const meta = {
    version: 2, name: tab.name, ext: tab.ext || '', handle: tab.handle || null, stamp: tab.stamp || 0, modified: tab.saved !== doc.rev, film: tab.film || null, deep: !!doc.deep, width: doc.width, height: doc.height, activeId: doc.activeId, nextId: doc.nextId, onMask: doc.onMask, guides: doc.guides || null, selected: !!doc.selection,
    layers: doc.layers.map(({ raster, mask, beyond, ...rest }) => ({ ...rest, hasMask: !!mask, hasBeyond: !!beyond, beyondSize: beyond ? [beyond.width, beyond.height] : undefined }))
  };
  // One square after another, so the pen never waits for a big painting. It is still a single transaction
  try {
    await run(DOCS, 'readwrite', (s) => { s.put(meta, [id, 'meta']); for (const [name, row] of rows) s.put(row, [id, name]); for (const name of gone) s.delete([id, name]); for (const name of seen.keys()) if (!now.has(name)) s.delete(IDBKeyRange.bound([id, name], [id, `${name}#\uffff`])); const next = () => { const p = parts.pop(); if (p) s.put(p[1], [id, p[0]]).onsuccess = next; }; next(); });
  } catch (err) { for (const [raster, fresh] of taken) for (const key of fresh) raster.fresh.add(key); throw err; }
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
  const get = (name, [w, h] = [meta.width, meta.height]) => { const row = rows.get(name); const r = unpack(row, w, h, (q) => rows.get(`${name}#${q}`)); now.set(name, { raster: r, version: r.version, tiles: new Map(r.tiles), squares: row?.squares ? new Set(row.squares) : null }); return r; };
  doc.layers = meta.layers.map(({ hasMask, hasBeyond, beyondSize, ...l }) => ({ kind: 'layer', parent: 0, mask: null, maskOn: true, fx: null, text: null, open: true, collage: false, ...l, raster: l.kind === 'folder' ? null : get(`p${l.id}`), ...(hasMask ? { mask: get(`m${l.id}`) } : {}), beyond: hasBeyond ? get(`o${l.id}`, beyondSize || [meta.width * 3, meta.height * 3]) : null }));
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
    try { const rows = await readAll(DOCS, IDBKeyRange.bound([id], [id, []])); const meta = rows.get('meta'); if (!meta) { lost++; continue; } tabs.push({ id, name: meta.name, ext: meta.ext ?? (/\.([^.]+)$/.exec(meta.handle?.name || '')?.[1] || ''), handle: meta.handle || null, stamp: meta.stamp || 0, saved: meta.modified === false ? 0 : -1, film: meta.film || null, doc: build(meta, rows, id) }); } catch (err) { lost++; console.error('[Paint] could not read a painting', err); }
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
