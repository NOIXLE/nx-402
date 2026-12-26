// UI compartida: toasts, estado, sliders, ajustes y botones dependientes del estado.
import { els, h } from './dom.js';
import { state, SETTINGS_DEFAULTS } from './state.js';
import { saveSettings } from './storage.js';

const MAX_TOASTS = 4;

/**
 * Muestra un aviso. El mensaje se inserta como texto (seguro con nombres de archivo).
 * options.action = { label, onClick } añade un botón; options.duration = 0 lo hace persistente.
 */
export function showToast(msg, type = 'info', { action = null, duration } = {}) {
  const toast = h('div', { class: `toast ${type}${action ? ' has-action' : ''}` },
    h('span', { class: 'toast-dot' }),
    h('span', { class: 'toast-msg' }, msg)
  );
  const dismiss = () => {
    if (!toast.isConnected || toast.classList.contains('leaving')) return;
    toast.classList.add('leaving');
    setTimeout(() => toast.remove(), 220);
  };
  if (action) {
    const btn = h('button', { class: 'toast-action', type: 'button' }, action.label);
    btn.addEventListener('click', () => { dismiss(); action.onClick(); });
    toast.append(btn);
  }
  els.toastStack.append(toast);

  // Limitar la pila: descartar los avisos sin acción más antiguos
  const plain = [...els.toastStack.querySelectorAll('.toast:not(.has-action):not(.leaving)')];
  plain.slice(0, Math.max(0, plain.length - MAX_TOASTS)).forEach((t) => t.remove());

  const ms = duration ?? (action ? 0 : 2300);
  if (ms > 0) setTimeout(dismiss, ms);
  return dismiss;
}

export function setStatus(text) {
  els.statusText.textContent = text;
}

export function setOnlineIndicator(online) {
  els.statusDot.classList.toggle('offline', !online);
  els.statusDot.title = online ? 'En línea' : 'Sin conexión (funciona offline)';
}

export function updateSliderFill(slider) {
  const min = parseFloat(slider.min) || 0;
  const max = parseFloat(slider.max) || 100;
  const val = parseFloat(slider.value) || 0;
  slider.style.setProperty('--fill-pct', `${((val - min) / (max - min)) * 100}%`);
}

export function updateSliderLabels() {
  els.valRoughness.textContent = `${els.sliderRoughness.value}%`;
  els.valBorder.textContent = `${els.sliderBorder.value} px`;
  els.valFibers.textContent = `${els.sliderFibers.value}%`;
  els.valNoise.textContent = `${els.sliderNoise.value}%`;
  els.valShadow.textContent = `${els.sliderShadow.value}%`;
  [els.sliderRoughness, els.sliderBorder, els.sliderFibers, els.sliderNoise, els.sliderShadow, els.sliderLayerOpacity]
    .forEach(updateSliderFill);
}

export function getParams() {
  const shadow = parseInt(els.sliderShadow.value, 10) / 100;
  return {
    roughness: parseInt(els.sliderRoughness.value, 10) / 100,
    borderWidth: parseInt(els.sliderBorder.value, 10),
    fiberStrength: parseInt(els.sliderFibers.value, 10) / 100,
    noiseStrength: parseInt(els.sliderNoise.value, 10) / 100,
    shadowStrength: shadow,
    sssStrength: Math.min(1, shadow * 0.92)
  };
}

export function syncBgSwatches() {
  els.bgSwatches.querySelectorAll('.bg-swatch').forEach((btn) => {
    const active = btn.dataset.bg === state.boardBg;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

export function applyTheme(theme) {
  const t = theme === 'light' ? 'light' : 'dark';
  els.html.dataset.theme = t;
  els.themeIcon.textContent = t === 'dark' ? 'light_mode' : 'dark_mode';
  if (els.themeColorMeta) els.themeColorMeta.content = t === 'dark' ? '#0e0e10' : '#f5f5f7';
}

// --- Ajustes (localStorage) ---
export function collectSettings() {
  return {
    theme: els.html.dataset.theme,
    roughness: Number(els.sliderRoughness.value),
    border: Number(els.sliderBorder.value),
    fibers: Number(els.sliderFibers.value),
    noise: Number(els.sliderNoise.value),
    shadow: Number(els.sliderShadow.value),
    autoCopy: els.chkAutoCopy.checked,
    boardBg: state.boardBg
  };
}

export function applySettings(saved) {
  const s = { ...SETTINGS_DEFAULTS, ...(saved || {}) };
  applyTheme(s.theme);
  els.sliderRoughness.value = s.roughness;
  els.sliderBorder.value = s.border;
  els.sliderFibers.value = s.fibers;
  els.sliderNoise.value = s.noise;
  els.sliderShadow.value = s.shadow;
  els.chkAutoCopy.checked = !!s.autoCopy;
  state.boardBg = s.boardBg;
  updateSliderLabels();
  syncBgSwatches();
}

export function persistSettings() {
  saveSettings(collectSettings());
}

/** Habilita/deshabilita botones según el estado actual. */
export function updateActionButtons() {
  els.btnUndo.disabled = state.history.length === 0;
  els.btnReroll.disabled = !state.history.some((x) => x.id === state.selectedId);
  els.btnClearHistory.disabled = !(state.history.length || state.sources.length || state.layers.length);
  els.btnClearCanvas.disabled = state.activeSourceId == null;
}
