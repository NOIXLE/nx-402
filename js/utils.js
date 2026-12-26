// Utilities with no dependency on the app's DOM.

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
    img.onerror = () => reject(new Error("Couldn't decode the image"));
    img.src = src;
  });
}

export function canvasToBlob(canvas, type = 'image/png', quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Couldn't encode the PNG"))), type, quality);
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
 * Saves a file. On touch devices (where direct downloads often fail inside
 * an installed PWA) it uses the native share sheet instead.
 * Returns 'shared' | 'downloaded' | 'cancelled'.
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
        // NotAllowedError etc. → fall back to a normal download
      }
    }
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}

/**
 * Copies a PNG to the clipboard. Accepts a Blob or a Promise<Blob>: passing
 * the promise lets callers invoke this synchronously inside the user gesture
 * (required by Safari) while the PNG is still being encoded.
 */
export async function copyImageToClipboard(blobOrPromise) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return false;
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blobOrPromise })]);
    return true;
  } catch {
    // Some browsers don't accept a promise in ClipboardItem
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
