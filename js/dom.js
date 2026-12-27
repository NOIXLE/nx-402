// DOM references and a small helper to build nodes safely
// (no innerHTML: file names are never interpreted as HTML).

const IDS = [
  'appViewport', 'halftoneBg', 'mainCanvas', 'emptyStage', 'sourceTabsBar', 'sidebar',
  'fileInput', 'refFileInput',
  'modeTearBtn', 'modeCanvasBtn', 'tearControls', 'canvasControls',
  'btnUpload', 'btnEmptyUpload', 'btnSample', 'btnEmptySample',
  'btnAddRefTop', 'btnAddRefSidebar', 'btnExportPng', 'btnInstallApp',
  'btnZoomOut', 'btnZoomIn', 'btnFit', 'zoomReadout', 'btnTheme', 'themeIcon', 'btnToggleSidebar',
  'toolLasso', 'toolPan', 'btnUndo', 'btnRedo', 'btnClearCanvas',
  'btnViewRotLeft', 'btnViewRotReset', 'btnViewRotRight', 'statusText', 'statusDot',
  'sliderRoughness', 'sliderBorder', 'sliderFibers', 'sliderNoise', 'sliderShadow', 'sliderDepth', 'chkAutoCopy',
  'valRoughness', 'valBorder', 'valFibers', 'valNoise', 'valShadow', 'valDepth',
  'bgSwatches', 'boardPreset', 'boardWidth', 'boardHeight', 'btnSwapBoard',
  'sliderLayerOpacity', 'valLayerOpacity', 'btnLayerLock', 'btnLayerDelete',
  'btnLayerDuplicate', 'btnGroup', 'btnUngroup',
  'layersCount', 'layersList',
  'btnReroll', 'btnClearHistory', 'historyCount', 'historyGrid', 'toastStack'
];

export const els = Object.fromEntries(IDS.map((id) => {
  const node = document.getElementById(id);
  if (!node) console.warn(`[Scrap Studio] Missing element #${id}`);
  return [id, node];
}));

els.html = document.documentElement;
els.themeColorMeta = document.querySelector('meta[name="theme-color"]');

/**
 * Creates an element. `props`: class, dataset, booleans (draggable, disabled…)
 * or string attributes. String children are inserted as text, never as HTML.
 */
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null) continue;
    if (key === 'class') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (typeof value === 'boolean') {
      if (key in node) node[key] = value;
      else if (value) node.setAttribute(key, '');
    } else node.setAttribute(key, String(value));
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : String(child));
  }
  return node;
}

export function icon(name, extraClass = '') {
  return h('span', { class: `material-symbols-outlined ${extraClass}`.trim(), 'aria-hidden': 'true' }, name);
}
