// Layer model: order, groups and copies. Only touches `state` (no DOM, no undo,
// no saving): callers record the undo step and refresh the UI.
//
// Groups are flat (no nesting). A layer belongs to one through `groupId`, and
// the members of a group are always contiguous in state.layers (bottom → top).
import { state } from './state.js';
import { getAsset } from './assets.js';

export const findGroup = (id) => state.groups.find((g) => g.id === id) || null;
export const groupMembers = (id) => state.layers.filter((l) => l.groupId === id);
export const getSelectedLayers = () => state.layers.filter((l) => state.selectedLayerIds.includes(l.id));

/** Adds the rest of the group for every id that belongs to one. */
export function expandToGroups(ids) {
  const set = new Set(ids);
  const groups = new Set(state.layers.filter((l) => l.groupId != null && set.has(l.id)).map((l) => l.groupId));
  return state.layers.filter((l) => set.has(l.id) || groups.has(l.groupId)).map((l) => l.id);
}

/** Ids of the groups (of two or more layers) that are selected as a whole. */
export function fullySelectedGroups(ids) {
  const whole = wholeGroups(new Set(ids));
  return new Set([...whole].filter((id) => groupMembers(id).length > 1));
}

/** Ids of the groups whose members are all in `idSet`. */
function wholeGroups(idSet) {
  return new Set(state.groups.filter((g) => {
    const members = groupMembers(g.id);
    return members.length > 0 && members.every((l) => idSet.has(l.id));
  }).map((g) => g.id));
}

/** Restores the invariants: contiguous members, no empty or unknown groups. */
export function normalizeGroups() {
  const known = new Set(state.groups.map((g) => g.id));
  for (const l of state.layers) if (!known.has(l.groupId)) l.groupId = null;

  const out = [];
  const placed = new Set();
  for (let i = state.layers.length - 1; i >= 0; i--) {
    const l = state.layers[i];
    if (l.groupId == null) out.push(l);
    else if (!placed.has(l.groupId)) {
      placed.add(l.groupId);
      out.push(...groupMembers(l.groupId).reverse());
    }
  }
  state.layers = out.reverse();
  state.groups = state.groups.filter((g) => placed.has(g.id));
}

// --- Groups ---
/** Groups the given layers, at the position of the topmost one. */
export function createGroup(ids) {
  const set = new Set(ids);
  const id = state.nextGroupId++;
  state.groups.push({ id, name: `Group ${id}`, collapsed: false });
  for (const l of state.layers) if (set.has(l.id)) l.groupId = id;
  normalizeGroups();
  return id;
}

/** Dissolves every group touched by the given layers. */
export function dissolveGroups(ids) {
  const set = new Set(ids);
  const groups = new Set(state.layers.filter((l) => set.has(l.id) && l.groupId != null).map((l) => l.groupId));
  for (const l of state.layers) if (groups.has(l.groupId)) l.groupId = null;
  normalizeGroups();
}

// --- Order ---
/** Root-level items (loose layers and whole groups), bottom → top. */
function rootUnits() {
  const units = [];
  for (const l of state.layers) {
    const last = units.at(-1);
    if (l.groupId != null && last?.groupId === l.groupId) last.layers.push(l);
    else units.push({ groupId: l.groupId, layers: [l] });
  }
  return units;
}

/** Brings the layers to the front, in order. Pieces of a partially selected group stay put. */
export function raiseLayers(ids) {
  const set = new Set(ids);
  const whole = wholeGroups(set);
  const raise = (l) => set.has(l.id) && (l.groupId == null || whole.has(l.groupId));
  state.layers = [...state.layers.filter((l) => !raise(l)), ...state.layers.filter(raise)];
}

function moveUnit(match, dir) {
  const units = rootUnits();
  const i = units.findIndex(match), j = i + dir;
  if (i < 0 || j < 0 || j >= units.length) return;
  [units[i], units[j]] = [units[j], units[i]];
  state.layers = units.flatMap((u) => u.layers);
}

/** One step up (+1) or down (-1). At the edge of its group, a layer leaves the group. */
export function stepLayer(layer, dir) {
  if (layer.groupId == null) {
    moveUnit((u) => u.layers[0] === layer, dir);
    return;
  }
  const i = state.layers.indexOf(layer), other = state.layers[i + dir];
  if (other && other.groupId === layer.groupId) {
    [state.layers[i], state.layers[i + dir]] = [other, layer];
  } else {
    layer.groupId = null;
    normalizeGroups();
  }
}

export function stepGroup(groupId, dir) {
  moveUnit((u) => u.groupId === groupId, dir);
}

/**
 * Drag & drop in the layers panel.
 * drag:   { layerId } or { groupId }
 * target: { layerId } or { groupId }, after: false = above it, true = below it
 *         (below a group header = into the group)
 */
export function dropLayers(drag, target, after) {
  const movingGroup = drag.groupId != null;
  let ids;
  if (movingGroup) ids = groupMembers(drag.groupId).map((l) => l.id);
  else ids = state.selectedLayerIds.includes(drag.layerId) ? state.selectedLayerIds : [drag.layerId];
  const set = new Set(ids);
  const moving = state.layers.filter((l) => set.has(l.id));
  const rest = state.layers.filter((l) => !set.has(l.id));

  const targetLayer = target.layerId != null ? rest.find((l) => l.id === target.layerId) : null;
  const targetGroup = target.layerId != null ? targetLayer?.groupId ?? null : target.groupId;
  if (target.layerId != null && !targetLayer) return;
  if (targetGroup != null && !rest.some((l) => l.groupId === targetGroup)) return;

  const first = rest.findIndex((l) => l.groupId === targetGroup);
  const last = rest.findLastIndex((l) => l.groupId === targetGroup);
  let index, newGroup = null;
  if (targetGroup != null && movingGroup) {
    index = after ? first : last + 1; // groups can't nest: go around the other group
  } else if (targetLayer) {
    index = rest.indexOf(targetLayer) + (after ? 0 : 1);
    newGroup = targetGroup;
  } else {
    index = last + 1;
    newGroup = after ? targetGroup : null;
  }

  // Whole groups that land at root level stay together
  const whole = ids.length > 1 ? wholeGroups(set) : new Set();
  for (const l of moving) {
    if (!movingGroup && !(newGroup == null && whole.has(l.groupId))) l.groupId = newGroup;
  }
  rest.splice(index, 0, ...moving);
  state.layers = rest;
  normalizeGroups();
}

// --- Copies ---
const copyName = (name) => `${name.replace(/ copy$/, '')} copy`;

/** Clones `sources`; groupIdFor(source) decides each clone's group. */
function cloneLayers(sources, dx, dy, groupIdFor) {
  return sources.flatMap((src) => {
    const asset = getAsset(src.assetId);
    if (!asset) return [];
    return [{
      ...src,
      id: state.nextLayerId++,
      name: copyName(src.name),
      x: src.x + dx,
      y: src.y + dy,
      groupId: groupIdFor(src),
      img: asset.img,
      url: asset.url,
      alphaData: null,
      outline: null
    }];
  });
}

/** Creates a copy of each group; returns old id → new id. */
function cloneGroups(groups) {
  return new Map(groups.map((g) => {
    const id = state.nextGroupId++;
    state.groups.push({ id, name: copyName(g.name), collapsed: !!g.collapsed });
    return [g.id, id];
  }));
}

/**
 * Duplicates layers right above the originals. Fully selected groups become new
 * groups; single pieces of a group stay in it. Returns the new layers.
 */
export function duplicateLayers(ids, dx, dy) {
  const set = new Set(ids);
  const sources = state.layers.filter((l) => set.has(l.id));
  if (!sources.length) return [];
  const whole = wholeGroups(set);
  const newGroups = cloneGroups(state.groups.filter((g) => whole.has(g.id)));
  const clones = cloneLayers(sources, dx, dy, (l) => newGroups.get(l.groupId) ?? l.groupId);

  const newIds = new Set(newGroups.values());
  const isRoot = (l) => l.groupId == null || newIds.has(l.groupId);
  const layers = [...state.layers];
  // Root-level copies go above the topmost original (or above its whole group)
  const top = sources.at(-1);
  const topIndex = top.groupId == null
    ? layers.indexOf(top)
    : layers.findLastIndex((l) => l.groupId === top.groupId);
  layers.splice(topIndex + 1, 0, ...clones.filter(isRoot));
  // Pieces go above the topmost original of their own group
  for (const gid of new Set(clones.filter((c) => !isRoot(c)).map((c) => c.groupId))) {
    const at = layers.findLastIndex((l) => l.groupId === gid && set.has(l.id));
    layers.splice(at + 1, 0, ...clones.filter((c) => c.groupId === gid));
  }
  state.layers = layers;
  normalizeGroups();
  return clones;
}

/** Plain copy of the selected layers (and their groups), for pasting later. */
export function copyLayers(ids) {
  const set = new Set(ids);
  const whole = wholeGroups(set);
  return {
    layers: state.layers.filter((l) => set.has(l.id)).map((l) => ({
      ...l, groupId: whole.has(l.groupId) ? l.groupId : null
    })),
    groups: state.groups.filter((g) => whole.has(g.id)).map((g) => ({ ...g })),
    pastes: 0
  };
}

/** Pastes a copyLayers() result on top of everything. Returns the new layers. */
export function pasteLayers(clip, dx, dy) {
  const newGroups = cloneGroups(clip.groups);
  const clones = cloneLayers(clip.layers, dx, dy, (l) => newGroups.get(l.groupId) ?? null);
  state.layers = [...state.layers, ...clones];
  normalizeGroups();
  return clones;
}
