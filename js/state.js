// Global in-memory application state.
// What gets persisted is defined in session.js (snapshot()).

export const SETTINGS_DEFAULTS = Object.freeze({
  theme: 'dark',
  roughness: 58,
  border: 11,
  fibers: 0,
  noise: 65,
  shadow: 60,
  autoCopy: true,
  boardBg: 'checker-dark'
});

export const BOARD_DEFAULT = Object.freeze({ w: 1200, h: 900 });
export const BOARD_LIMITS = Object.freeze({ min: 100, max: 8000 });

export const state = {
  mode: 'tear',            // 'tear' (Cut) | 'canvas' (Canvas)
  sidebarOpen: true,
  viewRotation: 0,         // radians; visual only, does not affect export

  // --- Cut mode ---
  sources: [],             // { id, name, assetId, img, url, w, h }
  activeSourceId: null,
  nextSourceId: 1,
  image: null,
  imgW: 0,
  imgH: 0,
  scale: 1,
  offsetX: 0,
  offsetY: 0,
  tool: 'lasso',           // 'lasso' | 'pan'
  isSpaceDown: false,
  isDrawing: false,
  isPanning: false,
  panStart: { x: 0, y: 0 },
  panOrigin: { x: 0, y: 0 },
  lassoPoints: [],

  // --- Cutout history ---
  history: [],             // { id, assetId, rawPoints, seed, sourceId }
  selectedId: null,
  nextId: 1,

  // --- Canvas mode ---
  boardW: BOARD_DEFAULT.w,
  boardH: BOARD_DEFAULT.h,
  boardBg: SETTINGS_DEFAULTS.boardBg,
  boardScale: 0.72,
  boardOffsetX: 0,
  boardOffsetY: 0,
  layers: [],              // see board.js → addLayerFromAsset()
  nextLayerId: 1,
  selectedLayerId: null,
  selectedLayerIds: [],
  dragMode: null,          // 'move' | 'scale' | 'rotate' | 'marquee'
  dragStartBoard: { x: 0, y: 0 },
  dragInitialLayers: [],
  dragCenter: { x: 0, y: 0 },
  dragStartAngle: 0,
  dragStartDist: 1,
  marqueeRect: null,
  dragReorderId: null,

  // --- Touch gestures ---
  pointers: new Map(),     // pointerId → { x, y }
  pinch: null,
  gestureLocked: false,

  // --- Lifecycle ---
  restored: false          // true once the saved session has finished loading
};

export function getActiveSource() {
  return state.sources.find((s) => s.id === state.activeSourceId) || null;
}

export function findLayer(id) {
  return state.layers.find((l) => l.id === id) || null;
}

export function getSelectedUnlockedLayers() {
  return state.layers.filter((l) => state.selectedLayerIds.includes(l.id) && !l.locked);
}

/** True while the user is in the middle of a lasso, pan or layer drag. */
export function isInteracting() {
  return state.isDrawing || state.isPanning || !!state.dragMode || !!state.pinch;
}
