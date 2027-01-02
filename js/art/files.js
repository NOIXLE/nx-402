/* Files on disk that the app can come back to: Save writes over the same file, and the last ones
 * opened or saved are listed. Only where the browser offers it (Chrome, Edge); elsewhere, downloads.
 */
import { app, el } from './app.js';
import { openPanel, closePanel } from './panels.js';
import { saveAsset } from './store.js';

const KEEP = 12; let recent = [];
export const canSave = () => typeof window.showSaveFilePicker === 'function';
export const canOpen = () => typeof window.showOpenFilePicker === 'function';
const SAVE = {
  psd: { description: 'Photoshop document', accept: { 'image/vnd.adobe.photoshop': ['.psd'] } },
  png: { description: 'PNG picture', accept: { 'image/png': ['.png'] } },
  jpg: { description: 'JPEG picture', accept: { 'image/jpeg': ['.jpg', '.jpeg'] } },
  webp: { description: 'WebP picture', accept: { 'image/webp': ['.webp'] } }
};
const IMAGES = [{ description: 'Pictures and PSD', accept: { 'image/*': ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif'], 'image/vnd.adobe.photoshop': ['.psd'] } }];
const cancelled = (err) => err?.name === 'AbortError';

export function loadRecent(rows) { const r = rows.find((a) => a.type === 'recent'); recent = Array.isArray(r?.list) ? r.list.filter((x) => x?.handle && x.name) : []; }
export async function remember(handle) {
  const same = await Promise.all(recent.map((r) => r.handle.isSameEntry(handle).catch(() => false))); recent = [{ name: handle.name, handle, at: Date.now() }, ...recent.filter((_, i) => !same[i])].slice(0, KEEP);
  saveAsset({ id: 'recent', type: 'recent', list: recent }).catch((err) => console.error('[Paint] recent files not saved', err));
}
/** [{ file, handle }], or [] when nothing was chosen. */
export async function pickFiles() {
  try { const list = await window.showOpenFilePicker({ multiple: true, types: IMAGES, id: 'paint' }); return await Promise.all(list.map(async (handle) => ({ handle, file: await handle.getFile() }))); } catch (err) { if (cancelled(err)) return []; throw err; }
}
/** Asks where to save and as what; the type of `name` is offered first. `only` limits the types. Null when cancelled. */
export async function pickPlace(name, only = '') {
  const ext = name.split('.').pop().toLowerCase().replace('jpeg', 'jpg'); const types = only ? [SAVE[only]] : [SAVE[ext], ...Object.keys(SAVE).filter((k) => k !== ext).map((k) => SAVE[k])].filter(Boolean);
  try { return await window.showSaveFilePicker({ suggestedName: name, types, excludeAcceptAllOption: true, id: 'paint' }); } catch (err) { if (cancelled(err)) return null; throw err; }
}
/** Pictures that can be saved back in their own format. */
const FORMATS = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
export const formatOf = (name) => FORMATS[/\.([^.]+)$/.exec(name || '')?.[1].toLowerCase()] || null;
/** Files dropped on the window: [{ file, handle }]. Has to be called during the event itself. */
export function dropped(data) {
  const items = [...(data.items || [])].filter((i) => i.kind === 'file'); if (!items.length) return Promise.resolve([...data.files].map((file) => ({ file, handle: null })));
  return Promise.all(items.map((i) => { const file = i.getAsFile(); const asked = i.getAsFileSystemHandle?.(); return Promise.resolve(asked).catch(() => null).then((h) => ({ file, handle: h?.kind === 'file' ? h : null })); })).then((l) => l.filter((x) => x.file));
}
/** When the file was last changed, or null when it is no longer there. */
export async function stampOf(handle) { try { return (await handle.getFile()).lastModified; } catch (err) { if (err?.name === 'NotFoundError') return null; throw err; } }
export async function allowed(handle, mode) { return !handle.queryPermission || await handle.queryPermission({ mode }) === 'granted' || await handle.requestPermission({ mode }) === 'granted'; }
/** The old file stays whole until the new one is completely written. */
export async function write(handle, bytes) { const w = await handle.createWritable(); try { await w.write(bytes); await w.close(); } catch (err) { await w.abort?.().catch(() => {}); throw err; } }

export function openRecent(open) {
  const day = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const go = async (r) => { closePanel(); try { if (!await allowed(r.handle, 'read')) { app.toast('The browser needs your permission to read that file', 'warn'); return; } await open(await r.handle.getFile(), r.handle); } catch (err) { console.error('[Paint] recent file', err); app.toast(`"${r.name}" could not be opened. It may have been moved or deleted.`, 'error'); } };
  openPanel({ id: 'recent', title: 'Recent files', rows: recent.length ? [el('div', { class: 'history' }, ...recent.map((r) => el('button', { type: 'button', onclick: () => go(r) }, r.name, el('small', {}, day(r.at)))))] : [el('p', { class: 'tip' }, canOpen() ? 'Files you open or save will be listed here.' : 'This browser cannot reopen files by itself. Chrome and Edge can.')], buttons: recent.length ? [['Clear list', () => { recent = []; saveAsset({ id: 'recent', type: 'recent', list: [] }).catch(() => {}); openRecent(open); }]] : [] });
}
