// Words as smooth outlines: layout, bending and the little pictures that can sit between letters.
import { SHAPES, bounds, flatten } from './geo.js';

export let FONTS = null;
let loading = null;
export const loadFonts = () => (loading ||= import('./fonts.js').then((m) => { FONTS = m.FONTS; }, (e) => { loading = null; throw e; }));
export const PICS = { '♥': 'heart', '★': 'star', '✿': 'flower', '☾': 'moon', '♛': 'crown', '🐾': 'paw' };
const SAME = { '❤': '♥', '💖': '♥', '💕': '♥', '⭐': '★', '🌟': '★', '☆': '★', '🌸': '✿', '🌼': '✿', '🌙': '☾', '👑': '♛', "\u02bc": '’', '…': '...', '—': '-', '–': '-' };
const EM = 20; // units to the em in a text object's own space, before its size is applied

/** The glyph as smooth loops, 1000 units to the em, y down, standing on y = 0. */
function glyph(F, c) {
  const seen = (F.seen ||= {});
  if (seen[c]) return seen[c];
  if (PICS[c]) {
    const s = F.cap * 1.05, up = F.cap / 2;
    return (seen[c] = { w: s + 90, loops: SHAPES[PICS[c]][1].map((l) => ({ c: true, p: l.p.map((v, i) => (i % 2 ? v * s - up : v * s + s / 2 + 45)) })) });
  }
  const g = F.g[c];
  if (!g) return null;
  const loops = [];
  let p, x = 0, y = 0;
  const line = (a, b) => { if (a !== x || b !== y) p.push(x + (a - x) / 3, y + (b - y) / 3, x + ((a - x) * 2) / 3, y + ((b - y) * 2) / 3, a, b); };
  for (const m of g[1].matchAll(/([MLQCZ])([^MLQCZ]*)/g)) {
    const a = (m[2].match(/-?\d+/g) || []).map(Number);
    if (m[1] === 'M') { p = [...a]; loops.push({ c: true, p }); }
    else if (m[1] === 'L') line(...a);
    else if (m[1] === 'Q') p.push(x + ((a[0] - x) * 2) / 3, y + ((a[1] - y) * 2) / 3, a[2] + ((a[0] - a[2]) * 2) / 3, a[3] + ((a[1] - a[3]) * 2) / 3, a[2], a[3]);
    else if (m[1] === 'C') p.push(...a);
    else { line(p[0], p[1]); continue; }
    x = a[a.length - 2]; y = a[a.length - 1];
  }
  return (seen[c] = { w: g[0], loops: loops.filter((l) => l.p.length > 8) });
}

/** Keep what can be drawn: known letters, spaces, line breaks and the little pictures. */
export function cleanText(t) {
  const F = FONTS.round;
  return [...t].map((c) => SAME[c] ?? c).join('').replace(/\ufe0f/g, '').replace(/[\s\S]/gu, (c) => (c === '\n' || c === ' ' || PICS[c] || F.g[c] ? c : c === "'" ? c : '')).slice(0, 60);
}

const cache = new Map();
/** Outlines of a text object, centred on (0,0). */
export function textLoops({ text, font, bend = 0, gap = 0 }) {
  if (!FONTS) return [];
  const key = [font, bend, gap, text].join('|');
  if (cache.has(key)) return cache.get(key);
  const F = FONTS[font] || FONTS.round, out = [], high = F.cap * 1.42;
  text.split('\n').forEach((row, n) => {
    const set = [];
    let x = 0, last = '';
    for (const c of row) {
      if (c === ' ') { x += F.sp + gap * 10; last = ''; continue; }
      const g = glyph(F, c) || glyph(F, c.normalize('NFD')[0]);
      if (!g) continue;
      x += F.kern[last + c] || 0;
      set.push([g, x]);
      x += g.w + gap * 10;
      last = c;
    }
    const W = x - gap * 10, down = n * high;
    // bend: letters stand round a circle, over the top of it or hanging inside the bottom
    const turn = (Math.abs(bend) / 100) * 5.6, R = turn > 0.02 ? Math.max(W, 1) / turn : 0;
    for (const [g, at] of set) {
      const mid = at + g.w / 2 - W / 2;
      let f = (px, py) => [px + at - W / 2, py + down];
      if (R) {
        const up = bend > 0, a = mid / R, r = up ? R - down : R + down, c = Math.cos(a), s = Math.sin(a);
        f = up ? (px, py) => { const u = px - g.w / 2, v = r - py; return [v * s + u * c, -v * c + u * s + R]; }
          : (px, py) => { const u = px - g.w / 2, v = r + py; return [v * s + u * c, v * c - u * s - R]; };
      }
      for (const l of g.loops) { const p = []; for (let i = 0; i < l.p.length; i += 2) p.push(...f(l.p[i], l.p[i + 1])); out.push({ c: true, p }); }
    }
  });
  if (out.length) {
    const b = bounds(out.map((l) => flatten(l, [1, 0, 0, 1, 0, 0], 2))), k = EM / 1000;
    for (const l of out) l.p = l.p.map((v, i) => (v - (i % 2 ? b.cy : b.cx)) * k);
  }
  if (cache.size > 200) cache.clear();
  cache.set(key, out);
  return out;
}
