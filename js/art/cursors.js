/* Mouse pointers of the canvas that browsers don't have. Light with a dark edge, so they show on any color. */
const svg = (size, x, y, body, other) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" fill="none" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`)}") ${x} ${y}, ${other}`;
const twice = (d) => `<path stroke="#fff" stroke-width="4.5" d="${d}"/><path stroke="#111" stroke-width="2" d="${d}"/>`;

/** Turning */
export const TURN = svg(24, 12, 12, twice('M5 15a8 8 0 0 1 14 0M19 9.500V15h-5.500M5 9.500V15h5.500'), 'grab');
/** A small dot: tiny brushes, and tools that need an exact place */
export const DOT = svg(16, 8, 8, '<circle cx="8" cy="8" r="3.500" fill="#fff" stroke="#111" stroke-width="1.500"/>', 'default');
/** Taking a color; the tip is at the bottom left */
export const PICK = svg(24, 3, 21, twice('M3 21l1-4L13 8l3 3-9 9zM12 5l7 7M15.500 8.500L19 5'), 'copy');

// For other places where an exact point matters (see art.css)
document.documentElement.style.setProperty('--dot', DOT);
