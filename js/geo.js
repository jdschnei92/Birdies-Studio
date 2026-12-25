// 2D shapes as true smooth curves. Units are millimetres, y points down like the screen.
import { textLoops } from './text.js';
// A loop is {c: closed?, p: [x0,y0, c1x,c1y, c2x,c2y, x1,y1, ...]}: one start point, then cubic curves.

export const uid = () => Math.random().toString(36).slice(2, 9);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- matrices [a,b,c,d,e,f]: x' = a x + c y + e, y' = b x + d y + f ----------
export const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
export const app = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export const inv = (m) => {
  const d = m[0] * m[3] - m[1] * m[2] || 1e-12;
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
};
export const rot = (deg) => {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [c, s, -s, c, 0, 0];
};
export const objMatrix = (o) => mul([1, 0, 0, 1, o.x, o.y], mul(rot(o.r), [o.sx, 0, 0, o.sy, 0, 0]));

/** A turn, flip or resize done around a pattern's middle (the middle of the page unless it was moved). */
const about = ({ cx = 0, cy = 0 }, m) => mul([1, 0, 0, 1, cx, cy], mul(m, [1, 0, 0, 1, -cx, -cy]));
/**
 * Move, turn and resize an object about the point f. With `whole`, its pattern goes along, so every
 * copy keeps its place in the design; without, the pattern stays put and only the shape changes.
 */
export function shifted(o, { k = 1, a = 0, f = [0, 0], d = [0, 0] }, whole = true) {
  const R = rot(a), at = (x, y) => { const q = app(R, (x - f[0]) * k, (y - f[1]) * k); return [q[0] + f[0] + d[0], q[1] + f[1] + d[1]]; };
  const [x, y] = at(o.x, o.y), out = { id: o.id, x, y, sx: o.sx * k, sy: o.sy * k, r: (o.r + a) % 360 }, p = o.pat;
  if (whole && p && p.k !== 'none') {
    out.pat = { ...p };
    if (p.k === 'row') out.pat.gap = p.gap * k;
    else [out.pat.cx, out.pat.cy] = at(p.cx || 0, p.cy || 0);
    if (p.k !== 'circle') out.pat.a = ((p.a || 0) + a) % 360;
  }
  return out;
}

/** Every copy an object's pattern makes, as extra matrices applied after the object's own. */
export function copies(o) {
  const p = o.pat || { k: 'none' };
  const I = [1, 0, 0, 1, 0, 0];
  if (p.k === 'mirror') {
    // the mirror line goes through (cx, cy) and can be turned by a degrees
    const over = (f) => about(p, mul(rot(p.a || 0), mul(f, rot(-(p.a || 0)))));
    const L = over([-1, 0, 0, 1, 0, 0]), U = over([1, 0, 0, -1, 0, 0]);
    return p.way === 'ud' ? [I, U] : p.way === 'both' ? [I, L, U, mul(L, U)] : [I, L];
  }
  if (p.k === 'circle') {
    const out = [];
    for (let i = 0; i < p.n; i++) {
      const f = 1 - ((p.shrink || 0) / 100) * (i / p.n);
      out.push(about(p, mul(rot(((p.back ? -360 : 360) * i) / p.n), [f, 0, 0, f, 0, 0])));
    }
    return out;
  }
  if (p.k === 'row') {
    const out = [];
    const [dx, dy] = app(rot(p.a || 0), ...(p.way === 'down' ? [0, p.gap] : [p.gap, 0]));
    for (let i = 0; i < p.n; i++) out.push([1, 0, 0, 1, i * dx, i * dy]);
    return out;
  }
  return [I];
}

// ---------- curves to points ----------
/** Points along a loop, fine enough that no point of the real curve is further than tol away. */
export function flatten(loop, m, tol = 0.008) {
  const p = loop.p, out = [];
  let [x0, y0] = app(m, p[0], p[1]);
  out.push([x0, y0]);
  for (let i = 2; i < p.length; i += 6) {
    const [x1, y1] = app(m, p[i], p[i + 1]), [x2, y2] = app(m, p[i + 2], p[i + 3]), [x3, y3] = app(m, p[i + 4], p[i + 5]);
    const dd = Math.max(Math.hypot(x0 - 2 * x1 + x2, y0 - 2 * y1 + y2), Math.hypot(x1 - 2 * x2 + x3, y1 - 2 * y2 + y3));
    const n = clamp(Math.ceil(Math.sqrt((0.75 * dd) / tol)), 1, 200);
    for (let k = 1; k <= n; k++) {
      const t = k / n, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
      out.push([a * x0 + b * x1 + c * x2 + d * x3, a * y0 + b * y1 + c * y2 + d * y3]);
    }
    x0 = x3; y0 = y3;
  }
  if (loop.c && out.length > 2) {
    const a = out[0], b = out[out.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6) out.pop();
  }
  return out;
}

export function pathD(loops) {
  let d = '';
  const f = (v) => Math.round(v * 1000) / 1000;
  for (const l of loops) {
    const p = l.p;
    d += `M${f(p[0])} ${f(p[1])}`;
    for (let i = 2; i < p.length; i += 6) d += `C${f(p[i])} ${f(p[i + 1])} ${f(p[i + 2])} ${f(p[i + 3])} ${f(p[i + 4])} ${f(p[i + 5])}`;
    if (l.c) d += 'Z';
  }
  return d;
}

export function bounds(ptsLists) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const l of ptsLists) for (const [x, y] of l) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}
export const loopsBounds = (loops, m = [1, 0, 0, 1, 0, 0]) => bounds(loops.map((l) => flatten(l, m, 0.1)));

// ---------- wobbly points to smooth curves ----------
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function resample(pts, step, closed) {
  const src = closed ? [...pts, pts[0]] : pts;
  const cum = [0];
  for (let i = 1; i < src.length; i++) cum.push(cum[i - 1] + dist(src[i], src[i - 1]));
  const len = cum[cum.length - 1];
  const n = Math.max(closed ? 8 : 3, Math.round(len / step));
  const out = [];
  let j = 0;
  for (let k = 0; k < (closed ? n : n + 1); k++) {
    const t = (k / n) * len;
    while (j < cum.length - 2 && cum[j + 1] < t) j++;
    const f = (t - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
    out.push([src[j][0] + (src[j + 1][0] - src[j][0]) * f, src[j][1] + (src[j + 1][1] - src[j][1]) * f]);
  }
  return out;
}

/** Gaussian blur along the line, in samples. Ends of open lines stay where they are. */
function blur(pts, sigma, closed) {
  if (sigma < 0.3) return pts;
  const n = pts.length, R = Math.min(Math.ceil(sigma * 3), closed ? n : n - 1);
  const w = [];
  for (let k = 0; k <= R; k++) w.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
  return pts.map((_, i) => {
    let sx = 0, sy = 0, s = 0;
    for (let k = -R; k <= R; k++) {
      let q;
      if (closed) q = pts[(((i + k) % n) + n) % n];
      else {
        // reflect through the end point, so the end is pinned and the line keeps its direction
        const j = i + k;
        if (j < 0) q = [2 * pts[0][0] - pts[Math.min(n - 1, -j)][0], 2 * pts[0][1] - pts[Math.min(n - 1, -j)][1]];
        else if (j >= n) { const e = pts[n - 1], r = pts[Math.max(0, 2 * n - 2 - j)]; q = [2 * e[0] - r[0], 2 * e[1] - r[1]]; }
        else q = pts[j];
      }
      const g = w[Math.abs(k)];
      sx += q[0] * g; sy += q[1] * g; s += g;
    }
    return [sx / s, sy / s];
  });
}

const area = (l) => {
  let s = 0;
  for (let i = 0; i < l.length; i++) {
    const a = l[i], b = l[(i + 1) % l.length];
    s += a[0] * b[1] - a[1] * b[0];
  }
  return s / 2;
};

/** Sharp corners in evenly spaced points. */
function corners(pts, closed, win) {
  const n = pts.length, score = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (!closed && (i < win || i >= n - win)) continue;
    const a = pts[(i - win + n) % n], b = pts[i], c = pts[(i + win) % n];
    const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
    score[i] = Math.acos(clamp((ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1), -1, 1));
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    if (score[i] < 0.95) continue;
    let top = true;
    for (let k = -win; k <= win && top; k++) {
      const j = (i + k + n) % n;
      if (score[j] > score[i] || (score[j] === score[i] && k < 0)) top = false;
    }
    if (top) out.push(i);
  }
  return out;
}

// Schneider's curve fitting: the fewest cubic curves that stay within err of the points.
function fitCubic(pts, t1, t2, err, out) {
  const n = pts.length;
  if (n === 2) {
    const d = dist(pts[0], pts[1]) / 3;
    out.push(pts[0][0] + t1[0] * d, pts[0][1] + t1[1] * d, pts[1][0] + t2[0] * d, pts[1][1] + t2[1] * d, pts[1][0], pts[1][1]);
    return;
  }
  let u = [0];
  for (let i = 1; i < n; i++) u.push(u[i - 1] + dist(pts[i], pts[i - 1]));
  const L = u[n - 1] || 1;
  u = u.map((v) => v / L);
  const P0 = pts[0], P3 = pts[n - 1];
  const gen = () => {
    let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
    for (let i = 0; i < n; i++) {
      const t = u[i], s = 1 - t, b0 = s * s * s, b1 = 3 * t * s * s, b2 = 3 * t * t * s, b3 = t * t * t;
      const ax = t1[0] * b1, ay = t1[1] * b1, bx = t2[0] * b2, by = t2[1] * b2;
      c00 += ax * ax + ay * ay; c01 += ax * bx + ay * by; c11 += bx * bx + by * by;
      const rx = pts[i][0] - (P0[0] * (b0 + b1) + P3[0] * (b2 + b3)), ry = pts[i][1] - (P0[1] * (b0 + b1) + P3[1] * (b2 + b3));
      x0 += ax * rx + ay * ry; x1 += bx * rx + by * ry;
    }
    const det = c00 * c11 - c01 * c01, seg = dist(P0, P3);
    let al = det ? (x0 * c11 - x1 * c01) / det : 0, ar = det ? (c00 * x1 - c01 * x0) / det : 0;
    if (al < 1e-6 * seg || ar < 1e-6 * seg || al > 3 * L || ar > 3 * L) al = ar = seg / 3;
    return [P0, [P0[0] + t1[0] * al, P0[1] + t1[1] * al], [P3[0] + t2[0] * ar, P3[1] + t2[1] * ar], P3];
  };
  const at = (b, t) => {
    const s = 1 - t, a = s * s * s, c = 3 * t * s * s, d = 3 * t * t * s, e = t * t * t;
    return [a * b[0][0] + c * b[1][0] + d * b[2][0] + e * b[3][0], a * b[0][1] + c * b[1][1] + d * b[2][1] + e * b[3][1]];
  };
  const worst = (b) => {
    let m = 0, k = n >> 1;
    for (let i = 1; i < n - 1; i++) {
      const q = at(b, u[i]), d = (q[0] - pts[i][0]) ** 2 + (q[1] - pts[i][1]) ** 2;
      if (d > m) (m = d), (k = i);
    }
    return [Math.sqrt(m), k];
  };
  let b = gen(), [e, k] = worst(b);
  for (let it = 0; it < 6 && e > err && e < err * 6; it++) {
    u = u.map((t, i) => {
      const q = at(b, t), s = 1 - t;
      const d1 = [0, 1].map((j) => 3 * (s * s * (b[1][j] - b[0][j]) + 2 * s * t * (b[2][j] - b[1][j]) + t * t * (b[3][j] - b[2][j])));
      const d2 = [0, 1].map((j) => 6 * (s * (b[2][j] - 2 * b[1][j] + b[0][j]) + t * (b[3][j] - 2 * b[2][j] + b[1][j])));
      const rx = q[0] - pts[i][0], ry = q[1] - pts[i][1];
      const den = d1[0] * d1[0] + d1[1] * d1[1] + rx * d2[0] + ry * d2[1];
      return den ? clamp(t - (rx * d1[0] + ry * d1[1]) / den, 0, 1) : t;
    });
    b = gen();
    [e, k] = worst(b);
  }
  if (e <= err) return void out.push(b[1][0], b[1][1], b[2][0], b[2][1], P3[0], P3[1]);
  k = clamp(k, 1, n - 2);
  const a = pts[Math.max(0, k - 2)], c = pts[Math.min(n - 1, k + 2)], l = dist(a, c) || 1;
  const tc = [(a[0] - c[0]) / l, (a[1] - c[1]) / l];
  fitCubic(pts.slice(0, k + 1), t1, tc, err, out);
  fitCubic(pts.slice(k), [-tc[0], -tc[1]], t2, err, out);
}
const dir = (a, b) => {
  const l = dist(a, b) || 1;
  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
};
function fitRun(pts, out, t1, t2) {
  const n = pts.length, k = Math.min(3, n - 1);
  const b = bounds([pts]);
  fitCubic(pts, t1 || dir(pts[0], pts[k]), t2 || dir(pts[n - 1], pts[n - 1 - k]), Math.max(1e-4, out.err || Math.hypot(b.w, b.h) * 0.002), out);
}

/**
 * Turn a drawn or traced line into smooth curves.
 * smooth 0 keeps every wobble, 10 irons nearly everything out. Sharp corners stay sharp until about 7.
 */
export function smoothCurve(raw, closed, smooth) {
  let pts = raw.filter((p, i) => !i || dist(p, raw[i - 1]) > 1e-6);
  if (closed && pts.length > 2 && dist(pts[0], pts[pts.length - 1]) < 1e-6) pts.pop();
  if (pts.length < 2) return null;
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += dist(pts[i], pts[i - 1]);
  const N = clamp(pts.length * 2, 60, 400);
  pts = resample(pts, len / N, closed);
  const n = pts.length;
  const sigma = 0.8 + Math.pow(smooth / 10, 1.6) * n * 0.05;
  const calm = blur(pts, Math.min(2.5, 0.8 + smooth * 0.3), closed);
  const win = Math.max(3, Math.round(n * 0.02));
  const cs = smooth < 7.5 ? corners(calm, closed, win) : [];
  const b = bounds([pts]);
  const out = [];
  out.err = Math.hypot(b.w, b.h) * (0.0012 + smooth * 0.0002);
  if (closed && cs.length < 2) {
    const A = area(pts);
    let s = blur(pts, sigma, true);
    // blurring a closed shape shrinks it: grow it back to the size it was drawn
    const k = Math.sqrt(Math.abs(A / (area(s) || A)));
    if (k < 1.6) {
      const c = bounds([s]);
      s = s.map(([x, y]) => [c.cx + (x - c.cx) * k, c.cy + (y - c.cy) * k]);
    }
    const start = cs.length ? cs[0] : 0;
    const run = [...s.slice(start), ...s.slice(0, start + 1)];
    const t = cs.length ? null : dir(s[(start - 2 + n) % n], s[(start + 2) % n]);
    out.push(run[0][0], run[0][1]);
    // two halves, so a round shape doesn't have to be one curve
    const h = run.length >> 1, th = dir(run[h - 2], run[h + 2]);
    fitRun(run.slice(0, h + 1), out, t, [-th[0], -th[1]]);
    fitRun(run.slice(h), out, th, t && [-t[0], -t[1]]);
  } else {
    // smooth each stretch between corners by itself
    const cut = closed ? cs : [0, ...cs, n - 1];
    const m = closed ? cut.length : cut.length - 1;
    for (let i = 0; i < m; i++) {
      const a = cut[i], z = cut[(i + 1) % cut.length];
      let run = z > a ? pts.slice(a, z + 1) : [...pts.slice(a), ...pts.slice(0, z + 1)];
      run[0] = calm[a] && smooth > 0 ? mid(pts[a], calm[a], 0.3) : pts[a];
      run[run.length - 1] = calm[z] && smooth > 0 ? mid(pts[z], calm[z], 0.3) : pts[z];
      run = blur(run, Math.min(sigma, run.length * 0.18), false);
      if (!i) out.push(run[0][0], run[0][1]);
      fitRun(run, out);
    }
  }
  return { c: closed, p: Array.from(out) };
}
/** A gentle curve through every dot: [x, y, 1 for a sharp corner]. */
export function dotsLoop(dots, closed) {
  const n = dots.length, get = (i) => (closed ? dots[(i + n) % n] : dots[clamp(i, 0, n - 1)]), p = [dots[0][0], dots[0][1]];
  const reach = (a, b) => Math.sqrt(dist(a, b)) || 1e-6;
  // the handle beside dot b that points towards c, given the dot before (a)
  const arm = (a, b, c) => {
    if (b[2] || a === b || dist(a, b) < 1e-6) return [b[0] + (c[0] - b[0]) / 3, b[1] + (c[1] - b[1]) / 3];
    const u = reach(a, b), v = reach(b, c), k = 3 * u * (u + v);
    return [0, 1].map((j) => (u * u * c[j] - v * v * a[j] + (2 * u * u + 3 * u * v + v * v) * b[j]) / k);
  };
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = get(i - 1), b = get(i), c = get(i + 1), d = get(i + 2);
    p.push(...arm(a, b, c), ...arm(d, c, b), c[0], c[1]);
  }
  return { c: !!closed, p };
}

/** An exact outline of many short steps back to a few smooth curves, never more than err away. Corners stay sharp. */
export function exactCurve(poly, err = 0.01) {
  let q = poly.filter((p, i) => dist(p, poly[(i + 1) % poly.length]) > err * 0.2);
  if (q.length < 3) return null;
  const n = q.length, turn = (i) => { const a = dir(q[(i - 1 + n) % n], q[i]), b = dir(q[i], q[(i + 1) % n]); return Math.acos(clamp(a[0] * b[0] + a[1] * b[1], -1, 1)); };
  const cs = q.map((_, i) => i).filter((i) => turn(i) > 0.42);
  // long straight steps get points in between, so that a curve can't bulge there unseen
  const run = (from, count) => {
    const out = [q[from % n]];
    for (let k = 0; k < count; k++) { const a = q[(from + k) % n], b = q[(from + k + 1) % n], m = count === 1 ? 1 : clamp(Math.ceil(dist(a, b) / 0.4), 1, 60); for (let j = 1; j <= m; j++) out.push([a[0] + ((b[0] - a[0]) * j) / m, a[1] + ((b[1] - a[1]) * j) / m]); }
    return out;
  };
  const first = cs.length ? cs[0] : 0, p = [...q[first]];
  if (!cs.length) {
    const h = n >> 1, t0 = dir(q[n - 1], q[1]), th = dir(q[h - 1], q[(h + 1) % n]);
    fitCubic(run(0, h), t0, [-th[0], -th[1]], err, p);
    fitCubic(run(h, n - h), th, [-t0[0], -t0[1]], err, p);
  } else cs.forEach((a, i) => {
    const z = cs[(i + 1) % cs.length], pts = run(a, ((z - a + n - 1) % n) + 1);
    fitCubic(pts, dir(pts[0], pts[1]), dir(pts[pts.length - 1], pts[pts.length - 2]), err, p);
  });
  return { c: true, p };
}
const mid = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];

/** Is this freehand line meant to be a closed shape? If so, trim the overlap where the ends meet. */
export function closeStroke(pts) {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += dist(pts[i], pts[i - 1]);
  const b = bounds([pts]), diag = Math.hypot(b.w, b.h);
  const q = Math.max(2, Math.floor(pts.length * 0.2));
  let best = Infinity, bi = 0, bj = pts.length - 1;
  for (let i = 0; i < q; i++)
    for (let j = pts.length - q; j < pts.length; j++) {
      const d = dist(pts[i], pts[j]) + (i + pts.length - 1 - j) * diag * 0.0008;
      if (d < best) (best = d), (bi = i), (bj = j);
    }
  const closed = pts.length > 8 && len > diag * 1.6 && best < Math.max(diag * 0.22, 1.2);
  return { closed, pts: closed ? pts.slice(bi, bj + 1) : pts };
}

// ---------- ready-made shapes ----------
/** SVG path text (absolute M L C Q Z) to loops, moved so that (50,50) is the middle and the size is about 1. */
function svg(d) {
  const loops = [];
  let cur = null, x = 0, y = 0;
  const S = (v) => (v - 50) / 100;
  for (const m of d.matchAll(/([MLCQZ])([^MLCQZ]*)/g)) {
    const a = (m[2].match(/-?[\d.]+/g) || []).map(Number);
    if (m[1] === 'M') { [x, y] = a; cur = { c: false, p: [S(x), S(y)] }; loops.push(cur); }
    else if (m[1] === 'Z') {
      const p = cur.p;
      if (Math.hypot(S(x) - p[0], S(y) - p[1]) > 1e-6) line(p, p[0], p[1]);
      cur.c = true;
    } else if (m[1] === 'L') for (let i = 0; i < a.length; i += 2) { x = a[i]; y = a[i + 1]; line(cur.p, S(x), S(y)); }
    else if (m[1] === 'C') for (let i = 0; i < a.length; i += 6) { cur.p.push(...a.slice(i, i + 6).map(S)); x = a[i + 4]; y = a[i + 5]; }
    else for (let i = 0; i < a.length; i += 4) {
      const [cx, cy, ex, ey] = a.slice(i, i + 4);
      cur.p.push(S(x + (cx - x) * 2 / 3), S(y + (cy - y) * 2 / 3), S(ex + (cx - ex) * 2 / 3), S(ey + (cy - ey) * 2 / 3), S(ex), S(ey));
      x = ex; y = ey;
    }
  }
  return loops;
}
function line(p, x, y) {
  const x0 = p[p.length - 2], y0 = p[p.length - 1];
  p.push(x0 + (x - x0) / 3, y0 + (y - y0) / 3, x0 + ((x - x0) * 2) / 3, y0 + ((y - y0) * 2) / 3, x, y);
}
function ellipse(cx, cy, rx, ry = rx) {
  const k = 0.5522847498;
  const s = (x, y) => [cx + x * rx, cy + y * ry];
  const p = [...s(1, 0)];
  for (const [a, b, c, d, e, f] of [[1, k, k, 1, 0, 1], [-k, 1, -1, k, -1, 0], [-1, -k, -k, -1, 0, -1], [k, -1, 1, -k, 1, 0]]) p.push(...s(a, b), ...s(c, d), ...s(e, f));
  return { c: true, p };
}
/** Straight-sided shape with softly rounded corners. */
function poly(pts, r) {
  const n = pts.length, p = [];
  pts.forEach((c, i) => {
    const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n];
    const ra = Math.min(r, dist(a, c) * 0.45), rb = Math.min(r, dist(b, c) * 0.45);
    const A = mid(c, a, ra / dist(a, c)), B = mid(c, b, rb / dist(b, c));
    if (!p.length) p.push(...A); else line(p, ...A);
    p.push(...mid(A, c, 0.6), ...mid(B, c, 0.6), ...B);
  });
  line(p, p[0], p[1]);
  return { c: true, p };
}
const around = (n, f) => Array.from({ length: n }, (_, i) => f((i / n) * 2 * Math.PI - Math.PI / 2, i));
const star = (n, inner, r) => [poly(around(n * 2, (a, i) => { const q = i % 2 ? inner : 0.5; return [q * Math.cos(a), q * Math.sin(a)]; }), r)];
function flower(n, deep) {
  const p = [];
  for (let i = 0; i < n; i++) {
    const a0 = ((i - 0.5) / n) * 2 * Math.PI - Math.PI / 2, a1 = ((i + 0.5) / n) * 2 * Math.PI - Math.PI / 2, m = (a0 + a1) / 2;
    const q = (r, a) => [r * Math.cos(a), r * Math.sin(a)];
    const w = Math.PI / n;
    if (!i) p.push(...q(deep, a0));
    p.push(...q(0.4, a0 + w * 0.02), ...q(0.51, m - w * 0.72), ...q(0.5, m), ...q(0.51, m + w * 0.72), ...q(0.4, a1 - w * 0.02), ...q(deep, a1));
  }
  return [{ c: true, p }];
}

export const SHAPES = {
  circle: ['Circle', [ellipse(0, 0, 0.5)]],
  heart: ['Heart', svg('M50 92 C34 76 4 58 4 33 C4 17 16 8 28 8 C38 8 46 14 50 23 C54 14 62 8 72 8 C84 8 96 17 96 33 C96 58 66 76 50 92 Z')],
  star: ['Star', star(5, 0.23, 0.05)],
  flower: ['Flower', flower(6, 0.24)],
  petal: ['Petal', svg('M50 98 C26 74 22 34 50 2 C78 34 74 74 50 98 Z')],
  moon: ['Moon', svg('M66 4 C38 6 16 25 16 51 C16 78 38 97 66 97 C74 97 80 95 86 92 C62 88 46 72 46 50 C46 29 60 13 84 8 C78 5 72 4 66 4 Z')],
  butterfly: ['Butterfly', svg('M50 26 C58 4 92 0 97 20 C100 36 86 50 70 53 C86 56 92 72 82 86 C72 97 56 86 50 66 C44 86 28 97 18 86 C8 72 14 56 30 53 C14 50 0 36 3 20 C8 0 42 4 50 26 Z')],
  cat: ['Cat', svg('M12 6 C14 3 18 4 20 7 L35 24 C45 21 55 21 65 24 L80 7 C82 4 86 3 88 6 C95 22 97 40 96 54 C95 80 74 96 50 96 C26 96 5 80 4 54 C3 40 5 22 12 6 Z')],
  bunny: ['Bunny', svg('M32 44 C20 26 18 4 29 3 C40 2 45 22 46 38 C49 37 51 37 54 38 C55 22 60 2 71 3 C82 4 80 26 68 44 C80 51 86 61 86 71 C86 88 70 97 50 97 C30 97 14 88 14 71 C14 61 20 51 32 44 Z')],
  fish: ['Fish', svg('M4 50 C16 26 46 18 70 42 C78 34 88 26 97 24 C91 40 91 60 97 76 C88 74 78 66 70 58 C46 82 16 74 4 50 Z')],
  drop: ['Drop', svg('M50 3 C56 24 84 44 84 66 C84 85 69 97 50 97 C31 97 16 85 16 66 C16 44 44 24 50 3 Z')],
  leaf: ['Leaf', svg('M10 92 C2 44 28 8 92 8 C94 70 60 98 10 92 Z')],
  cloud: ['Cloud', svg('M24 80 C10 80 3 70 3 60 C3 49 11 41 21 41 C22 26 34 17 47 17 C59 17 68 24 72 35 C86 33 97 43 97 57 C97 71 87 80 74 80 Z')],
  diamond: ['Diamond', [poly([[-0.28, -0.4], [0.28, -0.4], [0.5, -0.12], [0, 0.46], [-0.5, -0.12]], 0.03)]],
  gem: ['Eight sides', [poly(around(8, (a) => [0.5 * Math.cos(a + Math.PI / 8), 0.5 * Math.sin(a + Math.PI / 8)]), 0.03)]],
  square: ['Square', [poly([[-0.45, -0.45], [0.45, -0.45], [0.45, 0.45], [-0.45, 0.45]], 0.07)]],
  bar: ['Bar', [poly([[-0.5, -0.17], [0.5, -0.17], [0.5, 0.17], [-0.5, 0.17]], 0.1)]],
  triangle: ['Triangle', [poly([[0, -0.46], [0.5, 0.4], [-0.5, 0.4]], 0.06)]],
  hexagon: ['Hexagon', [poly(around(6, (a) => [0.5 * Math.cos(a), 0.5 * Math.sin(a)]), 0.05)]],
  crown: ['Crown', svg('M8 86 L3 28 C3 24 7 23 10 26 L29 47 L47 12 C48 9 52 9 53 12 L71 47 L90 26 C93 23 97 24 97 28 L92 86 C91 89 89 90 86 90 L14 90 C11 90 9 89 8 86 Z')],
  bow: ['Bow', svg('M42 40 C30 24 12 16 6 22 C0 34 0 66 6 78 C12 84 30 76 42 60 C46 64 54 64 58 60 C70 76 88 84 94 78 C100 66 100 34 94 22 C88 16 70 24 58 40 C54 36 46 36 42 40 Z')],
  bolt: ['Lightning', [poly([[0.12, -0.5], [-0.3, 0.08], [-0.03, 0.08], [-0.14, 0.5], [0.3, -0.12], [0.03, -0.12]], 0.03)]],
  sun: ['Sun', star(12, 0.36, 0.04)],
  ring: ['Ring', [ellipse(0, 0, 0.5), ellipse(0, 0, 0.32)]],
  paw: ['Paw', [...svg('M50 48 C64 48 80 66 80 80 C80 92 68 95 60 91 C53 88 47 88 40 91 C32 95 20 92 20 80 C20 66 36 48 50 48 Z'), ellipse(-0.36, -0.07, 0.105, 0.135), ellipse(-0.14, -0.3, 0.11, 0.15), ellipse(0.14, -0.3, 0.11, 0.15), ellipse(0.36, -0.07, 0.105, 0.135)]],
  half: ['Half circle', svg('M50 2 C76.5 2 98 23.5 98 50 C98 76.5 76.5 98 50 98 Z')],
};

export function newObj(props) {
  return { id: uid(), x: 0, y: 0, r: 0, sx: 1, sy: 1, role: 'solid', lw: 1.6, pat: { k: 'none' }, ...props };
}
export const loopsOf = (o) => (o.text !== undefined ? textLoops(o) : o.shape ? SHAPES[o.shape][1] : o.loops);

/** Rebuild a drawn or traced object's curves after its smoothing changed. */
export function resmooth(o) {
  if (!o.raw) return;
  o.loops = o.raw.map((l) => smoothCurve(l.pts, l.c, l.fine ? Math.min(o.smooth, 3) : o.smooth)).filter(Boolean);
}
