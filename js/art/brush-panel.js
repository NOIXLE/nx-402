/* Settings of the brush in use. What you change all the time is always in view; the rest is in
 * sections that say in one line what they are set to, and stay open or closed as you leave them.
 */
import { $, el, icon, Raster, ONE } from './app.js';
import { slider, segments, tiles } from './controls.js';
import { fieldRow } from './tools.js';
import { Stroke, canBlend, SCATTER } from './brush.js';
import { Liquify, LIQUIFY_MODES } from './liquify.js';
import { BLEND_MODES } from './blend.js';
import { TONES, RANGES } from './retouch.js';
import { listAssets, getStamp, getTexture, getHairs, isOwn, makeRandom } from './shapes.js';
import { TOOLS, SCATTER_PRESETS } from './presets.js';
import { keysFor, pretty } from './keys.js';

const EDGE_PATHS = ['M0 16Q8 15 12 1Q16 15 24 16Z', 'M0 16Q6 14 9 2H15Q18 14 24 16Z', 'M0 16Q4 14 6 2H18Q20 14 24 16Z', 'M0 16Q2 14 3 2H21Q22 14 24 16Z', 'M1 16V2H23V16Z'];
const NO_SHAPE = { type: '', id: '', amount: 50 }; const NO_TEXTURE = { id: '', amount: 50, scale: 100, invert: false }; const NO_TIP = { ratio: 100, angle: 0 }; const NO_TILT = { size: 0, density: 0, flatten: 0, angle: false };
const nameOf = (list, id) => list.find((x) => x[0] === id)?.[1] || '';

// --- Pictures for the choices: black with transparency (the dark theme inverts them) ---
const gray = (w, h, alpha) => { const d = new ImageData(w, h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.data[(y * w + x) * 4 + 3] = alpha(x, y); return d; };
const stampPicture = (id) => ({ key: `stamp:${id}`, w: 64, h: 64, make: () => { const s = getStamp(id, 0, true).find((l) => l.size <= 64); return gray(64, 64, (x, y) => s.data[Math.floor(y * s.size / 64) * s.size + Math.floor(x * s.size / 64)]); } });
const texturePicture = (id) => ({ key: `texture:${id}`, w: 64, h: 64, make: () => { const t = id && getTexture(id); const n = t ? Math.sqrt(t.length) : 0; return gray(64, 64, (x, y) => (t ? t[y * n + x] : 150)); } });
const dabPicture = (v) => ({ key: `dab:${v}`, w: 64, h: 64, make: () => { const [type, ...id] = v.split(':'); const r = new Raster(64, 64); new Stroke(r, { kind: 'pencil', size: type === 'blot' ? 46 : 56, minSize: 0, density: 100, minDensity: 0, edge: 4, shape: type ? { type, id: id.join(':'), amount: 65 } : null }, [0, 0, 0]).to(32, 32, 1); return new ImageData(r.toRGBA8(), 64, 64); } });
const presetPicture = (i) => ({ key: `preset:${i}`, w: 132, h: 72, make: () => {
  const p = SCATTER_PRESETS[i]; const r = new Raster(132, 72); const s = new Stroke(r, { kind: 'scatter', size: Math.min(26, p.size * 0.4), minSize: 100, density: 100, minDensity: 100, edge: 4, scatter: { ...p.scatter, scatter: Math.min(p.scatter.scatter, 120), colorJitter: 0, hueJitter: 0, satJitter: 0, valJitter: 0 } }, [0, 0, 0], { random: makeRandom(9 + i), small: true });
  for (let k = 0; k <= 24; k++) s.to(16 + k * 4.2, 36 + Math.sin(k / 3.8) * 10, 1); return new ImageData(r.toRGBA8(), 132, 72);
} });

/** What a tool leaves on the canvas, for its button. Null for tools that need a picture under them. */
export function toolPicture({ brush: b }) {
  if (['clone', 'heal', 'tone'].includes(b.kind)) return null; const w = 150; const h = 44; const { mode, ...look } = b;
  return { key: `tool:${JSON.stringify(look)}`, w, h, make: () => {
    const r = new Raster(w, h); const under = ['smudge', 'blur', 'liquify', 'eraser'].includes(b.kind); const size = Math.min(b.kind === 'scatter' ? 24 : 34, 3 + Math.log2(1 + b.size) * (under ? 3.4 : 2.7));
    if (under) { const d = new Uint16Array(w * h * 4); for (let i = 0; i < w * h; i++) if (b.kind === 'eraser' || Math.floor(((i % w) + Math.floor(i / w) * 0.5) / 10) % 2) d[i * 4 + 3] = b.kind === 'eraser' ? ONE * 0.45 : ONE * 0.8; r.paste(0, 0, w, h, d); }
    const own = { ...look, size: under ? size : Math.max(2, size), density: under && b.kind === 'eraser' ? Math.max(60, b.density) : Math.max(25, b.density) }; const s = b.kind === 'liquify' ? new Liquify(r, { ...own, size: 40 }, null) : new Stroke(r, own, [0, 0, 0], { random: makeRandom(5), second: [0, 0, 0], small: true });
    for (let i = 0; i <= 30; i++) { const t = i / 30; s.to(18 + (w - 36) * t, h / 2 + Math.sin(t * 6.28) * 7, 0.15 + 0.85 * Math.sin(t * 3.14)); } return new ImageData(r.toRGBA8(), w, h);
  } };
}

/** ctx: state, currentTool(), setBrush(props), importAsset(set), dropAsset(type, id), save() */
export function initBrushPanel({ state, currentTool, setBrush, importAsset, dropAsset, save }) {
  let syncs = []; let shown = '';

  function build() {
    const tool = currentTool(); const b = tool.brush; const { kind } = b; const box = $('params'); const top = shown === tool.id ? box.scrollTop : 0; shown = tool.id; syncs = []; const all = []; let rows = all;
    const base = TOOLS.find((t) => t.id === (tool.from || tool.id))?.brush; const add = (row, on = row.sync) => { rows.push(row); if (on) syncs.push(on); return row; };
    const again = () => { setBrush({}); build(); };
    const bar = (label, key, o = {}) => add(slider({ label, min: 0, max: 100, unit: '%', def: base?.[key] ?? (key === 'pressCurve' ? 0 : undefined), get: () => b[key] ?? 0, set: (v) => setBrush({ [key]: v }), ...o }));
    const put = (group, none, props) => { b[group] = { ...none, ...b[group], ...props }; };
    const inner = (group, none, label, key, min, max, unit = '%', title = '') => add(slider({ label, min, max, unit, title, def: base?.[group]?.[key] ?? none[key], get: () => b[group]?.[key] ?? none[key], set: (v) => { put(group, none, { [key]: v }); setBrush({}); } }));
    const check = (label, get, set, title = '') => { const c = el('input', { type: 'checkbox' }); c.addEventListener('change', () => set(c.checked)); add(el('label', { class: 'check', title }, c, ` ${label}`), () => { c.checked = !!get(); }); };
    const flag = (group, none, label, key, title) => check(label, () => b[group]?.[key] ?? none[key], (v) => { put(group, none, { [key]: v }); setBrush({}); }, title);
    /** A setting the pen can control: the pen button turns that on and shows its lightest value. */
    const pressed = (label, key, minKey, onKey, o) => {
      const main = slider({ label, unit: '%', min: 0, max: 100, def: base?.[key], get: () => b[key], set: (v) => setBrush({ [key]: v }), ...o });
      const pen = el('button', { type: 'button', class: 'pen-btn', title: `Pen pressure changes ${label.toLowerCase()}`, 'aria-label': `Pen pressure changes ${label.toLowerCase()}`, onclick: () => { setBrush({ [onKey]: !b[onKey] }); } }, icon('stylus_note'));
      const low = slider({ label: 'Lightest touch', small: true, min: 0, max: 100, unit: '%', def: base?.[minKey], title: `${label} when you barely press`, get: () => b[minKey], set: (v) => setBrush({ [minKey]: v }) });
      add(el('div', { class: 'press-row' }, main, pen, low), () => { main.sync(); low.sync(); low.hidden = !b[onKey]; pen.setAttribute('aria-pressed', String(!!b[onKey])); });
    };
    const section = (id, title, summary, fillIn) => {
      const open = !!state.sections[id]; const info = el('small'); const head = el('button', { type: 'button', class: 'sec-head', 'data-section': id, 'aria-expanded': String(open), onclick: () => { state.sections[id] = !open; save(); build(); const h = $('params').querySelector(`[data-section="${id}"]`); h?.focus({ preventScroll: true }); if (!open) h?.parentNode.scrollIntoView({ block: 'nearest' }); } }, el('b', {}, title), info, icon('expand_more', 'icon-sm'));
      const body = el('div', { class: 'sec-body' }); all.push(el('div', { class: 'sec' }, head, ...(open ? [body] : []))); syncs.push(() => { info.textContent = open ? '' : summary(); }); if (!open) return; rows = []; fillIn(); body.append(...rows); rows = all;
    };

    const size = { min: 0.7, max: 1000, log: true, show: (v) => `${v} px`, title: `On the canvas: hold ${pretty(keysFor('holdSize')[0] || 'ctrl+alt')} and drag sideways for size, up or down for density` };
    if (kind === 'liquify') {
      bar('Size', 'size', size); bar('Strength', 'density'); add(fieldRow({ type: 'choice', label: 'Effect', options: LIQUIFY_MODES }, () => b.liquify, (v) => setBrush({ liquify: v }))); rows.push(el('p', { class: 'tip' }, 'Pushes the picture around. Works inside the selection.'));
      box.replaceChildren(...all); finish(tool); return;
    }
    if (kind !== 'scatter' && !b.binary) {
      const edges = el('div', { class: 'edges', role: 'group', 'aria-label': 'Edge' });
      EDGE_PATHS.forEach((d, i) => { const e = el('button', { type: 'button', class: 'edge', title: ['Softest edge', 'Soft edge', 'Medium edge', 'Firm edge', 'Hard edge'][i], onclick: () => setBrush({ edge: i }) }); e.setAttribute('aria-label', e.title); e.innerHTML = `<svg viewBox="0 0 24 17" preserveAspectRatio="none" aria-hidden="true"><path fill="currentColor" d="${d}"/></svg>`; edges.append(e); });
      add(edges, () => [...edges.children].forEach((e, i) => e.setAttribute('aria-pressed', String(b.edge === i))));
    }
    pressed('Size', 'size', 'minSize', 'sizePressure', size); if (!b.binary) pressed('Density', 'density', 'minDensity', 'densityPressure', {});
    if (kind === 'blur') bar('Blur width', 'blurWidth'); if (kind === 'smudge') bar('Add my color', 'tint', { def: 0, title: 'The smudge also paints with your color as it goes' });
    if (kind === 'tone') { bar('Strength', 'amount', { title: 'The most it changes in one stroke' }); add(fieldRow({ type: 'choice', label: 'Effect', options: TONES }, () => b.tone, (v) => setBrush({ tone: v }))); add(fieldRow({ type: 'choice', label: 'Works on', options: RANGES }, () => b.range || 'all', (v) => setBrush({ range: v }))); }
    if (kind === 'clone' || kind === 'heal') {
      check('Copy from the whole image', () => b.merged, (v) => setBrush({ merged: v }), 'On: also sees the other layers, so you can retouch on an empty one');
      rows.push(el('p', { class: 'tip' }, kind === 'clone' ? 'Alt + click where to copy from, then paint.' : 'Paint over a spot and lift the pen: it finds matching texture nearby. Alt + click to choose the source yourself.'));
    }
    if (canBlend(b)) add(fieldRow({ type: 'choice', label: 'Mode', options: BLEND_MODES.filter(Boolean) }, () => b.mode || 'normal', (v) => setBrush({ mode: v })));

    if (kind === 'brush' || kind === 'marker') section('mix', 'Color mixing', () => `Blend ${b.blending} · Stay ${b.persistence}`, () => {
      bar('Blending', 'blending', { title: 'How much it picks up the color underneath' }); if (kind === 'brush') bar('Dilution', 'dilution', { title: 'How much it thins out over transparent areas' }); bar('Persistence', 'persistence', { title: 'How long the picked up color stays on the brush' });
      if (kind === 'brush') { bar('Blur with pressure', 'blurPressure'); check('Keep opacity', () => b.keepOpacity, (v) => setBrush({ keepOpacity: v })); }
    });
    const upload = (type, set) => () => importAsset(Object.assign((v) => set(v), { type }));
    const removal = (type, id, after) => { if (isOwn(type, id)) rows.push(el('button', { type: 'button', class: 'ghost-btn', onclick: () => { dropAsset(type, id); after(); } }, `Remove "${nameOf(listAssets(type), id)}" from the list`)); };
    if (kind === 'scatter') {
      const sc = (label, key, min, max, unit, title) => inner('scatter', SCATTER, label, key, min, max, unit, title); const S = () => ({ ...SCATTER, ...b.scatter });
      section('presets', 'Starting points', () => `${SCATTER_PRESETS.length} presets`, () => add(tiles({ label: 'Starting points', columns: 3, options: SCATTER_PRESETS.map((p, i) => [i, p.name, p.group]), get: () => SCATTER_PRESETS.findIndex((p) => p.size === b.size && Object.keys(p.scatter).every((k) => String(p.scatter[k]) === String(b.scatter?.[k] ?? SCATTER[k]))), set: (i) => { Object.assign(b, { size: SCATTER_PRESETS[i].size, scatter: structuredClone(SCATTER_PRESETS[i].scatter) }); again(); }, picture: presetPicture })));
      const mixed = () => S().also || []; section('scatter', 'Shape and spread', () => `${nameOf(listAssets('stamp'), S().stamp)}${mixed().length ? ` + ${mixed().length} more` : ''}`, () => {
        const one = (v) => { put('scatter', SCATTER, { stamp: v, also: [] }); again(); };
        const set = (v) => { if (!state.sections.mixShapes) { one(v); return; } let l = [S().stamp, ...mixed()]; l = l.includes(v) ? l.filter((x) => x !== v) : [...l, v].slice(-12); if (l.length) put('scatter', SCATTER, { stamp: l[0], also: l.slice(1) }); setBrush({}); };
        check('Mix several shapes', () => state.sections.mixShapes, (v) => { state.sections.mixShapes = v; if (!v && mixed().length) one(S().stamp); save(); }, 'On: tap shapes to add them or take them out. The brush picks one at random each time.');
        add(tiles({ label: 'Shape', options: listAssets('stamp'), get: () => [S().stamp, ...mixed()], set, picture: stampPicture, add: upload('stamp', set) })); removal('stamp', S().stamp, () => one('dot'));
        sc('Spacing', 'spacing', 1, 300); sc('Spread', 'scatter', 0, 500); sc('Count', 'count', 1, 20, ''); flag('scatter', SCATTER, 'Spread along the stroke too', 'allDirections'); flag('scatter', SCATTER, 'Keep most near the center', 'gaussian'); flag('scatter', SCATTER, 'One side, then the other', 'alternate', 'For footprints, vines and stitches: shapes take turns on both sides of the stroke, at half the spread'); sc('Smaller farther out', 'fade', 0, 100); sc('Light touch: less spread', 'pressSpread', 0, 100); sc('Light touch: fewer', 'pressCount', 0, 100);
      });
      section('turn', 'Direction', () => `${{ path: 'Follows the stroke', fixed: 'Fixed', out: 'Outward' }[S().angleMode]}${S().angle ? ` · ${S().angle}°` : ''}`, () => { add(segments({ label: 'Points', options: [['path', 'With stroke'], ['fixed', 'Fixed'], ['out', 'Outward']], get: () => S().angleMode, set: (v) => { put('scatter', SCATTER, { angleMode: v }); setBrush({}); } })); sc('Angle', 'angle', -180, 180, '°'); sc('Width', 'ratio', 5, 200); });
      section('vary', 'Randomness', () => `Size ${S().sizeJitter}% · Angle ${S().angleJitter}%`, () => { sc('Size', 'sizeJitter', 0, 100); sc('Angle', 'angleJitter', 0, 100); sc('Width', 'ratioJitter', 0, 100); sc('Count', 'countJitter', 0, 100); sc('Density', 'densityJitter', 0, 100); flag('scatter', SCATTER, 'Mirror some of them', 'flip'); });
      section('color', 'Color variation', () => (['colorJitter', 'hueJitter', 'satJitter', 'valJitter'].some((k) => S()[k]) ? 'On' : 'Off'), () => { sc('Toward second color', 'colorJitter', 0, 100); sc('Hue', 'hueJitter', 0, 100); sc('Saturation', 'satJitter', 0, 100); sc('Brightness', 'valJitter', 0, 100); flag('scatter', SCATTER, 'Vary every shape', 'eachShape', 'Off: shapes drawn together share a color'); });
    }
    const plain = !['scatter', 'smudge', 'blur'].includes(kind); const round = plain && !['flat', 'bristle'].includes(b.shape?.type);
    if (plain) {
      const list = [['', 'Round', 'Hairs'], ...listAssets('hairs').flatMap(([id, n, g]) => [[`bristle:${id}`, n, g === 'Yours' ? g : 'Hairs'], ...(id ? [] : [['flat:', 'Flat bristle', 'Hairs']])]), ...listAssets('blot').map(([id, n, g]) => [`blot:${id}`, n, g === 'Yours' ? g : 'Messy edges'])]; const value = () => (b.shape?.type ? `${b.shape.type}:${b.shape.id || ''}` : '');
      section('shape', 'Tip shape', () => `${b.binary ? 'Round' : nameOf(list, value())}${round && (b.tip?.ratio ?? 100) < 100 ? ` · ${b.tip.ratio}%` : ''}`, () => {
        if (!b.binary) { const set = (v) => { const [type, ...id] = v.split(':'); put('shape', NO_SHAPE, { type, id: id.join(':') }); delete b.shape.turn; again(); }; add(tiles({ label: 'Tip shape', options: list, get: value, set, picture: dabPicture, add: [['+', 'Add your own messy edges: dark parts push the edge out', upload('blot', set)], ['+ ⁖', 'Add your own hairs: a picture where every dark dot is a hair', upload('hairs', set)]] }));
          const type = b.shape?.type; const mine = b.shape?.id && isOwn(type === 'blot' ? 'blot' : 'hairs', b.shape.id); if (type && !(mine && type === 'bristle')) inner('shape', NO_SHAPE, type === 'blot' ? 'Mess' : 'Hairs', 'amount', 0, 100);
          if (type === 'bristle') check('Turns with the stroke', () => getHairs(b.shape).turns, (v) => { b.shape.turn = v; setBrush({}); }); if (mine) removal(type === 'blot' ? 'blot' : 'hairs', b.shape.id, () => set('')); }
        if (round) { inner('tip', NO_TIP, 'Roundness', 'ratio', 5, 100); inner('tip', NO_TIP, 'Angle', 'angle', -90, 90, '°'); }
      });
    }
    if (kind !== 'smudge' && kind !== 'blur') {
      const list = [['', 'No texture'], ...listAssets('texture')];
      section('texture', 'Texture', () => (b.texture?.id ? `${nameOf(list, b.texture.id)} · ${b.texture.amount}%` : 'None'), () => {
        const set = (v) => { put('texture', NO_TEXTURE, { id: v }); again(); }; add(tiles({ label: 'Texture', options: list, get: () => b.texture?.id || '', set, picture: (id) => (id ? texturePicture(id) : { key: 'none', w: 64, h: 64, make: () => gray(64, 64, (x, y) => (Math.abs(x + y - 63) < 2 ? 130 : 0)) }), add: upload('texture', set) }));
        if (b.texture?.id) { removal('texture', b.texture.id, () => set('')); inner('texture', NO_TEXTURE, 'Intensity', 'amount', 0, 100); inner('texture', NO_TEXTURE, 'Scale', 'scale', 25, 400); flag('texture', NO_TEXTURE, 'Invert', 'invert'); }
      });
    }
    if (['pencil', 'brush', 'eraser'].includes(kind) && !b.binary) section('build', 'Paint build-up', () => [b.amplify ? `Faster ${b.amplify}%` : '', b.fine ? 'Fine steps' : ''].filter(Boolean).join(' · ') || 'Standard', () => { bar('Build up faster', 'amplify', { def: 0, title: 'Paint gets dense in fewer passes' }); check('Finer steps', () => b.fine, (v) => setBrush({ fine: v }), 'Smooths faint ripples along the stroke of very big or flat brushes. A bit slower.'); });
    section('pen', 'Pen feel', () => { const t = { ...NO_TILT, ...b.tilt }; const c = b.pressCurve || 0; return [c ? (c < 0 ? 'Light hand' : 'Heavy hand') : '', t.size || t.density || (round && t.flatten) ? 'Tilt on' : ''].filter(Boolean).join(' · ') || 'Standard'; }, () => {
      bar('Pressure', 'pressCurve', { min: -100, unit: '', title: 'Left: a light hand is enough. Right: you have to press harder.' }); const tilt = (...a) => inner('tilt', NO_TILT, ...a);
      if (round) tilt('Tilt flattens', 'flatten', 0, 100, '%', 'Leaning the pen turns the round tip into a flat one that points where the pen leans'); tilt('Tilt widens', 'size', 0, 100, '%', 'Leaning the pen makes the brush bigger'); if (!b.binary) tilt('Tilt lightens', 'density', 0, 100, '%', 'Leaning the pen makes the paint lighter');
      if (kind === 'scatter' || round || b.shape?.type === 'flat') flag('tilt', NO_TILT, 'Tip follows the tilt', 'angle');
    });
    box.replaceChildren(...all); finish(tool); box.scrollTop = top;
  }
  function finish(tool) { $('toolDelete').disabled = !tool.custom; $('toolRename').disabled = !tool.custom; $('toolReset').disabled = !!tool.custom; sync(); }
  function sync() { for (const f of syncs) f(); }
  return { build, sync, clear: () => { syncs = []; shown = ''; } };
}
