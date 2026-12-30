/* Starting tools and keys. Values were read from the owner's own SAI 2 setup (2026-12-27).
 * Shapes and textures are our own equivalents, so those tools are close, not identical.
 */
import { SCATTER } from './brush.js';

const T = (id, name, key, brush) => ({ id, name, key, brush: {
  kind: 'pencil', size: 20, minSize: 0, sizePressure: true, density: 100, minDensity: 0, densityPressure: true,
  edge: 4, blending: 0, dilution: 0, persistence: 0, keepOpacity: false, blurPressure: 0, blurWidth: 50, ...brush
} });

export const TOOLS = [
  T('pencil', 'Pencil', 'n', { size: 200, minSize: 65, densityPressure: false }),
  T('air', 'AirBrush', 'b', { size: 80, minSize: 50, density: 37, minDensity: 4, edge: 0 }),
  T('brush', 'Brush', 'v', { kind: 'brush', size: 12, minSize: 0, minDensity: 53, blending: 53, dilution: 33, persistence: 59, blurPressure: 50, shape: { type: 'flat', id: '', amount: 50 } }),
  T('water', 'WaterColor', 'c', { kind: 'brush', size: 120, minSize: 60, blending: 30, dilution: 30, persistence: 50, blurPressure: 50, mode: 'multiply', shape: { type: 'blot', id: 'blots', amount: 73 }, texture: { id: 'paper', amount: 17, scale: 100, invert: false } }),
  T('marker', 'Marker', '', { kind: 'marker', size: 40, minSize: 50, blending: 50, persistence: 80 }),
  T('eraser', 'Eraser', 'e', { kind: 'eraser', size: 200, sizePressure: false, density: 20, densityPressure: false, edge: 0 }),
  T('scatter', 'Scatter', '', { kind: 'scatter', size: 60, minSize: 40, densityPressure: false, scatter: { ...SCATTER, stamp: 'petal', spacing: 60, scatter: 90, count: 2, sizeJitter: 50, angleJitter: 100, ratioJitter: 45, hueJitter: 6, valJitter: 10 } }),
  T('kiltro', 'Kiltro', 'k', { kind: 'brush', size: 5, minDensity: 100, persistence: 100, blurPressure: 50, shape: { type: 'blot', id: 'blotsNoise', amount: 90 } }),
  T('sign', 'Sign', '', { kind: 'brush', size: 14, minSize: 69, minDensity: 91, persistence: 100, blurPressure: 50, shape: { type: 'blot', id: 'blotsNoise', amount: 50 } }),
  T('blur', 'Blur', '', { kind: 'blur', size: 40, sizePressure: false, edge: 0 }),
  T('smudge', 'Smudge', '', { kind: 'smudge', size: 250, density: 90, edge: 0 }),
  T('clone', 'Clone', 'shift+j', { kind: 'clone', size: 80, minSize: 60, densityPressure: false, edge: 1, merged: false }),
  T('heal', 'Heal', 'j', { kind: 'heal', size: 40, minSize: 60, densityPressure: false, edge: 3, merged: false }),
  T('dodge', 'Dodge', 'o', { kind: 'tone', tone: 'dodge', range: 'all', amount: 35, size: 120, minSize: 60, density: 60, edge: 0 }),
  T('burn', 'Burn', '', { kind: 'tone', tone: 'burn', range: 'all', amount: 35, size: 120, minSize: 60, density: 60, edge: 0 }),
  T('sponge', 'Sponge', '', { kind: 'tone', tone: 'saturate', range: 'all', amount: 50, size: 120, minSize: 60, density: 60, edge: 0 }),
  T('effect', 'Effect Pen', '', { size: 90, minSize: 60, density: 45, edge: 0, mode: 'multiply' }),
  T('tilt', 'Tilt Pencil', '', { size: 40, minSize: 35, density: 60, minDensity: 5, edge: 2, texture: { id: 'grain', amount: 65, scale: 100, invert: false }, tilt: { size: 60, density: 45, flatten: 85, angle: true } }),
  T('chalk', 'Chalk', '', { size: 34, minSize: 60, density: 78, minDensity: 12, edge: 3, shape: { type: 'blot', id: 'crumbs', amount: 45 }, texture: { id: 'chalk', amount: 92, scale: 100, invert: false } }),
  T('charcoal', 'Charcoal', '', { size: 46, minSize: 45, density: 55, minDensity: 4, edge: 2, texture: { id: 'charcoal', amount: 94, scale: 100, invert: false }, tilt: { size: 70, density: 40, flatten: 70, angle: true } }),
  T('dry', 'Dry Brush', '', { kind: 'brush', size: 60, minSize: 70, density: 85, minDensity: 15, blending: 18, persistence: 60, shape: { type: 'bristle', id: 'roughFlat', amount: 85 }, texture: { id: 'strokes', amount: 45, scale: 100, invert: false } }),
  T('ink', 'Ink Brush', '', { size: 26, minSize: 4, density: 100, densityPressure: false, edge: 4, shape: { type: 'blot', id: 'wet', amount: 22 }, tip: { ratio: 62, angle: -35 } }),
  T('fur', 'Fur', '', { kind: 'scatter', size: 46, minSize: 40, densityPressure: false, scatter: { ...SCATTER, stamp: 'fur', spacing: 16, scatter: 45, count: 2, sizeJitter: 40, angleJitter: 9, valJitter: 16, densityJitter: 40, flip: true } }),
  T('binary', 'Binary Pen', 'shift+n', { size: 4, minSize: 30, binary: true, densityPressure: false }),
  T('binaryEraser', 'Binary Eraser', 'shift+e', { kind: 'eraser', size: 12, minSize: 30, binary: true, densityPressure: false }),
  T('liquify', 'Liquify', 'shift+w', { kind: 'liquify', liquify: 'push', size: 200, density: 60, sizePressure: false })
];

/** Starting points for the scatter tool; every value stays editable. */
const P = (group, name, size, scatter) => ({ group, name, size, scatter: { ...SCATTER, ...scatter } });
const NATURE = 'Nature'; const LIGHT = 'Sky and light'; const MARKS = 'Paint marks'; const LINES = 'Along a line'; const FUN = 'Paper and fun'; const HAIR = 'Hair and grass';
export const SCATTER_PRESETS = [
  P(NATURE, 'Petals', 60, { stamp: 'petal', spacing: 60, scatter: 90, count: 2, sizeJitter: 50, angleJitter: 100, ratioJitter: 45, hueJitter: 6, valJitter: 10 }),
  P(NATURE, 'Cherry petals', 46, { stamp: 'cherryPetal', spacing: 90, scatter: 190, count: 3, countJitter: 60, sizeJitter: 60, angleJitter: 100, ratioJitter: 65, gaussian: true, colorJitter: 45, valJitter: 6 }),
  P(NATURE, 'Blossoms', 70, { stamp: 'blossom', spacing: 90, scatter: 80, count: 1, sizeJitter: 60, angleJitter: 100, hueJitter: 5, colorJitter: 40 }),
  P(NATURE, 'Meadow', 58, { stamp: 'daisy', also: ['cherry', 'fiveStar', 'bud', 'plainLeaf'], spacing: 60, scatter: 130, count: 2, sizeJitter: 60, angleJitter: 100, hueJitter: 14, valJitter: 12, colorJitter: 60 }),
  P(NATURE, 'Foliage', 60, { stamp: 'leaf', spacing: 22, scatter: 70, count: 2, sizeJitter: 45, angleJitter: 45, ratioJitter: 40, hueJitter: 7, satJitter: 12, valJitter: 18 }),
  P(NATURE, 'Dense leaves', 44, { stamp: 'plainLeaf', spacing: 18, scatter: 120, count: 4, sizeJitter: 50, angleJitter: 100, ratioJitter: 50, hueJitter: 6, satJitter: 14, valJitter: 26, gaussian: true, flip: true }),
  P(NATURE, 'Autumn leaves', 64, { stamp: 'maple', also: ['oak', 'plainLeaf'], spacing: 75, scatter: 130, count: 2, sizeJitter: 50, angleJitter: 100, ratioJitter: 50, hueJitter: 10, valJitter: 20, colorJitter: 50 }),
  P(NATURE, 'Pine branch', 70, { stamp: 'needles', spacing: 34, scatter: 16, sizeJitter: 25, angleJitter: 12, valJitter: 18, hueJitter: 4 }),
  P(NATURE, 'Forest', 110, { stamp: 'pine', spacing: 34, scatter: 14, sizeJitter: 55, angleMode: 'fixed', valJitter: 16, hueJitter: 4 }),
  P(NATURE, 'Rocks', 54, { stamp: 'rock', spacing: 55, scatter: 70, count: 2, sizeJitter: 75, angleJitter: 30, valJitter: 18, flip: true }),
  P(NATURE, 'Birds', 44, { stamp: 'bird', spacing: 170, scatter: 190, count: 1, sizeJitter: 65, angleMode: 'fixed', angleJitter: 8, ratioJitter: 25 }),
  P(NATURE, 'Butterflies', 60, { stamp: 'butterfly', spacing: 160, scatter: 160, sizeJitter: 60, angleMode: 'fixed', angleJitter: 25, ratioJitter: 60, hueJitter: 20, colorJitter: 60 }),

  P(HAIR, 'Grass', 80, { stamp: 'grass', spacing: 25, scatter: 25, count: 1, sizeJitter: 40, angleMode: 'fixed', angleJitter: 6, hueJitter: 4, valJitter: 16 }),
  P(HAIR, 'Wild grass', 100, { stamp: 'tuft', also: ['blade', 'blade'], spacing: 16, scatter: 22, sizeJitter: 55, angleMode: 'fixed', angleJitter: 6, hueJitter: 5, valJitter: 22, flip: true }),
  P(HAIR, 'Wheat field', 110, { stamp: 'wheat', spacing: 18, scatter: 30, sizeJitter: 35, angleMode: 'fixed', angleJitter: 7, valJitter: 16, flip: true }),
  P(HAIR, 'Fur', 46, { stamp: 'fur', spacing: 16, scatter: 45, count: 2, sizeJitter: 40, angleJitter: 9, valJitter: 16, densityJitter: 40, flip: true }),
  P(HAIR, 'Loose hair', 120, { stamp: 'hair', spacing: 6, scatter: 22, count: 2, sizeJitter: 40, angleJitter: 4, valJitter: 18, densityJitter: 55, flip: true }),
  P(HAIR, 'Pencil hatching', 40, { stamp: 'hatching', spacing: 42, scatter: 25, sizeJitter: 25, angleMode: 'fixed', angle: 38, angleJitter: 4, densityJitter: 50 }),

  P(LIGHT, 'Star dust', 24, { stamp: 'spark', spacing: 120, scatter: 260, count: 4, countJitter: 60, sizeJitter: 85, gaussian: true, angleMode: 'fixed', colorJitter: 60 }),
  P(LIGHT, 'Night sky', 26, { stamp: 'glint', also: ['softDot', 'softDot', 'softDot', 'dot'], spacing: 110, scatter: 420, count: 5, countJitter: 50, sizeJitter: 95, angleMode: 'fixed', densityJitter: 60, colorJitter: 30 }),
  P(LIGHT, 'Light circles', 90, { stamp: 'bokeh', spacing: 70, scatter: 150, count: 2, sizeJitter: 80, densityJitter: 80, angleMode: 'fixed', hueJitter: 8, colorJitter: 40 }),
  P(LIGHT, 'Snow', 26, { stamp: 'snow', spacing: 130, scatter: 400, count: 4, sizeJitter: 85, densityJitter: 60, angleMode: 'fixed', angleJitter: 100 }),
  P(LIGHT, 'Snowflakes', 60, { stamp: 'snowflake', spacing: 110, scatter: 170, count: 2, countJitter: 50, sizeJitter: 70, angleMode: 'fixed', angleJitter: 100, densityJitter: 45 }),
  P(LIGHT, 'Rain', 70, { stamp: 'rain', spacing: 40, scatter: 260, count: 5, sizeJitter: 60, angleMode: 'fixed', angle: 12, densityJitter: 70 }),
  P(LIGHT, 'Cloud builder', 90, { stamp: 'puff', spacing: 22, scatter: 45, count: 1, sizeJitter: 60, angleJitter: 100, densityJitter: 60, gaussian: true, fade: 40 }),
  P(LIGHT, 'Smoke', 110, { stamp: 'smoke', spacing: 14, scatter: 26, sizeJitter: 45, angleJitter: 100, densityJitter: 75, valJitter: 6 }),
  P(LIGHT, 'Sparks', 30, { stamp: 'bar', also: ['softDot'], spacing: 90, scatter: 260, count: 6, countJitter: 50, sizeJitter: 85, ratio: 45, angleMode: 'out', gaussian: true, fade: 60, colorJitter: 60 }),
  P(LIGHT, 'Embers', 34, { stamp: 'flame', spacing: 34, scatter: 60, count: 2, sizeJitter: 70, angleMode: 'fixed', angleJitter: 9, hueJitter: 5, densityJitter: 40, flip: true }),

  P(MARKS, 'Splatter', 40, { stamp: 'splat', spacing: 110, scatter: 180, count: 3, countJitter: 80, sizeJitter: 90, angleJitter: 100, gaussian: true }),
  P(MARKS, 'Ink splashes', 80, { stamp: 'inkSplat', also: ['drops'], spacing: 120, scatter: 130, count: 2, countJitter: 60, sizeJitter: 80, angleJitter: 100, fade: 50, flip: true }),
  P(MARKS, 'Fine spray', 60, { stamp: 'specks', spacing: 22, scatter: 110, count: 2, sizeJitter: 35, angleJitter: 100, gaussian: true, densityJitter: 40, pressSpread: 60 }),
  P(MARKS, 'Chalk', 34, { stamp: 'chalkMark', spacing: 14, scatter: 14, sizeJitter: 25, angleJitter: 100, densityJitter: 55 }),
  P(MARKS, 'Sponge', 90, { stamp: 'spongeMark', spacing: 46, scatter: 40, sizeJitter: 35, angleJitter: 100, densityJitter: 55, valJitter: 6 }),
  P(MARKS, 'Oil dabs', 56, { stamp: 'dab', spacing: 34, scatter: 36, count: 1, sizeJitter: 35, angleJitter: 12, hueJitter: 4, satJitter: 10, valJitter: 14, colorJitter: 18 }),
  P(MARKS, 'Knife strokes', 80, { stamp: 'scrape', spacing: 48, scatter: 30, sizeJitter: 40, angleJitter: 14, valJitter: 14, hueJitter: 3 }),
  P(MARKS, 'Dirt and dust', 70, { stamp: 'grit', also: ['specks'], spacing: 24, scatter: 60, sizeJitter: 45, angleJitter: 100, densityJitter: 60 }),
  P(MARKS, 'Scratches', 70, { stamp: 'scratch', spacing: 60, scatter: 80, count: 2, sizeJitter: 60, angleMode: 'fixed', angle: 30, angleJitter: 12, densityJitter: 60 }),
  P(MARKS, 'Cracks', 90, { stamp: 'crack', spacing: 62, scatter: 34, sizeJitter: 45, angleJitter: 100, flip: true }),
  P(MARKS, 'Bubbles', 50, { stamp: 'bubble', spacing: 100, scatter: 160, count: 2, countJitter: 50, sizeJitter: 80, angleMode: 'fixed' }),

  P(LINES, 'Chain of dots', 24, { stamp: 'dot', spacing: 130 }),
  P(LINES, 'Chain', 36, { stamp: 'chain', spacing: 70 }),
  P(LINES, 'Rope', 30, { stamp: 'rope', spacing: 30 }),
  P(LINES, 'Stitches', 22, { stamp: 'stitch', spacing: 150 }),
  P(LINES, 'Cross stitch', 24, { stamp: 'crossStitch', spacing: 92 }),
  P(LINES, 'Lace', 46, { stamp: 'lace', spacing: 80 }),
  P(LINES, 'Leafy vine', 44, { stamp: 'willow', also: ['plainLeaf'], spacing: 42, scatter: 62, alternate: true, allDirections: false, angle: 52, sizeJitter: 25, angleJitter: 5, valJitter: 12 }),
  P(LINES, 'Curly vine', 56, { stamp: 'spiral', spacing: 92, alternate: true }),
  P(LINES, 'Greek key', 40, { stamp: 'greek', spacing: 88, angle: -90 }),
  P(LINES, 'Chevrons', 30, { stamp: 'chevron', spacing: 62 }),
  P(LINES, 'Barbed wire', 40, { stamp: 'barb', spacing: 92 }),
  P(LINES, 'Tire track', 60, { stamp: 'tread', spacing: 90 }),
  P(LINES, 'Brick path', 50, { stamp: 'brick', spacing: 48, scatter: 0, valJitter: 14, hueJitter: 3 }),
  P(LINES, 'Footprints', 44, { stamp: 'footprint', spacing: 105, scatter: 95, alternate: true, allDirections: false, angle: 7 }),
  P(LINES, 'Paw prints', 34, { stamp: 'paw', spacing: 120, scatter: 105, alternate: true, allDirections: false, angle: 8 }),

  P(FUN, 'Paper scraps', 70, { stamp: 'scrap', spacing: 50, scatter: 110, count: 2, sizeJitter: 55, angleJitter: 100, ratioJitter: 30, colorJitter: 100, valJitter: 8 }),
  P(FUN, 'Torn collage', 110, { stamp: 'tornPiece', also: ['strip', 'triangleCut'], spacing: 42, scatter: 70, sizeJitter: 55, angleJitter: 100, hueJitter: 12, satJitter: 14, valJitter: 16, colorJitter: 100, flip: true }),
  P(FUN, 'Confetti', 26, { stamp: 'confetti', spacing: 90, scatter: 320, count: 5, sizeJitter: 50, angleJitter: 100, ratioJitter: 65, hueJitter: 100, satJitter: 10 }),
  P(FUN, 'Hearts', 44, { stamp: 'heart', spacing: 95, scatter: 130, count: 2, sizeJitter: 70, angleMode: 'fixed', angleJitter: 12, hueJitter: 5, colorJitter: 50 }),
  P(FUN, 'Music', 50, { stamp: 'note', spacing: 95, scatter: 70, sizeJitter: 40, angleMode: 'fixed', angleJitter: 10 }),
  P(FUN, 'Gems', 50, { stamp: 'gem', also: ['diamond', 'spark'], spacing: 90, scatter: 130, count: 2, sizeJitter: 65, angleMode: 'fixed', angleJitter: 14, hueJitter: 40 }),
  P(FUN, 'Mosaic', 34, { stamp: 'square', spacing: 88, scatter: 150, count: 5, angleMode: 'fixed', angleJitter: 5, sizeJitter: 15, hueJitter: 8, valJitter: 24, colorJitter: 40 }),
  P(FUN, 'Speed burst', 160, { stamp: 'rays', spacing: 150, sizeJitter: 25, angleJitter: 100 })
];


export const SIZES = [0.7, 0.8, 1, 1.5, 2, 2.3, 2.6, 3, 3.5, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16, 20, 25, 30, 35, 40, 50, 60, 70, 80, 100, 120, 160, 200, 250, 300, 350, 400, 450, 500, 600, 700, 800, 1000];

export const STABILIZER_DEFAULT = 13;
export const STABILIZER_LEVELS = [...Array.from({ length: 16 }, (_, i) => `${i}`), ...Array.from({ length: 7 }, (_, i) => `S-${i + 1}`)];
