// Estado global de la aplicación (en memoria).
// Lo que se persiste está definido en session.js (snapshot()).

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

export const state = {
  mode: 'tear',            // 'tear' (Cortar) | 'canvas' (Lienzo)
  sidebarOpen: true,
  viewRotation: 0,         // radianes; solo visual, no afecta a la exportación

  // --- Modo Cortar ---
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

  // --- Historial ---
  history: [],             // { id, assetId, rawPoints, seed, sourceId }
  selectedId: null,
  nextId: 1,

  // --- Modo Lienzo ---
  boardW: 1200,
  boardH: 900,
  boardBg: SETTINGS_DEFAULTS.boardBg,
  boardScale: 0.72,
  boardOffsetX: 0,
  boardOffsetY: 0,
  layers: [],              // ver board.js → createLayer()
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

  // --- Gestos táctiles ---
  pointers: new Map(),     // pointerId → { x, y }
  pinch: null,
  gestureLocked: false,

  // --- Ciclo de vida ---
  restored: false          // true cuando la sesión guardada terminó de cargarse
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
