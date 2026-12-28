// The studio: start screen, flat design area, settings, 3D step and printing.
import { SHAPES, app as at, bounds, clamp, closeStroke, copies, dotsLoop, exactCurve, flatten, inv, loopsBounds, loopsOf, mul, newObj, objMatrix, pathD, resmooth, shifted, uid } from './geo.js';
import { FONTS, PICS, cleanText, loadFonts, textLoops } from './text.js';
import { icon } from './icons.js';
import { initKernel } from './kernel.js';
import { buildProject, combine, measure, ringDiameter } from './build.js';
import { DEFAULTS as CUT, toSTL } from './cutter.js';
import { openPhoto } from './photo.js';

const $ = (id) => document.getElementById(id);
const INKS = ['#ff4f70', '#2450d8', '#ffb01f', '#12a594', '#8a4fd6', '#ff7a2f', '#e83fa3', '#3aa0ff'];
const FILAMENT = ['#ff4f70', '#ffc400', '#2a9df4', '#19a974', '#8a4fd6', '#ff7a2f', '#f4f1ea', '#d9a441', '#3a3f4b'];

// ---------- kinds of things ----------
const plateP = { how: 'flat', h: 3, puffy: false, rf: 0.8, rb: 0.3, th: 22, turn: 150, taper: 0, turns: 5, wire: 2.4, gap: 0.8, coilD: 13, cone: 0, wireShape: 'round', bore: false, boreD: 2.2, spinHow: 'full', crossN: 2, hang: { k: 'loop' } };
export const MODES = {
  ring: { name: 'Ring', color: '#ffd02e', view: 26, p: { size: 5, fit: 'regular', band: 'flat', bandW: 4, bandT: 1.8, top: 'flat', topH: 2, puffy: false, rf: 0.6, halo: false, haloW: 1.2, haloH: 0.8, crown: 1.4, gemH: 3, wrapH: 1.2, repSize: 4, repN: 0, repH: 1, patHow: 'raised' } },
  pendant: { name: 'Pendant', color: '#ff8fa5', view: 50, p: plateP },
  earrings: { name: 'Earrings', color: '#7fd8ff', view: 34, p: { ...plateP, h: 2.2, rf: 0.6, th: 16, coilD: 9, wire: 1.8, kind: 'dangle', mirror: true } },
  keychain: { name: 'Keychain', color: '#ffa35c', view: 68, p: { ...plateP, h: 4, rf: 1, th: 30, coilD: 18, wire: 3.4 } },
  cutter: { name: 'Cookie cutter', color: '#a5e0c8', view: 120, p: { ...CUT, unit: 'in' } },
};

// ---------- remembering ----------
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('studio.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('studio.' + k, JSON.stringify(v)); return true; } catch { return false; } },
};
let P = null, sel = [], tool = 'move', step = 'draw', tab = '', region = null, scope = 'group';
let hist = [], hi = -1, built = null, drawPat = 'none', view3 = null, info = { w: 0, h: 0, spots: [], pieces: 0 };
const page = () => ({ cx: 0, cy: 0, a: 0 });
let whole = true; // a pattern moves, sizes and turns as one piece
let drawKind = 'free', pen = [], hover = null, dotEdit = null; // dot to dot: the dots so far, and which finished shape has its dots showing
let drawC = page(); // the middle or mirror line used while drawing
let snapOn = store.get('snap', true), guides = [];
const kernel = initKernel();
navigator.storage?.persist?.().catch(() => {}); // ask the browser not to clear her designs when it runs low on space

let toastT = 0;
export function toast(t) {
  $('toast').textContent = t;
  $('toast').classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => $('toast').classList.remove('on'), 3200);
}

let saveT = 0;
function remember(now) {
  clearTimeout(saveT);
  const go = () => {
    if (!P) return;
    const all = store.get('all', []).filter((d) => d.id !== P.id);
    if (P.objs.length || P.saved) all.unshift({ ...P, t: Date.now() });
    if (!store.set('all', all.slice(0, 40)) && !store.set('all', all.slice(0, 12)) && !remember.told) { remember.told = true; toast("This browser can't keep designs. Save the print file before you leave."); }
  };
  if (now) go(); else saveT = setTimeout(go, 500);
}

/** Note a finished change: undo can come back to here. */
function commit(keepPanel) {
  const s = JSON.stringify(P);
  if (hist[hi] !== s) {
    hist = hist.slice(Math.max(0, hi - 60), hi + 1);
    hist.push(s);
    hi = hist.length - 1;
    remember();
  }
  refresh(keepPanel);
}
function go(d) {
  if (d < 0 && pen.length) { pen.pop(); return penChanged(); }
  if (!hist[hi + d]) return;
  hi += d;
  const thumb = P.thumb;
  P = JSON.parse(hist[hi]);
  P.thumb = thumb;
  sel = sel.filter((id) => P.objs.some((o) => o.id === id));
  region = null;
  remember();
  refresh();
}
function refresh(keepPanel) {
  measureSoon();
  drawCanvas();
  if (!keepPanel) panel();
  if (step !== 'draw') rebuild();
  $('bUndo').disabled = hi <= 0 && !pen.length;
  $('bRedo').disabled = hi >= hist.length - 1;
}

// ---------- small building blocks for the settings ----------
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (v !== undefined && v !== false && v !== null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
}
const btn = (ic, label, f, cls = '', o = {}) => h('button', { class: cls, onclick: f, html: icon(ic), ...o }, label ? h('span', {}, label) : null);
let sid = 0;
/** Slider that updates while it moves; the change counts as one undo step. */
function slider(label, val, min, max, st, set, fmt = (v) => `${+v.toFixed(1)} mm`) {
  const id = 'r' + ++sid, out = h('span', { class: 'val' }, fmt(val)), r = h('input', { type: 'range', id, min, max, step: st, value: val });
  const paint = () => r.style.setProperty('--v', ((r.value - min) / (max - min)) * 100 + '%');
  paint();
  r.addEventListener('input', () => { set(+r.value); out.textContent = fmt(+r.value); paint(); live(); });
  r.addEventListener('change', () => commit());
  return h('div', { class: 'f' }, h('label', { for: id }, out, h('b', {}, label)), r);
}
function options(label, val, list, set, n = 3) {
  return h('div', { class: 'f' }, label && h('b', {}, label), h('div', { class: 'opts', style: `--n:${n}`, role: 'group', 'aria-label': label || 'Choose' },
    list.map(([k, name, ic]) => h('button', { class: k === val ? 'on' : '', 'aria-pressed': String(k === val), html: ic ? (ic[0] === '<' ? ic : icon(ic)) : '', onclick: () => { set(k); commit(); } }, h('span', {}, name)))));
}
const toggle = (label, val, set) => h('button', { class: 'sw' + (val ? ' on' : ''), role: 'switch', 'aria-checked': String(!!val), onclick: () => { set(!val); commit(); } }, label, h('i'));
const stepper = (label, val, list, set, fmt = String) => {
  const i = list.indexOf(val), go = (d) => () => { set(list[clamp(i + d, 0, list.length - 1)]); commit(); };
  return h('div', { class: 'f' }, h('b', {}, label), h('div', { class: 'step' }, btn('minus', '', go(-1), '', { 'aria-label': 'Less', disabled: i <= 0 }), h('output', {}, fmt(val)), btn('plus', '', go(1), '', { 'aria-label': 'More', disabled: i >= list.length - 1 })));
};
const note = (t) => h('p', {}, t);
let liveT = 0;
function live() { // while a slider moves
  drawCanvas();
  if (step !== 'draw') rebuild(); else { clearTimeout(liveT); liveT = setTimeout(measureSoon, 60); }
}

// ---------- start screen ----------
function home() {
  if (P) { endDots(); remember(true); }
  P = null; sel = []; guides = [];
  $('studio').hidden = true; $('home').hidden = false;
  $('modes').replaceChildren(...Object.entries(MODES).map(([k, m]) => h('button', { style: `--c:${m.color}`, onclick: () => open(k) }, h('img', { src: `img/${k}.webp`, alt: '' }), m.name)),
    h('button', { style: '--c:#cdb7ff', onclick: () => { location.href = 'blocks.html'; } }, h('img', { src: 'img/blocks.webp', alt: '' }), 'Building Blocks'));
  const all = store.get('all', []);
  photos.tidy();
  $('mineBox').hidden = !all.length;
  $('mine').replaceChildren(...all.map((d) => h('div', { class: 'card' },
    h('button', { onclick: () => open(d.mode, d) }, h('img', { src: d.thumb || `img/${d.mode}.webp`, alt: '' }), h('span', {}, d.name)),
    h('button', { class: 'x', html: icon('trash'), 'aria-label': `Throw away ${d.name}`, onclick: () => ask(`Throw away "${d.name}"?`, "You can't get it back.", 'Throw away', () => { store.set('all', store.get('all', []).filter((e) => e.id !== d.id)); home(); }) }))));
}
function ask(title, text, yes, f) {
  const done = () => ($('sheet').hidden = true);
  $('sheet').replaceChildren(h('div', { class: 'box small' }, h('h2', {}, title), note(text), h('div', { class: 'row' }, h('button', { class: 'big alt', onclick: done }, 'Keep it'), h('button', { class: 'big', onclick: () => { done(); f(); } }, yes))));
  $('sheet').hidden = false;
}
export function open(mode, saved) {
  if (!FONTS && saved?.objs.some(isText)) return void loadFonts().then(() => open(mode, saved), () => toast('The fonts could not be loaded. Check the internet and try again.'));
  const m = MODES[mode];
  if (saved) { P = structuredClone(saved); P.p = { ...structuredClone(m.p), ...P.p }; }
  else {
    const n = store.get('all', []).filter((d) => d.mode === mode).length + 1;
    P = { id: uid(), mode, name: `My ${m.name.toLowerCase()}${n > 1 ? ' ' + n : ''}`, objs: [], relief: {}, p: structuredClone(m.p), color: INKS[0] };
    if (mode === 'ring') Object.assign(P.p, store.get('ring', {})); // her size stays the same on every ring
  }
  info = { w: 0, h: 0, spots: [], pieces: 0 };
  sel = []; hist = [JSON.stringify(P)]; hi = 0; built = null; region = null; tab = ''; whole = true; drawC = page(); drawPat = 'none'; words = null; pen = []; dotEdit = null;
  $('home').hidden = true; $('studio').hidden = false;
  $('name').value = P.name;
  view = null;
  if (P.ref) photos.get(P.ref.id).then(() => P && drawCanvas());
  setStep('draw');
  setTool(P.objs.length ? 'move' : 'shapes');
  fitView();
  refresh();
  view3?.color(P.color);
  if (view3) view3.pose = '';
}

// ---------- flat design area ----------
const cv = $('cv'), NS = 'http://www.w3.org/2000/svg';
let view = null; // {s: pixels per mm, x, y: screen position of the middle}
const toWorld = (e) => { const b = cv.getBoundingClientRect(); return [(e.clientX - b.left - view.x) / view.s, (e.clientY - b.top - view.y) / view.s]; };
function fitView() {
  const w = cv.clientWidth, hh = cv.clientHeight;
  if (!w || !hh) return;
  let span = MODES[P.mode].view, cx = 0, cy = 0;
  if (info.w && P.objs.length) {
    const b = allBounds(P.objs);
    if (b.w > span * 0.9 || b.h > span * 0.9 || Math.abs(b.cx) > span * 0.3 || Math.abs(b.cy) > span * 0.3) { span = Math.max(b.w, b.h) * 1.3; cx = b.cx; cy = b.cy; }
  }
  const s = Math.min(w, hh) / span, left = !$('shelf').hidden && w > 760 ? 276 : 0;
  const s2 = Math.min(s, (w - left) / span);
  view = { s: s2, x: left + (w - left) / 2 - cx * s2, y: hh / 2 - cy * s2 };
  drawCanvas();
}
new ResizeObserver(() => { if (P && !$('studio').hidden) fitView(); }).observe(cv);
function zoomBy(k, px, py) {
  const b = cv.getBoundingClientRect();
  px ??= b.width / 2; py ??= b.height / 2;
  const s = clamp(view.s * k, 0.8, 120);
  k = s / view.s;
  view = { s, x: px - (px - view.x) * k, y: py - (py - view.y) * k };
  drawCanvas();
}
cv.addEventListener('wheel', (e) => { e.preventDefault(); const b = cv.getBoundingClientRect(); zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - b.left, e.clientY - b.top); }, { passive: false });

const picked = () => P.objs.filter((o) => sel.includes(o.id));
const localBox = (o) => loopsBounds(loopsOf(o));
// ---------- a photo to draw over ----------
// Only a guide: it is kept beside the design, never in it, so it can't reach the 3D shape or the print.
const photos = {
  mem: new Map(),
  db: null,
  open() { return (this.db ||= new Promise((ok, no) => { const q = indexedDB.open('studio', 1); q.onupgradeneeded = () => q.result.createObjectStore('photos'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); })); },
  async run(mode, f) { const s = (await this.open()).transaction('photos', mode).objectStore('photos'), q = f(s); return new Promise((ok, no) => { q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }); },
  async put(id, url) { this.mem.set(id, url); try { await this.run('readwrite', (s) => s.put(url, id)); return true; } catch { return false; } },
  async get(id) { if (!this.mem.has(id)) try { const u = await this.run('readonly', (s) => s.get(id)); if (u) this.mem.set(id, u); } catch { /* the photo is just not there */ } return this.mem.get(id); },
  /** Forget photos that no saved design uses any more. */
  async tidy() { try { const used = store.get('all', []).map((d) => d.ref?.id); for (const k of await this.run('readonly', (s) => s.getAllKeys())) if (!used.includes(k)) { this.mem.delete(k); await this.run('readwrite', (s) => s.delete(k)); } } catch { /* nothing stored */ } },
};
const refOn = () => !!P?.ref && !P.ref.hide;
function drawRef() {
  const el = $('ref'), r = P?.ref, show = refOn() && step === 'draw' && photos.mem.has(r.id);
  $('bEye').hidden = !P?.ref;
  if (P?.ref) { $('bEye').innerHTML = icon(r.hide ? 'eyeoff' : 'eye'); $('bEye').setAttribute('aria-label', r.hide ? 'Show the photo' : 'Hide the photo'); $('bEye').title = r.hide ? 'Show the photo' : 'Hide the photo'; }
  el.hidden = !show;
  if (!show) return;
  if (el.dataset.id !== r.id) { el.dataset.id = r.id; el.src = photos.mem.get(r.id); }
  const { s, x, y } = view;
  el.style.width = '1000px'; el.style.height = (1000 * r.h) / r.w + 'px';
  el.style.opacity = r.fade;
  el.style.transform = `translate(${r.x * s + x}px,${r.y * s + y}px) rotate(${r.r}deg) scale(${(r.w * s) / 1000}) translate(-50%,-50%)`;
}
$('refFile').addEventListener('change', async () => {
  const f = $('refFile').files[0];
  $('refFile').value = '';
  if (!f || !P) return;
  const im = new Image(), url = URL.createObjectURL(f);
  im.src = url;
  try { await im.decode(); } catch { URL.revokeObjectURL(url); return toast("That photo can't be opened. Try a JPG or PNG."); }
  const k = Math.min(1, 1400 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas'), id = uid();
  c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url);
  const kept = await photos.put(id, c.toDataURL('image/jpeg', 0.82));
  if (!P) return;
  const span = MODES[P.mode].view * 0.86, q = span / Math.max(c.width, c.height);
  P.ref = { id, x: 0, y: 0, r: 0, w: c.width * q, h: c.height * q, fade: P.ref?.fade ?? 0.45 };
  if (step !== 'draw') setStep('draw');
  setTool('trace');
  commit();
  if (!kept) toast("The photo is here for now, but this browser can't keep it for next time.");
});
function traceTool() {
  if (step !== 'draw') setStep('draw');
  if (!P.ref) return $('refFile').click();
  P.ref.hide = false;
  setTool('trace');
}
function tracePanel() {
  const r = P.ref, out = [h('h2', {}, 'Trace a photo')];
  if (!r) return [...out, note('Pick a photo and draw over the top of it. The photo is only a guide and never gets printed.'), btn('trace', 'Pick a photo', () => $('refFile').click(), 'big')];
  if (!photos.mem.has(r.id)) out.push(note("The photo isn't on this device any more. Pick it again."));
  out.push(note('Drag the photo to where you want it. It stays still while you draw.'),
    btn('pencil', 'Draw over it', () => { drawKind = 'dots'; r.hide = false; setTool('draw'); }, 'big'),
    slider('Photo strength', r.fade * 100, 10, 100, 1, (v) => (P.ref.fade = v / 100), (v) => (v < 30 ? 'faint' : v < 70 ? 'faded' : 'strong')),
    slider('Photo size', Math.max(r.w, r.h), MODES[P.mode].view * 0.2, MODES[P.mode].view * 3, 0.5, (v) => { const q = P.ref, k = v / Math.max(q.w, q.h); q.w *= k; q.h *= k; }, () => ''),
    slider('Turn it', r.r, -180, 180, 1, (v) => (P.ref.r = v), (v) => `${Math.round(v)}°`),
    toggle('Show the photo', !r.hide, (v) => (P.ref.hide = !v)),
    h('div', { class: 'updn' }, btn('camera', 'Other photo', () => $('refFile').click()), btn('trash', 'Remove', () => { delete P.ref; setTool('move'); commit(); })));
  return out;
}

const allBounds = (objs) => bounds(objs.flatMap((o) => copies(o).flatMap((c) => {
  const L = loopsOf(o).map((l) => flatten(l, mul(c, objMatrix(o)), 0.15)), e = (o.rim || 0) + (o.fat || 0);
  if (!e || !L.length) return L;
  const b = bounds(L); // the border round words counts too
  return [[[b.x0 - e, b.y0 - e], [b.x1 + e, b.y1 + e]]];
})));
const mat = (m) => `matrix(${m.map((v) => +v.toFixed(5)).join(' ')})`;

const pale = (c) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(c.slice(i, i + 2), 16) * 0.42 + 255 * 0.58).toString(16).padStart(2, '0')).join('');
function paths(o, extra = '') {
  const d = pathD(loopsOf(o)), m0 = objMatrix(o), line = o.role === 'line' || !loopsOf(o).every((l) => l.c);
  return copies(o).map((c, i) => {
    const t = mat(mul(c, m0)), base = `d="${d}" transform="${t}" data-id="${o.id}" data-c="${i}" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"`;
    if (o.text !== undefined) {
      const e = Math.max(0, o.fat || 0), back = o.rim ? `<path ${base} fill="${pale(o.color)}" stroke="${pale(o.color)}" stroke-width="${2 * (o.rim + e) * view.s}"/>` : '';
      return back + (o.role === 'hole' ? `<path ${base} fill="#fff" stroke="#14213d" stroke-width="2" stroke-dasharray="5 5"/>` : `<path ${base} fill="${o.color}" stroke="${e ? o.color : '#14213d'}" stroke-opacity="${e ? 1 : 0.35}" stroke-width="${e ? 2 * e * view.s : 1.5}"/>`);
    }
    if (o.role === 'hole') return `<path ${base} fill="#fff" fill-rule="evenodd" stroke="#14213d" stroke-width="2" stroke-dasharray="5 5" ${extra}/>`;
    if (line) return `<path ${base} fill="none" stroke="transparent" stroke-width="${Math.max(24, o.lw * view.s)}"/><path ${base} fill="none" stroke="${o.color}" stroke-width="${o.lw * view.s}" ${extra}/>`;
    return `<path ${base} fill="${o.color}" fill-rule="${o.shape || o.multi ? 'evenodd' : 'nonzero'}" stroke="#14213d" stroke-opacity=".35" stroke-width="1.500" ${extra}/>`;
  }).join('');
}
let marquee = null, stroke = null;
function drawCanvas() {
  if (!P || step !== 'draw') return;
  if (!view) return fitView();
  drawRef();
  const { s, x, y } = view, W = cv.clientWidth, H = cv.clientHeight;
  let g = '';
  const unit = [1, 5, 10, 50].find((u) => u * s > 13) || 50;
  const lines = (u, c) => {
    let d = '';
    for (let i = Math.ceil(-x / s / u); i * u * s + x < W; i++) d += `M${(i * u * s + x).toFixed(1)} 0V${H}`;
    for (let i = Math.ceil(-y / s / u); i * u * s + y < H; i++) d += `M0 ${(i * u * s + y).toFixed(1)}H${W}`;
    return `<path d="${d}" stroke="${c}" fill="none"/>`;
  };
  g += lines(unit, '#eef0f6') + lines(unit * (unit === 5 ? 2 : 5), '#dde1ee');
  g += `<path d="M${x} 0V${H}M0 ${y}H${W}" stroke="#b9c2e0" stroke-width="1.500" fill="none"/>`;
  const mid = stroke ? null : middle();
  if (mid) g += mirrorLines(mid.t, true);
  else if (stroke && drawPat === 'mirror') g += mirrorLines(drawing());
  const objs = [...P.objs.filter((o) => o.role !== 'hole'), ...P.objs.filter((o) => o.role === 'hole')];
  g += `<g transform="translate(${x} ${y}) scale(${s})"${refOn() ? ' opacity=".6"' : ''}>${objs.map((o) => paths(o)).join('')}</g>`;
  // where it hangs
  info.spots.forEach(([a, b], i) => {
    const r = ({ pendant: 1.25, earrings: 0.9, keychain: 2.6 })[P.mode] * s, px = a * s + x, py = b * s + y, loop = P.p.hang.k === 'loop';
    if (P.p.how !== 'flat') return;
    g += `<g data-hang="${i}" style="cursor:grab"><circle cx="${px}" cy="${py}" r="${Math.max(20, r + 6)}" fill="transparent"/>${loop ? `<circle cx="${px}" cy="${py}" r="${r * 1.7}" fill="none" stroke="#ffd02e" stroke-width="${r * 1.2}"/><circle cx="${px}" cy="${py}" r="${r * 2.3}" fill="none" stroke="#14213d" stroke-width="1.500"/>` : ''}<circle cx="${px}" cy="${py}" r="${r}" fill="#fff" stroke="#14213d" stroke-width="2"/></g>`;
  });
  if (stroke) {
    const d = 'M' + stroke.map(([a, b]) => `${(a * s + x).toFixed(1)} ${(b * s + y).toFixed(1)}`).join('L');
    const V = [s, 0, 0, s, x, y], ghost = copies({ pat: drawing() }).slice(1).map((c) => `<path d="${d}" transform="${mat(mul(V, mul(c, inv(V))))}" fill="none" stroke="#14213d" stroke-opacity=".45" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
    g += ghost + `<path d="${d}" fill="none" stroke="#14213d" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  if (marquee) { const [a, b, c, d] = marquee; g += `<rect x="${Math.min(a, c)}" y="${Math.min(b, d)}" width="${Math.abs(c - a)}" height="${Math.abs(d - b)}" fill="#2450d81a" stroke="#2450d8" stroke-dasharray="5 4"/>`; }
  const S = tool === 'move' || tool === 'shapes' || tool === 'draw' || tool === 'text' ? picked() : [];
  if (S.length === 1 && S[0].dots && dotEdit === S[0].id) g += dotMarks(S[0].dots.map((d) => [...at(objMatrix(S[0]), d[0], d[1]), d[2]]), true);
  else if (S.length && !stroke) g += handles(S);
  if (pen.length) {
    const V = [s, 0, 0, s, x, y], more = hover && !act && !penHit(hover) ? [...pen, hover] : pen;
    if (more.length > 1) {
      const d = pathD([dotsLoop(more, false)]), line = (t, o) => `<path d="${d}" transform="${mat(mul(V, t))}" vector-effect="non-scaling-stroke" fill="none" stroke="#14213d" stroke-opacity="${o}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>`;
      g += copies({ pat: drawing() }).map((c, i) => line(c, i ? 0.4 : 1)).join('');
    }
    g += dotMarks(pen);
  }
  if (tool === 'trace' && refOn()) g += handles([], refFrame());
  if (mid) g += knobs(mid);
  for (const l of guides) g += l.dot ? `<circle cx="${l.dot[0] * s + x}" cy="${l.dot[1] * s + y}" r="6" class="guide"/>` : l.x !== undefined ? `<path class="guide" d="M${l.x * s + x} ${l.a === undefined ? 0 : l.a * s + y - 14}V${l.b === undefined ? H : l.b * s + y + 14}"/>` : `<path class="guide" d="M${l.a === undefined ? 0 : l.a * s + x - 14} ${l.y * s + y}H${l.b === undefined ? W : l.b * s + x + 14}"/>`;
  cv.innerHTML = g;
}

// ---------- dot to dot ----------
function dotMarks(D, edit) {
  const { s, x, y } = view;
  return D.map(([a, b, sharp], i) => {
    const px = a * s + x, py = b * s + y, end = !edit && (i === 0 ? D.length > 2 : i === D.length - 1 && D.length > 1), r = end ? 11 : 8;
    return `<g ${edit ? `data-h="dot" data-i="${i}"` : ''} style="cursor:pointer"><circle cx="${px}" cy="${py}" r="20" fill="transparent"/>` + (sharp ? `<rect x="${px - r}" y="${py - r}" width="${2 * r}" height="${2 * r}"` : `<circle cx="${px}" cy="${py}" r="${r}"`) + ` fill="${end && !i ? '#ffd02e' : '#fff'}" stroke="#2450d8" stroke-width="3"/></g>`;
  }).join('');
}
/** The dot under a point: its number + 1, or 0. */
const penHit = (p) => { let best = 0, m = 17 / view.s; pen.forEach((d, i) => { const e = Math.hypot(d[0] - p[0], d[1] - p[1]); if (e < m) (m = e), (best = i + 1); }); return best; };
function penChanged() {
  hint(!pen.length ? '' : pen.length < 3 ? 'Tap to add more dots' : 'Tap the yellow dot to close the shape');
  $('bUndo').disabled = hi <= 0 && !pen.length;
  if (!pen.length) hover = null;
  drawCanvas(); panel();
}
/** Turn the dots into a shape. */
function endDots(closed = false) {
  let D = pen, pat = drawing();
  pen = []; hover = null; hint('');
  if (D.length < 2 || !P) return;
  if (drawPat === 'mirror' && !closed) {
    const M = mul([1, 0, 0, 1, drawC.cx, drawC.cy], turnM(drawC.a)), I = inv(M), q = D.map((d) => [...at(I, d[0], d[1]), d[2]]), b = bounds([q]), near = Math.hypot(b.w, b.h) * 0.1, A = q[0], Z = q[q.length - 1];
    if (q.length > 2 && Math.abs(A[0]) < near && Math.abs(Z[0]) < near && Math.abs(A[1] - Z[1]) > near) {
      A[0] = Z[0] = 0; // from the mirror line back to the mirror line: one whole shape
      D = [...q, ...q.slice(1, -1).reverse().map(([x, y, c]) => [-x, y, c])].map((d) => [...at(M, d[0], d[1]), d[2]]);
      closed = true; pat = { k: 'none' };
    }
  }
  const b = bounds([flatten(dotsLoop(D, closed), [1, 0, 0, 1, 0, 0], 0.01)]);
  const dots = D.map(([x, y, c]) => [+(x - b.cx).toFixed(3), +(y - b.cy).toFixed(3), c ? 1 : 0]);
  const o = newObj({ x: b.cx, y: b.cy, dots, loops: [dotsLoop(dots, closed)], role: closed ? 'solid' : 'line', pat, color: nextColor(), lw: +(MODES[P.mode].view * 0.045).toFixed(1) });
  whole = true;
  P.objs.push(o);
  sel = [o.id];
  commit();
}

// ---------- the middle of a pattern: a dot, or a mirror line ----------
const hasPat = (o) => o.pat.k !== 'none', hasMiddle = (p) => p.k === 'circle' || p.k === 'mirror';
/** Only the one shape is being changed, not all its copies together. */
const onePart = (S) => !whole && S.length > 0 && S.every(hasPat);
const drawing = () => (drawPat === 'mirror' ? { k: 'mirror', way: 'lr', ...drawC } : drawPat === 'circle' ? { k: 'circle', n: 6, shrink: 0, cx: drawC.cx, cy: drawC.cy } : { k: 'none' });
/** The pattern whose middle can be dragged now: {t the pattern, f a box to keep clear of, pen while drawing} */
function middle() {
  if (tool === 'draw') return drawPat === 'none' ? null : { t: drawing(), pen: true };
  const S = picked(), t = S[0]?.pat;
  if (!t || !hasMiddle(t) || tool === 'hang' || !S.every(({ pat: q }) => q.k === t.k && Math.hypot((q.cx || 0) - (t.cx || 0), (q.cy || 0) - (t.cy || 0)) < 0.01 && (q.a || 0) === (t.a || 0))) return null;
  return { t, f: frame(S) };
}
function setMiddle(c) {
  if (tool === 'draw') Object.assign(drawC, c);
  for (const o of picked()) if (hasMiddle(o.pat) && (tool !== 'draw' || o.pat.k === drawPat)) Object.assign(o.pat, c);
}
const lineDir = (t, second) => at(turnM(t.a || 0), ...((t.way === 'ud') !== !!second ? [1, 0] : [0, 1]));
const turnM = (a) => { const c = Math.cos((a * Math.PI) / 180), q = Math.sin((a * Math.PI) / 180); return [c, q, -q, c, 0, 0]; };
function mirrorLines(t, grab) {
  if (t.k !== 'mirror') return '';
  const { s, x, y } = view, px = (t.cx || 0) * s + x, py = (t.cy || 0) * s + y;
  return (t.way === 'both' ? [0, 1] : [0]).map((i) => {
    const [dx, dy] = lineDir(t, i), d = `M${px - dx * 4000} ${py - dy * 4000}L${px + dx * 4000} ${py + dy * 4000}`;
    return (grab && t.way !== 'both' && tool !== 'draw' ? `<path d="${d}" data-h="o" stroke="transparent" stroke-width="22" style="cursor:move"/>` : '') + `<path d="${d}" stroke="#ff4f70" stroke-width="2.500" stroke-dasharray="9 7" pointer-events="none"/>`;
  }).join('');
}
/** Where the mirror line's two knobs go: just past the shape, but always in sight. */
function knobSpots({ t, f }) {
  const { s, x, y } = view, W = cv.clientWidth, H = cv.clientHeight, [dx, dy] = lineDir(t), c = [t.cx || 0, t.cy || 0];
  const k = f ? (f.cx - c[0]) * dx + (f.cy - c[1]) * dy : 0, piv = [c[0] + dx * k, c[1] + dy * k], px = piv[0] * s + x, py = piv[1] * s + y;
  const ext = f ? (Math.abs(dx) * f.w + Math.abs(dy) * f.h) * s + 14 : 1e5, m = 28;
  const edge = Math.min(dx > 0.01 ? (W - m - px) / dx : dx < -0.01 ? (m - px) / dx : 1e6, dy > 0.01 ? (H - 86 - py) / dy : dy < -0.01 ? (m - py) / dy : 1e6);
  const b = Math.max(90, Math.min(ext + 92, edge)), a = b - 54;
  return { piv, o: [px + dx * a, py + dy * a], a: [px + dx * b, py + dy * b] };
}
function knobs(mid) {
  const { t, pen } = mid, { s, x, y } = view, px = (t.cx || 0) * s + x, py = (t.cy || 0) * s + y;
  const knob = (k, [a, b], turn, d, name) => `<g data-h="${k}" transform="translate(${a} ${b}) rotate(${turn})" style="cursor:${k === 'o' ? 'move' : 'grab'}"><title>${name}</title><circle r="25" fill="transparent"/><circle r="17" fill="${k === 'o' ? '#ff4f70' : '#ffd02e'}" stroke="${k === 'o' ? '#fff' : '#14213d'}" stroke-width="3"/><path d="${d}" fill="none" stroke="${k === 'o' ? '#fff' : '#14213d'}" stroke-width="2.500" stroke-linecap="round" stroke-linejoin="round"/></g>`;
  const all = 'M-9 0H9M0 -9V9M-9 0l3 -3M-9 0l3 3M9 0l-3 -3M9 0l-3 3M0 -9l-3 3M0 -9l3 3M0 9l-3 -3M0 9l3 -3', side = 'M-9 0H9M-9 0l4 -4M-9 0l4 4M9 0l-4 -4M9 0l-4 4', spin = 'M-7 4A8 8 0 1 1 7 4M7 4l1 -5M7 4l-5 -1';
  let g = '';
  if (t.k === 'circle' || t.way === 'both') {
    // while drawing, strokes often start right in the middle, so the knob sits beside it
    if (pen) g += `<path d="M${px} ${py}l44 44" stroke="#ff4f70" stroke-width="2.500" pointer-events="none"/><circle cx="${px}" cy="${py}" r="6" fill="#ff4f70" stroke="#fff" stroke-width="2" pointer-events="none"/>` + knob('o', [px + 52, py + 52], 0, all, 'Move the middle');
    else g += knob('o', [px, py], 0, all, 'Move the middle');
  }
  if (t.k === 'mirror') {
    const q = knobSpots(mid), turn = (Math.atan2(lineDir(t)[1], lineDir(t)[0]) * 180) / Math.PI - 90;
    if (t.way !== 'both') g += knob('o', q.o, turn, side, 'Move the mirror line');
    g += knob('a', q.a, turn, spin, 'Turn the mirror line');
  }
  return g;
}

// ---------- lining things up ----------
const copyBox = (o, c, tol = 0.02) => bounds(loopsOf(o).map((l) => flatten(l, mul(c, objMatrix(o)), tol)));
/** Boxes of everything that a dragged thing can line up with. */
function lineUps(skip, extra = []) {
  if (!snapOn) return [];
  return [{ page: true, cx: 0, cy: 0 }, ...P.objs.filter((o) => !skip.includes(o.id)).flatMap((o) => [...copies(o).slice(0, 24).map((c) => copyBox(o, c)), ...(hasMiddle(o.pat) ? [{ dot: true, cx: o.pat.cx || 0, cy: o.pat.cy || 0 }] : [])]), ...extra.map(([cx, cy]) => ({ dot: true, cx, cy }))];
}
/** Nudge the move d of a box so that it lines up, and leave guide lines to show with what. */
function snapTo(T, box, d, reach = 7 / view.s) {
  guides = [];
  const out = [...d];
  for (const [i, lo, mid, hi, lo2, hi2, mid2] of [[0, 'x0', 'cx', 'x1', 'y0', 'y1', 'cy'], [1, 'y0', 'cy', 'y1', 'x0', 'x1', 'cx']]) {
    let best = null;
    const edges = box[lo] !== undefined;
    for (const t of T) {
      const pairs = [[box[mid], t[mid], 0]];
      if (edges && t[lo] !== undefined) for (const a of [lo, hi]) for (const b of [lo, hi]) pairs.push([box[a], t[b], 0.3 * reach]);
      for (const [a, b, worse] of pairs) { const off = b - a - d[i], cost = Math.abs(off) + worse; if (Math.abs(off) < reach && (!best || cost < best.cost)) best = { cost, off, v: b }; }
    }
    if (!best) continue;
    out[i] = d[i] + best.off;
    const hit = T.filter((t) => [t[lo], t[mid], t[hi]].some((v) => v !== undefined && Math.abs(v - best.v) < 0.01));
    const key = i ? 'y' : 'x';
    if (hit.some((t) => t.page)) guides.push({ [key]: best.v });
    else guides.push({ [key]: best.v, hit, lo2, hi2, mid2, i });
  }
  for (const g of guides) if (g.hit) { // run the line from the furthest thing it touches to the dragged one
    const o = 1 - g.i, v = g.hit.flatMap((t) => [t[g.lo2] ?? t[g.mid2], t[g.hi2] ?? t[g.mid2]]).concat([(box[g.lo2] ?? box[g.mid2]) + out[o], (box[g.hi2] ?? box[g.mid2]) + out[o]]);
    g.a = Math.min(...v); g.b = Math.max(...v);
  }
  return out;
}
const snapPoint = (T, p, reach) => snapTo(T, { cx: 0, cy: 0 }, p, reach);
/** The box round what is picked, in screen pixels: middle, half sizes and turn. */
function frame(S) {
  const all = !onePart(S);
  if (S.length === 1 && all && S[0].pat.k === 'circle') {
    const { cx = 0, cy = 0 } = S[0].pat; // copies are never further out than the first one
    let R = 0;
    for (const l of loopsOf(S[0])) for (const p of flatten(l, objMatrix(S[0]), 0.1)) R = Math.max(R, Math.hypot(p[0] - cx, p[1] - cy));
    return { cx, cy, w: R, h: R, r: 0 };
  }
  if (S.length === 1 && !(all && hasPat(S[0]))) {
    const o = S[0], b = localBox(o), m = objMatrix(o), c = at(m, b.cx, b.cy);
    return { cx: c[0], cy: c[1], w: Math.abs(b.w * o.sx) / 2, h: Math.abs(b.h * o.sy) / 2, r: o.r };
  }
  const b = all ? allBounds(S) : bounds(S.flatMap((o) => loopsOf(o).map((l) => flatten(l, objMatrix(o), 0.15))));
  return { cx: b.cx, cy: b.cy, w: b.w / 2, h: b.h / 2, r: 0 };
}
const refFrame = () => ({ cx: P.ref.x, cy: P.ref.y, w: P.ref.w / 2, h: P.ref.h / 2, r: P.ref.r });
function handles(S, own) {
  // while turning several shapes the box turns along instead of being fitted again
  const f = act?.turn !== undefined ? { ...act.f, r: act.f.r + act.turn } : own || frame(S), { s, x, y } = view, px = f.cx * s + x, py = f.cy * s + y, w = Math.max(f.w * s, 9) + 9, hh = Math.max(f.h * s, 9) + 9;
  const top = Math.abs(f.r % 360) < 1 ? Math.max(-hh - 36, Math.min(24 - py, hh)) : -hh - 36; // the turning knob stays in sight on big shapes
  const single = S.length === 1 && (!hasPat(S[0]) || onePart(S)), dot = (k, a, b, c = '') => `<circle class="hd ${c}" data-h="${k}" cx="${a}" cy="${b}" r="10"/><circle data-h="${k}" cx="${a}" cy="${b}" r="20" fill="transparent" style="cursor:${c === 'r' ? 'grab' : 'nwse-resize'}"/>`;
  return `<g transform="translate(${px} ${py}) rotate(${f.r})"><rect class="sel" x="${-w}" y="${-hh}" width="${2 * w}" height="${2 * hh}" rx="6" pointer-events="none"/><path class="sel" d="M0 ${-hh}V${-hh - 32}" pointer-events="none"/>`
    + (single && w > 34 && hh > 34 ? `<rect class="hd e" data-h="e" x="${w - 7}" y="-13" width="14" height="26" rx="7"/><rect class="hd e" data-h="e" x="${-w - 7}" y="-13" width="14" height="26" rx="7"/><rect class="hd s" data-h="s" x="-13" y="${hh - 7}" width="26" height="14" rx="7"/>` : '')
    + dot('c', w, hh) + dot('c', -w, hh) + dot('c', w, -hh) + dot('c', -w, -hh) + dot('r', 0, top, 'r') + '</g>';
}

function select(ids, more) {
  const all = new Set(more ? sel : []);
  for (const id of ids) {
    const o = P.objs.find((q) => q.id === id), g = o.grp ? P.objs.filter((q) => q.grp === o.grp).map((q) => q.id) : [id];
    if (more && all.has(id)) g.forEach((q) => all.delete(q)); else g.forEach((q) => all.add(q));
  }
  sel = [...all];
}

const down = new Map();
let act = null;
cv.addEventListener('pointerdown', (e) => {
  if (e.button > 2) return;
  cv.setPointerCapture(e.pointerId);
  down.set(e.pointerId, [e.clientX, e.clientY]);
  if (down.size === 2) { // two fingers: move and zoom the page
    if (act?.undo) act.undo();
    stroke = marquee = null; guides = [];
    act = { k: 'pinch', d: pinch(), v: { ...view } };
    return drawCanvas();
  }
  if (down.size > 2) return;
  const t = e.target.closest?.('[data-h],[data-hang],[data-id]') || e.target, p = toWorld(e), before = JSON.stringify(P.objs);
  const undo = () => { P.objs = JSON.parse(before); };
  if (e.button === 1) return void (act = { k: 'pan', from: [e.clientX, e.clientY], v: { ...view } });
  if (tool === 'trace') {
    if (!refOn()) return void (act = { k: 'pan', from: [e.clientX, e.clientY], v: { ...view } });
    const keep = { ...P.ref };
    act = { k: 'ref', part: t.dataset?.h || 'move', p, r: keep, undo: () => { P.ref = keep; } };
  } else if (e.button === 2) act = { k: 'box', from: [e.clientX, e.clientY], more: e.shiftKey }; // right button: always a picking box
  else if (t.dataset?.h) {
    const S = picked(), mid = middle(), k = t.dataset.h;
    if (k === 'dot') act = { k: 'dotEdit', id: S[0].id, i: +t.dataset.i, T: lineUps([S[0].id]), undo };
    else if (k === 'o' || k === 'a') {
      const c = [mid.t.cx || 0, mid.t.cy || 0], keep = { ...drawC };
      act = { k, p, c, t: { ...mid.t }, piv: k === 'a' && knobSpots(mid).piv, T: lineUps(mid.pen ? [] : sel), undo: () => { undo(); drawC = keep; } };
    } else act = { k, f: frame(S), p, S: structuredClone(S), undo, all: !onePart(S) };
  } else if (tool === 'draw' && drawKind === 'dots') {
    let i = penHit(p) - 1;
    const fresh = i < 0, T = lineUps([], pen);
    if (sel.length) sel = [];
    if (fresh) { pen.push([...snapPoint(T, p), 0]); i = pen.length - 1; }
    act = { k: 'pen', i, fresh, from: [e.clientX, e.clientY], T: lineUps([], pen.filter((d, j) => j !== i)), undo: () => { if (fresh) pen.pop(); } };
  } else if (tool === 'draw') {
    stroke = [p];
    act = { k: 'draw' };
  } else if (t.dataset?.hang) act = { k: 'hang', i: +t.dataset.hang, T: lineUps([], info.spots.filter((q, i) => i !== +t.dataset.hang)) };
  else if (t.dataset?.id) {
    const id = t.dataset.id;
    if (tool === 'hang' || tool === 'text') setTool('move');
    if (!sel.includes(id) || e.shiftKey) { select([id], e.shiftKey); panel(); }
    const o = P.objs.find((q) => q.id === id), m = copies(o)[+t.dataset.c] || [1, 0, 0, 1, 0, 0];
    const S = picked(), all = !onePart(S), n = +t.dataset.c;
    // in one piece the whole pattern lines up; otherwise the very copy that was grabbed does
    let box = null;
    if (S.length) {
      box = bounds(S.flatMap((q) => (all ? copies(q) : [copies(q)[n] || m]).flatMap((c) => loopsOf(q).map((l) => flatten(l, mul(c, objMatrix(q)), 0.02)))));
      if (all && S.length === 1 && o.pat.k === 'circle') { box.cx = o.pat.cx || 0; box.cy = o.pat.cy || 0; }
    }
    act = { k: 'move', p, m: all ? [1, 0, 0, 1, 0, 0] : inv([m[0], m[1], m[2], m[3], 0, 0]), S: structuredClone(S), all, box, undo, T: lineUps(sel, all || !hasMiddle(o.pat) ? [] : [[o.pat.cx || 0, o.pat.cy || 0]]) };
    if (!$('shelf').hidden && innerWidth <= 760) setTool('move');
  } else act = { k: 'box', from: [e.clientX, e.clientY], more: e.shiftKey };
  drawCanvas();
});
const pinch = () => { const [a, b] = [...down.values()], r = cv.getBoundingClientRect(); return { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, x: (a[0] + b[0]) / 2 - r.left, y: (a[1] + b[1]) / 2 - r.top }; };
const put = (o) => Object.assign(P.objs.find((q) => q.id === o.id), o);
cv.addEventListener('pointermove', (e) => {
  if (!down.size && pen.length && e.pointerType !== 'touch') { hover = toWorld(e); return drawCanvas(); }
  if (!down.has(e.pointerId) || !act) return;
  down.set(e.pointerId, [e.clientX, e.clientY]);
  const p = toWorld(e);
  if (act.k === 'pinch') {
    if (down.size < 2) return;
    const q = pinch(), s = clamp((act.v.s * q.d) / act.d.d, 0.8, 120), k = s / act.v.s;
    view = { s, x: q.x - (act.d.x - act.v.x) * k, y: q.y - (act.d.y - act.v.y) * k };
  } else if (act.k === 'pan') view = { ...act.v, x: act.v.x + e.clientX - act.from[0], y: act.v.y + e.clientY - act.from[1] };
  else if (act.k === 'draw') {
    for (const q of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) { const w = toWorld(q), l = stroke[stroke.length - 1]; if (Math.hypot(w[0] - l[0], w[1] - l[1]) * view.s > 1.2) stroke.push(w); }
  } else if (act.k === 'ref') {
    act.moved = true;
    const r = act.r, v = (q) => [q[0] - r.x, q[1] - r.y], a = v(act.p), b = v(p);
    if (act.part === 'move') Object.assign(P.ref, { x: r.x + b[0] - a[0], y: r.y + b[1] - a[1] });
    else if (act.part === 'r') { let q = r.r + ((Math.atan2(b[1], b[0]) - Math.atan2(a[1], a[0])) * 180) / Math.PI; const n = Math.round(q / 90) * 90; if (snapOn && Math.abs(q - n) < 3) q = n; P.ref.r = ((q + 540) % 360) - 180; }
    else { const k = clamp(Math.hypot(...b) / (Math.hypot(...a) || 1), 0.1, 10); P.ref.w = r.w * k; P.ref.h = r.h * k; }
  } else if (act.k === 'pen') {
    if (!act.moved && Math.hypot(e.clientX - act.from[0], e.clientY - act.from[1]) < 5) return;
    act.moved = true;
    const q = snapPoint(act.T, p);
    pen[act.i][0] = q[0]; pen[act.i][1] = q[1];
  } else if (act.k === 'dotEdit') {
    const o = P.objs.find((q) => q.id === act.id), q = at(inv(objMatrix(o)), ...snapPoint(act.T, p));
    act.from ||= [e.clientX, e.clientY];
    if (!act.moved && Math.hypot(e.clientX - act.from[0], e.clientY - act.from[1]) < 4) { guides = []; return; }
    act.moved = true;
    o.dots[act.i] = [q[0], q[1], o.dots[act.i][2]];
    o.loops = [dotsLoop(o.dots, o.loops[0].c)];
    remeasure();
  } else if (act.k === 'box') {
    const b = cv.getBoundingClientRect();
    marquee = [act.from[0] - b.left, act.from[1] - b.top, e.clientX - b.left, e.clientY - b.top];
  } else if (act.k === 'hang') {
    const q = snapPoint(act.T, p);
    (P.p.hang.at ||= {})[P.p.hang.k + act.i] = q;
    info.spots[act.i] = q;
    act.moved = true;
  } else if (act.k === 'o') {
    act.moved = true;
    const { t, c } = act, d = [p[0] - act.p[0], p[1] - act.p[1]];
    if (t.k === 'circle' || t.way === 'both') { const [cx, cy] = snapPoint(act.T, [c[0] + d[0], c[1] + d[1]]); setMiddle({ cx, cy }); }
    else { // a line only moves sideways; it settles when it runs through the middle of something
      const [dx, dy] = lineDir(t), n = [-dy, dx];
      let k = d[0] * n[0] + d[1] * n[1], best = null;
      for (const q of act.T) { const e = (q.cx - c[0]) * n[0] + (q.cy - c[1]) * n[1] - k; if (Math.abs(e) * view.s < 8 && (!best || Math.abs(e) < Math.abs(best.e))) best = { e, q }; }
      guides = best ? [{ dot: [best.q.cx, best.q.cy] }] : [];
      if (best) k += best.e;
      setMiddle({ cx: c[0] + n[0] * k, cy: c[1] + n[1] * k });
    }
    remeasure();
  } else if (act.k === 'a') {
    act.moved = true;
    let a = (Math.atan2(p[1] - act.piv[1], p[0] - act.piv[0]) * 180) / Math.PI - (act.t.way === 'ud' ? 0 : 90);
    const q = Math.round(a / 15) * 15;
    if (snapOn && Math.abs(a - q) < (q % 45 ? 2 : 4)) a = q;
    a = ((a + 540) % 360) - 180;
    setMiddle({ cx: act.piv[0], cy: act.piv[1], a: +a.toFixed(2) });
    remeasure();
  } else {
    act.moved = true;
    const { f } = act;
    if (act.k === 'move') {
      let d = [p[0] - act.p[0], p[1] - act.p[1]];
      if (act.box && act.T.length) d = snapTo(act.T, act.box, d);
      d = at(act.m, ...d);
      for (const o of act.S) put(shifted(o, { d }, act.all));
    } else if (act.k === 'r') {
      let a = (Math.atan2(p[1] - f.cy, p[0] - f.cx) - Math.atan2(act.p[1] - f.cy, act.p[0] - f.cx)) * (180 / Math.PI);
      if (snapOn) { const from = act.S.length === 1 ? act.S[0].r : 0, to = from + a, snap = Math.round(to / 45) * 45; if (Math.abs(to - snap) < 4) a = snap - from; }
      act.turn = a;
      for (const o of act.S) put(shifted(o, { a, f: [f.cx, f.cy] }, act.all));
    } else {
      const m = inv(mul([1, 0, 0, 1, f.cx, f.cy], [Math.cos((f.r * Math.PI) / 180), Math.sin((f.r * Math.PI) / 180), -Math.sin((f.r * Math.PI) / 180), Math.cos((f.r * Math.PI) / 180), 0, 0]));
      const a = at(m, ...act.p), b = at(m, ...p);
      if (act.k === 'c') {
        const k = clamp(Math.hypot(...b) / (Math.hypot(...a) || 1), 1.2 / (Math.max(f.w, f.h) || 1), 40);
        for (const o of act.S) if (o.auto) put({ id: o.id, auto: undefined });
        for (const o of act.S) put(shifted(o, { k, f: [f.cx, f.cy] }, act.all));
      } else {
        const i = act.k === 'e' ? 0 : 1, half = i ? f.h : f.w, k = clamp(Math.abs(b[i]) / (Math.abs(a[i]) || 1), 0.6 / (half || 1), 40), o = act.S[0];
        put(i ? { id: o.id, sy: o.sy * k } : { id: o.id, sx: o.sx * k });
      }
    }
    remeasure();
  }
  drawCanvas();
});
const remeasure = () => { clearTimeout(liveT); liveT = setTimeout(measureSoon, 40); };
function up(e) {
  if (!down.delete(e.pointerId)) return;
  if (act?.k === 'pinch') { if (!down.size) act = null; return; }
  const a = act;
  act = null; guides = [];
  if (!a) return;
  if (a.k === 'draw') { finishStroke(); return; }
  if (a.k === 'pen') {
    if (!a.fresh && !a.moved) {
      if (a.i === 0 && pen.length > 2) return endDots(true);
      if (a.i === pen.length - 1 && pen.length > 1) return endDots();
      pen[a.i][2] = pen[a.i][2] ? 0 : 1; // tapping one in the middle makes it a corner
    }
    return penChanged();
  }
  if (a.k === 'dotEdit') {
    const o = P.objs.find((q) => q.id === a.id);
    if (!a.moved) { o.dots[a.i][2] = o.dots[a.i][2] ? 0 : 1; o.loops = [dotsLoop(o.dots, o.loops[0].c)]; }
    return commit();
  }
  if (a.k === 'box') {
    if (marquee && Math.hypot(marquee[2] - marquee[0], marquee[3] - marquee[1]) > 8) {
      const [x0, y0, x1, y1] = marquee, L = Math.min(x0, x1), R = Math.max(x0, x1), T = Math.min(y0, y1), B = Math.max(y0, y1);
      select(P.objs.filter((o) => { const b = allBounds([o]), c = [b.cx * view.s + view.x, b.cy * view.s + view.y]; return c[0] > L && c[0] < R && c[1] > T && c[1] < B; }).map((o) => o.id), a.more);
    } else if (!a.more) { sel = []; if ((tool === 'shapes' || tool === 'text') && P.objs.length) setTool('move'); }
    marquee = null;
    if (sel.length && tool !== 'move') setTool('move');
    drawCanvas(); panel();
  } else if (a.moved) commit();
  else drawCanvas();
}
cv.addEventListener('contextmenu', (e) => e.preventDefault());
cv.addEventListener('pointerup', up);
cv.addEventListener('pointercancel', up);

const nextColor = () => INKS[P.objs.length % INKS.length];
/** Move an object's points so that its own middle is (0,0), and put that middle in x and y. */
function centred(raw, props) {
  const b = bounds(raw.map((l) => l.pts));
  const o = newObj({ color: nextColor(), smooth: 4, ...props, x: b.cx, y: b.cy, raw: raw.map((l) => ({ ...l, pts: l.pts.map(([x, y]) => [+(x - b.cx).toFixed(3), +(y - b.cy).toFixed(3)]) })) });
  resmooth(o);
  return o;
}
function finishStroke() {
  let pts = stroke;
  stroke = null;
  const b = bounds([pts]);
  if (pts.length < 3 || Math.hypot(b.w, b.h) * view.s < 14) {
    // a tap picks whatever is there
    const hit = P.objs.length && document.elementsFromPoint(pts[0][0] * view.s + view.x + cv.getBoundingClientRect().left, pts[0][1] * view.s + view.y + cv.getBoundingClientRect().top).find((q) => q.dataset?.id);
    if (hit) select([hit.dataset.id]); else sel = [];
    panel();
    return drawCanvas();
  }
  const near = Math.hypot(b.w, b.h) * 0.14;
  let c = closeStroke(pts), pat = drawing();
  if (drawPat === 'mirror' && !c.closed) {
    // measured from the mirror line: x is the distance to it, y runs along it
    const M = mul([1, 0, 0, 1, drawC.cx, drawC.cy], turnM(drawC.a)), I = inv(M), q = pts.map((p) => at(I, ...p)), A = q[0], Z = q[q.length - 1];
    if (Math.abs(A[0]) < near && Math.abs(Z[0]) < near && Math.abs(A[1] - Z[1]) > near) {
      // half a shape drawn from the line to the line: join it to its reflection
      A[0] = Z[0] = 0;
      c = { closed: true, pts: [...q, ...q.slice(1, -1).reverse().map(([x, y]) => [-x, y])].map((p) => at(M, ...p)) };
      pat = { k: 'none' };
    }
  }
  const o = centred([{ pts: c.pts, c: c.closed, open: !c.closed }], { role: c.closed ? 'solid' : 'line', pat, lw: +(MODES[P.mode].view * 0.045).toFixed(1) });
  if (!o.loops.length) return drawCanvas();
  whole = true;
  P.objs.push(o);
  sel = [o.id];
  commit();
}

// ---------- adding ready-made shapes ----------
function stamp(k, x = 0, y = 0) {
  const s = MODES[P.mode].view * (P.objs.length ? 0.24 : 0.44), b = loopsBounds(SHAPES[k][1]), f = s / Math.max(b.w, b.h);
  const o = newObj({ shape: k, sx: f, sy: f, x, y, color: nextColor(), lw: +(MODES[P.mode].view * 0.035).toFixed(1) });
  P.objs.push(o);
  sel = [o.id];
  commit();
}
$('shelf').append(...Object.entries(SHAPES).map(([k, [name, loops]]) => {
  const b = h('button', { 'data-k': k, html: `<svg viewBox="-.56 -.56 1.120 1.120"><path d="${pathD(loops)}" fill="var(--blue)" fill-rule="evenodd"/></svg>` }, name);
  let start = null, ghost = null;
  b.addEventListener('pointerdown', (e) => { start = [e.clientX, e.clientY]; if (e.pointerType === 'mouse') b.setPointerCapture(e.pointerId); });
  b.addEventListener('pointermove', (e) => {
    if (!start || e.pointerType !== 'mouse' || (!ghost && Math.hypot(e.clientX - start[0], e.clientY - start[1]) < 8)) return;
    ghost ||= document.body.appendChild(h('div', { style: 'position:fixed;width:90px;pointer-events:none;z-index:30;transform:translate(-50%,-50%);opacity:.8', html: b.querySelector('svg').outerHTML }));
    ghost.style.left = e.clientX + 'px'; ghost.style.top = e.clientY + 'px';
  });
  b.addEventListener('pointerup', (e) => {
    if (ghost) {
      ghost.remove(); ghost = null; start = null; b.dragged = true;
      const r = $('shelf').getBoundingClientRect(), c = cv.getBoundingClientRect();
      if (e.clientX > r.right && e.clientX < c.right && e.clientY > c.top && e.clientY < c.bottom) stamp(k, ...toWorld(e));
    }
    start = null;
  });
  b.addEventListener('pointercancel', () => { ghost?.remove(); ghost = start = null; });
  b.addEventListener('click', () => { if (b.dragged) return void (b.dragged = false); stamp(k); if (innerWidth <= 760) setTool('move'); });
  return b;
}));
// touch: let the shelf scroll
$('shelf').querySelectorAll('button').forEach((b) => (b.style.touchAction = 'pan-y'));

// ---------- tools ----------
const TOOLS = [['move', 'Move'], ['draw', 'Draw', 'pencil'], ['shapes', 'Shapes'], ['photo', 'Scan', 'camera'], ['trace', 'Trace'], ['text', 'Text'], ['hang', 'Hang', 'hangLoop']];
$('tools').append(...TOOLS.map(([k, name, ic]) => btn(ic || k, name, () => { if (k === 'text') return textTool(); if (k === 'trace') return traceTool(); if (step !== 'draw') setStep('draw'); if (k === 'photo') $('file').click(); else setTool(tool === k && k === 'shapes' ? 'move' : k); }, '', { 'data-k': k, title: { photo: 'Turn a photo of your drawing into shapes', trace: 'Put a photo behind and draw over it' }[k] })));
function setTool(k) {
  if (pen.length && k !== 'draw') endDots();
  tool = k;
  const was = $('shelf').hidden;
  $('shelf').hidden = k !== 'shapes' || step !== 'draw';
  if (k === 'draw' || k === 'hang' || k === 'trace') sel = [];
  if (k === 'text') sel = sel.length === 1 && isText(picked()[0]) ? sel : [];
  for (const b of $('tools').children) {
    if (b.dataset.k === 'hang') { b.hidden = !P?.p.hang; b.lastChild.textContent = P?.mode === 'earrings' ? 'Wear' : 'Hang'; }
    const on = step === 'draw' && b.dataset.k === k; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
  cv.classList.toggle('draw', k === 'draw');
  $('studio').dataset.shelf = !$('shelf').hidden;
  if (P && was !== $('shelf').hidden && view && innerWidth > 760) fitView(); else drawCanvas();
  if (P) panel();
}
$('file').addEventListener('change', async () => {
  const f = $('file').files[0];
  $('file').value = '';
  if (!f) return;
  const r = await openPhoto(f, { h, btn, slider: photoSlider, toggle: photoToggle, sheet: $('sheet'), toast });
  if (r) addTrace(r);
});
const photoSlider = (label, val, min, max, set) => { const e = slider(label, val, min, max, 1, () => {}, (v) => ''), r = e.querySelector('input'), q = r.cloneNode(true); r.replaceWith(q); q.style.setProperty('--v', ((val - min) / (max - min)) * 100 + '%'); q.addEventListener('input', () => { q.style.setProperty('--v', ((q.value - min) / (max - min)) * 100 + '%'); set(+q.value); }); return e; };
const photoToggle = (label, val, set) => { const b = h('button', { class: 'sw' + (val ? ' on' : ''), role: 'switch', 'aria-checked': String(val) }, label, h('i')); b.addEventListener('click', () => { val = !val; b.classList.toggle('on', val); b.setAttribute('aria-checked', val); set(val); }); return b; };
/** Put a traced drawing on the page as ordinary, editable shapes. */
export function addTrace(t) {
  const b = bounds([t.loop]), k = (MODES[P.mode].view * 0.62) / Math.max(b.w, b.h), f = ([x, y]) => [(x - b.cx) * k, (y - b.cy) * k];
  const grp = t.inner.length ? uid() : undefined;
  const o = centred([{ pts: t.loop.map(f), c: true }], { smooth: 2, grp });
  P.objs.push(o);
  sel = [o.id];
  if (t.inner.length) {
    const l = centred(t.inner.map((q) => ({ pts: q.map(f), c: true, fine: true })), { smooth: 1, grp, multi: true, ink: t.strokePx * k });
    P.objs.push(l);
    sel.push(l.id);
  }
  setTool('move');
  commit();
}

// ---------- settings beside the design area ----------
const each = (f) => picked().forEach(f);
function dup() {
  const ids = [], g = uid(), off = MODES[P.mode].view * 0.06;
  for (const o of picked()) { const c = structuredClone(o); c.id = uid(); if (c.grp) c.grp = g; Object.assign(c, shifted(c, { d: [off, off] })); P.objs.push(c); ids.push(c.id); }
  sel = ids;
  commit();
}
function del() { P.objs = P.objs.filter((o) => !sel.includes(o.id)); sel = []; commit(); }
function order(d) {
  const S = picked(), rest = P.objs.filter((o) => !sel.includes(o.id));
  P.objs = d > 0 ? [...rest, ...S] : [...S, ...rest];
  commit();
}
/** Make one shape out of everything picked. */
function merge(op) {
  const S = P.objs.filter((o) => sel.includes(o.id));
  let r = null;
  try { r = combine(S, op); } catch (e) { console.error(e); }
  if (!r) return toast(op === 'cut' ? 'That would cut everything away.' : "Those can't be joined.");
  if (op === 'cut') { const was = combine([S[0]], 'join'), now = r.loops.flat().length === was?.loops.flat().length; if (now) return toast('They need to overlap first.'); }
  const loops = r.loops.map((l) => exactCurve(l)).filter(Boolean), b = bounds(r.loops), at0 = P.objs.indexOf(S[0]);
  for (const l of loops) l.p = l.p.map((v, i) => +(v - (i % 2 ? b.cy : b.cx)).toFixed(4));
  const o = newObj({ x: b.cx, y: b.cy, loops, multi: true, color: S[0].color, lw: S[0].lw, made: op, from: [b.cx, b.cy], parts: structuredClone(S) });
  P.objs.splice(at0, 0, o);
  P.objs = P.objs.filter((q) => !S.includes(q));
  sel = [o.id];
  commit();
  if (op === 'join' && r.pieces > 1) toast("They're one shape now, but there are gaps between the pieces.");
}
function unmerge(o) {
  const g = o.from, k = Math.sqrt(Math.abs(o.sx * o.sy)), out = o.parts.map((c) => ({ ...c, ...shifted(c, { k, a: o.r, f: g, d: [o.x - g[0], o.y - g[1]] }), id: uid() }));
  P.objs.splice(P.objs.indexOf(o), 1, ...out);
  sel = out.map((c) => c.id);
  commit();
}
function setRole(o, r) {
  o.role = r;
  if (o.dots) o.loops = [dotsLoop(o.dots, o.loops[0].c || r !== 'line')];
  if (o.raw) { for (const l of o.raw) if (l.open) l.c = r !== 'line'; resmooth(o); }
}
function setPat(o, k) {
  whole = true;
  const b = localBox(o), w = Math.abs(b.w * o.sx), hh = Math.abs(b.h * o.sy), size = Math.max(w, hh);
  const c = hasMiddle(o.pat) ? { cx: o.pat.cx || 0, cy: o.pat.cy || 0 } : { cx: 0, cy: 0 };
  o.pat = k === 'circle' ? { k, n: 6, shrink: 0, ...c } : k === 'mirror' ? { k, way: 'lr', ...c, a: 0 } : k === 'row' ? { k, n: 3, gap: +(w * 1.05).toFixed(1), way: 'across' } : { k: 'none' };
  if (k === 'circle' && Math.hypot(o.x - c.cx, o.y - c.cy) < size * 0.3) { o.x = c.cx; o.y = c.cy - hh * 0.5; }
  if (k === 'mirror' && Math.abs(o.x - c.cx) < w * 0.15) o.x = c.cx + w * 0.45;
  if (k === 'row' && Math.abs(o.x) < 0.5) o.x = -w * 1.05;
}
function objPanel() {
  const S = picked(), o = S[0], one = S.length === 1, line = o.role === 'line' || !loopsOf(o).every((l) => l.c), box = frame(S);
  const out = [];
  const mm = (v) => (v < 10 ? v.toFixed(1) : Math.round(v));
  out.push(h('div', {}, h('h2', {}, one ? (isText(o) ? 'Words' : o.made ? 'My shape' : o.shape ? SHAPES[o.shape][0] : 'My drawing') : S[0].grp && S.every((q) => q.grp === S[0].grp) ? 'My drawing' : `${S.length} shapes`), h('p', { id: 'dim' }, `${mm(box.w * 2)} × ${mm(box.h * 2)} mm`)));
  if (one && !o.ink && !isText(o)) out.push(options('', line ? 'line' : o.role, [['solid', 'Filled', 'fill'], ['line', 'Line', 'line'], ['hole', 'Hole', 'hole']], (k) => setRole(o, k)));
  if (one && line) out.push(slider('Line width', o.lw, 0.8, Math.max(4, MODES[P.mode].view / 8), 0.1, (v) => (o.lw = v)));
  if (!one && !(o.grp && S.every((q) => q.grp === o.grp))) out.push(note('Drag any of them to move them all.'), h('div', { class: 'updn' }, btn('join', 'Stick together', () => merge('join')), btn('cutout', 'Cut out', () => merge('cut'))), note('Cut out uses the shape in front to cut the one behind it.'));
  if (one && isText(o)) out.push(...textPanel(o.id));
  if (one && o.dots) out.push(toggle('Move the dots', dotEdit === o.id, (v) => (dotEdit = v ? o.id : null)), dotEdit === o.id && note('Drag a dot to move it. Tap it to switch between a curve and a corner.'));
  const wob = S.filter((q) => q.raw);
  if (wob.length) out.push(slider('Smooth it', wob[0].smooth, 0, 10, 0.5, (v) => { for (const q of wob) { q.smooth = v; resmooth(q); } }, (v) => (v < 1 ? 'as drawn' : v > 9 ? 'super smooth' : '')));
  const t = o.pat;
  out.push(options('Repeat', t.k, [['none', 'Just one', 'one'], ['mirror', 'Mirror', 'mirror'], ['circle', 'Around', 'circle'], ['row', 'Row', 'row']], (k) => each((q) => setPat(q, k)), 4));
  if (t.k === 'circle') out.push(stepper('How many?', t.n, Array.from({ length: 23 }, (_, i) => i + 2), (v) => each((q) => (q.pat.n = v))), slider('Spiral', t.shrink || 0, 0, 80, 1, (v) => each((q) => (q.pat.shrink = v)), (v) => (v ? `${v}%` : 'off')));
  if (t.k === 'mirror') out.push(options('Mirror which way?', t.way, [['lr', 'Side to side', 'lr'], ['ud', 'Up and down', 'ud'], ['both', 'Both', 'both']], (k) => each((q) => (q.pat.way = k))));
  if (t.k === 'row') out.push(stepper('How many?', t.n, Array.from({ length: 11 }, (_, i) => i + 2), (v) => each((q) => (q.pat.n = v))), slider('Spacing', t.gap, 1, Math.max(20, localBox(o).w * Math.abs(o.sx) * 12), 0.1, (v) => each((q) => (q.pat.gap = v))), options('', t.way, [['across', 'Across', 'across'], ['down', 'Down', 'downw']], (k) => each((q) => (q.pat.way = k)), 2));
  if (hasPat(o)) out.push(options('Move and size', whole ? 'all' : 'one', [['all', 'All together'], ['one', 'Just one part']], (k) => (whole = k === 'all'), 2));
  if (hasMiddle(t)) out.push(note(t.k === 'circle' ? 'Drag the pink dot to change the middle.' : t.way === 'both' ? 'Drag the pink dot to move the mirror lines, or the yellow one to turn them.' : 'Drag the pink knob to move the mirror line, or the yellow one to turn it.'));
  if (hasMiddle(t) && (Math.hypot(t.cx || 0, t.cy || 0) > 0.01 || t.a)) out.push(btn('target', 'Back to the middle', () => { const f = [t.cx || 0, t.cy || 0], a = -(t.a || 0); each((q) => Object.assign(q, shifted(q, { a, f, d: [-f[0], -f[1]] }))); commit(); }, 'big alt'));
  out.push(h('div', { class: 'act' }, btn('copy', 'Copy', dup), btn('flip', 'Flip', () => {
    const part = onePart(S);
    each((q) => {
      q.sx = -q.sx; q.r = -q.r; q.x = 2 * box.cx - q.x;
      const p = q.pat;
      if (part || !hasPat(q)) return;
      if (p.k === 'row') p.a = p.way === 'down' ? -(p.a || 0) : 180 - (p.a || 0);
      else { p.cx = 2 * box.cx - (p.cx || 0); p.a = -(p.a || 0); if (p.k === 'circle') p.back = !p.back; }
    });
    commit();
  }), btn('front', 'Front', () => order(1)), btn('back', 'Back', () => order(-1)), btn('trash', 'Delete', del)));
  if (one && o.parts) out.push(h('button', { class: 'big alt', onclick: () => unmerge(o) }, 'Take apart'));
  if (S.some((q) => q.grp)) out.push(h('button', { class: 'big alt', onclick: () => { each((q) => delete q.grp); sel = [sel[0]]; commit(); } }, 'Take apart'));
  return out;
}
// ---------- words ----------
const isText = (o) => o.text !== undefined;
let words = null; // the words being typed: {id, keep} (keep brings them back after everything was wiped out)
let style = { font: 'round' };
async function textTool() {
  try { await loadFonts(); } catch { return toast('The fonts could not be loaded. Check the internet and try again.'); }
  if (!P) return;
  if (step === 'draw') setTool('text');
  else {
    if (step === 'print') setStep('make');
    tab = 'text'; region = null; outline();
    panel();
  }
  if (innerWidth > 760) $('txt')?.focus();
}
/** Letters start out filling a good part of what is already there, and shrink to fit while typing. */
function fitWords(o) {
  if (!o.auto) return;
  const b = bounds(textLoops(o).map((l) => flatten(l, [1, 0, 0, 1, 0, 0], 0.05)));
  if (b.w > 0) o.sx = o.sy = Math.min(o.auto[0] / b.w, o.auto[1] / b.h);
}
function typeWords(id, value) {
  const text = cleanText(value);
  let o = P.objs.find((q) => q.id === (words?.id ?? id));
  if (!text.trim()) {
    if (o) { words = { id: o.id, keep: structuredClone(o) }; P.objs = P.objs.filter((q) => q !== o); sel = []; }
    return;
  }
  if (!o) {
    if (words?.keep) o = words.keep;
    else {
      const rest = P.objs.filter((q) => q.role !== 'hole'), b = rest.length ? allBounds(rest) : null, v = MODES[P.mode].view;
      o = newObj({ text, font: style.font, bend: 0, gap: 0, fat: 0, color: nextColor(), auto: b ? [b.w * 0.72, b.h * 0.4] : [v * 0.62, v * 0.3], x: b ? b.cx : 0, y: b ? b.cy : 0 });
      // on their own, the letters need something behind them to stay in one piece
      if (!b && P.mode !== 'cutter') o.rim = +(v * 0.035).toFixed(1);
    }
    P.objs.push(o);
    words = { id: o.id };
  }
  o.text = text;
  fitWords(o);
  if (step === 'draw') sel = [o.id];
}
const wordLook = (o) => (o.role === 'hole' ? 'cut' : (P.relief[o.id]?.d ?? 0) < 0 ? 'in' : 'up');
function setLook(o, k, d) {
  o.role = k === 'cut' ? 'hole' : 'solid';
  for (const q of Object.keys(P.relief)) if (q === o.id || q.startsWith(o.id + '#')) delete P.relief[q];
  if (k === 'in') P.relief[o.id] = { d: -(d ?? 0.8), top: 'flat' };
  if (k === 'up' && d) P.relief[o.id] = { d, top: 'flat' };
}
const wordHigh = () => (P.mode === 'ring' ? { flat: P.p.topH, wrap: P.p.wrapH + 0.5 }[P.p.top] || P.p.crown + 0.5 : P.p.how === 'spin' ? P.p.h / 2 : P.p.h);
/** Everything for one piece of text. Works for new words (no id yet) and on both the drawing and the 3D side. */
function textPanel(id) {
  words = { id: id ?? null, keep: words?.id === id ? words?.keep : undefined };
  if (!id) words = { id: null };
  const now = () => P.objs.find((o) => o.id === words?.id), o = now(), out = [];
  const change = (f) => { const q = now(); if (q) { f(q); fitWords(q); } };
  const box = h('textarea', { id: 'txt', rows: Math.min(3, (o?.text.split('\n').length || 1) + 1), maxlength: 60, placeholder: 'Type here', 'aria-label': 'Your words', autocomplete: 'off', spellcheck: 'false' });
  box.value = o?.text || '';
  box.addEventListener('input', () => { typeWords(id, box.value); live(); });
  box.addEventListener('change', () => { commit(true); setTimeout(() => { if (P && document.activeElement !== $('txt') && box.isConnected) panel(); }, 250); });
  out.push(h('div', { class: 'f' }, box, h('div', { class: 'pics' }, Object.entries(PICS).map(([c, k]) => h('button', { 'aria-label': `Add a ${SHAPES[k][0].toLowerCase()}`, html: `<svg viewBox="-.6 -.6 1.200 1.200"><path d="${pathD(SHAPES[k][1])}" fill="currentColor" fill-rule="evenodd"/></svg>`, onclick: () => { box.setRangeText(c, box.selectionStart, box.selectionEnd, 'end'); typeWords(id, box.value); commit(true); if (!id && step === 'draw') panel(); } })))));
  const font = o?.font || style.font;
  out.push(h('div', { class: 'f' }, h('div', { class: 'opts fonts', role: 'group', 'aria-label': 'Letters' }, Object.entries(FONTS).map(([k, f]) => {
    const L = textLoops({ text: 'Abc', font: k }), b = bounds(L.map((l) => flatten(l, [1, 0, 0, 1, 0, 0], 0.1)));
    return h('button', { class: k === font ? 'on' : '', 'aria-pressed': String(k === font), html: `<svg viewBox="${b.x0} ${b.y0} ${b.w} ${b.h}"><path d="${pathD(L)}" fill="currentColor"/></svg>`, onclick: () => { style.font = k; change((q) => (q.font = k)); commit(); } }, h('span', {}, f.name));
  }))));
  if (!o) return out;
  if (P.mode === 'cutter') out.push(note('Words are pressed into the dough. The cutter is made back to front so they read the right way on the cookie.'));
  else if (!(P.mode === 'ring' && ['repeat', 'pattern'].includes(P.p.top))) {
    const look = wordLook(o), H = wordHigh();
    out.push(options('How do they look?', look, [['up', 'Stick out', 'raise'], ['in', 'Sink in', 'sunk'], ['cut', 'Cut through', 'thru']], (k) => setLook(o, k)));
    if (look === 'cut') out.push(note('Thin bars hold the middles of letters like O and A in place.'));
    else if (step === 'make') out.push(look === 'up' ? slider('How far out?', P.relief[o.id]?.d ?? 0.8, 0.3, 4, 0.1, (v) => change((q) => setLook(q, 'up', v))) : slider('How deep?', Math.min(-P.relief[o.id].d, Math.max(0.4, H - 0.5)), 0.3, Math.max(0.6, H - 0.4), 0.1, (v) => change((q) => setLook(q, 'in', v))));
  } else out.push(note('The words go round the band. Choose how they look under Top.'));
  if (step === 'make') out.push(slider('Letter size', o.sx * 20 * FONTS[o.font].cap / 1000, 2, Math.max(12, MODES[P.mode].view * 0.6), 0.1, (v) => change((q) => { delete q.auto; const k = (v / (20 * FONTS[q.font].cap / 1000)) / q.sx; q.sx *= k; q.sy *= k; })));
  out.push(slider('Bend', o.bend, -100, 100, 2, (v) => change((q) => (q.bend = Math.abs(v) < 5 ? 0 : v)), (v) => (Math.abs(v) < 5 ? 'straight' : v > 0 ? 'over' : 'under')));
  out.push(slider('Letter spacing', o.gap, -10, 60, 1, (v) => change((q) => (q.gap = v)), (v) => (v ? `${v > 0 ? '+' : ''}${v}` : 'normal')));
  out.push(slider('Chunkier letters', o.fat || 0, 0, 1.5, 0.1, (v) => change((q) => (q.fat = v)), (v) => (v ? `+${v.toFixed(1)} mm` : 'off')));
  if (P.mode !== 'cutter') out.push(toggle('Border behind the words', !!o.rim, (v) => (o.rim = v ? +(MODES[P.mode].view * 0.035).toFixed(1) : 0)), o.rim && slider('Border width', o.rim, 0.5, MODES[P.mode].view * 0.12, 0.1, (v) => change((q) => (q.rim = v))));
  return out;
}
/** Words on the 3D side. */
function textMake() {
  const T = P.objs.filter(isText), o = T.find((q) => q.id === words?.id) || (words?.fresh ? null : T[T.length - 1]);
  const flatHow = P.mode === 'ring' || P.mode === 'cutter' || P.p.how === 'flat' || (P.p.how === 'spin' && P.p.spinHow === 'cross');
  const out = [h('div', { class: 'head' }, h('h2', {}, 'Words'), h('button', { class: 'done', onclick: () => { tab = ''; words = null; panel(); hangHandles(); } }, 'Done'))];
  if (T.length > 1) out.push(options('', o?.id, T.map((q) => [q.id, q.text.replace(/\n/g, ' ').slice(0, 12)]), (k) => { words = { id: k }; }, 2));
  if (!flatHow) out.push(note('Words show when the shape is raised or crossed. This shape is spun, twisted or coiled.'));
  const fresh = !o;
  out.push(...textPanel(o?.id));
  if (fresh) words.fresh = true;
  if (o) out.push(moveSpot(o) && note('Drag the yellow arrows on the 3D shape to move the words.'),
    h('div', { class: 'updn' }, btn('plus', 'More words', () => { words = { fresh: true }; panel(); hangHandles(); $('txt')?.focus(); }, ''), btn('trash', 'Delete', () => { P.objs = P.objs.filter((q) => q.id !== o.id); words = null; commit(); }, '')));
  return out;
}
const HANGS = [['loop', 'Loop', 'hangLoop'], ['hole', 'Hole', 'hangHole'], ['two', 'Bracelet', 'hangTwo'], ['none', 'Nothing', 'none']];
function hangPicker() {
  const q = P.p, list = P.mode === 'pendant' ? HANGS : HANGS.filter((k) => k[0] !== 'two');
  const out = [];
  if (P.mode === 'earrings') out.push(options('What kind?', q.kind, [['dangle', 'Danglers', 'dangle'], ['stud', 'Studs', 'stud']], (k) => (q.kind = k), 2));
  if (P.mode === 'earrings' && q.kind === 'stud') out.push(note('There is a round seat on the back for gluing on a metal post.'));
  else if (q.how === 'flat') {
    out.push(options('How does it hang?', q.hang.k, list, (k) => (q.hang.k = k), list.length));
    if (q.hang.k !== 'none') out.push(note(step === 'draw' ? 'Drag the white circle to choose the spot.' : 'Drag the yellow ring on the 3D shape to choose the spot.'));
    if (q.hang.at && Object.keys(q.hang.at).some((k) => k.startsWith(q.hang.k))) out.push(h('button', { class: 'big alt', onclick: () => { delete q.hang.at; commit(); } }, 'Make it hang straight'));
  } else out.push(options('Loop on top?', q.hang.k === 'none' ? 'none' : 'loop', [['loop', 'Loop', 'hangLoop'], ['none', 'Nothing', 'none']], (k) => (q.hang.k = k), 2));
  if (P.mode === 'earrings' && !P.objs.some(isText)) out.push(toggle('Mirror the second one', q.mirror, (v) => (q.mirror = v)));
  return out;
}
const sizes = Array.from({ length: 25 }, (_, i) => 1 + i / 2);
function ringSize() {
  const q = P.p, keep = () => store.set('ring', { size: q.size, fit: q.fit });
  return [stepper('Ring size', q.size, sizes, (v) => { q.size = v; keep(); }, (v) => String(v).replace('.5', '½')), note(`US size, ${ringDiameter(q.size).toFixed(1)} mm across the inside. It is remembered for every ring.`),
    options('Fit', q.fit, [['snug', 'Snug'], ['regular', 'Just right'], ['loose', 'Roomy']], (v) => { q.fit = v; keep(); })];
}
/** Make the whole design bigger or smaller. */
function sizeAll(to) {
  const b = allBounds(P.objs), k = to / Math.max(b.w, b.h);
  for (const o of P.objs) { if (o.rim) o.rim *= k; if (o.fat) o.fat *= k; delete o.auto; o.x *= k; o.y *= k; o.sx *= k; o.sy *= k; if (o.pat.gap) o.pat.gap *= k; if (o.pat.cx) o.pat.cx *= k; if (o.pat.cy) o.pat.cy *= k; }
  if (P.ref) for (const q of ['x', 'y', 'w', 'h']) P.ref[q] *= k;
  if (P.p.hang?.at) for (const v of Object.values(P.p.hang.at)) { v[0] *= k; v[1] *= k; }
}
/** Cookie cutters: does the edge of a shape in front of another one press a line? Designs from before this choice have it on. */
const overlapSwitch = () => toggle('Lines where shapes overlap', P.p.overlap !== false, (v) => (P.p.overlap = v));
const maxCookie = () => 170 - 2 * P.p.rimWidth;
function wholeSize() {
  if (!P.objs.length) return [];
  const now = allBounds(P.objs), big = Math.max(now.w, now.h) || 1, cut = P.mode === 'cutter', inch = cut && P.p.unit === 'in';
  const [lo, hiV] = { ring: [5, 26], pendant: [12, 90], earrings: [6, 60], keychain: [20, 110], cutter: [25, maxCookie()] }[P.mode];
  const out = [slider(cut ? 'Cookie size' : 'How big?', clamp(big, lo, hiV), lo, hiV, inch ? 25.4 / 8 : 0.5, sizeAll, (v) => (inch ? `${+(v / 25.4).toFixed(2)} in` : `${+v.toFixed(1)} mm`))];
  if (cut) out.push(options('', P.p.unit, [['in', 'Inches'], ['mm', 'Millimetres']], (k) => (P.p.unit = k), 2));
  return out;
}
function drawPanel() {
  if (tool === 'trace') return tracePanel();
  if (tool === 'text' && !sel.length && FONTS) return [h('h2', {}, 'Words'), ...textPanel()];
  if (tool === 'hang') return [h('h2', {}, P.mode === 'earrings' ? 'Wear' : 'Hang'), ...hangPicker()];
  if (tool === 'draw' && !sel.length) return [h('h2', {}, 'Draw'),
    options('', drawKind, [['free', 'By hand', 'pencil'], ['dots', 'Dot to dot', 'dots']], (k) => { if (pen.length) endDots(); drawKind = k; }, 2),
    note(drawKind === 'dots' ? 'Tap to place dots and a smooth curve runs through them. Tap a dot in the middle to make it a corner.' : 'End where you began to make a filled shape. Stop anywhere else to make a line.'),
    pen.length > 1 && h('div', { class: 'updn' }, btn('line', 'Finish line', () => endDots()), pen.length > 2 && btn('fill', 'Close shape', () => endDots(true))),
    options('While I draw', drawPat, [['none', 'Just draw', 'pencil'], ['mirror', 'Mirror', 'mirror'], ['circle', 'Around', 'circle']], (k) => (drawPat = k)),
    drawPat !== 'none' && note(drawPat === 'mirror' ? 'Drag the pink knob to move the mirror line, or the yellow one to turn it.' : 'Drag the pink knob to choose a different middle.'),
    drawPat !== 'none' && (drawC.cx || drawC.cy || drawC.a) && btn('target', 'Back to the middle', () => { drawC = page(); refresh(); }, 'big alt')];
  if (sel.length) return objPanel();
  const out = [h('h2', {}, MODES[P.mode].name)];
  if (P.mode === 'ring') out.push(...ringSize());
  if (P.p.hang) out.push(...hangPicker());
  if (P.mode === 'cutter') out.push(note('The outside edge cuts the cookie. Lines and shapes inside it press a pattern into the dough. Holes cut right through.'));
  if (P.mode === 'cutter' && P.objs.length) out.push(overlapSwitch());
  if (P.mode !== 'ring') out.push(...wholeSize());
  if (P.objs.length > 1) out.push(note('To pick up several shapes, start on an empty spot and drag a box round them.'));
  if (P.objs.length || P.mode === 'ring') out.push(btn('cube', 'Make it 3D', () => setStep('make'), 'big'));
  return out;
}

// ---------- settings in 3D ----------
const TOPS = [['flat', 'Flat'], ['gem', 'Gem'], ['princess', 'Princess'], ['wrap', 'Wrap'], ['repeat', 'All round'], ['pattern', 'Band pattern']].map(([k, n]) => [k, n, `<img src="img/top-${k}.webp" alt="">`]);
const BANDS = [['flat', 'Smooth'], ['round', 'Round'], ['rope', 'Rope'], ['wave', 'Wavy'], ['cross', 'Criss-cross']].map(([k, n]) => [k, n, `<img src="img/band-${k}.webp" alt="">`]);
const canPush = () => (P.mode === 'ring' ? P.objs.length && ['flat', 'gem', 'princess', 'wrap'].includes(P.p.top) : P.mode !== 'cutter' && P.p.how === 'flat');
function tabsFor() {
  if (P.mode === 'ring') return [['top', 'Top'], ['band', 'Band'], ...(canPush() ? [['push', 'Push & pull']] : []), ['size', 'Size']];
  if (P.mode === 'cutter') return [['cut', 'Cutter'], ['lines', 'Lines'], ['walls', 'Walls']];
  return [['shape', '3D'], ...(canPush() ? [['push', 'Push & pull']] : []), ['hang', P.mode === 'earrings' ? 'Wear' : 'Hang'], ['size', 'Size']];
}
function makePanel() {
  if (tab === 'text') return textMake();
  const q = P.p, tabs = tabsFor();
  if (!tabs.some((t) => t[0] === tab)) tab = tabs[0][0];
  const out = [h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([k, n]) => h('button', { role: 'tab', 'aria-selected': String(k === tab), class: k === tab ? 'on' : '', onclick: () => { tab = k; region = null; outline(); hangHandles(); panel(); } }, n)))];
  const deg = (v) => `${Math.round(v)}°`, edge = (v) => (v ? `${v.toFixed(1)} mm` : 'sharp');
  const spinKind = () => options('', q.spinHow, [['full', 'All the way round', 'spin'], ['cross', 'Crossed shapes', 'cross']], (k) => (q.spinHow = k), 2);
  if (tab === 'shape') {
    out.push(options('Turn it 3D', q.how, [['flat', 'Raise', 'raise'], ['spin', 'Spin', 'spin'], ['twist', 'Twist', 'twist'], ['coil', 'Coil', 'coil']], (k) => { q.how = k; view3.pose = ''; }, 4));
    if (q.how === 'flat') {
      out.push(options('Front', q.puffy ? 'puffy' : 'flat', [['flat', 'Flat', 'flat'], ['puffy', 'Puffy', 'dome']], (k) => { q.puffy = k === 'puffy'; if (q.puffy && q.h < 4) q.h = 4; }, 2), slider(q.puffy ? 'How puffy?' : 'Thickness', q.h, 1.2, 12, 0.2, (v) => (q.h = v)));
      if (!q.puffy) out.push(slider('Round front edges', q.rf, 0, 3, 0.1, (v) => (q.rf = v), edge), toggle('Round the back edges too', q.rb > 0, (v) => (q.rb = v ? 0.5 : 0)));
    } else if (q.how === 'spin' && q.spinHow === 'cross') {
      const c = built?.info?.cross, most = c?.most || 12, thin = c && c.t < q.h - 0.05;
      out.push(spinKind(), stepper('How many?', Math.min(q.crossN, most), Array.from({ length: most - 1 }, (_, i) => i + 2), (v) => (q.crossN = v)), slider('Thickness', q.h, 1.2, 12, 0.2, (v) => (q.h = v)), slider('Round edges', q.rf, 0, 3, 0.1, (v) => (q.rf = v), edge),
        note(thin ? `Each one is ${c.t.toFixed(1)} mm thick here, so the middle doesn't fill up.` : 'Your flat shape stands up and is repeated around its middle.'));
    } else if (q.how === 'spin') out.push(spinKind(), note('Your shape is spun around the up-and-down middle line. Draw half an outline beside it: half a circle makes a ball.'), slider('Round corners', q.rf, 0, 3, 0.1, (v) => (q.rf = v), edge), toggle('Hole down the middle', q.bore, (v) => (q.bore = v)), q.bore && slider('Hole size', q.boreD, 1.2, 6, 0.2, (v) => (q.boreD = v)));
    else if (q.how === 'twist') out.push(slider('How tall?', q.th, 5, 60, 1, (v) => (q.th = v)), slider('Twist', q.turn, -540, 540, 10, (v) => (q.turn = v), deg), slider('Get thinner', q.taper, 0, 85, 1, (v) => (q.taper = v), (v) => (v ? `${v}%` : 'no')), slider('Round edges', q.rf, 0, 1.5, 0.1, (v) => (q.rf = v), edge));
    else out.push(options('Wire shape', q.wireShape, [['round', 'Round', 'fill'], ['mine', 'My shape', 'shapes']], (k) => { q.wireShape = k; if (k === 'mine') q.gap = Math.max(q.gap, 1); }, 2), stepper('Turns', q.turns, Array.from({ length: 23 }, (_, i) => 1 + i / 2), (v) => (q.turns = v), (v) => String(v).replace('.5', '½')), slider('Wire thickness', q.wire, 1.4, 8, 0.1, (v) => (q.wire = v)), slider('Gap', q.gap, 0, 8, 0.1, (v) => (q.gap = v)), slider('Width', q.coilD, 5, 45, 0.5, (v) => (q.coilD = Math.max(v, q.wire * 2.2))), slider('Get narrower', q.cone, 0, 90, 1, (v) => (q.cone = v), (v) => (v ? `${v}%` : 'no')));
  } else if (tab === 'hang') out.push(...hangPicker());
  else if (tab === 'size') out.push(...(P.mode === 'ring' ? ringSize() : []), ...(P.mode === 'ring' && ['repeat', 'pattern'].includes(q.top) ? [] : wholeSize()));
  else if (tab === 'top') {
    if (!P.objs.length) out.push(note('Draw something to put on top, or keep it a plain band.'), h('button', { class: 'big', onclick: () => setStep('draw') }, 'Draw a top'));
    else {
      out.push(options('', q.top, TOPS, (k) => (q.top = k)));
      const halo = () => [toggle('Halo rim', q.halo, (v) => (q.halo = v)), ...(q.halo ? [slider('Rim width', q.haloW, 0.8, 3, 0.1, (v) => (q.haloW = v)), slider('Rim height', q.haloH, 0.2, 2.5, 0.1, (v) => (q.haloH = v))] : [])];
      const puff = () => options('Front', q.puffy ? 'p' : 'f', [['f', 'Flat', 'flat'], ['p', 'Puffy', 'dome']], (k) => (q.puffy = k === 'p'), 2);
      if (q.top === 'flat') out.push(puff(), slider('Thickness', q.topH, 1.2, 7, 0.1, (v) => (q.topH = v)), !q.puffy && slider('Round edges', q.rf, 0, 2, 0.1, (v) => (q.rf = v), edge), ...halo());
      if (q.top === 'gem' || q.top === 'princess') out.push(slider('How tall?', q.gemH, 1.5, 7, 0.1, (v) => (q.gemH = v)), slider('Sloped edge', q.crown, 0.4, 3, 0.1, (v) => (q.crown = v)), ...halo());
      if (q.top === 'wrap') out.push(puff(), slider('Thickness', q.wrapH, 0.8, 4, 0.1, (v) => (q.wrapH = v)), ...halo());
      if (q.top === 'pattern') out.push(options('', q.patHow, [['raised', 'Sticks out'], ['engrave', 'Sinks in'], ['cut', 'Cut through']], (k) => (q.patHow = k)));
      if (q.top === 'repeat' || q.top === 'pattern') {
        const most = built?.info?.most || 12, n = built?.info?.n || most;
        out.push(slider('Size of each', q.repSize, 2, q.top === 'pattern' ? 10 : 9, 0.1, (v) => (q.repSize = v)), stepper('How many?', Math.min(n, most), Array.from({ length: most }, (_, i) => i + 1), (v) => (q.repN = v === most ? 0 : v)));
        if (q.top === 'repeat' || q.patHow === 'raised') out.push(puff(), slider('How far out?', q.repH, 0.5, 3, 0.1, (v) => (q.repH = v)));
      }
    }
    out.push(btn('hand', 'Try it on', tryOn, 'big alt'));
  } else if (tab === 'band') out.push(options('', q.band, BANDS, (k) => (q.band = k)), slider('Width', q.bandW, 2, 12, 0.1, (v) => (q.bandW = v)), slider('Thickness', q.bandT, 1.2, 4, 0.1, (v) => (q.bandT = v)),
    P.objs.length && ['repeat', 'pattern'].includes(q.top) && !['flat', 'round'].includes(q.band) && note('Shapes all round the band need a smooth or round band, so this one is shown smooth.'));
  else if (tab === 'push') out.push(...pushPanel());
  else if (tab === 'cut') out.push(...wholeSize(), slider('Cutter height', q.height, 8, 25, 0.5, (v) => (q.height = v)), slider('Pattern depth', q.creaseDrop, 1, 8, 0.5, (v) => (q.creaseDrop = v), (v) => `${v} mm below the edge`), note(built?.info?.bridges ? `${built.info.bridges} ${built.info.bridges > 1 ? 'bridges hold' : 'bridge holds'} the inside pieces in place.` : 'Lines and shapes inside the outline press a pattern into the dough.'));
  else if (tab === 'lines') out.push(...linesPanel());
  else if (tab === 'walls') {
    const num = (label, k, lo, hiV, st) => h('label', { class: 'num' }, label, h('input', { type: 'number', id: 'n-' + k, min: lo, max: hiV, step: st, value: q[k], onchange: (e) => { const v = +e.target.value; if (v >= lo && v <= hiV) { q[k] = v; if (q.rimThick > q.height - 3) q.rimThick = q.height - 3; if (q.edge > q.base) q.base = q.edge; } else toast(`Use ${lo} to ${hiV} mm.`); commit(); } }));
    out.push(note('All in millimetres.'), h('div', {}, num('Cutting edge', 'edge', 0.4, 2, 0.1), num('Wall at the rim', 'base', 0.8, 4, 0.1), num('Rim width', 'rimWidth', 1.5, 10, 0.5), num('Rim thickness', 'rimThick', 0.6, 5, 0.1), num('Thinnest inside line', 'creaseMin', 0.6, 2.5, 0.1), num('Bridge spacing', 'bridgeEvery', 8, 60, 1), num('Bridge width', 'bridgeWidth', 1.5, 8, 0.5)), h('button', { class: 'big alt', onclick: () => { Object.assign(q, CUT); commit(); } }, 'Put them back'));
  }
  if (['shape', 'top', 'cut'].includes(tab)) out.push(btn('text', P.objs.some(isText) ? 'Change the words' : 'Add words', textTool, 'big alt'));
  out.push(btn('save', 'Print it', () => setStep('print'), 'big'));
  return out;
}
const inkFor = (d) => (d > 0.05 ? `hsl(44 100% ${clamp(78 - d * 9, 45, 78)}%)` : d < -0.05 ? `hsl(224 80% ${clamp(86 + d * 11, 45, 86)}%)` : '#eceae2');
function pushPanel() {
  const L = built?.regions || [];
  if (!L.length) return [note('Building')];
  const b = bounds(L.flatMap((r) => r.polys)), m = Math.max(b.w, b.h) * 0.06;
  const on = (r) => region && (scope === 'group' ? r.group === region.group : r.key === region.key);
  const map = `<svg id="map" viewBox="${b.x0 - m} ${-b.y1 - m} ${b.w + 2 * m} ${b.h + 2 * m}" role="group" aria-label="Parts of the design">${[...L].sort((p, q) => on(p) - on(q)).map((r) => `<path class="${on(r) ? 'on' : ''}" data-r="${r.key}" fill-rule="evenodd" fill="${inkFor(r.d)}" d="${r.polys.map((l) => 'M' + l.map(([x, y]) => `${x.toFixed(2)} ${(-y).toFixed(2)}`).join('L') + 'Z').join('')}"/>`).join('')}</svg>`;
  const box = h('div', { html: map });
  box.addEventListener('click', (e) => { const k = e.target.dataset?.r; if (k) pickRegion(k); });
  const out = [box];
  if (!region) return [note('Tap a part, here or on the 3D shape. Then pull it up or push it in.'), ...out];
  const r = L.find((q) => q.key === region.key);
  if (!r) return out;
  const many = L.filter((q) => q.group === r.group).length;
  if (many > 1) out.push(options('', scope, [['group', `All ${many} alike`], ['one', 'Just this one']], (k) => (scope = k), 2));
  out.push(h('div', { class: 'updn' }, btn('up', 'Pull up', () => { setRegion(r.d + 0.6); commit(); }), btn('down', 'Push in', () => { setRegion(r.d - 0.6); commit(); })));
  const H = P.mode === 'ring' ? P.p.topH : P.p.h;
  out.push(slider('Height', r.d, -Math.ceil(H), 8, 0.1, (v) => setRegion(v), (v) => (v <= -H + 0.35 ? 'right through' : v > 0.05 ? `up ${v.toFixed(1)} mm` : v < -0.05 ? `in ${(-v).toFixed(1)} mm` : 'level')));
  out.push(options('', r.top, [['flat', 'Straight', 'flat'], ['dome', 'Dome', 'dome']], (k) => { setRegion(r.d, k); }, 2));
  return out;
}
/** Cookie cutters: every inside line on a little map, to turn off and on one by one. */
function linesPanel() {
  const L = built?.info?.lines, out = [overlapSwitch()];
  if (!L) return [...out, note(built?.empty ? 'Draw something first.' : 'Building')];
  if (!L.length) return [...out, note('There are no inside lines yet.')];
  const b = bounds(built.info.shape), m = Math.max(b.w, b.h) * 0.06, flip = built.info.flipped ? -1 : 1;
  const d = (polys) => polys.map((l) => 'M' + l.map(([x, y]) => `${(flip * x).toFixed(2)} ${(-y).toFixed(2)}`).join('L') + 'Z').join('');
  const gone = L.filter((l) => l.off.length).length;
  const box = h('div', { html: `<svg id="map" class="lines" viewBox="${(flip < 0 ? -b.x1 : b.x0) - m} ${-b.y1 - m} ${b.w + 2 * m} ${b.h + 2 * m}" role="group" aria-label="Inside lines"><path class="cookie" fill-rule="evenodd" d="${d(built.info.shape)}"/>${L.map((l, i) => `<path class="${l.off.length ? 'no' : ''}" fill-rule="evenodd" d="${d(l.polys)}"/><path class="hit" data-l="${i}" tabindex="0" role="switch" aria-checked="${!l.off.length}" aria-label="Line ${i + 1}" d="${d(l.polys)}"/>`).join('')}</svg>` });
  const flick = (e) => { const i = e.target.dataset?.l; if (i !== undefined) { flickLine(L[i]); return true; } };
  box.addEventListener('click', flick);
  box.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && flick(e)) e.preventDefault(); });
  out.push(note('Tap a line to turn it off, here or on the 3D shape. Tap it again to bring it back.'), box);
  if (gone) out.push(h('button', { class: 'big alt', onclick: () => { delete P.p.linesOff; for (const l of L) l.off = []; outline(); commit(); } }, gone > 1 ? `Bring back all ${gone} lines` : 'Bring the line back'));
  return out;
}
function flickLine(l) {
  const all = P.p.linesOff || [], was = l.off.map(String);
  P.p.linesOff = was.length ? all.filter((k) => !was.includes(String(k))) : [...all, l.mark];
  l.off = was.length ? [] : [l.mark];
  if (!P.p.linesOff.length) delete P.p.linesOff;
  outline(); commit();
}
/** The inside line nearest to where the 3D shape was tapped, if one is close. */
function lineAt(e) {
  const i = built?.info, p = i?.lines && view3.onPlane(e, P.p.height - P.p.creaseDrop);
  if (!p) return null;
  const x = i.flipped ? -p[0] : p[0], y = p[1];
  let best = Math.max(3, view3.R * 0.05), hit = null;
  for (const l of i.lines) {
    if (inPoly(l.polys, x, y)) return l;
    for (const q of l.polys) q.forEach((a, j) => {
      const b = q[(j + 1) % q.length], dx = b[0] - a[0], dy = b[1] - a[1], u = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1), r = Math.hypot(a[0] + u * dx - x, a[1] + u * dy - y);
      if (r < best) (best = r), (hit = l);
    });
  }
  return hit;
}
function setRegion(d, top) {
  const r = built.regions.find((q) => q.key === region.key);
  if (!r) return;
  d = +clamp(d, -10, 10).toFixed(2);
  top ||= r.top;
  if (scope === 'group') { for (const k of Object.keys(P.relief)) if (k.startsWith(r.group + '#')) delete P.relief[k]; P.relief[r.group] = { d, top }; }
  else P.relief[r.key] = { d, top };
  for (const q of built.regions) if (scope === 'group' ? q.group === r.group : q.key === r.key) (q.d = d), (q.top = top);
}
function pickRegion(k) {
  region = built.regions.find((r) => r.key === k) || null;
  outline(); panel();
}

// ---------- the 3D step ----------
/** Where a point of the flat design ends up on the model, and back. */
function lift([x, y], z) {
  const i = built.info, t = (P.mode === 'ring' ? { flat: P.p.topH, gem: P.p.crown + 0.5, princess: P.p.crown + 0.5, wrap: P.p.wrapH + 0.5 }[P.p.top] : P.p.h) + z;
  if (P.mode !== 'ring') return i.pair ? [[x + i.pair.mvx, y, t]] : [[x, y, t]];
  x += i.off[0]; y += i.off[1];
  if (!i.wrap) return [[x, y, i.z + t]];
  const a = (x * i.k) / i.wrap, r = i.wrap + t;
  return [[r * Math.sin(a), y * i.k, r * Math.cos(a)]];
}
function drop([x, y, z]) {
  const i = built.info;
  if (P.mode !== 'ring') {
    if (!i.pair) return [x, y];
    if (x > 0) return [x - i.pair.mvx, y];
    return i.pair.mirror ? [-x - i.pair.mvx, y] : [x + 4 - i.pair.mvx + i.pair.w, y];
  }
  if (!i.off) return [1e9, 0];
  if (!i.wrap) return z > i.z - 0.2 ? [x - i.off[0], y - i.off[1]] : [1e9, 0];
  return Math.hypot(x, z) > i.wrap + 0.6 ? [(Math.atan2(x, z) * i.wrap) / i.k - i.off[0], y / i.k - i.off[1]] : [1e9, 0];
}
function outline() {
  if (!view3) return;
  // lines that are off show as a thin outline, so they can be found again
  if (P?.mode === 'cutter' && tab === 'lines' && step === 'make' && built?.info?.lines) return view3.outline(built.info.lines.filter((l) => l.off.length).flatMap((l) => l.polys.map((q) => q.map(([x, y]) => [built.info.flipped ? -x : x, y, P.p.height - P.p.creaseDrop]))));
  if (!region || tab !== 'push' || !built?.regions || built.empty) return view3.outline([]);
  view3.outline(built.regions.filter((r) => (scope === 'group' ? r.group === region.group : r.key === region.key)).flatMap((r) => r.polys.map((l) => l.map((p) => lift(p, r.top === 'dome' ? -0.4 * (P.p.h || 0) : Math.max(r.d, 0) + 0.05)[0]))));
}
const inPoly = (polys, x, y) => { let c = false; for (const l of polys) for (let i = 0, j = l.length - 1; i < l.length; j = i++) { const a = l[i], b = l[j]; if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
async function start3() {
  if (view3) return;
  const { View } = await import('./view.js');
  if (view3) return;
  view3 = new View($('three'));
  view3.color(P?.color || INKS[0]);
  view3.ondraw = () => P && hangHandles();
  // push and pull right on the model: tap picks a part, dragging the picked part moves it
  let from = null;
  const el = $('three');
  const under = (e) => { const p = view3.pick(e); if (!p || !built?.regions) return null; const q = drop(p); return built.regions.find((r) => inPoly(r.polys, q[0], q[1])) || null; };
  el.addEventListener('pointerdown', (e) => {
    if (tab === 'lines' && step === 'make' && P.mode === 'cutter') { from = { x: e.clientX, y: e.clientY, line: lineAt(e), moved: false }; return; }
    if (tab !== 'push' || step !== 'make' || !canPush()) return;
    const r = under(e), same = r && region && (scope === 'group' ? r.group === region.group : r.key === region.key);
    from = { x: e.clientX, y: e.clientY, r, pull: same, d: r?.d, moved: false };
    if (same) view3.ctl.enabled = false;
  }, true);
  addEventListener('pointermove', (e) => {
    if (!from) return;
    if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > 6) from.moved = true;
    if (from.pull && from.moved) { setRegion(Math.round((from.d + (from.y - e.clientY) * 0.03) * 10) / 10); rebuild(); }
  });
  addEventListener('pointerup', () => {
    if (!from) return;
    const f = from;
    from = null;
    view3.ctl.enabled = true;
    if ('line' in f) { if (f.line && !f.moved) flickLine(f.line); return; }
    if (f.pull && f.moved) commit(); else if (!f.moved) { region = f.r; outline(); panel(); }
  });
}
// drag the hole or loop right on the 3D shape
const rings = [];
const hangable = () => step === 'make' && tab !== 'push' && tab !== 'text' && P?.p.hang && P.p.how === 'flat' && built && !built.empty && !(P.mode === 'earrings' && P.p.kind === 'stud');
const hangZ = () => (P.p.puffy ? 1.5 : Math.min(P.p.h, 3));
/** From the drawing (y down) to the model and back. Side 1 is the second earring. */
const toModel = ([x, y], side, i) => [!i.pair ? x : !side ? x + i.pair.mvx : i.pair.mirror ? -x - i.pair.mvx : x - 4 + i.pair.mvx - i.pair.w, -y, hangZ()];
const toFlat = ([x, y], side, i) => [!i.pair ? x : !side ? x - i.pair.mvx : i.pair.mirror ? -x - i.pair.mvx : x + 4 - i.pair.mvx + i.pair.w, -y];
let ringAct = null, wordAct = null, wordEl = null;
/** Where the words can be dragged on the model: just under them, or null when this kind of shape hides or moves them. */
function moveSpot(o) {
  if (!built || built.empty || P.mode === 'cutter' || (P.mode === 'ring' ? !built.info.off || ['repeat', 'pattern'].includes(P.p.top) : P.p.how !== 'flat')) return null;
  const f = frame([o]);
  return [f.cx, -(f.cy + f.h * Math.abs(Math.cos((f.r * Math.PI) / 180)) + f.w * Math.abs(Math.sin((f.r * Math.PI) / 180)) + (o.rim || 0) + 1)];
}
/** The point of the flat design under the pointer. */
function flatAt(e) {
  const i = built.info;
  if (P.mode !== 'ring') { const q = view3.onPlane(e, P.p.h); return q && [q[0] - (i.pair?.mvx || 0), -q[1]]; }
  if (i.wrap) { const q = view3.pick(e), d = q && drop(q); return d && d[0] < 1e8 ? [d[0], -d[1]] : null; }
  const q = view3.onPlane(e, i.z + 1);
  return q && [q[0] - i.off[0], -(q[1] - i.off[1])];
}
function wordHandle() {
  const o = tab === 'text' && step === 'make' && view3 && P.objs.find((q) => q.id === words?.id), s = o && !words.fresh && (wordAct?.spot || moveSpot(o));
  if (!s) { if (wordEl) wordEl.hidden = true; return; }
  if (!wordEl) {
    wordEl = h('div', { class: 'hh mv', role: 'button', 'aria-label': 'Drag to move the words', html: icon('mv') });
    wordEl.addEventListener('pointerdown', (e) => {
      e.stopPropagation(); e.preventDefault();
      wordEl.setPointerCapture(e.pointerId);
      const q = P.objs.find((r) => r.id === words?.id), p = q && flatAt(e);
      if (p) wordAct = { p, S: structuredClone(q), box: frame([q]), T: lineUps([q.id]), x: e.clientX, y: e.clientY, moved: false };
    });
    wordEl.addEventListener('pointermove', (e) => {
      if (!wordAct || (!wordAct.moved && Math.hypot(e.clientX - wordAct.x, e.clientY - wordAct.y) < 4)) return;
      const p = flatAt(e), a = wordAct;
      if (!p) return;
      a.moved = true;
      const far = MODES[P.mode].view, d = snapTo(a.T, { cx: a.box.cx, cy: a.box.cy }, [clamp(p[0] - a.p[0], -far, far), clamp(p[1] - a.p[1], -far, far)], view3.R * 0.03);
      guides = [];
      put(shifted(a.S, { d }));
      hangHandles(); rebuild();
    });
    const end = () => { const a = wordAct; wordAct = null; if (a?.moved) commit(); };
    wordEl.addEventListener('pointerup', end); wordEl.addEventListener('pointercancel', end);
    $('three').append(wordEl);
  }
  wordEl.hidden = false;
  const [x, y] = view3.project(lift(s, 0)[0]);
  wordEl.style.transform = `translate(${x}px,${y + 26}px)`;
}
function hangHandles() {
  wordHandle();
  const spots = view3 && hangable() ? info.spots : [], sides = built?.info?.pair ? 2 : 1;
  while (rings.length < spots.length * sides) {
    const n = rings.length, el = h('div', { class: 'hh', role: 'button', 'aria-label': 'Drag to choose where it hangs' });
    el.addEventListener('pointerdown', (e) => {
      e.stopPropagation(); e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const s = built.info.pair ? 2 : 1, i = Math.floor(n / s), side = n % s, q = view3.onPlane(e, hangZ());
      if (!q) return;
      const p = toFlat(q, side, built.info), at0 = info.spots[i];
      ringAct = { n, i, side, info: built.info, off: [at0[0] - p[0], at0[1] - p[1]], T: lineUps([], info.spots.filter((r, j) => j !== i)), moved: false, x: e.clientX, y: e.clientY };
    });
    el.addEventListener('pointermove', (e) => {
      if (ringAct?.n !== n || (!ringAct.moved && Math.hypot(e.clientX - ringAct.x, e.clientY - ringAct.y) < 4)) return;
      const q = view3.onPlane(e, hangZ()), b = q && toFlat(q, ringAct.side, ringAct.info), far = MODES[P.mode].view;
      if (!b) return;
      ringAct.moved = true;
      const p = snapPoint(ringAct.T, [clamp(b[0] + ringAct.off[0], -far, far), clamp(b[1] + ringAct.off[1], -far, far)], view3.R * 0.02);
      guides = [];
      (P.p.hang.at ||= {})[P.p.hang.k + ringAct.i] = p;
      info.spots[ringAct.i] = p;
      hangHandles(); rebuild();
    });
    const end = () => { const a = ringAct; ringAct = null; if (a?.moved) commit(); };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    $('three').append(el);
    rings.push(el);
  }
  rings.forEach((el, n) => {
    const s = spots[Math.floor(n / sides)];
    el.hidden = !s;
    if (!s) return;
    const [x, y] = view3.project(toModel(s, n % sides, ringAct?.info || built.info));
    el.style.transform = `translate(${x}px,${y}px)`;
  });
}
let buildT = 0, building = false, again = false, took = 0;
function rebuild() {
  if (building) { again = true; return; }
  clearTimeout(buildT);
  if (took > 350) $('busy').hidden = false;
  buildT = setTimeout(async () => {
    building = true;
    try {
      await Promise.all([kernel, start3()]);
      await new Promise((r) => setTimeout(r, 0));
      if (P && step !== 'draw') {
        const t = performance.now(), first = !built, tell = (i) => [i?.most, i?.n, i?.cross?.most, i?.cross?.t].join('/'), was = tell(built?.info), names = (built?.regions || []).map((r) => r.key).join();
        const b = buildProject(P);
        took = performance.now() - t;
        built = b;
        if (b.empty) { view3.mesh.visible = false; view3.draw(); hint('Draw something first'); }
        else {
          view3.mesh.visible = true;
          view3.setMesh(b.view, P.mode !== 'ring' && P.mode !== 'cutter' && P.p.how === 'flat' ? 'flat' : 'stand');
          const want = P.mode === 'earrings' ? 2 : 1;
          hint(P.mode !== 'cutter' && b.pieces > want ? 'Some bits are loose. Move them so they touch.' : '');
        }
        outline(); hangHandles();
        const sliding = document.activeElement?.type === 'range' && document.activeElement.matches(':active');
        if (!sliding && document.activeElement?.id !== 'txt' && (first || (tab === 'push' && names !== b.regions.map((r) => r.key).join()) || was !== tell(b.info) || ['cut', 'lines'].includes(tab))) panel();
        if (step === 'print') printSheet();
        clearTimeout(rebuild.th);
        rebuild.th = setTimeout(() => { if (P && built === b && !b.empty && step !== 'draw') { P.thumb = view3.shot(220); remember(); } }, 700);
      }
    } catch (err) {
      console.error(err);
      hint("That didn't work. Press undo, or try something a little different.");
    }
    building = false;
    $('busy').hidden = true;
    if (again) { again = false; rebuild(); }
  }, 30);
}
const hint = (t) => ($('hint').textContent = t);
function measureSoon() {
  kernel.then(() => {
    if (!P) return;
    try { info = measure(P); } catch (e) { console.error(e); return; }
    if (step !== 'draw') hangHandles();
    else {
      drawCanvas();
      const d = $('dim');
      if (d && sel.length) { const f = frame(picked()), mm = (v) => (v < 10 ? v.toFixed(1) : Math.round(v)); d.textContent = `${mm(f.w * 2)} × ${mm(f.h * 2)} mm`; }
    }
  });
}
function setStep(s) {
  if (pen.length) endDots();
  step = s;
  if (P) { P.saved = true; }
  $('studio').dataset.step = s;
  for (const b of $('steps').children) { b.classList.toggle('on', b.dataset.step === s); b.setAttribute('aria-current', b.dataset.step === s ? 'step' : 'false'); }
  const flat = s === 'draw';
  $('three').hidden = $('sw').hidden = flat;
  cv.style.display = flat ? '' : 'none';
  $('zoom').hidden = !flat;
  hint('');
  setTool(flat ? tool : 'move');
  if (flat) { built = null; drawCanvas(); } else rebuild();
  panel();
  hangHandles();
}
function panel() {
  if (!P) return;
  const el = $('panel'), y = el.scrollTop;
  el.replaceChildren(...(step === 'draw' ? drawPanel() : step === 'make' ? makePanel() : printPanel()).flat().filter(Boolean));
  el.scrollTop = y;
}
$('sw').append(...FILAMENT.map((c) => h('button', { style: `--c:${c}`, 'aria-label': `Colour ${c}`, onclick: () => { P.color = c; swatch(); view3?.color(c); remember(); commit(true); } })));
const swatch = () => [...$('sw').children].forEach((b, i) => b.classList.toggle('on', FILAMENT[i] === P?.color));

// ---------- printing ----------
const fileName = () => (P.name.trim().replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '') || 'design') + '.stl';
function printPanel() {
  if (!built || built.empty) return [h('h2', {}, 'Print'), note(built?.empty ? 'There is nothing to print yet. Draw something first.' : 'Building')];
  const s = built.size.map((v) => Math.round(v)), out = [h('h2', {}, P.name), note(`${s[0]} × ${s[1]} mm on the printer, ${s[2]} mm tall.`)];
  if (Math.max(s[0], s[1], s[2]) > 180) out.push(note('This is bigger than the printer. Make it smaller first.'));
  out.push(btn('save', 'Save the print file', saveFile, 'big'), note('Open the file in Bambu Studio, choose your colour and press print.'));
  if (P.mode === 'ring' || (P.p.how && P.p.how !== 'flat')) out.push(note('Parts of this shape hang in the air. Turn on supports in Bambu Studio before printing.'));
  if (P.mode === 'earrings') out.push(note(P.p.kind === 'stud' ? 'Glue a metal post into the round seat on the back of each one.' : 'Add a metal earring hook to each one.'));
  if (P.mode === 'pendant') out.push(note(P.p.hang.k === 'two' ? 'Thread a cord or a small metal ring through each hole.' : 'Add a small metal ring, then a chain or cord.'));
  if (P.mode === 'cutter') out.push(note('It prints with the flat rim down. Wash it before you bake.'));
  if (P.mode === 'ring') out.push(btn('hand', 'Try it on', tryOn, 'big alt'));
  return out;
}
const printSheet = () => panel();
function saveFile() {
  const data = new Blob([toSTL(built.print, P.name)], { type: 'model/stl' }), filename = fileName();
  const a = h('a', { href: URL.createObjectURL(data), download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  toast(`${filename} is saved. Look in Downloads.`);
}
async function tryOn() {
  if (!built || built.empty) return;
  const { openTryOn } = await import('./tryon.js');
  openTryOn({ h, btn, icon, sheet: $('sheet'), mesh: built.view, ri: built.info.ri, color: P.color, toast,
    size: P.objs.length && !['repeat', 'pattern'].includes(P.p.top) && { min: 5, max: 26, value: clamp(Math.max(allBounds(P.objs).w, allBounds(P.objs).h), 5, 26), set: (v) => { sizeAll(v); info = measure(P); built = buildProject(P); commit(); return built.view; } } });
}

// ---------- buttons and keys ----------
for (const [id, ic] of [['bHome', 'home'], ['bUndo', 'undo'], ['bRedo', 'redo'], ['zIn', 'plus'], ['zOut', 'minus'], ['zFit', 'fit']]) $(id).innerHTML = icon(ic);
$('bEye').onclick = () => { P.ref.hide = !P.ref.hide; commit(); };
const showSnap = () => { $('bSnap').classList.toggle('on', snapOn); $('bSnap').setAttribute('aria-checked', snapOn); $('bSnap').innerHTML = `${icon('magnet')}<span>${snapOn ? 'Snap on' : 'Snap off'}</span>`; };
showSnap();
$('bSnap').onclick = () => { snapOn = !snapOn; store.set('snap', snapOn); showSnap(); };
$('bHome').onclick = home;
$('bUndo').onclick = () => go(-1);
$('bRedo').onclick = () => go(1);
$('zIn').onclick = () => zoomBy(1.3);
$('zOut').onclick = () => zoomBy(1 / 1.3);
$('zFit').onclick = fitView;
for (const b of $('steps').children) b.onclick = () => { if (b.dataset.step !== 'draw' && !P.objs.length && P.mode !== 'ring') return toast('Draw something first'); setStep(b.dataset.step); swatch(); };
$('name').addEventListener('change', () => { P.name = $('name').value.trim() || P.name; $('name').value = P.name; commit(); });
$('name').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
addEventListener('keydown', (e) => {
  if (!P || !$('sheet').hidden || /^(text|number|textarea)$/.test(e.target.type)) return;
  const k = e.key.toLowerCase(), c = e.ctrlKey || e.metaKey;
  if (c && k === 'z') { e.preventDefault(); go(e.shiftKey ? 1 : -1); }
  else if (c && k === 'y') { e.preventDefault(); go(1); }
  else if (step !== 'draw') return;
  else if (pen.length && k === 'enter') { e.preventDefault(); endDots(); }
  else if (pen.length && (k === 'backspace' || k === 'delete')) { e.preventDefault(); go(-1); }
  else if (pen.length && k === 'escape') { pen = []; penChanged(); }
  else if (c && k === 'd') { e.preventDefault(); if (sel.length) dup(); }
  else if (c && k === 'a') { e.preventDefault(); sel = P.objs.map((o) => o.id); drawCanvas(); panel(); }
  else if ((k === 'delete' || k === 'backspace') && sel.length) { e.preventDefault(); del(); }
  else if (k === 'escape') { sel = []; setTool('move'); }
  else if (k.startsWith('arrow') && sel.length && e.target.type !== 'range') { e.preventDefault(); const d = e.shiftKey ? 2 : 0.2; const by = [k === 'arrowright' ? d : k === 'arrowleft' ? -d : 0, k === 'arrowdown' ? d : k === 'arrowup' ? -d : 0], all = !onePart(picked()); each((o) => Object.assign(o, shifted(o, { d: by }, all))); commit(); }
});
addEventListener('pagehide', () => P && remember(true));
document.addEventListener('visibilitychange', () => { if (document.hidden && P) remember(true); });

home();
window.studio = { get P() { return P; }, get built() { return built; }, open, setStep, addTrace, stamp, commit, get view3() { return view3; } };
