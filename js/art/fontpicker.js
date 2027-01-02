/* A font list where every name is written in its own font. */
import { el, icon } from './app.js';

const SYMBOLS = /wingdings|webdings|dingbats|symbol|mdl2|fluent icons|emoji/i; // names nobody could read in their own face
const face = (name) => (SYMBOLS.test(name) ? '' : `${JSON.stringify(name)}, var(--font-sans)`);
let shut = null;
export const closeFontList = () => shut?.();

/** names(ask) → the fonts; ask: fetch every installed one. get/set: the chosen font. */
export function fontPicker({ names, get, set, canAsk }) {
  const label = el('span', {});
  const button = el('button', { type: 'button', class: 'field-select font-button', 'aria-label': 'Font', 'aria-haspopup': 'listbox', 'aria-expanded': 'false' }, label, icon('expand_more'));
  const show = () => { label.textContent = get(); label.style.fontFamily = face(get()); };
  show();

  async function open() {
    closeFontList();
    const search = el('input', { type: 'search', class: 'font-search', placeholder: 'Search fonts', 'aria-label': 'Search fonts', autocomplete: 'off' });
    const list = el('div', { class: 'font-list', role: 'listbox', 'aria-label': 'Fonts' });
    const pop = el('div', { class: 'font-pop' }, search, list);
    const rows = () => [...list.querySelectorAll('[role=option]:not([hidden])')];
    const filter = () => { const q = search.value.trim().toLowerCase(); for (const b of list.querySelectorAll('[role=option]')) b.hidden = !b.dataset.font.toLowerCase().includes(q); };
    const fill = (all) => {
      list.replaceChildren(...[...new Set([get(), ...all])].sort((a, b) => a.localeCompare(b)).map((name) => {
        const b = el('button', { type: 'button', role: 'option', 'data-font': name, 'aria-selected': String(name === get()), onclick: () => { close(true); set(name); show(); } }, name);
        b.style.fontFamily = face(name); return b;
      }), ...(canAsk() ? [el('button', { type: 'button', class: 'font-more', onclick: async () => { fill(await names(true)); list.querySelector('[aria-selected=true]')?.focus(); } }, 'Show all installed fonts…')] : []));
      filter();
    };
    const outside = (e) => { if (!pop.contains(e.target) && !button.contains(e.target)) close(); };
    const moved = () => close();
    function close(back) { if (shut !== close) return; shut = null; pop.remove(); button.setAttribute('aria-expanded', 'false'); window.removeEventListener('pointerdown', outside, true); window.removeEventListener('resize', moved); if (back) button.focus({ preventScroll: true }); }
    shut = close;
    search.addEventListener('input', filter);
    pop.addEventListener('keydown', (e) => {
      e.stopPropagation(); const all = rows(); const i = all.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); close(true); } else if (e.key === 'Tab') close(true);
      else if (e.key === 'ArrowDown') { e.preventDefault(); all[Math.min(all.length - 1, i + 1)]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (i <= 0) search.focus(); else all[i - 1].focus(); }
      else if (e.key === 'Enter' && e.target === search) { e.preventDefault(); all[0]?.click(); }
      else if (e.target !== search && e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey) search.focus(); // typing searches
    });
    window.addEventListener('pointerdown', outside, true); window.addEventListener('resize', moved);
    fill(await names(false)); if (shut !== close) return;
    document.body.append(pop); button.setAttribute('aria-expanded', 'true');
    const r = button.getBoundingClientRect(); const w = pop.offsetWidth; const h = pop.offsetHeight;
    pop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
    pop.style.top = `${r.bottom + 4 + h <= innerHeight - 8 ? r.bottom + 4 : Math.max(8, r.top - h - 4)}px`;
    const chosen = list.querySelector('[aria-selected=true]'); chosen?.scrollIntoView({ block: 'center' }); chosen?.focus({ preventScroll: true });
  }
  button.addEventListener('click', () => (button.getAttribute('aria-expanded') === 'true' ? closeFontList() : open()));
  return el('div', { class: 'param wide' }, el('span', {}, 'Font'), button);
}
