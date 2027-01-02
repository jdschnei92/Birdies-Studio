// The solid modeller behind Building Blocks. A design is a list of steps; this replays them on
// OpenCascade (exact CAD solids) and hands back plain data to draw. It runs in a worker, see worker.js.
import { OcctKernel } from '../../vendor/occt/index.js';
import { BED, HOLES, acrossOf, add, app, cross, dir, dot, flipOf, frameOf, grown, eachOf, idle, inv, matrix, mul, patFrame, qAxis, qMat, qMul, repeats, same, seat, shiftBy, spots, tall, turnOf, unit, wayOf } from './place.js';
import { skin } from './dome.js';
import * as X from './texture.js';
import { expand, islands, moved } from './sketch.js';

let K = null;
const V = (p) => ({ x: p[0], y: p[1], z: p[2] }), A = (v) => [v.x, v.y, v.z];
/** A problem worth telling her about, in plain words. */
class Oops extends Error {}

export async function init(createModule, wasm) { K = await OcctKernel.init({ createModule, wasm }); await X.initKernel(); }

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
function cellsOf(drawn, extra = [], bars = [], fill = false) {
  const paths = expand(drawn);
  const edges = paths.flatMap(pathEdges);
  if (!edges.length) return [];
  const S = 5000, c = [[-S, -S], [S, -S], [S, S], [-S, S]];
  const big = K.makeFace(K.makeWire(pathEdges({ c: true, s: c[0], g: c.slice(1).map((p) => ({ t: 'L', p })) })));
  const closed = paths.filter((p) => p.c).map((p) => chain(pathEdges(p).map((e) => flat(e)[0])));
  // a shape wholly inside another makes a hole in it, one inside that is solid again; shapes that only overlap join up
  // with `fill`, an area that open lines close off, by themselves or against a shape, counts as a shape too
  if (fill && paths.some((p) => !p.c)) closed.push(...cellsOf(drawn).map((c) => ({ at: c.at, l: c.loops[0] })).filter((c) => c.l && !closed.some((b) => inside(b, ...c.at))).map((c) => c.l));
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
function facesFor(paths, picks, extra, bars, fill) {
  const cs = chosen(cellsOf(paths, extra, bars, fill), picks);
  if (!cs.length) throw new Oops('Close a shape first, then it can be pulled.');
  if (cs.length === 1) return [cs[0].face];
  return merged(cs);
}
const merged = (cs) => K.getSubShapes(K.unifySameDomain(K.fuseAll(cs.map((c) => c.face))), 'face');
/** Colored areas that lie against each other, as one area each: { face, many: made of more than one }. */
function groups(cs) {
  if (cs.length < 2) return cs.map((c) => ({ face: c.face, many: false }));
  const box = cs.map((c) => K.getBoundingBox(c.face)), meet = (a, b) => a.xmin < b.xmax + 0.01 && b.xmin < a.xmax + 0.01 && a.ymin < b.ymax + 0.01 && b.ymin < a.ymax + 0.01;
  if (!box.some((a, i) => box.some((b, j) => j < i && meet(a, b)))) return cs.map((c) => ({ face: c.face, many: false }));
  return merged(cs).map((face) => ({ face, many: cs.filter((c) => K.distanceBetween(K.makeVertex(...c.at, 0), face) < 1e-4).length > 1 }));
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
function bulk(s, dev = 0.05, ang = 0.2) {
  const { positions: p, indices: t } = K.meshShape(s, { linearDeflection: dev, angularDeflection: ang });
  let v = 0;
  for (let i = 0; i < t.length; i += 3) { const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3; v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]); }
  return v / 6;
}
const tidy = (s) => { let u = s; try { const t = K.unifySameDomain(s); if (K.subShapeCount(t, 'face') !== K.subShapeCount(s, 'face') || K.subShapeCount(t, 'edge') !== K.subShapeCount(s, 'edge')) { const v = bulk(s); if (Math.abs(bulk(t) - v) < 5e-3 * Math.abs(v) + 0.01) u = t; } } catch { /* keep the untidied one */ } const l = solidsOf(u); return l.length ? gather(l) : null; };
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
function largest(want, make, good = (s) => bulk(s, 1, 0.8) > 1e-6) {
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

/** What is left of a part when some of its pieces are taken out: the others, joined up. Kept with the step, as it is wanted again at every move. */
function leftOf(st, mates) {
  if (!mates.length) return [];
  if (mates.length < 2) return solidsOf(mates[0].s);
  const key = mates.map((q) => st.pcs.indexOf(q)).join();
  if (st.left?.key !== key || st.left.pcs !== st.pcs) { const mark = K.checkpoint(); st.left = { key, pcs: st.pcs, mark, l: solidsOf(tidy(joined(mates.map((q) => q.s)))) }; }
  return st.left.l;
}
/** The separate part a step means: the one nearest the spot that was tapped. With `one` it is a single piece of it. */
function partOf(st, f) {
  const all = solidsOf(st.shape), v = K.makeVertex(...f.at), near = (l) => { let k = 0, bd = Infinity; l.forEach((s, j) => { const d = K.distanceBetween(v, s); if (d < bd + 1e-3) { k = j; bd = Math.min(d, bd); } }); return k; };
  if (!all.length) throw new Oops('The part for this step is gone.');
  if (f.of) { // several at once
    const F = eachOf(f), P = f.one ? piecesOf(st) : all.map((s) => ({ s })), at = (p) => { const q = K.makeVertex(...p), d = P.map((z) => K.distanceBetween(q, z.s)); let k = 0; d.forEach((x, j) => { if (x < d[k] + (f.one ? 1e-3 : 0)) k = j; }); return k; };
    const ks = [], group = [];
    F.forEach((g, n) => { const k = at(g.at); if (!ks.includes(k)) { ks.push(k); group.push({ s: P[k].s, f: g, n }); } });
    const is = [...new Set(ks.map((k) => (f.one ? st.home[k] : k)))], mates = f.one ? P.filter((_, j) => !ks.includes(j) && is.includes(st.home[j])) : [], left = leftOf(st, mates);
    return { i: is[0], is, k: ks[0], ks, me: gather(group.map((g) => g.s)), group, rest: [...all.filter((_, j) => !is.includes(j)), ...left], mates: mates.length };
  }
  const single = (o) => ({ ...o, is: [o.i], ks: [o.k], group: [{ s: o.me, f, n: 0 }] });
  if (!f.one) { const d = all.map((s) => K.distanceBetween(v, s)), i = d.indexOf(Math.min(...d)); return single({ i, me: all[i], rest: all.filter((_, j) => j !== i) }); }
  const P = piecesOf(st), spot = f.at.join(), known = st.near?.pcs === P ? st.near : (st.near = { pcs: P, at: new Map() });
  if (!known.at.has(spot)) known.at.set(spot, near(P.map((q) => q.s)));
  const k = known.at.get(spot), i = st.home[k], mates = P.filter((_, j) => j !== k && st.home[j] === i);
  const others = all.filter((_, j) => j !== i), left = leftOf(st, mates);
  return single({ i, k, me: P[k].s, rest: [...others, ...left], mates: mates.length });
}
/** Everything a part step keeps where it was. */
const staying = (st, f, { rest }) => (f.copy || f.flip ? solidsOf(st.shape) : rest);
/** Does this solid have the side a texture was put on? */
const wears = (s, t) => K.distanceBetween(s, t.face) < 0.01 && K.getSubShapes(s, 'face').some((q) => onSame(q, t.face) && K.distanceBetween(q, t.face) < 0.01);

// ---------- making a part longer, wider or taller ----------
const boxOf = (s) => { const b = K.getBoundingBox(s), e = 2e-7; return [b.xmin + e, b.ymin + e, b.zmin + e, b.xmax - e, b.ymax - e, b.zmax - e]; };
/** Uneven stretching turns every side into a free-form one. This puts the flat ones and the straight lines back. */
function crisp(s) {
  const flatten = (f) => {
    const b = K.uvBounds(f), at = (i, j) => [b.uMin + (b.uMax - b.uMin) * i, b.vMin + (b.vMax - b.vMin) * j], n = A(K.surfaceNormal(f, ...at(0.5, 0.5))), o = A(K.pointOnSurface(f, ...at(0.5, 0.5)));
    for (const i of [0, 0.25, 0.5, 0.75, 1]) for (const j of [0, 0.25, 0.5, 0.75, 1]) if (Math.abs(dot(add(A(K.pointOnSurface(f, ...at(i, j))), o, -1), n)) > 1e-4) return f;
    const wire = (w) => K.makeWire(K.getSubShapes(w, 'edge').map((e) => { const r = K.curveParameters(e), p = [0, 0.3, 0.5, 0.8, 1].map((t) => A(K.curvePointAtParam(e, r.first + (r.last - r.first) * t))), d = add(p[4], p[0], -1), l = Math.hypot(...d); return l > 1e-6 && p.every((q) => Math.hypot(...cross(add(q, p[0], -1), d)) / l < 1e-5) ? K.makeLineEdge(V(p[0]), V(p[4])) : e; }));
    const outer = K.outerWire(f), holes = K.getSubShapes(f, 'wire').filter((w) => !K.isSame(w, outer));
    let q = K.makeFaceOnSurface(place(poly([[-999, -999], [999, -999], [999, 999], [-999, 999]]), frameOf(n, dot(n, o))), wire(outer));
    if (holes.length) q = K.addHolesInFace(q, holes.map(wire));
    return q;
  };
  try {
    const fs = K.getSubShapes(s, 'face'), out = fs.map(flatten);
    let t = K.getShapeType(s) === 'face' ? out[0] : solidsOf(K.sewAndSolidify(out, 1e-4))[0];
    if (!t) return s;
    if (K.getShapeType(s) === 'face') { const g = planeOf(t), m = K.uvBounds(s); return g && dot(g.n, A(K.surfaceNormal(s, (m.uMin + m.uMax) / 2, (m.vMin + m.vMax) / 2))) < 0 ? K.reverseShape(t) : t; }
    if (K.getVolume(t) < 0) t = K.reverseShape(t);
    return K.isValid(t) && Math.abs(bulk(t) - bulk(s)) < 1e-3 * Math.abs(bulk(s)) + 0.01 ? t : s;
  } catch { return s; }
}
/** A solid made k[0], k[1], k[2] times as big along the axes, away from 0, 0, 0. Straight-sided ways stay exact; only what really changes shape is stretched. */
function resized(s, k) {
  const even = k[0] === k[1] ? k[0] : k[1] === k[2] ? k[1] : 1;
  let t = even === 1 ? s : K.scale(s, V([0, 0, 0]), even), left = k.map((v) => v / even);
  const b = boxOf(t), ends = K.getSubShapes(t, 'vertex').map((v) => A(K.vertexPosition(v)));
  left = left.map((v, i) => {
    if (Math.abs(v - 1) < 1e-9) return 1;
    const lo = b[i], L = b[i + 3] - lo, n = [0, 1, 2].map((j) => (j === i ? 1 : 0));
    if (!ends.length || ends.some((p) => Math.abs(p[i] - lo) > 1e-3 && Math.abs(p[i] - lo - L) > 1e-3)) return v;
    try { // the same all the way along: just longer or shorter
      const q = K.stretch(t, V(n.map((z) => z * (v > 1 ? lo + L / 2 : lo + L - (L * v) / 2))), V(n), L * (v - 1)), by = lo * v - lo;
      if (!K.isValid(q) || Math.abs(bulk(q) - bulk(t) * v) > 0.01 * bulk(t) * v) return v;
      t = K.translate(q, ...n.map((z) => z * by)); return 1;
    } catch { return v; }
  });
  return left.every((v) => v === 1) ? t : crisp(K.generalTransform(t, [left[0], 0, 0, 0, 0, left[1], 0, 0, 0, 0, left[2], 0]));
}
const straight = (m) => [[0, 1], [0, 2], [1, 2]].every(([i, j]) => Math.abs(m[i] * m[j] + m[i + 4] * m[j + 4] + m[i + 8] * m[j + 8]) < 1e-6) && [0, 1, 2].every((i) => Math.abs(Math.hypot(m[i], m[i + 4], m[i + 8]) - 1) < 1e-6);
/** A side carried along by any of these moves. */
const taken = (face, m) => (straight(m) ? K.transform(face, m) : crisp(K.generalTransform(face, m)));
/** Where a part step puts a solid: sized, turned, moved, and every copy or its mirror image. */
function reposed(s, f) {
  const k = grown(f);
  if (k.some((v) => v !== 1)) {
    const own = mul(shiftBy(...f.c), qMat(f.q0 || [0, 0, 0, 1]));
    s = K.transform(resized(K.transform(s, inv(own)), k), own);
  }
  const M = seat({ ...f, d: undefined });
  s = [[0, 1], [5, 1], [10, 1], [1, 0], [2, 0], [4, 0], [6, 0], [8, 0], [9, 0]].every(([k, v]) => Math.abs(M[k] - v) < 1e-12) ? K.located(s, M) : K.transform(s, M); // only slid along: what is known of its sides stays known
  if (f.flip) { const n = acrossOf(f.flip); return [K.mirror(s, V([f.flip.cx || 0, f.flip.cy || 0, f.flip.cz || 0]), V(n))]; }
  return copied(s, f.pat, BED);
}

/** The same for all that a part step picks up: one shape for each copy. */
function posed({ group }, f) {
  const l = group.map((g) => reposed(g.s, g.f));
  return l.length === 1 ? l[0] : l[0].map((_, c) => tidy(joined(l.map((q) => q[c]))));
}

// ---------- the pieces a build is made of ----------
// The build itself is always one joined-up shape. The pieces it came from are only worked out when she picks one, so they
// cost nothing until then. Something begun on the table is a piece, and so is every copy; what is built on a piece belongs to it,
// unless its step says `apart`: then it is a piece of its own, with its own color even where it touches.
const looseBox = (s) => K.getBoundingBox(s, { precise: false }), sidesOf = (s) => K.subShapeHashes(s, 'face', 0x7fffffff); // the exact box of a wavy shape takes a hundred times as long
const overlap = (p, q, e = 0.01) => p.xmin < q.xmax + e && q.xmin < p.xmax + e && p.ymin < q.ymax + e && q.ymin < p.ymax + e && p.zmin < q.zmax + e && q.zmin < p.zmax + e;
const touching = (a, b) => {
  if (!overlap(looseBox(a), looseBox(b))) return false;
  const have = new Set(sidesOf(a));
  return (have.size && [...sidesOf(b)].some((h) => have.has(h))) || K.distanceBetween(a, b) < 1e-3; // sharing a side settles it at once
};
const cornerOf = (s) => K.getSubShapes(s, 'vertex')[0];
/** Free every shape made since a mark. Pieces that were worked out after it are forgotten too, or a later step would reach for shapes that are gone. */
function release(mark) {
  K.releaseSince(mark);
  for (const s of states) {
    if (s.left?.mark >= mark) s.left = undefined;
    if (s.pcsAt >= mark) s.pcs = s.home = s.pcsAt = s.marks = s.left = undefined;
  }
}
function piecesOf(st) {
  if (!st.shape) return [];
  if (st.pcs) return st.pcs;
  const from = []; // the steps whose pieces aren't known yet, oldest first
  for (let i = st.i; i >= 0 && !states[i].pcs; i--) from.unshift(states[i]);
  for (const s of from) {
    const mark = K.checkpoint();
    let l;
    try { l = [...piecesAfter(states[s.i - 1], s)]; } catch (e) { console.warn('pieces', s.f.t, e.message); l = []; }
    // a piece standing by itself is exactly that solid; a solid no piece accounts for is a new one
    const solids = solidsOf(s.shape);
    let home = l.map((q) => { if (solids.length === 1) return 0; const v = cornerOf(q.s), d = solids.map((z) => K.distanceBetween(v, z)); return d.indexOf(Math.min(...d)); });
    solids.forEach((z, i) => { const n = home.filter((h) => h === i).length; if (n === 1) l[home.indexOf(i)] = { ...l[home.indexOf(i)], s: z }; if (!n) { l.push({ id: `${s.f.id}+${i}`, s: z }); home.push(i); } });
    Object.assign(s, { pcs: l, home, pcsAt: mark });
  }
  return st.pcs;
}
const sameEdge = (e, q) => { const r = K.curveParameters(e); return [0.5, 0.15, 0.85].every((t) => K.distanceBetween(K.makeVertex(...A(K.curvePointAtParam(e, r.first + (r.last - r.first) * t))), q) < 1e-3); };
const splitting = (f) => (q, s) => solidsOf(s).map((z) => [z, bulk(z)]).sort((a, b) => b[1] - a[1]).map(([z], i) => ({ ...q, id: i ? `${q.id}/${f.id}.${i}` : q.id, s: z }));
function piecesAfter(prev, st) {
  const f = st.f, r = st.r, P = prev ? piecesOf(prev) : [];
  if (st.err || !r || f.t === 'texture' || r.idle) return P;
  const split = splitting(f);
  const fresh = (s, o) => solidsOf(s).map((z, i) => ({ id: i ? `${f.id}.${i}` : f.id, s: z, ...o }));
  if (f.t === 'part') {
    const at = (j) => (f.one ? r.ks.indexOf(j) : r.is.indexOf(prev.home[j])), me = P.filter((_, j) => at(j) >= 0), q = qMul(turnOf(f), [0, 0, 0, 1]);
    const put = me.flatMap((p) => reposed(p.s, r.fs[at(P.indexOf(p))]).map((s, c) => ({ id: f.copy || f.flip || c ? `${p.id}~${f.id}.${c}` : p.id, s, q: f.flip || c ? undefined : qMul(q, p.q || [0, 0, 0, 1]), by: f.id, ...(p.apart && { apart: f.copy || f.flip || c ? `${p.apart}~${f.id}.${c}` : p.apart }) })));
    return [...(f.copy || f.flip ? P : P.filter((p) => !me.includes(p))), ...put];
  }
  if (f.t === 'mirror') { const g = findFace(prev, f.f), n = V(g.n), o = V(g.n.map((v) => v * g.d)); return P.flatMap((p) => { const m = K.mirror(p.s, o, n); return touching(p.s, m) ? split(p, tidy(K.fuse(p.s, m))) : [p, { id: `${p.id}~${f.id}`, s: m, ...(p.apart && { apart: `${p.apart}~${f.id}` }) }]; }); }
  if (f.t === 'join') { // the biggest piece that has no color of its own takes the others in
    const me = r.ks.map((k) => P[k]), host = [...me].sort((a, b) => !!a.apart - !!b.apart || bulk(b.s) - bulk(a.s))[0], s = tidy(joined(me.map((p) => p.s)));
    return P.flatMap((p) => (p === host ? split({ ...p, by: undefined }, s) : me.includes(p) ? [] : [p]));
  }
  if (f.t === 'lid') return P; // the lid itself is found as a new solid
  const now = solidsOf(st.shape), members = (i) => P.filter((_, j) => prev.home[j] === i), old = solidsOf(prev?.shape);
  if (f.t === 'hollow' || f.t === 'round') return now.length !== old.length ? [] : old.flatMap((_, i) => {
    const m = members(i);
    if (m.length < 2) return m.map((p) => ({ ...p, s: now[i] }));
    if (f.t === 'hollow') return i === r.at ? [{ id: m[0].id, s: now[i] }] : m; // hollowed out together, so they are one from now on
    return m.map((p) => { // round each piece's own edges. The corner where two of them meet belongs to neither
      const es = K.getSubShapes(p.s, 'edge'), by = new Map(), boxes = [];
      for (const { e, r: size, i: at } of r.edges) if (at === i) { const b = looseBox(e), k = es.findIndex((q, j) => overlap(b, (boxes[j] ||= looseBox(q))) && sameEdge(e, q)); if (k >= 0) by.set(k, size); }
      if (!by.size) return p;
      const l = [...by.keys()].map((k) => es[k]), size = Math.min(...by.values());
      try { const s = f.bevel ? K.chamfer(p.s, l, size) : K.fillet(p.s, l, size); if (K.isValid(s) && solidsOf(s).length === 1) return { ...p, s: solidsOf(s)[0] }; } catch { /* too tight on its own */ }
      return p;
    });
  });
  const tool = r.parts ? joined(r.parts) : r.tool;
  if (r.cut) return P.flatMap((p) => { if (!touching(p.s, tool)) return [p]; const s = tidy(K.cut(p.s, tool)); return s ? split(p, s) : []; });
  if (f.apart && P.length) return [...P, ...fresh(tool, { apart: f.id })];
  const on = f.on || f.f, spin = f.t === 'solid' && f.on === 'bed' ? { q: turnOf(f) } : {};
  if (!P.length || on === 'bed' || on.board) return [...P, ...fresh(tool, spin)];
  if (r.each) return r.each.reduce((Q, e) => grownOn(prev, f, e, Q), P);
  return grownOn(prev, f, r, P, tool);
}
/** The pieces after something was added to them: it becomes part of the piece it was made on. */
function grownOn(prev, f, r, P, tool = r.tool) {
  const on = r.on || f.on || f.f, fresh = (s) => solidsOf(s).map((z, i) => ({ id: i ? `${f.id}.${i}` : f.id, s: z })), split = splitting(f);
  if (f.t === 'face') { // pulling a side that runs over several pieces makes each of them bigger
    const own = P.map((p) => K.getSubShapes(p.s, 'face').filter((q) => onSame(q, r.face) && K.distanceBetween(q, r.face) < 0.01));
    if (own.filter((l) => l.length).length > 1) return P.flatMap((p, j) => (own[j].length ? split(p, tidy(K.fuse(p.s, K.common(tool, joined(own[j].map((q) => K.extrude(q, ...r.by))))))) : [p]));
  }
  const spot = K.makeVertex(...(r.on ? r.on.p : on.spot ? onSkin(prev, on.spot).o : findFace(prev, on).p)), hit = P.filter((p) => touching(p.s, tool)), host = [...hit].reverse().find((p) => K.distanceBetween(spot, p.s) < 1e-3) || hit[hit.length - 1];
  return host ? P.flatMap((p) => (p === host ? split(p, tidy(K.fuse(p.s, tool))) : [p])) : [...P, ...fresh(tool)];
}

// ---------- one color for everything that is joined ----------
/** A color number for each separate part: 0 is the build's own color. Parts that join take the older one's color. */
function tints(st) {
  if (!st.shape) return [];
  if (st.tint) return st.tint;
  const now = solidsOf(st.shape);
  if (now.length === 1) return (st.tint = [0]);
  const prev = states[st.i - 1], f = st.f, r = st.r;
  if (prev && st.shape === prev.shape) return (st.tint = tints(prev));
  const was = solidsOf(prev?.shape), old = prev ? tints(prev) : [], out = now.map(() => -1), kept = prev ? marks(prev).map((q) => q.n) : [], part = f.t === 'part' && r, put = part && joined(r.parts), moved = part && !f.copy && !f.flip && !r.mates;
  const corners = (l) => l.map((s) => cornerOf(s)), inIt = (v, s) => K.distanceBetween(v, s) < 1e-3, nowAt = corners(now), wasAt = corners(was), putAt = put ? corners(solidsOf(put)) : [];
  const mine = now.map((s) => putAt.some((v) => inIt(v, s))), order = now.map((s, i) => [i, mine[i] ? 1 : 0, -bulk(s)]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map((q) => q[0]), used = new Set();
  for (const i of order) {
    const from = was.map((_, j) => j).filter((j) => !used.has(j) && (moved && r.is.includes(j) ? (r.is.length > 1 ? inIt(r.ends[r.is.indexOf(j)], now[i]) : mine[i]) : touching(now[i], was[j]) && (inIt(wasAt[j], now[i]) || inIt(nowAt[i], was[j]))));
    for (const j of from) used.add(j);
    if (from.length) out[i] = Math.min(...from.map((j) => old[j]));
  }
  st.news = new Map(); // the numbers that start here, and the number of what each was made from
  for (const i of now.keys()) if (out[i] < 0) {
    let k = 0; while (out.includes(k) || kept.includes(k)) k++; out[i] = k;
    const from = part ? (f.one ? r.ks.map((j) => ({ s: piecesOf(prev)[j].s, n: old[prev.home[j]] })) : r.is.map((j) => ({ s: was[j], n: old[j] }))) : [];
    st.news.set(k, (from.length > 1 ? from.find((q, j) => reposed(q.s, r.fs[j]).some((s) => inIt(nowAt[i], s))) : from[0])?.n);
  }
  return (st.tint = out);
}
/** A name for each color number that stays the same whatever is built later, and the name of what it was copied from: { key, like }. The build's own is ''. */
function keys(st) {
  if (!st.shape) return new Map();
  if (st.keys) return st.keys;
  const prev = states[st.i - 1], old = prev ? keys(prev) : new Map(), out = new Map();
  let c = 0;
  for (const n of tints(st)) out.set(n, !n ? { key: '' } : (!st.news?.has(n) && old.get(n)) || { key: `${st.f.id}.${c++}`, like: old.get(st.news?.get(n))?.key });
  return (st.keys = out);
}
/** The same for a New piece: what it is a copy of can be read from its name. */
const ownKey = (p) => { const i = p.apart.lastIndexOf('~'); return { key: p.apart, ...(i > 0 && { like: p.apart.slice(0, i) }) }; };
/** The pieces that keep their own color even where they touch: { p: the piece, home: the solid it is in, n: its color number }. */
function marks(st) {
  if (!st.pcs?.some((p) => p.apart)) return [];
  if (st.marks) return st.marks;
  const prev = states[st.i - 1], now = new Map((prev ? marks(prev) : []).map((q) => [q.p.apart, q.n])), used = new Set(tints(st)), mine = new Set(st.pcs.map((p) => p.apart));
  for (const [k, n] of now) if (mine.has(k)) used.add(n);
  return (st.marks = st.pcs.flatMap((p, j) => {
    if (!p.apart) return [];
    if (!now.has(p.apart)) { let n = 1; while (used.has(n)) n++; used.add(n); now.set(p.apart, n); }
    return [{ p, home: st.home[j], n: now.get(p.apart) }];
  }));
}
/** Give the sides of those pieces their color: `h` on a side, or a finer `skin` where one side runs over two pieces or has a texture. */
function marked(m, l, faces) {
  const first = m.tints.length, at = (q) => first + l.indexOf(q), clear = (a, b) => a.xmin > b.xmax + 0.01 || b.xmin > a.xmax + 0.01 || a.ymin > b.ymax + 0.01 || b.ymin > a.ymax + 0.01 || a.zmin > b.zmax + 0.01 || b.zmin > a.zmax + 0.01;
  m.tints = [...m.tints, ...l.map((q) => q.n)];
  const own = [...l].reverse().map((q) => ({ q, box: looseBox(q.p.s), sides: K.getSubShapes(q.p.s, 'face').map((s) => ({ s, box: looseBox(s) })) })), bits = new Map();
  const meshOf = (z) => z.mesh ||= K.meshShape(z.s, { linearDeflection: m.dev, angularDeflection: 0.22 });
  m.faces.forEach((f, i) => {
    const whole = faces[i], box = looseBox(whole), plain = f.plane || !/spline|bezier|extrusion|revolution|other/i.test(f.c), near = own.map((o) => ({ ...o, on: clear(box, o.box) ? [] : o.sides.filter((z) => !clear(box, z.box) && (plain ? onSame(z.s, whole) : !K.surfaceType(z.s).startsWith('plane'))) })).filter((o) => o.on.length);
    if (!near.length) return;
    // Worked out on the triangles that are drawn. Asking the modeller for the shared part of two sides can take it forever on wavy outlines
    if (f.plane) return X.scoped(() => {
      let left = X.flatArea(f.plane, m.pos, m.idx, f.a, f.n);
      const all = left.area(), cut = [];
      for (const { q, on } of near) {
        const c = X.shared(left, on.map((z) => { const t = meshOf(z); return X.flatArea(f.plane, t.positions, t.indices, 0, t.indices.length); }));
        if (!c) continue;
        if (!c.rest) { if (!cut.length) f.h = at(q); else cut.push([c.both, at(q)]); left = null; break; }
        cut.push([c.both, at(q)]); left = c.rest;
      }
      if (cut.length && all > 0) bits.set(i, [...cut, ...(left ? [[left, f.s]] : [])].map(([c, h]) => [X.standing(f.plane, c), h]));
    });
    const step = Math.max(3, Math.ceil(f.n / 72) * 3), spot = []; // a curved side: some spots on it tell whose it is
    if (!plain) for (let k = f.a; k < f.a + f.n; k += step) spot.push([0, 1, 2].map((c) => (m.pos[m.idx[k] * 3 + c] + m.pos[m.idx[k + 1] * 3 + c] + m.pos[m.idx[k + 2] * 3 + c]) / 3));
    const A0 = plain ? K.getSurfaceArea(whole) : 0, cut = [];
    let g = whole;
    for (const { q, on } of near) {
      if (!plain) { if (X.beside(spot, on.map(meshOf), m.dev * 1.5) > spot.length / 2) { f.h = at(q); break; } continue; }
      if (!on.some((z) => K.distanceBetween(z.s, whole) < 0.01)) continue;
      let c, a = 0;
      try { c = K.common(g, q.p.s); a = K.getSurfaceArea(c); } catch { continue; }
      if (a < A0 * 1e-3) continue;
      if (a > A0 * 0.999) { f.h = at(q); break; }
      cut.push([c, at(q)]);
      try { g = K.cut(g, q.p.s); } catch { break; }
      if (K.getSurfaceArea(g) < A0 * 1e-3) { g = null; break; }
    }
    if (cut.length) bits.set(i, [...cut, ...(g ? [[g, f.s]] : [])].map(([c, h]) => [K.meshShape(c, { linearDeflection: m.dev, angularDeflection: 0.22 }), h]));
  });
  if (!bits.size && !m.skin) return;
  const pos = [], nor = [], of = [];
  m.faces.forEach((f, i) => {
    const put = (P, N, idx, a, n, h) => { for (let j = a; j < a + n; j++) { const v = idx[j] * 3; pos.push(P[v], P[v + 1], P[v + 2]); nor.push(N[v], N[v + 1], N[v + 2]); of.push(h); } };
    if (!bits.has(i)) return put(m.pos, m.nor, m.idx, f.a, f.n, f.h ?? f.s);
    for (const [q, h] of bits.get(i)) { put(q.positions, q.normals, q.indices, 0, q.indices.length, h); }
  });
  if (m.skin) m.skin.of = X.recolored(m.skin, { pos, of }, own.map(({ box: b }) => [b.xmin, b.ymin, b.zmin, b.xmax, b.ymax, b.zmax]));
  else m.skin = { pos: Float32Array.from(pos), nor: Float32Array.from(nor), of: Uint16Array.from(of) };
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
// ---------- textures ----------
// A texture never changes the solid itself. Each step keeps a list of painted sides, { id, face }, and the texture is
// laid on the finished build at the very end, so drawing, rounding and measuring go on working with clean sides.
/** The curved side a texture was put on: the nearest one of the same kind. */
function findCurved(st, ref) {
  const v = K.makeVertex(...ref.p);
  let best = null, bd = 25;
  for (const q of st.shape ? K.getSubShapes(st.shape, 'face') : []) if (K.surfaceType(q) === ref.c) { const d = K.distanceBetween(v, q); if (d < bd) { bd = d; best = q; } }
  if (!best) throw new Oops('The side for this texture is gone.');
  return best;
}
/** Is face q part of the same surface as the painted one? */
function onSame(q, face) {
  const a = planeOf(q), b = planeOf(face);
  if (a || b) return !!a && !!b && samePlane(a, b, 5e-3) && dot(a.n, b.n) > 0;
  const kinds = [K.surfaceType(q), K.surfaceType(face)]; if (kinds[0] !== kinds[1] && !kinds.some((k) => /spline/i.test(k))) return false; // stretching can turn a round side into a free-form one in the same place
  const u = K.uvBounds(q);
  return [[0.37, 0.41], [0.71, 0.66]].every(([i, j]) => { const p = K.pointOnSurface(q, u.uMin + (u.uMax - u.uMin) * i, u.vMin + (u.vMax - u.vMin) * j), w = K.uvFromPoint(face, p), r = K.pointOnSurface(face, w.u, w.v); return Math.hypot(p.x - r.x, p.y - r.y, p.z - r.z) < 0.02; });
}
const carried = (paint, moves) => paint.flatMap((t) => moves.map((m) => ({ ...t, face: taken(t.face, m) })));

/** A side laid out flat: where a point of it goes (`flat`), and the way back out to the surface (`bend`). */
function chart(face, turn, fine) {
  const g = planeOf(face);
  if (g) {
    const f = frameOf(g.n, g.d), c = Math.cos((turn * Math.PI) / 180), s = Math.sin((turn * Math.PI) / 180), x = f.x.map((v, i) => v * c + f.y[i] * s), y = f.y.map((v, i) => v * c - f.x[i] * s);
    const wall = Math.abs(g.n[2]) < 0.3 && !turn, t0 = wall ? f.o[2] / y[2] : 0; // rows on upright walls start at the table, so they meet at the corners
    return { ps: 0, pt: 0, st: () => 1, step: [0, 0], fit: !wall, flat: (p) => { const q = add(p, f.o, -1); return [dot(q, x), dot(q, y) + t0]; }, bend: (a, b, h) => [0, 1, 2].map((i) => f.o[i] + x[i] * a + y[i] * (b - t0) + f.n[i] * h) };
  }
  const kind = K.surfaceType(face), b = K.uvBounds(face), P = (u, v) => A(K.pointOnSurface(face, u, v)), gap = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const round = ['cylinder', 'cone', 'sphere', 'torus'].includes(kind), um = (b.uMin + b.uMax) / 2, vm = (b.vMin + b.vMax) / 2;
  let pu = round ? Math.PI * 2 : 0;
  const pv = kind === 'torus' ? Math.PI * 2 : 0;
  if (!pu && [0.2, 0.5, 0.8].every((k) => { const v = b.vMin + (b.vMax - b.vMin) * k; return gap(P(b.uMin, v), P(b.uMax, v)) < 1e-3; })) pu = b.uMax - b.uMin;
  // a ruler along each direction: how many millimetres from the start
  const ruler = (from, size, at) => { const n = 240, l = [0]; let p = at(from); for (let i = 1; i <= n; i++) { const q = at(from + (size * i) / n); l.push(l[i - 1] + gap(p, q)); p = q; } const L = l[n];
    const to = (w) => { const k = Math.max(0, Math.min(n - 1e-9, ((w - from) / size) * n)), i = Math.floor(k); return l[i] + (l[i + 1] - l[i]) * (k - i) + (((w - from) / size) * n - k) * (L / n); };
    const back = (d) => { if (d <= 0) return from + (d / L) * size; if (d >= L) return from + size + ((d - L) / L) * size; let a = 0, c = n; while (c - a > 1) { const m = (a + c) >> 1; if (l[m] <= d) a = m; else c = m; } return from + (size * (a + (d - l[a]) / (l[a + 1] - l[a] || 1))) / n; };
    return { L, to, back }; };
  const u0 = pu ? (round ? 0 : b.uMin) : b.uMin, U = ruler(u0, pu || b.uMax - b.uMin, (u) => P(u, vm)), W = ruler(pv ? 0 : b.vMin, pv || b.vMax - b.vMin, (v) => P(um, v));
  if (!(U.L > 1e-3 && W.L > 1e-3)) return null;
  const e = 1e-3, slope = (u, v) => gap(P(u - e * (b.uMax - b.uMin), v), P(u + e * (b.uMax - b.uMin), v)), s0 = slope(um, vm) || 1, wide = [];
  for (let i = 0; i <= 60; i++) wide.push(slope(um, W.back((W.L * i) / 60)) / s0);
  // t goes up the side, and s to the right as seen from outside
  const a0 = P(um, vm), dv = add(P(um, vm + e * (b.vMax - b.vMin)), a0, -1), du = add(P(um + e * (b.uMax - b.uMin), vm), a0, -1), n = A(K.surfaceNormal(face, um, vm)), ft = dv[2] < -1e-3 * Math.hypot(...dv) ? -1 : 1, hand = dot(cross(du, dv), n) > 0 ? 1 : -1, fs = ft * hand;
  const S = (d) => (fs > 0 ? d : U.L - d), R = (d) => (ft > 0 ? d : W.L - d), per = (d, p) => (p ? ((d % p) + p) % p : d);
  const ps = pu ? U.L : 0, pt = pv ? W.L : 0;
  // where a point lies on a free-form side: start from the nearest of a grid of points and close in (asking the modeller takes far longer)
  let net = null;
  const seek = (p) => {
    const N = 48, U1 = b.uMax - b.uMin, V1 = b.vMax - b.vMin;
    if (!net) { net = []; for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) { const u = b.uMin + (U1 * i) / N, v = b.vMin + (V1 * j) / N; net.push([u, v, ...P(u, v)]); } }
    let u = 0, v = 0, bd = Infinity;
    for (const q of net) { const d = (q[2] - p[0]) ** 2 + (q[3] - p[1]) ** 2 + (q[4] - p[2]) ** 2; if (d < bd) { bd = d; u = q[0]; v = q[1]; } }
    const hu = U1 * 1e-4, hv = V1 * 1e-4, into = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
    for (let i = 0; i < 12; i++) {
      const q = P(u, v), su = u + hu > b.uMax ? -hu : hu, sv = v + hv > b.vMax ? -hv : hv, r = add(p, q, -1), a = add(P(u + su, v), q, -1).map((x) => x / su), c = add(P(u, v + sv), q, -1).map((x) => x / sv);
      const aa = dot(a, a), ac = dot(a, c), cc = dot(c, c), D = aa * cc - ac * ac; if (Math.hypot(...r) < 1e-4 || D < 1e-14) break;
      const u2 = into(u + (dot(r, a) * cc - dot(r, c) * ac) / D, b.uMin, b.uMax), v2 = into(v + (dot(r, c) * aa - dot(r, a) * ac) / D, b.vMin, b.vMax);
      if (Math.abs(u2 - u) < U1 * 1e-7 && Math.abs(v2 - v) < V1 * 1e-7) break;
      u = u2; v = v2;
    }
    return gap(P(u, v), p) < 0.02 ? { u, v } : K.uvFromPoint(face, V(p));
  };
  // how long a straight bit may be before it strays from the curve, each way
  const sag = (x) => { let most = 0; for (const i of [0.1, 0.3, 0.5, 0.7, 0.9]) for (const j of [0.1, 0.3, 0.5, 0.7, 0.9]) { const c = [U.L * i, W.L * j], g = (k) => { const q = [...c]; q[x] += k; return P(U.back(q[0]), W.back(q[1])); }, [p, q, r] = [g(-0.5), g(0), g(0.5)]; most = Math.max(most, Math.hypot(...q.map((v, l) => v - (p[l] + r[l]) / 2))); } return most < 2e-4 ? 0 : Math.max(0.5, Math.sqrt((fine ? 0.03 : 0.08) / most)); };
  return {
    ps, pt, fit: false, kind, step: [sag(0), sag(1)],
    st: (t) => { const k = Math.max(0, Math.min(59.999, (R(per(t, pt)) / W.L) * 60)), i = Math.floor(k); return wide[i] + (wide[i + 1] - wide[i]) * (k - i); },
    flat: (p) => { const q = round ? K.uvFromPoint(face, V(p)) : seek(p); return [S(U.to(q.u)), R(W.to(q.v))]; },
    bend: (s, t, h) => { const u = U.back(S(per(s, ps))), v = W.back(R(per(t, pt))); return add(P(u, v), unit(A(K.surfaceNormal(face, u, v))), h); },
  };
}

/** Lay every texture on the build. `m` is its mesh from describe(), `fs` its faces in the same order. Returns the new mesh, and what happened for each texture step. */
let laid = new Map(); // layers worked out before, so changing one side doesn't redo the others
function textured(st, m, fs) {
  const said = {}, paint = new Map(), on = {};
  for (const t of st.paint || []) said[t.id] = { err: 'The side for this texture is gone.' };
  fs.forEach((q, i) => { for (const t of st.paint || []) if (onSame(q, t.face) && K.distanceBetween(q, t.face) < 0.01) { paint.set(i, t); on[i] = t.id; said[t.id] = {}; } });
  const live = [...paint].filter(([, t]) => Math.abs(t.d) >= 0.05);
  if (!live.length) return { said, on };
  const near = X.neighbours(m), deep = new Map(live.map(([i, t]) => [i, t.d])), keep = new Map(), layers = [];
  for (const [i, t] of live) if (t.d < 0) { const d = -Math.min(-t.d, X.behind(m, near, i, (j) => (j !== i && keep.has(j) ? -keep.get(j) : 0))); keep.set(i, d); deep.set(i, d); said[t.id].used = Math.min(said[t.id].used ?? 9, -d); }
  for (const [i, t] of live) {
    const d = deep.get(i), f = m.faces[i], at = new Map(), edges = X.rim(m, near, i);
    if (Math.abs(d) < 0.1) continue;
    const key = JSON.stringify([t.k, d, t.size, t.turn, m.dev, edges.map((e) => [Math.round(e.bend * 100), d > 0 ? Math.max(0, deep.get(e.to) || 0) : 0]), Array.from(m.idx.subarray(f.a, f.a + f.n), (v) => [0, 1, 2].map((j) => Math.round(m.pos[v * 3 + j] * 500)).join())]);
    let l = laid.get(key);
    if (!l) {
      try {
        const c = chart(fs[i], t.turn || 0, m.dev < 0.03);
        if (!c) continue;
        const pts = (v) => { let p = at.get(v); if (!p) at.set(v, (p = c.flat([m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2]]))); return p; }, tris = [], corner = [];
        for (let q = f.a; q < f.a + f.n; q += 3) {
          let p = [0, 1, 2].map((j) => [...pts(m.idx[q + j])]);
          // a point at the very tip can be anywhere round it, and a triangle across the join comes back in one piece
          if (c.ps) { const tip = p.findIndex((a) => c.st(a[1]) < 1e-3), ref = p[tip === 0 ? 1 : 0]; p.forEach((a, j) => { if (j !== tip) a[0] -= c.ps * Math.round((a[0] - ref[0]) / c.ps); }); if (tip >= 0) p[tip][0] = (p[(tip + 1) % 3][0] + p[(tip + 2) % 3][0]) / 2; const k = Math.floor((p[0][0] + p[1][0] + p[2][0]) / 3 / c.ps); p.forEach((a) => { a[0] -= k * c.ps; }); }
          if (c.pt) { p.forEach((a) => { a[1] -= c.pt * Math.round((a[1] - p[0][1]) / c.pt); }); const k = Math.floor((p[0][1] + p[1][1] + p[2][1]) / 3 / c.pt); p.forEach((a) => { a[1] -= k * c.pt; }); }
          corner.push(...p);
          const w = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0]);
          if (Math.abs(w) > 1e-9) tris.push(w > 0 ? p : [p[0], p[2], p[1]]);
        }
        const strips = [], cuts = [], wings = [];
        for (const e of edges) {
          const j = e.c - f.a, t3 = j - (j % 3), a = corner[j], b = corner[t3 + ((j + 1) % 3)], z = corner[t3 + ((j + 2) % 3)], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (L < 1e-6) continue;
          let o = [(b[1] - a[1]) / L, (a[0] - b[0]) / L]; if ((z[0] - a[0]) * o[0] + (z[1] - a[1]) * o[1] > 0) o = [-o[0], -o[1]];
          const quad = (k0, k1) => { const q = [[a[0] + o[0] * k0, a[1] + o[1] * k0], [b[0] + o[0] * k0, b[1] + o[1] * k0], [b[0] + o[0] * k1, b[1] + o[1] * k1], [a[0] + o[0] * k1, a[1] + o[1] * k1]], w = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[1][1] - q[0][1]) * (q[2][0] - q[0][0]); return w > 0 ? q : q.reverse(); };
          const other = deep.get(e.to) || 0;
          // two raised sides meeting at a corner: both reach round it, so the corner is filled
          if (d > 0 && other > 0 && e.bend > 0.4 && e.bend < 2.2 && (!c.kind || c.kind === 'cylinder' || c.kind === 'cone')) { const w = Math.tan(e.bend / 2) * Math.min(d, other); strips.push(quad(-0.05, w)); wings.push({ a, b, o: [o[0] * w, o[1] * w] }); }
          // pressing in beside a sharp edge would come out of the other side
          if (d < 0 && e.bend > 1.65) cuts.push(quad(0.1, -(0.6 - d * Math.tan(e.bend - Math.PI / 2))));
        }
        for (const p of wings) for (const q of wings) if (p !== q && Math.hypot(p.b[0] - q.a[0], p.b[1] - q.a[1]) < 1e-4 && Math.abs(p.o[0] * q.o[1] - p.o[1] * q.o[0]) > 0.02) { const r = [p.b, add([...p.b, 0], [...p.o, 0]).slice(0, 2), [p.b[0] + p.o[0] + q.o[0], p.b[1] + p.o[1] + q.o[1]], [p.b[0] + q.o[0], p.b[1] + q.o[1]]], w = (r[1][0] - r[0][0]) * (r[2][1] - r[0][1]) - (r[1][1] - r[0][1]) * (r[2][0] - r[0][0]); strips.push(w > 0 ? r : r.reverse()); }
        const all = [...corner, ...strips.flat()], lo = (k) => all.reduce((v, p) => Math.min(v, p[k]), Infinity), hi = (k) => all.reduce((v, p) => Math.max(v, p[k]), -Infinity);
        l = X.scoped(() => X.layer({ ...c, tris, strips, cuts, s0: lo(0), s1: hi(0), t0: lo(1), t1: hi(1) }, { k: t.k, d, size: t.size }));
      } catch (e) { console.warn('texture', t.k, e.message || e); said[t.id] = { err: "This texture couldn't be put on this side. Try another one." }; continue; }
      if (laid.size > 80) laid.delete(laid.keys().next().value);
      laid.set(key, l);
    }
    layers.push(...l);
  }
  const mesh = layers.length ? X.dress(m, layers) : null;
  if (layers.length && !mesh) for (const [, t] of live) said[t.id] = { err: "Textures can't be put on this build. Try undoing the last round edge." };
  return { said, on, mesh };
}

const STEPS = {
  texture(st, f) {
    if (!st.shape) throw new Oops('The side for this texture is gone.');
    const face = f.f.c ? findCurved(st, f.f) : findFace(st, f.f).face;
    return { shape: st.shape, paint: [...st.paint, { id: f.id, k: f.k, d: f.d, size: f.size || 1, turn: f.turn || 0, face }] };
  },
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
      const fs = facesFor(f.paths, f.picks, extra, [], f.fill), b = K.getBoundingBox(gather(fs)), left = f.side !== 'right';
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
    const fs = facesFor(f.paths, f.picks, extra, f.picks ? [] : bars, f.fill);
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
    const paint = st.paint.map((t) => (onSame(g.face, t.face) && K.distanceBetween(g.face, t.face) < 0.01 ? { ...t, face: K.translate(g.face, ...g.n.map((v) => v * h)) } : t)); // its texture goes with it
    const one = (q) => ({ tool: K.extrude(q.face, ...q.n.map((v) => v * h)), face: q.face, by: q.n.map((v) => v * h), on: q });
    if (!f.more?.length) return { ...one(g), cut: h < 0, paint };
    const l = [g, ...f.more.map((r) => findFace(st, r))].filter((q, i, a) => a.findIndex((z) => K.isSame(z.face, q.face)) === i).map(one);
    return { tool: tidy(joined(l.map((q) => q.tool))), each: l, cut: h < 0, paint: l.slice(1).reduce((p, { on, by }) => p.map((t) => (onSame(on.face, t.face) && K.distanceBetween(on.face, t.face) < 0.01 ? { ...t, face: K.translate(on.face, ...by) } : t)), paint) };
  },
  solid(st, f) {
    const page = pageFor(st, f.on), hole = HOLES.has(f.k), d = { ...f.d }, q = turnOf(f);
    if (hole && f.thru) d.h = span(st);
    const s = place(K.transform(solidAt(f, d, page.where === 'spot' || Math.hypot(q[0], q[1]) > 0.01), seat(f)), page.frame);
    const parts = copied(s, f.pat, patFrame(f.on, page.frame));
    return { tool: joined(parts), parts, cut: hole || f.op === 'cut' };
  },
  part(st, f) {
    if (idle(f)) return { shape: st.shape, idle: true };
    const own = partOf(st, f), { rest, i, k, mates } = own, parts = posed(own, f), all = joined(parts), stay = staying(st, f, own), now = f.one || f.copy || f.flip;
    // well clear of everything else there is nothing to work out
    const apart = (a, b) => a.xmin > b.xmax || b.xmin > a.xmax || a.ymin > b.ymax || b.ymin > a.ymax || a.zmin > b.zmax || b.zmin > a.zmax, here = now && looseBox(all), clear = now && stay.every((s) => apart(looseBox(s), here)), shape = !stay.length ? gather(solidsOf(all)) : clear ? gather([...stay, ...solidsOf(all)]) : tidy(K.fuse(gather(stay), all));
    let paint;
    if (now) {
      const go = own.group.flatMap((g) => carried(st.paint.filter((t) => wears(g.s, t)), spots(g.f, BED))); // a copy's textures are its own
      paint = [...(f.copy || f.flip ? st.paint : st.paint.filter((t) => stay.some((s) => wears(s, t)))), ...(f.copy || f.flip ? go.map((t) => ({ ...t, id: `${f.id}:${t.id}` })) : go)];
    } else { const on = (g) => (t) => K.distanceBetween(t.face, g.s) < 0.01; paint = [...st.paint.filter((t) => !own.group.some((g) => on(g)(t))), ...own.group.flatMap((g) => carried(st.paint.filter(on(g)), spots(g.f, BED)))]; }
    return { shape, parts, paint, i, k, is: own.is, ks: own.ks, fs: own.group.map((g) => g.f), ends: own.group.length > 1 ? own.group.map((g) => cornerOf(reposed(g.s, g.f)[0])) : [], mates, joins: solidsOf(shape).length < stay.length + solidsOf(all).length };
  },
  /** Pieces that touch become one piece. The build itself stays as it is. With one spot, the piece there joins all that it touches. */
  join(st, f) {
    const P = piecesOf(st), ks = [];
    for (const p of f.at) { const v = K.makeVertex(...p), d = P.map((q) => K.distanceBetween(v, q.s)), k = d.reduce((a, x, j) => (x < d[a] + 1e-3 ? j : a), 0); if (P.length && !ks.includes(k)) ks.push(k); }
    if (ks.length === 1) P.forEach((q, j) => { if (j !== ks[0] && touching(q.s, P[ks[0]].s)) ks.push(j); });
    if (ks.length < 2) throw new Oops("This piece doesn't touch anything yet. Slide it against another piece, then join them.");
    const got = [ks[0]];
    for (const a of got) for (const b of ks) if (!got.includes(b) && touching(P[a].s, P[b].s)) got.push(b);
    if (got.length < ks.length) throw new Oops("These pieces don't all touch. Slide them together, then join them.");
    return { shape: st.shape, ks };
  },
  round(st, f) {
    if (!st.shape) throw new Oops("There's nothing to round yet.");
    let any = 0, used = f.r;
    const edges = [];
    const out = solidsOf(st.shape).map((s, at) => {
      const es = K.getSubShapes(s, 'edge'), info = edgeInfo(s, es);
      const zmin = K.getBoundingBox(s).zmin;
      let pick = f.e === 'all' ? info.filter((e) => !e.smooth && !(f.keep && e.z1 < zmin + 0.01)).map((e) => e.i) : [...new Set(f.e.map((r) => findEdge(st, es, r)))].filter((i) => i >= 0);
      if (!pick.length) return s;
      any += pick.length;
      const make = (r) => { const l = pick.map((i) => es[i]); return f.bevel ? K.chamfer(s, l, r) : K.fillet(s, l, r); };
      const fit = () => { const [t, r] = largest(f.r, make); return r < Math.min(0.1, f.r) ? [null, 0] : [t, r]; }; // rounder than nothing, or it doesn't count
      let [t, r] = fit();
      if (!t && f.e === 'all') { // leave out the edges that can't be rounded, keep the rest
        pick = pick.filter((i) => { const m = K.checkpoint(); try { K.fillet(s, [es[i]], 0.3); return true; } catch { return false; } finally { release(m); } });
        if (pick.length) [t, r] = fit();
      }
      if (!t) throw new Oops("That corner is too tricky to round. Try fewer edges, or round it before adding the next piece.");
      used = Math.min(used, r);
      edges.push(...pick.map((i) => ({ e: es[i], r, i: at })));
      return t;
    });
    if (!any) throw new Oops('The edge for this step is gone.');
    return { shape: gather(out), used, edges };
  },
  hollow(st, f) {
    const g = findFace(st, f.f), all = solidsOf(st.shape);
    const i = all.findIndex((s) => K.getSubShapes(s, 'face').some((q) => K.isSame(q, g.face)));
    const tw = st.twist, end = tw && dot(g.n, tw.frame.n) * Math.sign(tw.h) > 0.999;
    const [s, used] = end ? largest(f.w, (t) => K.cut(all[i], twistedCore(tw, t))) : largest(f.w, (t) => K.shell(all[i], [g.face], t, 1e-3), () => true);
    if (!s) throw new Oops("This shape couldn't be hollowed. Try hollowing it before rounding.");
    all[i] = solidsOf(s)[0] || s;
    return { shape: gather(all), used, at: i };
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
    return { tool: K.mirror(st.shape, p, n), cut: false, paint: [...st.paint, ...st.paint.map((t) => ({ ...t, face: K.mirror(t.face, p, n) }))] };
  },
};

// ---------- replaying the steps ----------
let states = []; // one per step done: { key, mark, shape, planes, err, used }
function step(prev, f) {
  const st = { f, shape: prev.shape, planes: new Map(prev.planes), paint: prev.paint, err: '', used: undefined, twist: null };
  try {
    const r = (st.r = STEPS[f.t](prev, f));
    if (r && !r.idle) {
      if (r.tool || r.parts) {
        // each copy names its own sides, so names stay put when a pattern is added later
        (r.parts || [r.tool]).forEach((t, c) => K.getSubShapes(t, 'face').forEach((q, i) => { const g = planeOf(q); if (g) st.planes.set(`${f.id}.${c ? c + '_' : ''}${i}`, g); }));
        st.shape = r.shape || combine(prev, r.tool, r.cut);
        st.joins = r.joins || (f.t === 'solid' && f.on === 'bed' && !r.cut && !!prev.shape && solidsOf(st.shape).length <= solidsOf(prev.shape).length);
      } else st.shape = r.shape;
      st.used = r.used; st.twist = r.twist;
      if (r.paint) st.paint = r.paint;
      if (f.t === 'texture') st.twist = prev.twist;
      K.getSubShapes(st.shape, 'face').forEach((q, i) => { const g = planeOf(q); if (g && ![...st.planes.values()].some((o) => samePlane(o, g))) st.planes.set(`${f.id}.r${i}`, g); });
    }
  } catch (e) {
    st.shape = prev.shape; st.planes = prev.planes; st.paint = prev.paint;
    st.err = e instanceof Oops ? e.message : "That didn't work. Try a slightly different size.";
    if (!(e instanceof Oops)) console.warn(f.t, e.message);
  }
  return st;
}
function replay(feats) {
  let i = 0;
  const keys = feats.map((f) => JSON.stringify(f));
  while (i < states.length && i < keys.length && states[i].key === keys[i]) i++;
  if (i < feats.length && i < states.length) { const { mark } = states[i]; states.length = i; release(mark); }
  const own = feats.findIndex((f) => f.apart); // from here on the pieces decide the colors
  for (; i < feats.length; i++) {
    if ((feats[i].one || (own >= 0 && i >= own)) && i) piecesOf(states[i - 1]); // kept with the earlier steps, so moving the piece again doesn't work them out again
    warm(states[i - 1], feats[i]);
    const mark = K.checkpoint(), prev = states[i - 1] || { shape: null, planes: new Map(), paint: [] };
    states.push({ ...step(prev, feats[i]), i, key: keys[i], mark });
  }
  feats.forEach((f, j) => { if (f.one && j) piecesOf(states[j - 1]); });
  if (own >= 0) piecesOf(states[feats.length - 1]);
  return states[feats.length - 1] || { shape: null, planes: new Map(), paint: [] };
}

/** Work out what a moving piece leaves behind before the step itself, so that it outlasts the step. */
function warm(st, f) { if (st?.shape && f.t === 'part' && f.one && !f.copy && !f.flip) try { piecesOf(st); partOf(st, f); } catch { /* the step itself will say */ } }

let drawn = []; // the steps whose picture is kept, so that going back to one is quick
const leans = new Map(); // which way a curved side faces at an edge: most sides stay as they were from one step to the next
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
      const n = fs.slice(0, 2).map((q) => { if (geo[q]) return geo[q].n; const key = `${K.hashCode(e, 0x7fffffff)} ${K.hashCode(faces[q], 0x7fffffff)} ${K.shapeOrientation(faces[q])} ${mid.map((v) => v.toFixed(4))}`, got = leans.get(key); if (got) return got; const uv = K.uvFromPoint(faces[q], V(mid)); const n = unit(A(K.surfaceNormal(faces[q], uv.u, uv.v))); if (leans.size > 20000) leans.clear(); leans.set(key, n); return n; });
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
    out.push({ a: m.faceGroups[i * 3], n: m.faceGroups[i * 3 + 1], plane: g, k, i: fi, c: g ? null : K.surfaceType(faces[fi]), wires: g ? K.subShapeCount(faces[fi], 'wire') : 0, s: piece[fi] || 0 });
  }
  const info = edgeInfo(s, edges, st.planes), w = K.wireframe(s, { source: 'triangulation' }), lines = [];
  for (let i = 0; i * 3 < w.edgeGroups.length; i++) {
    const ei = w.edgeGroupsIndexed ? w.edgeGroupsIndexed[i] : i, e = info[ei];
    if (!e || e.smooth) continue;
    lines.push({ pts: Array.from(w.points.subarray(w.edgeGroups[i * 3], w.edgeGroups[i * 3] + w.edgeGroups[i * 3 + 1])), p: e.p, k: e.k, round: e.round, s: rim[ei] || 0 });
  }
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], P = m.positions;
  for (let i = 0; i < P.length; i++) { const k = i % 3; if (P[i] < b[k]) b[k] = P[i]; if (P[i] > b[k + 3]) b[k + 3] = P[i]; }
  return { pos: m.positions.slice(), nor: m.normals.slice(), idx: m.indices.slice(), faces: out, edges: lines, box: b, pieces: K.subShapeCount(s, 'solid'), dev };
}
/** describe(), with the textures on. `skin` is what the finished surface looks like; picking still goes by the plain sides. */
function finished(st, dev, ang, plain, own = plain ? [] : marks(st)) {
  const r = dressed(st, dev, ang, plain, own);
  if (r.m && !plain) { const k = new Map([...keys(st), ...own.map((q) => [q.n, ownKey(q.p)])]); r.m.keys = r.m.tints.map((n) => k.get(n) || { key: '' }); }
  return r;
}
function dressed(st, dev, ang, plain, own) {
  const m = describe(st, dev, ang);
  if (m) { m.tints = tints(st); if (own.length) m.mixed = [...new Set(own.map((q) => q.home))]; } // the parts that hold a New piece
  if (!m || (!st.paint.length && !own.length)) return { m, said: {} };
  const all = K.getSubShapes(st.shape, 'face');
  if (!st.paint.length) { marked(m, own, m.faces.map((f) => all[f.i])); return { m, said: {} }; }
  const { said, on, mesh } = textured(st, m, m.faces.map((f) => all[f.i]));
  m.faces.forEach((f, i) => { if (on[i]) { const t = st.paint.find((q) => q.id === on[i]); f.tex = on[i]; f.up = Math.max(0, t.d); f.as = { k: t.k, d: t.d, size: t.size }; } });
  if (mesh) {
    const P = mesh.pos, b = (m.full = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
    for (let i = 0; i < P.length; i++) { const k = i % 3; if (P[i] < b[k]) b[k] = P[i]; if (P[i] > b[k + 3]) b[k + 3] = P[i]; }
    m.skin = plain ? mesh : X.shaded(mesh);
    if (!plain && m.pieces > 1) m.skin.of = X.owners(mesh, m);
  }
  if (own.length) marked(m, own, m.faces.map((f) => all[f.i]));
  return { m, said };
}

const NONE = { shape: null, planes: new Map(), paint: [] };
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
const ownParts = (st, f) => (f.t === 'part' ? posed(partOf(st, f), f) : STEPS[f.t](st, f).parts);
/** What a step that changes from `old` to `now` carries along, and how. */
function carriers(st, old, now) {
  const mv = (shape, a, b) => ({ id: old.id, shape, M: b && mul(b, inv(a)) });
  if (!old.of) { const a = spots(old, pageFor(st, old.on).frame), b = spots(now, pageFor(st, now.on).frame); return ownParts(st, old).map((s, c) => mv(s, a[c], b[c])); }
  const F = eachOf(now);
  return partOf(st, old).group.flatMap((g) => { const a = spots(g.f, BED), b = F[g.n] ? spots(F[g.n], BED) : []; return reposed(g.s, g.f).map((s, c) => mv(s, a[c], b[c])); });
}

/** The middle of what a piece is stuck on, across the side it is stuck to: a wing's twin belongs on the other side of it. */
function middle(P, k, home) {
  if (!P[k].apart) return null;
  const all = P.filter((p, j) => j !== k && home[j] === home[k] && touching(p.s, P[k].s)), on = all.filter((p) => !p.apart), a = boxOf(P[k].s);
  if (!all.length) return null;
  const b = (on.length ? on : all).map((p) => boxOf(p.s)).reduce((x, y) => x.map((v, j) => (j < 3 ? Math.min : Math.max)(v, y[j]))), over = [0, 1, 2].map((j) => (Math.min(a[j + 3], b[j + 3]) - Math.max(a[j], b[j])) / Math.min(a[j + 3] - a[j], b[j + 3] - b[j])), j = over.indexOf(Math.min(...over));
  return { way: ['lr', 'ud', 'top'][j], v: (b[j] + b[j + 3]) / 2 };
}
/** The build a step works on. Its pieces are worked out first if the step needs them, so that they outlast the call. */
const ready = (feats, f) => { const st = replay(feats); if (f.one) piecesOf(st); warm(st, f); return st; };

export const api = {
  /** A ready-made shape on its own, to show while it is being moved. */
  shape(k, d, op, way) {
    const m = K.checkpoint();
    try { const q = K.meshShape(solidAt({ k, op, way }, d), { linearDeflection: 0.08, angularDeflection: 0.22 }); return { pos: q.positions.slice(), nor: q.normals.slice(), idx: q.indices.slice() }; } finally { release(m); }
  },
  /** The part under a spot, or with `one` the single piece: its middle, its size along its own directions, and whether the last step already moved it. */
  piece(feats, p, one, mirror) {
    const st = replay(feats), P = piecesOf(st); if (one && !Array.isArray(p[0])) warm(st, { t: 'part', one, at: p });
    const m = K.checkpoint();
    if (Array.isArray(p[0])) try { // several: each by itself, and the box round them all. Picking one twice leaves it out
      const at = new Map();
      for (const q of p) { const { i, k } = partOf(st, { at: q, one }), key = one ? k : i; if (at.has(key)) at.delete(key); else at.set(key, q); }
      const of = [...at].map(([, q]) => ({ q, i: api.piece(feats, q, one) }));
      if (of.length < 2) return of.length ? { ...of[0].i, p: of[0].q } : { none: true };
      const edge = of.map((z) => z.i.edge).reduce((a, b) => a.map((v, j) => (j < 3 ? Math.min : Math.max)(v, b[j]))), upright = (q) => Math.abs(q[0]) + Math.abs(q[1]) < 1e-9;
      return { c: [0, 1, 2].map((j) => (edge[j] + edge[j + 3]) / 2), d0: of[0].i.d0, edge, many: of.length, pieces: P.length, p: of.map((z) => z.q), again: false,
        of: of.map(({ q, i }) => ({ at: q, c: upright(i.q0) ? [i.c[0], i.c[1], i.edge[2]] : i.c, d0: i.d0, q0: i.q0 })) }; // sized from the bottom up, so that it stays standing
    } catch (e) { return { err: e.message }; } finally { release(m); }
    try {
      const { i, k, me } = partOf(st, { at: p, one }), mine = one ? [P[k]] : P.filter((_, j) => st.home[j] === i), q0 = (mine.length === 1 && mine[0].q) || [0, 0, 0, 1];
      const b = boxOf(K.transform(me, inv(qMat(q0)))), r = (v) => Math.round(v * 20) / 20, last = feats[feats.length - 1];
      return { c: app(qMat(q0), [0, 1, 2].map((j) => (b[j] + b[j + 3]) / 2)), d0: { w: r(b[3] - b[0]), d: r(b[4] - b[1]), h: r(b[5] - b[2]) }, q0, many: mine.length, pieces: P.length, again: last?.t === 'part' && !last.of && !!last.one === !!one && mine.every((q) => q.by === last.id), mid: one && mirror ? middle(P, k, st.home) : null, edge: [0, 1, 2, 3, 4, 5].map((j) => (j < 3 ? Math.min : Math.max)(...[0, 1, 2, 3, 4, 5, 6, 7].map((n) => app(qMat(q0), [b[n & 1 ? 3 : 0], b[n & 2 ? 4 : 1], b[n & 4 ? 5 : 2]])[j % 3]))) };
    } catch (e) { return { err: e.message }; } finally { release(m); }
  },
  /** What a part step picks up, and the build it leaves behind, each ready to show. */
  lift(feats, f) {
    const st = ready(feats, f), old = tints(st), m = K.checkpoint();
    try {
      const own = partOf(st, f), stay = staying(st, f, own), was = solidsOf(st.shape), worn = (l) => st.paint.filter((t) => l.some((s) => wears(s, t)));
      const mk = marks(st), held = (q) => (f.one ? own.ks.some((k) => q.p === st.pcs[k]) : own.is.includes(q.home)), some = (l, own, tint, paint) => l.length && finished({ shape: gather(l), planes: st.planes, keys: keys(st), paint: paint || worn(l), tint: tint || l.map((s) => old[Math.max(0, (was.length > 1 ? was.findIndex((w) => touching(w, s)) : 0))] ?? 0) }, undefined, undefined, false, own).m;
      const put = own.group.map((g) => ({ f: { ...g.f, u: 0, v: 0, z: 0, q: undefined, r: undefined, flip: undefined, pat: undefined }, s: g.s })).map((g) => ({ ...g, t: f.of ? reposed(g.s, g.f)[0] : g.s })); // several are shown in their new sizes
      const sized = f.of && st.paint.length && own.group.length ? { paint: put.flatMap((g) => carried(st.paint.filter((t) => wears(g.s, t)), spots(g.f, BED))) } : null;
      const t = some(put.map((g) => g.t), mk.filter(held).map((q) => (f.of ? { ...q, p: { ...q.p, s: f.one ? put[own.ks.findIndex((k) => st.pcs[k] === q.p)].t : reposed(q.p.s, put[own.is.indexOf(q.home)].f)[0] } } : q)), own.group.map((_, n) => old[f.one ? st.home[own.ks[n]] : own.is[n]]), sized?.paint), s = t.skin, b = f.q0 && boxOf(K.transform(own.me, inv(qMat(f.q0)))), r = (v) => Math.round(v * 20) / 20;
      let fresh = 0; while (old.includes(fresh) || mk.some((q) => q.n === fresh)) fresh++;
      const who = (f.one ? own.ks : own.is).map((k) => { const q = f.one && mk.find((z) => z.p === st.pcs[k]), n = q ? q.n : old[f.one ? st.home[k] : k]; return { n, k: q ? ownKey(q.p) : keys(st).get(n), apart: !!q }; });
      const alone = f.one && mk.find(held), many = !f.copy && !f.flip && (f.of ? true : !f.one && mk.some(held)), of = many && (s ? s.of : t.faces.reduce((o, q) => { for (let i = q.a; i < q.a + q.n; i++) o[t.idx[i]] = q.h ?? q.s; return o; }, new Uint16Array(t.pos.length / 3)));
      return { who, mix: !f.one && mk.some(held), tool: { pos: s ? s.pos : t.pos, nor: s ? s.nor : t.nor, idx: s ? Uint32Array.from({ length: s.pos.length / 3 }, (_, i) => i) : t.idx, ...(of && { of, tints: t.tints, keys: t.keys }) }, tint: f.copy || f.flip ? fresh : alone ? alone.n : old[own.i], base: some(stay, f.copy || f.flip ? mk : mk.filter((q) => !held(q))) || null, d0: b && { w: r(b[3] - b[0]), d: r(b[4] - b[1]), h: r(b[5] - b[2]) } };
    } catch (e) { return { err: e.message }; } finally { release(m); }
  },
  /** Which ready-made shape is under a spot on the build? The latest one wins. `alone`: it is a whole part by itself. `again`: the last step moved this part.
   * A copy is no longer the shape it came from, and a shape that has been copied (`shared`) can't change without its copies. */
  owner(feats, p) {
    const st = replay(feats), m = K.checkpoint();
    let again = false, shared = false;
    try {
      for (let i = feats.length - 1; i >= 0; i--) {
        if (feats[i].t === 'part' && !states[i].err && !states[i].r.idle) { // it was carried here: look for it where it came from
          const own = partOf(before(i), feats[i]), w = own.group.flatMap((g) => { const l = reposed(g.s, g.f); return spots(g.f, BED).filter((q, c) => away(l[c], p) < 0.05); })[0];
          if (feats[i].copy || feats[i].flip) { if (w) return { id: null, again: i === feats.length - 1, alone: false }; if (away(own.me, p) < 0.05) shared = true; continue; }
          if (w) { p = app(inv(w), p); if (i === feats.length - 1) again = true; }
        } else if (feats[i].t === 'solid' && !states[i].err) try {
          const t = STEPS.solid(before(i), feats[i]);
          if (away(t.tool, p) < 0.05) { const v = bulk(t.parts[0]); return { id: feats[i].id, shared, again, alone: !t.cut && solidsOf(st.shape).some((q) => Math.abs(bulk(q) - v) < v * 0.002) }; }
        } catch { /* not this one */ }
      }
      return { id: null, again, alone: false };
    } finally { release(m); }
  },
  /** Let a shape fall towards its page until it touches something. `low` is its lowest spot when it isn't lifted. Returns the lift. */
  drop(feats, f, low) {
    const st = ready(feats, f), m = K.checkpoint();
    try {
      const page = pageFor(st, f.on), n = page.frame.n, up = n[2] > 0.999, floor = up ? -(page.frame.o[2] + low) : -low;
      if (!st.shape) return { z: floor };
      const flat = { ...f, z: 0, pat: null }, part = f.t === 'part' && partOf(st, f), stay = part && staying(st, f, part), base = part ? stay.length && gather(stay) : st.shape;
      if (!base) return { z: floor };
      const s = part ? posed(partOf(st, flat), flat)[0] : STEPS.solid(st, flat).tool, gap = (z) => K.distanceBetween(K.translate(s, ...n.map((v) => v * z)), base);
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
    } catch (e) { return { err: e.message }; } finally { release(m); }
  },
  /** Step `i` becomes `f`, a moved copy of itself. Later steps that were made on it go along. Returns the later steps. */
  shift(feats, i, f) {
    replay(feats);
    const m = K.checkpoint(), later = feats.slice(i + 1);
    try {
      const movers = carriers(before(i), feats[i], f);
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
            if (g.of) {
              const qs = g.of.map((o) => mover(o.at, []));
              if (!qs.some(Boolean)) return g;
              const of = g.of.map((o, n) => (qs[n] ? { ...o, at: app(qs[n].M, o.at), c: app(qs[n].M, o.c) } : o)), to = { ...g, at: of[0].at, of }, one = qs.every((q) => q && same(q.M, qs[0].M));
              if (one) { to.c = app(qs[0].M, g.c); if (g.copy) { to.u += g.c[0] - to.c[0]; to.v += g.c[1] - to.c[1]; to.z = (g.z || 0) + g.c[2] - to.c[2]; } }
              const F = eachOf(to);
              for (const z of partOf(st, g).group) { const a = spots(z.f, BED), b = spots(F[z.n], BED); reposed(z.s, z.f).forEach((shape, c) => movers.push({ id: g.id, shape, M: mul(b[c], mul(qs[z.n]?.M || shiftBy(0, 0, 0), inv(a[c]))) })); }
              return to;
            }
            const q = mover(g.at, []);
            if (!q) return g;
            const to = { ...g, at: app(q.M, g.at), c: app(q.M, g.c) };
            if (g.copy) { to.u += g.c[0] - to.c[0]; to.v += g.c[1] - to.c[1]; to.z = (g.z || 0) + g.c[2] - to.c[2]; } // a copy stays where she put it
            const a = spots(g, BED), b = spots(to, BED);
            ownParts(st, g).forEach((shape, c) => movers.push({ id: g.id, shape, M: mul(b[c], mul(q.M, inv(a[c]))) }));
            return to;
          }
          if (g.t === 'join') return { ...g, at: g.at.map((p) => { const q = mover(p, []); return q ? app(q.M, p) : p; }) };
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
          if (ref?.c) { const q = mover(ref.p, []); return q ? { ...g, f: { ...ref, p: app(q.M, ref.p) } } : g; }
          if (!ref?.p) return g;
          if (g.more) g = { ...g, more: g.more.map((r) => { const z = findFace(st, r), w = mover(z.p, [r.k]); return w ? { ...r, p: app(w.M, z.p), n: unit(dir(w.M, z.n)) } : r; }) };
          const face = findFace(st, ref), q = mover(face.p, [ref.k]);
          if (!q) return g;
          const p = app(q.M, face.p), n = unit(dir(q.M, face.n)), to = { ...ref, p, n };
          const tool = ['draw', 'solid', 'face', 'dome'].includes(g.t) && STEPS[g.t](st, g)?.tool;
          if (tool) movers.push({ id: g.id, shape: tool, M: q.M });
          if (key === 'f') return { ...g, f: to };
          return { ...onNewPage(g, mul(inv(matrix(frameOf(n, dot(n, p)))), mul(q.M, matrix(frameOf(face.n, face.d))))), on: to };
        } catch { return g; } // it was already in trouble
      });
    } catch (e) { console.warn('shift', e.message); return later; } finally { release(m); }
  },
  build(feats) {
    const st = replay(feats);
    const seen = st.r?.idle && states[st.i - 1] ? states[st.i - 1] : st; // a part that was only picked up changes nothing
    if (!seen.done) { const mark = K.checkpoint(); seen.done = finished(seen); release(mark); drawn = [...drawn.filter((q) => q !== seen), seen]; if (drawn.length > 6) drawn.shift().done = undefined; }
    const { m: model, said } = seen.done;
    return { model, steps: states.slice(0, feats.length).map((q, i) => ({ err: q.err || said[feats[i].id]?.err || '', used: q.used ?? said[feats[i].id]?.used, joins: q.joins && !(feats[i].one && states[i - 1]?.pcs?.[q.r?.k]?.apart), ...(feats[i].apart && { tint: marks(st).find((z) => z.p.apart === feats[i].id)?.n }), parted: q.r?.mates > 0 && !feats[i].copy && !feats[i].flip })) };
  },
  /** The page for a drawing made after `feats`, with the outline of the face it lies on. */
  page(feats, on) {
    const st = replay(feats), m = K.checkpoint();
    try {
      const p = pageFor(st, on), under = faceOnPage(p), lines = under.map((e) => flat(e)[0].map((q) => [q[0], q[1]]));
      return { frame: p.frame, where: p.where, lines };
    } catch (e) { return { err: e.message }; } finally { release(m); }
  },
  cells(feats, on, paths, picks, fill) {
    const st = replay(feats), m = K.checkpoint();
    try {
      const cs = cellsOf(paths, extraFor(pageFor(st, on), paths), [], fill), got = new Set(chosen(cs, picks)), one = groups([...got]).filter((g) => g.many);
      return cs.map((c) => ({ at: c.at, area: c.area, loops: c.loops, on: got.has(c), join: got.has(c) && one.some((g) => K.distanceBetween(K.makeVertex(...c.at, 0), g.face) < 1e-4) }));
    } catch (e) { console.warn('cells', e.message); return []; } finally { release(m); }
  },
  /** The drawing with every bunch of colored areas that lie against each other turned into one shape: only its outline stays, and its holes. */
  join(feats, on, paths, picks, fill) {
    const st = replay(feats), m = K.checkpoint();
    try {
      const all = groups(chosen(cellsOf(paths, extraFor(pageFor(st, on), paths), [], fill), picks)), lines = paths.map((p) => gather(expand([p]).flatMap(pathEdges))), out = new Set(all.filter((g) => g.many)), gone = new Set();
      if (!out.size) return null;
      const on1 = (e, g) => K.distanceBetween(e, g.face) < 1e-3;
      for (let n = -1; n < out.size + gone.size; ) {
        n = out.size + gone.size;
        lines.forEach((e, i) => { if (!gone.has(i) && [...out].some((g) => on1(e, g))) gone.add(i); });
        for (const g of all) if (!out.has(g) && [...gone].some((i) => on1(lines[i], g))) out.add(g);
      }
      return [...paths.filter((_, i) => !gone.has(i)), ...[...out].flatMap((g) => K.getSubShapes(g.face, 'wire').map((w) => readWire(w)))];
    } catch (e) { console.warn('join', e.message); return null; } finally { release(m); }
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
    } catch (e) { console.warn('outline', e.message); return []; } finally { release(m); }
  },
  stl(feats) {
    const st = replay(feats), mark = K.checkpoint(), { m } = finished(st, 0.015, 0.12, true), d = m?.skin || m;
    release(mark);
    if (!d) return null;
    let low = Infinity;
    for (let i = 2; i < d.pos.length; i += 3) low = Math.min(low, d.pos[i]);
    for (let i = 2; i < d.pos.length; i += 3) d.pos[i] -= low;
    return { pos: d.pos, idx: d.idx };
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
