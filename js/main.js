// Entry point: loads settings, wires up controls, restores the session and enables the PWA.
import { els } from './dom.js';
import { state, SETTINGS_DEFAULTS, BOARD_DEFAULT } from './state.js';
import { isImageFile } from './utils.js';
import * as storage from './storage.js';
import {
  showToast, setStatus, applySettings, persistSettings, updateSliderLabels,
  syncBgSwatches, updateActionButtons
} from './ui.js';
import { restoreSession, flushSave, clearPersistedSession } from './session.js';
import {
  undo, redo, beginGesture, endGesture, hasPendingGesture,
  clearUndoHistory, setUndoApplyHandler, updateUndoButtons
} from './undo.js';
import { initViewport, requestRender, fitActive, fitBoard, zoomCenter, setViewRotation } from './viewport.js';
import { initSourceTabs, renderSourceTabs, switchActiveSource, syncActiveSource, closeSource, addSourceFiles } from './tear-mode.js';
import { initHistory, renderHistory, rerollSelected } from './history.js';
import {
  initBoard, refreshLayersUI, addReferenceFiles, exportBoardPng, toggleSelectedLock, setSelectedOpacity,
  deleteSelectedLayers, duplicateSelected, groupSelected, ungroupSelected, setBoardBackground, syncBoardSizeControls
} from './board.js';
import { initLayersPanel, renderLayersList, syncSelectedLayerControls } from './layers-panel.js';
import { clearCompositorCache } from './paper-compositor.js';
import { initInput } from './input.js';
import { setMode, setTool, toggleTheme, toggleSidebar } from './modes.js';
import { loadSampleFlower } from './sample.js';
import { initPWA, setupLaunchQueue } from './pwa.js';
import { initBridge } from './bridge.js';
import './art/pen-ui.js'; // first tap after a stroke, and scrolling by dragging, with a pen

function wireControls() {
  els.modeTearBtn.addEventListener('click', () => setMode('tear'));
  els.modeCanvasBtn.addEventListener('click', () => setMode('canvas'));

  // Open photos / references
  const openPicker = () => els.fileInput.click();
  els.btnUpload.addEventListener('click', openPicker);
  els.btnEmptyUpload.addEventListener('click', openPicker);
  els.fileInput.addEventListener('change', () => {
    if (els.fileInput.files?.length) addSourceFiles(els.fileInput.files);
    els.fileInput.value = '';
  });
  els.btnSample.addEventListener('click', loadSampleFlower);
  els.btnEmptySample.addEventListener('click', loadSampleFlower);

  const openRefPicker = () => els.refFileInput.click();
  els.btnAddRefTop.addEventListener('click', openRefPicker);
  els.btnAddRefSidebar.addEventListener('click', openRefPicker);
  els.refFileInput.addEventListener('change', () => {
    const files = Array.from(els.refFileInput.files || []).filter(isImageFile);
    if (files.length) addReferenceFiles(files);
    els.refFileInput.value = '';
  });
  els.btnExportPng.addEventListener('click', exportBoardPng);

  // View
  els.btnZoomIn.addEventListener('click', () => zoomCenter(1.2));
  els.btnZoomOut.addEventListener('click', () => zoomCenter(1 / 1.2));
  els.btnFit.addEventListener('click', fitActive);
  els.btnTheme.addEventListener('click', toggleTheme);
  els.btnToggleSidebar.addEventListener('click', toggleSidebar);
  els.btnViewRotLeft.addEventListener('click', () => setViewRotation(state.viewRotation - Math.PI / 12));
  els.btnViewRotRight.addEventListener('click', () => setViewRotation(state.viewRotation + Math.PI / 12));
  els.btnViewRotReset.addEventListener('click', () => setViewRotation(0));

  // Undo / redo
  els.btnUndo.addEventListener('click', undo);
  els.btnRedo.addEventListener('click', redo);

  // Tools and tear settings
  els.toolLasso.addEventListener('click', () => setTool('lasso'));
  els.toolPan.addEventListener('click', () => setTool('pan'));
  [els.sliderRoughness, els.sliderBorder, els.sliderFibers, els.sliderNoise, els.sliderShadow, els.sliderDepth].forEach((slider) => {
    slider.addEventListener('input', () => {
      updateSliderLabels();
      if (state.mode === 'canvas') requestRender();
    });
    slider.addEventListener('change', persistSettings);
  });
  els.chkAutoCopy.addEventListener('change', persistSettings);

  // Canvas
  els.bgSwatches.addEventListener('click', (e) => {
    const btn = e.target.closest('.bg-swatch');
    if (!btn) return;
    setBoardBackground(btn.dataset.bg);
    syncBgSwatches();
    persistSettings();
  });
  // One undo step per opacity drag (not one per slider tick)
  els.sliderLayerOpacity.addEventListener('input', () => {
    if (!hasPendingGesture()) beginGesture();
    setSelectedOpacity(parseInt(els.sliderLayerOpacity.value, 10));
  });
  els.sliderLayerOpacity.addEventListener('change', () => endGesture('Layer opacity'));
  els.btnLayerLock.addEventListener('click', toggleSelectedLock);
  els.btnLayerDelete.addEventListener('click', () => deleteSelectedLayers());
  els.btnLayerDuplicate.addEventListener('click', duplicateSelected);
  els.btnGroup.addEventListener('click', groupSelected);
  els.btnUngroup.addEventListener('click', ungroupSelected);

  // History
  els.btnReroll.addEventListener('click', rerollSelected);
  els.btnClearHistory.addEventListener('click', clearEverything);
  els.btnClearCanvas.addEventListener('click', () => {
    if (state.activeSourceId != null) closeSource(state.activeSourceId);
  });
}

/** Refreshes the whole UI after an undo/redo step replaced the document. */
function onUndoApplied({ activeSourceId, sizeChanged }) {
  syncActiveSource(activeSourceId);
  renderHistory();
  refreshLayersUI();
  syncBgSwatches();
  syncBoardSizeControls();
  persistSettings();
  if (sizeChanged && state.mode === 'canvas') fitBoard();
  else requestRender();
}

async function clearEverything() {
  const ok = window.confirm('Delete all saved photos, cutouts and layers? This cannot be undone.');
  if (!ok) return;
  clearUndoHistory();
  await clearPersistedSession();

  Object.assign(state, {
    history: [], selectedId: null, nextId: 1,
    layers: [], selectedLayerId: null, selectedLayerIds: [], nextLayerId: 1,
    groups: [], nextGroupId: 1, clipboard: null,
    sources: [], activeSourceId: null, nextSourceId: 1,
    image: null, imgW: 0, imgH: 0, lassoPoints: [], isDrawing: false,
    boardW: BOARD_DEFAULT.w, boardH: BOARD_DEFAULT.h
  });
  clearCompositorCache();
  setViewRotation(0);
  // Reset settings but keep the chosen theme
  applySettings({ ...SETTINGS_DEFAULTS, theme: els.html.dataset.theme });
  persistSettings();

  if (state.mode === 'tear') els.emptyStage.classList.remove('hidden');
  renderSourceTabs();
  renderHistory();
  renderLayersList();
  syncSelectedLayerControls();
  syncBoardSizeControls();
  updateActionButtons();
  fitActive();
  setStatus('Cache cleared');
  showToast('Cache and session cleared', 'info');
}

function wireLifecycle() {
  // Save when hidden/closed (pagehide doesn't break the bfcache, unlike beforeunload)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSave();
  });
  window.addEventListener('pagehide', () => flushSave());
}

async function init() {
  applySettings(storage.loadSettings());
  initViewport();
  initSourceTabs();
  initHistory();
  initBoard();
  initLayersPanel();
  initInput();
  wireControls();
  wireLifecycle();
  setUndoApplyHandler(onUndoApplied);
  renderHistory();
  renderLayersList();
  syncSelectedLayerControls();
  syncBoardSizeControls();
  initPWA();
  initBridge();
  updateUndoButtons();

  const restored = await restoreSession();
  syncBoardSizeControls();
  if (restored) {
    syncBgSwatches();
    if (state.activeSourceId != null) switchActiveSource(state.activeSourceId);
    renderSourceTabs();
    renderHistory();
    renderLayersList();
    syncSelectedLayerControls();
    updateActionButtons();
    requestRender();
    showToast('Session restored', 'info');
  }

  // Images opened via "Open with… Scrap Studio" (installed desktop PWA)
  setupLaunchQueue((files) => {
    const images = files.filter(isImageFile);
    if (!images.length) return;
    if (state.mode === 'canvas') addReferenceFiles(images);
    else addSourceFiles(images);
  });
}

init();
