// Mode, tool, theme and side panel switching.
import { els } from './dom.js';
import { state } from './state.js';
import { setStatus, applyTheme, persistSettings, layerCountLabel } from './ui.js';
import { fitImage, fitBoard, fitActive, requestRender, redrawBackground, updateZoomUI } from './viewport.js';
import { renderSourceTabs } from './tear-mode.js';

export function setMode(nextMode) {
  state.mode = nextMode;
  const isTear = nextMode === 'tear';
  els.modeTearBtn.classList.toggle('active', isTear);
  els.modeCanvasBtn.classList.toggle('active', !isTear);
  els.modeTearBtn.setAttribute('aria-selected', String(isTear));
  els.modeCanvasBtn.setAttribute('aria-selected', String(!isTear));
  els.tearControls.classList.toggle('hidden-section', !isTear);
  els.canvasControls.classList.toggle('hidden-section', isTear);
  els.btnUpload.classList.toggle('hidden-section', !isTear);
  els.btnSample.classList.toggle('hidden-section', !isTear);
  els.btnAddRefTop.classList.toggle('hidden-section', isTear);
  els.btnExportPng.classList.toggle('hidden-section', isTear);
  els.emptyStage.classList.toggle('hidden', !isTear || !!state.image);
  els.sourceTabsBar.classList.toggle('hidden', !isTear || state.sources.length === 0);
  if (isTear) renderSourceTabs();

  els.mainCanvas.className = '';
  if (isTear) {
    els.mainCanvas.classList.toggle('mode-pan', state.tool === 'pan' || state.isSpaceDown);
    setStatus(state.image ? `${state.imgW}×${state.imgH}` : 'Ready');
    fitImage();
  } else {
    els.mainCanvas.classList.add('mode-canvas');
    fitBoard();
    setStatus(layerCountLabel());
  }
  updateZoomUI();
}

export function setTool(tool) {
  state.tool = tool;
  els.toolLasso.classList.toggle('active', tool === 'lasso');
  els.toolPan.classList.toggle('active', tool === 'pan');
  els.toolLasso.setAttribute('aria-pressed', String(tool === 'lasso'));
  els.toolPan.setAttribute('aria-pressed', String(tool === 'pan'));
  if (state.mode === 'tear') {
    els.mainCanvas.classList.toggle('mode-pan', tool === 'pan' || state.isSpaceDown);
    setStatus(tool === 'lasso' ? 'Lasso ready' : 'Pan mode');
  }
}

export function toggleTheme() {
  applyTheme(els.html.dataset.theme === 'dark' ? 'light' : 'dark');
  redrawBackground();
  requestRender();
  persistSettings();
}

export function toggleSidebar() {
  state.sidebarOpen = !state.sidebarOpen;
  els.sidebar.classList.toggle('collapsed', !state.sidebarOpen);
  els.sidebar.inert = !state.sidebarOpen;
  els.appViewport.classList.toggle('sidebar-collapsed', !state.sidebarOpen);
  els.emptyStage.classList.toggle('expanded', !state.sidebarOpen);
  els.sourceTabsBar.classList.toggle('expanded', !state.sidebarOpen);
  els.btnToggleSidebar.setAttribute('aria-expanded', String(state.sidebarOpen));
  els.btnToggleSidebar.querySelector('.material-symbols-outlined').textContent =
    state.sidebarOpen ? 'right_panel_close' : 'right_panel_open';
  fitActive();
}
