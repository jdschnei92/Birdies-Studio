// The handles drawn round a shape while it is moved, turned or sized. Each one carries data-g, which says what it does when dragged.
import { add, app, dot, matrix } from './place.js';

export const AX = ['#d92f45', '#12875a', '#2450d8'];
const n1 = (v) => v.toFixed(1), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const line = (l) => 'M' + l.map((p) => `${n1(p[0])} ${n1(p[1])}`).join('L');
const ARROW = 'M-8 6L8 0-8-6z', TURN = 'M-5 3a6 6 0 1 1 9.500 1M5 8V3.500H.5';
const knob = (g, [x, y], c, inner, label) => `<g data-g="${g}" transform="translate(${n1(x)} ${n1(y)})"><title>${label}</title><circle r="25" fill="transparent"/><circle r="15" fill="${c}" stroke="#fff" stroke-width="3"/>${inner}</g>`;

/** c: the middle in the world, fr: the page, ext: the shape's bounds along the page's directions, W: from the shape's own space to the world. */
export function gizmo(S3, { mode, c, fr, ext, W, d, up, thru }) {
  const P = (p) => S3.project(p), mm = S3.perMm(c), inView = ([x, y]) => [clamp(x, 26, S3.w - 26), clamp(y, 26, S3.h - 26)], axes = [fr.x, fr.y, fr.n];
  const c0 = P(c);
  if (c0[2] > 1) return '';
  if (mode === 'move') {
    return axes.map((a, i) => {
      const p0 = P(add(c, a, ext[i])), p1 = P(add(c, a, ext[i] + 1)), dx = p1[0] - p0[0], dy = p1[1] - p0[1], l = Math.hypot(dx, dy);
      if (l < mm * 0.14) return ''; // pointing straight at the viewer
      const u = [dx / l, dy / l], tip = inView([p0[0] + u[0] * 50, p0[1] + u[1] * 50]), turn = (Math.atan2(u[1], u[0]) * 180) / Math.PI;
      return `<path class="gl" stroke="${AX[i]}" d="${line([p0, tip])}"/>` + knob('m' + i, tip, AX[i], `<path transform="rotate(${n1(turn)})" fill="#fff" d="${ARROW}"/>`, 'Drag to move');
    }).join('');
  }
  if (mode === 'turn') {
    const cam = S3.toCam(c), R = clamp((Math.hypot(...ext) * 1.12 + 3) * mm, 66, Math.min(S3.w, S3.h) * 0.4) / mm;
    const sg = axes.map((a) => (dot(a, cam) < 0 ? -1 : 1));
    return axes.map((a, i) => {
      const [u, v] = [axes[(i + 1) % 3], axes[(i + 2) % 3]], at = (t) => add(add(c, u, R * Math.cos(t)), v, R * Math.sin(t));
      const pts = Array.from({ length: 73 }, (_, k) => at((k * Math.PI) / 36)), scr = pts.map(P), front = [];
      let run = [];
      pts.forEach((p, k) => { if (dot(add(p, c, -1), cam) > -0.02 * R) run.push(scr[k]); else if (run.length) { front.push(run); run = []; } });
      if (run.length) front.push(run);
      const spot = P(at(Math.atan2(sg[(i + 2) % 3], sg[(i + 1) % 3])));
      return `<path class="ring" stroke="${AX[i]}" stroke-opacity=".3" d="${line(scr)}"/>${front.filter((l) => l.length > 1).map((l) => `<path class="ring f" stroke="${AX[i]}" d="${line(l)}"/><path data-g="r${i}" class="grab" d="${line(l)}"/>`).join('')}` + knob('r' + i, inView(spot), AX[i], `<path fill="none" stroke="#fff" stroke-width="2.600" stroke-linecap="round" stroke-linejoin="round" d="${TURN}"/>`, 'Drag to turn');
    }).join('');
  }
  if (!d) return '';
  const w = d.w / 2, y = (d.d ?? d.w) / 2, z0 = up ? 0 : -d.z / 2, z = up ? d.z * up : d.z / 2, at = (p) => P(app(W, p)), box = [[-w, -y], [w, -y], [w, y], [-w, y]];
  const outward = (p, by) => { const l = Math.hypot(p[0] - c0[0], p[1] - c0[1]) || 1; return inView([p[0] + ((p[0] - c0[0]) / l) * by, p[1] + ((p[1] - c0[1]) / l) * by]); };
  const push = (p, a, by) => { const q = at(p), r = at(add(p, a)), l = Math.hypot(r[0] - q[0], r[1] - q[1]); return l < mm * 0.14 ? null : [q, inView([q[0] + ((r[0] - q[0]) / l) * by, q[1] + ((r[1] - q[1]) / l) * by])]; };
  const ends = [['w', [w, 0, (z + z0) / 2], [1, 0, 0]], d.d && ['d', [0, y, (z + z0) / 2], [0, 1, 0]], d.h && !thru && ['h', [0, 0, z], [0, 0, up || 1]]].filter(Boolean);
  // two corners are enough, the ones furthest apart on screen; four crowd a small shape on a phone
  const byX = [...box].sort((p, q) => at([...p, z])[0] - at([...q, z])[0]), sides = [byX[0], byX[3]];
  return `<path class="cage" d="${[z0, z].map((h) => line(box.map((p) => at([...p, h]))) + 'Z').join('')}${box.map((p) => line([at([...p, z0]), at([...p, z])])).join('')}"/>`
    + ends.map(([k, p, a]) => { const q = push(p, a, 34), i = 'wdh'.indexOf(k); return q ? `<path class="gl" stroke="${AX[i]}" d="${line(q)}"/>` + knob('s' + k, q[1], AX[i], '<rect x="-5.500" y="-5.500" width="11" height="11" rx="2" fill="#fff"/>', 'Drag to stretch') : ''; }).join('')
    + sides.map((p) => knob('c', outward(at([...p, z]), 14), '#ffd02e', '<path d="M-5-5L5 5M5 0v5H0M-5 0v-5h5" fill="none" stroke="#14213d" stroke-width="2.600" stroke-linecap="round" stroke-linejoin="round"/>', 'Drag to make it bigger or smaller')).join('');
}

/** A second arrow for something that reaches both ways: from o along n. */
export function backArrow(S3, o, n) {
  const p = S3.project(o), q = S3.project(add(o, n)), l = Math.hypot(q[0] - p[0], q[1] - p[1]);
  if (p[2] > 1) return '';
  const u = l < 0.02 ? [0, 1] : [(q[0] - p[0]) / l, (q[1] - p[1]) / l], t = [clamp(p[0] + u[0] * 44, 26, S3.w - 26), clamp(p[1] + u[1] * 44, 26, S3.h - 26)];
  return `<path class="gl" stroke="${AX[2]}" d="${line([p, t])}"/>` + knob('b0', t, AX[2], `<path transform="rotate(${n1((Math.atan2(u[1], u[0]) * 180) / Math.PI)})" fill="#fff" d="${ARROW}"/>`, 'Drag to reach further this way');
}

/** The middle of a pattern, or its mirror line, lying on a page. */
export function patternMarks(S3, pat, fr, reach) {
  if (pat.k !== 'circle' && pat.k !== 'mirror') return '';
  const F = matrix(fr), at = (x, y) => S3.project(app(F, [x, y, 0])), c = [pat.cx || 0, pat.cy || 0], a = ((pat.a || 0) * Math.PI) / 180;
  const L = reach * 1.5 + 30, lines = (pat.k === 'mirror' ? (pat.way === 'both' ? [0, 1] : [pat.way === 'ud' ? 1 : 0]) : []).map((k) => (k ? [Math.cos(a), Math.sin(a)] : [-Math.sin(a), Math.cos(a)]));
  const p = at(...c), all = 'M-8 0H8M0-8V8M-8 0l3-3M-8 0l3 3M8 0l-3-3M8 0l-3 3M0-8l-3 3M0-8l3 3M0 8l-3-3M0 8l3-3', ink = (s) => `fill="none" stroke="${s}" stroke-width="2.500" stroke-linecap="round" stroke-linejoin="round"`;
  let s = lines.map(([x, y]) => `<path class="mir" d="${line([at(c[0] - x * L, c[1] - y * L), at(c[0] + x * L, c[1] + y * L)])}"/>`).join('') + knob('pc', p, '#ff4f70', `<path ${ink('#fff')} d="${all}"/>`, 'Drag the middle');
  if (lines.length) { const [x, y] = lines[0], q = at(c[0] + x * L * 0.62, c[1] + y * L * 0.62); s += knob('pa', [clamp(q[0], 26, S3.w - 26), clamp(q[1], 26, S3.h - 26)], '#ffd02e', `<path ${ink('#14213d')} d="${TURN}"/>`, 'Turn the mirror line'); }
  return s;
}
