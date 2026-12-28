// The puffed-up skin over a flat outline: held down along every edge, cutouts included, and highest far from them.
// `loops` are closed polylines [[x, y], ...], the outer one first or not. Everything here is plain numbers; engine.js makes the solid.

const LIP = 0.02; // the skin sits this far up at the edge, far too little to see or print, so the solid's sides join cleanly

/** How much the skin wants to rise at every point of a grid (-laplacian = 4, zero on the outline). A circle gives r*r - x*x - y*y. */
function rise(loops, box, g) {
  const nx = Math.ceil((box[2] - box[0]) / g) + 1, ny = Math.ceil((box[3] - box[1]) / g) + 1, n = nx * ny;
  const X = (i) => box[0] + i * g, Y = (j) => box[1] + j * g;
  const across = Array.from({ length: ny }, () => []), along = Array.from({ length: nx }, () => []); // where the outline crosses each grid line
  for (const l of loops) for (let k = 1; k < l.length; k++) {
    const [a, b] = [l[k - 1], l[k]];
    for (const [lines, u, v, o] of [[across, 0, 1, box[1]], [along, 1, 0, box[0]]]) {
      const lo = Math.min(a[v], b[v]), hi = Math.max(a[v], b[v]);
      for (let j = Math.max(0, Math.ceil((lo - o) / g)); j < lines.length && o + j * g < hi; j++) if (o + j * g >= lo) lines[j].push(a[u] + ((o + j * g - a[v]) * (b[u] - a[u])) / (b[v] - a[v]));
    }
  }
  for (const l of [...across, ...along]) l.sort((a, b) => a - b);
  const inn = new Uint8Array(n), arms = new Float64Array(n * 4).fill(g);
  for (let j = 0; j < ny; j++) for (let k = 0; k + 1 < across[j].length; k += 2) {
    const [a, b] = [across[j][k], across[j][k + 1]];
    for (let i = Math.ceil((a - box[0]) / g); i < nx && X(i) < b; i++) { const q = j * nx + i; if (X(i) - a < g * 1e-3 || b - X(i) < g * 1e-3) continue; inn[q] = 1; arms[q * 4] = Math.min(g, X(i) - a); arms[q * 4 + 1] = Math.min(g, b - X(i)); }
  }
  for (let i = 0; i < nx; i++) for (let k = 0; k + 1 < along[i].length; k += 2) {
    const [a, b] = [along[i][k], along[i][k + 1]];
    for (let j = Math.max(0, Math.ceil((a - box[1]) / g)); j < ny && Y(j) < b; j++) { const q = j * nx + i; arms[q * 4 + 2] = Math.max(g * 1e-3, Math.min(g, Y(j) - a)); arms[q * 4 + 3] = Math.max(g * 1e-3, Math.min(g, b - Y(j))); }
  }
  const w = new Float64Array(n), list = [];
  for (let q = 0; q < n; q++) if (inn[q]) list.push(q);
  const step = [-1, 1, -nx, nx], C = new Float64Array(n * 5);
  for (const q of list) {
    const [l, r, d, u] = arms.subarray(q * 4, q * 4 + 4), c = [2 / (l * (l + r)), 2 / (r * (l + r)), 2 / (d * (d + u)), 2 / (u * (d + u))];
    C[q * 5 + 4] = c[0] + c[1] + c[2] + c[3];
    c.forEach((v, k) => { C[q * 5 + k] = arms[q * 4 + k] >= g * 0.9999 && inn[q + step[k]] ? v : 0; });
  }
  const over = 2 / (1 + Math.sin(Math.PI / Math.max(8, Math.min(nx, ny))));
  for (let it = 0; it < 3000; it++) {
    let most = 0, top = 0;
    for (const q of list) {
      const k = q * 5, v = (4 + C[k] * w[q - 1] + C[k + 1] * w[q + 1] + C[k + 2] * w[q - nx] + C[k + 3] * w[q + nx]) / C[k + 4], d = v - w[q];
      w[q] += over * d;
      if (Math.abs(d) > most) most = Math.abs(d);
      if (w[q] > top) top = w[q];
    }
    if (most < top * 1e-6) break;
  }
  return { w, nx, ny, list, X, Y };
}

/** The four cubic B-spline weights at t in [0, 1). */
const cubic = (t) => { const s = 1 - t; return [s * s * s / 6, (3 * t * t * t - 6 * t * t + 4) / 6, (3 * s * s * s - 6 * s * s + 4) / 6, t * t * t / 6]; };

/** A smooth surface over the outline, `h` high in the middle, as cubic B-spline poles. `off` is how far it strays from level at the edge. */
export function skin(loops, h) {
  const all = loops.flat(), b = [0, 1].map((k) => Math.min(...all.map((p) => p[k]))).concat([0, 1].map((k) => Math.max(...all.map((p) => p[k]))));
  let area = 0, len = 0;
  for (const l of loops) { let a = 0; for (let i = 1; i < l.length; i++) { a += l[i - 1][0] * l[i][1] - l[i][0] * l[i - 1][1]; len += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]); } area = area ? area - Math.abs(a / 2) : Math.abs(a / 2); }
  const W = b[2] - b[0], H = b[3] - b[1], wide = (2 * area) / len; // about how wide it is where it is narrow
  const s = Math.max(Math.min(wide / 9, Math.max(W, H) / 26), Math.sqrt((W * H) / 8000));
  if (s > wide / 3) return null;
  const m = Math.ceil(W / s) + 2, n = Math.ceil(H / s) + 2, o = [(b[0] + b[2] - m * s) / 2, (b[1] + b[3] - n * s) / 2], P = m + 3, Q = n + 3, N = P * Q;
  const g = s / 2, r = rise(loops, [o[0] + g / 3, o[1] + g / 3, o[0] + m * s - g / 3, o[1] + n * s - g / 3], g);
  let top = 0;
  for (const q of r.list) if (r.w[q] > top) top = r.w[q];
  // part of a ball, as on a coin; a taller one is the same shape stretched
  const R = Math.sqrt(top), k = Math.min(h, 0.7 * R), rho = (top + k * k) / (2 * k), z = (w) => ((Math.sqrt(Math.max(0, rho * rho - top + w)) - (rho - k)) * h) / k;
  const rows = [], put = (x, y, v, wt) => { const a = (x - o[0]) / s, c = (y - o[1]) / s, i = Math.min(m - 1, Math.max(0, Math.floor(a))), j = Math.min(n - 1, Math.max(0, Math.floor(c))); rows.push({ q: i * Q + j, a: cubic(a - i), b: cubic(c - j), v, wt }); };
  for (const q of r.list) put(r.X(q % r.nx), r.Y((q / r.nx) | 0), z(r.w[q]), 1);
  const rim = rows.length;
  for (const l of loops) for (let i = 1; i < l.length; i++) { const [p, q] = [l[i - 1], l[i]], c = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / (s / 3))); for (let t = 0; t < c; t++) put(p[0] + ((q[0] - p[0]) * t) / c, p[1] + ((q[1] - p[1]) * t) / c, 0, 20); }
  // least squares, with a little stiffness that also carries it smoothly past the edge
  const at = (e, x) => { let v = 0; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) v += e.a[i] * e.b[j] * x[e.q + i * Q + j]; return v; };
  const back = (e, v, y) => { for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) y[e.q + i * Q + j] += e.a[i] * e.b[j] * v; };
  const stiff = 2e-4, D = new Float64Array(N), bends = [];
  for (let i = 0; i < P; i++) for (let j = 0; j < Q; j++) { const c = i * Q + j; if (i && i < P - 1) bends.push([c, Q]); if (j && j < Q - 1) bends.push([c, 1]); }
  for (const e of rows) for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) D[e.q + i * Q + j] += e.wt * (e.a[i] * e.b[j]) ** 2;
  for (const [c, d] of bends) { D[c] += 4 * stiff; D[c - d] += stiff; D[c + d] += stiff; }
  const mult = (x) => { const y = new Float64Array(N); for (const e of rows) back(e, e.wt * at(e, x), y); for (const [c, d] of bends) { const v = stiff * (x[c - d] - 2 * x[c] + x[c + d]); y[c - d] += v; y[c] -= 2 * v; y[c + d] += v; } return y; };
  const x = new Float64Array(N);
  const settle = () => {
    const res = mult(x).map((v) => -v);
    for (const e of rows) back(e, e.wt * e.v, res);
    const p = res.map((v, i) => v / D[i]);
    let rz = 0; for (let i = 0; i < N; i++) rz += res[i] * p[i];
    const stop = rz * 1e-11;
    for (let it = 0; it < 300 && rz > stop; it++) {
      const y = mult(p); let pq = 0; for (let i = 0; i < N; i++) pq += p[i] * y[i];
      const a = rz / pq; let nz = 0;
      for (let i = 0; i < N; i++) { x[i] += a * p[i]; res[i] -= a * y[i]; nz += (res[i] * res[i]) / D[i]; }
      for (let i = 0; i < N; i++) p[i] = res[i] / D[i] + (nz / rz) * p[i];
      rz = nz;
    }
  };
  // where it dips under the edge, as at the notch of a heart, ask for a bit more there until it doesn't
  let low = 0, off = 0;
  for (let turn = 0; turn < 6; turn++) {
    settle(); low = 0; off = 0;
    for (let i = rim; i < rows.length; i++) { const v = at(rows[i], x); low = Math.max(low, -v); off = Math.max(off, v); if (v < -LIP / 2) rows[i].v -= v * 1.3; }
    if (low <= LIP / 2) break;
  }
  const lift = low + LIP, knots = (c) => Array.from({ length: c + 7 }, (_, i) => i - 3);
  const poles = Array.from({ length: P }, (_, i) => Array.from({ length: Q }, (_, j) => ({ x: o[0] + (i - 1) * s, y: o[1] + (j - 1) * s, z: x[i * Q + j] + lift })));
  return { off: off + lift, s, size: [P, Q], data: { poles, degreeU: 3, degreeV: 3, knotsU: knots(m), knotsV: knots(n), multiplicitiesU: knots(m).map(() => 1), multiplicitiesV: knots(n).map(() => 1), periodicU: false, periodicV: false } };
}
