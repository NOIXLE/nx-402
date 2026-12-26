// Utilidades sin dependencias del DOM de la app.

export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

export function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function isImageFile(file) {
  return !!file && typeof file.type === 'string' && file.type.startsWith('image/');
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo decodificar la imagen'));
    img.src = src;
  });
}

export function canvasToBlob(canvas, type = 'image/png', quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('No se pudo generar el PNG'))), type, quality);
  });
}

export function timestampForFile(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Guarda un archivo. En dispositivos táctiles (donde la descarga directa
 * suele fallar dentro de una PWA instalada) usa la hoja de compartir nativa.
 * Devuelve 'shared' | 'downloaded' | 'cancelled'.
 */
export async function saveOrShareBlob(blob, filename) {
  const coarse = window.matchMedia?.('(pointer: coarse)').matches;
  if (coarse && typeof File === 'function' && navigator.canShare) {
    const file = new File([blob], filename, { type: blob.type || 'image/png' });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: filename });
        return 'shared';
      } catch (err) {
        if (err?.name === 'AbortError') return 'cancelled';
        // NotAllowedError, etc. → descarga normal
      }
    }
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}

/**
 * Copia un PNG al portapapeles. Acepta un Blob o una Promise<Blob>:
 * pasar la promesa permite llamar a esta función de forma síncrona dentro
 * del gesto del usuario (requisito de Safari) aunque el PNG aún se esté generando.
 */
export async function copyImageToClipboard(blobOrPromise) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return false;
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blobOrPromise })]);
    return true;
  } catch {
    // Algunos navegadores no aceptan una promesa en ClipboardItem
    try {
      const blob = await blobOrPromise;
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return true;
    } catch {
      return false;
    }
  }
}

export function isTextEntryTarget(target) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return true;
  if (target.tagName !== 'INPUT') return false;
  return !['range', 'checkbox', 'radio', 'button', 'file', 'color'].includes(target.type);
}

export function isInteractiveTarget(target) {
  return target instanceof HTMLElement && !!target.closest('button, input, select, textarea, a, label, [tabindex]');
}
