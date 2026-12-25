// Cookie cutter solid. Walls, rim, inside lines and bridges come from the Cookie-Cutter app
// (github.com/jdschnei92/Cookie-Cutter, src/cutter.ts), changed to take any number of outlines and
// cut-out holes, to taper the walls smoothly, and to keep bridges to small dots inside the dot.
export const DEFAULTS = { height: 13, edge: 0.8, base: 1.4, rimWidth: 3, rimThick: 1.8, creaseDrop: 3, creaseMin: 1, bridgeEvery: 20, bridgeWidth: 3 };

/**
 * Build cutters from cookie outlines (areas in mm, y up). Laid out for printing: the flat rim sits
 * on the bed and the thin cutting edge points up. `holes` are cut out of the cookie, `foot` is the
 * footprint of the inside lines that press a pattern into the dough.
 */
export function buildCutter(K, shape, holes, foot, p) {
    const parts = [], total = { creases: 0, bridges: 0 };
    for (const inner of K.parts(shape)) one(K, inner, holes, foot, p, parts, total);
    return { solid: K.union(parts), ...total, cookie: shape.bounds() };
}

function one(K, inner, holes, allFoot, p, parts, total) {
    const { CS: CrossSection, T: t } = K;
    const loop = inner.toPolygons().reduce((a, b) => (Math.abs(signedArea(b)) > Math.abs(signedArea(a)) ? b : a));
    // rim: flat band on the bed
    const rimOuter = t(inner.offset(p.rimWidth, 'Round', 2, 96));
    parts.push(t(t(rimOuter.subtract(inner)).extrude(p.rimThick)));
    // wall: straight inside, tapering outside from `base` thick at the rim to `edge` thick at the top
    const z0 = p.rimThick - 0.01, lean = Math.max(0.02, p.base - p.edge), up = p.height - z0;
    const full = K.triangulate(K.grow(inner, p.edge + lean), { rings: [lean], spacing: 2 });
    const block = K.between(full, (i) => z0 + up * Math.min(1, full.D[i] / lean), () => 0);
    parts.push(t(block.subtract(t(t(inner.extrude(p.height + 4)).translate([0, 0, -2])))));
    {
        let creases = 0, bridges = 0;
        const pieces = [];
        // holes in the cookie get a cutting wall of their own, as tall as the outside one
        for (const c of K.parts(K.both(holes, inner))) {
            const core = K.grow(c, -p.edge);
            let wall = t(c.extrude(p.height));
            if (!core.isEmpty() && core.area() > 0.5) {
                const f = K.triangulate(core, { rings: [lean], spacing: 2 });
                wall = t(wall.subtract(K.between(f, () => p.height + 2, (i) => (f.D[i] >= lean * 0.99 ? z0 : z0 + up * (1 - f.D[i] / lean)))));
                const mid = K.grow(core, -lean);
                if (!mid.isEmpty()) wall = t(wall.subtract(t(t(mid.extrude(p.height + 4)).translate([0, 0, -2]))));
            }
            pieces.push({ c, wall });
        }
        if (p.height - p.creaseDrop > p.rimThick + 0.5) {
            let foot = K.both(allFoot, t(inner.offset(0.3, 'Round', 2, 48)));
            // a line that stops just short of the outline (a hairline gap would print as a loose piece)
            // is joined to it: within 1 mm of the wall the line is fattened into the wall
            const band = t(t(inner.offset(0.3, 'Round', 2, 24)).subtract(t(inner.offset(-1, 'Round', 2, 24))));
            foot = t(foot.add(t(t(foot.offset(0.8, 'Round', 2, 24)).intersect(band))));
            foot = t(foot.intersect(t(inner.offset(0.3, 'Round', 2, 24))));
            for (const c of K.parts(foot)) if (c.area() > 0.3) pieces.push({ c, line: true });
        }
        {
            const topZ = p.height - p.creaseDrop;
            // closest point on the cookie outline
            // (with a direction, only targets at least ~45 degrees off it: a strut running along the line adds nothing)
            const nearest = (px, py, dir) => {
                let best = Infinity, Q = [px, py];
                for (let i = 0; i < loop.length; i++) {
                    const [ax, ay] = loop[i], [bx, by] = loop[(i + 1) % loop.length];
                    const dx = bx - ax, dy = by - ay;
                    const u = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1e-9)));
                    const qx = ax + u * dx, qy = ay + u * dy;
                    const d = (px - qx) ** 2 + (py - qy) ** 2;
                    if (dir && d > 1e-6 && Math.abs(((qx - px) * dir[0] + (qy - py) * dir[1]) / Math.sqrt(d)) > 0.7)
                        continue;
                    if (d < best)
                        (best = d), (Q = [qx, qy]);
                }
                if (dir && best === Infinity)
                    return nearest(px, py);
                return [Math.sqrt(best), Q];
            };
            // A strut on the rim side from a line to the outline: a long bar clipped to the inside of the
            // cookie (overlapping the cutting wall slightly, where the rim covers it) and cut back to the
            // line's face, so both ends are flush and it fuses into one body.
            const interior = t(inner.offset(0.3, 'Round', 2, 24));
            const bridge = (piece, P, Q, width, back = 4) => {
                const L = Math.hypot(Q[0] - P[0], Q[1] - P[1]) || 1e-6;
                const ux = (Q[0] - P[0]) / L, uy = (Q[1] - P[1]) / L;
                const a = [P[0] - ux * back, P[1] - uy * back], b = [Q[0] + ux * (p.rimWidth + 3), Q[1] + uy * (p.rimWidth + 3)];
                const hw = width / 2, nx = -uy * hw, ny = ux * hw;
                const bar = t(new CrossSection([[[a[0] + nx, a[1] + ny], [a[0] - nx, a[1] - ny], [b[0] - nx, b[1] - ny], [b[0] + nx, b[1] + ny]]]));
                const cut = t(t(bar.intersect(interior)).subtract(t(piece.offset(-0.2, 'Round', 2, 24))));
                // keep the stretch that runs from the line to the outline at Q
                let keepPart = null, bestD = Infinity;
                for (const part of cut.decompose()) {
                    t(part);
                    for (const poly of part.toPolygons())
                        for (const [x, y] of poly) {
                            const d = Math.hypot(x - Q[0], y - Q[1]);
                            if (d < bestD)
                                (bestD = d), (keepPart = part);
                        }
                }
                if (!keepPart)
                    return;
                parts.push(t(keepPart.extrude(p.rimThick)));
                bridges++;
            };
            // a sample is held by the cutting wall only if it really is in it: on or past the wall's inside face
            const inside = (x, y) => {
                let c = false;
                for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
                    const [xi, yi] = loop[i], [xj, yj] = loop[j];
                    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
                        c = !c;
                }
                return c;
            };
            const inWall = (sm) => sm.d < 0.05 || !inside(sm.P[0], sm.P[1]);
            for (const { c, wall, line } of pieces) {
                if (line) creases++;
                // inside walls stand on the build plate, so the bridges join them along their whole base
                parts.push(wall || t(c.extrude(topZ)));
                // Sample the piece's edge every 1 mm, with the edge direction at each sample.
                const samples = [];
                const polys = c.toPolygons();
                for (let pi = 0; pi < polys.length; pi++) {
                    const poly = polys[pi];
                    const n = poly.length;
                    const cum = [0];
                    for (let i = 0; i < n; i++)
                        cum.push(cum[i] + Math.hypot(poly[(i + 1) % n][0] - poly[i][0], poly[(i + 1) % n][1] - poly[i][1]));
                    const per = cum[n];
                    if (per < 1)
                        continue;
                    const m = Math.max(4, Math.round(per));
                    const pts = [];
                    let j = 0;
                    for (let k = 0; k < m; k++) {
                        const tt = (k / m) * per;
                        while (j < n - 1 && cum[j + 1] < tt)
                            j++;
                        const f = (tt - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
                        const A = poly[j], B = poly[(j + 1) % n];
                        pts.push([A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f]);
                    }
                    const dirAt = (k) => {
                        const A = pts[(((k - 1) % m) + m) % m], B = pts[(((k + 1) % m) + m) % m];
                        const l = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1;
                        return [(B[0] - A[0]) / l, (B[1] - A[1]) / l];
                    };
                    const span = Math.min(3, Math.floor(m / 4));
                    for (let k = 0; k < m; k++) {
                        const P = pts[k];
                        const [d, Q] = nearest(P[0], P[1]);
                        // the rounded end of a line: the edge doubles back within a few mm
                        const d1 = dirAt(k - span), d2 = dirAt(k + span);
                        const tip = span > 0 && d1[0] * d2[0] + d1[1] * d2[1] < -0.6;
                        samples.push({ P, d, Q, dir: dirAt(k), tip, poly: pi });
                    }
                }
                if (!samples.length)
                    continue;
                // "How far from support" is measured along the line, not straight across: a ring or a hook
                // held at one spot is as long as the path around it. Samples link to their neighbours along
                // the edge, and across the line's width (to samples within 2.5 mm).
                const N = samples.length;
                const nbr = samples.map(() => []);
                for (let i = 0; i < N; i++)
                    for (let j = i + 1; j < N; j++) {
                        const w = Math.hypot(samples[i].P[0] - samples[j].P[0], samples[i].P[1] - samples[j].P[1]);
                        if (w <= 2.5)
                            nbr[i].push({ j, w }), nbr[j].push({ j: i, w });
                    }
                const held = new Float64Array(N).fill(Infinity);
                const relax = (srcs) => {
                    const done = new Uint8Array(N);
                    for (const k of srcs)
                        held[k] = 0;
                    for (;;) {
                        let u = -1;
                        for (let i = 0; i < N; i++)
                            if (!done[i] && held[i] < Infinity && (u < 0 || held[i] < held[u]))
                                u = i;
                        if (u < 0)
                            break;
                        done[u] = 1;
                        for (const { j, w } of nbr[u])
                            if (held[u] + w < held[j])
                                held[j] = held[u] + w;
                    }
                };
                const hold = (P) => {
                    const srcs = [];
                    let k = 0;
                    for (let i = 0; i < N; i++) {
                        const d = Math.hypot(samples[i].P[0] - P[0], samples[i].P[1] - P[1]);
                        if (d <= p.bridgeWidth / 2 + 0.5)
                            srcs.push(i);
                        if (d < Math.hypot(samples[k].P[0] - P[0], samples[k].P[1] - P[1]))
                            k = i;
                    }
                    relax(srcs.length ? srcs : [k]);
                };
                relax(samples.flatMap((sm, i) => (inWall(sm) ? [i] : [])));
                // Bridges attach only where the line's face is straight for the bar's whole width, so the
                // bar can't hang past the end of a line or round a corner.
                const bb = c.bounds();
                const small = Math.min(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1]);
                const width = Math.min(p.bridgeWidth, Math.max(1, small * 0.8)); // narrower bars for dots
                const reach = Math.ceil(width / 2 + 0.5);
                const good = samples.map((sm, i) => {
                    if (sm.tip || sm.d <= p.base + 0.3)
                        return false;
                    for (let o = -reach; o <= reach; o++) {
                        const q = samples[i + o];
                        if (!q || q.poly !== sm.poly || q.tip || q.dir[0] * sm.dir[0] + q.dir[1] * sm.dir[1] < 0.9)
                            return false;
                    }
                    return true;
                });
                const anyGood = good.some((g) => g);
                // Where on the outline to run a bridge to: short, but not along the line itself (a strut lying
                // on top of a wavy line adds nothing). Score = length, plus a heavy penalty for the share of
                // the strut that sits on this piece.
                const grid = new Map();
                const key = (x, y) => `${Math.floor(x)},${Math.floor(y)}`;
                for (const sm of samples) {
                    const k = key(sm.P[0], sm.P[1]);
                    (grid.get(k) || grid.set(k, []).get(k)).push(sm.P);
                }
                const onPiece = (x, y) => {
                    for (let gx = -1; gx <= 1; gx++)
                        for (let gy = -1; gy <= 1; gy++)
                            for (const q of grid.get(key(x + gx, y + gy)) || [])
                                if ((q[0] - x) ** 2 + (q[1] - y) ** 2 < 1.44)
                                    return true;
                    return false;
                };
                const targets = [];
                for (let i = 0; i < loop.length; i++) {
                    const [ax, ay] = loop[i], [bx, by] = loop[(i + 1) % loop.length];
                    const k = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 1.5));
                    for (let j = 0; j < k; j++)
                        targets.push([ax + ((bx - ax) * j) / k, ay + ((by - ay) * j) / k]);
                }
                const aim = (P) => {
                    let best = Infinity, Q = nearest(P[0], P[1])[1];
                    for (const T of targets) {
                        const L = Math.hypot(T[0] - P[0], T[1] - P[1]);
                        if (L >= best)
                            continue;
                        let on = 0, n = 0;
                        for (let t = 1.8; t < L; t += 0.5, n++)
                            if (onPiece(P[0] + ((T[0] - P[0]) * t) / L, P[1] + ((T[1] - P[1]) * t) / L))
                                on++;
                        const score = L * (1 + 6 * (n ? on / n : 0));
                        if (score < best)
                            (best = score), (Q = T);
                    }
                    return Q;
                };
                const add = (k) => {
                    const sm = samples[k];
                    bridge(c, sm.P, aim(sm.P), width);
                    hold(sm.P);
                };
                // a dot (small loose piece): one bridge straight through its middle
                const big = Math.max(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1]);
                if (held.every((v) => v === Infinity) && big < 2 * p.bridgeWidth) {
                    const C = [(bb.min[0] + bb.max[0]) / 2, (bb.min[1] + bb.max[1]) / 2];
                    // start at the dot's middle and stay narrower than it, so nothing sticks out past the far side
                    bridge(c, C, aim(C), Math.min(width, small * 0.75), 0);
                    hold(C);
                }
                // a loose piece: first bridge from its good point closest to the outline
                if (held.every((v) => v === Infinity)) {
                    let k = -1;
                    for (let i = 0; i < samples.length; i++)
                        if ((good[i] || !anyGood) && (k < 0 || samples[i].d < samples[k].d))
                            k = i;
                    add(k);
                }
                // then support the point furthest from any support (attaching at the nearest good spot to it)
                // until no part of the line is further than bridgeEvery from support
                for (let n = 0; n < 40; n++) {
                    let k = 0;
                    for (let i = 1; i < samples.length; i++)
                        if (held[i] > held[k])
                            k = i;
                    if (held[k] <= p.bridgeEvery)
                        break;
                    // attach at the good spot nearest to it along the line (so the new bridge really covers it)
                    const dk = new Float64Array(N).fill(Infinity), done = new Uint8Array(N);
                    dk[k] = 0;
                    for (;;) {
                        let u = -1;
                        for (let i = 0; i < N; i++)
                            if (!done[i] && dk[i] <= p.bridgeEvery * 0.5 && (u < 0 || dk[i] < dk[u]))
                                u = i;
                        if (u < 0)
                            break;
                        done[u] = 1;
                        for (const { j, w } of nbr[u])
                            if (dk[u] + w < dk[j])
                                dk[j] = dk[u] + w;
                    }
                    let g = -1;
                    for (let i = 0; i < N; i++)
                        if (good[i] && done[i] && (g < 0 || dk[i] < dk[g]))
                            g = i;
                    add(g >= 0 ? g : k);
                }
            }
        }
        total.creases += creases;
        total.bridges += bridges;
    }
}

export function toSTL(m, name = 'design') {
    const nt = m.idx.length / 3;
    const buf = new ArrayBuffer(84 + nt * 50);
    const dv = new DataView(buf);
    const header = `Design studio - ${name}`.slice(0, 79);
    for (let i = 0; i < header.length; i++)
        dv.setUint8(i, header.charCodeAt(i) & 0x7f);
    dv.setUint32(80, nt, true);
    let o = 84;
    const p = m.pos;
    for (let k = 0; k < nt; k++) {
        const a = m.idx[k * 3] * 3, b = m.idx[k * 3 + 1] * 3, c = m.idx[k * 3 + 2] * 3;
        const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
        const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const l = Math.hypot(nx, ny, nz) || 1;
        dv.setFloat32(o, nx / l, true);
        dv.setFloat32(o + 4, ny / l, true);
        dv.setFloat32(o + 8, nz / l, true);
        o += 12;
        for (const v of [a, b, c]) {
            dv.setFloat32(o, p[v], true);
            dv.setFloat32(o + 4, p[v + 1], true);
            dv.setFloat32(o + 8, p[v + 2], true);
            o += 12;
        }
        dv.setUint16(o, 0, true);
        o += 2;
    }
    return new Uint8Array(buf);
}
