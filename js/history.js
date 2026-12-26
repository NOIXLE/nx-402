// Panel de historial de recortes (compartido entre ambos modos).
import { els, h, icon } from './dom.js';
import { state } from './state.js';
import { copyImageToClipboard, saveOrShareBlob } from './utils.js';
import { showToast, updateActionButtons } from './ui.js';
import { getAsset } from './assets.js';
import { scheduleSave } from './session.js';
import { addLayerFromAsset } from './board.js';
import { setMode } from './modes.js';
import { commitCutout } from './tear-mode.js';

const EMPTY_TEXT = 'Tus recortes se guardan en caché. Arrástralos al lienzo o haz clic para copiar.';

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
      draggable: true,
      tabindex: '0',
      title: 'Arrastra al lienzo o haz clic para copiar',
      dataset: { id: item.id }
    },
    h('span', { class: 'scrap-badge' }, `#${total - index}`),
    h('img', { src: asset?.url ?? '', alt: `Recorte ${item.id}`, draggable: false, decoding: 'async', loading: 'lazy' }),
    h('div', { class: 'scrap-copied-mark' }, icon('check')),
    h('div', { class: 'scrap-overlay' },
      miniAction('to-board', 'add', 'Añadir al lienzo'),
      miniAction('copy', 'content_copy', 'Copiar PNG'),
      miniAction('download', 'download', 'Descargar PNG'),
      miniAction('delete', 'close', 'Eliminar', 'del')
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
    showToast('Recorte copiado al portapapeles', 'success');
  } else {
    showToast('Tu navegador no permite copiar imágenes: usa Descargar o el modo Lienzo', 'warn');
  }
}

export function addHistoryItemToBoard(item, dropPos = null) {
  if (!getAsset(item.assetId)) return;
  if (state.mode !== 'canvas') setMode('canvas');
  addLayerFromAsset(item.assetId, { name: `Recorte #${item.id}`, kind: 'scrap', dropPos });
}

export function deleteHistoryItem(item) {
  state.history = state.history.filter((x) => x.id !== item.id);
  if (state.selectedId === item.id) state.selectedId = state.history[0]?.id ?? null;
  renderHistory();
  scheduleSave();
}

export function undoLastCutout() {
  if (!state.history.length) return;
  deleteHistoryItem(state.history[0]);
  showToast('Último recorte deshecho', 'info');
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

  grid.addEventListener('dragstart', (e) => {
    const card = e.target.closest('.scrap-card');
    if (!card) return;
    e.dataTransfer.setData('application/x-scrap-id', card.dataset.id);
    e.dataTransfer.effectAllowed = 'copy';
  });
}
