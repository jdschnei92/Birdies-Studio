// From the flat design to a finished solid, for every kind of thing you can make.
import { app, copies, flatten, inv, loopsOf, mul, objMatrix, clamp } from './geo.js';
import * as K from './kernel.js';
import { buildCutter } from './cutter.js';

const { add, sub, both, grow, area, unionCS, disc, parts, plate, between, triangulate, T } = K;
const UP = [1, 0, 0, -1, 0, 0]; // screen y points down, printer y points up

// ---------- the flat design ----------
/** One object with all its pattern copies, as an area. */
export function objArea(o, tol, only) {
  const loops = loopsOf(o), m0 = objMatrix(o), out = [];
  for (const c of only || copies(o)) {
    const m = mul(UP, mul(c, m0));
    if (o.role === 'line' || !loops.every((l) => l.c)) {
      for (const l of loops) { const p = flatten(l, m, tol); if (p.length > 1) out.push(K.stroke(p, o.lw, l.c)); }
    } else out.push(area(loops.map((l) => flatten(l, m, tol)), o.shape || o.multi ? 'EvenOdd' : 'NonZero'));
  }
  let a = unionCS(out);
  if (o.text !== undefined && o.fat) a = grow(a, o.fat);
  return o.text !== undefined && o.role === 'hole' ? stencil(a) : a;
}
const isText = (o) => o.text !== undefined;
/** Letters cut right through lose the middle of an O or an A, so leave a thin bar to hold it. */
function stencil(a) {
  const out = [];
  for (const p of parts(a)) {
    const all = parts(K.cutouts(p)), mids = all.filter((q) => q.area() > 0.3), specks = all.filter((q) => q.area() <= 0.3);
    const c = specks.length ? add(p, grow(unionCS(specks), 0.01)) : p; // too small to print, so let them go
    if (!mids.length) { out.push(c); continue; }
    const b = c.bounds();
    out.push(sub(c, unionCS(mids.map((q) => { const m = q.bounds(), x = (m.min[0] + m.max[0]) / 2, w = clamp((m.max[0] - m.min[0]) * 0.4, 0.7, 1.4) / 2; return area([[[x - w, b.min[1] - 1], [x + w, b.min[1] - 1], [x + w, b.max[1] + 1], [x - w, b.max[1] + 1]]]); }))));
  }
  return unionCS(out);
}
/** The border behind words that holds the letters together. */
const backing = (a, rim) => K.fillHoles(grow(grow(a, rim + 1.5), -1.5));
/**
 * Several shapes made into one outline: 'join' adds them up, 'cut' takes the ones in front out of the one behind.
 * Returns loops of points with y down, or null when nothing would be left.
 */
export function combine(objs, op) {
  return K.scoped(() => {
    const A = objs.map((o) => { const a = objArea(o.role === 'hole' ? { ...o, role: 'solid' } : o, 0.001); return { hole: o.role === 'hole', a: isText(o) && o.rim ? backing(a, o.rim) : a }; });
    let r;
    if (op === 'join') {
      const on = A.filter((q) => !q.hole), off = A.filter((q) => q.hole);
      r = unionCS((on.length ? on : off).map((q) => q.a));
      if (on.length && off.length) r = sub(r, unionCS(off.map((q) => q.a)));
    } else {
      const front = unionCS(A.slice(1).map((q) => q.a));
      r = sub(A[0].a, front);
      if (K.tidy(r).isEmpty()) r = sub(front, A[0].a); // the small one was behind: cut it out of the big one
    }
    r = grow(grow(r, -0.004), 0.004);
    return r.isEmpty() ? null : { loops: r.toPolygons().filter((l) => Math.abs(polyArea(l)) > 0.02).map((l) => l.map(([x, y]) => [x, -y])), pieces: parts(r).length };
  });
}
const isLine = (o) => !o.back && (o.role === 'line' || (o.role !== 'hole' && !loopsOf(o).every((l) => l.c)));

const ON_TOP = 0.8; // how far a shape placed on another one stands up at first, mm

/**
 * Split the design into its separate areas. Each area belongs to the topmost object there, so its
 * height stays with it when things move.
 */
export function regions(objs, relief = {}) {
  let atoms = [], all = null, holes = [], cuts = []; // cuts: letters that go right through
  const layers = [];
  for (const o of objs) {
    const a = objArea(o);
    if (a.isEmpty()) continue;
    if (o.role === 'hole') { (isText(o) ? cuts : holes).push(a); if (!(o.rim > 0)) continue; }
    if (isText(o) && o.rim > 0) layers.push({ o: { id: o.id + '~', role: 'solid', back: true }, a: backing(a, o.rim) });
    if (o.role !== 'hole') layers.push({ o, a });
  }
  for (const { o, a } of layers) {
    // what is on top owns its whole area; what is underneath keeps the rest
    const seen = all ? both(a, all).area() : 0, under = seen > 0.98 * a.area();
    const next = [];
    for (const t of atoms) {
      if (area_(both(t.cs, a)) < 0.03) { next.push(t); continue; }
      const d = sub(t.cs, a);
      if (area_(d) > 0.03) next.push({ ...t, cs: d });
    }
    next.push({ id: o.id, text: isText(o), cs: a, d: !o.back && (under || ((isLine(o) || isText(o)) && seen > 0.3 * a.area())) ? ON_TOP : 0 });
    atoms = next;
    all = all ? add(all, a) : a;
  }
  if (!all) return { body: K.empty(), list: [], holes: K.empty() };
  const H = unionCS(holes);
  let body = K.tidy(holes.length ? sub(all, H) : all, 0.015);
  const list = [], count = {};
  for (const t of atoms) {
    const group = t.id;
    for (const c of parts(K.tidy(holes.length ? sub(t.cs, H) : t.cs, 0.02))) {
      if (c.area() < 0.05) continue;
      const k = (count[group] = (count[group] ?? -1) + 1), key = group + '#' + k;
      const set = relief[key] || relief[group];
      list.push({ key, group, cs: c, d: set ? set.d : t.d, top: set ? set.top : 'flat', base: t.d, text: t.text });
    }
  }
  if (!cuts.length) return { body, list, holes: H };
  // cut letters keep crisp edges: they are taken out at the very end, after the rounding
  const thru = both(unionCS(cuts), body);
  return { body: sub(body, thru), whole: body, thru, list, holes: H };
}
const area_ = (c) => c.area();

// ---------- raise it: plate, domes, push and pull ----------
/**
 * The design as a solid standing on z=0.
 * p: {h thickness, puffy whole body domed, rf, rb rounded edges, body(cs) optional custom body}
 */
export function relief(R, p) {
  const H = p.h, solids = [], cuts = [];
  let B = p.over || R.whole || R.body;
  if (B.isEmpty()) return null;
  const domes = []; // {t,Z,s} inflated surfaces, each running down to the back
  let S = () => H;
  let list = R.list;
  if (p.puffy) {
    const f = K.inflate(B, H);
    domes.push(f);
    solids.push(between(f.t, (i) => f.Z[i], () => 0));
  } else {
    // an area that reaches the outside edge and is domed curves down to the back edge itself
    const near = K.edgeDistance(B.toPolygons(), 0.6);
    const outside = (c) => c.toPolygons().some((l) => { let k = 0; for (const [x, y] of l) if (near(x, y) < 0.03) k++; return k > 2; });
    const D = p.over ? [] : list.filter((r) => r.top === 'dome' && r.d >= 0 && outside(r.cs));
    if (D.length) {
      let flat = sub(B, unionCS(D.map((r) => r.cs)));
      const foot = new Map(D.map((r) => [r, r.cs]));
      // pieces sitting wholly on a dome ride on it
      for (const c of parts(K.tidy(flat, 0.03))) {
        if (outside(c)) continue;
        for (const r of D) if (sub(sub(grow(c, 0.08), c), grow(foot.get(r), 0.03)).area() < 0.02 * c.area() + 0.01) { foot.set(r, add(foot.get(r), grow(c, 0.03))); flat = sub(flat, grow(c, 0.03)); break; }
      }
      flat = K.tidy(flat, 0.03);
      if (!flat.isEmpty() && flat.area() > 0.1) solids.push(plate(both(grow(flat, 0.05), B), H, p.rf, p.rb));
      const flatNear = flat.isEmpty() ? () => 9 : K.edgeDistance(flat.toPolygons(), 0.6);
      for (const r of D) {
        const c = K.tidy(both(grow(foot.get(r), 0.05), B), 0.01), peak = H + r.d;
        const f = K.inflate(c, peak, (x, y) => (near(x, y) < 0.02 ? 0 : flatNear(x, y) < 0.12 ? Math.min(H, peak) * 0.98 : peak * 0.55));
        domes.push(f);
        solids.push(between(f.t, (i) => f.Z[i], () => 0));
      }
      list = list.filter((r) => !D.includes(r));
    } else solids.push(p.body ? p.body(B) : plate(B, H, p.rf, p.rb));
  }
  if (domes.length) {
    const ss = domes.map(K.sampler);
    S = (x, y) => { let z = null; for (const s of ss) { const v = s(x, y); if (v !== null) z = Math.max(z ?? 0, v); } return z ?? (p.puffy ? 0 : H); };
  }
  const curved = domes.length > 0;
  for (const r of list) {
    if (Math.abs(r.d) < 0.05) continue;
    const c = p.over ? both(r.cs, B) : r.cs;
    if (c.isEmpty()) continue;
    if (r.top === 'dome') {
      const f = K.inflate(c, Math.abs(r.d)), z = Float64Array.from(f.t.X, (x, i) => S(x, f.t.Y[i]));
      if (r.d > 0) solids.push(between(f.t, (i) => z[i] + f.Z[i], (i) => z[i] * 0.5));
      else cuts.push(between(f.t, (i) => z[i] + 0.02, (i) => z[i] - f.Z[i]));
    } else if (r.d > 0) {
      if (!curved) { solids.push(T(plate(c, H * 0.5 + r.d, Math.min(p.rf, r.d * 0.8), 0).translate([0, 0, H * 0.5]))); continue; }
      const e = Math.min(p.rf, r.d * 0.8, K.inradius(c, 3) * 0.95), n = e > 0.05 ? 6 : 0;
      const t = triangulate(c, { rings: Array.from({ length: n }, (_, k) => e * (1 - Math.cos(((k + 1) / n) * (Math.PI / 2)))).filter((v) => v > 0.004), spacing: 0.7, fill: true });
      const drop = (d) => (!n || d >= e ? 0 : e - Math.sqrt(Math.max(0, e * e - (e - d) ** 2)));
      const z = Float64Array.from(t.X, (x, i) => S(x, t.Y[i]));
      solids.push(between(t, (i) => z[i] + r.d - drop(t.D[i]), (i) => z[i] * 0.5));
    } else {
      const deep = -r.d;
      if (!curved) cuts.push(T(T(c.extrude(H + 20)).translate([0, 0, deep >= H - 0.35 ? -10 : H - deep])));
      else {
        const t = triangulate(c, { spacing: 0.7, fill: true }), z = Float64Array.from(t.X, (x, i) => S(x, t.Y[i]));
        const through = deep >= H - 0.35;
        cuts.push(between(t, (i) => z[i] + 5, (i) => (through ? -5 : Math.max(Math.min(0.5, z[i] * 0.5), z[i] - deep))));
      }
    }
  }
  let s = K.union(solids);
  if (cuts.length) s = T(s.subtract(K.union(cuts)));
  if (R.thru && !R.thru.isEmpty()) s = T(s.subtract(T(T(R.thru.extrude(H + 40)).translate([0, 0, -10]))));
  return s;
}

// ---------- the other ways into 3D ----------
function spin(R, p) {
  const flip = (c) => T(c.mirror([1, 0]));
  let c = add(R.body, flip(R.body)); // either half will do
  const b = c.bounds(), w = b.max[0] + 1, half = area([[[0, b.min[1] - 1], [w, b.min[1] - 1], [w, b.max[1] + 1], [0, b.max[1] + 1]]]);
  if (p.rf > 0.05) { const r = Math.min(p.rf, K.inradius(c) * 0.9); c = grow(grow(c, -r), r); }
  c = T(both(c, half).simplify(0.012));
  if (c.isEmpty()) return null;
  let s = T(T(c.revolve(160)).translate([0, 0, -b.min[1]]));
  const h = b.max[1] - b.min[1];
  // a small flat spot to stand on while it prints
  s = T(s.trimByPlane([0, 0, 1], Math.min(0.5, h * 0.03)));
  s = T(s.translate([0, 0, -Math.min(0.5, h * 0.03)]));
  if (p.bore) s = T(s.subtract(K.cylinder(p.boreD / 2, h + 4, 0, 0, -2)));
  // height of the shape right at the centre line, where the loop is rooted
  const mid = both(c, area([[[0, b.min[1] - 1], [0.4, b.min[1] - 1], [0.4, b.max[1] + 1], [0, b.max[1] + 1]]]));
  const top = mid.isEmpty() ? null : mid.bounds().max[1] - b.min[1] - Math.min(0.5, h * 0.03);
  return { solid: s, h: s.boundingBox().max[2], root: top, reach: w };
}
/** How many flat copies fit round the middle line, and how thick they can be before the middle clogs up. */
export function crossFit(width, p) {
  const room = (n) => 0.35 * width * Math.sin(Math.PI / (2 * n)); // keeps the crowded middle to about a third of the width
  let most = 2;
  while (most < 12 && room(most + 1) >= 1.2) most++;
  const n = clamp(p.crossN || 2, 2, most);
  return { most, n, t: Math.max(1.2, Math.min(p.h, room(n))) };
}
/** The flat shape itself, standing up and repeated round its own up-and-down middle line. */
function cross(R, p) {
  const b = R.body.bounds(), mx = (b.min[0] + b.max[0]) / 2, w = b.max[0] - b.min[0], h = b.max[1] - b.min[1], mv = (c) => T(c.translate([-mx, -b.min[1]]));
  const { most, n, t } = crossFit(w, p), H = t / 2;
  const body = mv(R.body), list = R.list.map((r) => ({ ...r, cs: mv(r.cs), d: r.d >= 0 ? r.d : -r.d >= p.h - 0.35 ? -t : Math.max(r.d, -(H - 0.4)) }));
  // the front and the back are the same, so it looks right from every side
  const half = (l) => T(relief({ body, list: l, whole: R.whole && mv(R.whole), thru: R.thru && mv(R.thru) }, { h: H + 0.02, puffy: p.puffy, rf: Math.min(p.rf, H * 0.9), rb: 0 }).translate([0, 0, -0.02]));
  const front = half(list), words = {};
  let rear = front;
  for (const r of list) if (r.text) (words[r.group] ||= []).push(r);
  if (Object.keys(words).length) { // words are flipped over on the back, so they read right there too
    const over = Object.values(words).flatMap((g) => { const bs = g.map((r) => r.cs.bounds()), x = Math.min(...bs.map((q) => q.min[0])) + Math.max(...bs.map((q) => q.max[0])); return g.map((r) => ({ ...r, cs: both(T(T(r.cs.mirror([1, 0])).translate([x, 0])), body) })); });
    rear = half([...list.filter((r) => !r.text), ...over]);
  }
  const one = T(K.union([front, T(rear.mirror([0, 0, 1]))]).rotate([90, 0, 0]));
  let s = K.union(Array.from({ length: n }, (_, i) => T(one.rotate([0, 0, (i * 180) / n]))));
  const foot = Math.min(0.5, h * 0.03); // a small flat spot to stand on while it prints
  s = T(T(s.trimByPlane([0, 0, 1], foot)).translate([0, 0, -foot]));
  const mid = both(body, area([[[-0.2, -1], [0.2, -1], [0.2, h + 1], [-0.2, h + 1]]]));
  return { solid: s, h: s.boundingBox().max[2], root: mid.isEmpty() ? null : mid.bounds().max[1] - foot, reach: w / 2, info: { most, n, t } };
}
function twist(R, p) {
  const b = R.body.bounds(), c = T(R.body.translate([-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2]));
  const rf = Math.min(p.rf, 1.5);
  let s = plate(T(c.simplify(0.01)), p.th, rf, p.rb, Math.ceil(clamp(Math.max(p.th / 0.7, Math.abs(p.turn) / 5), 8, 120)));
  const a = (p.turn * Math.PI) / 180, k = p.taper / 100;
  s = T(s.warp((v) => {
    const f = v[2] / p.th, q = a * f, g = 1 - k * f, x = v[0] * g, y = v[1] * g;
    v[0] = x * Math.cos(q) - y * Math.sin(q); v[1] = x * Math.sin(q) + y * Math.cos(q);
  }));
  const solidMid = K.insideTest(c.toPolygons())(0, 0);
  return { solid: s, h: p.th, root: solidMid ? p.th : null, reach: Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1]) / 2 * (1 - k) };
}
function coil(R, p) {
  const w = p.wire, n = p.turns, pitch = w + p.gap, H = pitch * n, k = p.cone / 100;
  let prof = null;
  if (p.wireShape === 'mine' && !R.body.isEmpty()) {
    const big = R.body.toPolygons().sort((a, b) => Math.abs(polyArea(b)) - Math.abs(polyArea(a)))[0], pts = even(big, 64);
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]), s = w / Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2;
    prof = pts.map(([x, y]) => [(x - cx) * s, (y - cy) * s]);
  } else prof = Array.from({ length: 28 }, (_, i) => [(w / 2) * Math.cos((i / 28) * 2 * Math.PI), (w / 2) * Math.sin((i / 28) * 2 * Math.PI)]);
  const nu = Math.max(24, Math.round(n * 72)) + 1, r0 = p.coilD / 2 - w / 2;
  const rad = (f) => Math.max(w * 0.55, r0 * (1 - k * f));
  const s = K.sweep(nu, prof.length, (i, j) => {
    const f = i / (nu - 1), a = f * n * 2 * Math.PI, r = rad(f) + prof[j][0];
    return [r * Math.cos(a), r * Math.sin(a), w / 2 + H * f + prof[j][1]];
  }, false);
  const bits = [s];
  const end = (f) => { const a = f * n * 2 * Math.PI, r = rad(f); return [r * Math.cos(a), r * Math.sin(a), w / 2 + H * f]; };
  if (p.wireShape !== 'mine') for (const f of [0, 1]) bits.push(T(T(K.M.sphere(w / 2, 40)).translate(end(f))));
  // a bar across the top so it hangs from the middle
  const e = end(1), L = Math.hypot(e[0], e[1]);
  if (L > 0.4) bits.push(T(T(T(K.M.cylinder(L, w * 0.42, w * 0.42, 32)).rotate([0, 90, 0])).rotate([0, 0, (Math.atan2(e[1], e[0]) * 180) / Math.PI]).translate([0, 0, e[2]])), T(T(K.M.sphere(w * 0.5, 32)).translate([0, 0, e[2]])));
  return { solid: K.union(bits), h: H + w, root: H + w };
}
const polyArea = (l) => l.reduce((s, a, i) => { const b = l[(i + 1) % l.length]; return s + a[0] * b[1] - a[1] * b[0]; }, 0) / 2;
function even(l, n) {
  const c = [0];
  l.forEach((a, i) => c.push(c[i] + Math.hypot(l[(i + 1) % l.length][0] - a[0], l[(i + 1) % l.length][1] - a[1])));
  let j = 0;
  return Array.from({ length: n }, (_, k) => {
    const t = (k / n) * c[l.length];
    while (c[j + 1] < t) j++;
    const f = (t - c[j]) / (c[j + 1] - c[j] || 1), a = l[j], b = l[(j + 1) % l.length];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  });
}
/** Upright loop for the top of a spun, twisted or coiled charm, with a stem or bar to hold it if the top dips or is open. */
function topLoop({ h, root, reach = 0 }, r, w) {
  const R = r + w / 2, z = root === null ? h - 0.4 : Math.max(root, h - r);
  const bits = [ringLoop(z, R, w)];
  if (root === null) bits.push(T(T(T(K.M.cylinder(reach * 1.8, w * 0.45, w * 0.45, 32)).rotate([0, 90, 0])).translate([-reach * 0.9, 0, h - w * 0.45])));
  else if (z > root) bits.push(K.cylinder(w * 0.5, z - root + 1, 0, 0, root - 0.8));
  return K.union(bits);
}
function ringLoop(z, R, w) {
  return T(K.sweep(72, 24, (i, j) => {
    const a = (i / 72) * 2 * Math.PI, b = (j / 24) * 2 * Math.PI, q = R + (w / 2) * Math.cos(b);
    return [q * Math.cos(a), (w / 2) * Math.sin(b), q * Math.sin(a)];
  }, true).translate([0, 0, z + R - w * 0.15]));
}

// ---------- hanging ----------
export const HANG = { pendant: { r: 1.25, w: 1.6 }, earrings: { r: 0.9, w: 1.3 }, keychain: { r: 2.6, w: 2.4 } };
/** Where holes and loops go when nobody has moved them: above the middle of the weight, so it hangs level. */
export function hangSpots(body, mode, hang) {
  if (body.isEmpty() || hang.k === 'none') return [];
  const { r, w } = HANG[mode], hr = hang.r || r;
  const polys = body.toPolygons();
  let A = 0, cx = 0, cy = 0;
  for (const l of polys) l.forEach((a, i) => { const b = l[(i + 1) % l.length], c = a[0] * b[1] - a[1] * b[0]; A += c; cx += (a[0] + b[0]) * c; cy += (a[1] + b[1]) * c; });
  cx /= 3 * A; cy /= 3 * A;
  const hits = (axis, at) => { // where a straight line through `at` leaves the shape
    const o = 1 - axis, v = [];
    for (const l of polys) l.forEach((a, i) => { const b = l[(i + 1) % l.length]; if (a[axis] <= at !== b[axis] <= at) v.push(a[o] + ((at - a[axis]) * (b[o] - a[o])) / (b[axis] - a[axis])); });
    return v.length ? [Math.min(...v), Math.max(...v)] : null;
  };
  const inset = hr + Math.max(1.1, w * 0.8), safe = grow(body, -inset * 0.98), ok = safe.isEmpty() ? null : K.insideTest(safe.toPolygons());
  const walk = (x, y, dx, dy, len) => { if (ok) for (let t = inset; t < len; t += 0.25) if (ok(x + dx * t, y + dy * t)) return [x + dx * t, y + dy * t]; return [x + dx * inset, y + dy * inset]; };
  const b = body.bounds();
  let out;
  if (hang.k === 'two') {
    const h = hits(1, cy) || [b.min[0], b.max[0]];
    out = [walk(h[0], cy, 1, 0, (h[1] - h[0]) / 2), walk(h[1], cy, -1, 0, (h[1] - h[0]) / 2)];
  } else {
    const h = hits(0, cx) || [b.min[1], b.max[1]];
    out = [hang.k === 'loop' ? [cx, h[1] + hr * 0.75] : walk(cx, h[1], 0, -1, h[1] - h[0])];
  }
  return out.map((p, i) => (hang.at && hang.at[hang.k + i] ? [hang.at[hang.k + i][0], -hang.at[hang.k + i][1]] : p));
}
function addHang(s, R, mode, hang, h) {
  const { r, w } = HANG[mode], hr = hang.r || r, spots = hangSpots(R.body, mode, hang);
  const solids = [s], cuts = [];
  for (const [x, y] of spots) {
    const pad = disc(x, y, hr + w), t = Math.max(1.6, Math.min(h, mode === 'keychain' ? 4 : 3));
    const keep = K.fillHoles(R.body);
    if (hang.k === 'loop') {
      solids.push(plate(pad, t, 0.5, 0.3));
      // if the loop was dragged off the shape, run a little arm back to it
      if (both(pad, R.body).area() < pad.area() * 0.12) {
        let best = Infinity, q = [x, y];
        for (const l of R.body.toPolygons()) for (const a of l) { const d = Math.hypot(a[0] - x, a[1] - y); if (d < best) (best = d), (q = a); }
        const e = 1.2 / (best || 1);
        solids.push(plate(K.stroke([[x, y], [q[0] + (q[0] - x) * e, q[1] + (q[1] - y) * e]], w * 1.4, false), t, 0.4, 0.2));
      }
    } else if (sub(pad, keep).area() > 0.02 * pad.area() || both(pad, R.body).area() < pad.area() * 0.9) solids.push(plate(pad, t, 0.4, 0.2));
    cuts.push(K.cylinder(hr, h + 40, x, y, -10));
  }
  s = K.union(solids);
  return cuts.length ? T(s.subtract(K.union(cuts))) : s;
}

// ---------- rings ----------
export const ringDiameter = (size) => 11.63 + 0.8128 * size; // US ring size to inside diameter, mm
export const FITS = { snug: 0.1, regular: 0.25, loose: 0.45 };

/** Band around the y axis with the top at +z. */
function band(p, ri, shoulders) {
  const t = p.bandT, hw = p.bandW / 2, NU = 288;
  const sgn = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);
  const tube = (off, hwf, tf, eo, ei, NV = 48) => K.sweep(NU, NV, (i, j) => {
    const a = (i / NU) * 2 * Math.PI, b = (j / NV) * 2 * Math.PI, c = Math.cos(b), s = Math.sin(b), e = c > 0 ? eo : ei, W = hwf(a), H = tf(a);
    // c>0 is the outside face, c<0 the inside face, which stays a true circle where it touches
    const r = ri + H / 2 + (H / 2) * sgn(c, e), y = off(a) + W * sgn(s, c > 0 ? eo : ei);
    return [r * Math.sin(a), y, r * Math.cos(a)];
  }, true);
  const top = (a) => { const d = Math.atan2(Math.sin(a), Math.cos(a)); return Math.exp(-(d * d) / 0.32); };
  const W = (a) => hw + (shoulders ? Math.min(1.4, hw * 0.45) * top(a) : 0), H = (a) => t + (shoulders ? 0.5 * top(a) : 0), z = () => 0;
  if (p.band === 'round') return tube(z, W, H, 0.95, 0.4);
  if (p.band === 'wave') return tube((a) => 0.5 * hw * Math.cos(6 * a), (a) => W(a) * 0.72, H, 0.7, 0.4);
  if (p.band === 'cross') {
    const w = () => Math.max(0.75, hw * 0.36), q = hw - w() + 0.7;
    return K.union([1, -1].map((k) => tube((a) => k * q * Math.sin(a), w, H, 0.8, 0.45)));
  }
  if (p.band === 'rope') {
    const s = Math.max(0.55, t * 0.32), R = ri + s * 1.86, N = 3, turns = Math.max(4, Math.round((2 * Math.PI * R) / (s * 11)));
    const rope = [];
    for (let k = 0; k < N; k++) rope.push(K.sweep(NU, 20, (i, j) => {
      const a = (i / NU) * 2 * Math.PI, q = turns * a + (k / N) * 2 * Math.PI, b = (j / 20) * 2 * Math.PI;
      const r = R + s * 0.98 * Math.cos(q) + s * Math.cos(b), y = s * 0.98 * Math.sin(q) + s * Math.sin(b);
      return [r * Math.sin(a), y, r * Math.cos(a)];
    }, true));
    return K.union(rope);
  }
  return tube(z, W, H, 0.32, 0.32);
}
/** Bend a flat solid around the finger: x becomes distance round the band, z becomes height. */
function wrapAround(s, R, turn = 0, len = 0.7) {
  return T(T(s.refineToLength(len)).warp((v) => {
    const a = v[0] / R + turn, r = R + v[2];
    v[0] = r * Math.sin(a); v[2] = r * Math.cos(a);
  }));
}

function ring(R, p) {
  const ri = ringDiameter(p.size) / 2 + FITS[p.fit] / 2;
  let blank = R.body.isEmpty();
  const top = blank ? 'none' : p.top;
  const around = top === 'repeat' || top === 'pattern';
  const q = { ...p, band: around && p.band !== 'round' ? 'flat' : p.band };
  if (top === 'pattern' && p.patHow === 'cut') q.bandW = Math.max(p.bandW, 6);
  const solids = [band(q, ri, !blank && !around)], cuts = [];
  const ro = ri + q.bandT;
  let flip = false, info = {};
  const centre = () => {
    const b = R.body.bounds(), v = [-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2], mv = (c) => T(c.translate(v));
    return { body: mv(R.body), whole: R.whole && mv(R.whole), thru: R.thru && mv(R.thru), list: R.list.map((r) => ({ ...r, cs: mv(r.cs) })), w: b.max[0] - b.min[0], h: b.max[1] - b.min[1], v };
  };
  const rimmed = (D, h) => { // halo: a raised frame just outside the outline
    if (!p.halo) return { out: D.body, solid: null };
    const f = K.fillHoles(D.body), o = grow(f, p.haloW);
    return { out: add(D.body, sub(o, grow(f, -0.05))), solid: plate(sub(o, grow(f, -0.1)), h + p.haloH, 0.35, 0) };
  };
  const place = (s, z) => T(s.translate([0, 0, z]));
  if (top === 'flat' || top === 'gem' || top === 'princess') {
    const D = centre();
    info.off = D.v;
    const sink = ri + 0.45;
    if (top === 'flat') {
      const h = p.topH, r = rimmed(D, h);
      let s = relief(D, { h, puffy: p.puffy, rf: p.rf, rb: 0.25 });
      if (r.solid) s = K.union([s, r.solid]);
      solids.push(place(s, sink + q.bandT * 0.35));
      info.z = sink + q.bandT * 0.35;
      flip = !p.puffy && !p.halo && D.list.every((d) => d.d <= 0.05);
    } else {
      const crown = p.crown, depth = p.gemH, h = crown + 0.5;
      let body = D.body, over = null, list = D.list;
      if (top === 'princess') { // a square-cut stone with the drawing on its face
        const side = Math.max(D.w, D.h) + 2 * p.crown + 1.2;
        body = over = grow(T(K.CS.square([side - 0.8, side - 0.8], true)), 0.4);
        list = D.list.map((r) => ({ ...r, d: r.d === 0 ? ON_TOP : r.d }));
        // cut-outs in the drawing become little hollows in the stone
      }
      const X = { body, list, whole: over ? null : D.whole, thru: D.thru }, r = rimmed({ body }, h);
      let s = relief(X, { h, rf: Math.min(p.rf, 0.5), over: over || body, body: (c) => K.bevelled(c, h, crown, crown * 1.05) });
      const out = r.out, b = out.bounds(), W = b.max[0] - b.min[0], Hh = b.max[1] - b.min[1];
      const ky = Math.min(1, (q.bandW * 1.05) / Hh), kx = Math.min(1, Math.max(ky, (ri * 0.75) / W));
      const lower = T(T(out.scale([kx, ky])).extrude(depth, 0, 0, [1 / kx, 1 / ky]));
      const bits = [place(s, depth - 0.01), lower];
      if (r.solid) bits.push(place(r.solid, depth - 0.01));
      solids.push(place(K.union(bits), sink));
      info.z = sink + depth;
      flip = !p.halo && list.every((d) => d.d <= 0.05);
    }
  } else if (top === 'wrap') {
    const D = centre();
    const max = 2 * Math.PI * ro * 0.86;
    let s = relief(D, { h: p.wrapH + 0.5, puffy: p.puffy, rf: p.rf, rb: 0 });
    const r = rimmed(D, p.wrapH + 0.5);
    if (r.solid) s = K.union([s, r.solid]);
    if (D.w > max) s = T(s.scale([max / D.w, max / D.w, 1]));
    solids.push(wrapAround(s, ro - 0.5));
    info = { off: D.v, wrap: ro - 0.5, k: Math.min(1, max / D.w) };
  } else if (around) {
    const D = centre(), size = p.repSize * (top === 'pattern' ? Math.min(1, (q.bandW * 0.74) / p.repSize) : 1);
    // words are sized by the height of their letters, as long as they fit once round the band
    const k = R.words ? Math.min(size / D.h, (2 * Math.PI * ro - 1.5) / D.w) : size / Math.max(D.w, D.h), wide = D.w * k;
    const most = Math.floor((2 * Math.PI * ro) / (wide + 0.6)), n = clamp(p.repN || most, 1, most);
    let c = T(T(D.body.scale([k, k])).simplify(0.008));
    if (R.words && top === 'pattern' && p.patHow === 'cut') c = stencil(c);
    info.most = most; info.n = n;
    const how = top === 'repeat' ? 'repeat' : p.patHow;
    // small copies keep plain rounded tops: fine relief would be lost at this size
    const one = how === 'cut' ? T(T(c.extrude(q.bandT + 6)).translate([0, 0, -q.bandT - 3]))
      : how === 'engrave' ? T(T(c.extrude(3)).translate([0, 0, -Math.min(0.8, q.bandT * 0.4)]))
        : T((p.puffy ? domed(c, p.repH + 0.5) : plate(c, p.repH + 0.5, Math.min(p.rf, 0.4), 0)).translate([0, 0, -0.5]));
    const bent = wrapAround(one, ro, 0, 0.6);
    // the copies never touch, so they can simply be collected
    const all = T(K.M.compose(Array.from({ length: n }, (_, i) => T(bent.rotate([0, (i / n) * 360, 0])))));
    (how === 'cut' || how === 'engrave' ? cuts : solids).push(all);
  }
  let s = K.union(solids);
  if (cuts.length) s = T(s.subtract(K.union(cuts)));
  // whatever is on top, the finger hole stays a clean circle of the chosen size
  s = T(s.subtract(T(K.cylinder(ri - 0.01, 80, 0, 0, -40).rotate([90, 0, 0]))));
  info.ri = ri; info.flip = flip; info.blank = blank;
  return { solid: s, info };
}
const domed = (c, h) => { const f = K.inflate(c, h); return between(f.t, (i) => f.Z[i], () => 0); };

// ---------- cookie cutter ----------
/** The design as sheets of paper, back to front. A detail hidden behind a bigger shape is moved to lie on it. */
function sheets(objs) {
  const flatOnes = [], out = [];
  for (const o of objs) {
    if (o.role === 'hole') continue;
    const drawn = isText(o) || isLine(o) || o.ink;
    // each copy round a circle or along a row is a sheet of its own; the halves of a mirrored shape are one
    const each = !drawn && ['circle', 'row'].includes(o.pat?.k) ? copies(o).map((c) => [c]) : [undefined];
    each.forEach((only, c) => {
      const a = objArea(o, undefined, only), m = mul(UP, mul(only ? only[0] : [1, 0, 0, 1, 0, 0], objMatrix(o)));
      if (!a.isEmpty()) flatOnes.push({ o, c, m, a, drawn, size: a.area(), b: a.bounds() });
    });
  }
  const apart = (s, t) => s.b.max[0] < t.b.min[0] || t.b.max[0] < s.b.min[0] || s.b.max[1] < t.b.min[1] || t.b.max[1] < s.b.min[1];
  for (const s of flatOnes.reverse()) {
    let at = 0, over = [];
    out.forEach((t, i) => {
      if (t.drawn || apart(s, t)) return;
      const seen = both(s.a, t.a).area();
      if (seen > 0.98 * s.size && t.size > 1.02 * s.size) at = i + 1;
      if (seen > 0) over.push(t.a);
    });
    // a line hidden by several shapes together would be lost too
    if (!at && s.drawn && over.length && both(s.a, unionCS(over)).area() > 0.98 * s.size) at = out.length;
    out.splice(at, 0, s);
  }
  return out;
}

/** One edge of a sheet, cut up by which sheet lies right behind it, so that each stretch parts just two shapes. */
function stretches(edge, behind) {
  let rest = edge;
  const bits = [], long = 0.04 * 2.5; // a hairline is 0.04 wide: anything under 2.5 mm goes with its neighbour
  for (const t of behind) {
    if (rest.isEmpty()) break;
    const near = grow(t.a, 0.05);
    bits.push(...parts(both(rest, near)));
    rest = sub(rest, near);
  }
  bits.push(...parts(rest));
  const out = bits.filter((b) => b.area() >= long);
  for (const b of bits) {
    if (b.area() >= long) continue;
    const near = grow(b, 0.1), i = out.findIndex((q) => !both(q, near).isEmpty());
    if (i >= 0) out[i] = add(out[i], b); else if (b.area() > 0.04) out.push(b);
  }
  return out;
}
/** How far a point is from an area, 0 inside it. */
function away(polys, x, y) {
  if (K.insideTest(polys)(x, y)) return 0;
  let best = Infinity;
  for (const l of polys) l.forEach((a, i) => {
    const b = l[(i + 1) % l.length], dx = b[0] - a[0], dy = b[1] - a[1], u = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    best = Math.min(best, Math.hypot(a[0] + u * dx - x, a[1] + u * dy - y));
  });
  return best;
}
/**
 * Give every inside line a mark (a spot on its shape, so it stays with the shape when that moves, turns or
 * changes size), and find the ones that were turned off.
 */
function markLines(lines, off = []) {
  for (const l of lines) {
    const pts = (l.polys = l.at.toPolygons()).flat(), n = pts.length, x = pts.reduce((t, q) => t + q[0], 0) / n, y = pts.reduce((t, q) => t + q[1], 0) / n;
    const spot = pts.reduce((a, b) => (Math.hypot(b[0] - x, b[1] - y) < Math.hypot(a[0] - x, a[1] - y) ? b : a));
    l.mark = [l.s.o.id, l.s.c, ...app(inv(l.s.m), ...spot).map((v) => +v.toFixed(5))];
    l.off = [];
  }
  for (const k of off) {
    let best = 1, hit = null; // mm
    for (const l of lines) {
      if (l.s.o.id !== k[0] || l.s.c !== k[1]) continue;
      const d = away(l.polys, ...app(l.s.m, k[2], k[3]));
      if (d < best) (best = d), (hit = l);
    }
    hit?.off.push(k);
  }
}

function cutter(objs, p) {
  const holes = objs.filter((o) => o.role === 'hole').map((o) => objArea(o)).filter((a) => !a.isEmpty());
  const S = sheets(objs), solid = S.filter((s) => !s.drawn), lines = [], w = p.creaseMin;
  let all = null, under = null;
  for (const s of solid) {
    s.inside = !!under && both(s.a, under).area() > 0.98 * s.size;
    under = under ? add(under, s.a) : s.a;
  }
  if (solid.length) {
    all = under;
    const deep = grow(all, -w / 2);
    let front = null; // everything in front of the sheet at hand
    for (const s of [...S].reverse()) {
      const seen = (a) => (front ? sub(a, front) : a);
      if (s.drawn) {
        let a = s.a;
        if (s.o.ink) { // pen lines traced from a photo: even out the pen width like the cookie cutter app does
          const pen = s.o.ink * Math.abs(s.o.sx), d = (clamp(pen, w, 2.5) - pen) / 2;
          if (Math.abs(d) > 0.02) a = grow(a, d);
        }
        a = seen(a);
        for (const q of isText(s.o) ? [a] : parts(a)) if (!q.isEmpty()) lines.push({ s, a: q, at: q });
        continue;
      }
      if (s.inside && K.inradius(s.a, 4) < 2) lines.push(...parts(seen(s.a)).map((q) => ({ s, a: q, at: q }))); // small dots stay solid
      else if (s.inside || p.overlap !== false) {
        // the part of its edge that shows and is not the outline: a hairline first, then as wide as a line
        const edge = both(seen(sub(grow(s.a, 0.02), grow(s.a, -0.02))), deep);
        const behind = S.slice(0, S.indexOf(s)).filter((t) => !t.drawn).reverse();
        for (const e of stretches(edge, behind)) lines.push({ s, a: grow(e, w / 2 - 0.02), at: e });
      }
      if (p.overlap !== false) front = front ? add(front, s.a) : s.a;
    }
  } else if (S.length) {
    // only lines: the outermost ones make the outline, whatever they go round is pressed in
    all = K.fillHoles(unionCS(S.map((s) => s.a)));
    for (const s of S) {
      if (isText(s.o) || s.o.ink) { if (both(s.a, grow(all, -0.5)).area() > 0.98 * s.size) lines.push({ s, a: s.a, at: s.a }); continue; }
      const rest = K.tidy(both(s.a, grow(all, -s.o.lw - 0.1)), 0.05);
      for (const q of parts(both(s.a, grow(rest, s.o.lw + 0.2)))) lines.push({ s, a: q, at: q });
    }
  }
  if (!all) return null;
  const H = unionCS(holes), outer = K.tidy(K.fillHoles(all), 0.02);
  const cut = K.tidy(both(add(H, K.cutouts(all)), grow(outer, -0.4)), 0.02);
  // a hole that bites through the edge simply changes the outline
  const bite = holes.length ? unionCS(parts(H).filter((h) => sub(h, outer).area() > 0.02)) : K.empty();
  const shape = K.tidy(bite.isEmpty() ? outer : sub(outer, bite), 0.02);
  const inner = bite.isEmpty() ? cut : sub(cut, grow(bite, 0.01));
  markLines(lines, p.linesOff);
  let foot = unionCS(lines.filter((l) => !l.off.length).map((l) => l.a));
  if (!inner.isEmpty()) foot = sub(foot, inner);
  const solidPart = inner.isEmpty() ? shape : sub(shape, inner);
  const list = lines.map((l) => ({ mark: l.mark, off: l.off, polys: both(l.a, solidPart).toPolygons() })).filter((l) => l.polys.length);
  return { ...buildCutter(K, shape, inner, foot, p), lines: list, shape: solidPart.toPolygons() };
}

// ---------- everything together ----------
const flat = (r) => ({ key: r.key, group: r.group, d: r.d, top: r.top, polys: r.cs.toPolygons() });

/** Build a project. Returns plain data: preview mesh, print mesh, sizes, and the areas for push and pull. */
export function buildProject(P) {
  return K.scoped(() => {
    const mode = P.mode, p = P.p;
    const words = P.objs.some(isText), round = mode === 'ring' && ['repeat', 'pattern'].includes(p.top);
    const R = regions(words && round ? P.objs.map((o) => (o.rim ? { ...o, rim: 0 } : o)) : P.objs, P.relief);
    R.words = words;
    const out = { regions: R.list.map(flat), info: {}, empty: false };
    let show = null, print = null;
    if (mode === 'ring') {
      const r = ring(R, p);
      out.info = r.info;
      show = r.solid;
      // lay it down the way it prints best
      print = r.info.flip ? T(show.rotate([180, 0, 0])) : T(show.rotate([90, 0, 0]));
    } else if (mode === 'cutter') {
      const c = cutter(P.objs, p);
      if (!c) return { ...out, empty: true };
      // pressing turns a cutter over, so with words on it the cutter itself is made back to front
      show = print = words ? T(c.solid.mirror([1, 0, 0])) : c.solid;
      out.info = c;
      c.flipped = words;
      delete c.solid;
    } else {
      if (R.body.isEmpty() && !(p.how === 'coil' && p.wireShape !== 'mine')) return { ...out, empty: true };
      const how = p.how, g = HANG[mode], stud = mode === 'earrings' && p.kind === 'stud';
      let s;
      if (how === 'flat') {
        s = relief(R, p);
        if (stud) {
          // a shallow round seat on the back shows where to glue the metal post
          const deep = K.inradius(R.body, 20);
          const c = grow(R.body, -deep * 0.97).bounds(), at = [(c.min[0] + c.max[0]) / 2, (c.min[1] + c.max[1]) / 2];
          if (p.h >= 1.4 && deep > 1.6) s = T(s.subtract(K.cylinder(Math.min(2.6, deep - 0.6), 1.5, at[0], at[1], -1)));
        } else if (p.hang.k !== 'none') s = addHang(s, R, mode, p.hang, p.puffy ? Math.max(1.6, p.h * 0.6) : p.h);
      } else {
        const crossed = how === 'spin' && p.spinHow === 'cross', r = crossed ? cross(R, p) : how === 'spin' ? spin(R, p) : how === 'twist' ? twist(R, p) : coil(R, p);
        if (!r) return { ...out, empty: true };
        s = r.solid;
        if (r.info) out.info.cross = r.info;
        if (!stud && p.hang.k !== 'none' && !(how === 'spin' && !crossed && p.bore)) s = K.union([s, topLoop(r, p.hang.r || g.r, g.w)]);
      }
      if (mode === 'earrings') {
        const b = s.boundingBox(), w = b.max[0] - b.min[0], mvx = -b.min[0] + 2;
        const a = T(s.translate([mvx, 0, 0])), m = p.mirror && !words ? T(s.mirror([1, 0, 0])) : T(s.translate([-(b.min[0] + b.max[0]), 0, 0]));
        const mb = m.boundingBox();
        s = K.union([a, T(m.translate([-mb.max[0] - 2, 0, 0]))]);
        out.info.pair = { mvx, w, mirror: p.mirror && !words };
      }
      show = print = s;
    }
    const b = print.boundingBox();
    print = T(print.translate([-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2, -b.min[2]]));
    out.size = [0, 1, 2].map((i) => b.max[i] - b.min[i]);
    out.view = K.toMesh(show);
    out.print = K.rawMesh(print);
    out.pieces = print.decompose().map(T).length;
    out.volume = print.volume();
    return out;
  });
}

/** Just the areas and hanging spots, for the drawing screen. Fast. */
export function measure(P) {
  return K.scoped(() => {
    const R = regions(P.objs, P.relief), e = R.body.isEmpty(), b = e ? null : R.body.bounds();
    const spots = P.p.hang && !(P.mode === 'earrings' && P.p.kind === 'stud') ? hangSpots(R.body, P.mode, P.p.hang).map(([x, y]) => [x, -y]) : [];
    return { w: e ? 0 : b.max[0] - b.min[0], h: e ? 0 : b.max[1] - b.min[1], spots, pieces: e ? 0 : R.body.decompose().map(T).length };
  });
}
