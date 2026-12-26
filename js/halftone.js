// Fondo halftone RGB sutil (se dibuja solo al redimensionar o cambiar de tema).
import { els } from './dom.js';

export function drawHalftoneBackground(view) {
  const canvas = els.halftoneBg;
  const w = Math.max(1, Math.floor(view.w));
  const h = Math.max(1, Math.floor(view.h));
  const dpr = view.dpr;
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);

  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);

  const isDark = els.html.dataset.theme === 'dark';
  const step = 12;
  const cx = w * 0.12;
  const cy = h * 0.88;
  const diag = Math.hypot(w, h);
  const targetRadius = diag * 0.78;
  const bandWidth = diag * 0.34;
  const TAU = Math.PI * 2;

  for (let y = step * 0.5; y < h; y += step) {
    const row = Math.floor(y / step);
    for (let x = step * 0.5; x < w; x += step) {
      const bandDiff = Math.abs(Math.hypot(x - cx, y - cy) - targetRadius);
      if (bandDiff > bandWidth) continue;
      const intensity = Math.pow(1 - bandDiff / bandWidth, 2.2);
      if (intensity < 0.05) continue;
      const r = 1.0 + intensity * 1.9;
      const col = Math.floor(x / step);
      if (isDark) {
        const phase = (col + row) % 3;
        const a = intensity * 0.065;
        g.fillStyle = phase === 0 ? `rgba(96,165,250,${a})` : phase === 1 ? `rgba(74,222,128,${a * 0.7})` : `rgba(248,113,113,${a * 0.65})`;
      } else {
        const phase = (col + row) % 2;
        const a = intensity * 0.045;
        g.fillStyle = phase === 0 ? `rgba(37,99,235,${a})` : `rgba(30,41,59,${a * 0.6})`;
      }
      g.beginPath();
      g.arc(x, y, r, 0, TAU);
      g.fill();
    }
  }
}
