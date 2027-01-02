// Where things sit in space: flat pages, turns, and the copies a pattern makes. Plain maths, shared by the screen and the modeller.
import { copies } from '../geo.js';

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const len = (a) => Math.hypot(...a);
export const unit = (a) => { const l = len(a) || 1; return a.map((v) => v / l); };

/** The flat drawing page on a plane: x to the right, y up, n towards the viewer. */
export function frameOf(n, d) {
  n = unit(n);
  const flat = Math.abs(n[2]) > 0.9999;
  const x = flat ? [1, 0, 0] : unit(cross([0, 0, 1], n));
  return { o: n.map((v) => v * d), x, y: cross(n, x), n };
}
export const BED = { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] };

// ---------- 3 × 4 matrices, row by row ----------
export const matrix = (f) => [f.x[0], f.y[0], f.n[0], f.o[0], f.x[1], f.y[1], f.n[1], f.o[1], f.x[2], f.y[2], f.n[2], f.o[2]];
export const mul = (a, b) => { const o = []; for (let r = 0; r < 12; r += 4) for (let c = 0; c < 4; c++) o.push(a[r] * b[c] + a[r + 1] * b[c + 4] + a[r + 2] * b[c + 8] + (c === 3 ? a[r + 3] : 0)); return o; };
export const app = (m, p) => [0, 4, 8].map((r) => m[r] * p[0] + m[r + 1] * p[1] + m[r + 2] * p[2] + m[r + 3]);
export const dir = (m, p) => [0, 4, 8].map((r) => m[r] * p[0] + m[r + 1] * p[1] + m[r + 2] * p[2]);
export function inv(m) {
  const [a, b, c, , d, e, f, , g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, D = a * A + b * B + c * C || 1e-12;
  const r = [A, c * h - b * i, b * f - c * e, 0, B, a * i - c * g, c * d - a * f, 0, C, b * g - a * h, a * e - b * d, 0].map((v) => v / D), t = dir(r, [m[3], m[7], m[11]]);
  r[3] = -t[0]; r[7] = -t[1]; r[11] = -t[2];
  return r;
}
export const shiftBy = (x, y, z) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
export const same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-6);

// ---------- turns, kept as [x, y, z, w] ----------
export const qAxis = (a, deg) => { const h = (deg * Math.PI) / 360, s = Math.sin(h); return [a[0] * s, a[1] * s, a[2] * s, Math.cos(h)]; };
export const qMul = (a, b) => { const q = [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]], l = Math.hypot(...q); return q.map((v) => v / l); };
export const qMat = ([x, y, z, w]) => [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 0, 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 0, 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), 0];
/** How far a turn goes round one axis, from -180 to 180 degrees. */
export const twistOf = (q, a) => { let d = (2 * Math.atan2(dot(q, a), q[3]) * 180) / Math.PI; while (d > 180.0001) d -= 360; while (d <= -179.9999) d += 360; return d; };

// ---------- ready-made shapes ----------
export const HOLES = new Set(['screw', 'round']);
/** How tall a ready-made shape stands. */
export const tall = (k, d) => (k === 'ball' ? d.w : k === 'halfball' ? d.w / 2 : k === 'donut' ? Math.min(d.t, d.w / 2 - 0.5) : d.h);
/** Which way a shape goes from its page: 1 out of it, -1 into it, 0 both ways. Unless she chose, adding goes out and cutting goes in. */
export const wayOf = (f) => (HOLES.has(f.k) ? -1 : f.way ? { out: 1, in: -1, both: 0 }[f.way] : f.op === 'cut' ? -1 : 1);
export const turnOf = (f) => f.q || qAxis([0, 0, 1], f.r || 0);
/** How many times bigger a part has been made each way: d is the size wanted, d0 the size it had. */
export const grown = (f) => (f.d && f.d0 ? ['w', 'd', 'h'].map((k) => (Math.abs(f.d[k] - f.d0[k]) < 1e-4 || !f.d0[k] ? 1 : f.d[k] / f.d0[k])) : [1, 1, 1]);
/** A step that picks up several parts (`of`) is the same step for each of them: they move together, and each is sized by itself. */
export const eachOf = (f) => (f.of ? f.of.map((o) => { const { of, e, e0, ...g } = f; return { ...g, ...o, d: Object.fromEntries(Object.entries(o.d0).map(([k, v]) => [k, Math.abs(e[k] - e0[k]) < 1e-4 || !e0[k] ? v : (v * e[k]) / e0[k]])) }; }) : [f]);
/** Is this part step doing nothing yet? */
export const idle = (f) => f.t === 'part' && !(f.of && ['w', 'd', 'h'].some((k) => Math.abs(f.e[k] - f.e0[k]) >= 1e-4)) && !f.copy && !f.flip && (!f.pat || f.pat.k === 'none') && same(seat(f), shiftBy(0, 0, 0));
/** The mirror a part is copied across: an upright one over a line on the table, or a level one at height cz. */
export function flipOf(fl) {
  if (fl.way === 'top') return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 2 * fl.cz];
  const [a, b, c, d, e, f] = copies({ pat: fl })[1];
  return [a, c, 0, e, b, d, 0, f, 0, 0, 1, 0];
}
/** The level direction straight across a mirror. */
export function acrossOf(fl) { if (fl.way === 'top') return [0, 0, 1]; const a = ((fl.a || 0) * Math.PI) / 180; return fl.way === 'ud' ? [-Math.sin(a), Math.cos(a), 0] : [Math.cos(a), Math.sin(a), 0]; }
/** From the shape's own space (standing on 0, 0, 0) to its page. It turns around its middle; holes turn around their opening. */
export function seat(f) {
  if (f.t === 'part') { // a whole part turns around its own middle, and is sized along its own directions
    const k = grown(f), q = f.q0 || [0, 0, 0, 1], own = qMat(q), size = k.some((v) => v !== 1) ? mul(own, mul([k[0], 0, 0, 0, 0, k[1], 0, 0, 0, 0, k[2], 0], inv(own))) : shiftBy(0, 0, 0);
    return mul(shiftBy(f.c[0] + f.u, f.c[1] + f.v, f.c[2] + (f.z || 0)), mul(qMat(turnOf(f)), mul(size, shiftBy(...f.c.map((v) => -v)))));
  }
  const c = HOLES.has(f.k) ? 0 : (wayOf(f) * tall(f.k, f.d)) / 2;
  return mul(shiftBy(f.u, f.v, (f.z || 0) + c), mul(qMat(turnOf(f)), shiftBy(0, 0, -c)));
}
/** Patterns lie on the shape's page. On a curved side they go round the build instead, seen from above. */
export const patFrame = (on, frame) => (on.spot ? BED : frame);
/** Every copy a pattern makes, as matrices in the world. The first is the shape itself. */
export function repeats(pat, frame) {
  if (!pat || pat.k === 'none') return [shiftBy(0, 0, 0)];
  const F = matrix(frame), I = inv(F);
  return copies({ pat }).map(([a, b, c, d, e, f]) => mul(F, mul([a, c, 0, e, b, d, 0, f, 0, 0, Math.sqrt(Math.abs(a * d - b * c)), 0], I)));
}
/** Every copy of a ready-made shape or a moved part: from its own space to the world. */
export const spots = (f, frame) => { const m = mul(matrix(frame), seat(f)); return f.flip ? [mul(flipOf(f.flip), m)] : repeats(f.pat, patFrame(f.on, frame)).map((r) => mul(r, m)); };
