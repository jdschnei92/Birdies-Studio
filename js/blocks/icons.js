// Pictures for the Building Blocks buttons, on the same 24 grid as the studio's own.
import { icon as base } from '../icons.js';
const P = {
  draw: 'M3 17l9 4 9-4-9-4zM9 12.500l.5-3L16 3l2.500 2.500L12 12z', pull: 'M4 15l8-3.500 8 3.500-8 3.500zM4 15v3l8 3.500 8-3.500v-3M12 12V2.500M8.500 5.500L12 2l3.500 3.500', roundE: 'M4 20V12a8 8 0 0 1 8-8h8M4 20h16V4', solid: 'M11 3l7 4v7.500l-7 4-7-4V7zM4 7l7 4 7-4M11 11v7.500M20 16v6M17 19h6',
  more: '*M5 10a2 2 0 1 0 .01 0zM12 10a2 2 0 1 0 .01 0zM19 10a2 2 0 1 0 .01 0z', hollow: 'M4 7l8-3.500L20 7v10l-8 3.500L4 17zM4 7l8 3.500L20 7M7 7l5-2.200L17 7l-5 2.200zM12 10.500v10', lid: 'M4 12l8-3 8 3v6l-8 3.500L4 18zM4 12l8 3 8-3M12 15v6.500M4 6l8-3 8 3-8 3z', board: 'M4 18L9 5h12l-5 13zM2 21h18', sizeUp: 'M3 8h18v8H3zM7 8v3.500M11 8v5M15 8v3.500M19 8v5',
  line: 'M5 19L19 5M5 17a2 2 0 1 0 .01 0zM19 3a2 2 0 1 0 .01 0z', free: 'M3 16c3-9 6-9 7-3s4 6 6-1 3-6 5-5', bend: 'M4 18C5 7 19 7 20 18M4 16.200a1.800 1.800 0 1 0 .01 0zM20 16.200a1.800 1.800 0 1 0 .01 0zM12 8a1.800 1.800 0 1 0 .01 0z', corner: 'M4 21V13a9 9 0 0 1 9-9h8M4 9V4h5', trim: 'M7 4l10 12M17 4L7 16M6 15.500a2.700 2.700 0 1 0 .01 0zM18 15.500a2.700 2.700 0 1 0 .01 0z', outline: 'M4 4h16v16H4zM8.500 8.500h7v7h-7z', color: 'M4 12l8-8 8 8-8 8zM4 12h16M20.500 17c1.500 2 1.500 4 0 4s-1.500-2 0-4M9 7L7 3',
  arrow: 'M12 21V5M5.500 11L12 4l6.500 7', bevel: 'M4 20V11l7-7h9M4 20h16V4', check: 'M4.500 12.500l5 5L19.500 7', thruIn: 'M3 8h5v9H3zM16 8h5v9h-5zM12 4v15M9 16l3 3 3-3', addOn: 'M3 21h18v-7h-5V6H8v8H3z', cutIn: 'M3 6h5v8h8V6h5v15H3z',
  box: 'M12 3l8 4v9.500l-8 4.500-8-4.500V7zM4 7l8 4 8-4M12 11v10', cylinder: 'M4 6c0-4 16-4 16 0v12c0 4-16 4-16 0zM4 6c0 4 16 4 16 0', ball: 'M12 3a9 9 0 1 0 .01 0zM3 12c0 4 18 4 18 0', cone: 'M12 3l8 15c0 4-16 4-16 0z', pyramid: 'M12 3l9 14-8 4-10-4zM12 3l1 18', wedge: 'M3 7v11l5 3h13zM3 7l5 3v11M8 10l13 11M3 7l9 6', halfball: 'M3 15a9 9 0 0 1 18 0c0 4-18 4-18 0zM3 15c0-3.500 18-3.500 18 0', donut: 'M12 6c-6 0-9.500 3-9.500 6.500S6 19 12 19s9.500-3 9.500-6.500S18 6 12 6zM12 10.500c-2 0-3.500.8-3.500 1.800s1.500 1.800 3.500 1.800 3.500-.8 3.500-1.800-1.500-1.800-3.500-1.800z', tube: 'M4 6c0-4 16-4 16 0v12c0 4-16 4-16 0zM4 6c0 4 16 4 16 0M8.500 6c0-1.500 7-1.500 7 0s-7 1.500-7 0z', egg: 'M12 3c4 0 7.500 6 7.500 10.500a7.500 7.500 0 0 1-15 0C4.500 9 8 3 12 3z', screw: 'M3 6h4l3 4v9M21 6h-4l-3 4v9M3 6v13h7M21 6v13h-7', holeR: 'M3 6h6v13H3zM15 6h6v13h-6z', coin: 'M12 3a9 9 0 1 0 .01 0zM12 6.500a5.500 5.500 0 1 0 .01 0z', pencil2: 'M3 21l2-6L17 3l4 4L9 19z', center: 'M12 3v5M12 16v5M3 12h5M16 12h5M12 11a1 1 0 1 0 .01 0z',
};
export function icon(n) {
  const d = P[n];
  if (!d) return base(n);
  const f = d[0] === '*';
  return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="${f ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${d.slice(f ? 1 : 0)}"/></svg>`;
}
