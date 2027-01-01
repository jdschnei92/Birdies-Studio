// Lines, arcs and curves on a flat page: making shapes, bending, rounding, trimming and snapping.
// A path is { id, c: closed, s: [x, y], g: [segments], gen? }. A segment ends at p: L straight, A arc through m, C curve with handles a and b.
// gen remembers which ready-made shape it is, so its sizes can still be changed.
import { SHAPES, app, bounds, closeStroke, copies, dotsLoop, flatten, smoothCurve, uid } from '../geo.js';

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const L = (p) => ({ t: 'L', p }), rad = (d) => (d * Math.PI) / 180;
const polar = (r, a) => [r * Math.cos(a), r * Math.sin(a)];

/** Centre, radius and sweep of the arc from s through m to p. Null when they are in line. */
export function arcOf(s, m, p) {
  const ax = m[0] - s[0], ay = m[1] - s[1], bx = p[0] - s[0], by = p[1] - s[1], d = 2 * (ax * by - ay * bx);
  if (Math.abs(d) < 1e-9) return null;
  const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c = [s[0] + (by * a2 - ay * b2) / d, s[1] + (ax * b2 - bx * a2) / d];
  const a0 = Math.atan2(s[1] - c[1], s[0] - c[0]), T = Math.PI * 2, ccw = d > 0;
  let w = Math.atan2(p[1] - c[1], p[0] - c[0]) - a0;
  if (ccw) while (w <= 1e-12) w += T; else while (w >= -1e-12) w -= T;
  return { c, r: dist(s, c), a0, w };
}
/** Point at t (0 to 1) along a segment that starts at s. */
export function at(s, g, t) {
  if (g.t === 'A') { const k = arcOf(s, g.m, g.p); if (k) { const q = polar(k.r, k.a0 + k.w * t); return [k.c[0] + q[0], k.c[1] + q[1]]; } }
  if (g.t === 'C') { const u = 1 - t, w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]; return [0, 1].map((i) => w[0] * s[i] + w[1] * g.a[i] + w[2] * g.b[i] + w[3] * g.p[i]); }
  return lerp(s, g.p, t);
}
/** The bit of a segment between t0 and t1, as { s, g }. */
function part(s, g, t0, t1) {
  const p0 = at(s, g, t0), p1 = at(s, g, t1);
  if (g.t === 'A' && arcOf(s, g.m, g.p)) return { s: p0, g: { t: 'A', m: at(s, g, (t0 + t1) / 2), p: p1 } };
  if (g.t === 'C') {
    const cut = (P, t) => { const a = lerp(P[0], P[1], t), b = lerp(P[1], P[2], t), c = lerp(P[2], P[3], t), d = lerp(a, b, t), e = lerp(b, c, t), f = lerp(d, e, t); return [[P[0], a, d, f], [f, e, c, P[3]]]; };
    let P = [s, g.a, g.b, g.p];
    if (t1 < 1) P = cut(P, t1)[0];
    if (t0 > 0) P = cut(P, t0 / t1)[1];
    return { s: p0, g: { t: 'C', a: P[1], b: P[2], p: p1 } };
  }
  return { s: p0, g: L(p1) };
}
/** Segments with their starting points; a closed path gets its closing line. */
export function segs(path) {
  const out = [];
  let s = path.s;
  path.g.forEach((g, i) => { out.push({ s, g, i }); s = g.p; });
  if (path.c && dist(s, path.s) > 1e-6) out.push({ s, g: L(path.s), i: path.g.length });
  return out;
}
/** Make the closing line of a closed path a segment like the others. */
export const whole = (path) => ({ ...path, g: segs(path).map((q) => q.g) });
export const steps = (s, g) => (g.t === 'L' ? 1 : g.t === 'A' ? Math.max(6, Math.ceil(Math.abs(arcOf(s, g.m, g.p)?.w || 0) / 0.12)) : 24);
export function points(path) {
  const out = [path.s];
  for (const { s, g } of segs(path)) { const n = steps(s, g); for (let i = 1; i <= n; i++) out.push(at(s, g, i / n)); }
  return out;
}
export function box(paths) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of paths) for (const [x, y] of points(p)) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
  return b;
}
const F = (v) => +v.toFixed(3);
export const svgD = (path) => { const q = points(path); return 'M' + q.map((p) => `${F(p[0])} ${F(p[1])}`).join('L') + (path.c ? 'Z' : ''); };

// ---------- ready-made shapes ----------
const poly = (pts) => ({ c: true, s: pts[0], g: [...pts.slice(1), pts[0]].map(L) });
/** Straight-sided shape with true round corners. */
function rounded(pts, r) {
  let p = poly(pts);
  if (r > 0.01) for (let i = 0; i < pts.length; i++) p = roundCorner(p, i * 2, r, true) || p;
  return p;
}
const rect = (w, h) => [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
const arcTo = (r, a0, a1, c = [0, 0]) => { const q = (a) => { const p = polar(r, a); return [p[0] + c[0], p[1] + c[1]]; }; return { t: 'A', m: q((a0 + a1) / 2), p: q(a1) }; };
const PI = Math.PI;
export const KINDS = {
  rect: { name: 'Square', d: { w: 30, h: 30 }, make: ({ w, h }) => poly(rect(w, h)) },
  circle: { name: 'Circle', d: { w: 30 }, make: ({ w }) => ({ c: true, s: [w / 2, 0], g: [arcTo(w / 2, 0, PI), arcTo(w / 2, PI, 2 * PI)] }) },
  round: { name: 'Soft square', d: { w: 40, h: 30, cr: 6 }, make: ({ w, h, cr }) => rounded(rect(w, h), Math.min(cr, w / 2 - 0.05, h / 2 - 0.05)) },
  slot: { name: 'Slot', d: { w: 40, h: 12 }, make: ({ w, h }) => { const r = h / 2, x = Math.max(0.01, w / 2 - r); return { c: true, s: [-x, -r], g: [L([x, -r]), arcTo(r, -PI / 2, PI / 2, [x, 0]), L([-x, r]), arcTo(r, PI / 2, 1.5 * PI, [-x, 0])] }; } },
  sides: { name: 'Any sides', d: { w: 34, n: 6 }, make: ({ w, n }) => { const o = n % 2 ? PI / 2 : PI / 2 + PI / n; return poly(Array.from({ length: n }, (_, i) => polar(w / 2, o + (i * 2 * PI) / n))); } },
  triangle: { name: 'Triangle', d: { w: 32, h: 28 }, make: ({ w, h }) => poly([[-w / 2, -h / 2], [w / 2, -h / 2], [0, h / 2]]) },
  half: { name: 'Half circle', d: { w: 34 }, make: ({ w }) => ({ c: true, s: [w / 2, -w / 4], g: [arcTo(w / 2, 0, PI, [0, -w / 4]), L([w / 2, -w / 4])] }) },
  pie: { name: 'Pie slice', d: { w: 40, a: 90 }, make: ({ w, a }) => { const h = rad(Math.min(a, 350)) / 2, r = w / 2; return { c: true, s: [0, 0], g: [L(polar(r, PI / 2 - h)), arcTo(r, PI / 2 - h, PI / 2 + h), L([0, 0])] }; } },
  ell: { name: 'L shape', d: { w: 36, h: 36, t: 10 }, make: ({ w, h, t }) => poly([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, -h / 2 + t], [-w / 2 + t, -h / 2 + t], [-w / 2 + t, h / 2], [-w / 2, h / 2]]) },
  tee: { name: 'T shape', d: { w: 36, h: 36, t: 10 }, make: ({ w, h, t }) => poly([[-t / 2, -h / 2], [t / 2, -h / 2], [t / 2, h / 2 - t], [w / 2, h / 2 - t], [w / 2, h / 2], [-w / 2, h / 2], [-w / 2, h / 2 - t], [-t / 2, h / 2 - t]]) },
};
for (const k of ['heart', 'star', 'flower', 'cloud', 'cat', 'bolt']) KINDS[k] = { name: SHAPES[k][0], d: { w: 34 }, make: ({ w }) => fromFlat({ c: true, p: SHAPES[k][1][0].p.map((v, i) => (i % 2 ? -v : v) * w) }) };
/** The studio's flat curve lists (x, y, then handles and ends) as a path. */
export function fromFlat({ c, p }) {
  const g = [];
  for (let i = 2; i + 5 < p.length; i += 6) g.push({ t: 'C', a: [p[i], p[i + 1]], b: [p[i + 2], p[i + 3]], p: [p[i + 4], p[i + 5]] });
  if (c && g.length && dist(g[g.length - 1].p, [p[0], p[1]]) < 1e-3) g[g.length - 1].p = [p[0], p[1]];
  return { c, s: [p[0], p[1]], g };
}
export function shape(k, x, y, d = {}, r = 0) { return regen({ id: uid(), gen: { k, x, y, r, ...KINDS[k].d, ...d } }); }
export function regen(path) {
  const g = path.gen, a = rad(g.r || 0), c = Math.cos(a), s = Math.sin(a);
  return { ...mapped(KINDS[g.k].make(g), ([x, y]) => [g.x + x * c - y * s, g.y + x * s + y * c]), id: path.id, gen: g, ...(path.pat && { pat: path.pat }) };
}
/** Every point of a path through f. Only for moves, turns and even resizing, which keep arcs round. */
export function mapped(path, f) {
  return { ...path, ...(path.dots && { dots: path.dots.map((d) => [...f(d), d[2] || 0]) }), s: f(path.s), g: path.g.map((g) => ({ ...g, p: f(g.p), ...(g.m && { m: f(g.m) }), ...(g.a && { a: f(g.a), b: f(g.b) }) })) };
}
/** Move by d, resize by k and turn by deg around the point o. */
export function moved(path, { d = [0, 0], k = 1, deg = 0, o = [0, 0] }) {
  const a = rad(deg), c = Math.cos(a) * k, s = Math.sin(a) * k, f = ([x, y]) => [o[0] + (x - o[0]) * c - (y - o[1]) * s + d[0], o[1] + (x - o[0]) * s + (y - o[1]) * c + d[1]];
  if (!path.gen) return mapped(path, f);
  const [x, y] = f([path.gen.x, path.gen.y]), gen = { ...path.gen, x, y, r: (path.gen.r + deg) % 360 };
  for (const q of ['w', 'h', 'cr', 't']) if (gen[q]) gen[q] *= k;
  return regen({ id: path.id, gen, pat: path.pat });
}
export const free = (path) => { const { gen, dots, ...p } = path; return gen ? whole(p) : p; };

/** A freehand line as smooth curves. Closes itself when the ends nearly meet. */
export function freehand(pts, smooth = 5) {
  const { closed, pts: q } = closeStroke(pts), l = smoothCurve(q, closed, smooth);
  return l && l.p.length > 7 ? { ...fromFlat(l), id: uid() } : null;
}

/** A smooth curve through dots [x, y, 1 if it is a corner]. It remembers its dots, so they can still be moved. */
export const dotted = (dots, c, o) => ({ id: uid(), ...o, ...fromFlat(dotsLoop(dots, c)), dots: dots.map(([x, y, k]) => [x, y, k || 0]) });

// ---------- changing lines ----------
/** Drag a corner: node 0 is the start, node i the end of segment i. */
export function moveNode(path, i, to) {
  const p = structuredClone(free(path)), n = p.g.length, from = i ? p.g[i - 1].p : p.s, d = [to[0] - from[0], to[1] - from[1]];
  const shift = (q) => [q[0] + d[0], q[1] + d[1]];
  const before = i ? p.g[i - 1] : p.c ? p.g[n - 1] : null, after = i < n ? p.g[i] : p.c ? p.g[0] : null, start = i || (p.c ? 0 : -1);
  const swing = (g, s0, p0, s1, p1) => { // keep an arc's bend while an end moves
    const mid0 = lerp(s0, p0, 0.5), off = [g.m[0] - mid0[0], g.m[1] - mid0[1]], w0 = dist(s0, p0) || 1, u = [(p0[0] - s0[0]) / w0, (p0[1] - s0[1]) / w0], al = off[0] * u[0] + off[1] * u[1], ac = -off[0] * u[1] + off[1] * u[0];
    const w1 = dist(s1, p1), v = [(p1[0] - s1[0]) / (w1 || 1), (p1[1] - s1[1]) / (w1 || 1)], m1 = lerp(s1, p1, 0.5), k = w1 / w0;
    g.m = [m1[0] + (al * v[0] - ac * v[1]) * k, m1[1] + (al * v[1] + ac * v[0]) * k];
  };
  void start;
  if (before) { const bi = p.g.indexOf(before), s = bi ? p.g[bi - 1].p : p.s; if (before.t === 'A') swing(before, s, from, s, to); if (before.t === 'C') before.b = shift(before.b); }
  if (after) { if (after.t === 'A') swing(after, from, after.p, to, after.p); if (after.t === 'C') after.a = shift(after.a); }
  if (!i || (p.c && i === n)) { p.s = to; if (p.c) p.g[n - 1].p = to; }
  if (i) p.g[i - 1].p = to;
  if (p.c && i === n) p.s = to;
  return p;
}
export const nodes = (path) => { const p = whole(path); return [p.s, ...(p.c ? p.g.slice(0, -1) : p.g).map((g) => g.p)]; };
/** Bend segment i so that it passes through m. Nearly straight snaps back to a line. */
export function bend(path, i, m, flat = 0.4) {
  const p = structuredClone(free(path)), s = i ? p.g[i - 1].p : p.s, e = p.g[i].p, w = dist(s, e) || 1;
  const off = ((m[0] - s[0]) * -(e[1] - s[1]) + (m[1] - s[1]) * (e[0] - s[0])) / w;
  p.g[i] = Math.abs(off) < flat ? L(e) : { t: 'A', m: [(s[0] + e[0]) / 2 - ((e[1] - s[1]) / w) * off, (s[1] + e[1]) / 2 + ((e[0] - s[0]) / w) * off], p: e };
  return p;
}
/** Corners where two straight lines meet: [node number, point]. */
export function corners(path) {
  const p = whole(path), n = p.g.length, out = [];
  for (let i = p.c ? 0 : 1; i < n; i++) {
    const a = p.g[(i - 1 + n) % n], b = p.g[i], c = i ? p.g[i - 1].p : p.s, s = i > 1 ? p.g[i - 2].p : i === 1 ? p.s : p.g[n - 2]?.p;
    if (!s || a.t !== 'L' || b.t !== 'L') continue;
    const u = [(s[0] - c[0]) / dist(s, c), (s[1] - c[1]) / dist(s, c)], v = [(b.p[0] - c[0]) / dist(b.p, c), (b.p[1] - c[1]) / dist(b.p, c)], cos = u[0] * v[0] + u[1] * v[1];
    if (cos > -0.999) out.push({ i, c, u, v, half: Math.acos(Math.max(-1, Math.min(1, cos))) / 2, room: Math.min(dist(s, c), dist(b.p, c)) });
  }
  return out;
}
/** Swap the sharp corner at node i for an arc of radius r (as big as fits). */
export function roundCorner(path, i, r, exact) {
  const p = structuredClone(free(path)), k = corners(p).find((q) => q.i === i);
  if (!k) return null;
  const back = Math.min(r / Math.tan(k.half), k.room - (exact ? 0.02 : 0.05)), R = back * Math.tan(k.half);
  if (back < 0.02) return null;
  const A = [k.c[0] + k.u[0] * back, k.c[1] + k.u[1] * back], B = [k.c[0] + k.v[0] * back, k.c[1] + k.v[1] * back], w = [k.u[0] + k.v[0], k.u[1] + k.v[1]], l = Math.hypot(...w), mid = R / Math.sin(k.half) - R;
  const arc = { t: 'A', m: [k.c[0] + (w[0] / l) * mid, k.c[1] + (w[1] / l) * mid], p: B };
  if (i) { p.g[i - 1].p = A; p.g.splice(i, 0, arc); } else { p.g[p.g.length - 1].p = A; p.g.unshift(arc); p.s = A; }
  return p;
}

// ---------- crossings ----------
/** Where two segments cross, as [t on the first, u on the second], worked out exactly. */
export function crossings(s, g, s2, g2) {
  const N = g.t === 'L' ? 1 : 32, M = g2.t === 'L' ? 1 : 32, P = Array.from({ length: N + 1 }, (_, i) => at(s, g, i / N)), Q = Array.from({ length: M + 1 }, (_, i) => at(s2, g2, i / M)), out = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) {
    const a = P[i], b = P[i + 1], c = Q[j], d = Q[j + 1], rx = b[0] - a[0], ry = b[1] - a[1], qx = d[0] - c[0], qy = d[1] - c[1], den = rx * qy - ry * qx;
    if (Math.abs(den) < 1e-12) continue;
    const e = 0.02, t0 = ((c[0] - a[0]) * qy - (c[1] - a[1]) * qx) / den, u0 = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
    if (t0 < -e || t0 > 1 + e || u0 < -e || u0 > 1 + e) continue;
    let t = (i + t0) / N, u = (j + u0) / M;
    for (let k = 0; k < 8; k++) {
      const h = 1e-6, p = at(s, g, t), q = at(s2, g2, u), dp = at(s, g, t + h), dq = at(s2, g2, u + h);
      const px = (dp[0] - p[0]) / h, py = (dp[1] - p[1]) / h, vx = (dq[0] - q[0]) / h, vy = (dq[1] - q[1]) / h, fx = q[0] - p[0], fy = q[1] - p[1], D = px * vy - py * vx;
      if (Math.abs(D) < 1e-9) break;
      t += (fx * vy - fy * vx) / D; u += (fx * py - fy * px) / D;
    }
    if (t > -1e-6 && t < 1 + 1e-6 && u > -1e-6 && u < 1 + 1e-6 && dist(at(s, g, t), at(s2, g2, u)) < 1e-4 && !out.some((o) => Math.abs(o[0] - t) < 1e-6)) out.push([Math.max(0, Math.min(1, t)), Math.max(0, Math.min(1, u))]);
  }
  return out;
}
/** The nearest spot on any line: { path index, seg, t, p, d }. */
export function nearest(paths, q) {
  let best = null;
  paths.forEach((path, k) => segs(path).forEach(({ s, g, i }) => {
    const n = g.t === 'L' ? 1 : 32;
    for (let j = 0; j < n; j++) {
      const a = at(s, g, j / n), b = at(s, g, (j + 1) / n), w = dist(a, b) ** 2 || 1e-12, f = Math.max(0, Math.min(1, ((q[0] - a[0]) * (b[0] - a[0]) + (q[1] - a[1]) * (b[1] - a[1])) / w));
      const t = (j + f) / n, p = at(s, g, t), d = dist(p, q);
      if (!best || d < best.d) best = { k, i, t, p, d };
    }
  }));
  return best;
}
/** The piece of line under a tap, between the lines that cross it. `others` are lines that can't be trimmed but do cross. */
export function pieceAt(paths, q, others = []) {
  const n = nearest(paths, q);
  if (!n) return null;
  const { s, g } = segs(paths[n.k])[n.i], cuts = [0, 1];
  [...paths, ...others].forEach((o, k) => segs(o).forEach((z) => { if (k !== n.k || z.i !== n.i) for (const [t] of crossings(s, g, z.s, z.g)) cuts.push(t); }));
  const lo = Math.max(0, ...cuts.filter((t) => t <= n.t + 1e-9 && t < 1 - 1e-6)), hi = Math.min(...cuts.filter((t) => t > lo + 1e-7));
  return { ...n, lo, hi, show: part(s, g, lo, hi) };
}
export function trim(paths, { k, i, lo, hi }) {
  const path = whole(free(paths[k])), n = path.g.length, sg = segs(path), { s, g } = sg[i], out = [], pat = path.pat && { pat: path.pat };
  const pre = lo > 1e-6 ? part(s, g, 0, lo) : null, post = hi < 1 - 1e-6 ? part(s, g, hi, 1) : null;
  if (path.c) { // opening a loop leaves one line, starting after the gap
    const run = [...(post ? [post] : []), ...Array.from({ length: n - 1 }, (_, j) => sg[(i + 1 + j) % n]), ...(pre ? [pre] : [])];
    if (run.length) out.push({ id: path.id, ...pat, c: false, s: run[0].s, g: run.map((q) => q.g) });
  } else {
    const a = [...sg.slice(0, i), ...(pre ? [pre] : [])], b = [...(post ? [post] : []), ...sg.slice(i + 1)];
    if (a.length) out.push({ id: path.id, ...pat, c: false, s: a[0].s, g: a.map((q) => q.g) });
    if (b.length) out.push({ id: uid(), ...pat, c: false, s: b[0].s, g: b.map((q) => q.g) });
  }
  return [...paths.slice(0, k), ...out, ...paths.slice(k + 1)];
}
/** Join a new line onto open lines whose ends it touches, and close it when it comes back round. */
export function join(paths, path) {
  let p = whole(free(path)), rest = paths;
  const end = (q) => q.g[q.g.length - 1].p;
  const flip = (q) => { const st = [q.s, ...q.g.map((g) => g.p)]; return { ...q, s: st[st.length - 1], g: q.g.map((g, i) => (g.t === 'C' ? { t: 'C', a: g.b, b: g.a, p: st[i] } : { ...g, p: st[i] })).reverse() }; };
  for (let go = !p.c; go;) {
    go = false;
    for (const o of rest) {
      if (o.c) continue;
      const q = [[end(p), o.s, 0, 0], [end(p), end(o), 0, 1], [p.s, o.s, 1, 0], [p.s, end(o), 1, 1]].find(([a, b]) => dist(a, b) < 1e-4);
      if (!q) continue;
      const a = q[2] ? flip(p) : p, b = q[3] ? flip(o) : o;
      const pat = p.pat || o.pat;
      p = { id: p.id, c: false, s: a.s, g: [...a.g, ...b.g], ...(pat && { pat }) };
      rest = rest.filter((z) => z !== o);
      go = true;
      break;
    }
  }
  if (!p.c && p.g.length > 1 && dist(p.s, end(p)) < 1e-4) { p = { ...p, c: true }; p.g[p.g.length - 1] = { ...p.g[p.g.length - 1], p: p.s }; }
  return [...rest, p];
}

// ---------- patterns ----------
export const hasPat = (p) => !!p?.pat && p.pat.k !== 'none';
/** Every copy a line's pattern makes, the line itself first. */
export function repeated(path) {
  if (!hasPat(path)) return path.words ? [{ ...path, pat: undefined }] : [path];
  const { pat, gen, ...p } = path;
  return copies({ pat }).map((m, i) => (i ? mapped(p, (q) => app(m, q[0], q[1])) : p));
}
/** All the lines on a page with their patterns drawn out. Copies of open lines join up where their ends meet. */
export const expand = (paths) => paths.flatMap((p) => (p.words ? repeated(p).flatMap(letters) : !hasPat(p) ? [p] : p.c ? repeated(p) : repeated(p).reduce((l, q) => join(l, q), [])));

// ---------- words ----------
// Words are a box { words: { text, font, bend, gap, w, h, l: letter outlines round the box's middle } }, so they move and turn like any shape.
/** `size` is how tall the box is. `loops` come from the studio's text tool, with y down. */
export function wordPath(words, loops, { id = uid(), c = [0, 0], k = 1, deg = 0, pat }) {
  const b = bounds(loops.map((l) => flatten(l, [1, 0, 0, 1, 0, 0], 0.05))), at = ([x, y]) => [F(x - b.cx), F(b.cy - y)];
  const l = loops.map((q) => { const g = fromFlat(q); return mapped(g, at); });
  return moved({ id, ...poly(rect(b.w, b.h)), words: { ...words, w: b.w, h: b.h, l }, ...(pat && { pat }) }, { d: c, k, deg });
}
/** From the letters' own space to the page, read off the box's corners. */
function wordMap({ s, g, words: { w, h } }) {
  const a = s, b = g[0].p, d = g[2].p, x = [(b[0] - a[0]) / w, (b[1] - a[1]) / w], y = [(d[0] - a[0]) / h, (d[1] - a[1]) / h], o = [(b[0] + d[0]) / 2, (b[1] + d[1]) / 2];
  return (p) => [o[0] + p[0] * x[0] + p[1] * y[0], o[1] + p[0] * x[1] + p[1] * y[1]];
}
export const wordAt = (p) => ({ c: [(p.g[0].p[0] + p.g[2].p[0]) / 2, (p.g[0].p[1] + p.g[2].p[1]) / 2], k: dist(p.s, p.g[0].p) / p.words.w, deg: (Math.atan2(p.g[0].p[1] - p.s[1], p.g[0].p[0] - p.s[0]) * 180) / PI });
export const letters = (p) => { const f = wordMap(p); return p.words.l.map((l) => mapped({ c: true, s: l.s, g: l.g }, f)); };
/** Narrow strips across letters like O and A, left standing when words are cut right through. */
export function islands(paths) {
  const out = [];
  for (const path of paths) if (path.words) {
    const ls = path.words.l.map((l) => ({ p: points(l), b: box([l]) })), k = wordAt(path).k, w = Math.max(0.8, path.words.h * k * 0.03) / k / 2;
    const isIn = (q, l) => { let c = false; for (let i = 0, j = l.length - 1; i < l.length; j = i++) { const a = l[i], b = l[j]; if ((a[1] > q[1]) !== (b[1] > q[1]) && q[0] < ((b[0] - a[0]) * (q[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
    for (const a of ls) {
      const over = ls.filter((b) => b !== a && isIn(a.p[0], b.p));
      if (over.length % 2 === 0) continue;
      const o = over[0].b, x = (a.b[0] + a.b[2]) / 2, strip = poly([[x - w, o[1] - 0.2], [x + w, o[1] - 0.2], [x + w, o[3] + 0.2], [x - w, o[3] + 0.2]]);
      for (const q of repeated(path)) { const f = wordMap(q), m = mapped(strip, f); out.push([m.s, ...m.g.slice(0, 3).map((g) => g.p)]); }
    }
  }
  return out;
}
