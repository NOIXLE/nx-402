// PWA: registro del service worker, aviso de nueva versión, botón Instalar,
// estado de conexión y apertura de archivos desde el sistema (file_handlers).
import { els } from './dom.js';
import { showToast, setOnlineIndicator } from './ui.js';
import { flushSave } from './session.js';

const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000;

export function isStandalone() {
  return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

// --- Service worker ---
function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;

  let updateRequested = false;
  let lastCheck = Date.now();

  const promptUpdate = (worker) => {
    showToast('Nueva versión disponible', 'info', {
      action: {
        label: 'Actualizar',
        onClick: async () => {
          updateRequested = true;
          await flushSave(); // no perder cambios pendientes al recargar
          worker.postMessage({ type: 'SKIP_WAITING' });
        }
      }
    });
  };

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!updateRequested) return; // primera instalación: no recargar
    updateRequested = false;
    window.location.reload();
  });

  const register = async () => {
    try {
      const reg = await navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' });

      if (reg.waiting && navigator.serviceWorker.controller) promptUpdate(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        worker?.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) promptUpdate(worker);
        });
      });

      // Buscar actualizaciones al volver a la app (útil en la PWA instalada, que rara vez recarga)
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible' || Date.now() - lastCheck < UPDATE_CHECK_INTERVAL_MS) return;
        lastCheck = Date.now();
        reg.update().catch(() => {});
      });
    } catch (err) {
      console.warn('[Scrap Studio] No se pudo registrar el service worker', err);
    }
  };

  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

// --- Botón Instalar ---
function setupInstallPrompt() {
  let deferred = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    els.btnInstallApp.classList.remove('hidden-section');
  });
  els.btnInstallApp.addEventListener('click', async () => {
    if (!deferred) return;
    deferred.prompt();
    await deferred.userChoice.catch(() => null);
    deferred = null;
    els.btnInstallApp.classList.add('hidden-section');
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    els.btnInstallApp.classList.add('hidden-section');
    showToast('Scrap Studio instalada', 'success');
  });
}

// --- Conexión ---
function setupConnectivity() {
  setOnlineIndicator(navigator.onLine);
  window.addEventListener('offline', () => {
    setOnlineIndicator(false);
    showToast('Sin conexión: todo sigue funcionando', 'warn');
  });
  window.addEventListener('online', () => {
    setOnlineIndicator(true);
    showToast('Conexión restablecida', 'info');
  });
}

// --- Abrir imágenes con Scrap Studio desde el sistema (PWA de escritorio) ---
export function setupLaunchQueue(onFiles) {
  if (!('launchQueue' in window)) return;
  window.launchQueue.setConsumer(async (params) => {
    if (!params.files?.length) return;
    const files = await Promise.all(params.files.map((handle) => handle.getFile()));
    onFiles(files);
  });
}

export function initPWA() {
  setupInstallPrompt();
  setupConnectivity();
  registerServiceWorker();
}
