// Smooth solids. 2D areas are manifold-3d CrossSections (mm, y up); solids are Manifolds, always watertight.
import Module from '../vendor/manifold.js';
import { Delaunator, Constrainautor } from '../vendor/cdt.js';

export let CS = null, M = null, MeshT = null;

export async function unpack(b64) {
  const bin = atob(b64), u = new Uint8Array(bin.length);
  for (let i = 0; i < u.length; i++) u[i] = bin.charCodeAt(i);
  return new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
let starting = null;
export const initKernel = () => (starting ||= (async () => {
  const wasmBinary = await unpack((await import('../vendor/manifold-wasm.js')).default);
  const w = await Module({ wasmBinary });
  w.setup();
  CS = w.CrossSection; M = w.Manifold; MeshT = w.Mesh;
})());

// ---------- freeing WebAssembly objects ----------
let bag = [];
/** Remember an object so it is freed when the current build ends. */
export const T = (o) => (bag.push(o), o);
/** Run f, then free everything it made. Return plain data from it, not solids. */
export function scoped(f) {
  const outer = bag;
  bag = [];
  try { return f(); } finally {
    for (const o of new Set(bag)) try { o.delete(); } catch { /* already freed */ }
    bag = outer;
  }
}

// ---------- 2D areas ----------
export const empty = () => { const q = T(CS.square(1)); return T(q.subtract(q)); };
export const area = (loops, rule = 'NonZero') => (loops.length ? T(new CS(loops, rule)) : empty());
export const grow = (c, d) => T(c.offset(d, 'Round', 2, 96));
export const add = (a, b) => T(a.add(b));
export const sub = (a, b) => T(a.subtract(b));
export const both = (a, b) => T(a.intersect(b));
export const unionCS = (l) => (l.length ? T(CS.union(l)) : empty());
export const disc = (x, y, r) => T(T(CS.circle(r, 96)).translate([x, y]));
export const parts = (c) => c.decompose().map(T).filter((q) => !q.isEmpty());
/** Remove hairlines and slivers, and pull apart places where two outlines only touch. */
export const tidy = (c, e = 0.02) => grow(grow(c, -e), e);
const signed = (l) => {
  let s = 0;
  for (let i = 0; i < l.length; i++) { const a = l[i], b = l[(i + 1) % l.length]; s += a[0] * b[1] - a[1] * b[0]; }
  return s / 2;
};
export const fillHoles = (c) => area(c.toPolygons().filter((l) => signed(l) > 0));
export const cutouts = (c) => area(c.toPolygons().filter((l) => signed(l) < 0).map((l) => l.slice().reverse()));

/** The shape a pen of the given width leaves along a line of points. */
export function stroke(pts, w, closed) {
  const r = w / 2, bits = [], n = pts.length, m = closed ? n : n - 1;
  const seg = [];
  for (let i = 0; i < m; i++) {
    const a = pts[i], b = pts[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > 1e-7) seg.push({ a, b, nx: -(b[1] - a[1]) / l, ny: (b[0] - a[0]) / l });
  }
  if (!seg.length) return disc(pts[0][0], pts[0][1], r);
  // neighbouring pieces share an edge along the bend, so a curve's two sides stay smooth curves
  const join = (s, t) => {
    const c = s.nx * t.nx + s.ny * t.ny;
    if (c < 0.94) return null;
    const x = s.nx + t.nx, y = s.ny + t.ny, k = r / (1 + c);
    return [x * k, y * k];
  };
  const S = seg.length, J = [];
  for (let i = 0; i < S; i++) J.push(i + 1 < S || closed ? join(seg[i], seg[(i + 1) % S]) : null);
  seg.forEach((s, i) => {
    const p = (i || closed ? J[(i - 1 + S) % S] : null) || [s.nx * r, s.ny * r], q = J[i] || [s.nx * r, s.ny * r];
    bits.push(area([[[s.a[0] + p[0], s.a[1] + p[1]], [s.a[0] - p[0], s.a[1] - p[1]], [s.b[0] - q[0], s.b[1] - q[1]], [s.b[0] + q[0], s.b[1] + q[1]]]]));
    if (!J[i]) bits.push(disc(s.b[0], s.b[1], r));
  });
  if (!closed) bits.push(disc(seg[0].a[0], seg[0].a[1], r));
  return unionCS(bits);
}

/** How far the deepest point of an area is from its edge. */
export function inradius(c, max = 60) {
  let a = 0, b = max;
  for (let i = 0; i < 11; i++) {
    const m = (a + b) / 2;
    if (grow(c, -m).isEmpty()) b = m; else a = m;
  }
  return a;
}

/** Quick inside test for many points. */
export function insideTest(polys) {
  const E = [];
  let y0 = Infinity, y1 = -Infinity;
  for (const l of polys) for (let i = 0; i < l.length; i++) {
    const a = l[i], b = l[(i + 1) % l.length];
    if (a[1] === b[1]) continue;
    E.push(a[1] < b[1] ? [a, b] : [b, a]);
    y0 = Math.min(y0, a[1], b[1]); y1 = Math.max(y1, a[1], b[1]);
  }
  const K = Math.max(1, Math.min(600, E.length)), h = (y1 - y0) / K || 1, bins = Array.from({ length: K }, () => []);
  for (const e of E) for (let k = Math.max(0, Math.floor((e[0][1] - y0) / h)); k <= Math.min(K - 1, Math.floor((e[1][1] - y0) / h)); k++) bins[k].push(e);
  return (x, y) => {
    const k = Math.floor((y - y0) / h);
    if (k < 0 || k >= K) return false;
    let c = false;
    for (const [a, b] of bins[k]) if (a[1] <= y && b[1] > y && x < a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) c = !c;
    return c;
  };
}

/** Distance from points to the edge of an area, exact up to `reach`. */
export function edgeDistance(polys, reach) {
  const g = new Map(), key = (i, j) => i * 73856093 + j;
  for (const l of polys) for (let i = 0; i < l.length; i++) {
    const a = l[i], b = l[(i + 1) % l.length];
    const x0 = Math.floor((Math.min(a[0], b[0]) - reach) / reach), x1 = Math.floor((Math.max(a[0], b[0]) + reach) / reach);
    const y0 = Math.floor((Math.min(a[1], b[1]) - reach) / reach), y1 = Math.floor((Math.max(a[1], b[1]) + reach) / reach);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const k = key(x, y), c = g.get(k);
      if (c) c.push(a, b); else g.set(k, [a, b]);
    }
  }
  return (x, y) => {
    const c = g.get(key(Math.floor(x / reach), Math.floor(y / reach)));
    let best = Infinity;
    if (c) for (let i = 0; i < c.length; i += 2) {
      const a = c[i], b = c[i + 1], dx = b[0] - a[0], dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1e-12)));
      const d = (x - a[0] - t * dx) ** 2 + (y - a[1] - t * dy) ** 2;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  };
}

function subdivide(l, s) {
  const out = [];
  for (let i = 0; i < l.length; i++) {
    const a = l[i], b = l[(i + 1) % l.length], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / s));
    for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

// ---------- triangulating an area ----------
/**
 * Triangles covering an area. The edge follows the outline exactly; `rings` are extra outlines at the
 * given distances inside it, and with `fill` the middle is covered with an even spread of points.
 */
export function triangulate(c, { rings = [], spacing = 0.6, fill = false, ringStep = 0 }) {
  const X = [], Y = [], D = [], seen = new Map(), loops = [], extra = [];
  const put = (x, y, d) => {
    const k = Math.round(x * 2e4) + ',' + Math.round(y * 2e4);
    let i = seen.get(k);
    if (i === undefined) { i = X.length; seen.set(k, i); X.push(x); Y.push(y); D.push(d); }
    return i;
  };
  const clean = T(c.simplify(0.003));
  const base = clean.toPolygons();
  const track = (polys, d, s, into) => {
    for (const l of polys) {
      const ids = [];
      for (const [x, y] of subdivide(l, s)) { const i = put(x, y, d); if (ids[ids.length - 1] !== i) ids.push(i); }
      if (ids.length > 1 && ids[0] === ids[ids.length - 1]) ids.pop();
      if (ids.length > 2) into.push(ids);
    }
  };
  track(base, 0, spacing, loops);
  let last = 0;
  for (const d of rings) {
    const o = grow(clean, -d);
    if (o.isEmpty()) break;
    track(T(o.simplify(0.003)).toPolygons(), d, ringStep || spacing, extra);
    last = d;
  }
  if (fill) {
    const inner = grow(clean, -(last + spacing * 0.6));
    if (!inner.isEmpty()) {
      const test = insideTest(inner.toPolygons()), b = inner.bounds(), h = spacing * 0.866;
      for (let j = 0, y = b.min[1] + h * 0.37; y < b.max[1]; y += h, j++)
        for (let x = b.min[0] + (j % 2 ? spacing / 2 : 0) + 0.0137; x < b.max[0]; x += spacing) if (test(x, y)) put(x, y, last + spacing);
    }
  }
  // far-off corners, so the outline itself is never the rim of the triangulation
  const q = clean.bounds(), m0 = Math.max(q.max[0] - q.min[0], q.max[1] - q.min[1]) * 1.3 + 1;
  for (const [x, y] of [[q.min[0] - m0, q.min[1] - m0 * 1.1], [q.max[0] + m0 * 1.05, q.min[1] - m0], [q.max[0] + m0, q.max[1] + m0 * 1.07], [q.min[0] - m0 * 1.03, q.max[1] + m0]]) put(x, y, 0);
  const n = X.length, co = new Float64Array(n * 2);
  for (let i = 0; i < n; i++) { co[2 * i] = X[i]; co[2 * i + 1] = Y[i]; }
  const del = new Delaunator(co), con = new Constrainautor(del);
  for (const l of loops) for (let i = 0; i < l.length; i++) con.constrainOne(l[i], l[(i + 1) % l.length]);
  for (const l of extra) for (let i = 0; i < l.length; i++) try { con.constrainOne(l[i], l[(i + 1) % l.length]); } catch { /* only a nicety */ }
  // keep the triangles inside: flood from triangle to triangle without crossing the outline
  const edge = new Set();
  for (const l of loops) for (let i = 0; i < l.length; i++) { const a = l[i], b = l[(i + 1) % l.length]; edge.add(a * n + b); edge.add(b * n + a); }
  const { triangles: t, halfedges: he } = del, m = t.length / 3, comp = new Int32Array(m).fill(-1), test = insideTest(base);
  const tri = [];
  for (let s = 0; s < m; s++) {
    if (comp[s] >= 0) continue;
    const list = [s];
    comp[s] = s;
    let big = -1, bc = null;
    for (let q = 0; q < list.length; q++) {
      const f = list[q], [a, b, d] = [t[3 * f], t[3 * f + 1], t[3 * f + 2]];
      const ar = Math.abs((X[b] - X[a]) * (Y[d] - Y[a]) - (X[d] - X[a]) * (Y[b] - Y[a]));
      if (ar > big) (big = ar), (bc = [(X[a] + X[b] + X[d]) / 3, (Y[a] + Y[b] + Y[d]) / 3]);
      for (let e = 3 * f; e < 3 * f + 3; e++) {
        const u = t[e], v = t[e % 3 === 2 ? e - 2 : e + 1], o = he[e];
        if (o < 0 || edge.has(u * n + v)) continue;
        const g = (o / 3) | 0;
        if (comp[g] < 0) (comp[g] = s), list.push(g);
      }
    }
    if (test(bc[0], bc[1])) for (const f of list) {
      const [a, b, d] = [t[3 * f], t[3 * f + 1], t[3 * f + 2]];
      const ccw = (X[b] - X[a]) * (Y[d] - Y[a]) - (X[d] - X[a]) * (Y[b] - Y[a]) > 0;
      if (ccw) tri.push(a, b, d); else tri.push(a, d, b);
    }
  }
  return { X, Y, D, tri, loops, polys: base };
}

/**
 * Solid between two height functions over a triangulated area: top(i) and bottom(i) give z per point.
 * Where both meet at the edge there is no side wall, so the surface runs right down to the back.
 */
export function between(t, top, bottom, layers = 1) {
  const n = t.X.length, pos = [], tid = new Int32Array(n), bid = new Int32Array(n), rim = new Uint8Array(n);
  for (const l of t.loops) for (const i of l) rim[i] = 1;
  const used = new Uint8Array(n);
  for (const i of t.tri) used[i] = 1;
  const put = (x, y, z) => pos.push(x, y, z) / 3 - 1;
  for (let i = 0; i < n; i++) {
    if (!used[i]) continue;
    const a = top(i), b = bottom(i);
    tid[i] = put(t.X[i], t.Y[i], a);
    // only the edge may be infinitely thin; elsewhere keep the two faces apart
    bid[i] = rim[i] && a - b < 1e-5 ? tid[i] : put(t.X[i], t.Y[i], Math.min(b, a - 1e-3));
  }
  const f = [];
  const tri3 = (a, b, c) => { if (a !== b && b !== c && a !== c) f.push(a, b, c); };
  for (let i = 0; i < t.tri.length; i += 3) {
    const [a, b, c] = [t.tri[i], t.tri[i + 1], t.tri[i + 2]];
    tri3(tid[a], tid[b], tid[c]);
    tri3(bid[a], bid[c], bid[b]);
  }
  // count directed edges so the wall is wound the right way
  const dirn = new Set();
  for (let i = 0; i < t.tri.length; i += 3) for (let k = 0; k < 3; k++) dirn.add(t.tri[i + k] * n + t.tri[i + ((k + 1) % 3)]);
  const col = new Map();
  const column = (i) => {
    let c = col.get(i);
    if (!c) {
      c = [bid[i]];
      if (tid[i] !== bid[i]) {
        const a = bottom(i), b = top(i);
        for (let k = 1; k < layers; k++) c.push(put(t.X[i], t.Y[i], a + ((b - a) * k) / layers));
        c.push(tid[i]);
      } else for (let k = 0; k < layers; k++) c.push(tid[i]);
      col.set(i, c);
    }
    return c;
  };
  for (const l of t.loops) for (let k = 0; k < l.length; k++) {
    let a = l[k], b = l[(k + 1) % l.length];
    if (!dirn.has(a * n + b)) [a, b] = [b, a];
    const A = column(a), B = column(b);
    for (let j = 0; j < layers; j++) { tri3(A[j], B[j], B[j + 1]); tri3(A[j], B[j + 1], A[j + 1]); }
  }
  const mesh = new MeshT({ numProp: 3, vertProperties: Float32Array.from(pos), triVerts: Uint32Array.from(f) });
  mesh.merge();
  return T(new M(mesh));
}

const arcRings = (r, n) => Array.from({ length: n }, (_, k) => r * (1 - Math.cos(((k + 1) / n) * (Math.PI / 2))));

/** Flat plate from z=0 to h with rounded edges front (rf) and back (rb). */
export function plate(c, h, rf = 0, rb = 0, layers = 1) {
  const deep = rf || rb ? inradius(c, Math.max(rf, rb) * 1.2 + 0.01) : 9;
  rf = Math.min(rf, h * 0.62, deep * 0.96); rb = Math.min(rb, h * 0.36, deep * 0.96);
  if (rf < 0.05 && rb < 0.05 && layers === 1) return T(c.extrude(h));
  const n = (r) => (r < 0.05 ? 0 : Math.max(4, Math.min(12, Math.ceil(r * 6))));
  const rings = [...arcRings(rf, n(rf)), ...arcRings(rb, n(rb))].sort((a, b) => a - b).filter((v, i, l) => v > 0.004 && (!i || v - l[i - 1] > 0.004));
  const t = triangulate(c, { rings, spacing: 1.2 });
  const drop = (d, r) => (r < 0.05 || d >= r ? 0 : r - Math.sqrt(Math.max(0, r * r - (r - d) ** 2)));
  return between(t, (i) => h - drop(t.D[i], rf), (i) => drop(t.D[i], rb), layers);
}

/** Plate whose top is cut at a slope like a stone: full height `inset` mm in from the edge, `crown` mm lower at the edge. */
export function bevelled(c, h, crown, inset) {
  inset = Math.min(inset, inradius(c, inset * 1.2) * 0.97);
  const t = triangulate(c, { rings: [inset], spacing: 1.5 });
  return between(t, (i) => h - crown * (1 - Math.min(1, t.D[i] / inset)), () => 0);
}

// ---------- domes ----------
/**
 * Balloon-smooth height over an area: like a skin blown up over it, held down along every edge,
 * cut-outs included. `held(x,y)` may lift stretches of the edge that lean on a neighbour.
 */
export function inflate(c, peak, held = null) {
  const b = c.bounds(), sz = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1]);
  const s = Math.min(1.1, Math.max(0.28, Math.sqrt(c.area() / 5200), sz / 170));
  const t = triangulate(c, { rings: [0.04, 0.14, 0.32, 0.6].map((v) => v * Math.max(0.55, s)), spacing: s, fill: true, ringStep: s * 0.75 });
  const n = t.X.length, fixed = new Uint8Array(n), g = new Float64Array(n);
  for (const l of t.loops) for (const i of l) { fixed[i] = 1; const z = held ? held(t.X[i], t.Y[i]) : 0; g[i] = z * z; }
  // finite elements: stiffness and load per triangle
  const R = Array.from({ length: n }, () => new Map()), diag = new Float64Array(n), load = new Float64Array(n);
  for (let f = 0; f < t.tri.length; f += 3) {
    const v = [t.tri[f], t.tri[f + 1], t.tri[f + 2]];
    const x = v.map((i) => t.X[i]), y = v.map((i) => t.Y[i]);
    const A2 = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0]);
    if (A2 < 1e-9) continue;
    const bx = [y[1] - y[2], y[2] - y[0], y[0] - y[1]], cx = [x[2] - x[1], x[0] - x[2], x[1] - x[0]];
    for (let i = 0; i < 3; i++) {
      load[v[i]] += A2 / 6;
      diag[v[i]] += (bx[i] * bx[i] + cx[i] * cx[i]) / (2 * A2);
      for (let j = 0; j < 3; j++) if (i !== j) R[v[i]].set(v[j], (R[v[i]].get(v[j]) || 0) + (bx[i] * bx[j] + cx[i] * cx[j]) / (2 * A2));
    }
  }
  const start = new Int32Array(n + 1), J = [], W = [];
  for (let i = 0; i < n; i++) { for (const [j, w] of R[i]) J.push(j), W.push(w); start[i + 1] = J.length; if (!diag[i]) fixed[i] = 1; }
  const solve = (rhs, bc) => {
    const u = new Float64Array(n), r = new Float64Array(n), p = new Float64Array(n), q = new Float64Array(n);
    for (let i = 0; i < n; i++) if (fixed[i]) u[i] = bc[i];
    const mult = (a, out) => { for (let i = 0; i < n; i++) { if (fixed[i]) { out[i] = 0; continue; } let v = diag[i] * a[i]; for (let k = start[i]; k < start[i + 1]; k++) v += W[k] * a[J[k]]; out[i] = v; } };
    mult(u, q);
    let rz = 0;
    for (let i = 0; i < n; i++) if (!fixed[i]) { r[i] = rhs[i] - q[i]; p[i] = r[i] / diag[i]; rz += r[i] * p[i]; }
    const stop = rz * 1e-11;
    for (let it = 0; it < 1500 && rz > stop && rz > 1e-20; it++) {
      mult(p, q);
      let pq = 0;
      for (let i = 0; i < n; i++) pq += p[i] * q[i];
      const a = rz / pq;
      let nz = 0;
      for (let i = 0; i < n; i++) if (!fixed[i]) { u[i] += a * p[i]; r[i] -= a * q[i]; nz += (r[i] * r[i]) / diag[i]; }
      const be = nz / rz;
      rz = nz;
      for (let i = 0; i < n; i++) if (!fixed[i]) p[i] = r[i] / diag[i] + be * p[i];
    }
    return u;
  };
  const zero = new Float64Array(n), up = solve(load, zero), uh = held && g.some((v) => v > 0) ? solve(zero, g) : zero;
  // how much air: enough for the highest point to reach the peak
  let lo = 0, hi = 1;
  const top = (k) => { let m = 0; for (let i = 0; i < n; i++) m = Math.max(m, uh[i] + k * up[i]); return m; };
  while (top(hi) < peak * peak && hi < 1e7) hi *= 2;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (top(m) < peak * peak) lo = m; else hi = m; }
  const Z = new Float64Array(n);
  for (let i = 0; i < n; i++) Z[i] = fixed[i] ? Math.sqrt(g[i]) : Math.sqrt(Math.max(1e-6, uh[i] + hi * up[i]));
  return { t, Z, s };
}

/** Height of an inflated surface at any point (0 outside it). */
export function sampler({ t, Z, s }) {
  const h = Math.max(s, 0.3), g = new Map(), key = (i, j) => i * 73856093 + j;
  for (let f = 0; f < t.tri.length; f += 3) {
    const v = [t.tri[f], t.tri[f + 1], t.tri[f + 2]], x = v.map((i) => t.X[i]), y = v.map((i) => t.Y[i]);
    for (let i = Math.floor(Math.min(...x) / h); i <= Math.floor(Math.max(...x) / h); i++)
      for (let j = Math.floor(Math.min(...y) / h); j <= Math.floor(Math.max(...y) / h); j++) { const k = key(i, j), c = g.get(k); if (c) c.push(f); else g.set(k, [f]); }
  }
  return (x, y) => {
    let best = null, bw = -0.12;
    for (const f of g.get(key(Math.floor(x / h), Math.floor(y / h))) || []) {
      const a = t.tri[f], b = t.tri[f + 1], c = t.tri[f + 2];
      const d = (t.X[b] - t.X[a]) * (t.Y[c] - t.Y[a]) - (t.X[c] - t.X[a]) * (t.Y[b] - t.Y[a]);
      if (d < 1e-10) continue;
      const v = ((x - t.X[a]) * (t.Y[c] - t.Y[a]) - (t.X[c] - t.X[a]) * (y - t.Y[a])) / d, w = ((t.X[b] - t.X[a]) * (y - t.Y[a]) - (x - t.X[a]) * (t.Y[b] - t.Y[a])) / d;
      const m = Math.min(v, w, 1 - v - w);
      if (m > bw) (bw = m), (best = [a, b, c, v, w]);
      if (m >= 0) break;
    }
    if (!best) return null;
    const [a, b, c, v, w] = best;
    return Math.max(0, Z[a] + v * (Z[b] - Z[a]) + w * (Z[c] - Z[a]));
  };
}

// ---------- surfaces swept along a path ----------
/** Closed tube from a grid of points: at(i,j) for i along the path, j around it. Ends are joined or capped. */
export function sweep(nu, nv, at, loop) {
  const pos = [], f = [];
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) pos.push(...at(i, j));
  const id = (i, j) => (i % nu) * nv + (j % nv);
  for (let i = 0; i < (loop ? nu : nu - 1); i++) for (let j = 0; j < nv; j++) {
    const a = id(i, j), b = id(i + 1, j), c = id(i + 1, j + 1), d = id(i, j + 1);
    f.push(a, b, c, a, c, d);
  }
  if (!loop) for (const [i, flip] of [[0, 1], [nu - 1, 0]]) {
    const c = pos.length / 3, m = [0, 0, 0];
    for (let j = 0; j < nv; j++) for (let k = 0; k < 3; k++) m[k] += pos[id(i, j) * 3 + k] / nv;
    pos.push(...m);
    for (let j = 0; j < nv; j++) flip ? f.push(c, id(i, j), id(i, j + 1)) : f.push(c, id(i, j + 1), id(i, j));
  }
  const make = (tri) => new M(new MeshT({ numProp: 3, vertProperties: Float32Array.from(pos), triVerts: Uint32Array.from(tri) }));
  let s = make(f);
  if (s.volume() < 0) {
    s.delete();
    for (let i = 0; i < f.length; i += 3) [f[i], f[i + 1]] = [f[i + 1], f[i]];
    s = make(f);
  }
  return T(s);
}

export const union = (l) => T(M.union(l));
export const cylinder = (r, h, x = 0, y = 0, z = 0) => T(T(M.cylinder(h, r, r, 128)).translate([x, y, z]));

/** Plain arrays for the preview (with soft normals) and for the print file. */
export function toMesh(solid) {
  const s = T(solid.calculateNormals(0, 38)), m = s.getMesh(), k = m.numProp, n = m.vertProperties.length / k;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) { pos[3 * i + j] = m.vertProperties[i * k + j]; nor[3 * i + j] = m.vertProperties[i * k + 3 + j]; }
  return { pos, nor, idx: new Uint32Array(m.triVerts) };
}
export function rawMesh(solid) {
  const m = solid.getMesh(), k = m.numProp, n = m.vertProperties.length / k, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) pos[3 * i + j] = m.vertProperties[i * k + j];
  return { pos, idx: new Uint32Array(m.triVerts) };
}
