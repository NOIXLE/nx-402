/* Color picker in the way of SAI 2: H, S and V bars that show the exact color each spot would
 * give, with a pointer below. The wheel and the RGB bars can be switched on next to them.
 */
import { $, el, clamp, hex, fromHex } from './app.js';

export function toHsv([r, g, b], old = [0, 0, 0]) {
  const v = Math.max(r, g, b); const d = v - Math.min(r, g, b); let h = old[0];
  if (d) h = 60 * (v === r ? ((g - b) / d + 6) % 6 : v === g ? (b - r) / d + 2 : (r - g) / d + 4);
  return [h, v ? d / v : old[1], v];
}
export function fromHsv([h, s, v]) { return [5, 3, 1].map((n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); }); }
const css = (c) => `rgb(${c.map((v) => Math.round(clamp(v, 0, 1) * 255)).join()})`;
const RAINBOW = 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)';

/** set(rgb, hsv?) is called on every change; `views` {wheel, hsv, rgb, mixer, swatches} says which parts are shown. */
export function initPicker({ state, set, views, saveViews }) {
  const sync = [];
  const drag = (box, go) => box.addEventListener('pointerdown', (e) => { e.preventDefault(); box.focus({ preventScroll: true }); box.setPointerCapture(e.pointerId); go(e, true); box.onpointermove = (ev) => go(ev, false); box.onpointerup = box.onpointercancel = () => { box.onpointermove = null; }; });

  const bar = (label, name, max, get, put, paint) => {
    const track = el('div', { class: 'cbar-track' }); const mark = el('i', { class: 'cbar-mark' }); const box = el('div', { class: 'cbar', role: 'slider', tabindex: '0', 'aria-label': name, 'aria-valuemin': '0', 'aria-valuemax': String(max) }, track, mark); const num = el('input', { class: 'cnum', inputmode: 'numeric', maxlength: '3', 'aria-label': name });
    const to = (v) => put(clamp(v, 0, max));
    drag(box, (e) => { const r = track.getBoundingClientRect(); to((e.clientX - r.left) / r.width * max); });
    box.addEventListener('keydown', (e) => { const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); to(Math.round(get()) + d * (e.shiftKey ? 10 : 1)); });
    box.addEventListener('wheel', (e) => { e.preventDefault(); to(Math.round(get()) - Math.sign(e.deltaY)); }, { passive: false });
    num.addEventListener('focus', () => num.select()); num.addEventListener('input', () => { if (/^\d+$/.test(num.value)) to(+num.value); }); num.addEventListener('blur', () => show()); num.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Escape') num.blur(); });
    const show = () => { const v = get(); mark.style.left = `${v / max * 100}%`; track.style.background = paint(); box.setAttribute('aria-valuenow', Math.round(v)); if (document.activeElement !== num) num.value = String(Math.round(v)).padStart(3, '0'); };
    sync.push(show); return el('div', { class: 'cbar-row' }, el('span', {}, label), box, num);
  };
  const hsv = (i, v) => { const c = [...state.hsv]; c[i] = v; set(fromHsv(c), c); };
  const across = (a, b) => `linear-gradient(to right, ${css(a)}, ${css(b)})`;
  const H = () => state.hsv;
  const rgb = (i) => bar('RGB'[i], ['Red', 'Green', 'Blue'][i], 255, () => state.fg[i] * 255, (v) => { const c = [...state.fg]; c[i] = v / 255; set(c); }, () => { const a = [...state.fg]; const b = [...state.fg]; a[i] = 0; b[i] = 1; return across(a, b); });

  // Hue ring with the saturation and brightness square inside
  const dot = el('i', { class: 'sv-dot' }); const sv = el('div', { class: 'sv', id: 'sv', role: 'slider', tabindex: '0', 'aria-label': 'Saturation and brightness' }, dot); const ringDot = el('i', { class: 'sv-dot' }); const wheel = el('div', { class: 'wheel' }, el('div', { class: 'wheel-ring' }), ringDot, sv);
  drag(sv, (e) => { e.stopPropagation(); const r = sv.getBoundingClientRect(); const c = [H()[0], clamp((e.clientX - r.left) / r.width, 0, 1), 1 - clamp((e.clientY - r.top) / r.height, 0, 1)]; set(fromHsv(c), c); });
  drag(wheel, (e) => { const r = wheel.getBoundingClientRect(); hsv(0, (Math.atan2(e.clientX - r.left - r.width / 2, r.top + r.height / 2 - e.clientY) * 180 / Math.PI + 360) % 360); });
  sv.addEventListener('keydown', (e) => { const d = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, 0.02], ArrowDown: [0, -0.02] }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); const c = [H()[0], clamp(H()[1] + d[0], 0, 1), clamp(H()[2] + d[1], 0, 1)]; set(fromHsv(c), c); });
  sync.push(() => { const [h, s, v] = H(); sv.style.setProperty('--h', h); dot.style.left = `${s * 100}%`; dot.style.top = `${100 - v * 100}%`; sv.setAttribute('aria-valuetext', `Saturation ${Math.round(s * 100)}, brightness ${Math.round(v * 100)}`); const a = h * Math.PI / 180; ringDot.style.left = `${50 + Math.sin(a) * 45.3}%`; ringDot.style.top = `${50 - Math.cos(a) * 45.3}%`; });

  // Mixer: two colors of your choice and everything between them
  const end = (i) => { const b = el('button', { type: 'button', class: 'mix-end', title: 'Put the current color here', 'aria-label': `Mixer color ${i + 1}`, onclick: () => { state.mix[i] = hex(state.fg); showMix(); saveViews(); } }); return b; };
  const ends = [end(0), end(1)]; const mixBar = el('div', { class: 'mix-bar', title: 'Pick a color between the two' }); const showMix = () => { ends.forEach((b, i) => { b.style.background = state.mix[i]; }); mixBar.style.background = `linear-gradient(to right, ${state.mix[0]}, ${state.mix[1]})`; };
  drag(mixBar, (e) => { const r = mixBar.getBoundingClientRect(); const t = clamp((e.clientX - r.left) / r.width, 0, 1); const [a, b] = state.mix.map(fromHex); set(a.map((v, i) => v + (b[i] - v) * t)); }); const mixer = el('div', { class: 'mixer' }, ends[0], mixBar, ends[1]);
  // Swatches: colors you keep
  const kept = el('div', { class: 'kept' }); const showKept = () => kept.replaceChildren(...state.swatches.map((c, i) => { const b = el('button', { type: 'button', title: `${c}\nRight click: remove`, 'aria-label': `Swatch ${c}`, onclick: () => set(fromHex(c)) }); b.style.background = c; b.addEventListener('contextmenu', (e) => { e.preventDefault(); state.swatches.splice(i, 1); showKept(); saveViews(); }); return b; }), el('button', { type: 'button', class: 'keep', title: 'Keep the current color', 'aria-label': 'Keep the current color', onclick: () => { const c = hex(state.fg); if (state.swatches.includes(c) || state.swatches.length >= 96) return; state.swatches.push(c); showKept(); saveViews(); } }, '+')); let first = true;
  sync.push(() => { if (first) { first = false; showMix(); showKept(); layout(); } }); // the saved ones are loaded after this runs

  const parts = {
    wheel: [wheel], rgb: [rgb(0), rgb(1), rgb(2)],
    hsv: [bar('H', 'Hue', 360, () => H()[0], (v) => hsv(0, v), () => RAINBOW), bar('S', 'Saturation', 100, () => H()[1] * 100, (v) => hsv(1, v / 100), () => across(fromHsv([H()[0], 0, H()[2]]), fromHsv([H()[0], 1, H()[2]]))), bar('V', 'Brightness', 100, () => H()[2] * 100, (v) => hsv(2, v / 100), () => across([0, 0, 0], fromHsv([H()[0], H()[1], 1])))],
    mixer: [mixer], swatches: [kept]
  };
  const names = { wheel: 'Color wheel', rgb: 'RGB bars', hsv: 'HSV bars', mixer: 'Color mixer', swatches: 'Swatches' };
  const buttons = Object.keys(parts).map((k) => { const b = el('button', { type: 'button', class: `pick-btn pick-${k}`, title: names[k], 'aria-label': names[k], onclick: () => { views[k] = !views[k]; layout(); saveViews(); } }, el('i')); return [k, b]; });
  const layout = () => { for (const [k, b] of buttons) { b.setAttribute('aria-pressed', String(!!views[k])); for (const n of parts[k]) n.hidden = !views[k]; } };
  $('picker').replaceChildren(el('div', { class: 'pick-row' }, ...buttons.map((b) => b[1])), ...Object.values(parts).flat()); layout();
  return () => sync.forEach((f) => f());
}
