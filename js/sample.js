// Foto de ejemplo generada proceduralmente (flor amarilla macro).
import { canvasToBlob } from './utils.js';
import { showToast } from './ui.js';
import { addSourceFromBlob } from './tear-mode.js';

function drawSampleFlower() {
  const w = 1200, h = 900;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');

  const bg = g.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#1e2c1b');
  bg.addColorStop(0.5, '#2b3d24');
  bg.addColorStop(1, '#162014');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);

  for (let i = 0; i < 24; i++) {
    const bx = Math.random() * w, by = Math.random() * h, br = 45 + Math.random() * 140;
    const b = g.createRadialGradient(bx, by, 0, bx, by, br);
    b.addColorStop(0, i % 3 === 0 ? 'rgba(214,178,54,0.14)' : 'rgba(118,165,76,0.18)');
    b.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = b;
    g.beginPath();
    g.arc(bx, by, br, 0, Math.PI * 2);
    g.fill();
  }

  g.strokeStyle = '#3f5a29';
  g.lineWidth = 22;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(w * 0.48, h * 0.98);
  g.quadraticCurveTo(w * 0.5, h * 0.72, w * 0.53, h * 0.46);
  g.stroke();

  function drawLeaf(x, y, a, len, wid) {
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.fillStyle = '#436c25';
    g.beginPath();
    g.moveTo(0, 0);
    g.quadraticCurveTo(len * 0.45, -wid, len, 0);
    g.quadraticCurveTo(len * 0.45, wid, 0, 0);
    g.fill();
    g.strokeStyle = 'rgba(195,224,140,0.45)';
    g.lineWidth = 2.2;
    g.beginPath();
    g.moveTo(6, 0);
    g.lineTo(len - 14, 0);
    g.stroke();
    g.restore();
  }
  drawLeaf(w * 0.49, h * 0.78, -0.45, 270, 72);
  drawLeaf(w * 0.48, h * 0.86, 2.75, 210, 56);

  function drawFlower(cx, cy, r, petals) {
    for (let i = 0; i < petals; i++) {
      g.save();
      g.translate(cx, cy);
      g.rotate((i / petals) * Math.PI * 2 - 0.3);
      const pg = g.createLinearGradient(0, 0, r, 0);
      pg.addColorStop(0, '#a86406');
      pg.addColorStop(0.3, '#eab308');
      pg.addColorStop(1, '#fde047');
      g.fillStyle = pg;
      g.beginPath();
      g.moveTo(0, 0);
      g.bezierCurveTo(r * 0.35, -r * 0.56, r * 0.92, -r * 0.44, r, -r * 0.08);
      g.quadraticCurveTo(r * 1.04, 0, r, r * 0.08);
      g.bezierCurveTo(r * 0.92, r * 0.44, r * 0.35, r * 0.56, 0, 0);
      g.fill();
      g.fillStyle = 'rgba(92,52,12,0.65)';
      g.beginPath();
      g.ellipse(r * 0.72, 0, 22, 14, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgba(250,204,21,0.85)';
      g.beginPath();
      g.ellipse(r * 0.72 - 2, 0, 11, 7, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    g.fillStyle = '#b45309';
    g.beginPath();
    g.arc(cx, cy, 32, 0, Math.PI * 2);
    g.fill();
    for (let s = 0; s < 10; s++) {
      const sa = (s / 10) * Math.PI * 2 + 0.2, sr = 58 + (s % 2) * 26;
      const ex = cx + Math.cos(sa) * sr, ey = cy + Math.sin(sa) * sr;
      g.strokeStyle = 'rgba(113,63,18,0.65)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(cx + Math.cos(sa) * 14, cy + Math.sin(sa) * 14);
      g.lineTo(ex, ey);
      g.stroke();
      g.fillStyle = '#451a03';
      g.beginPath();
      g.arc(ex, ey, 6, 0, Math.PI * 2);
      g.fill();
    }
  }
  drawFlower(w * 0.36, h * 0.38, 195, 5);
  drawFlower(w * 0.63, h * 0.31, 210, 5);
  return c;
}

export async function loadSampleFlower() {
  try {
    const blob = await canvasToBlob(drawSampleFlower());
    await addSourceFromBlob(blob, 'flor_ejemplo.png', 'Flor de ejemplo cargada');
  } catch {
    showToast('No se pudo generar la foto de ejemplo', 'error');
  }
}
