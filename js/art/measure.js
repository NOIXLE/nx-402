/* Measure tool: draw dimension lines across objects in photos, assign custom
 * measurements (e.g. "24 cm", "12.5 in"), optionally calibrate a scale so new
 * lines auto-calculate their real-world length, and stamp them onto a layer.
 */
import { app, el, icon, guides, sketch, stamp, canEdit, clamp } from './app.js';

export const MEASURE_FIELDS = [
  { key: 'style', label: 'Ends', type: 'choice', options: [['ticks', 'Ticks'], ['arrows', 'Arrows'], ['dots', 'Dots']], value: 'ticks' },
  { key: 'color', label: 'Color', type: 'color', value: '#38bdf8' },
  { key: 'width', label: 'Line width', type: 'range', min: 1, max: 8, value: 2, unit: ' px' },
  { key: 'showPx', label: 'Show pixel length', type: 'check', value: false }
];

const opt = () => app.state.opts.measure || { style: 'ticks', color: '#38bdf8', width: 2, showPx: false };
let selectedId = 0;
let editorEl = null;

export const measurePx = (m) => Math.hypot(m.x2 - m.x1, m.y2 - m.y1);

function formatNum(n) {
  if (!Number.isFinite(n)) return '0';
  if (Math.abs(n) >= 100) return String(Math.round(n * 10) / 10);
  if (Math.abs(n) >= 10) return String(Math.round(n * 100) / 100);
  return String(Math.round(n * 1000) / 1000);
}

/** Parses e.g. "24 cm", "12.5in", "1,8 m" → { value, unit } or null. */
export function parseMeasurement(text) {
  const m = /^\s*(-?\d+(?:[.,]\d+)?)\s*([a-zA-Z"'°%]+)?\s*$/.exec(String(text || ''));
  if (!m) return null;
  const value = parseFloat(m[1].replace(',', '.'));
  if (!Number.isFinite(value) || value <= 0) return null;
  return { value, unit: (m[2] || '').trim() };
}

export function measureText(m, scale = guides().measureScale, showPx = opt().showPx) {
  const px = measurePx(m);
  const pxStr = `${Math.round(px)} px`;
  const custom = (m.label || '').trim();
  if (custom) {
    if (showPx && !/px\b/i.test(custom)) return `${custom} (${pxStr})`;
    return custom;
  }
  if (scale?.pxPerUnit > 0) {
    const val = `${formatNum(px / scale.pxPerUnit)}${scale.unit ? ` ${scale.unit}` : ''}`;
    return showPx ? `${val} (${pxStr})` : val;
  }
  return pxStr;
}

function snapAngle(from, to, shift) {
  if (!shift) return to;
  const a = Math.round(Math.atan2(to[1] - from[1], to[0] - from[0]) / (Math.PI / 12)) * (Math.PI / 12);
  const l = Math.hypot(to[0] - from[0], to[1] - from[1]);
  return [from[0] + Math.cos(a) * l, from[1] + Math.sin(a) * l];
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1; const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = clamp(((px - x1) * dx + (py - y1) * dy) / len2, 0, 1);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function roundRectPath(g, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

/** Draws a single dimension line. `unit` = 1/zoom for overlay, or pixel scale for stamping. */
export function drawMeasure(g, m, unit, { selected = false, handles = false, scale = null, showPx = false } = {}) {
  const { x1, y1, x2, y2 } = m;
  const dx = x2 - x1; const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 0.5) return;
  const ux = dx / len; const uy = dy / len;
  const nx = -uy; const ny = ux;
  const lw = (m.width || 2) * unit;
  const color = m.color || '#38bdf8';
  const style = m.style || 'ticks';
  const capLen = (8 + (m.width || 2) * 1.6) * unit;

  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';

  const drawShaftAndCaps = (stroke, width, fillArrow) => {
    g.strokeStyle = stroke;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    if (style === 'ticks') {
      g.moveTo(x1 + nx * capLen, y1 + ny * capLen);
      g.lineTo(x1 - nx * capLen, y1 - ny * capLen);
      g.moveTo(x2 + nx * capLen, y2 + ny * capLen);
      g.lineTo(x2 - nx * capLen, y2 - ny * capLen);
    }
    g.stroke();

    if (style === 'arrows') {
      const al = Math.min(len * 0.45, (10 + (m.width || 2) * 1.5) * unit);
      const aw = (4.5 + (m.width || 2) * 0.8) * unit;
      const arrowAt = (x, y, dirX, dirY) => {
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + dirX * al + nx * aw, y + dirY * al + ny * aw);
        g.lineTo(x + dirX * al - nx * aw, y + dirY * al - ny * aw);
        g.closePath();
        if (fillArrow) { g.fillStyle = stroke; g.fill(); } else { g.stroke(); }
      };
      arrowAt(x1, y1, ux, uy);
      arrowAt(x2, y2, -ux, -uy);
    } else if (style === 'dots') {
      const dr = (3.5 + (m.width || 2) * 0.7) * unit;
      for (const [x, y] of [[x1, y1], [x2, y2]]) {
        g.beginPath();
        g.arc(x, y, dr, 0, Math.PI * 2);
        if (fillArrow) { g.fillStyle = stroke; g.fill(); } else { g.stroke(); }
      }
    }
  };

  // Dark halo for legibility over any photo
  drawShaftAndCaps('rgba(10, 12, 18, 0.72)', lw + 2.4 * unit, false);
  drawShaftAndCaps(color, lw, true);

  // Label pill at midpoint
  const text = measureText(m, scale, showPx);
  const mx = (x1 + x2) / 2; const my = (y1 + y2) / 2;
  const fontSize = 12 * unit;
  g.font = `600 ${fontSize}px "Google Sans", system-ui, sans-serif`;
  const tw = g.measureText(text).width;
  const padX = 7 * unit;
  const boxW = tw + padX * 2;
  const boxH = 21 * unit;

  roundRectPath(g, mx - boxW / 2, my - boxH / 2, boxW, boxH, boxH / 2);
  g.fillStyle = 'rgba(18, 22, 30, 0.88)';
  g.fill();
  g.lineWidth = (selected ? 1.8 : 1.1) * unit;
  g.strokeStyle = selected ? '#ffffff' : color;
  g.stroke();

  g.fillStyle = '#f8fafc';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, mx, my + 0.5 * unit);

  // Endpoint handles when selected with Measure tool
  if (handles && selected) {
    const hr = 6 * unit;
    for (const [x, y] of [[x1, y1], [x2, y2]]) {
      g.beginPath();
      g.arc(x, y, hr, 0, Math.PI * 2);
      g.fillStyle = '#ffffff';
      g.fill();
      g.lineWidth = 2 * unit;
      g.strokeStyle = color;
      g.stroke();
    }
  }
  g.restore();
}

export function drawMeasures(g, zoom, showHandles) {
  const gs = guides();
  const list = gs.measures || [];
  const o = opt();
  for (const m of list) {
    if (m.visible === false) continue;
    drawMeasure(g, m, 1 / zoom, {
      selected: showHandles && m.id === selectedId,
      handles: showHandles,
      scale: gs.measureScale,
      showPx: o.showPx
    });
  }
}

export function closeMeasureEditor() {
  if (!editorEl) return;
  editorEl.remove();
  editorEl = null;
}

function getMeasure(id) {
  return (guides().measures || []).find((m) => m.id === id) || null;
}

function commitLabel(id, raw) {
  const m = getMeasure(id);
  if (!m) return;
  const label = raw.trim();
  const parsed = parseMeasurement(label);
  const { doc } = app;
  doc.note = 'Edit measurement';
  doc.changeMeasures((g) => {
    const target = g.measures.find((x) => x.id === id);
    if (!target) return;
    target.label = label;
    target.value = parsed ? parsed.value : null;
    target.unit = parsed ? parsed.unit : '';
  });
  app.changed();
  refreshMeasurePanel();
}

export function openMeasureEditor(id) {
  closeMeasureEditor();
  const m = getMeasure(id);
  if (!m) return;
  selectedId = id;
  const mx = (m.x1 + m.x2) / 2; const my = (m.y1 + m.y2) / 2;
  const pt = app.view.matrix().transformPoint({ x: mx, y: my });
  const r = document.getElementById('paper').getBoundingClientRect();
  const input = el('input', {
    type: 'text',
    class: 'measure-input',
    placeholder: `${Math.round(measurePx(m))} px`,
    maxlength: '40',
    'aria-label': 'Measurement label'
  });
  input.value = m.label || '';
  input.style.left = `${clamp(r.left + pt.x, 76, innerWidth - 76)}px`;
  input.style.top = `${clamp(r.top + pt.y, 64, innerHeight - 36)}px`;
  document.getElementById('app').append(input);
  editorEl = input;
  input.focus();
  input.select();

  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    const val = input.value;
    closeMeasureEditor();
    if (save && val.trim() !== (m.label || '')) commitLabel(id, val);
    else app.draw();
  };
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
}

function setScaleFromMeasure(m) {
  const px = measurePx(m);
  if (px < 1) return;
  const parsed = parseMeasurement(m.label);
  if (!parsed) {
    app.toast('Enter a number first (e.g. 24 cm or 12 in)', 'warn');
    return;
  }
  app.doc.note = 'Set measurement scale';
  app.doc.changeMeasures((g) => {
    g.measureScale = { pxPerUnit: px / parsed.value, unit: parsed.unit || 'u', refLabel: m.label, refPx: Math.round(px) };
  });
  app.changed();
  refreshMeasurePanel();
  app.toast(`Scale set: ${parsed.value}${parsed.unit ? ` ${parsed.unit}` : ''} = ${Math.round(px)} px`, 'success');
}

function clearScale() {
  app.doc.note = 'Clear measurement scale';
  app.doc.changeMeasures((g) => { g.measureScale = null; });
  app.changed();
  refreshMeasurePanel();
}

export function deleteSelectedMeasure() {
  if (app.state.toolId !== 'measure' || !selectedId) return false;
  if (!getMeasure(selectedId)) return false;
  const id = selectedId;
  selectedId = 0;
  closeMeasureEditor();
  app.doc.note = 'Delete measurement';
  app.doc.changeMeasures((g) => { g.measures = g.measures.filter((m) => m.id !== id); });
  app.changed();
  refreshMeasurePanel();
  return true;
}

function stampMeasures() {
  const gs = guides();
  const visible = (gs.measures || []).filter((m) => m.visible !== false);
  if (!visible.length) { app.toast('No visible measurements to stamp', 'warn'); return; }
  const { doc } = app;
  const unit = Math.max(1, Math.min(doc.width, doc.height) / 900);
  const o = opt();
  const rendered = sketch([0, 0, doc.width, doc.height], (g) => {
    for (const m of visible) drawMeasure(g, m, unit, { scale: gs.measureScale, showPx: o.showPx });
  });
  doc.together(() => {
    doc.addLayer({ name: 'Measurements' });
    if (canEdit()) stamp(rendered);
  });
  app.changed();
  app.toast('Measurements stamped to a new layer', 'success');
}

function hitMeasure(p, zoom) {
  const list = guides().measures || [];
  const tol = 12 / zoom;
  // Endpoints of selected measurement take priority
  const sel = list.find((m) => m.id === selectedId && m.visible !== false);
  if (sel) {
    if (Math.hypot(p[0] - sel.x1, p[1] - sel.y1) < tol) return { m: sel, part: 'p1' };
    if (Math.hypot(p[0] - sel.x2, p[1] - sel.y2) < tol) return { m: sel, part: 'p2' };
  }
  // Then any visible measurement's endpoints / midpoint / shaft (topmost first)
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];
    if (m.visible === false) continue;
    if (Math.hypot(p[0] - m.x1, p[1] - m.y1) < tol) return { m, part: 'p1' };
    if (Math.hypot(p[0] - m.x2, p[1] - m.y2) < tol) return { m, part: 'p2' };
    const mx = (m.x1 + m.x2) / 2; const my = (m.y1 + m.y2) / 2;
    if (Math.hypot(p[0] - mx, p[1] - my) < 28 / zoom) return { m, part: 'body' };
    if (distToSegment(p[0], p[1], m.x1, m.y1, m.x2, m.y2) < tol) return { m, part: 'body' };
  }
  return null;
}

export function measureDown(p, e) {
  closeMeasureEditor();
  const z = app.view.zoom;
  const hit = hitMeasure(p, z);
  const { doc } = app;

  if (hit) {
    const { m, part } = hit;
    selectedId = m.id;
    app.draw();
    refreshMeasurePanel();

    if (e.detail >= 2) {
      requestAnimationFrame(() => openMeasureEditor(m.id));
      return null;
    }

    const start = { x1: m.x1, y1: m.y1, x2: m.x2, y2: m.y2 };
    let moved = false;
    return {
      move(q, ev) {
        if (!moved && Math.hypot(q[0] - p[0], q[1] - p[1]) < 2 / z) return;
        moved = true;
        doc.note = part === 'body' ? 'Move measurement' : 'Adjust measurement';
        doc.changeMeasures((g) => {
          const target = g.measures.find((x) => x.id === m.id);
          if (!target) return;
          if (part === 'p1') {
            const np = snapAngle([start.x2, start.y2], q, ev.shiftKey);
            [target.x1, target.y1] = np;
          } else if (part === 'p2') {
            const np = snapAngle([start.x1, start.y1], q, ev.shiftKey);
            [target.x2, target.y2] = np;
          } else {
            const dx = q[0] - p[0]; const dy = q[1] - p[1];
            target.x1 = start.x1 + dx; target.y1 = start.y1 + dy;
            target.x2 = start.x2 + dx; target.y2 = start.y2 + dy;
          }
        }, `measure-drag-${m.id}`);
        app.draw();
      },
      up() {
        if (moved) { doc.settle(); app.changed(); refreshMeasurePanel(); }
      }
    };
  }

  // Otherwise draw a brand new measurement line
  const o = opt();
  const draft = { id: 0, x1: p[0], y1: p[1], x2: p[0], y2: p[1], label: '', value: null, unit: '', color: o.color, style: o.style, width: o.width, visible: true };
  return {
    move(q, ev) {
      const np = snapAngle(p, q, ev.shiftKey);
      [draft.x2, draft.y2] = np;
    },
    up() {
      if (measurePx(draft) < 5 / z) return;
      let createdId = 0;
      doc.note = 'Add measurement';
      doc.changeMeasures((g) => {
        g.measureId = (g.measureId || 0) + 1;
        createdId = g.measureId;
        g.measures = [...(g.measures || []), { ...draft, id: createdId }];
      });
      selectedId = createdId;
      app.changed();
      refreshMeasurePanel();
      // Immediately pop open the inline input so the user can type the measurement!
      requestAnimationFrame(() => openMeasureEditor(createdId));
    },
    draw(g, zoom) {
      drawMeasure(g, draft, 1 / zoom, { selected: true, handles: true, scale: guides().measureScale, showPx: o.showPx });
    }
  };
}

export function measureOverlay(g, zoom) {
  // Handled centrally in main.js drawOverlay so measurements stay visible across tools
  void g; void zoom;
}

function refreshMeasurePanel() {
  if (app.state.toolId === 'measure') app.syncTools();
}

export function measurePanel() {
  const gs = guides();
  const list = gs.measures || [];
  const sel = list.find((m) => m.id === selectedId) || null;
  const rows = [];

  if (gs.measureScale) {
    const s = gs.measureScale;
    rows.push(el('div', { class: 'measure-scale' },
      el('span', {}, `Scale: 1 ${s.unit} = ${formatNum(s.pxPerUnit)} px`),
      el('button', { type: 'button', onclick: clearScale, title: 'Clear scale' }, 'Clear')
    ));
  }

  if (sel) {
    const inp = el('input', {
      type: 'text',
      placeholder: `${Math.round(measurePx(sel))} px (e.g. 24 cm)`,
      maxlength: '40',
      'aria-label': 'Selected measurement label'
    });
    inp.value = sel.label || '';
    const apply = () => commitLabel(sel.id, inp.value);
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); apply(); inp.blur(); }
    });
    inp.addEventListener('change', apply);

    rows.push(
      el('div', { class: 'param-head first' }, 'Selected line'),
      el('div', { class: 'measure-field' }, inp),
      el('div', { class: 'measure-row-btns' },
        el('button', { type: 'button', class: 'btn btn-xs', title: 'Use this line as the reference scale for all other lines', onclick: () => { if (inp.value.trim() !== (sel.label || '')) commitLabel(sel.id, inp.value); const fresh = getMeasure(sel.id); if (fresh) setScaleFromMeasure(fresh); } }, 'Set as scale'),
        el('button', { type: 'button', class: 'btn btn-danger-ghost btn-xs', onclick: deleteSelectedMeasure }, 'Delete')
      )
    );
  }

  if (list.length) {
    rows.push(
      el('div', { class: 'param-head' }, `Measurements (${list.length})`),
      el('div', { class: 'measure-list' }, ...list.map((m) => {
        const px = `${Math.round(measurePx(m))} px`;
        const txt = measureText(m, gs.measureScale, false);
        const item = el('div', { class: `measure-item${m.id === selectedId ? ' active' : ''}${m.visible === false ? ' off' : ''}` },
          el('span', { class: 'measure-dot', style: `background:${m.color || '#38bdf8'}` }),
          el('span', { class: 'measure-label', title: 'Click to select, double-click to edit' }, txt, txt !== px ? el('small', {}, px) : ''),
          el('button', {
            type: 'button',
            title: m.visible === false ? 'Show' : 'Hide',
            'aria-label': m.visible === false ? 'Show measurement' : 'Hide measurement',
            onclick: (e) => {
              e.stopPropagation();
              app.doc.note = 'Toggle measurement';
              app.doc.changeMeasures((g) => { const x = g.measures.find((q) => q.id === m.id); if (x) x.visible = x.visible === false; });
              app.changed(); refreshMeasurePanel();
            }
          }, icon(m.visible === false ? 'visibility_off' : 'visibility')),
          el('button', {
            type: 'button',
            title: 'Delete',
            'aria-label': 'Delete measurement',
            onclick: (e) => {
              e.stopPropagation();
              if (selectedId === m.id) selectedId = 0;
              closeMeasureEditor();
              app.doc.note = 'Delete measurement';
              app.doc.changeMeasures((g) => { g.measures = g.measures.filter((q) => q.id !== m.id); });
              app.changed(); refreshMeasurePanel();
            }
          }, icon('delete'))
        );
        item.addEventListener('click', () => { selectedId = m.id; app.draw(); refreshMeasurePanel(); });
        item.addEventListener('dblclick', () => openMeasureEditor(m.id));
        return item;
      })),
      el('div', { class: 'measure-row-btns' },
        el('button', { type: 'button', class: 'btn btn-xs', onclick: stampMeasures, title: 'Draw all visible measurements onto a new transparent layer' }, 'Stamp to layer'),
        el('button', {
          type: 'button', class: 'btn btn-danger-ghost btn-xs',
          onclick: () => {
            selectedId = 0; closeMeasureEditor();
            app.doc.note = 'Clear measurements';
            app.doc.changeMeasures((g) => { g.measures = []; g.measureScale = null; });
            app.changed(); refreshMeasurePanel();
          }
        }, 'Clear all')
      )
    );
  }

  return rows;
}
