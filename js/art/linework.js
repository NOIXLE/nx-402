/* The two linework tools: one draws curves, the other edits them. The curves live in layer.lines
 * and the layer's pixels are always redrawn from them.
 */
import { app, canEdit } from './app.js';
import { curve, renderLines, drawLine, withLines, relined, LineSheet, lineBox, simplify, nearestLine } from './lines.js';
import { Stabilizer } from './brush.js';

const pen = () => app.state.opts.linepen;
const pressure = (e) => (e.pointerType === 'pen' ? e.pressure : 1);
const style = () => ({ size: pen().size, minSize: pen().min, color: [...app.state.fg] });

function commit(l, lines, raster = null) { const { doc } = app; doc.setProp(l.id, { lines, raster: raster || relined(l.raster, l.lines, lines) }); app.changed(); }

/** Lines chosen with "Select and move". Lines are replaced when they change, so this follows the new ones. */
let picked = new Set();
const chosen = (l) => l.lines.filter((x) => picked.has(x));
export function deletePicked() { const l = app.doc.active; if (!l?.lines || app.state.toolId !== 'lineedit' || app.state.opts.lineedit.how !== 'line' || !chosen(l).length || !canEdit({ pixels: false })) return false; commit(l, l.lines.filter((x) => !picked.has(x))); picked.clear(); return true; }
/** Empties a linework layer. */
export function clearLines() { const l = app.doc.active; if (!canEdit({ pixels: false }) || !l.lines.length) return; picked.clear(); commit(l, []); }
/** Choosing with a box, or moving everything chosen. */
function pickLines(l, p, e) {
  const { doc, view } = app; const { lines, raster } = l; const hit = nearestLine(lines, ...p, 10 / view.zoom); const line = hit && lines[hit.index];
  if (!line) {
    let to = p; if (!e.shiftKey) picked.clear();
    return { move(q) { to = q; }, up() { const b = [Math.min(p[0], to[0]), Math.min(p[1], to[1]), Math.max(p[0], to[0]), Math.max(p[1], to[1])]; if (b[2] - b[0] > 2 || b[3] - b[1] > 2) for (const x of lines) if (curve(x, 4).some((q) => q[0] >= b[0] && q[0] <= b[2] && q[1] >= b[1] && q[1] <= b[3])) picked.add(x); app.draw(); }, draw(g, zoom) { g.beginPath(); g.rect(p[0], p[1], to[0] - p[0], to[1] - p[1]); g.fillStyle = '#8b5cf622'; g.fill(); g.strokeStyle = '#8b5cf6'; g.lineWidth = 1 / zoom; g.stroke(); } };
  }
  if (e.shiftKey) { if (picked.has(line)) picked.delete(line); else picked.add(line); app.draw(); return null; }
  if (!picked.has(line)) picked = new Set([line]); const mine = chosen(l); const sheet = new LineSheet(lines.filter((x) => !picked.has(x)), doc.width, doc.height); const full = raster.tiles; let box = null; let now = mine; for (const x of mine) { const b = lineBox(x); box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : [...b]; } let moved = false;
  const back = () => { raster.tiles = full; raster.version++; doc.dirtyAll(); };
  return {
    move(q) { const dx = q[0] - p[0]; const dy = q[1] - p[1]; if (!moved && Math.hypot(dx, dy) * view.zoom < 3) return; moved = true; now = mine.map((x) => ({ ...x, pts: x.pts.map((r) => [r[0] + dx, r[1] + dy, ...r.slice(2)]) })); show(q); },
    up() { if (!moved) return; back(); const swap = new Map(mine.map((x, i) => [x, now[i]])); picked = new Set(now); commit(l, lines.map((x) => swap.get(x) || x)); },
    cancel: back
  };
  function show() { for (const x of [...mine, ...now]) sheet.ensure(lineBox(x)); const base = { width: doc.width, height: doc.height, tiles: patch(full, sheet) }; const r = withLines(base, now); raster.tiles = r.tiles; raster.version++; doc.dirtyRect(box); if (r.box) { doc.dirtyRect(r.box); box = r.box; } }
}
/** The finished tiles, with those of the sheet where it has been drawn. */
function patch(full, sheet) { const tiles = new Map(full); for (const key of sheet.done) { const t = sheet.tiles.get(key); if (t) tiles.set(key, t); else tiles.delete(key); } return tiles; }

/** Adds a line to the linework layer in use, or to a new one. */
function add(pts, closed = false) {
  const { doc } = app; if (pts.length < 2) return; const line = { ...style(), pts: pts.map((p) => [...p]), closed };
  if (pen().taper && !closed) { line.pts[0][2] = 0; line.pts.at(-1)[2] = 0; }
  const l = doc.active;
  if (l?.lines) { const raster = l.raster.clone(); drawLine(raster, line); commit(l, [...l.lines, line], raster); return; }
  doc.addLayer({ name: 'Linework', lines: [line], raster: renderLines([line], doc.width, doc.height) }); app.changed();
}

function show(g, line) {
  const c = curve(line); g.lineCap = 'round'; g.strokeStyle = `rgb(${line.color.map((v) => Math.round(v * 255)).join()})`; const w = (p) => Math.max(0.5, line.size * (line.minSize / 100 + (1 - line.minSize / 100) * p));
  for (let i = 1; i < c.length; i++) { g.beginPath(); g.moveTo(c[i - 1][0], c[i - 1][1]); g.lineTo(c[i][0], c[i][1]); g.lineWidth = w((c[i][2] + c[i - 1][2]) / 2); g.stroke(); }
}

export function linePen(p, e) {
  const { state, view, doc } = app; if (doc.active?.lines && !canEdit({ pixels: false })) return null;
  if (pen().how === 'points') {
    if (!state.path) state.path = { pts: [], close(joined = false) { const { pts } = state.path; state.path = null; add(pts, joined === true); app.draw(); }, draw(g, zoom, hover) { const pts = hover ? [...this.pts, [...hover, 1]] : this.pts; show(g, { ...style(), pts, closed: false }); dots(g, this.pts, zoom); } };
    const { pts } = state.path; const first = pts[0]; const last = pts.at(-1); const near = (q) => q && Math.hypot(q[0] - p[0], q[1] - p[1]) < 9 / view.zoom;
    if (pts.length > 2 && near(first)) state.path.close(true); else if (pts.length > 1 && near(last)) state.path.close(); else if (!near(last)) pts.push([...p, pressure(e)]);
    return null;
  }
  const stab = new Stabilizer(state.stabilizer); const pts = []; const take = (list) => { for (const q of list) pts.push([q.x, q.y, q.pressure]); }; take(stab.push(...p, pressure(e), e.timeStamp));
  return {
    move(q, ev) { take(stab.push(...q, pressure(ev), ev.timeStamp)); },
    up() { take(stab.finish()); const far = pen().smooth / Math.max(0.5, view.zoom); add(simplify(pts, far, pen().size)); },
    draw(g) { if (pts.length > 1) show(g, { ...style(), pts: pts.length > 400 ? simplify(pts, 0.4) : pts, closed: false }); }
  };
}

function dots(g, pts, zoom, on = -1) { const s = 3.5 / zoom; pts.forEach((p, i) => { g.beginPath(); if (p[3]) g.rect(p[0] - s, p[1] - s, s * 2, s * 2); else g.arc(p[0], p[1], s, 0, 7); g.fillStyle = i === on ? '#8b5cf6' : '#fff'; g.fill(); g.strokeStyle = '#8b5cf6'; g.lineWidth = 1.5 / zoom; g.stroke(); }); }

/** Points of the line under the pen, or of all lines if there are few. */
export function lineOverlay(g, zoom, hover) {
  const l = app.doc.active; if (!l?.lines || !app.doc.isVisible(l) || app.state.action?.type === 'tool') return; const { how } = app.state.opts.lineedit; if (how === 'line') for (const x of chosen(l)) { g.beginPath(); curve(x, 4).forEach((p, k) => (k ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.strokeStyle = '#8b5cf6'; g.lineWidth = 3 / zoom; g.stroke(); }
  const near = hover && nearestLine(l.lines, ...hover, 14 / zoom);
  l.lines.forEach((line, i) => { const on = near?.index === i; if (!on && l.lines.length > 40) return; g.beginPath(); curve(line, 4).forEach((p, k) => (k ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.strokeStyle = on ? '#8b5cf6' : '#8b5cf680'; g.lineWidth = (on ? 1.8 : 1) / zoom; g.stroke(); if (how === 'points' || how === 'pressure') dots(g, line.pts, zoom); else if (how === 'join' && !line.closed) dots(g, [line.pts[0], line.pts.at(-1)], zoom); });
}

/** The free end of a line closest to a point: { i: line, last: which end, q: its point }. */
function endNear(lines, p, reach, skip = null) {
  let best = null; lines.forEach((x, i) => { if (!x.closed) for (const last of [false, true]) { if (skip?.i === i && skip.last === last) continue; const q = last ? x.pts.at(-1) : x.pts[0]; const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d <= reach) { reach = d; best = { i, last, q }; } } }); return best;
}
function joinEnds(l, p, z) {
  const { lines } = l; const a = endNear(lines, p, 14 / z); if (!a) { app.toast('Start on the end of a line', 'warn'); return null; } let to = p; let b = null;
  return {
    move(q) { to = q; b = endNear(lines, q, 14 / z, a); },
    up() {
      if (!b) return; const A = lines[a.i]; if (a.i === b.i) { if (A.pts.length > 2) commit(l, lines.map((x, i) => (i === a.i ? { ...x, closed: true } : x))); return; }
      const B = lines[b.i]; const head = a.last ? A.pts : [...A.pts].reverse(); let tail = b.last ? [...B.pts].reverse() : B.pts; if (Math.hypot(a.q[0] - b.q[0], a.q[1] - b.q[1]) < 3) tail = tail.slice(1);
      commit(l, lines.flatMap((x, i) => (i === b.i ? [] : i === a.i ? [{ ...A, pts: [...head, ...tail] }] : [x])));
    },
    draw(g, zoom) { const q = b?.q || to; g.beginPath(); g.moveTo(a.q[0], a.q[1]); g.lineTo(q[0], q[1]); g.strokeStyle = '#8b5cf6'; g.lineWidth = 2 / zoom; g.stroke(); dots(g, b ? [a.q, b.q] : [a.q], zoom, 0); }
  };
}

/** Removes the piece of a line between its nearest crossings with any line. Returns what is left of it. */
export function trimLine(lines, index, x, y) {
  const line = lines[index]; const c = curve(line, 3); const n = c.length; let hit = 0; let near = Infinity; c.forEach((q, i) => { const d = (q[0] - x) ** 2 + (q[1] - y) ** 2; if (d < near) { near = d; hit = i; } }); const cuts = [];
  lines.forEach((other, k) => {
    const o = k === index ? c : curve(other, 3);
    for (let i = 1; i < n; i++) { const a = c[i - 1]; const b = c[i]; const lx = Math.min(a[0], b[0]); const hx = Math.max(a[0], b[0]); const ly = Math.min(a[1], b[1]); const hy = Math.max(a[1], b[1]); for (let j = k === index ? i + 2 : 1; j < o.length; j++) {
      const u = o[j - 1]; const v = o[j]; if (Math.max(u[0], v[0]) < lx || Math.min(u[0], v[0]) > hx || Math.max(u[1], v[1]) < ly || Math.min(u[1], v[1]) > hy) continue;
      const d = (b[0] - a[0]) * (v[1] - u[1]) - (b[1] - a[1]) * (v[0] - u[0]); if (Math.abs(d) < 1e-9) continue; const s = ((u[0] - a[0]) * (v[1] - u[1]) - (u[1] - a[1]) * (v[0] - u[0])) / d; const t = ((u[0] - a[0]) * (b[1] - a[1]) - (u[1] - a[1]) * (b[0] - a[0])) / d; if (s < 0 || s > 1 || t < 0 || t > 1) continue;
      if (k === index && line.closed && i === 1 && j === n - 1) continue; cuts.push(i - 1 + s); if (k === index) cuts.push(j - 1 + t);
    } }
  });
  const point = (at) => { const i = Math.min(n - 2, Math.floor(at)); const t = at - i; return { q: [0, 1, 2].map((k) => c[i][k] + (c[i + 1][k] - c[i][k]) * t), after: c[i + 1][3] }; };
  cuts.sort((a, b) => a - b); let L = cuts.filter((v) => v < hit).at(-1); let R = cuts.find((v) => v > hit); const { pts } = line; const piece = (list) => (list.length > 1 ? [{ ...line, closed: false, pts: list.map((q) => [...q]) }] : []);
  if (line.closed) { if (cuts.length < 2) return []; const wrap = L === undefined || R === undefined; L ??= cuts.at(-1); R ??= cuts[0]; const a = point(R); const b = point(L); return piece(wrap ? [a.q, ...pts.slice(a.after + 1, b.after + 1), b.q] : [a.q, ...pts.slice(a.after + 1), ...pts.slice(0, b.after + 1), b.q]); }
  const a = L === undefined ? null : point(L); const b = R === undefined ? null : point(R); return [...(a ? piece([...pts.slice(0, a.after + 1), a.q]) : []), ...(b ? piece([b.q, ...pts.slice(b.after + 1)]) : [])];
}

export function lineEdit(p, e) {
  const { doc, view, state } = app; const z = view.zoom; let l = doc.active;
  if (!l?.lines) { l = [...doc.layers].reverse().find((x) => x.lines && doc.isVisible(x) && !doc.isLocked(x) && nearestLine(x.lines, ...p, 10 / z)); if (!l) { app.toast('Pick a linework layer, or click on one of its lines', 'warn'); return null; } doc.activeId = l.id; doc.onMask = false; app.refresh(); }
  if (!canEdit({ pixels: false })) return null; const { how } = state.opts.lineedit;
  const lines = l.lines; let index = -1; let point = -1; let best = 11 / z;
  if (how === 'points' || how === 'pressure') lines.forEach((x, i) => x.pts.forEach((q, k) => { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d <= best) { best = d; index = i; point = k; } }));
  if (how === 'join') return joinEnds(l, p, z); if (how === 'line') return pickLines(l, p, e);
  let line; const swap = (next) => lines.flatMap((x, i) => (i === index ? (next ? [next] : []) : [x]));
  if (point < 0) {
    const hit = nearestLine(lines, ...p, 10 / z); if (!hit) return null; index = hit.index; line = lines[index];
    if (how === 'delete') { commit(l, swap(null)); return null; }
    if (how === 'cut') {
      const { pts } = line; const here = [hit.x, hit.y, hit.pressure]; const next = line.closed ? [{ ...line, closed: false, pts: [here, ...pts.slice(hit.before + 1), ...pts.slice(0, hit.before + 1), here] }] : [{ ...line, pts: [...pts.slice(0, hit.before + 1), here] }, { ...line, pts: [here, ...pts.slice(hit.before + 1)] }];
      commit(l, lines.flatMap((x, i) => (i === index ? next.map((n) => ({ ...n, pts: n.pts.map((q) => [...q]) })) : [x]))); app.toast('Line cut'); return null;
    }
    if (how === 'trim') { const left = trimLine(lines, index, hit.x, hit.y); commit(l, lines.flatMap((x, i) => (i === index ? left : [x]))); return null; }
    if (how === 'style') { const all = picked.has(line) ? picked : new Set([line]); const next = new Map([...all].map((x) => [x, { ...x, ...style() }])); picked = new Set(next.values()); commit(l, lines.map((x) => next.get(x) || x)); return null; }
    if (how === 'pressure') { let d = Infinity; line.pts.forEach((q, k) => { const f = Math.hypot(q[0] - p[0], q[1] - p[1]); if (f < d) { d = f; point = k; } }); }
    if (how === 'points') { if (e.altKey) return null; const pts = [...line.pts]; point = hit.before + 1; pts.splice(point, 0, [hit.x, hit.y, hit.pressure]); line = { ...line, pts }; } // a new point where you clicked
  } else {
    line = lines[index];
    if (how === 'points' && e.altKey) { const pts = line.pts.filter((_, k) => k !== point); commit(l, swap(pts.length > 1 ? { ...line, pts } : null)); return null; }
    if (how === 'points' && e.shiftKey) { const pts = line.pts.map((q, k) => (k === point ? [q[0], q[1], q[2], q[3] ? 0 : 1] : q)); commit(l, swap({ ...line, pts })); return null; }
  }
  // Only the tiles under the moving line are drawn again, from the lines that cross them
  const { raster } = l; const full = raster.tiles; const sheet = new LineSheet(lines.filter((_, i) => i !== index), doc.width, doc.height); let box = lineBox(lines[index]); let now = line; const before = line;
  const put = () => { sheet.ensure(lineBox(lines[index])); sheet.ensure(lineBox(now)); const r = withLines({ width: doc.width, height: doc.height, tiles: patch(full, sheet) }, [now]); raster.tiles = r.tiles; raster.version++; doc.dirtyRect(box); if (r.box) { doc.dirtyRect(r.box); box = r.box; } };
  const back = () => { raster.tiles = full; raster.version++; doc.dirtyAll(); };
  return {
    move(q) {
      const dx = q[0] - p[0]; const dy = q[1] - p[1];
      now = { ...before, pts: before.pts.map((x, k) => (k !== point ? x : how === 'pressure' ? [x[0], x[1], Math.max(0, Math.min(1, x[2] - (dy * z) / 120)), x[3]] : [x[0] + dx, x[1] + dy, ...x.slice(2)])) }; put();
    },
    up() { back(); if (now !== lines[index]) commit(l, swap(now)); },
    cancel: back,
    draw(g, zoom) { dots(g, now.pts, zoom, point); }
  };
}
