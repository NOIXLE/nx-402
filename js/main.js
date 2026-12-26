// Punto de entrada: carga ajustes, conecta controles, restaura la sesión y activa la PWA.
import { els } from './dom.js';
import { state, SETTINGS_DEFAULTS } from './state.js';
import { isImageFile } from './utils.js';
import * as storage from './storage.js';
import {
  showToast, setStatus, applySettings, persistSettings, updateSliderLabels,
  syncBgSwatches, updateActionButtons
} from './ui.js';
import { restoreSession, scheduleSave, flushSave, clearPersistedSession } from './session.js';
import { initViewport, requestRender, fitActive, zoomCenter, setViewRotation } from './viewport.js';
import { initSourceTabs, renderSourceTabs, switchActiveSource, closeSource, addSourceFiles } from './tear-mode.js';
import { initHistory, renderHistory, undoLastCutout, rerollSelected } from './history.js';
import {
  initBoard, renderLayersList, syncSelectedLayerControls, addReferenceFiles,
  exportBoardPng, toggleSelectedLock, setSelectedOpacity, deleteSelectedLayers
} from './board.js';
import { initInput } from './input.js';
import { setMode, setTool, toggleTheme, toggleSidebar } from './modes.js';
import { loadSampleFlower } from './sample.js';
import { initPWA, setupLaunchQueue } from './pwa.js';

function wireControls() {
  els.modeTearBtn.addEventListener('click', () => setMode('tear'));
  els.modeCanvasBtn.addEventListener('click', () => setMode('canvas'));

  // Abrir fotos / referencias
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

  // Vista
  els.btnZoomIn.addEventListener('click', () => zoomCenter(1.2));
  els.btnZoomOut.addEventListener('click', () => zoomCenter(1 / 1.2));
  els.btnFit.addEventListener('click', fitActive);
  els.btnTheme.addEventListener('click', toggleTheme);
  els.btnToggleSidebar.addEventListener('click', toggleSidebar);
  els.btnViewRotLeft.addEventListener('click', () => setViewRotation(state.viewRotation - Math.PI / 12));
  els.btnViewRotRight.addEventListener('click', () => setViewRotation(state.viewRotation + Math.PI / 12));
  els.btnViewRotReset.addEventListener('click', () => setViewRotation(0));

  // Herramientas y ajustes de rasgado
  els.toolLasso.addEventListener('click', () => setTool('lasso'));
  els.toolPan.addEventListener('click', () => setTool('pan'));
  [els.sliderRoughness, els.sliderBorder, els.sliderFibers, els.sliderNoise, els.sliderShadow].forEach((slider) => {
    slider.addEventListener('input', () => {
      updateSliderLabels();
      if (state.mode === 'canvas') requestRender();
    });
    slider.addEventListener('change', persistSettings);
  });
  els.chkAutoCopy.addEventListener('change', persistSettings);

  // Lienzo
  els.bgSwatches.addEventListener('click', (e) => {
    const btn = e.target.closest('.bg-swatch');
    if (!btn) return;
    state.boardBg = btn.dataset.bg;
    syncBgSwatches();
    requestRender();
    persistSettings();
    scheduleSave();
  });
  els.sliderLayerOpacity.addEventListener('input', () => setSelectedOpacity(parseInt(els.sliderLayerOpacity.value, 10)));
  els.btnLayerLock.addEventListener('click', toggleSelectedLock);
  els.btnLayerDelete.addEventListener('click', deleteSelectedLayers);

  // Historial
  els.btnReroll.addEventListener('click', rerollSelected);
  els.btnUndo.addEventListener('click', undoLastCutout);
  els.btnClearHistory.addEventListener('click', clearEverything);
  els.btnClearCanvas.addEventListener('click', () => {
    if (state.activeSourceId != null) closeSource(state.activeSourceId);
  });
}

async function clearEverything() {
  const ok = window.confirm('¿Borrar todas las fotos, recortes y capas guardadas? Esta acción no se puede deshacer.');
  if (!ok) return;
  await clearPersistedSession();

  Object.assign(state, {
    history: [], selectedId: null, nextId: 1,
    layers: [], selectedLayerId: null, selectedLayerIds: [], nextLayerId: 1,
    sources: [], activeSourceId: null, nextSourceId: 1,
    image: null, imgW: 0, imgH: 0, lassoPoints: [], isDrawing: false
  });
  setViewRotation(0);
  // Restablecer ajustes conservando el tema elegido
  applySettings({ ...SETTINGS_DEFAULTS, theme: els.html.dataset.theme });
  persistSettings();

  if (state.mode === 'tear') els.emptyStage.classList.remove('hidden');
  renderSourceTabs();
  renderHistory();
  renderLayersList();
  syncSelectedLayerControls();
  updateActionButtons();
  requestRender();
  setStatus('Caché limpia');
  showToast('Caché y sesión eliminadas', 'info');
}

function wireLifecycle() {
  // Guardar al ocultar/cerrar (pagehide no rompe la bfcache, a diferencia de beforeunload)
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
  initInput();
  wireControls();
  wireLifecycle();
  renderHistory();
  renderLayersList();
  syncSelectedLayerControls();
  initPWA();

  const restored = await restoreSession();
  if (restored) {
    syncBgSwatches();
    if (state.activeSourceId != null) switchActiveSource(state.activeSourceId);
    renderSourceTabs();
    renderHistory();
    renderLayersList();
    syncSelectedLayerControls();
    updateActionButtons();
    requestRender();
    showToast('Sesión restaurada', 'info');
  }

  // Imágenes abiertas con "Abrir con… Scrap Studio" (PWA instalada en escritorio)
  setupLaunchQueue((files) => {
    const images = files.filter(isImageFile);
    if (!images.length) return;
    if (state.mode === 'canvas') addReferenceFiles(images);
    else addSourceFiles(images);
  });
}

init();
