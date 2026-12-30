// Cutout history panel (shared by both modes).
import { els, h, icon } from './dom.js';
import { state } from './state.js';
import { copyImageToClipboard, saveOrShareBlob } from './utils.js';
import { showToast, updateActionButtons } from './ui.js';
import { getAsset } from './assets.js';
import { scheduleSave } from './session.js';
import { checkpoint } from './undo.js';
import { addLayerFromAsset } from './board.js';
import { setMode } from './modes.js';
import { commitCutout } from './tear-mode.js';
import { screenToBoard } from './viewport.js';
import { follow } from './art/pen-ui.js';

const EMPTY_TEXT = 'Your cutouts are saved automatically. Drag them onto the canvas or click to copy.';

function emptyNode() {
  return h('div', { class: 'history-empty' }, icon('content_cut'), h('span', {}, EMPTY_TEXT));
}

function miniAction(action, iconName, title, extra = '') {
  return h('button', { type: 'button', class: `mini-action ${extra}`.trim(), dataset: { action }, title, 'aria-label': title }, icon(iconName));
}

export function renderHistory() {
  els.historyCount.textContent = String(state.history.length);
  updateActionButtons();

  if (state.history.length === 0) {
    els.historyGrid.replaceChildren(emptyNode());
    return;
  }
  const total = state.history.length;
  els.historyGrid.replaceChildren(...state.history.map((item, index) => {
    const asset = getAsset(item.assetId);
    return h('div', {
      class: 'scrap-card' + (item.id === state.selectedId ? ' selected' : ''),
      tabindex: '0',
      title: 'Drag onto the canvas or click to copy',
      dataset: { id: item.id }
    },
    h('span', { class: 'scrap-badge' }, `#${total - index}`),
    h('img', { src: asset?.url ?? '', alt: `Cutout ${item.id}`, draggable: false, decoding: 'async', loading: 'lazy' }),
    h('div', { class: 'scrap-copied-mark' }, icon('check')),
    h('div', { class: 'scrap-overlay' },
      miniAction('to-board', 'add', 'Add to canvas'),
      miniAction('copy', 'content_copy', 'Copy PNG'),
      miniAction('download', 'download', 'Download PNG'),
      miniAction('delete', 'close', 'Delete', 'del')
    ));
  }));
}

function markSelected() {
  els.historyGrid.querySelectorAll('.scrap-card').forEach((card) => {
    card.classList.toggle('selected', Number(card.dataset.id) === state.selectedId);
  });
  updateActionButtons();
}

function flashCopied(card) {
  card.classList.add('copied');
  setTimeout(() => card.classList.remove('copied'), 750);
}

async function copyItem(item, card) {
  const asset = getAsset(item.assetId);
  if (!asset) return;
  const ok = await copyImageToClipboard(asset.blob);
  if (ok) {
    flashCopied(card);
    showToast('Cutout copied to clipboard', 'success');
  } else {
    showToast("This browser can't copy images: use Download or Canvas mode", 'warn');
  }
}

export function addHistoryItemToBoard(item, dropPos = null) {
  if (!getAsset(item.assetId)) return;
  if (state.mode !== 'canvas') setMode('canvas');
  addLayerFromAsset(item.assetId, { name: `Cutout #${item.id}`, kind: 'scrap', dropPos });
}

export function deleteHistoryItem(item) {
  checkpoint('Delete cutout');
  state.history = state.history.filter((x) => x.id !== item.id);
  if (state.selectedId === item.id) state.selectedId = state.history[0]?.id ?? null;
  renderHistory();
  scheduleSave();
}

export function rerollSelected() {
  const item = state.history.find((x) => x.id === state.selectedId);
  if (item) commitCutout(item.rawPoints, item);
}

export function initHistory() {
  const grid = els.historyGrid;

  grid.addEventListener('click', (e) => {
    const card = e.target.closest('.scrap-card');
    if (!card) return;
    const item = state.history.find((x) => x.id === Number(card.dataset.id));
    if (!item) return;
    const btn = e.target.closest('button[data-action]');

    if (btn) {
      e.stopPropagation();
      const asset = getAsset(item.assetId);
      switch (btn.dataset.action) {
        case 'to-board': addHistoryItemToBoard(item); break;
        case 'copy': copyItem(item, card); break;
        case 'download': if (asset) saveOrShareBlob(asset.blob, `scrap-${item.id}.png`); break;
        case 'delete': deleteHistoryItem(item); break;
      }
      return;
    }
    state.selectedId = item.id;
    markSelected();
    copyItem(item, card);
  });

  grid.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target.closest('.scrap-card');
    if (!card || e.target !== card) return;
    e.preventDefault();
    card.click();
  });

  // Drag a cutout onto the canvas. With a pen, hold for a moment when the list can scroll
  grid.addEventListener('pointerdown', (e) => {
    const card = e.target.closest('.scrap-card');
    if (!card || e.button !== 0 || e.target.closest('button')) return;
    let ghost = null;
    follow(e, {
      wait: [grid, grid.parentElement].some((n) => n.scrollHeight > n.clientHeight + 2 || n.scrollWidth > n.clientWidth + 2),
      lifted: card,
      begin() {
        ghost = h('img', { class: 'scrap-ghost', src: card.querySelector('img').src, alt: '' });
        document.body.append(ghost);
        return true;
      },
      move(ev) { ghost.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px) translate(-50%, -50%)`; },
      end(ev, ok) {
        ghost.remove();
        const item = ok && document.elementFromPoint(ev.clientX, ev.clientY) === els.mainCanvas && state.history.find((x) => x.id === Number(card.dataset.id));
        if (!item) return;
        const r = els.mainCanvas.getBoundingClientRect();
        addHistoryItemToBoard(item, state.mode === 'canvas' ? screenToBoard(ev.clientX - r.left, ev.clientY - r.top) : null);
      }
    });
  });
}
