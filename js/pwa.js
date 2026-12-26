// PWA: service worker registration, "new version" prompt, Install button,
// connection status and opening files from the OS (file_handlers).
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
    showToast('New version available', 'info', {
      action: {
        label: 'Update',
        onClick: async () => {
          updateRequested = true;
          await flushSave(); // don't lose pending changes on reload
          worker.postMessage({ type: 'SKIP_WAITING' });
        }
      }
    });
  };

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!updateRequested) return; // first install: don't reload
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

      // Check for updates when returning to the app (installed PWAs rarely reload)
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible' || Date.now() - lastCheck < UPDATE_CHECK_INTERVAL_MS) return;
        lastCheck = Date.now();
        reg.update().catch(() => {});
      });
    } catch (err) {
      console.warn('[Scrap Studio] Service worker registration failed', err);
    }
  };

  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

// --- Install button ---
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
    showToast('Scrap Studio installed', 'success');
  });
}

// --- Connection ---
function setupConnectivity() {
  setOnlineIndicator(navigator.onLine);
  window.addEventListener('offline', () => {
    setOnlineIndicator(false);
    showToast("You're offline: everything still works", 'warn');
  });
  window.addEventListener('online', () => {
    setOnlineIndicator(true);
    showToast('Back online', 'info');
  });
}

// --- "Open with Scrap Studio" from the OS (installed desktop PWA) ---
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
