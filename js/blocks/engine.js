// The solid modeller behind Building Blocks. A design is a list of steps; this replays them on
// OpenCascade (exact CAD solids) and hands back plain data to draw. It runs in a worker, see worker.js.
import { OcctKernel } from '../../vendor/occt/index.js';
import { BED, HOLES, add, app, cross, dir, dot, frameOf, inv, matrix, mul, patFrame, qAxis, qMul, repeats, same, seat, shiftBy, spots, tall, turnOf, unit, wayOf } from './place.js';
import { skin } from './dome.js';
import { expand, islands, moved } from './sketch.js';

let K = null;
const V = (p) => ({ x: p[0], y: p[1], z: p[2] }), A = (v) => [v.x, v.y, v.z];
/** A problem worth telling her about, in plain words. */
class Oops extends Error {}

export async function init(createModule, wasm) { K = await OcctKernel.init({ createModule, wasm }); }

// ---------- where things sit ----------
const place = (s, f) => K.transform(s, matrix(f));

function planeOf(face) {
  if (K.surfaceType(face) !== 'plane') return null;
  const b = K.uvBounds(face), u = (b.uMin + b.uMax) / 2, v = (b.vMin + b.vMax) / 2;
  const n = unit(A(K.surfaceNormal(face, u, v))), p = A(K.pointOnSurface(face, u, v));
  return { n, d: dot(n, p) };
}
const samePlane = (a, b, e = 1e-3) => { const s = dot(a.n, b.n); return (s > 0.99999 && Math.abs(a.d - b.d) < e) || (s < -0.99999 && Math.abs(a.d + b.d) < e); };

/** Steps point at a spot on a named plane, so a drawing stays on its face when the block below it grows. */
function follow(p, names, planes) {
  let q = p;
  for (const k of names || []) { const g = planes.get(k); if (g) q = add(q, g.n, g.d - dot(q, g.n)); }
  return q;
}
function findFace(st, ref) {
  if (!st.shape) throw new Oops('The face for this step is gone.');
  const g0 = st.planes.get(ref.k), p = g0 && Math.abs(dot(g0.n, ref.n)) > 0.999 ? follow(ref.p, [ref.k], st.planes) : ref.p, vtx = K.makeVertex(...p);
  let best = null, bd = Infinity;
  for (const f of K.getSubShapes(st.shape, 'face')) {
    const g = planeOf(f);
    if (!g || dot(g.n, ref.n) < 0.999 || Math.abs(dot(g.n, p) - g.d) > 0.02) continue;
    const d = K.distanceBetween(vtx, f);
    if (d < bd) { bd = d; best = { face: f, ...g }; }
  }
  if (!best || bd > 25) throw new Oops('The face for this step is gone.');
  return { ...best, p };
}
/** A spot on a curved side, moved in or out along its own direction if the build under it has changed size. */
function onSkin(st, f) {
  if (!st.shape) return f;
  const skin = K.getSubShapes(st.shape, 'shell'), gap = (p) => { const v = K.makeVertex(...p); return Math.min(...skin.map((s) => K.distanceBetween(v, s))); };
  if (gap(f.o) < 0.02) return f;
  for (const way of [1, -1]) {
    let t = 0;
    for (let i = 0; i < 40 && t < 60; i++) { const d = gap(add(f.o, f.n, way * t)); if (d < 0.005) return { ...f, o: add(f.o, f.n, way * t) }; t += d; }
  }
  return f;
}
function pageFor(st, on) {
  if (on === 'bed') return { frame: BED, where: 'bed' };
  if (on.board) return { frame: on.board, where: 'board' };
  if (on.spot) return { frame: onSkin(st, on.spot), where: 'spot' };
  const f = findFace(st, on);
  return { frame: frameOf(f.n, f.d), where: 'face', face: f.face };
}
function findEdge(st, solidEdges, ref) {
  const p = follow(ref.p, ref.k, st.planes), vtx = K.makeVertex(...p);
  let best = -1, bd = 0.6;
  solidEdges.forEach((e, i) => { const d = K.distanceBetween(vtx, e); if (d < bd - 1e-6) { bd = d; best = i; } });
  return best;
}

// ---------- drawings ----------
// A path is { c: closed, s: [x, y], g: [segments] }; a segment ends at p. L straight, A arc through m, C curve with handles a and b.
const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-4;
function pathEdges(path) {
  const out = [], at = (p) => ({ x: p[0], y: p[1], z: 0 });
  let s = path.s;
  const line = (p) => { if (!near(s, p)) out.push(K.makeLineEdge(at(s), at(p))); };
  for (const g of path.g) {
    if (g.t === 'A') {
      const cr = (g.m[0] - s[0]) * (g.p[1] - s[1]) - (g.m[1] - s[1]) * (g.p[0] - s[0]);
      if (Math.abs(cr) < 1e-4) line(g.p); else out.push(K.makeArcEdge(at(s), at(g.m), at(g.p)));
    } else if (g.t === 'C') { if (!near(s, g.p) || !near(s, g.a)) out.push(K.makeBezierEdge([s, g.a, g.b, g.p].map(at))); } else line(g.p);
    s = g.p;
  }
  if (path.c) line(path.s);
  return out;
}
function flat(shape, dev = 0.05) {
  const w = K.wireframe(shape, { deflection: dev }), out = [];
  for (let i = 0; i < w.edgeGroups.length; i += 3) { const a = w.edgeGroups[i], n = w.edgeGroups[i + 1], l = []; for (let j = a; j < a + n; j += 3) l.push([w.points[j], w.points[j + 1], w.points[j + 2]]); out.push(l); }
  return out;
}
/** Edge polylines joined end to end into one loop. */
function chain(lines) {
  const left = lines.map((l) => l.slice()), out = left.shift() || [];
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  while (left.length) {
    const e = out[out.length - 1];
    let bi = 0, bd = Infinity, r = false;
    left.forEach((l, i) => { const a = d(e, l[0]), b = d(e, l[l.length - 1]); if (a < bd) { bd = a; bi = i; r = false; } if (b < bd) { bd = b; bi = i; r = true; } });
    const [l] = left.splice(bi, 1);
    if (r) l.reverse();
    out.push(...l.slice(1));
  }
  return out;
}
const inside = (loop, x, y) => { let c = false; for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) { const a = loop[i], b = loop[j]; if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; };

const offLine = (p, a, b) => { const x = b[0] - a[0], y = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x * x + y * y || 1))); return Math.hypot(a[0] + x * t - p[0], a[1] + y * t - p[1]); };

/** Every closed area the lines make, each a face on the page. Lines that cross split each other. */
function cellsOf(drawn, extra = [], bars = []) {
  const paths = expand(drawn);
  const edges = paths.flatMap(pathEdges);
  if (!edges.length) return [];
  const S = 5000, c = [[-S, -S], [S, -S], [S, S], [-S, S]];
  const big = K.makeFace(K.makeWire(pathEdges({ c: true, s: c[0], g: c.slice(1).map((p) => ({ t: 'L', p })) })));
  const closed = paths.filter((p) => p.c).map((p) => chain(pathEdges(p).map((e) => flat(e)[0])));
  // a shape wholly inside another makes a hole in it, one inside that is solid again; shapes that only overlap join up
  const within = (a, b) => a !== b && a.every((p) => inside(b, p[0], p[1]) || b.some((q, i) => i && offLine(p, b[i - 1], q) < 0.01));
  const depth = closed.map((a) => closed.filter((b) => within(a, b) && !within(b, a)).length);
  const out = [];
  for (const f of K.getSubShapes(K.split(big, [...edges, ...extra, ...bars.flatMap((b) => pathEdges({ c: true, s: b[0], g: b.slice(1).map((p) => ({ t: 'L', p })) }))], { fuzzyValue: 1e-4 }), 'face')) {
    const b = K.getBoundingBox(f);
    if (b.xmax - b.xmin > S) continue;
    const m = K.meshShape(f, { linearDeflection: 0.1, angularDeflection: 0.3 });
    let best = 0, at = null, area = 0;
    for (let i = 0; i < m.indices.length; i += 3) {
      const [p, q, r] = [0, 1, 2].map((k) => { const j = m.indices[i + k] * 3; return [m.positions[j], m.positions[j + 1]]; });
      const a = Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) / 2;
      area += a;
      if (a > best) { best = a; at = [(p[0] + q[0] + r[0]) / 3, (p[1] + q[1] + r[1]) / 3]; }
    }
    if (!at || area < 0.01 || bars.some((b) => inside(b, ...at))) continue;
    const outer = K.outerWire(f), holes = K.getSubShapes(f, 'wire').filter((w) => !K.isSame(w, outer));
    const loops = [outer, ...holes].map((w) => chain(flat(w)));
    const isLoop = (l) => l.length > 2 && Math.hypot(l[0][0] - l[l.length - 1][0], l[0][1] - l[l.length - 1][1]) < 0.02;
    // loose line ends lying inside an area would spoil the solid, so the face is made again without them
    let face = K.makeFace(outer);
    const good = holes.filter((w, i) => isLoop(loops[i + 1]));
    if (good.length) face = K.addHolesInFace(face, good);
    out.push({ face, at, area, loops: loops.filter(isLoop).map((l) => l.map((p) => [p[0], p[1]])), solid: Math.max(-1, ...depth.filter((_, i) => inside(closed[i], ...at))) % 2 === 0 });
  }
  return out;
}
const chosen = (cells, picks) => (picks ? cells.filter((c) => picks.some((p) => c.loops[0] && c.loops.reduce((n, l) => n + inside(l, ...p), 0) === 1)) : cells.filter((c) => c.solid));
function facesFor(paths, picks, extra, bars) {
  const cs = chosen(cellsOf(paths, extra, bars), picks);
  if (!cs.length) throw new Oops('Close a shape first, then it can be pulled.');
  if (cs.length === 1) return [cs[0].face];
  return K.getSubShapes(K.unifySameDomain(K.fuseAll(cs.map((c) => c.face))), 'face');
}
/** The outline of the face under a drawing, laid flat on the page. */
function faceOnPage(page) {
  if (!page.face) return [];
  const f = page.frame, back = [f.x[0], f.x[1], f.x[2], -dot(f.x, f.o), f.y[0], f.y[1], f.y[2], -dot(f.y, f.o), f.n[0], f.n[1], f.n[2], -dot(f.n, f.o)];
  return K.getSubShapes(K.transform(page.face, back), 'edge');
}
const extraFor = (page, paths) => (paths.some((p) => !p.c) ? faceOnPage(page) : []);

// ---------- solids ----------
const solidsOf = (s) => (s ? K.getSubShapes(s, 'solid') : []);
const gather = (l) => (l.length === 1 ? l[0] : K.makeCompound(l));
/** Volume from the triangles. The exact sum can take a minute on a flower of curved petals. */
function bulk(s) {
  const { positions: p, indices: t } = K.meshShape(s, { linearDeflection: 0.05, angularDeflection: 0.2 });
  let v = 0;
  for (let i = 0; i < t.length; i += 3) { const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3; v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]); }
  return v / 6;
}
const tidy = (s) => { let u = s; try { const t = K.unifySameDomain(s), v = bulk(s); if (Math.abs(bulk(t) - v) < 5e-3 * Math.abs(v) + 0.01) u = t; } catch { /* keep the untidied one */ } const l = solidsOf(u); return l.length ? gather(l) : null; };
function combine(st, tool, cut) {
  if (cut) {
    if (!st.shape) throw new Oops("There's nothing to cut yet.");
    const r = tidy(K.cut(st.shape, tool));
    if (!r) throw new Oops('That would cut everything away.');
    return r;
  }
  return st.shape ? tidy(K.fuse(st.shape, tool)) : gather(solidsOf(tool));
}
const joined = (l) => (l.length === 1 ? l[0] : K.fuseAll(l));
const span = (st) => { if (!st.shape) return 200; const b = K.getBoundingBox(st.shape); return Math.hypot(b.xmax - b.xmin, b.ymax - b.ymin, b.zmax - b.zmin) + 20; };

function twisted(face, h, deg, mid) {
  const sweep = (w) => {
    const spine = K.makeWire([K.makeLineEdge(V([mid[0], mid[1], 0]), V([mid[0], mid[1], h]))]);
    const guide = K.makeHelixWireHanded(V([mid[0], mid[1], 0]), V([0, 0, Math.sign(h)]), Math.abs((h * 360) / deg), Math.abs(h), 60, deg * h < 0);
    return K.sweepOriented(w, spine, 3, undefined, guide);
  };
  const outer = K.outerWire(face);
  let s = sweep(outer);
  for (const w of K.getSubShapes(face, 'wire')) if (!K.isSame(w, outer)) s = K.cut(s, sweep(w));
  return s;
}

/** The room inside a twisted shape: the same twist, drawn `t` smaller and starting `t` higher. Much quicker than thickening its curved sides. */
function twistedCore({ face, h, turn, mid, frame }, t) {
  const w = K.outerWire(face), a0 = K.getSurfaceArea(face), up = Math.sign(h) * t;
  for (const d of [-t, t]) {
    let q; try { q = K.offsetWire2D(w, d, 2); } catch { continue; }
    const small = K.makeFace(K.getShapeType(q) === 'wire' ? q : K.getSubShapes(q, 'wire')[0]);
    if (K.getSurfaceArea(small) >= a0) continue;
    const s = K.rotate(twisted(small, h, turn, mid), { point: V([mid[0], mid[1], 0]), direction: V([0, 0, 1]) }, (((turn * up) / h) * Math.PI) / 180);
    return place(K.translate(s, 0, 0, up), frame);
  }
  return null;
}

const poly = (pts) => K.makeFace(K.makeWire(pathEdges({ c: true, s: pts[0], g: pts.slice(1).map((p) => ({ t: 'L', p })) })));
const stretch = (s, x, y, z) => (Math.abs(x - y) < 1e-6 && Math.abs(y - z) < 1e-6 ? K.scale(s, V([0, 0, 0]), x) : K.generalTransform(s, [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0]));
const turn = (pts) => K.revolve(poly(pts), { point: V([0, 0, 0]), direction: V([0, 1, 0]) }, Math.PI * 2); // spun round the page's upright line
const upright = (s) => K.rotate(s, { point: V([0, 0, 0]), direction: V([1, 0, 0]) }, Math.PI / 2);
/** Ready-made solids: w wide, d deep, h tall, sitting on the page around its middle. */
const SOLIDS = {
  box: ({ w, d, h }) => K.makeBoxFromCorners(V([-w / 2, -d / 2, 0]), V([w / 2, d / 2, h])),
  cylinder: ({ w, h }) => K.makeCylinder(w / 2, h),
  ball: ({ w }) => K.translate(K.makeSphere(w / 2), 0, 0, w / 2),
  halfball: ({ w }) => K.common(K.makeSphere(w / 2), K.makeBoxFromCorners(V([-w, -w, 0]), V([w, w, w]))),
  egg: ({ w, h }) => { const r = w / 2; return stretch(K.translate(K.makeSphere(r), 0, 0, r), 1, 1, h / w); },
  cone: ({ w, h }) => K.makeCone(w / 2, 0, h),
  tube: ({ w, h, t }) => K.cut(K.makeCylinder(w / 2, h), K.makeCylinder(Math.max(0.5, w / 2 - t), h)),
  donut: ({ w, t }) => { const r = Math.min(t, w / 2 - 0.5) / 2; return K.translate(K.makeTorus(w / 2 - r, r), 0, 0, r); },
  pyramid: ({ w, d, h }) => {
    const c = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]], top = V([0, 0, h]);
    const s = K.buildSolidFromFaces([poly(c), ...c.map((p, i) => K.buildTriFace(V([...p, 0]), V([...c[(i + 1) % 4], 0]), top))], 1e-4);
    return K.getVolume(s) < 0 ? K.reverseShape(s) : s;
  },
  wedge: ({ w, d, h }) => K.translate(upright(K.extrude(poly([[-w / 2, 0], [w / 2, 0], [-w / 2, h]]), 0, 0, d)), 0, d / 2, 0),
  // holes: they start a hair above the face and go down into it
  screw: ({ w, h }) => K.rotate(upright(turn([[0, -0.01], [w, -0.01], [w / 2, w / 2], [w / 2, h], [0, h]])), { point: V([0, 0, 0]), direction: V([1, 0, 0]) }, Math.PI),
  round: ({ w, h }) => K.translate(K.makeCylinder(w / 2, h), 0, 0, -h),
};
/** A ready-made shape in its own space. Ones that go into the page are upside down; holes that lean start higher up, so they open cleanly. */
function solidAt(f, d, lean) {
  const hole = HOLES.has(f.k), s = SOLIDS[f.k](d);
  if (hole) return lean ? K.fuse(s, K.translate(K.makeCylinder(f.k === 'screw' ? d.w : d.w / 2, d.w * 2 + 0.02), 0, 0, -0.01)) : s;
  const w = wayOf(f);
  return w < 0 ? K.mirror(s, V([0, 0, 0]), V([0, 0, 1])) : w ? s : K.translate(s, 0, 0, -tall(f.k, d) / 2);
}
/** The copies a pattern makes of a solid that already sits in the world. */
function copied(s, pat, frame) {
  if (!pat || pat.k === 'none') return [s];
  const at = (x, y) => V(app(matrix(frame), [x, y, 0])), n = V(frame.n), c = [pat.cx || 0, pat.cy || 0], out = [s], r = ((pat.a || 0) * Math.PI) / 180;
  if (pat.k === 'circle') for (let i = 1; i < pat.n; i++) { const k = 1 - ((pat.shrink || 0) / 100) * (i / pat.n), t = K.rotate(s, { point: at(...c), direction: n }, (2 * Math.PI * i) / pat.n); out.push(k < 0.999 ? K.scale(t, at(...c), k) : t); }
  if (pat.k === 'row') { const v = dir(matrix(frame), pat.way === 'down' ? [-Math.sin(r), Math.cos(r), 0] : [Math.cos(r), Math.sin(r), 0]); for (let i = 1; i < pat.n; i++) out.push(K.translate(s, ...v.map((q) => q * pat.gap * i))); }
  if (pat.k === 'mirror') {
    const flip = (q, ud) => K.mirror(q, at(...c), V(dir(matrix(frame), ud ? [-Math.sin(r), Math.cos(r), 0] : [Math.cos(r), Math.sin(r), 0])));
    if (pat.way !== 'ud') out.push(flip(s, false));
    if (pat.way !== 'lr') out.push(...out.map((q) => flip(q, true)));
  }
  return out;
}

/** Try the size asked for; if the corner is too tight, find the biggest that fits. */
function largest(want, make, good = (s) => bulk(s) > 1e-6) {
  let err;
  const ok = (v) => { const m = K.checkpoint(); try { const s = make(v); if (s && K.isValid(s) && good(s)) return s; } catch (e) { err = e; } K.releaseSince(m); return null; };
  const s = ok(want);
  if (s) return [s, want];
  let lo = 0, hi = want, best = 0;
  for (let i = 0, fine = 0; i < 9 && fine < 5; i++) { const v = (lo + hi) / 2, t = ok(v); if (t) { lo = best = v; } else hi = v; if (best) fine++; }
  if (!best) { if (err) console.warn(err.message); return [null, 0]; }
  const v = Math.floor(best * 20) / 20 || best, t = ok(v) || ok(best);
  return [t, v];
}

/** The separate part a step means: the one nearest the spot that was tapped. */
function partOf(st, f) {
  const all = solidsOf(st.shape);
  if (!all.length) throw new Oops('The part for this step is gone.');
  const v = K.makeVertex(...f.at), d = all.map((s) => K.distanceBetween(v, s)), i = d.indexOf(Math.min(...d));
  return { i, me: all[i], rest: all.filter((_, j) => j !== i) };
}
/** What fills the space between a flat face and a smooth skin `h` above it, standing on the page. */
function domed(face, h) {
  const outer = K.outerWire(face), holes = K.getSubShapes(face, 'wire').filter((w) => !K.isSame(w, outer)), ring = (w) => { const e = K.getSubShapes(w, 'edge').map((q) => K.curveData(q)); return e.every((q) => q.kind === 'circle' && Math.hypot(q.center.x - e[0].center.x, q.center.y - e[0].center.y) < 1e-4 && Math.abs(q.radius - e[0].radius) < 1e-4) ? e[0] : null; };
  // a round face, or a ring, is exact: an arc spun round its middle
  const [a, b] = [outer, ...holes].map(ring);
  if (a && holes.length < 2 && (!holes.length || (b && Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y) < 1e-4))) {
    const r0 = b ? b.radius : 0, half = (a.radius - r0) / (b ? 2 : 1), mid = b ? r0 + half : 0, k = Math.min(h, half), at = (x, z) => V([a.center.x + x, a.center.y, z]);
    const line = (p, q) => K.makeLineEdge(p, q), rho = (half * half + k * k) / (2 * k), t = Math.asin(Math.min(1, half / rho)) / 2, m = at(mid + rho * Math.sin(t), k - rho * (1 - Math.cos(t))), l = b && at(mid - rho * Math.sin(t), k - rho * (1 - Math.cos(t)));
    const edges = b ? [line(at(r0, 0), at(a.radius, 0)), K.makeArcEdge(at(a.radius, 0), at(mid, k), at(r0, 0))] : [line(at(0, 0), at(half, 0)), K.makeArcEdge(at(half, 0), m, at(0, k)), line(at(0, k), at(0, 0))];
    const s = K.revolve(K.makeFace(K.makeWire(edges)), { point: at(0, 0), direction: V([0, 0, 1]) }, Math.PI * 2);
    return h > k + 1e-6 ? stretch(s, 1, 1, h / k) : s;
  }
  // turn it so its longest straight side runs along the grid
  let long = 0, deg = 0;
  const loops = [outer, ...holes].map((w) => chain(flat(w, 0.01)));
  for (const l of loops) for (let i = 1; i < l.length; i++) { const x = l[i][0] - l[i - 1][0], y = l[i][1] - l[i - 1][1], d = Math.hypot(x, y); if (d > long) { long = d; deg = Math.atan2(y, x); } }
  const c = Math.cos(-deg), n = Math.sin(-deg), top = skin(loops.map((l) => l.map(([x, y]) => [x * c - y * n, x * n + y * c])), h);
  if (!top) throw new Oops('This side is too thin and winding to dome. Try rounding its edges.');
  const axis = { point: V([0, 0, 0]), direction: V([0, 0, 1]) }, sheet = K.rotate(K.nurbsSurface(top.data), axis, deg);
  const parts = solidsOf(K.split(K.extrude(face, 0, 0, h * 1.3 + 2), [sheet])).filter((s) => { const b = K.getBoundingBox(s); return b.zmin < 1e-3 && b.zmax < h * 1.3 + 1.9; });
  if (parts.length !== 1) throw new Oops("This side couldn't be domed.");
  return parts[0];
}
const STEPS = {
  dome(st, f) {
    if (Math.abs(f.h) < 0.05) return null;
    const g = findFace(st, f.f), page = frameOf(g.n, g.d), s = domed(K.transform(g.face, inv(matrix(page))), Math.abs(f.h));
    const up = f.h > 0 && place(s, page);
    // nothing else in the way: the two only share this one side, and joining them is much quicker when that is known
    if (up && K.distanceBetween(K.translate(K.extrude(g.face, ...g.n.map((v) => v * f.h)), ...g.n.map((v) => v * 0.02)), st.shape) > 0.01) {
      const shape = tidy(K.booleanOp('fuse', [st.shape], [up], { glue: 2 }).result);
      if (shape && K.isValid(shape) && solidsOf(shape).length === solidsOf(st.shape).length) return { tool: up, shape };
    }
    return { tool: up || place(f.h < 0 ? K.mirror(s, V([0, 0, 0]), V([0, 0, 1])) : s, page), cut: f.h < 0 };
  },
  draw(st, f) {
    const page = pageFor(st, f.on), extra = extraFor(page, f.paths);
    if (f.how === 'spin') {
      const fs = facesFor(f.paths, f.picks, extra), b = K.getBoundingBox(gather(fs)), left = f.side !== 'right';
      const ax = (left ? b.xmin : b.xmax) + (left ? -1 : 1) * (f.gap || 0);
      let s = joined(fs.map((c) => K.revolve(c, { point: V([ax, 0, 0]), direction: V([0, 1, 0]) }, Math.PI * 2)));
      // drawn on the bed, a spun shape stands up on its end
      s = page.where === 'bed' ? K.translate(upright(s), 0, (b.ymin + b.ymax) / 2, -b.ymin) : place(s, page.frame);
      return { tool: s, cut: f.op === 'cut' };
    }
    const cut = f.op ? f.op === 'cut' : page.where === 'face' && f.h < 0;
    const h = f.thru ? -span(st) : f.h;
    if (Math.abs(h) < 0.01) return null;
    const bars = f.thru ? islands(f.paths) : []; // thin bars hold the middles of letters
    const fs = facesFor(f.paths, f.picks, extra, f.picks ? [] : bars);
    let s, twist;
    if (f.how === 'twist' && Math.abs(f.turn) > 0.5) {
      const b = K.getBoundingBox(gather(fs)), mid = [(b.xmin + b.xmax) / 2, (b.ymin + b.ymax) / 2];
      s = joined(fs.map((c) => twisted(c, h, f.turn, mid)));
      if (!st.shape && fs.length === 1 && K.subShapeCount(fs[0], 'wire') === 1) twist = { face: fs[0], h, turn: f.turn, mid, frame: page.frame };
    } else {
      const back = f.thru ? 0 : Math.sign(h) * (f.back || 0); // it can reach the other way too
      s = joined(fs.map((c) => K.extrude(back ? K.translate(c, 0, 0, -back) : c, 0, 0, h + back)));
    }
    if (f.picks && bars.length) s = K.cut(s, joined(bars.map((q) => K.extrude(poly(q), 0, 0, h))));
    return { tool: place(s, page.frame), cut, twist };
  },
  face(st, f) {
    const g = findFace(st, f.f), h = f.thru ? -span(st) : f.h;
    if (Math.abs(h) < 0.01) return null;
    return { tool: K.extrude(g.face, ...g.n.map((v) => v * h)), cut: h < 0 };
  },
  solid(st, f) {
    const page = pageFor(st, f.on), hole = HOLES.has(f.k), d = { ...f.d }, q = turnOf(f);
    if (hole && f.thru) d.h = span(st);
    const s = place(K.transform(solidAt(f, d, page.where === 'spot' || Math.hypot(q[0], q[1]) > 0.01), seat(f)), page.frame);
    const parts = copied(s, f.pat, patFrame(f.on, page.frame));
    return { tool: joined(parts), parts, cut: hole || f.op === 'cut' };
  },
  part(st, f) {
    const { me, rest } = partOf(st, f), parts = copied(K.transform(me, seat(f)), f.pat, BED), all = joined(parts);
    const shape = rest.length ? tidy(K.fuse(gather(rest), all)) : gather(solidsOf(all));
    return { shape, parts, joins: solidsOf(shape).length < rest.length + solidsOf(all).length };
  },
  round(st, f) {
    if (!st.shape) throw new Oops("There's nothing to round yet.");
    let any = 0, used = f.r;
    const out = solidsOf(st.shape).map((s) => {
      const es = K.getSubShapes(s, 'edge'), info = edgeInfo(s, es);
      const zmin = K.getBoundingBox(s).zmin;
      let pick = f.e === 'all' ? info.filter((e) => !e.smooth && !(f.keep && e.z1 < zmin + 0.01)).map((e) => e.i) : [...new Set(f.e.map((r) => findEdge(st, es, r)))].filter((i) => i >= 0);
      if (!pick.length) return s;
      any += pick.length;
      const make = (r) => { const l = pick.map((i) => es[i]); return f.bevel ? K.chamfer(s, l, r) : K.fillet(s, l, r); };
      const fit = () => { const [t, r] = largest(f.r, make); return r < Math.min(0.1, f.r) ? [null, 0] : [t, r]; }; // rounder than nothing, or it doesn't count
      let [t, r] = fit();
      if (!t && f.e === 'all') { // leave out the edges that can't be rounded, keep the rest
        pick = pick.filter((i) => { const m = K.checkpoint(); try { K.fillet(s, [es[i]], 0.3); return true; } catch { return false; } finally { K.releaseSince(m); } });
        if (pick.length) [t, r] = fit();
      }
      if (!t) throw new Oops("That corner is too tricky to round. Try fewer edges, or round it before adding the next piece.");
      used = Math.min(used, r);
      return t;
    });
    if (!any) throw new Oops('The edge for this step is gone.');
    return { shape: gather(out), used };
  },
  hollow(st, f) {
    const g = findFace(st, f.f), all = solidsOf(st.shape);
    const i = all.findIndex((s) => K.getSubShapes(s, 'face').some((q) => K.isSame(q, g.face)));
    const tw = st.twist, end = tw && dot(g.n, tw.frame.n) * Math.sign(tw.h) > 0.999;
    const [s, used] = end ? largest(f.w, (t) => K.cut(all[i], twistedCore(tw, t))) : largest(f.w, (t) => K.shell(all[i], [g.face], t, 1e-3), () => true);
    if (!s) throw new Oops("This shape couldn't be hollowed. Try hollowing it before rounding.");
    all[i] = solidsOf(s)[0] || s;
    return { shape: gather(all), used };
  },
  lid(st, f) {
    const g = findFace(st, f.f), outer = K.outerWire(g.face), inner = K.getSubShapes(g.face, 'wire').filter((w) => !K.isSame(w, outer));
    if (!inner.length) throw new Oops('A lid needs an opening. Hollow it out first.');
    const area = (w) => K.getSurfaceArea(K.makeFace(w));
    const hole = inner.sort((a, b) => area(b) - area(a))[0], a0 = area(hole), page = frameOf(g.n, g.d);
    const shrink = (w, by) => { for (const s of [-1, 1]) try { const q = K.offsetWire2D(w, s * by), k = K.getShapeType(q) === 'wire' ? q : K.getSubShapes(q, 'wire')[0]; if (area(k) < a0) return k; } catch { /* the other way */ } return null; };
    const lip = shrink(hole, f.gap);
    if (!lip) throw new Oops("A lid couldn't be made for this opening.");
    const up = (w, h) => K.extrude(K.makeFace(w), ...g.n.map((v) => v * h));
    const plug0 = up(lip, -f.lip), core = shrink(hole, f.gap + 1.8);
    const plug = core ? K.cut(plug0, up(core, -f.lip - 1)) : plug0;
    let s = tidy(K.fuse(up(outer, f.h), plug));
    // lay it upside down on the bed, beside everything else
    // (or the right way up, to decorate the top)
    const back = f.up ? [page.x[0], page.x[1], page.x[2], -dot(page.x, page.o), page.y[0], page.y[1], page.y[2], -dot(page.y, page.o), page.n[0], page.n[1], page.n[2], -dot(page.n, page.o) + f.lip] : [page.x[0], page.x[1], page.x[2], -dot(page.x, page.o), -page.y[0], -page.y[1], -page.y[2], dot(page.y, page.o), -page.n[0], -page.n[1], -page.n[2], dot(page.n, page.o) + f.h];
    s = K.transform(s, back);
    const b = K.getBoundingBox(s), m = K.getBoundingBox(st.shape);
    s = K.translate(s, m.xmax + 8 - b.xmin, (m.ymin + m.ymax) / 2 - (b.ymin + b.ymax) / 2, 0);
    return { shape: K.makeCompound([...solidsOf(st.shape), ...solidsOf(s)]) };
  },
  mirror(st, f) {
    const g = findFace(st, f.f), n = V(g.n), p = V(g.n.map((v) => v * g.d));
    return { tool: K.mirror(st.shape, p, n), cut: false };
  },
};

// ---------- replaying the steps ----------
let states = []; // one per step done: { key, mark, shape, planes, err, used }
function step(prev, f) {
  const st = { shape: prev.shape, planes: new Map(prev.planes), err: '', used: undefined, twist: null };
  try {
    const r = STEPS[f.t](prev, f);
    if (r) {
      if (r.tool || r.parts) {
        // each copy names its own sides, so names stay put when a pattern is added later
        (r.parts || [r.tool]).forEach((t, c) => K.getSubShapes(t, 'face').forEach((q, i) => { const g = planeOf(q); if (g) st.planes.set(`${f.id}.${c ? c + '_' : ''}${i}`, g); }));
        st.shape = r.shape || combine(prev, r.tool, r.cut);
        st.joins = r.joins || (f.t === 'solid' && f.on === 'bed' && !r.cut && !!prev.shape && solidsOf(st.shape).length <= solidsOf(prev.shape).length);
      } else st.shape = r.shape;
      st.used = r.used; st.twist = r.twist;
      K.getSubShapes(st.shape, 'face').forEach((q, i) => { const g = planeOf(q); if (g && ![...st.planes.values()].some((o) => samePlane(o, g))) st.planes.set(`${f.id}.r${i}`, g); });
    }
  } catch (e) {
    st.shape = prev.shape; st.planes = prev.planes;
    st.err = e instanceof Oops ? e.message : "That didn't work. Try a slightly different size.";
    if (!(e instanceof Oops)) console.warn(f.t, e.message);
  }
  return st;
}
function replay(feats) {
  let i = 0;
  const keys = feats.map((f) => JSON.stringify(f));
  while (i < states.length && i < keys.length && states[i].key === keys[i]) i++;
  if (i < feats.length && i < states.length) { K.releaseSince(states[i].mark); states.length = i; }
  for (; i < feats.length; i++) {
    const mark = K.checkpoint(), prev = states[i - 1] || { shape: null, planes: new Map() };
    states.push({ ...step(prev, feats[i]), key: keys[i], mark });
  }
  return states[feats.length - 1] || { shape: null, planes: new Map() };
}

/** What each edge is like: whether it is a real corner, and which planes meet there. */
function edgeInfo(shape, edges, planes) {
  const faces = K.getSubShapes(shape, 'face'), geo = faces.map(planeOf), of = edges.map(() => []);
  faces.forEach((f, fi) => K.subShapesIndexed(shape, f, 'edge').forEach((ei) => of[ei] && !of[ei].includes(fi) && of[ei].push(fi)));
  const nameOf = (g) => { if (!planes || !g) return null; for (const [k, o] of planes) if (samePlane(o, g)) return k; return null; };
  const names = geo.map(nameOf);
  return edges.map((e, i) => {
    let mid, z1 = 0;
    try { const r = K.curveParameters(e), t = [0, 0.5, 1].map((k) => A(K.curvePointAtParam(e, r.first + (r.last - r.first) * k))); mid = t[1]; z1 = Math.max(...t.map((p) => p[2])); } catch { return { i, smooth: true }; }
    const fs = of[i];
    let smooth = fs.length < 2;
    if (!smooth) {
      const n = fs.slice(0, 2).map((q) => { if (geo[q]) return geo[q].n; const uv = K.uvFromPoint(faces[q], V(mid)); return unit(A(K.surfaceNormal(faces[q], uv.u, uv.v))); });
      smooth = dot(n[0], n[1]) > 0.996;
    }
    return { i, p: mid, z1, smooth, k: fs.map((q) => names[q]).filter(Boolean), round: K.curveType(e) !== 'line' };
  });
}

/** Everything the screen needs to draw and to pick from. */
function describe(st, dev = 0.06, ang = 0.22) {
  if (!st.shape) return null;
  const s = st.shape, m = K.meshShape(s, { linearDeflection: dev, angularDeflection: ang }), faces = K.getSubShapes(s, 'face'), edges = K.getSubShapes(s, 'edge');
  const out = [], gi = m.faceGroupsIndexed, piece = [], rim = [];
  solidsOf(s).forEach((q, i) => { K.subShapesIndexed(s, q, 'face').forEach((j) => { piece[j] = i; }); K.subShapesIndexed(s, q, 'edge').forEach((j) => { rim[j] = i; }); });
  for (let i = 0; i * 3 < m.faceGroups.length; i++) {
    const fi = gi ? gi[i] : i, g = planeOf(faces[fi]);
    let k = null;
    if (g) for (const [n, o] of st.planes) if (samePlane(o, g)) { k = n; break; }
    out.push({ a: m.faceGroups[i * 3], n: m.faceGroups[i * 3 + 1], plane: g, k, wires: g ? K.subShapeCount(faces[fi], 'wire') : 0, s: piece[fi] || 0 });
  }
  const info = edgeInfo(s, edges, st.planes), w = K.wireframe(s, { source: 'triangulation' }), lines = [];
  for (let i = 0; i * 3 < w.edgeGroups.length; i++) {
    const ei = w.edgeGroupsIndexed ? w.edgeGroupsIndexed[i] : i, e = info[ei];
    if (!e || e.smooth) continue;
    lines.push({ pts: Array.from(w.points.subarray(w.edgeGroups[i * 3], w.edgeGroups[i * 3] + w.edgeGroups[i * 3 + 1])), p: e.p, k: e.k, round: e.round, s: rim[ei] || 0 });
  }
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], P = m.positions;
  for (let i = 0; i < P.length; i++) { const k = i % 3; if (P[i] < b[k]) b[k] = P[i]; if (P[i] > b[k + 3]) b[k + 3] = P[i]; }
  return { pos: m.positions.slice(), nor: m.normals.slice(), idx: m.indices.slice(), faces: out, edges: lines, box: b, pieces: K.subShapeCount(s, 'solid') };
}

const NONE = { shape: null, planes: new Map() };
const before = (i) => states[i - 1] || NONE;
/** How far a point is from the outside of a solid. */
const away = (shape, p) => { const v = K.makeVertex(...p); return Math.min(...K.getSubShapes(shape, 'shell').map((s) => K.distanceBetween(v, s))); };
/** A moved drawing page: the same steps' lines, spots and turns in the new page's coordinates. `m` is flat on the page. */
function onNewPage(f, m) {
  const deg = (Math.atan2(m[4], m[0]) * 180) / Math.PI, d = [m[3], m[7]], at = (p) => app(m, [p[0], p[1], 0]).slice(0, 2);
  const pat = (p) => { if (!p) return p; const q = { ...p }; if (p.k === 'circle' || p.k === 'mirror') [q.cx, q.cy] = at([p.cx || 0, p.cy || 0]); if (p.k !== 'circle') q.a = ((p.a || 0) + deg) % 360; return q; };
  if (f.t === 'draw') return { ...f, picks: f.picks && f.picks.map(at), paths: f.paths.map((p) => { const q = moved(p, { deg, d }); return q.pat ? { ...q, pat: pat(p.pat) } : q; }) };
  const [u, v] = at([f.u, f.v]), { r, ...g } = f;
  return { ...g, u, v, q: qMul(qAxis([0, 0, 1], deg), turnOf(f)), ...(f.pat && { pat: pat(f.pat) }) };
}

/** A step's pieces as they sit after it, one for each copy. */
const ownParts = (st, f) => STEPS[f.t](st, f).parts;

export const api = {
  /** A ready-made shape on its own, to show while it is being moved. */
  shape(k, d, op, way) {
    const m = K.checkpoint();
    try { const q = K.meshShape(solidAt({ k, op, way }, d), { linearDeflection: 0.08, angularDeflection: 0.22 }); return { pos: q.positions.slice(), nor: q.normals.slice(), idx: q.indices.slice() }; } finally { K.releaseSince(m); }
  },
  /** Which separate part a step means, counted the way the model's faces count them. */
  part(feats, f) { const st = replay(feats), m = K.checkpoint(); try { return partOf(st, f).i; } catch { return -1; } finally { K.releaseSince(m); } },
  /** Which ready-made shape is under a spot on the build? The latest one wins. `alone`: it is a whole part by itself. `again`: the last step moved this part. */
  owner(feats, p) {
    const st = replay(feats), m = K.checkpoint();
    let again = false;
    try {
      for (let i = feats.length - 1; i >= 0; i--) {
        if (feats[i].t === 'part' && !states[i].err) { // it was carried here: look for it where it came from
          const w = spots(feats[i], BED).find((q, c) => away(STEPS.part(before(i), feats[i]).parts[c], p) < 0.05);
          if (w) { p = app(inv(w), p); if (i === feats.length - 1) again = true; }
        } else if (feats[i].t === 'solid' && !states[i].err) try {
          const t = STEPS.solid(before(i), feats[i]);
          if (away(t.tool, p) < 0.05) { const v = bulk(t.parts[0]); return { id: feats[i].id, again, alone: !t.cut && solidsOf(st.shape).some((q) => Math.abs(bulk(q) - v) < v * 0.002) }; }
        } catch { /* not this one */ }
      }
      return { id: null, again, alone: false };
    } finally { K.releaseSince(m); }
  },
  /** Let a shape fall towards its page until it touches something. `low` is its lowest spot when it isn't lifted. Returns the lift. */
  drop(feats, f, low) {
    const st = replay(feats), m = K.checkpoint();
    try {
      const page = pageFor(st, f.on), n = page.frame.n, up = n[2] > 0.999, floor = up ? -(page.frame.o[2] + low) : -low;
      if (!st.shape) return { z: floor };
      const flat = { ...f, z: 0, pat: null }, part = f.t === 'part' && partOf(st, f), base = part ? part.rest.length && gather(part.rest) : st.shape;
      if (!base) return { z: floor };
      const s = part ? K.transform(part.me, seat(flat)) : STEPS.solid(st, flat).tool, gap = (z) => K.distanceBetween(K.translate(s, ...n.map((v) => v * z)), base);
      let z = f.z || 0;
      if (gap(z) < 0.004) { const b = K.getBoundingBox(base); z = Math.max(...[0, 1, 2, 3, 4, 5, 6, 7].map((k) => dot(n, [k & 1 ? b.xmax : b.xmin, k & 2 ? b.ymax : b.ymin, k & 4 ? b.zmax : b.zmin]))) - dot(n, page.frame.o) - low + 1; }
      for (let i = 0; i < 80; i++) {
        const d = gap(z);
        if (d < 0.004) { // touching at a point or along a line isn't enough to hold on
          const t = K.translate(s, ...n.map((v) => v * z)), all = K.subShapeCount(K.unifySameDomain(K.fuse(base, t)), 'solid');
          return { z: all > K.subShapeCount(base, 'solid') ? z - 0.5 : z, on: true };
        }
        if (z - d <= floor) { if (gap(floor) > 0.004) return { z: floor }; z = Math.max(floor, z - d); if (z === floor) return { z }; } else z -= d;
      }
      return { z };
    } catch (e) { return { err: e.message }; } finally { K.releaseSince(m); }
  },
  /** Step `i` becomes `f`, a moved copy of itself. Later steps that were made on it go along. Returns the later steps. */
  shift(feats, i, f) {
    replay(feats);
    const m = K.checkpoint(), later = feats.slice(i + 1);
    try {
      const old = feats[i], was = spots(old, pageFor(before(i), old.on).frame), now = spots(f, pageFor(before(i), f.on).frame);
      const movers = ownParts(before(i), old).map((shape, c) => ({ id: old.id, shape, M: now[c] && mul(now[c], inv(was[c])) }));
      if (movers.every((q) => q.M && same(q.M, shiftBy(0, 0, 0)))) return later;
      const mover = (p, names) => {
        let best = null, bd = 5;
        for (const q of movers) { const d = away(q.shape, p); if (d < bd && (d < 0.03 || names.some((k) => k?.startsWith(q.id + '.')))) { bd = d; best = q; } }
        return best?.M ? best : null;
      };
      return later.map((g, j) => {
        const st = before(i + 1 + j), key = g.on ? 'on' : 'f', ref = g[key];
        try {
          if (g.t === 'part') {
            const q = mover(g.at, []);
            if (!q) return g;
            const to = { ...g, at: app(q.M, g.at), c: app(q.M, g.c) }, a = spots(g, BED), b = spots(to, BED);
            ownParts(st, g).forEach((shape, c) => movers.push({ id: g.id, shape, M: mul(b[c], mul(q.M, inv(a[c]))) }));
            return to;
          }
          if (g.t === 'round') {
            if (g.e === 'all') return g;
            return { ...g, e: g.e.map((r) => { const p = follow(r.p, r.k, st.planes), q = mover(p, r.k || []); return q ? { ...r, p: app(q.M, p) } : r; }) };
          }
          if (ref?.spot) {
            const s = onSkin(st, ref.spot), q = mover(s.o, []);
            if (!q) return g;
            const out = { ...g, on: { spot: { o: app(q.M, s.o), x: dir(q.M, s.x), y: dir(q.M, s.y), n: dir(q.M, s.n) } } };
            movers.push({ id: g.id, shape: STEPS[g.t](st, g).tool, M: q.M });
            return out;
          }
          if (!ref?.p) return g;
          const face = findFace(st, ref), q = mover(face.p, [ref.k]);
          if (!q) return g;
          const p = app(q.M, face.p), n = unit(dir(q.M, face.n)), to = { ...ref, p, n };
          const tool = ['draw', 'solid', 'face', 'dome'].includes(g.t) && STEPS[g.t](st, g)?.tool;
          if (tool) movers.push({ id: g.id, shape: tool, M: q.M });
          if (key === 'f') return { ...g, f: to };
          return { ...onNewPage(g, mul(inv(matrix(frameOf(n, dot(n, p)))), mul(q.M, matrix(frameOf(face.n, face.d))))), on: to };
        } catch { return g; } // it was already in trouble
      });
    } catch (e) { console.warn('shift', e.message); return later; } finally { K.releaseSince(m); }
  },
  build(feats) {
    const st = replay(feats);
    const m = K.checkpoint(), model = describe(st);
    K.releaseSince(m);
    return { model, steps: states.slice(0, feats.length).map((q) => ({ err: q.err, used: q.used, joins: q.joins })) };
  },
  /** The page for a drawing made after `feats`, with the outline of the face it lies on. */
  page(feats, on) {
    const st = replay(feats), m = K.checkpoint();
    try {
      const p = pageFor(st, on), under = faceOnPage(p), lines = under.map((e) => flat(e)[0].map((q) => [q[0], q[1]]));
      return { frame: p.frame, where: p.where, lines };
    } catch (e) { return { err: e.message }; } finally { K.releaseSince(m); }
  },
  cells(feats, on, paths, picks) {
    const st = replay(feats), m = K.checkpoint();
    try {
      const cs = cellsOf(paths, extraFor(pageFor(st, on), paths)), got = new Set(chosen(cs, picks));
      return cs.map((c) => ({ at: c.at, area: c.area, loops: c.loops, on: got.has(c) }));
    } catch (e) { console.warn('cells', e.message); return []; } finally { K.releaseSince(m); }
  },
  /** A matching outline a set distance outside (or inside, below zero) a closed path. */
  outline(path, by) {
    const m = K.checkpoint();
    try {
      const w = K.makeWire(pathEdges(path)), a0 = K.getSurfaceArea(K.makeFace(w));
      for (const s of [1, -1]) {
        let q; try { q = K.offsetWire2D(w, s * Math.abs(by)); } catch { continue; }
        const l = K.getShapeType(q) === 'wire' ? [q] : K.getSubShapes(q, 'wire');
        if (!l.length || K.getSurfaceArea(K.makeFace(l[0])) > a0 !== by > 0) continue;
        return l.map((x) => readWire(x));
      }
      return [];
    } catch (e) { console.warn('outline', e.message); return []; } finally { K.releaseSince(m); }
  },
  stl(feats) {
    const st = replay(feats), d = describe(st, 0.015, 0.12);
    if (d) for (let i = 2; i < d.pos.length; i += 3) d.pos[i] -= d.box[2];
    return d && { pos: d.pos, idx: d.idx };
  },
  check(feats) { const st = replay(feats); return st.shape ? { valid: K.isValid(st.shape), volume: bulk(st.shape), pieces: K.subShapeCount(st.shape, 'solid') } : null; },
};
/** A flat wire back into a path. Straight lines and arcs stay exact, other curves become short curves. */
function readWire(w) {
  const segs = K.getSubShapes(w, 'edge').map((e) => {
    const r = K.curveParameters(e), at = (k) => { const p = K.curvePointAtParam(e, r.first + (r.last - r.first) * k); return [p.x, p.y]; }, kind = K.curveType(e);
    if (kind === 'line') return { s: at(0), g: [{ t: 'L', p: at(1) }] };
    if (kind === 'circle') { const full = near(at(0), at(1)); return { s: at(0), g: full ? [{ t: 'A', m: at(0.25), p: at(0.5) }, { t: 'A', m: at(0.75), p: at(0) }] : [{ t: 'A', m: at(0.5), p: at(1) }] }; }
    const n = 3, tan = (k) => { const h = 1e-4, a = at(Math.max(0, k - h)), b = at(Math.min(1, k + h)), q = (Math.min(1, k + h) - Math.max(0, k - h)) * n; return [(b[0] - a[0]) / q, (b[1] - a[1]) / q]; };
    return { s: at(0), g: Array.from({ length: n }, (_, i) => { const p = at(i / n), q = at((i + 1) / n), u = tan(i / n), v = tan((i + 1) / n); return { t: 'C', a: [p[0] + u[0] / 3, p[1] + u[1] / 3], b: [q[0] - v[0] / 3, q[1] - v[1] / 3], p: q }; }) };
  });
  const flip = (x) => { const pts = [x.s, ...x.g.map((g) => g.p)]; return { s: pts[pts.length - 1], g: x.g.map((g, i) => (g.t === 'C' ? { t: 'C', a: g.b, b: g.a, p: pts[i] } : { ...g, p: pts[i] })).reverse() }; };
  const end = (x) => x.g[x.g.length - 1].p, out = segs.shift(), dd = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  while (segs.length) {
    let bi = 0, bd = Infinity, r = false;
    segs.forEach((x, i) => { const a = dd(end(out), x.s), b = dd(end(out), end(x)); if (a < bd) { bd = a; bi = i; r = false; } if (b < bd) { bd = b; bi = i; r = true; } });
    let [x] = segs.splice(bi, 1);
    if (r) x = flip(x);
    out.g.push(...x.g);
  }
  return { c: true, s: out.s, g: out.g };
}
