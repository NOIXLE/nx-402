/* Timelapse: small pictures of the painting are kept in this browser while you work, and turned into a
 * video on request. A picture is taken at most every 0.7 s and only when something changed.
 */
import { app, el } from './app.js';
import { openPanel, closePanel, panelOpen } from './panels.js';
import { slider } from './controls.js';
import { saveFrame, readFrame, dropFrames, thinFrames } from './store.js';

const SIDE = 1280; const GAP = 700; const MOST = 1600; const HOLD = 1500;
const TYPES = [['video/mp4;codecs=avc1.640028', 'mp4'], ['video/mp4', 'mp4'], ['video/webm;codecs=vp9', 'webm'], ['video/webm', 'webm']];
let timer = 0; let chain = Promise.resolve(); let seconds = 20; let playing = null;

/** Something changed in a painting. Cheap when it isn't being recorded. */
export function filmed(tab) { if (!tab?.film?.on || timer || tab !== app.tab) return; timer = setTimeout(() => { timer = 0; if (app.tab !== tab || !tab.film?.on) return; if (app.mode) { filmed(tab); return; } shoot(tab); }, GAP); }

function shoot(tab) {
  const f = tab.film; f.tick = ((f.tick || 0) + 1) % f.every; if (f.tick) return chain; const { doc, view } = app; const k = Math.min(1, SIDE / Math.max(doc.width, doc.height)); const even = (v) => Math.max(2, Math.round(v * k / 2) * 2);
  const c = new OffscreenCanvas(even(doc.width), even(doc.height)); const g = c.getContext('2d'); g.imageSmoothingQuality = 'medium'; g.scale(c.width / doc.width, c.height / doc.height); view.paper(g, 1 / k, true); g.drawImage(view.sheet, 0, 0);
  chain = chain.then(async () => {
    const blob = await c.convertToBlob({ type: 'image/webp', quality: 0.86 }); if (tab.film !== f || !app.tabs.includes(tab)) return; await saveFrame(tab.id, f.n, blob); f.n++;
    if (f.n >= MOST) { await thinFrames(tab.id, f.n); f.n = Math.ceil(f.n / 2); f.every *= 2; } if (panelOpen('film')) syncCount();
  }).catch((err) => { console.error('[Paint] timelapse picture not saved', err); if (f.on) { f.on = false; app.toast('The timelapse stopped: this browser has no room for more pictures', 'error'); } });
  return chain;
}

/** Shows the recording on a canvas in `length` seconds. Returns false if it was stopped. */
async function play(tab, c, length, run, tell) {
  const { n } = tab.film; const count = Math.min(n, Math.round(length * 30)); const g = c.getContext('2d'); const start = performance.now(); const frame = () => new Promise((r) => requestAnimationFrame(r)); let last = null;
  const show = () => { const k = Math.min(c.width / last.width, c.height / last.height); const w = last.width * k; const h = last.height * k; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(last, (c.width - w) / 2, (c.height - h) / 2, w, h); };
  for (let i = 0; i < count; i++) {
    const blob = await readFrame(tab.id, count === 1 ? 0 : Math.round(i * (n - 1) / (count - 1))); if (run.stop) return false; if (!blob) continue; last?.close(); last = await createImageBitmap(blob); do await frame(); while (!run.stop && performance.now() - start < i * length * 1000 / count); if (run.stop) return false; show(); tell?.((i + 1) / count);
  }
  const end = performance.now() + HOLD; while (last && !run.stop && performance.now() < end) { await frame(); show(); } last?.close(); return !run.stop;
}
const stop = () => { if (playing) playing.stop = true; playing = null; };

async function sizeOf(tab) { const b = await createImageBitmap(await readFrame(tab.id, tab.film.n - 1)); const s = [b.width, b.height]; b.close(); return s; }
async function saveVideo(tab, view, button) {
  if (playing?.saving) { stop(); return; } stop(); const run = playing = { stop: false, saving: true }; button.textContent = 'Stop';
  try {
    if (typeof MediaRecorder === 'undefined') throw new Error('no recorder'); const [type, ext] = TYPES.find(([t]) => MediaRecorder.isTypeSupported(t)) || []; if (!type) throw new Error('no video format');
    await chain; const c = view; [c.width, c.height] = await sizeOf(tab); const parts = []; const rec = new MediaRecorder(c.captureStream(30), { mimeType: type, videoBitsPerSecond: 9e6 }); rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); }; const over = new Promise((r) => { rec.onstop = r; });
    rec.start(500); const whole = await play(tab, c, seconds, run, (k) => { button.textContent = `Stop (${Math.round(k * 100)}%)`; }); rec.stop(); await over; if (whole) { const blob = new Blob(parts, { type: type.split(';')[0] }); app.lastVideo = { size: blob.size, type: blob.type }; app.download(blob, `${app.fileName(tab)} timelapse.${ext}`); app.toast('Timelapse saved', 'success'); }
  } catch (err) { console.error('[Paint] timelapse video failed', err); app.toast('This browser could not create the video', 'error'); } finally { if (playing === run) playing = null; button.textContent = 'Save video'; }
}

let count = null; const syncCount = () => { const f = app.tab?.film; if (count) count.textContent = f?.n ? `${f.n} picture${f.n > 1 ? 's' : ''} so far` : 'Nothing recorded yet'; };
export function openTimelapse() {
  if (panelOpen('film')) { closePanel(); return; } const { tab } = app; const film = () => tab.film; const box = el('input', { type: 'checkbox' }); box.checked = !!film()?.on; count = el('p', { class: 'tip' }); const c = el('canvas', { class: 'film', width: 640, height: 400, 'aria-label': 'Timelapse' });
  box.addEventListener('change', () => { tab.film = { n: 0, every: 1, ...film(), on: box.checked }; if (box.checked && !film().n) shoot(tab); app.saveTab(tab); });
  const some = () => { if (film()?.n) return true; app.toast('Turn it on and paint something first', 'warn'); return false; };
  const show = async () => { if (!film()?.n) return; try { [c.width, c.height] = await sizeOf(tab); const b = await createImageBitmap(await readFrame(tab.id, film().n - 1)); c.getContext('2d').drawImage(b, 0, 0); b.close(); } catch { /* the picture shows when it plays */ } };
  const save = el('button', { type: 'button', class: 'btn btn-xs btn-primary', onclick: () => { if (some()) saveVideo(tab, c, save); } }, 'Save video');
  openPanel({ id: 'film', title: 'Timelapse', close: stop, rows: [el('label', { class: 'check' }, box, ' Record this painting'), count, c, slider({ label: 'Video length', min: 5, max: 120, unit: ' s', def: 20, get: () => seconds, set: (v) => { seconds = v; } }), el('div', { class: 'row-buttons' }, el('button', { type: 'button', class: 'btn btn-xs', onclick: async () => { if (playing) { if (!playing.saving) stop(); return; } if (!some()) return; await chain; const run = playing = { stop: false }; [c.width, c.height] = await sizeOf(tab); await play(tab, c, Math.min(seconds, 15), run); if (playing === run) playing = null; } }, 'Play'), save, el('button', { type: 'button', class: 'btn btn-xs', onclick: async () => { if (!film()?.n || playing) return; if (!await app.ask('Delete this recording?', 'The painting itself is not touched.', 'Delete')) return; await chain; await dropFrames(tab.id); tab.film = { n: 0, every: 1, on: film().on }; c.getContext('2d').clearRect(0, 0, c.width, c.height); syncCount(); app.saveTab(tab); } }, 'Delete')), el('p', { class: 'tip' }, 'Saving takes as long as the video lasts. Keep this window in view until it ends.')] });
  syncCount(); show();
}
