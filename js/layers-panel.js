// Layers panel: list with groups, reordering by dragging, renaming, selection controls.
import { els, h, icon } from './dom.js';
import { state, findLayer } from './state.js';
import { updateSliderFill } from './ui.js';
import { scheduleSave } from './session.js';
import { checkpoint, beginGesture, endGesture } from './undo.js';
import { findGroup, groupMembers, getSelectedLayers, stepLayer, stepGroup, dropLayers } from './layers.js';
import { refreshLayersUI, selectLayers, selectLayersUI, setLocked } from './board.js';

const EMPTY_TEXT = 'Drag cutouts from the history onto the canvas, or add a reference image.';

// --- Controls for the selection ---
export function syncSelectedLayerControls() {
  const selected = getSelectedLayers();
  const none = selected.length === 0;
  els.btnLayerDelete.disabled = none;
  els.btnLayerDuplicate.disabled = none;
  els.btnLayerLock.disabled = none;
  els.sliderLayerOpacity.disabled = none;
  els.btnGroup.disabled = selected.length < 2;
  els.btnUngroup.disabled = !selected.some((l) => l.groupId != null);
  if (none) {
    els.valLayerOpacity.textContent = '100%';
  } else {
    const primary = selected.find((l) => l.id === state.selectedLayerId) || selected[0];
    const pct = Math.round(primary.opacity * 100);
    els.sliderLayerOpacity.value = pct;
    els.valLayerOpacity.textContent = `${pct}%`;
    els.btnLayerLock.querySelector('.material-symbols-outlined').textContent =
      selected.every((l) => l.locked) ? 'lock' : 'lock_open';
  }
  updateSliderFill(els.sliderLayerOpacity);
}

// --- List ---
function layerMetaText(layer) {
  return `${layer.isReference ? 'Reference' : 'Cutout'} · ${Math.round(layer.opacity * 100)}%`;
}

function rowButton(act, iconName, title, extra = '') {
  return h('button', { type: 'button', class: `layer-btn ${extra}`.trim(), dataset: { act }, title, 'aria-label': title }, icon(iconName));
}

function rowActions(what, locked) {
  return h('div', { class: 'layer-actions' },
    rowButton('up', 'arrow_upward', `Move ${what} up`),
    rowButton('down', 'arrow_downward', `Move ${what} down`),
    rowButton('lock', locked ? 'lock' : 'lock_open', locked ? 'Unlock' : 'Lock', locked ? 'locked' : '')
  );
}

function layerRow(layer) {
  return h('div', {
    class: 'layer-row' + (state.selectedLayerIds.includes(layer.id) ? ' selected' : '') + (layer.groupId != null ? ' in-group' : ''),
    draggable: true,
    dataset: { id: layer.id }
  },
  h('span', { class: 'layer-drag', title: 'Drag to reorder' }, icon('drag_indicator')),
  h('img', { class: 'layer-thumb', src: layer.url, alt: '', draggable: false, decoding: 'async' }),
  h('div', { class: 'layer-info' },
    h('span', { class: 'layer-name', title: `${layer.name} (double-click to rename)` }, layer.name),
    h('span', { class: 'layer-meta' }, layerMetaText(layer))
  ),
  rowActions('layer', layer.locked));
}

function groupRow(group, members) {
  const selected = members.every((l) => state.selectedLayerIds.includes(l.id));
  const label = group.collapsed ? 'Expand group' : 'Collapse group';
  return h('div', { class: `layer-row group-row${selected ? ' selected' : ''}`, draggable: true, dataset: { group: group.id } },
    h('button', {
      type: 'button', class: 'layer-btn', dataset: { act: 'toggle' }, title: label, 'aria-label': label, 'aria-expanded': String(!group.collapsed)
    }, icon(group.collapsed ? 'chevron_right' : 'expand_more')),
    h('span', { class: 'group-icon' }, icon('folder')),
    h('div', { class: 'layer-info' },
      h('span', { class: 'layer-name', title: `${group.name} (double-click to rename)` }, group.name),
      h('span', { class: 'layer-meta' }, `${members.length} layer${members.length === 1 ? '' : 's'}`)
    ),
    rowActions('group', members.every((l) => l.locked)));
}

export function renderLayersList() {
  els.layersCount.textContent = String(state.layers.length);
  if (state.layers.length === 0) {
    els.layersList.replaceChildren(h('div', { class: 'history-empty' }, icon('layers'), h('span', {}, EMPTY_TEXT)));
    return;
  }
  // Top (front) to bottom (back)
  const rows = [];
  let group = null;
  for (let i = state.layers.length - 1; i >= 0; i--) {
    const layer = state.layers[i];
    if (layer.groupId == null) group = null;
    else if (group?.id !== layer.groupId) {
      group = findGroup(layer.groupId);
      if (group) rows.push(groupRow(group, groupMembers(group.id)));
    }
    if (!group?.collapsed) rows.push(layerRow(layer));
  }
  els.layersList.replaceChildren(...rows);
}

export function updateLayerRowMeta(layer) {
  const meta = els.layersList.querySelector(`.layer-row[data-id="${layer.id}"] .layer-meta`);
  if (meta) meta.textContent = layerMetaText(layer);
}

// --- Row helpers ---
/** What a row stands for: { layerId } or { groupId }. */
function rowTarget(row) {
  return row.dataset.group != null ? { groupId: Number(row.dataset.group) } : { layerId: Number(row.dataset.id) };
}

function startRename(row) {
  const target = rowTarget(row);
  const item = target.groupId != null ? findGroup(target.groupId) : findLayer(target.layerId);
  const label = row.querySelector('.layer-name');
  if (!item || !label) return;
  const input = h('input', { type: 'text', class: 'layer-rename', maxlength: '80', 'aria-label': 'Name' });
  input.value = item.name;
  row.draggable = false; // so the text can be selected with the mouse
  label.replaceWith(input);
  input.focus();
  input.select();

  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    const name = input.value.trim();
    if (save && name && name !== item.name) {
      checkpoint(target.groupId != null ? 'Rename group' : 'Rename layer');
      item.name = name;
      scheduleSave();
    }
    renderLayersList();
  };
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
  });
}

function handleRowAction(target, act) {
  const isGroup = target.groupId != null;
  if (act === 'toggle') {
    const group = findGroup(target.groupId);
    group.collapsed = !group.collapsed;
    renderLayersList();
    scheduleSave();
    return;
  }
  const layers = isGroup ? groupMembers(target.groupId) : [findLayer(target.layerId)];
  if (act === 'lock') {
    setLocked(layers);
    return;
  }
  const dir = act === 'up' ? 1 : -1;
  const edge = dir > 0 ? state.layers.at(-1) : state.layers[0];
  // Already at the end of the stack (a grouped layer can still step out of its group)
  if (isGroup ? layers.includes(edge) : (layers[0] === edge && edge.groupId == null)) return;
  checkpoint(isGroup ? 'Reorder group' : 'Reorder layers');
  if (isGroup) stepGroup(target.groupId, dir);
  else stepLayer(layers[0], dir);
  refreshLayersUI();
  scheduleSave();
}

export function initLayersPanel() {
  const list = els.layersList;

  list.addEventListener('click', (e) => {
    const row = e.target.closest('.layer-row');
    if (!row || e.target.closest('.layer-rename')) return;
    const target = rowTarget(row);
    const btn = e.target.closest('button[data-act]');
    if (btn) {
      e.stopPropagation();
      handleRowAction(target, btn.dataset.act);
      return;
    }
    // Selecting re-renders the rows, so a double click is detected here
    if (e.detail === 2 && e.target.closest('.layer-name')) {
      startRename(row);
      return;
    }
    const ids = target.groupId != null ? groupMembers(target.groupId).map((l) => l.id) : [target.layerId];
    if (!ids.length) return;
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      const current = state.selectedLayerIds;
      const allIn = ids.every((id) => current.includes(id));
      selectLayers(allIn ? current.filter((id) => !ids.includes(id)) : [...new Set([...current, ...ids])]);
    } else {
      selectLayers(ids);
    }
    selectLayersUI();
  });

  // Reorder by dragging rows: the line shows where they will land
  let drag = null;
  const clearMarks = () => list.querySelectorAll('.drop-above, .drop-below, .drop-into')
    .forEach((r) => r.classList.remove('drop-above', 'drop-below', 'drop-into'));
  const isBelow = (e, row) => {
    const r = row.getBoundingClientRect();
    return e.clientY > r.top + r.height / 2;
  };

  list.addEventListener('dragstart', (e) => {
    const row = e.target.closest?.('.layer-row');
    if (!row) return;
    drag = rowTarget(row);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-layer-id', row.dataset.id ?? row.dataset.group); // Firefox needs data to start the drag
  });
  list.addEventListener('dragover', (e) => {
    const row = e.target.closest('.layer-row');
    if (!row || !drag) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const into = row.dataset.group != null && drag.groupId == null;
    const mark = !isBelow(e, row) ? 'drop-above' : into ? 'drop-into' : 'drop-below';
    if (!row.classList.contains(mark)) {
      clearMarks();
      row.classList.add(mark);
    }
  });
  list.addEventListener('dragleave', (e) => {
    if (!list.contains(e.relatedTarget)) clearMarks();
  });
  list.addEventListener('drop', (e) => {
    const row = e.target.closest('.layer-row');
    clearMarks();
    if (!row || !drag) return;
    e.preventDefault();
    const from = drag;
    drag = null;
    const target = rowTarget(row);
    if (target.layerId != null && target.layerId === from.layerId) return;
    beginGesture(); // records nothing if the order ends up the same
    dropLayers(from, target, isBelow(e, row));
    endGesture('Reorder layers');
    refreshLayersUI();
    scheduleSave();
  });
  list.addEventListener('dragend', () => {
    drag = null;
    clearMarks();
  });
}
