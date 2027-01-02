// Textures: bricks, shingles, scales and so on, laid over a side of a build and then pressed in or raised.
// Each little tile is a real solid. Tiles are laid out flat in millimetres (s along, t up, h out of the side),
// trimmed to the side's outline, bent onto its surface, and joined to or cut from the build by Manifold.
import { CS, M, MeshT, T, initKernel, scoped } from '../kernel.js';
import { cross, dot, frameOf, unit } from './place.js';

export { initKernel, scoped };
export const DEEPEST = 1; // mm either way: enough to see, little enough to print cleanly
const GAP = 0.9, SINK = 0.3, KEEP = 0.8; // room between tiles, how far they reach into the build, wall always left behind a pressed texture
const sum = (l) => l.reduce((a, b) => a + b, 0);

/** The same "random" number every time for a given place, so a texture never changes by itself. */
const rnd = (i, j, k = 0) => { let x = (Math.imul(i | 0, 374761393) + Math.imul(j | 0, 668265263) + Math.imul(k, 1274126177)) | 0; x = Math.imul(x ^ (x >>> 13), 1274126177); return ((x ^ (x >>> 16)) >>> 0) / 4294967296; };
const mod = (a, n) => ((a % n) + n) % n;

// ---------- outlines ----------
const areaOf = (p) => sum(p.map((a, i) => { const b = p[(i + 1) % p.length]; return (a[0] * b[1] - a[1] * b[0]) / 2; }));
const midOf = (p) => { const A = areaOf(p) || 1e-9; let x = 0, y = 0; p.forEach((a, i) => { const b = p[(i + 1) % p.length], c = a[0] * b[1] - a[1] * b[0]; x += (a[0] + b[0]) * c; y += (a[1] + b[1]) * c; }); return [x / (6 * A), y / (6 * A)]; };
const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
/** Keep the part of a convex outline on one side of a line: where n·p <= d. */
function trim(p, nx, ny, d) {
  const out = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length], u = a[0] * nx + a[1] * ny - d, v = b[0] * nx + b[1] * ny - d;
    if (u <= 0) out.push(a);
    if ((u < 0 && v > 0) || (u > 0 && v < 0)) { const t = u / (u - v); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}
/** A convex outline drawn in by e, one corner for each corner, or null if nothing is left. */
function inset(p, e) {
  const n = p.length, L = p.map((a, i) => { const b = p[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, N = [(b[1] - a[1]) / l, (a[0] - b[0]) / l]; return [N[0], N[1], N[0] * a[0] + N[1] * a[1] - e]; });
  const q = p.map((a, i) => { const u = L[mod(i - 1, n)], v = L[i], D = u[0] * v[1] - u[1] * v[0]; return Math.abs(D) < 0.02 ? [a[0] - v[0] * e, a[1] - v[1] * e] : [(u[2] * v[1] - u[1] * v[2]) / D, (u[0] * v[2] - u[2] * v[0]) / D]; });
  return p.every((a, i) => { const b = p[(i + 1) % n], c = q[i], d = q[(i + 1) % n]; return (b[0] - a[0]) * (d[0] - c[0]) + (b[1] - a[1]) * (d[1] - c[1]) > 0; }) && areaOf(q) > 0 ? q : null;
}
const shrink = (p, k, m = midOf(p)) => p.map((a) => [m[0] + (a[0] - m[0]) * k, m[1] + (a[1] - m[1]) * k]);
/** Cut the corners of an outline so it looks worn round. */
const soften = (p) => p.flatMap((a, i) => { const b = p[(i + 1) % p.length]; return [[a[0] + (b[0] - a[0]) * 0.25, a[1] + (b[1] - a[1]) * 0.25], [a[0] + (b[0] - a[0]) * 0.75, a[1] + (b[1] - a[1]) * 0.75]]; });
const ring = (n, f) => Array.from({ length: n }, (_, i) => f((i * 2 * Math.PI) / n, i));
const HEART = (r) => ring(28, (a) => [(r * 16 * Math.sin(a) ** 3) / -17, (r * (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a) + 2)) / 17]);
const STAR = (r) => ring(10, (a, i) => [-Math.sin(a) * r * (i % 2 ? 0.5 : 1), Math.cos(a) * r * (i % 2 ? 0.5 : 1)]);
const FLOWER = (r) => ring(50, (a) => { const q = r * (0.5 + 0.5 * Math.sqrt(Math.abs(Math.cos(2.5 * a)))); return [-Math.sin(a) * q, Math.cos(a) * q]; });

// ---------- solids, still flat ----------
class Heap {
  constructor(d) { this.v = []; this.f = []; this.d = Math.abs(d); this.up = d > 0; }
  pt(s, t, z) { this.v.push(s, t, this.up ? z : -z); return this.v.length / 3 - 1; }
  tri(a, b, c) { if (this.up) this.f.push(a, b, c); else this.f.push(a, c, b); }
  /** Rings of points from the bottom up, closed underneath and capped with a point in the middle. rings: [[outline, height or heights]]. */
  loft(rings, cap) {
    const n = rings[0][0].length, id = [[rings[0][0], -SINK], ...rings].map(([p, z]) => p.map((q, i) => this.pt(q[0], q[1], z.length ? z[i] : z)));
    for (let r = 1; r < id.length; r++) for (let i = 0; i < n; i++) { const j = (i + 1) % n; this.tri(id[r - 1][i], id[r - 1][j], id[r][j]); this.tri(id[r - 1][i], id[r][j], id[r][i]); }
    const [p, z] = rings[rings.length - 1], m = midOf(p), m0 = midOf(rings[0][0]), top = this.pt(m[0], m[1], cap ?? (z.length ? sum(z) / n : z)), bot = this.pt(m0[0], m0[1], -SINK), l = id[id.length - 1];
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; this.tri(l[i], l[j], top); this.tri(id[0][j], id[0][i], bot); }
  }
  /** A flat-topped tile with sloping sides, which print without support on a wall. */
  tile(p, { b = Math.min(0.35, this.d / 2), z = this.d } = {}) {
    const q = inset(p, b);
    if (q) this.loft([[p, 0], [q, typeof z === 'function' ? q.map(z) : z]]); else this.loft([[p, 0], [shrink(p, 0.5), this.d / 2]]);
  }
  /** A pillow: round over the top. */
  pillow(p, k = [[0.97, 0.45], [0.86, 0.8], [0.6, 0.97]]) { const m = midOf(p); this.loft([[p, 0], ...k.map(([e, z]) => [shrink(p, e, m), z * this.d])], this.d); }
  /** A rounded bar standing between two heights. */
  bar(s0, s1, a, b) { const m = (s0 + s1) / 2, w = (s1 - s0) / 2; this.loft([[1, 0], [0.9, 0.5], [0.7, 0.8], [0.4, 0.97]].map(([e, z]) => [rect(m - w * e, a, m + w * e, b), z * this.d]), this.d); }
  /** A long strip between two lines, lo and hi: [[s, t], ...]. za and zb: how high its lower and upper edges stand. */
  strip(lo, hi, za = this.d, zb = this.d, b = 0.2) {
    const rows = lo.map((p, i) => { const q = hi[i], c = Math.min(b, (q[1] - p[1]) * 0.3); return [[p, -SINK], [p, 0], [[p[0], p[1] + c], za], [[q[0], q[1] - c], zb], [q, 0], [q, -SINK]].map(([a, z]) => this.pt(a[0], a[1], z)); });
    for (let i = 1; i < rows.length; i++) for (let k = 0; k < 6; k++) { const j = (k + 1) % 6, [A, B] = [rows[i - 1], rows[i]]; this.tri(A[j], A[k], B[k]); this.tri(A[j], B[k], B[j]); }
    const A = rows[0], B = rows[rows.length - 1];
    for (const [x, y, w] of [[0, 1, 4], [0, 4, 5], [1, 2, 3], [1, 3, 4]]) { this.tri(A[x], A[y], A[w]); this.tri(B[x], B[w], B[y]); }
  }
}

// ---------- laying tiles out ----------
// G, the side: { s0, s1, t0, t1, ps, pt, st, fit }. ps and pt: how far round until it meets itself (0: it doesn't).
// st(t): how wide the side is there compared with its middle, as a cone is narrower near its tip. fit: whole rows from edge to edge.
/** Rows h apart: f(row number, middle). */
function rows(G, h, f, even) {
  if (G.pt) { let n = Math.max(2, Math.round(G.pt / h)); if (even && n % 2) n++; for (let j = 0; j < n; j++) f(j, (j + 0.5) * (G.pt / n), G.pt / n, n); return; }
  const H = G.t1 - G.t0 + GAP, p = G.fit ? H / Math.max(1, Math.round(H / h)) : h, o = G.fit ? G.t0 - GAP / 2 : -GAP / 2;
  for (let j = Math.floor((G.t0 - o) / p) - 1; o + j * p < G.t1 + p; j++) f(j, o + (j + 0.5) * p, p, 0);
}
/** Places along a row, w apart: f(number, middle, width in mm, width in s). same: as many in every row, so rows interlock. */
function along(G, t, w, off, f, same) {
  const k = Math.max(0.02, G.st(t));
  if (G.ps) {
    const n = Math.round((G.ps * (same ? 1 : k)) / w);
    if (n < 3 || ((G.ps * k) / n < Math.max(1.7, w * 0.35))) return;
    for (let i = 0; i < n; i++) f(i, mod(i + off, n) * (G.ps / n) + G.ps / n / 2, (G.ps * k) / n, G.ps / n, k);
  } else {
    const W = G.s1 - G.s0 + GAP, n = Math.max(1, Math.round(W / w)), p = W / n;
    if (p * k < Math.max(1.7, w * 0.35)) return;
    for (let i = -2; i <= n + 1; i++) f(i, G.s0 - GAP / 2 + (i + 0.5 + off) * p, p * k, p, k);
  }
}
const grid = (G, w, h, f, { same, even, off = (j) => mod(j, 2) / 2 } = {}) => rows(G, h, (j, t, ch) => along(G, t, w, off(j), (i, s, cw, ps, k) => f({ i, j, s, t, cw, ch, k, at: (p) => p.map(([x, y]) => [s + x / k, t + y]) }), same), even);
/** Tiles that fill the space round scattered middles, like paving stones. */
function cells(G, w, h, jig, f) {
  const P = [];
  grid(G, w, h, ({ i, j, s, t, cw, ch, k }) => P.push({ s: s + ((rnd(i, j) - 0.5) * jig * cw) / k, t: t + (rnd(i, j, 1) - 0.5) * jig * ch, k, i, j }), { even: true });
  const gap = (d, p) => (p ? d - p * Math.round(d / p) : d), R = 2.6 * Math.max(w, h);
  P.sort((a, b) => a.t - b.t);
  P.forEach((c) => {
    let p = rect(-w * 1.2, -h * 1.2, w * 1.2, h * 1.2);
    for (const q of P) {
      if (q === c) continue;
      const y = gap(q.t - c.t, G.pt); if (Math.abs(y) > R) continue;
      const x = gap(q.s - c.s, G.ps), k = (q.k + c.k) / 2; if (Math.abs(x * k) > R) continue;
      const X = x * k, l = Math.hypot(X, y); // the same dividing line from both sides, in this tile's own millimetres
      p = trim(p, (X / l) * (k / c.k), y / l, (l - GAP) / 2);
      if (p.length < 3) return;
    }
    p = p.filter((a, i) => { const b = p[(i + 1) % p.length]; return Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.05; });
    if (p.length > 2 && areaOf(p) > 1.2) f(p, (p) => p.map(([x, y]) => [c.s + x / c.k, c.t + y]), c);
  });
}
/** Long lines along the side. line(s, t): where the line at height t has got to at s. */
function lines(G, h, dx, heap, line, make) {
  const per = G.ps, a = per ? 0 : G.s0 - 1, L = per || G.s1 - G.s0 + 2, n = Math.max(2, Math.ceil(L / dx)), half = per ? Math.ceil(n / 2) : n;
  rows(G, h, (j, t, p) => {
    for (const [g, x0, x1] of per ? [[0, 0, half], [1, half, n]] : [[0, 0, n]]) {
      const S = []; for (let i = x0; i <= x1; i++) S.push(a + (L * i) / n + (per && i === x1 ? 0.04 : 0)); // the ends overlap a hair, so a line round a tower has no gap
      make(heap(mod(j, 2) * 2 + g), S.map((s) => [s, line(s, t - p / 2, 1)]), S.map((s) => [s, line(s, t + p / 2, -1)]), j);
    }
  }, true);
}
const lift = (l, d) => l.map(([s, t]) => [s, t + d]);

/** How to lay each texture; their names are in texlist.js. k: bigger or smaller. H(n): the n-th heap; tiles in one heap must not touch. */
export const TEXTURES = {
  brick: (G, k, H) => grid(G, 8 * k, 4 * k, (c) => H(0).tile(c.at(rect((GAP - c.cw) / 2, (GAP - c.ch) / 2, (c.cw - GAP) / 2, (c.ch - GAP) / 2))), { even: true }),
  blocks: (G, k, H) => grid(G, 13 * k, 6.5 * k, (c) => {
    const x = c.cw / 2, y = (c.ch - GAP) / 2, cut = rnd(c.i, c.j) < 0.45 ? (rnd(c.i, c.j, 2) - 0.5) * 0.3 * c.cw : null, b = { b: Math.min(0.6, H(0).d * 0.7) };
    for (const [l, r] of cut === null ? [[-x, x]] : [[-x, cut], [cut, x]]) H(0).tile(c.at(rect(l + GAP / 2, -y, r - GAP / 2, y)), b);
  }, { even: true, off: (j) => [0, 0.5, 0.22, 0.68][mod(j, 4)] }),
  stone: (G, k, H) => cells(G, 6.5 * k, 5 * k, 0.75, (p, at, c) => H(0).pillow(at(soften(p)), [[0.94, 0.5 + 0.2 * rnd(c.i, c.j, 3)], [0.8, 0.82], [0.5, 0.96]])),
  siding: (G, k, H) => lines(G, 4.5 * k, 400, H, (s, t, e) => t - e * 0.02, (h, lo, hi) => h.strip(lo, hi, h.d, h.d * 0.15, 0.15)),
  shingles: (G, k, H) => grid(G, 5.5 * k, 5 * k, (c) => { const x = (c.cw - 0.8) / 2, y = c.ch / 2, h = H(mod(c.j, 2)); h.tile(c.at(rect(-x, -y - 0.02, x, y + 0.02)), { b: 0.15, z: ([, t]) => h.d * (1 - 0.8 * Math.max(0, Math.min(1, (t - c.t + y) / c.ch))) }); }, { even: true }),
  scales: (G, k, H) => grid(G, 6 * k, 4 * k, (c) => {
    const x = (c.cw - 0.5) / 2, r = Math.min(x, c.ch), h = H(mod(c.j, 2)), y0 = -c.ch / 2, arc = ring(16, (a) => a).filter((_, i) => i <= 8).map((a) => [-x * Math.cos(a), y0 + r - r * Math.sin(a)]);
    h.tile(c.at([...arc, [x, y0 + c.ch * 1.75], [-x, y0 + c.ch * 1.75]]), { b: 0.15, z: ([, t]) => h.d * (1 - 0.9 * Math.max(0, Math.min(1, (t - c.t - y0) / (c.ch * 1.75)))) });
  }, { even: true }),
  wood: (G, k, H) => {
    const p = 2.3 * k, R = 2 * k, knots = [], gap = (d, q) => (q ? d - q * Math.round(d / q) : d), two = Math.PI * 2, long = G.ps || 46 * k, near = Math.max(1, Math.round(long / (23 * k)));
    rows(G, p, (j, t, q) => { if (mod(j, 9) === 4) along(G, t, 42 * k, mod(j, 2) / 2 + rnd(j, 5) * 0.3, (i, s) => knots.push({ s, t: t - q / 2 })); }, true);
    const line = (s, t, e) => { let y = t + 0.5 * k * Math.sin((two * near * s) / long + t * 0.35); for (const n of knots) { const a = gap(t - n.t, G.pt); y += (Math.abs(a) < 1e-6 ? e : Math.sign(a)) * R * Math.exp(-Math.abs(a) / (6 * k) - (gap(s - n.s, G.ps) / (5 * k)) ** 2); } return y; };
    lines(G, p, 1.1, H, line, (h, lo, hi) => h.strip(lift(lo, 0.38), lift(hi, -0.38), h.d, h.d, 0.15));
    for (const n of knots) H(4).pillow(ring(20, (a) => [n.s + 2.6 * k * Math.cos(a), n.t + 0.5 * k * Math.sin((two * near * n.s) / long + n.t * 0.35) + 1.05 * k * Math.sin(a)]));
  },
  cross: (G, k, H) => grid(G, 5 * k, 2.5 * k, (c) => { const p = inset([[-c.cw / 2, 0], [0, -c.ch], [c.cw / 2, 0], [0, c.ch]], GAP / 2); if (p) H(0).tile(c.at(p)); }, { same: true, even: true }),
  honey: (G, k, H) => cells(G, 5.6 * k, 4.85 * k, 0, (p, at) => H(0).tile(at(p))),
  basket: (G, k, H) => grid(G, 6.4 * k, 6.4 * k, (c) => { const x = c.cw / 2, y = c.ch / 2, g = GAP / 2; for (const q of [-1, 1]) { const u = q < 0 ? [-1, 0] : [0, 1]; H(0).tile(c.at(mod(c.i + c.j, 2) ? rect(-x + g, u[0] * y + g, x - g, u[1] * y - g) : rect(u[0] * x + g, -y + g, u[1] * x - g, y - g))); } }, { same: true, even: true, off: () => 0 }),
  ridges: (G, k, H) => {
    const a = G.pt ? 0 : G.t0 - 1, L = G.pt || G.t1 - G.t0 + 2, n = G.pt ? 2 : 1; // round a donut a ridge is two halves, so it can close on itself
    along(G, (G.t0 + G.t1) / 2, 3 * k, 0, (i, s, cw, ps) => { const x = (ps * (1 - GAP / cw)) / 2; for (let g = 0; g < n; g++) H(g).bar(s - x, s + x, a + (L * g) / n, a + (L * (g + 1)) / n + (G.pt ? 0.04 : 0)); }, true);
  },
  waves: (G, k, H) => { const n = G.ps ? Math.max(2, Math.round(G.ps / (11 * k))) / G.ps : 1 / (11 * k), A = 1.3 * k; lines(G, 3.2 * k, 0.9, H, (s, t) => t + A * Math.sin(2 * Math.PI * n * s), (h, lo, hi) => h.strip(lift(lo, 0.55), lift(hi, -0.55), h.d, h.d, 0.35)); },
  dots: (G, k, H) => grid(G, 4.6 * k, 4 * k, (c) => { const r = Math.min(1.45 * k, c.cw / 2 - 0.4); H(0).pillow(c.at(ring(16, (a) => [r * Math.cos(a), r * Math.sin(a)]))); }, { even: true }),
  hearts: (G, k, H) => grid(G, 7.5 * k, 6.5 * k, (c) => shape(H(0), c, HEART(2.8 * k * Math.min(1, c.cw / (7 * k)))), { even: true }),
  stars: (G, k, H) => grid(G, 7.5 * k, 6.5 * k, (c) => shape(H(0), c, STAR(3.1 * k * Math.min(1, c.cw / (7 * k)))), { even: true }),
  flowers: (G, k, H) => grid(G, 7.5 * k, 6.5 * k, (c) => shape(H(0), c, FLOWER(3 * k * Math.min(1, c.cw / (7 * k)))), { even: true }),
};
const shape = (h, c, p) => h.loft([[c.at(p), 0], [c.at(shrink(p, 0.86, [0, 0])), h.d]]);

/** Cut every triangle along evenly spaced lines across one direction (0: s, 1: t), so flat tiles can follow a curve. */
function sliced(v, f, step, x) {
  const V = Array.from(v), F = [], made = new Map();
  const on = (a, b, k) => { // the point where edge a-b crosses line k, the same one for both triangles beside it
    if (a > b) [a, b] = [b, a];
    const key = `${a},${b},${k}`; let q = made.get(key);
    if (q === undefined) { const u = V[a * 3 + x], w = (k * step - u) / (V[b * 3 + x] - u); q = V.length / 3; for (let j = 0; j < 3; j++) V.push(j === x ? k * step : V[a * 3 + j] + (V[b * 3 + j] - V[a * 3 + j]) * w); made.set(key, q); }
    return q;
  };
  for (let t = 0; t < f.length; t += 3) {
    const T3 = [f[t], f[t + 1], f[t + 2]], c = T3.map((q) => V[q * 3 + x] / step), a = Math.floor(Math.min(...c) + 1e-4), b = Math.ceil(Math.max(...c) - 1e-4);
    if (b - a < 2) { F.push(...T3); continue; }
    for (let k = a; k < b; k++) {
      const p = [];
      for (let j = 0; j < 3; j++) {
        const q = T3[j], r = T3[(j + 1) % 3], u = c[j], w = c[(j + 1) % 3], side = (z) => (Math.abs(z - Math.round(z)) < 1e-4 ? Math.round(z) : z), U = side(u), W = side(w);
        if (U >= k && U <= k + 1) p.push(q);
        for (const g of W > U ? [k, k + 1] : [k + 1, k]) if ((U < g && W > g) || (U > g && W < g)) p.push(on(q, r, g));
      }
      for (let j = 2; j < p.length; j++) F.push(p[0], p[j - 1], p[j]);
    }
  }
  return { v: V, f: F };
}
const solid = (v, f) => T(new M(new MeshT({ numProp: 3, vertProperties: Float32Array.from(v), triVerts: Uint32Array.from(f) })));
const prism = (c, a, b) => T(T(c.extrude(b - a)).translate([0, 0, a]));

/** One side's texture as a list of plain meshes, ready to join or cut. G also has { tris, strips, cuts, step, bend }. */
export function layer(G, { k, d, size = 1 }) {
  const heaps = [], H = (n) => (heaps[n] ||= new Heap(d)), D = Math.abs(d), up = d > 0;
  const shift = (l, x, y) => l.map((p) => p.map((q) => [q[0] + x, q[1] + y]));
  let area = T(T(T(new CS(G.tris, 'NonZero')).offset(0.01, 'Miter', 2)).simplify(0.002));
  const round = (c) => { let all = c; for (const [p, x, y] of [[G.ps, 1, 0], [G.pt, 0, 1]]) if (p) all = T(CS.union([all, T(all.translate([x * p, y * p])), T(all.translate([-x * p, -y * p]))])); return all; };
  area = T(round(area).offset(up ? -0.03 : -0.6, 'Miter', 2));
  if (!up && G.cuts.length) area = T(area.subtract(round(T(new CS(G.cuts, 'NonZero')))));
  if (G.ps) { // at the very tip of a cone or a ball there is no room for tiles
    const n = 400, H1 = (G.t1 - G.t0) / n, thin = []; let from = null;
    for (let i = 0; i <= n + 1; i++) { const t = G.t0 + i * H1, bad = i <= n && (G.st(t) * G.ps) / (2 * Math.PI) < (up ? 1.5 : D + 1.6); if (bad && from === null) from = t; if (!bad && from !== null) { thin.push(rect(-G.ps - 9, from - H1 - (i < 3 ? 3 : 0), 2 * G.ps + 9, t + (i > n - 1 ? 3 : 0))); from = null; } }
    if (thin.length) area = T(area.subtract(T(new CS(thin, 'NonZero'))));
  }
  if (area.isEmpty()) return [];
  let room = prism(area, up ? -SINK - 0.1 : -D - 0.1, up ? D + 0.1 : SINK + 0.1);
  if (up && G.strips.length) room = T(M.union([room, prism(round(T(new CS(G.strips, 'NonZero'))), -0.02, D + 0.1)]));
  TEXTURES[k](G, size, H);
  const out = [];
  for (const h of heaps) {
    if (!h?.f.length) continue;
    let s = solid(h.v, h.f);
    s = T(s.intersect(room));
    if (s.isEmpty()) continue;
    const m = s.getMesh(), n = m.numProp;
    let q = { v: [], f: m.triVerts };
    for (let i = 0; i < m.numVert; i++) for (let j = 0; j < 3; j++) q.v.push(m.vertProperties[i * n + j]);
    G.step.forEach((w, x) => { if (w) q = sliced(q.v, q.f, w, x); });
    const v = new Float32Array(q.v.length);
    for (let i = 0; i < v.length; i += 3) v.set(G.bend(q.v[i], q.v[i + 1], q.v[i + 2]), i);
    out.push({ v, f: Uint32Array.from(q.f), up });
  }
  return out;
}

/** The separate pieces of a mesh, biggest first: [{ f: triangles, v: volume }]. */
function pieces({ numVert, numProp: n, vertProperties: p, triVerts: f }) {
  const up = Uint32Array.from({ length: numVert }, (_, i) => i), top = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  for (let t = 0; t < f.length; t += 3) { const a = top(f[t]); up[top(f[t + 1])] = a; up[top(f[t + 2])] = a; }
  const all = new Map();
  for (let t = 0; t < f.length; t += 3) {
    const k = top(f[t]), a = f[t] * n, b = f[t + 1] * n, c = f[t + 2] * n; let g = all.get(k); if (!g) all.set(k, (g = { f: [], v: 0 }));
    g.f.push(f[t], f[t + 1], f[t + 2]);
    g.v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return [...all.values()].sort((a, b) => b.v - a.v);
}

/** The build with its layers joined on or cut out. Works on plain meshes; null if the build itself is not a clean solid. */
export function dress(body, layers) {
  return scoped(() => {
    const q = new MeshT({ numProp: 3, vertProperties: body.pos, triVerts: body.idx });
    q.merge();
    let s;
    try { s = T(new M(q)); } catch { return null; }
    if (s.status() !== 'NoError' || s.isEmpty()) return null;
    const get = (up) => layers.filter((l) => l.up === up).map((l) => solid(l.v, l.f)), out = get(false), on = get(true);
    const whole = pieces(s.getMesh()).length;
    if (out.length) s = T(M.difference([s, ...out]));
    if (on.length) s = T(M.union([s, ...on]));
    const m = s.getMesh(), n = m.numProp, pos = new Float32Array(m.numVert * 3), bits = pieces(m);
    for (let i = 0; i < m.numVert; i++) for (let j = 0; j < 3; j++) pos[i * 3 + j] = m.vertProperties[i * n + j];
    if (bits.length > whole) return { pos, idx: Uint32Array.from(bits.slice(0, whole).flatMap((b) => b.f)) }; // leave out crumbs cut loose at a sharp corner
    return { pos, idx: m.triVerts.slice() };
  });
}

/** Spread a mesh out so that sharp edges look sharp and round sides look round. */
export function shaded({ pos, idx }) {
  const nt = idx.length / 3, N = new Float32Array(idx.length), nv = pos.length / 3, count = new Uint32Array(nv + 1);
  for (let t = 0; t < nt; t++) {
    const [a, b, c] = [idx[t * 3] * 3, idx[t * 3 + 1] * 3, idx[t * 3 + 2] * 3], u = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]], v = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]];
    N.set([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], t * 3);
  }
  const U = new Float32Array(N.length);
  for (let t = 0; t < N.length; t += 3) { const l = Math.hypot(N[t], N[t + 1], N[t + 2]) || 1; for (let j = 0; j < 3; j++) U[t + j] = N[t + j] / l; }
  for (const i of idx) count[i + 1]++;
  for (let i = 0; i < nv; i++) count[i + 1] += count[i];
  const at = count.slice(), fan = new Uint32Array(idx.length);
  for (let c = 0; c < idx.length; c++) fan[at[idx[c]]++] = (c / 3) | 0;
  const P = new Float32Array(idx.length * 3), Q = new Float32Array(idx.length * 3);
  for (let c = 0; c < idx.length; c++) {
    const t = ((c / 3) | 0) * 3, i = idx[c]; let x = 0, y = 0, z = 0;
    for (let k = count[i]; k < count[i + 1]; k++) { const q = fan[k] * 3; if (U[q] * U[t] + U[q + 1] * U[t + 1] + U[q + 2] * U[t + 2] > 0.9) { x += N[q]; y += N[q + 1]; z += N[q + 2]; } }
    const l = Math.hypot(x, y, z) || 1;
    P.set([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], c * 3); Q.set([x / l, y / l, z / l], c * 3);
  }
  return { pos: P, nor: Q };
}

/** Which separate part of the plain mesh `m` each corner of a textured mesh belongs to, spread out like shaded() does it. */
export function owners({ pos, idx }, m) {
  const key = (P, i) => `${Math.round(P[i * 3] * 500)},${Math.round(P[i * 3 + 1] * 500)},${Math.round(P[i * 3 + 2] * 500)}`, known = new Map();
  for (const f of m.faces) for (let i = f.a; i < f.a + f.n; i++) known.set(key(m.pos, m.idx[i]), f.s);
  const n = pos.length / 3, ids = new Map(), rep = new Uint32Array(n), up = Uint32Array.from({ length: n }, (_, i) => i), top = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  for (let i = 0; i < n; i++) { const k = key(pos, i); if (!ids.has(k)) ids.set(k, i); rep[i] = ids.get(k); }
  for (let t = 0; t < idx.length; t += 3) { const a = top(rep[idx[t]]); up[top(rep[idx[t + 1]])] = a; up[top(rep[idx[t + 2]])] = a; }
  const votes = new Map(); // corners the texture left alone say which part they are on
  for (let i = 0; i < n; i++) { const s = known.get(key(pos, i)); if (s === undefined) continue; const g = top(rep[i]), v = votes.get(g) || votes.set(g, []).get(g); v[s] = (v[s] || 0) + 1; }
  const won = new Map([...votes].map(([g, v]) => [g, v.reduce((b, c, s) => (c > (v[b] || 0) ? s : b), 0)]));
  return Uint16Array.from(idx, (i) => won.get(top(rep[i])) ?? 0);
}

/** Whose color each corner of a textured mesh gets, where the plain mesh `ref` (three corners a triangle) says so inside some boxes: that of the nearest plain triangle. */
export function recolored({ pos, of }, ref, boxes) {
  const out = of ? Uint16Array.from(of) : new Uint16Array(pos.length / 3), R = ref.pos, S = 3, G = 1.3, cells = new Map(), in1 = (p) => boxes.some((b) => p.every((v, j) => v > b[j] - G && v < b[j + 3] + G));
  const tri = Array.from({ length: R.length / 9 }, (_, t) => { const c = [0, 3, 6].map((j) => [R[t * 9 + j], R[t * 9 + j + 1], R[t * 9 + j + 2]]); return { c, h: ref.of[t * 3], lo: [0, 1, 2].map((j) => Math.min(c[0][j], c[1][j], c[2][j]) - G), hi: [0, 1, 2].map((j) => Math.max(c[0][j], c[1][j], c[2][j]) + G) }; });
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const far = (p, [a, b, c]) => { // squared distance to a triangle
    const u = sub(b, a), v = sub(c, a), w = sub(p, a), uu = dot(u, u), uv = dot(u, v), vv = dot(v, v), wu = dot(w, u), wv = dot(w, v), D = uu * vv - uv * uv;
    if (D > 1e-12) { const s = (vv * wu - uv * wv) / D, t = (uu * wv - uv * wu) / D; if (s >= 0 && t >= 0 && s + t <= 1) { const q = [0, 1, 2].map((j) => w[j] - s * u[j] - t * v[j]); return dot(q, q); } }
    return Math.min(...[[a, b], [b, c], [c, a]].map(([x, y]) => { const e = sub(y, x), z = sub(p, x), k = Math.max(0, Math.min(1, dot(z, e) / (dot(e, e) || 1))), q = [0, 1, 2].map((j) => z[j] - k * e[j]); return dot(q, q); }));
  };
  for (let t = 0; t < pos.length; t += 9) {
    const p = [0, 1, 2].map((j) => (pos[t + j] + pos[t + 3 + j] + pos[t + 6 + j]) / 3);
    if (!in1(p)) continue;
    const k = p.map((v) => Math.floor(v / S)), key = k.join();
    let l = cells.get(key);
    if (!l) cells.set(key, (l = tri.filter((q) => k.every((v, j) => q.lo[j] <= (v + 1) * S && q.hi[j] >= v * S))));
    let best = Infinity, h = -1;
    for (const q of l) { const d = far(p, q.c); if (d < best) { best = d; h = q.h; } }
    if (h >= 0) out.fill(h, t / 3, t / 3 + 3);
  }
  return out;
}

/** How many of these spots lie on any of these meshes. */
export function beside(spots, meshes, near) {
  let n = 0;
  const sub = (P, a, b) => [P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]];
  for (const p of spots) {
    search: for (const { positions: P, indices: I } of meshes) for (let i = 0; i < I.length; i += 3) {
      const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3;
      if ([0, 1, 2].some((j) => p[j] < Math.min(P[a + j], P[b + j], P[c + j]) - near || p[j] > Math.max(P[a + j], P[b + j], P[c + j]) + near)) continue;
      const u = sub(P, b, a), v = sub(P, c, a), w = [p[0] - P[a], p[1] - P[a + 1], p[2] - P[a + 2]], uu = dot(u, u), uv = dot(u, v), vv = dot(v, v), wu = dot(w, u), wv = dot(w, v), D = uu * vv - uv * uv;
      if (D < 1e-12) continue;
      const s = (vv * wu - uv * wv) / D, t = (uu * wv - uv * wu) / D, e = 0.05;
      if (s < -e || t < -e || s + t > 1 + e) continue;
      const q = [0, 1, 2].map((j) => w[j] - s * u[j] - t * v[j]);
      if (dot(q, q) < near * near) { n++; break search; }
    }
  }
  return n;
}
/** Some triangles of a flat side, as an area on its page. */
export function flatArea(g, pos, idx, a, n) {
  const f = frameOf(g.n, g.d), l = [];
  for (let i = a; i < a + n; i += 3) {
    const t = [0, 1, 2].map((k) => { const p = [0, 1, 2].map((j) => pos[idx[i + k] * 3 + j] - f.o[j]); return [dot(p, f.x), dot(p, f.y)]; });
    if ((t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[2][0] - t[0][0]) * (t[1][1] - t[0][1]) < 0) t.reverse();
    l.push(t);
  }
  return T(new CS(l, 'NonZero'));
}
/** What an area has in common with some others, and what is left of it. Hairlines along a shared outline don't count. */
export function shared(area, others) {
  const real = (c) => !T(c.offset(-0.08, 'Miter', 2)).isEmpty(), all = T(T(CS.union(others)).offset(0.01, 'Miter', 2)), both = T(area.intersect(all)), rest = T(area.subtract(all));
  return real(both) ? { both, rest: real(rest) ? rest : null } : null;
}
/** The triangles of an area on a flat side, back where they belong. */
export function standing(g, c) {
  const f = frameOf(g.n, g.d), s = T(c.extrude(1)).getMesh(), P = s.vertProperties, n = s.numProp, positions = [], normals = [], indices = [];
  for (let i = 0; i < s.triVerts.length; i += 3) {
    const t = [0, 1, 2].map((k) => s.triVerts[i + k] * n);
    if (!t.every((v) => P[v + 2] > 0.5)) continue;
    for (const v of t) { indices.push(indices.length); for (let j = 0; j < 3; j++) { positions.push(f.o[j] + f.x[j] * P[v] + f.y[j] * P[v + 1]); normals.push(g.n[j]); } }
  }
  return { positions, normals, indices };
}

/** What lies round one face of a mesh: the faces across its outline, and how thick the build is behind it. */
export function neighbours(m) {
  const ids = new Map(), P = m.pos, of = new Uint32Array(P.length / 3), key = (i) => `${Math.round(P[i * 3] * 2e3)},${Math.round(P[i * 3 + 1] * 2e3)},${Math.round(P[i * 3 + 2] * 2e3)}`;
  for (let i = 0; i < of.length; i++) { const k = key(i); let v = ids.get(k); if (v === undefined) ids.set(k, (v = ids.size)); of[i] = v; }
  const edge = new Map(), face = new Int32Array(m.idx.length / 3);
  m.faces.forEach((f, i) => face.fill(i, f.a / 3, (f.a + f.n) / 3));
  for (let t = 0; t < face.length; t++) for (let j = 0; j < 3; j++) { const a = of[m.idx[t * 3 + j]], b = of[m.idx[t * 3 + ((j + 1) % 3)]], k = a < b ? a * 4194304 + b : b * 4194304 + a, e = edge.get(k); if (e) e.push(t * 3 + j); else edge.set(k, [t * 3 + j]); }
  return { face, across: (c) => { const t = (c / 3) | 0, j = c % 3, a = of[m.idx[c]], b = of[m.idx[t * 3 + ((j + 1) % 3)]]; return (edge.get(a < b ? a * 4194304 + b : b * 4194304 + a) || []).find((q) => q !== c && face[(q / 3) | 0] !== face[t]); } };
}
const pt = (m, i) => [m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]], nr = (m, i) => [m.nor[i * 3], m.nor[i * 3 + 1], m.nor[i * 3 + 2]];

/** The outline of face i: every bit of edge with the face across it. bend: 0 level, positive when the edge sticks out. */
export function rim(m, near, i) {
  const f = m.faces[i], out = [];
  for (let c = f.a; c < f.a + f.n; c++) {
    const o = near.across(c);
    if (o === undefined) continue;
    const t = ((c / 3) | 0) * 3, a = m.idx[c], b = m.idx[t + ((c + 1) % 3)], t2 = ((o / 3) | 0) * 3, far = pt(m, m.idx[t2 + ((o + 2) % 3)]), p = pt(m, a), n = unit(nr(m, a).map((v, j) => v + nr(m, b)[j])), n2 = unit(nr(m, m.idx[o]).map((v, j) => v + nr(m, m.idx[t2 + ((o + 1) % 3)])[j]));
    const turn = Math.acos(Math.max(-1, Math.min(1, dot(n, n2))));
    out.push({ c, to: near.face[(o / 3) | 0], bend: dot(n, [far[0] - p[0], far[1] - p[1], far[2] - p[2]]) < 0 ? turn : -turn });
  }
  return out;
}
/** How far a pressed texture can go into face i and still leave a wall. dug(j): how far side j is pressed in already. */
export function behind(m, near, i, dug) {
  const f = m.faces[i], n = f.n / 3, jump = Math.max(1, Math.floor(n / 90));
  let best = Infinity;
  for (let t = 0; t < n; t += jump) {
    const ids = [0, 1, 2].map((j) => m.idx[f.a + t * 3 + j]), [A, B, C] = ids.map((q) => pt(m, q)), N = unit(ids.reduce((s, q) => s.map((v, j) => v + nr(m, q)[j]), [0, 0, 0]));
    for (const w of n < 12 ? [[1, 1, 1], [6, 1, 1], [1, 6, 1], [1, 1, 6], [4, 4, 1], [1, 4, 4], [4, 1, 4]] : [[1, 1, 1]]) {
      const q = sum(w), o = A.map((v, j) => (v * w[0] + B[j] * w[1] + C[j] * w[2]) / q - N[j] * 1e-3);
      const [dx, dy, dz] = N.map((v) => -v), P = m.pos;
      for (let u = 0; u < m.idx.length; u += 3) { // a straight line inwards, until it meets a side facing the other way
        const a = m.idx[u] * 3, b = m.idx[u + 1] * 3, c = m.idx[u + 2] * 3, ax = P[b] - P[a], ay = P[b + 1] - P[a + 1], az = P[b + 2] - P[a + 2], bx = P[c] - P[a], by = P[c + 1] - P[a + 1], bz = P[c + 2] - P[a + 2];
        const hx = dy * bz - dz * by, hy = dz * bx - dx * bz, hz = dx * by - dy * bx, det = ax * hx + ay * hy + az * hz; if (Math.abs(det) < 1e-12) continue;
        const sx = o[0] - P[a], sy = o[1] - P[a + 1], sz = o[2] - P[a + 2], x = (sx * hx + sy * hy + sz * hz) / det; if (x < 0 || x > 1) continue;
        const rx = sy * az - sz * ay, ry = sz * ax - sx * az, rz = sx * ay - sy * ax, y = (dx * rx + dy * ry + dz * rz) / det; if (y < 0 || x + y > 1) continue;
        const z = (bx * rx + by * ry + bz * rz) / det; if (z < 1e-4 || z > 12) continue;
        if (dot(unit(cross([ax, ay, az], [bx, by, bz])), N) > -0.7) continue;
        best = Math.min(best, z - dug(near.face[u / 3]));
      }
    }
  }
  return Math.max(0, best - KEEP);
}
