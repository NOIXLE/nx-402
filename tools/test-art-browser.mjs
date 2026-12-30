#!/usr/bin/env node
// Drives the Paint page in headless Chrome/Chromium with a simulated pen. Windows, Linux and macOS.
//   node tools/test-art-browser.mjs [folder for screenshots] [basics | tools | panel | retouch | photo | extras | ui | speed]
// Without the last word every part runs, one after the other. Parts are independent, so they can run at the
// same time; run speed on its own, or the others slow it down.
// Set CHROME to the browser's path if it isn't found. Uses a throwaway profile.
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.argv[2]; const PART = process.argv[3] || 'all';
const PARTS = ['basics', 'tools', 'panel', 'retouch', 'photo', 'extras', 'ui', 'speed'];
if (PART !== 'all' && !PARTS.includes(PART)) { console.error(`Unknown part. Use one of: ${PARTS.join(', ')}`); process.exit(1); }
const on = (p) => PART === 'all' || PART === p;
const find = () => {
  if (process.env.CHROME) return process.env.CHROME;
  const fixed = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => fs.existsSync(p));
  if (fixed) return fixed;
  for (const n of ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge']) { try { return execFileSync('which', [n], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* next */ } }
  return null;
};
const exe = find();
if (!exe) { console.error('No Chrome or Chromium found. Set CHROME to its path.'); process.exit(1); }

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/json' };
const srv = http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404).end(); return; }
  r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(fs.readFileSync(f));
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://localhost:${srv.address().port}`;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'paint-test-'));
const chrome = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1500,950', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failed = 0; const errors = [];
const ok = (c, name, info = '') => { if (!c) failed++; console.log(`${c ? '✓' : '✗'} ${name}${info !== '' ? `  ${info}` : ''}`); };
try {
  let port; for (let i = 0; i < 60 && !port; i++) { await sleep(150); try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { /* starting */ } }
  const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
  let n = 0; const wait = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { wait.get(d.id)(d); wait.delete(d.id); } else if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text); else if (d.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(d.params.type)) errors.push(d.params.args.map((a) => a.value || a.description).join(' ')); };
  const cdp = (method, params = {}) => new Promise((r) => { const id = ++n; wait.set(id, (d) => r(d.result ?? d)); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (code) => { const r = await cdp('Runtime.evaluate', { expression: `(async()=>{const A=window.artStudio;${code}})()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
  const shot = async (name) => { if (!OUT) return; const r = await cdp('Page.captureScreenshot', { format: 'png' }); fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(r.data, 'base64')); };
  const pen = (type, x, y, force = 1, o = {}) => cdp('Input.dispatchMouseEvent', { type: `mouse${type}`, x, y, button: 'left', buttons: type === 'Released' ? 0 : 1, clickCount: 1, pointerType: 'pen', force, ...o });
  const stroke = async (pts, o) => { await pen('Pressed', ...pts[0], o); for (const p of pts.slice(1)) await pen('Moved', p[0], p[1], p[2] ?? 1, o); await pen('Released', pts.at(-1)[0], pts.at(-1)[1], 0, o); await sleep(60); };
  const key = async (k, mods = 0) => { const c = { key: k, code: /^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : /^\d$/.test(k) ? `Digit${k}` : k === ' ' ? 'Space' : k, modifiers: mods, windowsVirtualKeyCode: k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0 }; await cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...c }); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...c }); await sleep(40); };
  const line = (x0, y0, x1, y1, p0 = 1, p1 = 1, steps = 24) => Array.from({ length: steps + 1 }, (_, i) => [x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps, p0 + (p1 - p0) * i / steps]);
  const px = (x, y) => ev(`const [a,b]=A.view.toCanvas(${x},${y}); const c=A.doc.colorAt(a,b); return c&&c.map(v=>Math.round(v*255))`);
  const open = async () => { await cdp('Page.navigate', { url: `${base}/art.html` }); for (let i = 0; i < 80; i++) { await sleep(100); if (await ev('return !!A')) break; } await sleep(300); };

  const click = async (x, y, o) => { await pen('Pressed', x, y, 1, o); await pen('Released', x, y, 0, o); await sleep(60); };
  const fresh = async (name = 'T') => { await ev(`A.app.openTab({name:'${name}',width:1000,height:800}); A.state.fg=[1,0,0]; A.state.stabilizer=0`); await sleep(250); };
  const at = (x, y) => ev(`const m=A.view.matrix().transformPoint({x:${x},y:${y}}); return [m.x,m.y]`);
  const drag = async (a, b, o) => stroke(line(...await at(...a), ...await at(...b)), o);
  const color = (x, y) => ev(`const c=A.doc.colorAt(${x},${y}); return c&&c.map(v=>Math.round(v*255)).join()`);
  const tool = (id) => ev(`A.run('tool:${id}')`);
  const box = (sel) => ev(`const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.left,r.top+r.height/2,r.width,r.height]`);

  await cdp('Runtime.enable'); await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1500, height: 950, deviceScaleFactor: 1, mobile: false });
  await open();
  if (on('basics')) {
  ok(await ev('return A.doc.layers.length===1 && A.doc.width===1800'), 'opens with a blank painting');

  // Tools, pressure, colour
  await key('n'); await ev("A.state.tools[0].brush.size=60; A.state.fg=[.1,.3,.8]; A.state.stabilizer=3");
  await stroke(line(540, 250, 1100, 250, 0.1, 1));
  const widths = await ev("const w=(x)=>{let n=0;for(let y=-60;y<60;y++){const [a,b]=A.view.toCanvas(x,250+y);const c=A.doc.colorAt(a,b);if(c&&c[3]>.5)n++}return n};return [w(600),w(1040)]");
  ok(widths[1] > widths[0] + 1, 'pen pressure changes the width', widths.join(' → '));
  await key('z', 2); ok(await px(700, 250) === null, 'Ctrl+Z'); await key('y', 2); ok(await px(700, 250) !== null, 'Ctrl+Y');
  await key('5'); ok(await ev('return A.state.tools[0].brush.density===50'), 'digit keys set density'); await key('0');
  for (const [k, id] of [['b', 'air'], ['v', 'brush'], ['c', 'water'], ['e', 'eraser'], ['k', 'kiltro'], ['n', 'pencil']]) { await key(k); if (!await ev(`return A.state.toolId==='${id}'`)) ok(false, `key ${k} selects ${id}`); }
  ok(true, 'tool keys follow the SAI setup');
  await key('x'); const swapped = await ev('return A.state.bg.join()'); ok(swapped === '0.1,0.3,0.8', 'X swaps colours');

  // Layers
  await ev('A.commands.addLayer()');
  await ev("A.state.toolId='marker'; Object.assign(A.state.tools.find(t=>t.id==='marker').brush,{size:80,blending:0}); A.state.fg=[1,.5,0]");
  await stroke(line(700, 200, 700, 500));
  ok(String((await px(700, 400)).slice(0, 3)) === '255,128,0', 'paints on the new layer');
  await ev("const l=document.querySelectorAll('.layer')[1]; l.click()");
  ok(await ev('return A.doc.activeId===A.doc.layers[0].id && A.doc.layers.length===2'), 'clicking a layer selects without reordering');
  await ev("document.querySelectorAll('.layer')[0].click(); const m=document.getElementById('mode'); m.value='multiply'; m.dispatchEvent(new Event('change'))");
  ok(await ev("return A.doc.active.mode==='multiply'"), 'blend mode menu');
  await shot('paint');
  await stroke(line(700, 400, 800, 400), { modifiers: 2 });
  ok(await px(700, 400) === null && await px(800, 400) !== null, 'Ctrl+drag moves the layer');
  await key('z', 2); ok(await px(700, 400) !== null, 'and one undo puts it back');
  await key('e', 2); ok(await ev('return A.doc.layers.length===1'), 'Ctrl+E merges');

  // View
  await key('h'); ok(await ev('return A.view.flip'), 'H mirrors the view'); await key('h');
  const z = await ev('return A.view.zoom'); await key('PageUp'); ok(await ev('return A.view.zoom') > z, 'Page Up zooms'); await key('0', 2);

  // Saving
  const before = await ev('await A.flush(); return [...A.doc.layers[0].raster.tiles.values()].reduce((s,t)=>{for(let i=0;i<t.length;i+=7)s=(s*31+t[i])%1e9;return s},0)');
  await open();
  ok(await ev('return [...A.doc.layers[0].raster.tiles.values()].reduce((s,t)=>{for(let i=0;i<t.length;i+=7)s=(s*31+t[i])%1e9;return s},0)') === before, 'the painting survives a reload exactly');

  // Shapes, textures, scatter: one row each, to look at
  await ev(`const {Stroke}=await import('/js/art/brush.js'); const {SCATTER_PRESETS}=await import('/js/art/presets.js'); const {ArtDocument}=await import('/js/art/document.js'); const {makeRandom}=await import('/js/art/shapes.js');
    A.commands.addLayer(); A.doc.fill([1,1,1]); A.view.fit(); const l=A.doc.active; A.doc.beginPixels(); const random=makeRandom(4);
    const go=(b,y,x0,x1,c,second)=>{const s=new Stroke(l.raster,{minSize:0,sizePressure:true,density:100,minDensity:0,densityPressure:false,edge:4,blending:0,dilution:0,persistence:0,...b},c,{random,second});for(let i=0;i<=50;i++){const t=i/50;A.doc.dirtyRect(s.to(x0+(x1-x0)*t,y+Math.sin(t*6.28)*25,.25+.75*Math.sin(t*3.14))||[0,0,1,1])}};
    const base=[{},{shape:{type:'bristle',amount:50}},{shape:{type:'flat',amount:50}},{shape:{type:'blot',id:'blots',amount:73}},{shape:{type:'blot',id:'blotsNoise',amount:90}},{shape:{type:'blot',id:'spread',amount:80}},{texture:{id:'paper',amount:80}},{texture:{id:'canvas',amount:80,scale:200}},{texture:{id:'strokes',amount:95}},{texture:{id:'clouds',amount:95}}];
    base.forEach((b,i)=>go({kind:'brush',size:90,...b},90+i*170,80,780,[.12,.25,.5]));
    SCATTER_PRESETS.slice(0,9).forEach((p,i)=>go({kind:'scatter',size:p.size,scatter:p.scatter},100+i*185,950,1700,[[.9,.35,.45],[.95,.6,.7],[.2,.5,.25],[.3,.55,.2],[.1,.1,.15],[.95,.7,.2],[.2,.6,.8],[.85,.3,.25],[.3,.3,.3]][i],[.98,.9,.75]));
    A.doc.endPixels(); A.state.toolId='scatter'; document.querySelector('[data-tool=scatter]').click(); A.view.render();`);
  await sleep(400); await shot('shapes');
  ok(await ev(`document.querySelector('.tile[title=Bubbles]').click(); return A.state.tools.find(t=>t.id==='scatter').brush.scatter.stamp==='bubble'`), 'scatter presets apply');
  { const S = "A.state.tools.find(t=>t.id==='scatter').brush.scatter"; const chip = (label, g) => `[...document.querySelectorAll('[aria-label="${label}: groups"] .chip')].find(c=>c.textContent==='${g}').click();`;
    await ev(chip('Starting points', 'Along a line')); ok(await ev("return !document.querySelector('.tile[title=Petals]') && !!document.querySelector('.tile[title=Footprints]')"), 'groups show only their own choices');
    await ev("document.querySelector('.tile[title=Footprints]').click()"); ok(await ev(`return ${S}.alternate===true && ${S}.stamp==='footprint'`), 'a line pattern applies'); await ev(chip('Starting points', 'All') + "document.querySelector('.tile[title=Petals]').click()");
    if (!await ev("return !!document.querySelector('[aria-label=\"Shape: groups\"]')")) await ev("document.querySelector('[data-section=scatter]').click()");
    await ev("const c=[...document.querySelectorAll('#params label')].find(l=>l.textContent.includes('Mix several')).querySelector('input'); c.click(); document.querySelector('.tile[title=Snowflake]').click(); document.querySelector('.tile[title=Heart]').click()"); ok(await ev(`return ${S}.stamp==='petal' && ${S}.also.join()==='snowflake,heart' && document.querySelectorAll('[aria-label=Shape] .tile[aria-pressed=true]').length===3`), 'several shapes can be mixed');
    await ev("document.querySelector('.tile[title=Petal]').click()"); ok(await ev(`return ${S}.stamp==='snowflake' && ${S}.also.join()==='heart'`), 'and taken out again'); await ev("[...document.querySelectorAll('#params label')].find(l=>l.textContent.includes('Mix several')).querySelector('input').click()"); ok(await ev(`return ${S}.also.length===0`), 'turning the mix off leaves one');
    // Images of the user's own: several at once, and the 8-bit BMP files other painting programs use
    await ev(`window.addFiles=async(make,names)=>{ const files=[]; for(const [i,n] of names.entries()) files.push(new File([await make(i)],n)); const d=new DataTransfer(); files.forEach(f=>d.items.add(f)); const inp=document.getElementById('assetFile'); inp.click=()=>{}; return ()=>{ inp.files=d.files; inp.dispatchEvent(new Event('change')); }; };
      window.makeBmp=(n,dark)=>{ const row=Math.ceil(n/4)*4; const b=new Uint8Array(1078+row*n); const v=new DataView(b.buffer); b[0]=66; b[1]=77; v.setUint32(2,b.length,true); v.setUint32(10,1078,true); v.setUint32(14,40,true); v.setInt32(18,n,true); v.setInt32(22,n,true); v.setUint16(26,1,true); v.setUint16(28,8,true); for(let i=0;i<256;i++) b.set([i,i,i,0],54+i*4); for(let y=0;y<n;y++) for(let x=0;x<n;x++) b[1078+y*row+x]=dark(x,y); return b; }`);
    await ev("document.querySelector('[data-tool=pencil]').click()"); await sleep(150); for (const id of ['texture', 'shape']) if (!await ev(`return document.querySelector('[data-section=${id}]').getAttribute('aria-expanded')==='true'`)) { await ev(`document.querySelector('[data-section=${id}]').click()`); await sleep(100); }
    const P = "A.state.tools.find(t=>t.id==='pencil').brush"; const add = async (tile, make, names) => { await ev(`const go=await addFiles(${make},${JSON.stringify(names)}); document.querySelector('${tile}').click(); go();`); await sleep(900); };
    await add('[aria-label=Texture] .tile.add', '(i)=>makeBmp(512,(x,y)=>((x>>4)+(y>>4)+i)&1?230:40)', ['Weave A.bmp', 'Weave B.bmp']); ok(await ev(`const {getTexture}=await import('/js/art/shapes.js'); const t=getTexture(${P}.texture.id); return t.length===512*512 && !!document.querySelector('.tile[title="Weave A"]') && !!document.querySelector('.tile[title="Weave B"]')`), 'two BMP textures are added at once, at full size');
    await add('.tile.add[title^="Add your own hairs"]', '()=>makeBmp(63,(x,y)=>y===31&&x%10===5?0:255)', ['My hairs.bmp']); ok(await ev(`const {getHairs}=await import('/js/art/shapes.js'); return ${P}.shape.type==='bristle' && getHairs(${P}.shape).list.length===18`), 'a dotted picture becomes a hair brush'); ok(await ev(`const box=document.getElementById('params').getBoundingClientRect(); const c=[...document.querySelectorAll('#params .tile canvas')].filter(n=>{const r=n.getBoundingClientRect(); return r.bottom>box.top&&r.top<box.bottom}); return c.length>10 && c.every(n=>n.getContext('2d').getImageData(0,0,n.width,n.height).data.some(v=>v))`), 'the pictures in view are drawn first'); await shot('panel-own');
    await ev("[...document.querySelectorAll('#params .ghost-btn')].forEach(b=>b.textContent.includes('hairs')&&b.click())"); ok(await ev(`return !${P}.shape.type && !document.querySelector('.tile[title="My hairs"]')`), 'and can be removed'); await ev("[...document.querySelectorAll('#params .ghost-btn')].forEach(b=>b.textContent.includes('Weave B')&&b.click()); document.querySelector('.tile[title=\"Weave A\"]').click(); [...document.querySelectorAll('#params .ghost-btn')].find(b=>b.textContent.includes('Weave A')).click(); document.getElementById('toolReset').click(); document.querySelector('[data-tool=scatter]').click()"); await sleep(150); await ev("document.querySelector('.tile[title=Bubbles]').click()"); }
  await ev(`document.getElementById('toolCopy').click()`);
  ok(await ev(`const t=A.state.tools.at(-1); t.brush.size=33; return t.custom && t.name==='My Scatter' && A.state.toolId===t.id && A.state.tools.find(t=>t.id==='scatter').brush.size!==33`), 'a copied tool has its own settings');
  await ev('A.commands.undo()'); await ev(`document.getElementById('toolDelete').click()`);

  }
  if (on('tools')) {
  // Selections, folders, masks, transform, text, symmetry, linework
  await fresh('Tools'); await key('m'); await drag([200, 200], [500, 500]);
  ok(await ev('return A.doc.selection?.bounds().join()') === '200,200,500,500', 'rectangle selection', await ev('return A.doc.selection?.bounds().join()'));
  await ev("A.run('fill')"); ok(await color(300, 300) === '255,0,0,255' && await color(600, 300) === null, 'fill stays inside it');
  await drag([600, 200], [700, 300], { modifiers: 8 }); ok(await ev('return A.doc.selection.bounds().join()') === '200,200,700,500', 'Shift adds to the selection');
  await key('i', 2); ok(await ev('return A.doc.selection.bounds().join()') === '199,199,701,501', 'Ctrl+I expands 1 px'); await key('d', 2); ok(await ev('return A.doc.selection===null'), 'Ctrl+D deselects');
  await key('w'); await click(...await at(300, 300)); ok(await ev('return A.doc.selection?.bounds().join()') === '200,200,500,500', 'magic wand'); await ev("A.run('deselect')");
  await key('a'); await drag([800, 100], [900, 100]); ok(await ev('const b=A.doc.selection?.bounds(); return !!b&&b[0]<800&&b[2]>900'), 'selection pen'); await ev("A.run('deselect')");
  await ev("A.run('transform')"); ok(await ev("return A.app.mode?.type==='transform' && !document.getElementById('modeBar').hidden"), 'Ctrl+T opens transform'); await drag([500, 500], [600, 600]); await shot('transform'); await key('Enter');
  ok(await color(580, 580) === '255,0,0,255' && await color(190, 190) === null, 'a corner handle scales'); await key('z', 2); ok(await color(580, 580) === null && await color(490, 490) === '255,0,0,255', 'one undo restores it');
  await ev("A.run('warp')"); await drag([500, 500], [620, 620]); await shot('warp'); await key('Enter'); ok(await color(560, 560) !== null && await color(210, 210) === '255,0,0,255', 'mesh warp bends a corner'); await key('z', 2);
  await ev("A.run('transform')"); await drag([350, 350], [450, 350]); await key('Escape'); ok(await color(210, 300) === '255,0,0,255', 'Esc cancels a transform');
  await tool('move'); await drag([350, 350], [400, 350]); ok(await color(220, 300) === null && await color(540, 300) === '255,0,0,255', 'move tool'); await key('z', 2);
  await ev("A.run('addMask'); A.state.fg=[0,0,0]; A.run('tool:marker'); A.state.tools.find(t=>t.id==='marker').brush.size=100"); await drag([300, 300], [400, 300]); ok(await color(350, 300) === null && await color(350, 450) === '255,0,0,255', 'black on the mask hides'); await shot('mask'); await ev("A.run('applyMask')");
  await ev("A.run('groupLayer')"); ok(await ev("return A.doc.active.kind==='folder' && document.querySelectorAll('.layer').length===2"), 'folder in the layer list'); await ev("A.doc.setProp(A.doc.activeId,{opacity:.5}); A.app.changed()"); ok(await color(350, 450) === '255,0,0,128', 'folder opacity');
  await tool('text'); await click(...await at(100, 600)); ok(await ev("return !!A.doc.active.text && !!A.doc.active.raster.bounds()"), 'text tool writes'); await ev("const a=document.getElementById('textContent'); a.value='Hola 花'; a.dispatchEvent(new Event('input')); a.blur()"); ok(await ev("return A.doc.active.name==='Hola 花'"), 'text stays editable');
  await ev("A.run('effects'); const c=document.querySelectorAll('#panelBody input[type=checkbox]'); c[0].click(); "); await sleep(100); ok(await ev('return !!A.doc.active.fx?.outline'), 'layer outline'); ok(await ev("return [...document.querySelectorAll('#panelBody select')].every(s=>s.value)"), 'effect menus show their value'); await shot('effects'); await key('Escape');
  await ev("A.doc.addLayer(); A.app.changed(); A.state.fg=[0,.4,1]"); await tool('shape'); await drag([700, 500], [900, 700]); ok(await color(800, 600) === '0,102,255,128', 'shape tool (inside a 50% folder)', await color(800, 600));
  await tool('gradient'); await drag([0, 0], [1000, 0]); ok((await color(990, 100)) !== (await color(10, 100)), 'gradient');
  await ev("A.run('filter:gaussian')"); await sleep(250); ok(await ev("return A.app.mode?.type==='filter'"), 'filter panel previews'); await shot('filter'); const pre = await ev('return A.doc.undoStack.length'); await key('Escape'); ok(await ev(`return A.app.mode===null && A.doc.undoStack.length===${pre}`), 'Esc cancels a filter');
  const zoomed = await ev('return A.view.zoom'); await key('PageUp'); ok(await ev('return A.view.zoom') > zoomed, 'shortcuts still work after a panel');

  await fresh('Symmetry'); await ev("A.run('symmetry')"); await tool('marker'); await ev("A.state.tools.find(t=>t.id==='marker').brush.size=30; A.state.fg=[0,0,1]"); await drag([200, 200], [300, 300]); ok(await color(250, 250) !== null && await color(750, 250) !== null, 'symmetry paints both sides'); await shot('symmetry'); await key('z', 2); ok(await color(750, 250) === null, 'as one undo step'); await ev("A.run('symmetry')");
  await ev("const {addRuler}=await import('/js/art/guides.js'); A.doc.changeRulers(g=>{addRuler(g,'line',1000,800); Object.assign(g.rulers.at(-1),{on:true,x:500,y:400,angle:0})}); A.app.changed()"); await drag([200, 400], [600, 460]); ok(await color(550, 400) !== null && await color(590, 458) === null, 'strokes follow the ruler'); await ev("A.doc.changeRulers(g=>{g.rulerId=0}); A.app.changed()");
  await tool('pencil'); await ev("Object.assign(A.state.tools[0].brush,{size:20,tilt:{size:100,density:0,angle:false}})"); const wide = async (t) => { await ev("A.run('clearLayer')"); await drag([100, 600], [500, 600], { tiltX: t }); return ev('const b=A.doc.active.raster.bounds(); return b[3]-b[1]'); }; const up = await wide(0); const low = await wide(60); ok(low > up * 1.6, 'pen tilt widens the brush', `${up} → ${low}`); await ev('delete A.state.tools[0].brush.tilt');

  // The cursor is the tip
  const tip = () => ev("const t=document.getElementById('ringTip'); return {m:t.getAttribute('transform').match(/-?[\\d.]+/g).map(Number), d:t.firstElementChild.getAttribute('d').length, on:document.getElementById('ring').style.display}");
  const hover = async (x, y, o) => { await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0, pointerType: 'pen', ...o }); await sleep(70); return tip(); };
  await tool('tilt'); await ev("A.state.tools.find(t=>t.id==='tilt').brush.size=120"); const flat0 = await hover(700, 500, { tiltX: 0 }); const flat1 = await hover(702, 500, { tiltX: 60 }); await shot('cursor-tilt'); const flat2 = await hover(702, 500, { tiltY: 60 });
  const len = (m, i) => Math.hypot(m[i], m[i + 1]); ok(Math.abs(len(flat0.m, 0) - len(flat0.m, 2)) < 0.5 && len(flat1.m, 2) < len(flat1.m, 0) * 0.5, 'the cursor flattens as the pen leans', [flat0.m, flat1.m].map((m) => len(m, 0).toFixed(0) + '×' + len(m, 2).toFixed(0)).join(' → '));
  ok(Math.abs(flat1.m[0]) > Math.abs(flat1.m[1]) * 5 && Math.abs(flat2.m[1]) > Math.abs(flat2.m[0]) * 5, 'and points where the pen points');
  await tool('scatter'); ok((await hover(705, 505)).d > 200, 'scatter shows its shape'); await shot('cursor-scatter'); await tool('water'); ok((await hover(720, 480)).d > 200, 'messy brushes show their edge'); await shot('cursor-water');
  // Color bars
  const barAt = async (name, t) => { const b = await ev(`const r=document.querySelector('.cbar[aria-label="${name}"] .cbar-track').getBoundingClientRect(); return [r.left+r.width*${t},r.top+5]`); await click(...b); };
  await barAt('Hue', 1 / 3); await barAt('Saturation', 0.995); await barAt('Brightness', 0.5); ok(await ev('const [h,s,v]=A.state.hsv; const [r,g,b]=A.state.fg; return Math.abs(h-120)<3 && s>.98 && Math.abs(v-.5)<.02 && g>.48 && r<.03 && b<.03'), 'HSV bars', await ev('return A.state.hsv.map(v=>v.toFixed(2)).join()'));
  await ev("document.querySelector('.pick-wheel').click(); document.querySelector('.pick-rgb').click()"); await sleep(80); await shot('picker'); ok(await ev("return !document.querySelector('.wheel').hidden && document.querySelectorAll('.cbar-row:not([hidden])').length===6"), 'wheel and RGB can be shown too'); await ev("document.querySelector('.pick-wheel').click(); document.querySelector('.pick-rgb').click()");
  // Effect pen and linework
  await fresh('Lines'); await ev("A.doc.fill([.5,.5,.5]); A.app.changed(); A.state.fg=[.5,.5,.5]; Object.assign(A.state.tools.find(t=>t.id==='effect').brush,{density:100,edge:4})"); await tool('effect'); await drag([100, 100], [500, 100]); ok(Math.abs(parseInt(await color(300, 100), 10) - 64) < 3, 'Effect Pen multiplies', await color(300, 100));
  await ev('A.state.fg=[1,0,0]'); await tool('linepen'); await drag([200, 300], [600, 300]); ok(await ev('return A.doc.active.lines?.length===1 && A.doc.active.lines[0].pts.length<6') && await color(400, 300) === '255,0,0,255', 'linework pen', await ev('return A.doc.active.lines?.[0].pts.length+" points"'));
  await tool('lineedit'); await drag([400, 300], [400, 450]); await shot('linework'); ok(await color(400, 450) === '255,0,0,255' && await color(400, 300) !== '255,0,0,255', 'dragging a line bends it'); await key('z', 2); ok(await color(400, 300) === '255,0,0,255', 'and undo straightens it');
  await ev("A.run('transform')"); await drag([400, 300], [400, 500]); await key('Enter'); ok(await ev('return Math.abs(A.doc.active.lines[0].pts[0][1]-500)<2') && await color(400, 500) === '255,0,0,255', 'transform keeps linework editable');
  await ev("A.state.opts.linepen.how='points'"); await tool('linepen'); for (const q of [[200, 600], [400, 700], [600, 600]]) await click(...await at(...q)); await key('Enter'); ok(await ev('return A.doc.active.lines.length===2 && A.doc.active.lines[1].pts.length===3'), 'curve point by point'); await ev("A.state.opts.linepen.how='free'"); await tool('pencil'); const kept = await ev('return A.doc.undoStack.length'); await drag([200, 200], [300, 200]); ok(await ev('return A.doc.undoStack.length') === kept, 'brushes leave linework alone');

  }
  if (on('panel')) {
  // Brush panel
  await fresh('Panel'); await tool('pencil'); const B = "A.state.tools.find(t=>t.id==='pencil').brush";
  const sl = (n) => `#params .sl[aria-label="${n}"]`; let q = await box(sl('Density')); await stroke(line(q[0] + 20, q[1], q[0] + q[2] / 2, q[1])); ok(Math.abs(await ev(`return ${B}.density`) - 50) <= 2, 'drag anywhere on a bar', await ev(`return ${B}.density`));
  await click(q[0] + q[2] - 14, q[1]); await ev("const i=document.querySelector('.sl-num input'); i.value='73'; i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))"); ok(await ev(`return ${B}.density===73`), 'click the number and type'); await key('ArrowRight'); ok(await ev(`return ${B}.density===74`), 'arrow keys');
  await ev(`document.querySelector('${sl('Density')} .sl-name').parentNode.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`); ok(await ev(`return ${B}.density===100`), 'double click brings back the original value');
  q = await box(sl('Size')); await stroke(line(q[0] + 10, q[1], q[0] + q[2] + 200, q[1])); ok(await ev(`return ${B}.size===1000`), 'the size bar reaches 1000'); await ev(`${B}.size=60`);
  await ev(`${B}.sizePressure=true; A.run('tool:pencil')`); const lows = () => ev("return [...document.querySelectorAll('.sl.small')].filter(x=>!x.hidden).length"); const n0 = await lows(); await ev("document.querySelector('.pen-btn').click()"); ok(await lows() === n0 - 1 && await ev(`return ${B}.sizePressure===false`), 'the pen button turns pressure off'); await ev("document.querySelector('.pen-btn').click()");
  await ev("document.querySelector('[data-section=texture]').click()"); await sleep(500); await shot('brush-panel'); await ev("document.querySelector('.tile[title=Canvas]').click()"); ok(await ev(`return ${B}.texture.id==='canvas' && !!document.querySelector('${sl('Intensity')}')`), 'textures are picked by picture'); await ev("document.querySelector('.tile[title=\"No texture\"]').click(); document.querySelector('[data-section=texture]').click()"); ok(await ev("return !document.querySelector('.tile') && document.querySelector('[data-section=texture] small').textContent==='None'"), 'a closed section says what it is set to');
  await stroke(line(700, 400, 700, 460), { modifiers: 3 }); ok(await ev(`return ${B}.density===70 && ${B}.size===60 && document.getElementById('hud').hidden`), 'Ctrl+Alt+drag down lowers density', await ev(`return ${B}.density`)); await ev(`${B}.density=100`);
  await ev("A.doc.settle()"); const steps = await ev('return A.doc.undoStack.length'); q = await box('.art-right .sl'); await stroke(line(q[0] + q[2] - 60, q[1], q[0] + q[2] / 4, q[1])); ok(await ev('return A.doc.undoStack.length') === steps + 1 && Math.abs(await ev('return A.doc.active.opacity') - 0.25) < 0.03, 'dragging layer opacity is one undo step'); await key('z', 2);
  await tool('water'); await sleep(200); await shot('panel-water'); await tool('scatter'); await sleep(900); await shot('panel-scatter');
  await ev("document.getElementById('theme').click()"); await sleep(200); await shot('panel-light'); await ev("document.getElementById('theme').click()");
  await ev("A.state.fg=[1,0,0]; document.querySelector('.pick-mixer').click(); document.querySelector('.pick-swatches').click(); document.querySelector('.mix-end').click()"); q = await box('.mix-bar'); await click(q[0] + q[2] / 2, q[1]); ok(await ev("return A.state.fg[0]>.95 && Math.abs(A.state.fg[1]-.5)<.03"), 'the mixer gives the color in between'); await ev("document.querySelector('.keep').click(); A.state.fg=[0,0,0]; document.querySelector('.kept button').click()"); ok(await ev('return A.state.fg[0]>.95 && A.state.swatches.length===1'), 'swatches keep a color'); await shot('mixer'); await ev("document.querySelector('.pick-mixer').click(); document.querySelector('.pick-swatches').click()");
  ok(await ev("const p=performance.now(); const b=document.querySelector('#params .sl'); for(let i=0;i<200;i++) b.dispatchEvent(new KeyboardEvent('keydown',{key:i%2?'ArrowLeft':'ArrowRight',bubbles:true,cancelable:true})); return (performance.now()-p)/200") < 2, 'moving a bar is cheap');
  // Cutting and joining lines
  await ev("A.state.fg=[1,0,0]"); await tool('linepen'); await drag([200, 300], [600, 300]); await tool('lineedit'); await ev("A.state.opts.lineedit.how='cut'"); await click(...await at(400, 300)); ok(await ev('return A.doc.active.lines.length===2'), 'cut a line'); await ev("A.state.opts.lineedit.how='join'"); await drag([200, 300], [600, 300]); ok(await ev('return A.doc.active.lines.length===1'), 'join two ends', await ev('return A.doc.active.lines.length')); await ev("A.state.opts.lineedit.how='points'");

  }
  if (on('retouch')) {
  let q;
  // Retouch, adjustment layers, crop, straight lines, history, windows
  await fresh('Retouch'); await ev("A.doc.fill([.5,.5,.5]); A.app.changed(); A.state.fg=[1,0,0]"); await tool('marker'); await ev("Object.assign(A.state.tools.find(t=>t.id==='marker').brush,{size:60,blending:0})"); await drag([200, 200], [230, 200]);
  await tool('clone'); const u0 = await ev('return A.doc.undoStack.length'); await click(...await at(600, 400)); ok(await ev('return A.doc.undoStack.length') === u0, 'clone asks for a source first'); await click(...await at(215, 200), { modifiers: 1 }); await drag([600, 400], [610, 400]); ok(String(await color(603, 400)).startsWith('255,0,0'), 'Alt + click sets the source and clone copies it', await color(603, 400)); await shot('clone');
  await ev('A.state.cloneFrom=null'); await tool('heal'); await ev("A.state.tools.find(t=>t.id==='heal').brush.size=130"); await drag([600, 400], [612, 400]); const healed = (await color(603, 400)).split(',').map(Number); ok(healed.slice(0, 3).every((v) => Math.abs(v - 128) < 4), 'heal erases it', healed.join());
  await tool('dodge'); await drag([700, 200], [800, 200]); ok(parseInt(await color(750, 200), 10) > 135, 'dodge lightens', await color(750, 200));
  await ev("A.run('addAdjust')"); await sleep(80); await shot('adjust-list'); await ev("document.querySelector('[data-adjust=invert]').click()"); ok(await color(100, 700) === '127,127,127,255' || await color(100, 700) === '128,128,128,255', 'adjustment layer'); await ev("A.run('addAdjust'); document.querySelector('[data-adjust=curves]').click()"); await sleep(120); await shot('adjustment'); ok(await ev("return A.doc.active.adjust?.id==='curves' && A.doc.onMask && !!document.querySelector('.curve')"), 'its settings open and its mask is ready to paint'); await key('Escape');
  await ev("A.run('mergeDown'); A.run('mergeDown')"); await ev("A.doc.activeId=A.doc.layers[0].id; A.app.refresh(); A.run('lockPaint')"); const u1 = await ev('return A.doc.undoStack.length'); await tool('pencil'); await drag([100, 100], [150, 100]); ok(await ev('return A.doc.undoStack.length') === u1, 'lock painting'); await ev("A.run('lockPaint'); A.run('lockMove')"); await drag([100, 100], [150, 100], { modifiers: 2 }); ok(await ev('return A.doc.undoStack.length') === u1 + 2, 'lock moving'); await ev("A.run('lockMove')");
  await ev("A.run('filter:levels')"); await sleep(200); await shot('levels'); ok(await ev("return !!document.querySelector('.histogram')"), 'levels show the histogram'); await key('Escape');
  await ev("A.run('history')"); await sleep(60); await shot('history'); const rows = await ev("return document.querySelectorAll('.history button').length"); await ev("document.querySelectorAll('.history button')[1].click()"); ok(await ev('return A.doc.undoStack.length===1') && await ev("return document.querySelectorAll('.history button').length") === rows, 'history goes back to any step', `${rows} rows`); await ev("[...document.querySelectorAll('.history button')].at(-1).click()"); ok(await ev('return A.doc.redoStack.length===0'), 'and forward again'); await key('Escape');
  await fresh('Crop'); await ev("A.doc.fill([1,1,1]); A.app.changed(); A.state.fg=[1,0,0]"); await tool('marker'); await drag([300, 300], [500, 300]); await tool('crop'); await drag([200, 200], [700, 600]); await sleep(60); await shot('crop'); await key('Enter'); ok(await ev('return A.doc.width===500 && A.doc.height===400') && String(await color(200, 100)).startsWith('255,0,0'), 'crop keeps the picture in place', await ev('return A.doc.width+"×"+A.doc.height')); await key('z', 2); ok(await ev('return A.doc.width===1000'), 'one undo brings it back');
  await tool('crop'); await click(...await at(500, 400)); await ev("const i=document.querySelector('#modeBar .sl'); i.focus(); for(let k=0;k<10;k++) i.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',shiftKey:true,bubbles:true,cancelable:true}))"); await sleep(60); await shot('straighten'); await key('Enter'); ok(await ev('return A.doc.width===1000') && await color(1, 1) === null && String(await color(500, 400)).startsWith('255,255,255'), 'straighten turns the picture', await ev('return A.app.mode===null')); await key('z', 2);
  await ev("A.run('straight'); A.state.fg=[0,0,1]"); await tool('marker'); const [sx, sy] = await at(200, 600); const [ex, ey] = await at(800, 600); await stroke([[sx, sy], [(sx + ex) / 2, sy - 90], [ex, ey]]); ok(String(await color(500, 600)).startsWith('0,0,255') && String(await color(500, 480)).startsWith('255,255,255'), 'straight line mode ignores the wobble'); await ev("A.run('straight')");
  await ev("A.state.opts.gradient.adjust=true; A.state.opts.gradient.smooth=true"); await tool('gradient'); await drag([200, 400], [600, 400]); ok(await ev('return !!A.app.mode'), 'a gradient can wait to be applied'); await drag([600, 400], [900, 400]); await shot('gradient'); await key('Enter'); ok(await color(700, 100) !== await color(880, 100), 'and its ends can be moved first'); await ev("A.state.opts.gradient.adjust=false; A.state.opts.gradient.smooth=false"); await key('z', 2);
  await tool('dropper'); await click(...await at(500, 600)); ok(await ev('return A.state.fg.map(v=>Math.round(v)).join()') === '0,0,1', 'eyedropper'); await tool('zoom'); const z0 = await ev('return A.view.zoom'); await click(700, 500); ok(await ev('return A.view.zoom') > z0, 'zoom tool'); await ev("A.state.opts.zoom.how='box'"); await drag([400, 400], [500, 450]); ok(await ev('return A.view.zoom') > z0 * 2, 'zoom to a box'); await ev("A.state.opts.zoom.how='smooth'; A.run('fit')");
  await tool('turn'); await stroke([[1000, 500], [950, 700]]); ok(Math.abs(await ev('return A.view.angle')) > 5, 'rotate tool'); await ev("A.run('fit'); A.run('selectAll'); A.run('featherBy')"); await key('Escape'); await ev("A.run('deselect')");
  await tool('text'); await click(...await at(500, 100)); await ev("const a=document.getElementById('textContent'); a.value='縦書き\\nABC'; a.dispatchEvent(new Event('input')); a.blur(); [...document.querySelectorAll('#params .check')].find(c=>c.textContent.includes('Vertical')).querySelector('input').click()"); ok(await ev('const b=A.doc.active.raster.bounds(); return b[3]-b[1]>(b[2]-b[0])*1.2'), 'vertical text', await ev('return A.doc.active.raster.bounds().join()')); await shot('vertical');
  await ev("A.run('paper')"); await ev("A.app.doc.guides.back={type:'checker'}; A.app.draw()"); await sleep(80); await key('Escape'); await ev("A.run('clearLayer')");
  await ev("A.run('reference'); A.run('scratch')"); await sleep(120); await tool('marker'); await ev('A.state.fg=[1,0,1]'); q = await box('#padWin canvas'); await stroke(line(q[0] + 60, q[1], q[0] + 200, q[1])); ok(await ev("const d=document.querySelector('#padWin canvas').getContext('2d').getImageData(200,210,1,1).data; return d[0]>200&&d[1]<60&&d[3]>200"), 'scratch pad paints'); await ev('A.state.fg=[0,0,0]'); await click(q[0] + 120, q[1], { modifiers: 1 }); ok(await ev('return A.state.fg[0]>.9 && A.state.fg[1]<.2'), 'and gives its colors back');
  await ev("const c=document.createElement('canvas'); c.width=300; c.height=200; const g=c.getContext('2d'); g.fillStyle='#22c55e'; g.fillRect(0,0,300,200); g.fillStyle='#f59e0b'; g.beginPath(); g.arc(150,100,60,0,7); g.fill(); const b=await new Promise(r=>c.toBlob(r)); const dt=new DataTransfer(); dt.items.add(new File([b],'r.png',{type:'image/png'})); document.getElementById('refWin').dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}))"); await sleep(300); await shot('windows'); q = await box('#refWin canvas'); await click(q[0] + q[2] / 2, q[1]); ok(await ev("return A.state.fg.map(v=>Math.round(v*255)).join()") === '245,158,11', 'reference picture gives its colors'); await ev("A.run('reference'); A.run('scratch')");
  // Erase to the crossings
  await fresh('Trim'); await tool('linepen'); await drag([100, 400], [900, 400]); await drag([300, 200], [300, 600]); await drag([700, 200], [700, 600]); await tool('lineedit'); await ev("A.state.opts.lineedit.how='trim'"); await click(...await at(500, 400)); ok(await ev('return A.doc.active.lines.length===4') && await color(500, 400) === null && await color(200, 400) !== null && await color(800, 400) !== null, 'linework erases up to the crossings'); await ev("A.state.opts.lineedit.how='points'");

  }
  if (on('photo')) {
  // Torn pieces, tabs, shortcuts, collage board
  await fresh('One'); await fresh('Two'); await fresh('Photo'); await ev("A.doc.fill([.2,.6,.3]); A.app.changed()"); await tool('tear'); const c0 = await at(500, 400); const circle = Array.from({ length: 40 }, (_, i) => [c0[0] + Math.cos(i / 6.2) * 90, c0[1] + Math.sin(i / 6.2) * 90]); await stroke(circle); await sleep(200);
  ok(await ev("const l=A.doc.active; return l.name==='Torn piece' && A.doc.get(l.parent)?.collage===true"), 'torn cut makes a collage piece'); await stroke(circle.map(([x, y]) => [x + 60, y])); const order = await ev('return A.doc.children(A.doc.active.parent).map(l=>l.id)');
  await tool('arrange'); await drag([200, 200], [240, 200]); ok(await color(5, 5) === '51,153,76,255', 'Arrange leaves the background alone', await color(5, 5)); await drag([430, 400], [390, 300]); ok(await ev(`return A.doc.children(A.doc.active.parent).at(-1).id===${order[0]}`), 'Arrange raises the piece you grab'); await shot('collage'); await ev("document.getElementById('theme').click()"); await sleep(150); await shot('light'); await ev("document.getElementById('theme').click()");
  const top = await ev('return A.doc.layers.map(l=>l.id).join()'); await tool('move'); await ev("document.querySelectorAll('.layer')[2].click()"); ok(await ev('return A.doc.layers.map(l=>l.id).join()') === top, 'choosing a layer in the list never reorders');

  ok(await ev("return document.querySelectorAll('.tab').length") >= 4, 'several tabs'); const cur = await ev('return A.app.tab.name'); await ev("A.run('prevTab')"); ok(await ev('return A.app.tab.name') !== cur, 'switching tabs');
  await ev("const k=await import('/js/art/keys.js'); k.assign('tool:pencil','q')"); await key('b'); await key('q'); ok(await ev("return A.state.toolId==='pencil'"), 'a new shortcut works'); await ev("const k=await import('/js/art/keys.js'); k.resetKeys()"); await key('b'); await key('q'); ok(await ev("return A.state.toolId==='air'"), 'and can be reset');
  await ev("A.run('shortcuts')"); await sleep(200); await shot('shortcuts'); ok(await ev("const k=document.getElementById('keysList'); return k.scrollWidth<=k.clientWidth"), 'shortcut list only scrolls down'); ok(await ev("return document.querySelectorAll('.key-row').length>120"), 'shortcut list', await ev("return document.querySelectorAll('.key-row').length")); await ev("document.getElementById('keysDialog').close(); A.run('palette')"); await sleep(100); await shot('palette'); await ev("document.getElementById('paletteDialog').close()");
  await ev("document.querySelectorAll('.menu-btn')[3].click()"); await sleep(80); await shot('menu'); await ev("document.querySelectorAll('.menu-btn')[3].click()");
  const names = await ev("await A.flush(); return A.app.tabs.map(t=>t.name+t.doc.layers.length).join()"); await open(); ok(await ev("return A.app.tabs.map(t=>t.name+t.doc.layers.length).join()") === names, 'all tabs survive a reload', names);
  await ev("A.run('collageBoard')"); await sleep(1500); ok(await ev("const d=document.querySelector('.board-frame').contentDocument; return !!d.getElementById('btnSendToPaint')"), 'collage board opens as a tab'); await shot('board');
  await ev("const c=document.createElement('canvas');c.width=c.height=80;const g=c.getContext('2d');g.fillRect(0,0,80,80); const w=document.querySelector('.board-frame').contentWindow; const s=(await w.eval(\"import('./js/state.js')\")).state; const im=await w.createImageBitmap(c); for(let i=0;i<2;i++) s.layers.push({id:900+i,name:'Piece '+i,img:im,w:80,h:80,x:300+i*60,y:300,scale:2,rotation:.3,opacity:1,locked:false,isReference:false,groupId:null}); w.document.getElementById('btnSendToPaint').click()"); await sleep(700);
  ok(await ev("return !A.app.tab.board && A.doc.layers.filter(l=>l.name.startsWith('Piece')).length===2 && A.doc.layers.some(l=>l.collage)"), 'its cutouts arrive as layers');
  }
  if (on('extras')) {
  // Rulers in the layer list
  await fresh('Rulers'); await ev("A.run('addRuler')"); await ev("A.doc.changeRulers(g=>{}); A.run('addRuler')"); await sleep(80);
  const rulers = () => ev("const g=A.doc.guides; return [g.rulers.length, document.querySelectorAll('.ruler-row').length, g.rulerId, g.rulers[0]?.id]");
  let r = await rulers(); ok(r[0] === 2 && r[1] === 2 && r[2] !== r[3], 'two rulers in the layer list', r.join()); await shot('rulers');
  await click(...(await ev(`const q=document.querySelector('[data-ruler="${r[3]}"] .layer-text').getBoundingClientRect(); return [q.left+20,q.top+q.height/2]`))); r = await rulers(); ok(r[2] === r[3], 'a click uses the other one');
  await ev("A.run('undo')"); r = await rulers(); ok(r[2] !== r[3], 'and can be undone'); await key('Escape');
  // Text on a curve
  await fresh('Curve'); await tool('text'); await click(...await at(500, 300)); await ev("const a=document.getElementById('textContent'); a.value='Text on a curve'; a.dispatchEvent(new Event('input'))"); await sleep(60);
  const follow = (v) => ev(`const n=document.querySelector('[aria-label="Follows"] [data-v="${v}"]'); if(n) n.click(); else { const s=[...document.querySelectorAll('select')].find(x=>[...x.options].some(o=>o.value==='drawn')); s.value='${v}'; s.dispatchEvent(new Event('change',{bubbles:true})); }`);
  const tall = () => ev('const b=A.doc.active.raster.bounds(); return b[3]-b[1]'); const flat = await tall(); await follow('arc'); await sleep(60); const arc = await tall(); ok(arc > flat * 1.2, 'text bends into an arc', flat + ' → ' + arc + ' px tall'); await shot('text-arc');
  await follow('drawn'); await stroke([[0, 0], [60, 40], [130, 70], [210, 80], [290, 60], [360, 20], [430, -30]].map(([x, y]) => [600 + x, 500 + y])); await sleep(60); ok(await ev("return A.doc.active.text.path?.type==='drawn' && A.doc.active.text.path.pts.length>4 && !!A.doc.active.raster.bounds()"), 'text follows a line drawn by hand'); await shot('text-line');
  const b0 = await ev('return A.doc.active.raster.bounds()'); const p0 = await ev('return A.doc.active.text.path.pts[0]'); await tool('move'); await drag([500, 400], [540, 430]); const b1 = await ev('return A.doc.active.raster.bounds()'); const p1 = await ev('return A.doc.active.text.path?.pts[0]'); ok(Math.abs(b1[0] - b0[0] - 40) < 3 && Math.abs(p1[0] - p0[0] - 40) < 3, 'moving it takes the line along', [b0, b1].join(' → '));
  // Brush options
  await tool('pencil'); await ev("document.querySelector('[data-section=build]').click()"); await sleep(60); ok(await ev("return !!document.querySelector('.sl[aria-label=\"Build up faster\"]')"), 'build-up options'); await tool('smudge'); await sleep(60); ok(await ev("return !!document.querySelector('.sl[aria-label=\"Add my color\"]')"), 'smudge can add color');
  // Painting in the second view
  await fresh('View'); await tool('marker'); await ev("A.run('second')"); await sleep(200); const v = await box('#viewWin canvas'); const steps = await ev('return A.doc.undoStack.length'); await stroke(line(v[0] + v[2] * 0.4, v[1], v[0] + v[2] * 0.6, v[1])); ok(await color(500, 400) === '255,0,0,255' && await ev('return A.doc.undoStack.length') === steps + 1, 'painting in the second view', await color(500, 400)); await shot('second-paint'); await ev("A.run('second')");
  // 16-bit PSD
  ok(await ev("delete window.showSaveFilePicker; const was=URL.createObjectURL; let b=null; URL.createObjectURL=(x)=>{b=x; return was.call(URL,x)}; await A.run('savePsd16'); for(let i=0;i<40&&!b;i++) await new Promise(r=>setTimeout(r,50)); URL.createObjectURL=was; const h=new DataView(await b.slice(0,26).arrayBuffer()); return h.getUint16(22)") === 16, 'saves a 16-bit PSD');
  // Timelapse
  await fresh('Film'); await tool('marker'); await ev("A.app.download=()=>{}; A.run('timelapse'); document.querySelector('#panelBody input[type=checkbox]').click()"); for (let i = 0; i < 3; i++) { await drag([150, 200 + i * 150], [350, 200 + i * 150]); await sleep(900); }
  const film = await ev('return A.app.tab.film.n'); ok(film >= 3, 'the timelapse takes pictures', film); await ev("const s=document.querySelector('.sl[aria-label=\"Video length\"]'); s.focus(); for(let i=0;i<30;i++) s.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}))");
  await ev("[...document.querySelectorAll('#panelBody button')].find(x=>x.textContent==='Save video').click()"); let video = null; for (let i = 0; i < 60 && !video; i++) { await sleep(250); video = await ev('return A.app.lastVideo||null'); } ok(video?.size > 1000, 'and becomes a video', JSON.stringify(video)); await shot('timelapse'); await key('Escape');
  // The stabilizer steadies the lasso
  await fresh('Lasso'); const shaky = async (level) => { await ev(`A.state.stabilizer=${level}`); await tool('lasso'); const [cx, cy] = await at(500, 400); await stroke(Array.from({ length: 121 }, (_, i) => { const r = 140 + (i % 2 ? 7 : -7); return [cx + Math.cos(i / 120 * 6.283) * r, cy + Math.sin(i / 120 * 6.283) * r]; })); const b = await ev('return A.doc.selection?.bounds()||null'); await key('d', 2); return b && b[2] - b[0]; }; const rough = await shaky(0); const calm = await shaky(5); ok(calm && calm < rough - 3, 'the stabilizer steadies the lasso', rough + ' → ' + calm + ' px wide');
  // One undo for whichever tab is in front
  await ev("A.run('collageBoard')"); await sleep(1500); const board = (code) => ev(`const w=document.querySelector('.board-frame').contentWindow; return await w.eval(${JSON.stringify(`(async()=>{${code}})()`)})`);
  const pieces = () => board("return (await import('./js/state.js')).state.layers.length"); const had = await pieces(); await board("const c=document.createElement('canvas');c.width=c.height=90;c.getContext('2d').fillRect(0,0,90,90);const blob=await new Promise(r=>c.toBlob(r));const a=await (await import('./js/assets.js')).registerBlob(blob);(await import('./js/board.js')).addLayerFromAsset(a.id,{name:'Piece',kind:'scrap'})"); await sleep(100);
  ok(await pieces() === had + 1 && !await ev("return document.getElementById('undo').disabled"), 'the undo button knows about the board'); await ev("document.getElementById('undo').click()"); await sleep(150); ok(await pieces() === had, 'and undoes there'); await ev("document.getElementById('redo').click()"); await sleep(150); ok(await pieces() === had + 1, 'redo too'); await shot('board-undo');
  // One pen tap in the board, right after a stroke, counts once
  const spot = await ev("const f=document.querySelector('.board-frame'); const o=f.getBoundingClientRect(); const c=f.contentDocument.getElementById('chkAutoCopy'); const r=(c.closest('label')||c).getBoundingClientRect(); return [o.left+r.right-20,o.top+r.top+r.height/2]"); const auto = () => board("return document.getElementById('chkAutoCopy').checked"); const was = await auto(); await stroke(line(300, 400, 500, 500)); await click(...spot); ok(await auto() === !was, 'one tap in the board counts once');
  }
  if (on('speed')) {
  await fresh('Speed'); await ev('A.app.openTab({name:"Big",width:1800,height:1800})'); await sleep(200);

  // Speed: real strokes through the whole engine, per tool
  const speed = await ev(`
    A.run('tool:liquify'); await new Promise(r=>setTimeout(r,500));
    const {Stroke,ModeStroke}=await import('/js/art/brush.js'); const {Liquify}=await import('/js/art/liquify.js'); const {Retouch,isRetouch}=await import('/js/art/retouch.js'); const out={}; A.doc.fill([.6,.5,.4]);
    for(const t of A.state.tools){ if(t.brush.kind==='scatter'){ document.querySelector('[data-tool="'+t.id+'"]').click(); await new Promise(r=>setTimeout(r,30)); } const l=A.doc.active; A.doc.beginPixels(); const s=t.brush.kind==='liquify'?new Liquify(l.raster,t.brush):isRetouch(t.brush)?new Retouch(l.raster,t.brush,{doc:A.doc,offset:[200,40]}):t.brush.mode?new ModeStroke(l.raster,t.brush,[.2,.4,.6]):new Stroke(l.raster,t.brush,[.2,.4,.6]); let worst=0,total=0,n=0;
      for(let i=0;i<=60;i++){const a=i/60*6.28; const t0=performance.now(); const b=s.to(900+Math.cos(a)*400,900+Math.sin(a)*400,1); if(b)A.doc.dirtyRect(b); A.view.render(); const d=performance.now()-t0; if(i){worst=Math.max(worst,d);total+=d;n++}}
      A.doc.cancelPixels(); out[t.name+' '+t.brush.size]=[+(total/n).toFixed(1),+worst.toFixed(1)]; }
    const p=performance.now(); A.doc.addLayer({adjust:{id:'curves',values:{points:[[0,0],[.5,.6],[1,1]]}}}); A.view.render(); out['whole canvas with a Curves layer']=[Math.round(performance.now()-p)]; return out`);
  console.log('  ms per frame at 2500 px/s, engine + screen [average, worst]:', JSON.stringify(speed));
  }
  if (on('ui')) {
    if (PART === 'all') await open();
    const mid = async (sel) => { const [x, y, w] = await box(sel); return [x + w / 2, y]; }; const tap = async (sel) => click(...await mid(sel)); const code = (k) => (/^[a-z]$/.test(k) ? `Key${k.toUpperCase()}` : k);
    const hold = async (k, on) => { await cdp('Input.dispatchKeyEvent', { type: on ? 'rawKeyDown' : 'keyUp', key: k, code: code(k), windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0) }); await sleep(30); }; const P = "A.state.tools.find(t=>t.id==='pencil').brush";
    await fresh('Pen'); await tool('pencil'); await ev(`${P}.size=30; A.state.fg=[1,0,0]; A.state.bg=[0,0,1]; A.app.draw()`);
    // One tap is enough, and counts once
    for (let i = 0; i < 3; i++) { const was = await ev('return A.state.fg.join()'); await stroke(line(...await at(300, 300 + i * 60), ...await at(600, 300 + i * 60), 1, 1, 6)); await tap('#bg'); if (await ev('return A.state.fg.join()') === was) ok(false, `one tap on the second color after a stroke, time ${i + 1}`); } ok(true, 'one tap on the second color after a stroke');
    await tap('[data-tool=air]'); ok(await ev("return A.state.toolId==='air'"), 'one tap on a tool'); const lock = await ev('return !!A.doc.active.lockAlpha'); await tap('[data-card=layers] .check'); ok(await ev('return !!A.doc.active.lockAlpha') !== lock, 'one tap on a switch'); await tap('[data-card=layers] .check');
    const filled = await ev('return !!A.doc.active.raster.bounds()'); await tap('.layer-tools [data-cmd=clearLayer]'); ok(filled && await ev('return !A.doc.active.raster.bounds()'), 'the clear button empties the layer'); await key('z', 2); ok(await ev('return !!A.doc.active.raster.bounds()'), 'and can be undone');
    // Dragging scrolls
    await tool('pencil'); await ev("document.querySelector('[data-card=tools] .card-body').scrollTop=0"); const [tx, ty] = await mid('[data-tool=smudge]'); await stroke(line(tx, ty, tx, ty - 170)); await sleep(500); ok(await ev("return document.querySelector('[data-card=tools] .card-body').scrollTop") > 60 && await ev("return A.state.toolId==='pencil'"), 'dragging the tools scrolls them and picks none', await ev("return Math.round(document.querySelector('[data-card=tools] .card-body').scrollTop)")); await ev("document.querySelector('[data-card=tools] .card-body').scrollTop=0");
    await tool('scatter'); await sleep(600); const size0 = await ev("return A.state.tools.find(t=>t.id==='scatter').brush.size"); await ev("document.getElementById('params').scrollTop=0"); const [bx, by] = await mid('#params .sl[aria-label="Size"]'); await stroke(line(bx, by, bx + 3, by - 140)); await sleep(400); ok(await ev("return document.getElementById('params').scrollTop") > 40 && await ev("return A.state.tools.find(t=>t.id==='scatter').brush.size") === size0, 'dragging up from a slider scrolls and leaves its value'); await shot('ui-scroll');
    // Held keys
    await tool('pencil'); await ev(`${P}.size=60`); const n0 = await ev('return A.doc.undoStack.length'); await hold('d', true); const [hx, hy] = await at(500, 400); await pen('Pressed', hx, hy); for (let i = 1; i <= 10; i++) await pen('Moved', hx + i * 5, hy); await sleep(60); await shot('ui-hold-size'); const live = await ev(`return ${P}.size`); await pen('Released', hx + 50, hy, 0); await hold('d', false); ok(live > 100 && await ev('return A.doc.undoStack.length') === n0, 'hold D and drag resizes the brush', `60 → ${live}`);
    await ev(`${P}.size=30`); await hold('e', true); await drag([400, 300], [500, 300]); await hold('e', false); ok(await ev("return A.state.toolId==='pencil'") && parseInt((await color(450, 300)).split(',')[3], 10) < 250, 'holding the eraser key erases and comes back', await color(450, 300)); await key('e'); ok(await ev("return A.state.toolId==='eraser'"), 'a short press stays on the eraser'); await tool('pencil');
    // Layers and tabs by dragging, rename with a double tap
    await ev("A.commands.addLayer(); A.commands.addLayer()"); await sleep(80); const ids = await ev('return A.doc.layers.map(l=>l.id)'); const from = await mid('.layer:nth-child(1) canvas'); const last = await box('.layer:nth-child(3)'); await stroke(line(...from, from[0], last[1] + last[3] * 0.3)); ok(await ev('return A.doc.layers.map(l=>l.id).join()') === [ids[2], ids[0], ids[1]].join(), 'a layer moves by dragging its picture'); await key('z', 2); ok(await ev('return A.doc.layers.map(l=>l.id).join()') === ids.join(), 'as one undo step');
    const [nx, ny] = await box('.layer:nth-child(1)'); await click(nx + 95, ny - 6); await click(nx + 95, ny - 6); ok(await ev("return !!document.querySelector('.layer input')"), 'double tap renames'); await key('Escape'); await ev('document.activeElement.blur()');
    await fresh('Second'); const order = await ev('return A.app.tabs.map(t=>t.name)'); await stroke(line(...await mid('.tab:nth-child(3)'), ...await mid('.tab:nth-child(1)'))); ok(await ev('return A.app.tabs[0].name') === order[2], 'tabs move by dragging', await ev('return A.app.tabs.map(t=>t.name).join()'));
    // Panels
    const w0 = await ev("return document.querySelector('[data-col=l2]').offsetWidth"); const e0 = await mid('[data-col=l2] .col-edge'); await stroke(line(...e0, e0[0] + 90, e0[1])); ok(Math.abs(await ev("return document.querySelector('[data-col=l2]').offsetWidth") - w0 - 90) < 4, 'a column gets wider by its edge'); await shot('ui-wide');
    const h0 = await mid('[data-card=brush] .card-head b'); const r1 = await box('[data-col=r1]'); await stroke(line(...h0, r1[0] + r1[2] / 2, 90)); const where = () => ev("return document.querySelector('[data-card=brush]').closest('.col').dataset.col"); ok(await where() === 'r1', 'a panel moves by its title', await where()); ok(await ev("return document.getElementById('params').clientHeight") > 120, 'and keeps room for its settings', await ev("return document.getElementById('params').clientHeight+' px'")); await shot('ui-moved'); await tap('[data-card=navigator] .card-fold'); ok(await ev("return document.querySelector('[data-card=navigator]').classList.contains('shut')"), 'and folds');
    await ev('await A.flush()'); await open(); ok(await where() === 'r1' && await ev("return document.querySelector('[data-card=navigator]').classList.contains('shut')"), 'the arrangement survives a reload'); await ev("A.run('resetPanels')"); ok(await where() === 'l2', 'and can be reset'); await ev("A.run('swapSides')"); await sleep(100); await shot('ui-lefty'); ok(await ev("return document.querySelector('[data-card=tools]').closest('.dock').id==='right'"), 'left-handed arrangement'); await ev("A.run('resetPanels')");
    // Several lines at once
    await fresh('Many'); await tool('linepen'); await drag([200, 200], [400, 200]); await drag([200, 300], [400, 300]); await tool('lineedit'); await ev("A.state.opts.lineedit.how='line'"); await drag([150, 150], [450, 350]); await drag([300, 200], [300, 400]); await shot('ui-lines'); ok(await color(300, 400) === '255,0,0,255' && await color(300, 500) === '255,0,0,255' && await color(300, 200) === null, 'several lines move together'); await tap('.layer-tools [data-cmd=clearLayer]'); ok(await ev('return A.doc.active.lines.length===0'), 'and are deleted together'); await ev("A.state.opts.lineedit.how='points'");
    // Photo and canvas extras
    await fresh('Extras'); await ev("A.doc.fill([.8,.1,.1]); A.app.changed(); const b=A.state.tools.find(t=>t.id==='dodge').brush; Object.assign(b,{tone:'redeye',amount:100,size:80,density:100,densityPressure:false})"); await tool('dodge'); await drag([300, 300], [340, 300]); ok(parseInt(await color(320, 300), 10) < 90, 'red eye turns dark', await color(320, 300)); await ev("Object.assign(A.state.tools.find(t=>t.id==='dodge').brush,{tone:'dodge',amount:40})");
    await ev("A.state.fg=[0,1,0]"); await key('m'); await drag([500, 400], [700, 600]); await ev("A.run('selectionToLayer')"); ok(await ev("return A.doc.layers.length===2 && A.doc.active.raster.bounds().join()==='500,400,700,600'"), 'selection to a new layer'); await ev("A.run('deselect')");
    await ev("A.run('second')"); await sleep(200); await tool('marker'); await drag([200, 700], [300, 700]); await sleep(120); await shot('ui-second'); ok(await ev("const c=document.querySelector('#viewWin canvas'); const d=c.getContext('2d').getImageData(c.width*.3|0,c.height*.6|0,1,1).data; return d[3]===255 && d[0]>150"), 'second view shows the painting'); await ev("A.run('second')");
    await ev("A.run('newCanvas'); const s=(i,v,t='input')=>{const n=document.getElementById(i); n.value=v; n.dispatchEvent(new Event(t))}; s('newUnit','mm','change'); s('newW','100'); s('newH','150'); s('newDpi','300')"); await sleep(80); await shot('ui-new'); ok(await ev("return document.getElementById('newInfo').textContent") === '1181 × 1772 px', 'canvas size in millimetres', await ev("return document.getElementById('newInfo').textContent")); await ev("document.getElementById('newKeep').click()"); ok(await ev("return document.getElementById('newPreset').value==='1181x1772'"), 'and it can be kept in the list'); await ev("document.getElementById('newForget').click(); document.getElementById('newDialog').close()");
    await ev("A.run('tablet')"); await sleep(80); await key('x'); ok(/X: /.test(await ev("return document.querySelector('.heard').textContent")), 'the tablet panel says what a key does', await ev("return document.querySelector('.heard').textContent")); await shot('ui-tablet'); await key('Escape');
    await ev("document.getElementById('theme').click()"); await sleep(300); await shot('ui-light'); await ev("document.getElementById('theme').click()"); await cdp('Emulation.setDeviceMetricsOverride', { width: 1100, height: 720, deviceScaleFactor: 1, mobile: false }); await ev("A.run('resetPanels')"); await sleep(300); await shot('ui-small');
    await tap('#mode'); ok(await ev("return document.activeElement.id==='mode'"), 'one tap opens a list'); await key('Escape');
  }
  ok(errors.length === 0, 'no page errors', errors.slice(0, 3).join(' | '));
} catch (err) { failed++; console.error('✗ stopped:', err.message); if (errors.length) console.error(errors); }
finally { chrome.kill(); srv.close(); await sleep(400); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* the browser may still hold it */ } }
console.log(failed ? `\n✗ ${failed} failed` : '\n✓ all passed');
process.exit(failed ? 1 : 0);
