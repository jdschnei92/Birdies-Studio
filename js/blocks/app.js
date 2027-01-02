// Building Blocks: draw on any flat side, pull it, draw on that. Screens, tools and the list of steps.
import { SHAPES, bounds, clamp, copies, flatten, pathD, uid } from '../geo.js';
import { toSTL } from '../cutter.js';
import { Scene } from './scene.js';
import { icon } from './icons.js';
import * as S from './sketch.js';
import { STARTERS } from './starters.js';
import { TEXTURES } from './texlist.js';
import { AX, backArrow, gizmo, patternMarks } from './handles.js';
import { BED as BEDF, HOLES, acrossOf, add, app as thru3, cross, dir, dot, flipOf, frameOf, idle, matrix, mul, patFrame, qAxis, qMat, qMul, repeats, seat, shiftBy, spots, tall, turnOf, twistOf, unit, wayOf, eachOf } from './place.js';
import { FONTS, PICS, cleanText, loadFonts, textLoops } from '../text.js';

const $ = (id) => document.getElementById(id);
const COLORS = ['#ff4f70', '#ffc400', '#2a9df4', '#19a974', '#8a4fd6', '#ff7a2f', '#f4f1ea', '#3a3f4b'], HUES = ['pink', 'yellow', 'blue', 'green', 'purple', 'orange', 'white', 'black'];
/** The color of a separate part by its number: 0 is the build's own, then one after another. One that she picked for it goes first. */
const hue = (n, k) => { const l = ['#ffc400', '#19a974', '#8a4fd6', '#ff7a2f', '#2a9df4', '#ff4f70', '#f4f1ea', '#3a3f4b'].filter((c) => c !== P.color); return dyed(k) || (n ? l[(n - 1) % l.length] : P.color); };
/** The step that a part's name comes from. */
const madeBy = (key) => key.slice(key.lastIndexOf('~') + 1).split('.')[0];
/** The color she picked for a part. A copy starts out with the color its original had at the time: P.dyes keeps that for each step. */
const dyed = (k) => (!k ? '' : P.hues?.[k.key] ?? (k.like !== undefined && P.dyes?.[madeBy(k.key)]?.[k.like]) ?? '') || '';
const saves = (async () => { try { return await window.claude?.use?.('downloads'); } catch { return null; } })();
const touchy = (e) => e.pointerType && e.pointerType !== 'mouse';
const fmt = (v) => String(+(+v).toFixed(1));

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
const btn = (ic, label, f, cls = '', o = {}) => h('button', { class: cls, onclick: f, html: ic ? icon(ic) : '', ...o }, label ? h('span', {}, label) : null);
/** A small button, for rows of them side by side. */
const tile = (ic, label, f, cls = '', o = {}) => btn(ic, label, f, `tile ${cls}`, o);
const tiles = (n, ...kids) => h('div', { class: `tiles n${n}` }, kids.flat(2).filter(Boolean));
/** Buttons that are used together, under a small heading. */
const group = (name, ...kids) => { const t = tiles(2, kids); if (t.children.length === 5) t.classList.add('five'); return t.children.length ? h('div', { class: 'group' }, h('h3', {}, name), t) : null; };
/** A button for a menu of its own, for tools that take more room. `on` remembers that it is open. */
const opener = (on, k, ic, name, used) => tile(ic, name, () => { on.fold = k; panel(); }, `opens${used ? ' used' : ''}`);
const inside = (on, name, kids) => [h('button', { class: 'back', onclick: () => { on.fold = ''; panel(); }, html: icon('arrow') }, h('span', {}, name)), h('div', { class: 'fold' }, kids)];
let nid = 0;
/** A slider with a number she can type. `set` runs while it moves; `end` once it stops. */
function slider(label, val, min, max, st, set, { unit = 'mm', end = commit, most = max * 3 } = {}) {
  const id = 's' + ++nid, r = h('input', { type: 'range', id, min, max, step: st, value: val }), n = h('input', { type: 'number', inputmode: 'decimal', min, step: st, value: fmt(val), 'aria-label': `${label}, typed` });
  const paint = () => r.style.setProperty('--v', clamp((r.value - min) / (max - min), 0, 1) * 100 + '%');
  paint();
  r.addEventListener('input', () => { n.value = fmt(r.value); paint(); set(+r.value); });
  r.addEventListener('change', () => end());
  n.addEventListener('change', () => { const v = min >= 0 ? Math.abs(+n.value) : +n.value; if (!Number.isFinite(v) || n.value === '') { n.value = fmt(r.value); return; } const q = clamp(v, min, most); n.value = fmt(q); r.value = q; paint(); set(q); end(); });
  return h('div', { class: 'f sl' }, h('div', { class: 'n' }, h('label', { for: id }, h('b', {}, label)), h('span', {}, n, unit)), r);
}
const options = (label, val, list, set, n = list.length) => h('div', { class: 'f' }, label && h('b', {}, label), h('div', { class: 'opts', style: `--n:${n}`, role: 'group', 'aria-label': label || 'Choose' },
  list.map(([k, name, ic]) => h('button', { class: k === val ? 'on' : '', 'aria-pressed': String(k === val), html: ic ? icon(ic) : '', onclick: () => set(k) }, h('span', {}, name)))));
/** A number to type, or to nudge with the buttons. */
function num(label, val, st, set, { unit: u = 'mm', color, min = -400, max = 400 } = {}) {
  const go = (v) => { if (Number.isFinite(v)) set(clamp(v, min, max)); }, by = (d) => () => go((Math.round(val / st + d * 1e-6) + d) * st);
  return h('div', { class: 'num' }, h('b', {}, color && h('i', { style: `background:${color}` }), label), h('span', {}, btn('minus', '', by(-1), '', { 'aria-label': `${label}, less` }), h('input', { type: 'number', inputmode: 'decimal', step: 'any', value: fmt(val) === '-0' ? '0' : fmt(val), 'aria-label': `${label}, typed`, onchange: (e) => go(e.target.value === '' ? val : +e.target.value) }), h('small', {}, u), btn('plus', '', by(1), '', { 'aria-label': `${label}, more` })));
}
/** Does a shape become part of what it sits on, a piece of its own, or a cut? What starts on the table is a piece of its own anyway. */
const kindPicker = (f, cut, own, set) => options('', cut ? 'cut' : own && f.apart ? 'new' : 'add', [['add', 'Add on', 'addOn'], ...(own ? [['new', 'New part', 'piece']] : []), ['cut', 'Cut away', 'cutIn']], (v) => { if (v === 'new') f.apart = true; else delete f.apart; set(v === 'new' ? 'add' : v); });
const NEWPIECE = 'A part of its own. Double tap it to move, mirror or color it.';
const note = (t, cls) => h('p', { class: cls }, t);
let toastT = 0;
function toast(t) { $('toast').textContent = t; $('toast').classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => $('toast').classList.remove('on'), 3400); }
function sheet(...kids) {
  const box = h('div', { class: 'box small' }, ...kids), old = document.activeElement;
  $('sheet').replaceChildren(box); $('sheet').hidden = false; box.querySelector('button')?.focus();
  return () => { $('sheet').hidden = true; old?.focus?.(); };
}

// ---------- remembering ----------
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('blocks.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('blocks.' + k, JSON.stringify(v)); return true; } catch { return false; } },
};
/** P is the build being worked on: { id, name, color, feats: [steps], th: { step id: picture }, thumb }. */
let P = null, act = null, sel = null, arm = '', sk = null, bd = null, hist = [], hi = -1, S3 = null, moreOpen = false, several = false, snapOn = store.get('snap', true), prop = '';
let curvy = false; // the Line tool's curvy way
let tex = { k: 'brick', d: 0.6, size: 1 }; // the texture last used, offered first on the next side
let mode = 'move', gz = null, placing = null, together = true, word = { font: 'round' }; // handles shown, the drag going on, the shape waiting for its spot, patterns move as one, the letters last used
let results = [], cur = null; // what the modeller said about each step, and the model on screen
let saveT = 0;
/** Builds share this browser's small store with her other designs, so old step pictures go first when it gets full. */
function keepAll(all) {
  const bare = (from) => all.map((d, i) => (i < from ? d : { ...d, th: {} }));
  for (const from of [12, 5, 2, 1, 0]) { const l = bare(from); if (JSON.stringify(l).length < 1.6e6 && store.set('all', l)) return true; }
  const plain = bare(0).map((d, i) => (i ? { ...d, thumb: '' } : d));
  return store.set('all', plain) || store.set('all', plain.slice(0, 8));
}
function save(now) {
  clearTimeout(saveT);
  const go = () => {
    if (!P) return;
    const all = store.get('all', []).filter((d) => d.id !== P.id);
    if (P.feats.length) all.unshift({ ...P, t: Date.now() });
    if (!keepAll(all) && !save.told) { save.told = true; toast("This browser can't keep builds. Save the print file before you leave."); }
  };
  if (now) go(); else saveT = setTimeout(go, 500);
}
const snapDoc = () => JSON.stringify({ feats: P.feats, color: P.color, hues: P.hues || {}, dyes: P.dyes || {} });
function commit() {
  const f = act && !sk && F(), none = f && idle(f) && f, l = P.feats; // a piece that was only picked up is no step to go back to
  if (none) P.feats = l.filter((q) => q !== f);
  const s = snapDoc();
  P.feats = l;
  if (hist[hi]?.s !== s) { hist = hist.slice(Math.max(0, hi - 80), hi + 1); hist.push({ s, act: none ? undefined : act?.id, sk: !!sk }); hi = hist.length - 1; save(); }
  heads();
}
async function go(d) {
  if (sk?.pen.length && d < 0) { sk.pen.pop(); return drawPage(); }
  if (!hist[hi + d]) return;
  hi += d;
  const w = hist[hi];
  Object.assign(P, JSON.parse(w.s));
  S3.color(hue);
  sel = null; arm = ''; ahead = false; dropPlacing(); S3.setTool(null); save(); heads();
  const i = P.feats.findIndex((f) => f.id === w.act);
  if (sk) { if (w.sk && i === sk.i) { sk.sel = null; return changed(true); } leaveSketch(); }
  closeBoard();
  if (i >= 0 && w.sk) { act = { id: w.act }; return openSketch(i); }
  act = i >= 0 ? { id: w.act } : null;
  if (act) await prepare();
  update();
}
const at = () => (act ? P.feats.findIndex((f) => f.id === act.id) : -1);
const F = () => P.feats[at()];
const before = () => P.feats.slice(0, at());

// ---------- the modeller ----------
const engine = (() => {
  const wait = new Map();
  let n = 0, w = null, local = null, ok, bad, ready, up = false;
  const fallback = async () => { if (local) return; local = true; w?.terminate(); try { local = await (await import('./worker.js')).start(); ok(); } catch (e) { console.error(e); bad(e); } };
  const begin = () => {
    ready = new Promise((a, b) => { ok = a; bad = b; });
    try {
      const me = (w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }));
      me.onmessage = ({ data: d }) => { if (me !== w) return; if (d.ready) { up = true; ok(); } else if (d.failed) { console.warn('worker:', d.failed); fallback(); } else { const q = wait.get(d.id); wait.delete(d.id); if (d.err) q?.[1](new Error(d.err)); else q?.[0](d.out); } };
      me.onerror = (e) => { console.warn('worker:', e.message); if (me === w && !wait.size && !up) fallback(); };
    } catch (e) { console.warn(e); fallback(); }
    return ready;
  };
  begin();
  const call = async (fn, ...args) => {
    await ready;
    if (local) { await new Promise((r) => setTimeout(r)); return local[fn](...structuredClone(args)); }
    const long = fn !== 'stl' && setTimeout(stuck, 10000);
    return new Promise((a, b) => { wait.set(++n, [a, b]); w.postMessage({ id: n, fn, args }); }).finally(() => { clearTimeout(long); if (!building && $('busy').firstElementChild) busy(false); });
  };
  /** Start the modeller afresh, when it is stuck or has lost its way. Says whether that could be done. */
  const restart = async () => {
    if (local || !up) return false;
    w.terminate(); const l = [...wait.values()]; wait.clear(); begin();
    for (const q of l) q[1](new Error('started over'));
    await ready; return true;
  };
  return { ready, call, restart };
})();
let busyT = 0;
function busy(on, text = 'Building', wait = 350) { clearTimeout(busyT); if (!on) $('busy').hidden = true; else busyT = setTimeout(() => { $('busy').textContent = text; $('busy').hidden = false; }, wait); }
let skip = false, good = ''; // `good`: the build when it was last worked out
/** Something is taking very long: offer a way out, whatever the modeller is doing. */
function stuck() { clearTimeout(busyT); $('busy').replaceChildren('This is taking long ', h('button', { onclick: unstick }, 'Go back a step')); $('busy').hidden = false; }
async function unstick() {
  clearTimeout(busyT); $('busy').textContent = 'Going back';
  const changed = P && snapDoc() !== good;
  if (changed) commit(); // so that redo can bring it back
  skip = true;
  const done = engine.restart();
  await building; skip = false;
  if (!(await done) || !P) return busy(false);
  if (changed && hist[hi - 1]) await go(-1); else { act = null; S3.setTool(null); await update(); }
}

let building = null, again = false, ahead = false; // `ahead`: a part she moved is on screen in its new place, before the build has caught up
/** Show the build as it stands (up to the step being changed). Only the newest wish is worked out. */
function build() {
  clearTimeout(restT); restT = 0;
  if (building) { again = true; return building; }
  building = (async () => {
    do {
      again = false;
      const p = P, feats = act && F()?.t !== 'texture' ? P.feats.slice(0, at() + 1) : P.feats;
      busy(true, undefined, ahead ? 2000 : 350);
      try {
        const was = snapDoc(), ask = () => engine.call('build', sk ? feats.slice(0, -1) : feats), r = await ask().catch(async (e) => { if (skip) throw e; console.warn('build', e.message); if (!(await engine.restart())) throw e; return ask(); }); // once more with a fresh modeller before giving up
        if (p !== P || !P) break;
        r.steps.forEach((s, i) => { results[i] = { ...s, id: feats[i].id }; });
        cur = r.model;
        good = was;
        if (!again && !gz && !restT) { ahead = false; S3.setModel(cur); preview(); lights(); size(); }
      } catch (e) { ahead = false; if (skip) break; console.error(e); toast('Something went wrong. Try undo.'); }
    } while (again);
    building = null; busy(false);
    if (P) { story(); notes(); }
  })();
  return building;
}
const resultOf = (id) => results.find((r) => r.id === id) || {};
function update() { panel(); tools(); story(); lights(); return build(); }

// ---------- steps ----------
const NAMES = { draw: 'Drawing', face: 'Push or pull', dome: 'Dome', solid: 'Shape', part: 'Moved part', round: 'Round', hollow: 'Hollow', lid: 'Lid', mirror: 'Mirror', texture: 'Texture', join: 'Joined parts' };
const ICONS = { draw: 'draw', face: 'pull', dome: 'dome', solid: 'solid', part: 'part', round: 'roundE', hollow: 'hollow', lid: 'lid', mirror: 'mirror', texture: 'texture', join: 'join' };
/** Is this tap meant to pick one more? */
const more = (e) => several || e.ctrlKey || e.metaKey || e.shiftKey;
const kindOf = (f) => (f.t !== 'part' ? NAMES[f.t] : f.of ? `${f.of.length} parts${f.flip ? ', mirrored' : f.copy ? ', copied' : ''}` : f.flip ? 'Mirrored copy' : f.copy ? 'Copy' : 'Moved part');
const iconOf = (f) => (f.t === 'solid' ? (f.k === 'round' ? 'holeR' : f.k) : f.t === 'part' && (f.flip || f.copy || f.one) ? (f.flip ? 'mirror' : f.copy ? 'copy' : 'piece') : ICONS[f.t]);
/** Gather what the handles need for the step being changed: its page and the model before it. */
async function prepare() {
  const f = F(), id = act?.id;
  if (!f) return;
  const fs = before();
  if (f.t === 'draw' || f.t === 'solid') { const pg = await engine.call('page', fs, f.on); if (act?.id !== id) return; act.page = pg.err ? null : pg; }
  if (f.t === 'draw' && act.page) { const cs = (await engine.call('cells', fs, f.on, f.paths, f.picks, f.fill)).filter((c) => c.on); if (act?.id !== id) return; act.cells = cs; const big = cs.sort((a, b) => b.area - a.area)[0]; act.mid = big ? big.at : [0, 0]; }
  if (f.t === 'dome') { const pg = await engine.call('page', fs, f.f); if (act?.id !== id) return; act.page = pg.err ? null : pg; act.mid = act.page && (faceMid() || [0, 0]); }
  if (f.t === 'round') { const r = await engine.call('build', fs); if (act?.id === id) act.base = r.model; }
  if (movable(f)) await prepareMove(f, fs, id);
}
async function addStep(f) {
  if (act) await finish(true);
  const s = { id: uid(), ...f };
  if (s.t === 'part') { const l = (cur?.keys || []).filter(dyed); if (l.length) (P.dyes ||= {})[s.id] = Object.fromEntries(l.map((k) => [k.key, dyed(k)])); }
  P.feats.push(s);
  act = { id: s.id, fresh: true };
  sel = null; arm = ''; shut();
  if (movable(s)) mode = 'move';
  await prepare();
  if (act?.id !== s.id) return s;
  await update();
  return s;
}
/** Done with the step on screen. Steps that do nothing are dropped. */
async function finish(quiet) {
  if (!act) return;
  await settled;
  if (!act) return;
  const f = F(), id = act.id;
  if (f && ((f.t === 'draw' && !f.paths.length) || (f.t === 'face' && !f.h && !f.thru) || (f.t === 'dome' && !f.h) || (f.t === 'texture' && Math.abs(f.d) < 0.05 && !f.over) || idle(f))) P.feats = P.feats.filter((q) => q !== f);
  if (restT) { clearTimeout(restT); restT = 0; build(); }
  if (building) await building;
  if (act?.id !== id) return;
  S3.setTool(null); S3.lightFaces(null, []);
  if (cur && P.feats.includes(f)) (P.th ||= {})[id] = S3.shot(108, true); // the build as this step left it
  act = null;
  commit();
  if (!quiet) await update();
  else await build();
  picture();
  if (!quiet && !act) fitIn();
}
/** Step back if the build has outgrown the view. */
function fitIn() {
  if (!P || !cur || sk) return;
  const b = cur.box, out = [0, 1, 2, 3, 4, 5, 6, 7].some((k) => { const q = S3.project([b[k & 1 ? 3 : 0], b[k & 2 ? 4 : 1], b[k & 4 ? 5 : 2]]); return q[0] < 0 || q[1] < 0 || q[0] > S3.w || q[1] > S3.h; });
  if (out) S3.home();
}
function picture() {
  if (!P || !cur) return;
  P.thumb = S3.shot(300, true);
  story(); save();
}
async function edit(id) {
  if (sk) { leaveSketch(); }
  closeBoard(); shut(); dropPlacing();
  if (act?.id === id) return finish();
  if (act) await finish(true);
  sel = null; arm = '';
  act = { id }; mode = 'move';
  await prepare();
  update();
}
async function removeStep() {
  await settled;
  if (!act) return;
  const id = act.id;
  S3.setTool(null);
  P.feats = P.feats.filter((f) => f.id !== id);
  delete P.th?.[id];
  act = null; commit(); await update();
  if (P.feats.length) P.thumb = S3.shot(300, true);
}

// ---------- choosing on the model ----------
const refFace = (i, p, m = cur) => { const f = m.faces[i]; return { p, n: f.plane.n, ...(f.k && { k: f.k }) }; };
const refEdge = (m, i) => { const e = m.edges[i]; return { p: e.p, k: e.k }; };
const HINTS = {
  texture: 'Tap any side to put a texture on it',
  draw: 'Tap a flat side to draw on it, or tap the table', pull: 'Tap a flat side to push or pull it', dome: 'Tap the flat side to puff up or press in', round: 'Tap an edge to round it', hollow: 'Tap the side that should be open', mirror: 'Tap the part you want to mirror', copy: 'Tap the part you want to copy', place: 'Tap where it should go', board: 'Tap a flat side, or the table, to stand the page on',
};
async function setArm(k) {
  if (act) await finish(true);
  dropPlacing();
  sel = null; arm = arm === k ? '' : k; panel(); tools(); lights(); notes();
}
/** Put a texture on the side that was tapped, or open the one it has. `m` is the model the side was tapped on. */
function textureOn(i, p, m = cur) {
  const f = m.faces[i];
  if (f.tex && P.feats.some((q) => q.id === f.tex)) return edit(f.tex);
  if (f.tex) return addStep({ t: 'texture', f: f.plane ? refFace(i, p, m) : { p, c: f.c }, ...f.as, over: true }).then(commit); // it came along with a copy, and changes here only
  return addStep({ t: 'texture', f: f.plane ? refFace(i, p, m) : { p, c: f.c }, ...tex }).then(commit);
}
let tapped = null, tapT = 0, first = Promise.resolve();
/** Is this the second of two quick taps in one place? */
function twice(e) {
  const was = tapped, now = { t: performance.now(), x: e.clientX, y: e.clientY }, [ms, d] = touchy(e) ? [300, 26] : [450, 8];
  const yes = !!was && now.t - was.t < ms && Math.hypot(now.x - was.x, now.y - was.y) < d;
  tapped = yes ? null : now;
  return yes;
}
/** Is this side on a part that is made of more than one piece? */
const inPieces = (i) => !!cur?.mixed?.includes(cur.faces[i]?.s);
/** The number of the New piece a spot on a side belongs to, or -1. */
function newAt(i, p) {
  const f = cur.faces[i], K = cur.skin;
  if (!inPieces(i)) return -1;
  if (f.h !== undefined) return f.h;
  if (!K?.of) return -1;
  let best = Infinity, h = -1;
  for (let t = 0; t < K.pos.length; t += 9) { // one side can run over two pieces
    const at = (j) => [K.pos[t + j] - p[0], K.pos[t + j + 1] - p[1], K.pos[t + j + 2] - p[2]], [a, b, c] = [at(0), at(3), at(6)], x = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], A = (u, v) => Math.hypot(...x(u, v));
    const whole = A(b.map((v, j) => v - a[j]), c.map((v, j) => v - a[j])), over = (A(a, b) + A(b, c) + A(c, a) - whole) / Math.sqrt(whole || 1);
    if (over < best) { best = over; h = K.of[t / 3]; }
  }
  return h >= cur.pieces ? h : -1;
}
/** One tap is for a side or an edge. Two quick taps on a build with separate pieces are for the whole piece. */
async function tap(e) {
  const plain = cur && !placing && !arm && !more(e) && !['round', 'texture'].includes(F()?.t), q = plain && S3.face(e, cur), one = q && inPieces(q.i);
  if (tapT) { clearTimeout(tapT); tapT = 0; }
  if (!q || !(one || cur.pieces > 1)) { tapped = null; return (first = tapOne(e)); }
  if (twice(e)) { await first.catch(() => {}); sel = null; return pickPart(q.p, one); }
  if (!touchy(e)) return (first = tapOne(e));
  tapT = setTimeout(() => { tapT = 0; if (!arm && !sk && !placing) first = tapOne(e); }, 300); // on a phone the tools slide in and move the build, so see first if a second tap comes
}
async function tapOne(e) {
  const reach = touchy(e) ? 20 : 11;
  if (placing) return putDown(e);
  const add = more(e);
  if (!add && act && F()?.t === 'part' && act.pieces?.length > 1) { const q = S3.face(e, act.base); if (q) { act.mate = act.base.faces[q.i].s; panel(); return lights(); } }
  if (act && F()?.t === 'round' && act.base) { // tapping more edges adds them, tapping again takes them off
    const f = F(), i = S3.edge(e, act.base, reach);
    if (i >= 0) {
      const r = refEdge(act.base, i), same = (q) => Math.hypot(...q.p.map((v, j) => v - r.p[j])) < 0.01;
      if (f.e === 'all') f.e = [r]; else if (f.e.some(same)) { if (f.e.length > 1) f.e = f.e.filter((q) => !same(q)); } else f.e = [...f.e, r];
      commit(); return update();
    }
  }
  if (act && F()?.t === 'texture') { // one side after another: each tap goes on to that side, a tap beside the build ends it
    const q = S3.face(e);
    if (!q) return finish();
    if (cur.faces[q.i].tex === act.id) return;
    await finish(true);
    return textureOn(q.i, q.p);
  }
  if (act) await finish(true);
  const face = S3.face(e), flat = face && cur.faces[face.i].plane;
  if (arm === 'round') {
    const i = S3.edge(e, cur, reach * 1.6);
    if (i < 0) { toast('Tap right on an edge, where two sides meet.'); return update(); }
    return addStep({ t: 'round', e: [refEdge(cur, i)], r: 3 }).then(commit);
  }
  if (arm === 'texture') { if (face) return textureOn(face.i, face.p); toast(cur ? 'Tap a side of your build.' : 'Make something first.'); return update(); }
  if (add && ['pull', 'copy', 'mirror'].includes(arm)) return pickMore(e, face, flat, true);
  if (arm === 'copy' || arm === 'mirror') { if (!face) { toast(cur ? 'Tap your build.' : 'Make something first.'); return update(); } return (arm === 'copy' ? copyPart : mirrorPart)(face.p, newAt(face.i, face.p) >= 0, cur.faces[face.i].plane?.n); }
  if (arm) {
    if (face && !flat) { toast('That side is curved. Pick a flat one.'); return update(); }
    const on = face ? refFace(face.i, face.p) : 'bed', q = face ? null : S3.onPage(e, BEDF);
    if (!face && (arm === 'pull' || arm === 'dome' || arm === 'hollow')) { toast(cur ? 'Tap a flat side of your build.' : 'Make something first.'); return update(); }
    if (!face && (!q || Math.max(...q.map(Math.abs)) > 110)) return update();
    const k = arm;
    if (k === 'draw') return startDraw(on);
    if (k === 'pull') return addStep({ t: 'face', f: on, h: 5 }).then(commit);
    if (k === 'dome') return addStep({ t: 'dome', f: on, h: 5 }).then(commit);
    if (k === 'hollow') return addStep({ t: 'hollow', f: on, w: 2 }).then(commit);
    if (k === 'board') return openBoard(on, face?.p || [...q, 0]);
  }
  if (add) return pickMore(e, face, flat);
  const i = S3.edge(e, cur, touchy(e) ? 14 : 8);
  if (i >= 0 && sel?.k === 'edge' && !sel.l && sel.i === i) sel = null; // tapped again: let go of it
  else if (i >= 0) sel = { k: 'edge', i, ref: refEdge(cur, i) };
  else if (face) sel = { k: flat ? 'face' : 'part', i: face.i, p: face.p, s: cur.faces[face.i].s, ...(flat && { ref: refFace(face.i, face.p) }) };
  else sel = null;
  const me = sel;
  update();
  if (!me?.p) return;
  const own = await engine.call('owner', P.feats, me.p);
  if (sel === me) { sel.own = own; panel(); }
}
/** One more edge or side, or one fewer when it was already picked. */
function pickMore(e, face, flat, side) {
  const was = sel ? sel.l || [sel] : [], edges = was[0]?.k === 'edge', i = side || (was.length && !edges) ? -1 : S3.edge(e, cur, edges ? (touchy(e) ? 24 : 14) : touchy(e) ? 14 : 8);
  const it = i >= 0 ? { k: 'edge', i, ref: refEdge(cur, i) } : !face ? null : edges ? undefined : { k: flat ? 'face' : 'part', i: face.i, p: face.p, s: cur.faces[face.i].s, ...(flat && { ref: refFace(face.i, face.p) }) };
  if (it === undefined) return toast('Tap an edge, or an empty spot to start over.');
  const l = !it ? [] : was.some((q) => q.i === it.i) ? was.filter((q) => q.i !== it.i) : [...was, it];
  sel = l.length > 1 ? { ...l[0], l } : l[0] || null;
  update();
}
/** Push, pull or round everything that is picked, in one step. */
const pullAll = () => addStep({ t: 'face', f: sel.ref, ...(sel.l && { more: sel.l.slice(1).map((q) => q.ref) }), h: 5 }).then(commit);
const roundAll = (bevel) => addStep({ t: 'round', e: (sel.l || [sel]).map((q) => q.ref), r: 3, ...(bevel && { bevel: true }) }).then(commit);
/** What the picked sides belong to: one spot on each part, or on each piece when all of them are New pieces. */
function partsOf() {
  const l = sel.l || [sel], ns = l.map((q) => newAt(q.i, q.p)), one = ns.every((n) => n >= 0), at = [...new Map(l.map((q, k) => [one ? ns[k] : q.s, q.p])).values()];
  return { at: at.length > 1 ? at : at[0], one };
}
/** Let go of everything that is picked. Says whether there was anything. */
async function letAllGo() {
  if (sk) { const had = !!sk.sel && !sk.pen.length; if (had) { sk.sel = null; drawPage(); panel(); } return had; }
  if (act) { await finish(); return true; }
  if (!sel) return false;
  sel = null; update(); return true;
}
let hover = -1;
/** What is lit up: the chosen side, or the edges being rounded. */
function lights() {
  if (!S3) return;
  const of = (m, k) => m.faces.flatMap((f, i) => (f.s === k ? [i] : [])), f = act && F();
  if (f?.t === 'part' && !f.flip && !f.one && act.pieces?.length > 1 && act.mate !== undefined && mode === 'move') S3.lightFaces(act.base, of(act.base, act.mate));
  else if (sel?.bare) S3.lightFaces(null, []);
  else if (sel?.l && sel.k !== 'edge' && cur && !sk) S3.lightFaces(cur, [...new Set(sel.l.flatMap((q) => (q.k === 'face' ? [q.i] : of(cur, q.s))))]);
  else if (sel?.k === 'part' && cur) S3.lightFaces(cur, of(cur, sel.s));
  else S3.lightFace(cur, sel?.k === 'face' && !sk && sel.i < (cur?.faces.length || 0) ? sel.i : -1);
  overlay();
}

// ---------- lines and handles drawn over the 3D view ----------
const path3 = (pts, close) => { let d = '', on = false; for (let i = 0; i < pts.length; i += 3) { const [x, y, z] = S3.project(pts.slice(i, i + 3)); if (z > 1) { on = false; continue; } d += `${on ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`; on = true; } return d + (close && d ? 'Z' : ''); };
const on3 = (f, [x, y], z = 0) => f.o.map((o, i) => o + f.x[i] * x + f.y[i] * y + f.n[i] * z);
/** The line the size arrow slides along: { o, n, v: size now, set }. */
function axis() {
  if (sk) return null;
  if (bd) { const o = bd.base.p; return { o, n: bd.base.n, v: bd.lift, set: (v) => { bd.lift = v; boardFrame(); } }; }
  if (sel?.k === 'face' && (sel.l || []).every((q) => q.ref)) return { o: sel.ref.p, n: sel.ref.n, v: 0, start: true };
  const f = act && F();
  if (!f) return null;
  if (f.t === 'face' && !f.thru) return { o: f.f.p, n: f.f.n, v: f.h, set: (v) => { f.h = v; } };
  if (f.t === 'dome' && act.page) return { o: on3(act.page.frame, act.mid), n: act.page.frame.n, v: f.h, set: (v) => { f.h = clamp(v, -60, 60); } };
  if (f.t === 'draw' && act.page && f.how !== 'spin' && !f.thru) return { o: on3(act.page.frame, act.mid || [0, 0]), n: act.page.frame.n, v: f.h, set: (v) => { f.h = act.page.where === 'bed' ? Math.max(0.5, v) : v; } };
  return null;
}
function overlay() {
  if (!S3 || !P) return;
  let s = '';
  const f = act && F(), ax = sk ? null : axis();
  if (!sk) {
    if (sel?.k === 'edge') for (const q of sel.l || [sel]) if (cur?.edges[q.i]) s += `<path class="e" d="${path3(cur.edges[q.i].pts)}"/>`;
    if (hover >= 0 && cur?.edges[hover] && !act) s += `<path class="e hover" d="${path3(cur.edges[hover].pts)}"/>`;
    if (f?.t === 'round' && act.base) for (const e of act.base.edges) if (f.e !== 'all' && f.e.some((r) => Math.hypot(...r.p.map((v, j) => v - e.p[j])) < 0.01)) s += `<path class="e" d="${path3(e.pts)}"/>`;
    if (f?.t === 'draw' && act.page && act.cells) s += `<path class="sk" d="${act.cells.flatMap((c) => c.loops.map((l) => path3(l.flatMap((p) => on3(act.page.frame, p)), true))).join('')}"/>`;
  }
  if (!sk && f?.t === 'dome' && act.page) s += `<path class="sk line" d="${ribs(f.h)}"/>`;
  if (!sk && movable(f)) s += handles(f);
  if (!sk && f?.t === 'draw' && act.page && f.back !== undefined && f.how === 'pull' && !f.thru) { const w = -(Math.sign(f.h) || 1), n = act.page.frame.n; s += backArrow(S3, on3(act.page.frame, act.mid || [0, 0], w * f.back), n.map((v) => v * w)); }
  const A = $('arrow'), Z = $('size');
  let show = false;
  if (ax) {
    const p0 = S3.project(ax.o), tip = ax.o.map((v, i) => v + ax.n[i] * ax.v), p1 = S3.project(tip), unitP = S3.project(tip.map((v, i) => v + ax.n[i])), dx = unitP[0] - p1[0], dy = unitP[1] - p1[1], l = Math.hypot(dx, dy) || 1, out = ax.v < 0 ? -1 : 1;
    show = p1[2] < 1;
    const gap = 46, ux = (dx / l) * out, uy = (dy / l) * out, x = clamp(p1[0] + (l < 0.02 ? 0 : ux * gap), 30, S3.w - 30), y = clamp(p1[1] + (l < 0.02 ? -gap : uy * gap), 30, S3.h - 30);
    s += `<line class="ax" x1="${p0[0]}" y1="${p0[1]}" x2="${x}" y2="${y}"/>`;
    A.style.transform = `translate(${x}px,${y}px)`;
    A.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" style="transform:rotate(${(Math.atan2(ux, -uy) * 180) / Math.PI}deg)"><path d="M12 20V4M5 11l7-7 7 7"/></svg>`;
    Z.style.transform = `translate(${clamp(x + 34, 4, S3.w - 112)}px,${clamp(y - 18, 4, S3.h - 44)}px)`;
    if (document.activeElement !== $('sizeV')) $('sizeV').value = fmt(Math.abs(ax.v));
  }
  A.hidden = !show; Z.hidden = !show || !!ax.start;
  $('over').innerHTML = s;
  if (sk) drawPage();
}
/** Where a dome is heading, shown while it is still being worked out: a curve each way across the side. */
function ribs(v) {
  const [mx, my] = act.mid, out = [];
  for (const k of [0, 1]) {
    const hits = act.page.lines.flatMap((l) => l.slice(1).flatMap((q, i) => { const p = l[i], a = p[1 - k] - [mx, my][1 - k], b = q[1 - k] - [mx, my][1 - k]; return a > 0 !== b > 0 ? [p[k] + ((q[k] - p[k]) * a) / (a - b) - [mx, my][k]] : []; }));
    const a = Math.max(...hits.filter((q) => q < 0)), b = Math.min(...hits.filter((q) => q >= 0));
    if (!Number.isFinite(a + b) || hits.filter((q) => q < 0).length % 2 === 0) continue;
    const pts = [];
    for (let i = 0; i <= 24; i++) { const t = -Math.cos((Math.PI * i) / 24), q = (a + b) / 2 + ((b - a) / 2) * t; pts.push(...on3(act.page.frame, k ? [mx, my + q] : [mx + q, my], v * (1 - t * t))); }
    out.push(path3(pts));
  }
  return out.join('');
}
let restT = 0;
/** Domes take a moment to work out, so wait until the size has settled. */
function buildSoon() { clearTimeout(restT); if (act && F()?.t === 'dome') restT = setTimeout(() => { restT = 0; if (P) build(); }, 220); else build(); }
const stepFor = () => (snapOn ? 1 : 0.1);
function dragArrow(e) {
  e.preventDefault();
  let a = axis();
  if (!a) return;
  const A = $('arrow'), first = S3.along(e, a.o, a.n), y0 = e.clientY, v0 = a.v;
  let made = null;
  try { A.setPointerCapture(e.pointerId); } catch { /* a pointer that has already gone */ }
  const move = (m) => {
    const now = S3.along(m, a.o, a.n);
    let v = first === null || now === null ? v0 + (y0 - m.clientY) / 4 : v0 + now - first;
    v = Math.round(clamp(v, -400, 400) / stepFor()) * stepFor();
    if (a.start) {
      if (!v || made) { if (made && act && F()?.t === 'face') { F().h = v || 1; overlay(); build(); } return; }
      made = { t: 'face', f: sel.ref, ...(sel.l && { more: sel.l.slice(1).map((q) => q.ref) }), h: v };
      const s = { id: uid(), ...made };
      P.feats.push(s); act = { id: s.id, fresh: true }; sel = null;
      panel(); tools(); lights(); build();
      return;
    }
    a = axis() || a;
    if (v === a.v) return;
    const side = Math.sign(a.v);
    a.set(v);
    if (act && ['draw', 'dome'].includes(F()?.t) && Math.sign(v) !== side) panel();
    overlay(); if (!bd) buildSoon();
    sync();
  };
  const up = () => { A.removeEventListener('pointermove', move); A.removeEventListener('pointerup', up); A.removeEventListener('pointercancel', up); if (bd) panel(); else if (act) { commit(); panel(); } };
  A.addEventListener('pointermove', move); A.addEventListener('pointerup', up); A.addEventListener('pointercancel', up);
}
/** Keep the panel's own slider for the same size in step with the arrow. */
function sync() { const a = axis(), r = $('panel').querySelector('.main input[type=range]'), n = $('panel').querySelector('.main input[type=number]'); if (a && r) { const v = +r.min > 0 ? Math.abs(a.v) : a.v; r.value = v; n.value = fmt(v); r.style.setProperty('--v', clamp((v - r.min) / (r.max - r.min), 0, 1) * 100 + '%'); } }
// ---------- moving, turning and sizing ----------
// Ready-made shapes and whole parts share these handles. A shape sits on its page at u, v, lifted by z and turned by q.
const movable = (f) => f?.t === 'solid' || f?.t === 'part';
const isHole = (f) => HOLES.has(f.k);
const hasMid = (p) => p?.k === 'circle' || p?.k === 'mirror';
const mat3 = (f) => matrix(f);
let settled = Promise.resolve();

/** Part of a model, as a model of its own. */
function pick3(m, keep) {
  const faces = m.faces.filter((f) => keep(f.s)), idx = new Uint32Array(faces.reduce((n, f) => n + f.n, 0)), out = [];
  let at = 0;
  for (const f of faces) { idx.set(m.idx.subarray(f.a, f.a + f.n), at); out.push({ ...f, a: at }); at += f.n; }
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const i of idx) for (let k = 0; k < 3; k++) { const v = m.pos[i * 3 + k]; if (v < b[k]) b[k] = v; if (v > b[k + 3]) b[k + 3] = v; }
  return faces.length ? { pos: m.pos, nor: m.nor, idx, faces: out, edges: m.edges.filter((e) => keep(e.s)), box: b } : null;
}
const pieceBoxes = (m) => (m ? [...new Set(m.faces.map((f) => f.s))].map((s) => ({ s, b: pick3(m, (k) => k === s).box })) : []);
async function getTool(f, id) {
  const t = await engine.call('shape', f.k, f.d, f.op, f.way);
  if (act?.id === id) act.tool = { ...t, d: { ...f.d }, k: f.k, op: f.op };
}
/** Everything the handles need: the build without this step, and the shape on its own. */
async function prepareMove(f, fs, id) {
  const part = f.t === 'part', r = await (part ? engine.call('lift', fs, f) : engine.call('build', fs));
  if (act?.id !== id) return;
  const base = part ? r.base : r.model;
  if (part) {
    act.page = r.err ? null : { frame: BEDF, where: 'bed', lines: [] };
    act.tool = r.err ? null : r.tool; act.tint = r.tint; act.who = r.who || []; act.mix = r.mix;
    if (r.d0 && f.d) { for (const k of ['w', 'd', 'h']) if (Math.abs(f.d[k] - f.d0[k]) < 1e-3) f.d[k] = r.d0[k]; f.d0 = r.d0; } // an earlier step may have changed its size
  } else { await getTool(f, id); if (act?.id !== id) return; }
  act.base = base; act.pieces = pieceBoxes(base);
  if (f.t === 'part' && act.pieces.length) { const g = [f.c[0] + f.u, f.c[1] + f.v], far = ({ b }) => Math.hypot((b[0] + b[3]) / 2 - g[0], (b[1] + b[4]) / 2 - g[1]); act.mate = [...act.pieces].sort((a, b) => far(a) - far(b))[0].s; }
  if (act.page && f.z === undefined) { // just put down
    const c = faceMid();
    if (c && snapOn && !act.placed) { if (Math.abs(f.u - c[0]) < 2.5) f.u = c[0]; if (Math.abs(f.v - c[1]) < 2.5) f.v = c[1]; }
    f.z = isHole(f) ? 0 : restZ(f);
  }
}
const faceBox = () => (act.page?.lines.length ? S.box(act.page.lines.map((l) => ({ c: false, s: l[0], g: l.slice(1).map((p) => ({ t: 'L', p })) }))) : null);
const faceMid = () => { const b = faceBox(); return b && [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; };
/** Stretches the preview to the size wanted now, until the modeller has made it again. */
function stretch(f) {
  const t = act.tool;
  if (f.t === 'part' || !t.d) return [1, 1, 1];
  const x = f.d.w / t.d.w;
  return [x, f.d.d ? f.d.d / t.d.d : x, tall(f.k, f.d) / tall(t.k, t.d)];
}
/** The shape's bounds along its page, as if it stood at 0, 0 without being lifted, and whether it rests on something flat. */
function sizes(f) {
  const key = JSON.stringify([f.d, f.q, f.r, f.op, f.way, f.c, f.d0]);
  if (act.sizes?.key === key && act.sizes.of === act.tool) return act.sizes;
  const m = seat({ ...f, u: 0, v: 0, z: 0 }), k = stretch(f), { pos, idx } = act.tool, n = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], z = new Map();
  const at = (i) => thru3(m, [pos[i * 3] * k[0], pos[i * 3 + 1] * k[1], pos[i * 3 + 2] * k[2]]);
  for (const i of idx) { if (z.has(i)) continue; const p = at(i); z.set(i, p); for (let a = 0; a < 3; a++) { if (p[a] < n[a]) n[a] = p[a]; if (p[a] > n[a + 3]) n[a + 3] = p[a]; } }
  let area = 0;
  for (let i = 0; i < idx.length; i += 3) { const [a, b, c] = [0, 1, 2].map((j) => z.get(idx[i + j])); if (Math.max(a[2], b[2], c[2]) < n[2] + 0.02) area += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2; }
  return (act.sizes = { key, of: act.tool, b: n, flat: area > 1 });
}
/** The lift at which a shape rests on its page. Round or tilted ones sink in a little, so that they hold on. */
function restZ(f) {
  const { b, flat } = sizes(f), on = act.page.where;
  return -b[2] - (on === 'bed' ? 0 : on === 'spot' ? Math.min(1.5, (b[5] - b[2]) * 0.3) : flat ? 0 : 0.5);
}
const resting = (f) => !isHole(f) && f.op !== 'cut' && wayOf(f) === 1 && Math.abs((f.z || 0) - restZ(f)) < 0.05;
/** Where every copy sits, for the preview. */
function places(f) {
  const k = stretch(f), m = mul(mat3(act.page.frame), mul(seat(f), [k[0], 0, 0, 0, 0, k[1], 0, 0, 0, 0, k[2], 0]));
  return f.flip ? [mul(flipOf(f.flip), m)] : repeats(f.pat, patFrame(f.on, act.page.frame)).map((r) => mul(r, m));
}
function preview() {
  const f = act && F();
  if (!movable(f) || !act.tool || !act.page || sk) { if (!placing) S3.setTool(null); return; }
  S3.setTool(act.tool, places(f), isHole(f) || f.op === 'cut' ? 'ghost' : gz?.on || ahead ? 'on' : f.one && !f.flip && !act.bare && !(f.copy && act.fresh) ? 'ghost' : 'off', handHue(f));
}
/** The names of the parts in hand, with their color numbers. */
function inHand(f) {
  const made = (cur?.keys || []).map((k, i) => ({ k, n: cur.tints[i] })).filter(({ k }) => madeBy(k.key) === f.id);
  return f.copy || f.flip ? made : [...made, ...(act.who || []).filter((q) => q.apart || !f.one || !made.length)];
}
function handHue(f) {
  if (f.t !== 'part') { const own = inHand(f)[0]; return dyed(own?.k) || hue((f.apart && resultOf(f.id)?.tint) || 0, f.apart ? undefined : { key: '' }); }
  const own = inHand(f)[0], from = act.who?.[0];
  return own ? hue(own.n, own.k) : dyed({ key: `${f.id}.`, like: from?.k.key }) || hue(act.tint);
}
/** A color for the parts in hand. '' goes back to the automatic one. */
async function dye(c) {
  const id = act.id;
  await settled; if (building) await building; // a fresh copy has no name before it is built
  if (act?.id !== id) return;
  const f = F();
  for (const { k } of inHand(f)) (P.hues ||= {})[k.key] = c;
  if (!f.copy && !f.flip) for (const { k } of act.who || []) ((P.dyes ||= {})[f.id] ||= {})[k.key] = c; // and for copies that this step makes later
  act.bare = true;
  S3.color(hue); commit(); preview(); panel(); overlay();
}
/** The button that opens the colors, and the colors. `on` remembers that they are open, `own` says whether she picked this one. */
function dyes(on, now, own, set) {
  const dot = (c) => h('button', { class: 'dot', 'aria-label': `Color ${HUES[COLORS.indexOf(c)]}`, 'aria-pressed': String(c === now), style: `background:${c}`, onclick: () => set(c) });
  const any = h('input', { type: 'color', 'aria-label': 'Any color', value: now });
  any.addEventListener('change', () => set(any.value));
  return [h('button', { class: 'tile dye', 'aria-expanded': String(!!on.dyes), onclick: () => { on.dyes = !on.dyes; panel(); } }, h('i', { style: `background:${now}` }), h('span', {}, 'Color')),
    on.dyes ? h('div', { class: 'dots' }, COLORS.map(dot), h('label', { class: `dot any${COLORS.includes(now) ? '' : ' on'}`, title: 'Any color' }, any), own ? h('button', { class: 'dot auto', title: 'Back to the automatic color', onclick: () => set('') }, 'Auto') : null) : null];
}
const dyePanel = (f) => (f.t !== 'part' || act.mix || !act.who?.length ? [] : dyes(act, handHue(f), inHand(f).some(({ k }) => dyed(k)), dye));
/** The same right where sides are picked: for the piece that each of them belongs to. */
function dyeSides() {
  const of = (q) => { const n = newAt(q.i, q.p); return n < 0 ? cur.faces[q.i].s : n; }, l = [...new Set((sel.l || [sel]).map(of))].filter((i) => cur.keys?.[i]);
  if (!l.length) return [];
  return dyes(sel, hue(cur.tints[l[0]], cur.keys[l[0]]), l.some((i) => dyed(cur.keys[i])), (c) => {
    for (const i of l) (P.hues ||= {})[cur.keys[i].key] = c;
    sel.bare = true; lights(); S3.color(hue); commit(); picture(); panel(); // the picked side is no longer lit up, so that the color shows as it is
  });
}
/** Put the build without this shape on screen, and let the shape itself follow the pointer. */
function holdOn() { if (gz.on) return; gz.on = true; S3.setModel(act.base); S3.lightFace(null, -1); $('over').classList.add('held'); }
function live() { preview(); overlay(); }
/** A change is finished: carry along the steps made on this one, note it for undo, and build. */
function placed(was, again) {
  const f = F(), i = at(), id = act.id, now = structuredClone(f);
  if (f.t === 'solid' && again) getTool(f, id).then(() => { if (act?.id === id && !gz) live(); });
  settled = settled.then(async () => {
    if (P?.feats[i] !== f) return;
    if (P.feats.length > i + 1 && JSON.stringify(was) !== JSON.stringify(now)) {
      const l = await engine.call('shift', [...P.feats.slice(0, i), was, ...P.feats.slice(i + 1)], i, now);
      if (P?.feats[i] !== f) return;
      P.feats = [...P.feats.slice(0, i + 1), ...l];
    }
    commit();
  }).catch((e) => console.error(e));
  panel();
  if (f.t !== 'part' || !act.tool) { live(); return build(); }
  // it already looks right, so the build can catch up when she pauses
  ahead = true; S3.setModel(act.base); live();
  clearTimeout(restT); restT = setTimeout(() => { restT = 0; if (P) build(); }, 400);
}
/** Change the shape from the panel. */
function change(fn, again) {
  const f = F(), was = structuredClone(f), sat = resting(f);
  fn(f);
  if (sat && f.op !== 'cut') f.z = restZ(f);
  return placed(was, again);
}
/** Several parts at once: each one is made this much bigger or smaller by itself. */
async function sizeAll(k, v) {
  const f = F(), id = act.id, was = structuredClone(f);
  f.e[k] = v;
  await prepare();
  if (act?.id === id) placed(was);
}
const setTurn = (f, q) => { f.q = q; delete f.r; };
const axesOf = () => [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

// ---------- picking a spot ----------
/** What a tap means as a place to stand: a flat side, a spot on a curved one, or the table. */
function spotAt(e, model) {
  const q = model && S3.face(e, model), g = (v) => (snapOn ? Math.round(v) : v);
  if (q) {
    const pl = model.faces[q.i].plane;
    if (!pl) { const n = unit(q.n), fr = frameOf(n, 0); return { on: { spot: { ...fr, o: q.p } }, u: 0, v: 0, frame: { ...fr, o: q.p } }; }
    const fr = frameOf(pl.n, pl.d), d = add(q.p, fr.o, -1);
    return { on: refFace(q.i, q.p, model), u: g(dot(d, fr.x)), v: g(dot(d, fr.y)), frame: fr };
  }
  const t = S3.onPage(e, BEDF);
  return t && Math.max(...t.map(Math.abs)) <= 110 ? { on: 'bed', u: g(t[0]), v: g(t[1]), frame: BEDF } : null;
}
/** She picked a shape: it goes where she already tapped, onto an empty table, or waits for a tap. */
async function pickUp(p) {
  shut();
  const s = sel;
  if (s?.p) { // a side is picked: right there
    const pl = cur.faces[s.i].plane, fr = pl && frameOf(pl.n, pl.d), d = pl && add(s.p, fr.o, -1);
    if (pl) return putAt(p, { on: s.ref, u: Math.round(dot(d, fr.x)), v: Math.round(dot(d, fr.y)) });
  }
  if (!P.feats.length) { if (HOLES.has(p.k)) { toast('Make something first, then it can have a hole.'); return tools(); } return putAt(p, { on: 'bed', u: 0, v: 0 }); }
  sel = null; arm = ''; placing = p;
  panel(); tools(); lights(); notes();
  const t = await engine.call('shape', p.k, p.d, undefined);
  if (placing === p) p.tool = t;
}
async function putAt({ k, d, thru }, { on, u, v }) {
  await addStep({ t: 'solid', k, on, u, v, d, ...(thru && { thru }) });
  commit();
}
function dropPlacing() { if (!placing) return; placing = null; S3?.setTool(null); if (act) preview(); notes(); }
function hoverPlace(e) {
  const q = spotAt(e, placing.move ? act?.base : cur), t = placing.tool;
  if (!q || !t || (HOLES.has(placing.k) && q.on === 'bed')) return S3.setTool(null);
  S3.setTool(t, [mul(mat3(q.frame), seat({ k: placing.k, d: placing.d, op: placing.op, way: placing.way, q: placing.q, u: q.u, v: q.v, z: placing.z || 0 }))], 'ghost');
}
function putDown(e) {
  const p = placing, q = spotAt(e, p.move ? act?.base : cur);
  if (!q) return;
  if (q.on === 'bed' && HOLES.has(p.k)) return toast('Tap on your build.');
  dropPlacing();
  if (!p.move) return putAt(p, q);
  const f = F(), id = act.id, was = structuredClone(f), sat = resting(f);
  Object.assign(f, { on: q.on, u: q.u, v: q.v });
  if (f.on === 'bed' && f.way && f.way !== 'out') { f.way = 'out'; getTool(f, id); }
  if (S.hasPat(f)) delete f.pat; // its middle belonged to the old side
  engine.call('page', before(), f.on).then((pg) => { if (act?.id !== id || pg.err) return; act.page = pg; if (sat) f.z = restZ(f); placed(was); });
}
const placePanel = () => [h('div', { class: 'head' }, h('h2', {}, (HOLE[placing.k] || SOLID[placing.k])[0])), note(placing.move ? 'Tap the new spot.' : 'Tap where it should go. It lands flat on the side you tap.'), btn('', 'Never mind', () => { dropPlacing(); update(); }, 'big alt')];
/** A step that moves, copies or mirrors what was tapped: the whole joined-up part, or with `one` a single piece of it. */
const partStep = (i, p, one, o) => (i.of ? { t: 'part', on: 'bed', at: i.p[0], c: i.c, u: 0, v: 0, z: 0, of: i.of, e0: i.d0, e: { ...i.d0 }, ...(one && { one: true }), ...o } : { t: 'part', on: 'bed', at: i.p || p, c: i.c, u: 0, v: 0, z: 0, d0: i.d0, d: { ...i.d0 }, q0: i.q0, ...(one && { one: true }), ...o });
async function partAt(p, one, mirror) {
  if (act) await finish(true);
  const i = await engine.call('piece', P.feats, p, one, mirror);
  if (i.err || i.none) { if (i.err) toast(i.err); update(); return null; }
  return i;
}
/** Pick up what was tapped, ready to move, turn or size. */
async function pickPart(p, one) {
  const i = await partAt(p, one), last = P.feats[P.feats.length - 1];
  if (!i) return;
  if (i.again) return edit(last.id);
  await addStep(partStep(i, p, one));
}
/** The pieces in hand become one piece. A single one joins everything it touches. */
async function joinPieces(at) {
  await finish(true);
  const s = { id: uid(), t: 'join', one: true, at };
  P.feats.push(s);
  await build();
  const { err } = resultOf(s.id);
  if (err) P.feats = P.feats.filter((q) => q !== s); else { (P.th ||= {})[s.id] = S3.shot(108, true); commit(); }
  await update(); notes();
  toast(err || 'Joined into one part.');
}
const ROOM = 90; // half the printer's bed
/** The first of some boxes that is on the bed and clear of everything else. */
function firstFree(list, box) {
  const all = pieceBoxes(cur).map((q) => q.b), ok = ({ x, y }) => { const b = [box[0] + x, box[1] + y, box[3] + x, box[4] + y]; return Math.min(b[0], b[1]) >= -ROOM && Math.max(b[2], b[3]) <= ROOM && !all.some((q) => b[0] < q[3] + 1 && b[2] > q[0] - 1 && b[1] < q[4] + 1 && b[3] > q[1] - 1); };
  return list.find(ok) || list[0];
}
/** Another one just like it, standing beside it. */
async function copyPart(p, one) {
  const i = await partAt(p, one);
  if (!i) return;
  const b = i.edge, w = Math.ceil(b[3] - b[0] + 8), d = Math.ceil(b[4] - b[1] + 8), l = [];
  for (let n = 1; n * Math.min(w, d) < 2 * ROOM; n++) l.push({ x: w * n, y: 0 }, { x: -w * n, y: 0 }, { x: 0, y: -d * n }, { x: 0, y: d * n });
  for (let x = 1; x < 6; x++) for (let y = 1; y < 6; y++) for (const [sx, sy] of [[1, -1], [1, 1], [-1, -1], [-1, 1]]) l.push({ x: sx * x * w, y: sy * y * d });
  const at = firstFree(l.length ? l : [{ x: w, y: 0 }], b);
  await addStep(partStep(i, p, one, { copy: true, u: at.x, v: at.y })); commit();
}
/** Its mirror image across a line she can drag. The line starts beside the side that was tapped. */
async function mirrorPart(p, one, n) {
  const i = await partAt(p, one, true);
  if (!i) return;
  const b = i.edge, mid = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2].map((v) => Math.round(v)), W = b[3] - b[0], D = b[4] - b[1], g = 10, flip = { k: 'mirror', way: 'lr', a: 0, cx: mid[0], cy: mid[1] };
  if (i.mid) { const { way, v } = i.mid; flip.way = way; flip[{ lr: 'cx', ud: 'cy', top: 'cz' }[way]] = v; } // stuck on something: its twin goes on the other side of that
  else if (n && Math.abs(n[2]) < 0.3) {
    const far = g + Math.max(...[0, 1, 2, 3].map((k) => (b[k & 1 ? 3 : 0] - mid[0]) * n[0] + (b[k & 2 ? 4 : 1] - mid[1]) * n[1]));
    let a = (Math.atan2(n[1], n[0]) * 180) / Math.PI; flip.cx = +(mid[0] + n[0] * far).toFixed(1); flip.cy = +(mid[1] + n[1] * far).toFixed(1);
    a = ((((a + 45) % 180) + 180) % 180) - 45; if (a >= 45) { flip.way = 'ud'; a -= 90; }
    flip.a = Math.round(a * 10) / 10 || 0;
  } else { const t = firstFree([{ x: W + 2 * g, y: 0, cx: b[3] + g }, { x: -W - 2 * g, y: 0, cx: b[0] - g }, { x: 0, y: D + 2 * g, cy: b[4] + g }, { x: 0, y: -D - 2 * g, cy: b[1] - g }], b); if (t.cy !== undefined) { flip.way = 'ud'; flip.cy = t.cy; } else flip.cx = t.cx; }
  await addStep(partStep(i, p, one, { flip })); commit();
}
/** The same again, for the part being moved now: from where it stands. */
const onward = (f, fn) => () => { if (f.of) return fn(eachOf(f).map((g) => thru3(spots(g, BEDF)[0], g.at)), !!f.one); if (f.t === 'part') return fn(thru3(spots(f, BEDF)[0], f.at), !!f.one); const { pos, idx } = act.tool; fn(thru3(places(f)[0], [0, 1, 2].map((k) => pos[idx[0] * 3 + k])), true); };
/** How far a part reaches on either side of its mirror. */
function reachOf(f, fl = f.flip) {
  const n = acrossOf(fl), c = [fl.cx || 0, fl.cy || 0, fl.cz || 0], { pos, idx } = act.tool; let lo = Infinity, hi = -Infinity;
  for (const i of idx) { const d = (pos[i * 3] - c[0]) * n[0] + (pos[i * 3 + 1] - c[1]) * n[1] + (pos[i * 3 + 2] - c[2]) * n[2]; if (d < lo) lo = d; if (d > hi) hi = d; }
  return { n, lo, hi, gap: lo + hi < 0 ? -2 * hi : 2 * lo };
}
/** Slide the mirror until there is this much space between the two. */
function setGap(f, gap) { const { n, lo, hi } = reachOf(f), by = lo + hi < 0 ? hi + gap / 2 : lo - gap / 2, fl = f.flip; f.flip = { ...fl, cx: (fl.cx || 0) + n[0] * by, cy: (fl.cy || 0) + n[1] * by, ...(fl.way === 'top' && { cz: fl.cz + n[2] * by }) }; }
/** Click: a mirror close to the part's edge lies right against it. */
function clickFlip(f) { const { gap } = reachOf(f); if (snapOn && Math.abs(gap / 2) < 8 / S3.perMm(BEDF.o)) setGap(f, 0); else if (snapOn) setGap(f, Math.round(gap)); gz.label = Math.abs(reachOf(f).gap) < 0.05 ? 'Touching' : `${fmt(reachOf(f).gap)} mm apart`; gz.click = gz.label === 'Touching'; }
function flipPanel(f) {
  const way = f.flip.way, gap = reachOf(f).gap;
  return [options('Mirror which way?', way, [['lr', 'Side to side', 'lr'], ['ud', 'Front to back', 'ud'], ['top', 'Upwards', 'arrow']], (k) => change((g) => {
    const { b } = sizes(g); g.flip = { k: 'mirror', way: k, a: 0, cx: (b[0] + b[3]) / 2, cy: (b[1] + b[4]) / 2, ...(k === 'top' && { cz: b[5] }) };
    if (k === 'lr') g.flip.cx = b[3]; if (k === 'ud') g.flip.cy = b[4];
    if (k !== 'top') setGap(g, way === 'top' ? 20 : Math.max(0, gap));
  })), h('div', { class: 'nums one' }, num('Space between', Math.abs(gap) < 0.05 ? 0 : gap, 1, (v) => change((g) => setGap(g, v)), { min: -200 })),
  note(way === 'top' ? 'The copy is turned upside down, above or below.' : 'Drag the pink dot to move the mirror line, or the yellow one to turn it. You can drag the copy too.'), note('Parts that touch are joined when you print.')];
}

// ---------- lining up ----------
/** Boxes on the page that a shape can line up with. */
function mates(f) {
  const w = act.page.where;
  if (w === 'face') { const b = faceBox(); return b ? [b] : []; }
  return w === 'bed' ? [...act.pieces.map(({ b }) => [b[0], b[1], b[3], b[4]]), [0, 0, 0, 0]] : [];
}
/** Click a box that is moved by u, v level with the boxes T: middles and edges, each way by itself. Returns the move and the lines to show. */
function levelled(b, T, u, v, near, free = Math.round) {
  const out = [u, v], guides = [];
  [0, 1].forEach((i) => {
    const at = out[i], mine = [b[i] + at, (b[i] + b[i + 2]) / 2 + at, b[i + 2] + at];
    let best = near, hit = null;
    for (const t of T) {
      const mid = (t[i] + t[i + 2]) / 2, dotty = t[0] === t[2];
      for (const [a, z] of dotty ? [[1, mid]] : [[1, mid], [0, t[i]], [2, t[i + 2]], [0, t[i + 2]], [2, t[i]]]) { const d = Math.abs(mine[a] - z) + (a === 1 ? 0 : 0.01); if (d < best) { best = d; hit = { to: z, by: z - mine[a], t }; } }
    }
    if (hit) { out[i] = at + hit.by; const j = 1 - i; guides.push({ i, to: hit.to, a: Math.min(hit.t[j], b[j] + out[j]) - 6, z: Math.max(hit.t[j + 2], b[j + 2] + out[j]) + 6 }); } else out[i] = free(at, i);
  });
  return { out, guides };
}
/** The same for the shape being moved. Leaves the lines to show in gz.guides. */
function lineUp(f, T, u, v) {
  const b = sizes(f).b, r = levelled([b[0], b[1], b[3], b[4]], T, u, v, 8 / S3.perMm(act.page.frame.o));
  gz.guides = r.guides;
  return r.out;
}

// ---------- dragging the handles ----------
/** Follow one pointer from here until it lets go. */
function track(e, el, move, up) {
  try { el.setPointerCapture(e.pointerId); } catch { /* gone already */ }
  const id = e.pointerId, on = (m) => { if (m.pointerId === id) move(m); };
  const off = (m) => { if (m.pointerId !== id) return; el.removeEventListener('pointermove', on); el.removeEventListener('pointerup', off); el.removeEventListener('pointercancel', off); up(m); };
  el.addEventListener('pointermove', on); el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off);
}
function letGo(was, again) {
  const moved = gz?.on;
  gz = null; $('over').classList.remove('held');
  if (moved && act) placed(was, again); else live();
}
const midOf = (f) => { const { b } = sizes(f); return on3(act.page.frame, [(b[0] + b[3]) / 2 + f.u, (b[1] + b[4]) / 2 + f.v], (b[2] + b[5]) / 2 + (f.z || 0)); };
/** Slide a shape. In one piece, its pattern's middle goes along. */
function slideTo(f, was, u, v) {
  f.u = clamp(u, -400, 400); f.v = clamp(v, -400, 400);
  if (hasMid(was.pat) && together && !f.on.spot) f.pat = { ...was.pat, cx: (was.pat.cx || 0) + f.u - was.u, cy: (was.pat.cy || 0) + f.v - was.v };
}
function grabHandle(e) {
  const g = e.target.closest?.('[data-g]')?.dataset.g, f = act && F();
  if (g === 'b0' && f?.t === 'draw') return grabBack(e, f);
  if (!g || !movable(f) || gz || e.button) return;
  e.preventDefault(); document.activeElement?.blur?.();
  gz = { g };
  const was = structuredClone(f), fr = act.page.frame, axes = [fr.x, fr.y, fr.n], c = midOf(f), sat = resting(f), el = $('over'), i = +g[1], key = f.flip ? 'flip' : 'pat';
  const fine = (v) => (snapOn ? Math.round(v) : Math.round(v * 10) / 10);
  if (g[0] === 'm') {
    const a0 = S3.along(e, c, axes[i]), T = mates(f);
    return track(e, el, (m) => {
      const a = S3.along(m, c, axes[i]);
      if (a === null || a0 === null) return;
      holdOn();
      const d = fine(a - a0);
      if (i === 2) { let z = (was.z || 0) + d; const r = restZ(f); if (snapOn && Math.abs(z - r) < 1.2) z = r; f.z = clamp(z, -400, 400); } else {
        let to = [was.u, was.v]; to[i] += snapOn ? a - a0 : d;
        if (snapOn) { const l = lineUp(f, T, ...to); to[i] = l[i]; to[1 - i] = i ? was.u : was.v; gz.guides = gz.guides.filter((q) => q.i === i); }
        slideTo(f, was, ...to);
      }
      gz.label = `${fmt([f.u - was.u, f.v - was.v, (f.z || 0) - (was.z || 0)][i])} mm`;
      live();
    }, () => letGo(was));
  }
  if (g[0] === 'r') {
    const local = axesOf()[i], n = axes[i], q0 = turnOf(f), a0 = twistOf(q0, local), side = [axes[(i + 1) % 3], axes[(i + 2) % 3]], p0 = S3.project(c), face = dot(n, S3.toCam(c));
    const pr = { o: c, x: side[0], y: side[1], n }, start = S3.onPage(e, pr), px = S3.perMm(c);
    // edge on, a ring looks like a line: then dragging along it turns it
    const sx = e.clientX, sy = e.clientY, r = S3.r.domElement.getBoundingClientRect(), arm3 = [sx - r.left - p0[0], sy - r.top - p0[1]], flat = Math.abs(face) < 0.3 || !start;
    const e1 = S3.project(add(c, side[0])), e2 = S3.project(add(c, side[1])), ax2 = [[e1[0] - p0[0], e1[1] - p0[1]], [e2[0] - p0[0], e2[1] - p0[1]]];
    let tan = null, R = 1;
    if (flat) { // direction the near side of the ring runs in on screen
      const cam = S3.toCam(c), k = [dot(cam, side[0]), dot(cam, side[1])], l = Math.hypot(...k) || 1; R = Math.max(40, Math.hypot(...arm3), 66);
      tan = [(-k[1] / l) * ax2[0][0] + (k[0] / l) * ax2[1][0], (-k[1] / l) * ax2[0][1] + (k[0] / l) * ax2[1][1]]; const t = Math.hypot(...tan) || 1; tan = tan.map((v) => v / t);
    }
    void px;
    return track(e, el, (m) => {
      let d;
      if (flat) d = (((m.clientX - sx) * tan[0] + (m.clientY - sy) * tan[1]) / R) * (180 / Math.PI);
      else { const q = S3.onPage(m, pr); if (!q) return; d = ((Math.atan2(q[1], q[0]) - Math.atan2(start[1], start[0])) * 180) / Math.PI; }
      holdOn();
      let a = a0 + d; const click = Math.round(a / 45) * 45;
      a = snapOn && Math.abs(a - click) < 6 ? click : Math.round(a);
      setTurn(f, qMul(qAxis(local, a - a0), q0));
      if (sat) f.z = restZ(f);
      gz.label = `${Math.round(twistOf(f.q, local))}°`; gz.click = a === click;
      live();
    }, () => letGo(was));
  }
  if (g === 'c') { // a corner: everything grows together
    const o = S3.project(c), r = S3.r.domElement.getBoundingClientRect(), far = (m) => Math.hypot(m.clientX - r.left - o[0], m.clientY - r.top - o[1]), d0 = Math.max(8, far(e));
    return track(e, el, (m) => {
      holdOn();
      let k = clamp(far(m) / d0, 0.05, 20); const w = Math.max(1, snapOn ? Math.round(was.d.w * k) : +(was.d.w * k).toFixed(1));
      k = w / was.d.w;
      for (const q of Object.keys(f.d)) f.d[q] = q === 'w' ? w : Math.max(0.5, +(was.d[q] * k).toFixed(2));
      if (sat) f.z = restZ(f);
      gz.label = ['w', 'd', 'h'].filter((q) => q in f.d && !(q === 'h' && f.thru)).map((q) => fmt(f.d[q])).join(' × ') + ' mm';
      live();
    }, () => letGo(was, true));
  }
  if (g[0] === 's') { // a side: one way only
    const k = g[1], up = wayOf(f) || 1, a = unit(dir(spaceOf(f), k === 'w' ? [1, 0, 0] : k === 'd' ? [0, 1, 0] : [0, 0, up])), a0 = S3.along(e, c, a), by = k === 'h' && (f.t === 'part' ? sat : wayOf(f)) ? 1 : 2;
    return track(e, el, (m) => {
      const q = S3.along(m, c, a);
      if (q === null || a0 === null) return;
      holdOn();
      f.d[k] = Math.max(1, fine(was.d[k] + (q - a0) * by));
      if (sat) f.z = restZ(f);
      gz.label = `${fmt(f.d[k])} mm`;
      live();
    }, () => letGo(was, true));
  }
  // the middle of a pattern, or its mirror line
  const pf = patFrame(f.on, fr);
  track(e, el, (m) => {
    const q = S3.onPage(m, pf);
    if (!q || Math.max(...q.map(Math.abs)) > 400) return;
    holdOn();
    if (g === 'pc') {
      const spots = f.on.spot || f.on === 'bed' ? [[0, 0], ...act.pieces.map(({ b }) => [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2])] : [faceMid()].filter(Boolean), near = 10 / S3.perMm(pf.o), hit = snapOn && spots.find((s) => S.dist(s, q) < near);
      [f[key].cx, f[key].cy] = hit || q.map(fine);
      if (f.flip) clickFlip(f);
    } else { const p = f[key]; let a = (Math.atan2(q[1] - (p.cy || 0), q[0] - (p.cx || 0)) * 180) / Math.PI - (p.way === 'ud' ? 0 : 90); a = snapOn ? Math.round(a / 15) * 15 : Math.round(a); p.a = ((((a + 90) % 180) + 180) % 180) - 90; gz.label = `${p.a}°`; }
    live();
  }, () => letGo(was));
}
/** The far end of a pull that reaches both ways. */
function grabBack(e, f) {
  e.preventDefault();
  const s = Math.sign(f.h) || 1, n = act.page.frame.n.map((v) => -v * s), o = on3(act.page.frame, act.mid || [0, 0]), a0 = S3.along(e, o, n), b0 = f.back || 0, y0 = e.clientY;
  track(e, $('over'), (m) => {
    const a = S3.along(m, o, n), st = stepFor(), v = Math.max(0, Math.round((b0 + (a === null || a0 === null ? (m.clientY - y0) / 4 : a - a0)) / st) * st);
    if (v === f.back || v > 400) return;
    f.back = v; overlay(); build();
  }, () => { commit(); panel(); });
}
/** Drag the shape itself: it slides along the side it is on. On a curved side it follows the curve. */
function grabBody(e) {
  if (gz) { e.stopPropagation(); return; }
  const f = act && F();
  if (!movable(f) || !act.tool || !act.page || sk || placing || e.button || e.isPrimary === false) return;
  const hit = S3.onTool(e, act.base);
  if (!hit) return;
  e.stopPropagation(); document.activeElement?.blur?.();
  if (!$('shelf').hidden) { shut(); tools(); }
  gz = { g: 'body' };
  const was = structuredClone(f), fr = act.page.frame, lift = dot(add(hit.p, fr.o, -1), fr.n), pr = { ...fr, o: add(fr.o, fr.n, lift) }, p0 = S3.onPage(e, pr), T = mates(f), one = S.hasPat(f) && !(together && hasMid(f.pat)) && !f.on.spot;
  const [a, b, c, d] = one ? copies(f)[hit.c] || [1, 0, 0, 1] : [1, 0, 0, 1], Q = a * d - b * c;
  track(e, $('three'), (m) => {
    if (!gz.on && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < (touchy(e) ? 9 : 4)) return;
    if (f.on.spot) {
      const q = act.base && S3.face(m, act.base);
      if (!q) return;
      holdOn();
      const n = unit(q.n), g = frameOf(n, 0); f.on = { spot: { ...g, o: q.p } }; f.u = f.v = 0;
      act.page = { ...act.page, frame: f.on.spot };
      return live();
    }
    const p = S3.onPage(m, pr);
    if (!p || !p0) return;
    holdOn();
    const x = p[0] - p0[0], y = p[1] - p0[1];
    if (f.flip) { // the copy moves twice as far as its mirror line
      const n = acrossOf(was.flip), by = (x * n[0] + y * n[1]) / 2; f.flip = { ...was.flip, cx: (was.flip.cx || 0) + n[0] * by, cy: (was.flip.cy || 0) + n[1] * by }; clickFlip(f);
      return live();
    }
    const to = [was.u + (d * x - c * y) / Q, was.v + (a * y - b * x) / Q];
    slideTo(f, was, ...(snapOn ? lineUp(f, T, ...to) : to.map((v) => +v.toFixed(1))));
    live();
  }, (m) => { const moved = gz?.on; letGo(was); if (!moved && m.type === 'pointerup') tap(m); });
}
/** From the shape's own space to the world. A part's own space stands at its middle, along its own directions. */
const spaceOf = (f) => (f.t === 'part' ? mul(shiftBy(f.c[0] + f.u, f.c[1] + f.v, f.c[2] + (f.z || 0)), mul(qMat(turnOf(f)), qMat(f.q0 || [0, 0, 0, 1]))) : mul(mat3(act.page.frame), seat(f)));
/** The handles, guide lines and size label for the shape being changed. */
function handles(f) {
  if (!act.page || !act.tool || placing) return '';
  const fr = act.page.frame, { b } = sizes(f), c = midOf(f), ext = [0, 1, 2].map((i) => (b[i + 3] - b[i]) / 2), hole = isHole(f);
  let s = '';
  for (const g of gz?.guides || []) { const at = (v) => S3.project(on3(fr, g.i ? [v, g.to] : [g.to, v])), [p, q] = [at(g.a), at(g.z)]; s += `<path class="guide" d="M${p[0]} ${p[1]}L${q[0]} ${q[1]}"/>`; }
  if (S.hasPat(f) && mode === 'move') s += patternMarks(S3, f.pat, patFrame(f.on, fr), Math.hypot(ext[0], ext[1]) + Math.hypot(f.u - (f.pat.cx || 0), f.v - (f.pat.cy || 0)));
  const part = f.t === 'part', m = f.of || (part && !f.d && mode === 'size') ? 'move' : mode;
  if (f.flip) { if (f.flip.way !== 'top') s += patternMarks(S3, f.flip, BEDF, Math.hypot(ext[0], ext[1])); } else s += gizmo(S3, { mode: m, c, fr, ext, W: spaceOf(f), d: f.d && { ...f.d, z: part ? f.d.h : tall(f.k, f.d) }, up: part ? 0 : wayOf(f), thru: f.thru });
  if (gz?.label) { const p = S3.project(c), w = gz.label.length * 9 + 22, x = clamp(p[0], w / 2 + 4, S3.w - w / 2 - 4), y = clamp(p[1], 24, S3.h - 24); s += `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><rect class="labb" x="${-w / 2}" y="-16" width="${w}" height="30" rx="12"${gz.click ? ' style="fill:#12875a"' : ''}/><text class="lab" y="5">${gz.label}</text></g>`; }
  return s;
}
function movePanel(f, trash) {
  const out = [], part = f.t === 'part', hole = isHole(f), fr = act.page.frame, wall = Math.abs(fr.y[2]) > 0.5, spot = !!f.on.spot;
  if (f.flip) return [...flipPanel(f), tiles(3, dyePanel(f), trash)];
  if (act.fold === 'rep') return inside(act, 'Repeat', patternPanel(f.pat, (k) => change((g) => { const n = newSolidPat(g, k); delete g.pat; Object.assign(g, n); }), (o) => change((g) => { g.pat = { ...g.pat, ...o }; }), spot));
  if (act.fold === 'line' && act.page.where === 'bed' && act.pieces.length && !hole) return inside(act, 'Line up', linePanel(f));
  const m = (part && !f.d && !f.of && mode === 'size') || (f.of && mode === 'turn') ? 'move' : mode;
  out.push(h('div', { class: 'modes' }, options('', m, [['move', 'Move', 'mv'], ...(f.of ? [] : [['turn', 'Turn', 'turn']]), ...(part && !f.d && !f.of ? [] : [['size', 'Size', 'size']])], (k) => { mode = k; panel(); lights(); })));
  const twin = part || (f.on === 'bed' && !hole && f.op !== 'cut'), side = [], lining = act.page.where === 'bed' && act.pieces.length && !hole;
  const fall = () => { const id = act.id; engine.call('drop', before(), f, sizes(f).b[2]).then((r) => { if (act?.id !== id) return; if (r.err) return toast(r.err); if (Math.abs(r.z - (f.z || 0)) < 0.01) return toast('It is already resting.'); change((q) => { q.z = r.z; }); }); };
  const drop = !hole && f.op !== 'cut' && tile('drop', 'Drop it', fall);
  if (m === 'move') {
    const o = part ? f.c : [0, 0, 0], keep = (fn) => (v) => { const was = structuredClone(f); fn(v); placed(was); };
    const nums = [];
    if (!spot) nums.push(num(wall ? 'Sideways' : 'Left and right', f.u + o[0], 1, keep((v) => slideTo(f, structuredClone(f), v - o[0], f.v)), { color: AX[0] }), num(wall ? 'Up and down' : 'Back and front', f.v + o[1], 1, keep((v) => slideTo(f, structuredClone(f), f.u, v - o[1])), { color: AX[1] }));
    nums.push(num(wall || spot ? 'In and out' : 'Up and down', f.z || 0, 1, keep((v) => { f.z = v; }), { color: AX[2] }));
    out.push(h('div', { class: 'nums' }, nums));
    const mid = faceMid();
    side.push(drop, !part && tile('spot', 'New spot', () => { const id = act.id; placing = { move: true, k: f.k, d: { ...f.d }, op: f.op, way: f.way, q: turnOf(f), z: f.z, tool: act.tool }; void id; S3.setModel(act.base); S3.setTool(null); panel(); overlay(); notes(); }), mid && !spot && tile('center', 'Middle', () => { const was = structuredClone(f), c = hasMid(f.pat) && together ? [f.pat.cx || 0, f.pat.cy || 0] : [f.u, f.v]; slideTo(f, was, f.u + mid[0] - c[0], f.v + mid[1] - c[1]); placed(was); }));
  }
  if (m === 'turn') {
    const q = turnOf(f), row = (label, i) => num(label, twistOf(q, axesOf()[i]), 15, (v) => change((g) => setTurn(g, qMul(qAxis(axesOf()[i], v - twistOf(q, axesOf()[i])), q))), { unit: '°', color: AX[i], min: -360, max: 360 });
    out.push(h('div', { class: 'nums' }, row('Spin', 2), row('Tip front to back', 0), row('Tip side to side', 1)));
    side.push(tile('upright', 'Stand straight', () => change((g) => setTurn(g, [0, 0, 0, 1]))), drop);
  }
  if (m === 'size' && f.of) out.push(h('div', { class: 'nums' }, Object.keys(f.e).map((k) => num(DIM[k], f.e[k], 1, (v) => sizeAll(k, v), { color: AX['wdh'.indexOf(k)], min: 0.5 }))), note('Each one changes by itself. If they are not the same size, they all grow or shrink by the same share.'));
  else if (m === 'size') out.push(h('div', { class: 'nums' }, Object.keys(f.d).filter((k) => !(k === 'h' && f.thru)).map((k) => num(hole && k === 'h' ? 'Deep' : DIM[k], f.d[k], 1, (v) => change((g) => { g.d[k] = v; }, true), { color: k === 't' ? null : AX['wdh'.indexOf(k)], min: 0.5 }))));
  if (hole) out.push(options('', f.thru ? 't' : 'd', [['t', 'All the way through'], ['d', 'Part way']], (v) => change((g) => { g.thru = v === 't'; })));
  else if (!part && act.base) out.push(kindPicker(f, f.op === 'cut', f.on !== 'bed', (v) => { const id = act.id, was = structuredClone(f); if ((v === 'cut') === (f.op === 'cut')) { commit(); return update(); } f.op = v === 'cut' ? 'cut' : undefined; f.way = v === 'cut' && f.on !== 'bed' ? 'in' : 'out'; f.z = 0; getTool(f, id).then(() => { if (act?.id !== id) return; if (!f.op) f.z = restZ(f); placed(was); }); }));
  if (!hole && !part && act.base && f.on !== 'bed') out.push(wayPicker(wayOf(f), (v) => { const id = act.id, was = structuredClone(f); f.way = v; f.z = 0; getTool(f, id).then(() => { if (act?.id !== id) return; if (v === 'out' && !f.op) f.z = restZ(f); placed(was); }); }));
  if (m === 'move' && lining) side.push(opener(act, 'line', 'level', 'Line up'));
  // what is used together stands together: where it goes, making more of it, and the piece itself
  out.push(h('div', { class: 'sets' }, tiles(side.filter(Boolean).length > 3 ? 4 : 3, side),
    tiles(3, twin && [tile('copy', 'Copy', onward(f, copyPart)), tile('mirror', 'Mirror', onward(f, mirrorPart))], m === 'move' && opener(act, 'rep', 'circle', 'Repeat', f.pat && f.pat.k !== 'none')),
    tiles(3, part && dyePanel(f), part && f.one && !f.copy && (f.of || cur?.tints.length > 1) && tile('join', 'Join', onward(f, (p) => joinPieces(f.of ? p : [p])), '', { title: f.of ? 'Join into one part' : 'Join to what it touches' }), trash)));
  return out;
}
/** Out of the side, into it, or both. */
const wayPicker = (w, set) => { const up = act.page.frame.n[2] > 0.99; return options('Which way?', { 1: 'out', '-1': 'in', 0: 'both' }[w], [['out', up ? 'Up' : 'Out', 'arrow'], ['in', up ? 'Down' : 'In', 'arrowD'], ['both', 'Both ways', 'arrowB']], set); };
/** Line up with another part: middles or edges, one tap each. */
function linePanel(f) {
  const t = act.pieces.find((q) => q.s === act.mate) || [...act.pieces].sort((a, b) => S.dist([(a.b[0] + a.b[3]) / 2, (a.b[1] + a.b[4]) / 2], midOf(f)) - S.dist([(b.b[0] + b.b[3]) / 2, (b.b[1] + b.b[4]) / 2], midOf(f)))[0], { b } = sizes(f);
  const go = (i, k) => () => { const m = [f.u, f.v], mine = [b[i], (b[i] + b[i + 3]) / 2, b[i + 3]][k], to = [t.b[i], (t.b[i] + t.b[i + 3]) / 2, t.b[i + 3]][k], was = structuredClone(f); m[i] = to - mine; slideTo(f, was, ...m); placed(was); };
  const row = (i, l) => h('div', { class: 'opts', style: '--n:3' }, l.map((n, k) => h('button', { onclick: go(i, k) }, n)));
  return [h('div', { class: 'f' }, h('b', {}, act.pieces.length > 1 ? 'Line up with the part nearest' : 'Line up with the other part'), row(0, ['Left edges', 'Middles', 'Right edges']), h('div', { style: 'height:8px' }), row(1, ['Front edges', 'Middles', 'Back edges'])), f.t === 'part' && !f.one && act.pieces.length > 1 ? note('The blue part is the one it lines up with. Tap another part to choose that instead.') : note('Parts that touch join into one.')].filter(Boolean);
}

// ---------- patterns ----------
/** The same three choices for drawings and solid pieces. */
function patternPanel(p, kind, set, spot) {
  const k = p?.k || 'none', out = [options('Repeat', k, [['none', 'Just one', 'ball'], ...(spot ? [] : [['mirror', 'Mirror', 'mirror']]), ['circle', 'Around', 'circle'], ...(spot ? [] : [['row', 'Row', 'row']])], kind, spot ? 2 : 4)];
  const many = (most) => num('How many', p.n, 1, (v) => set({ n: clamp(Math.round(v), 2, most) }), { unit: '', min: 2, max: most });
  if (k === 'circle') out.push(many(24), !spot && num('Spiral', p.shrink || 0, 10, (v) => set({ shrink: v }), { unit: '%', min: 0, max: 80 }));
  if (k === 'mirror') out.push(options('Mirror which way?', p.way, [['lr', 'Side to side', 'lr'], ['ud', 'Up and down', 'ud'], ['both', 'Both', 'both']], (way) => set({ way })));
  if (k === 'row') out.push(many(12), num('Spacing', p.gap, 1, (gap) => set({ gap }), {}), options('', p.way, [['across', 'Across', 'across'], ['down', 'Up', 'ud']], (way) => set({ way }), 2));
  if (hasMid(p) && !spot) out.push(options('When you drag it', together ? 'all' : 'one', [['all', 'All together'], ['one', 'Just one part']], (v) => { together = v === 'all'; panel(); }), note(k === 'circle' ? 'Drag the pink dot to change the middle.' : 'Drag the pink dot to move the mirror line, or the yellow one to turn it.'));
  return out.filter(Boolean);
}
const lineWay = (p, second) => { const a = ((p.a || 0) * Math.PI) / 180; return (p.way === 'ud') !== !!second ? [Math.cos(a), Math.sin(a)] : [-Math.sin(a), Math.cos(a)]; };
/** A new pattern round the middle, with the shape nudged off the middle if it is sitting right on it. */
function makePat(k, old, c, at, w, d) {
  const o = [...at];
  if (hasMid(old)) c = [old.cx || 0, old.cy || 0];
  if (k === 'none') return { at: o };
  if (k === 'row') return { at: o, pat: { k, n: 3, gap: Math.max(1, Math.round(w * 1.25)), way: 'across' } };
  const size = Math.max(w, d);
  if (k === 'circle' && S.dist(at, c) < size * 0.3) o[1] = c[1] + d * 0.5;
  if (k === 'mirror' && Math.abs(at[0] - c[0]) < w * 0.15) o[0] = c[0] + w * 0.6;
  return { at: o, pat: k === 'circle' ? { k, n: 6, shrink: 0, cx: c[0], cy: c[1] } : { k, way: 'lr', cx: c[0], cy: c[1], a: 0 } };
}
function newSolidPat(f, k) {
  const { b } = sizes(f), w = b[3] - b[0], d = b[4] - b[1], q = act.base?.box, c = f.on === 'bed' || f.on.spot ? (q ? [(q[0] + q[3]) / 2, (q[1] + q[4]) / 2] : [0, 0]) : faceMid() || [0, 0];
  if (f.on.spot) return k === 'circle' ? { pat: { k, n: 6, shrink: 0, cx: c[0], cy: c[1] } } : {};
  const o = f.t === 'part' ? f.c : [0, 0], r = makePat(k, f.pat, c, [f.u + o[0], f.v + o[1]], w, d), out = S.dist(r.at, [f.u + o[0], f.v + o[1]]) > 0.01;
  // solid pieces on top of each other just look like one lump, so they start further out
  if (out && k === 'circle') r.at[1] = c[1] + Math.max(w, d) * 1.2;
  return { u: r.at[0] - o[0], v: r.at[1] - o[1], ...(r.pat && { pat: r.pat }) };
}

// ---------- the drawing page ----------
async function startDraw(on, tool = 'shapes') {
  if (act) await finish(true);
  const s = { id: uid(), t: 'draw', on, paths: [], picks: null, fill: true, how: 'pull', h: on === 'bed' ? 10 : on.board ? 10 : 5 };
  P.feats.push(s); act = { id: s.id, fresh: true };
  sel = null; arm = '';
  return openSketch(P.feats.length - 1, tool);
}
async function openSketch(i, tool) {
  const f = P.feats[i], pg = await engine.call('page', P.feats.slice(0, i), f.on);
  if (!P || P.feats[i] !== f) return;
  if (pg.err) { toast(pg.err); return update(); }
  act = { ...act, id: f.id, page: pg };
  const L = pg.lines.map((l) => ({ c: false, s: l[0], g: l.slice(1).map((p) => ({ t: 'L', p })) }));
  sk = { i, page: pg.frame, where: pg.where, under: L, tool: tool || (f.paths.length ? 'move' : 'shapes'), sel: null, pen: [], cells: [], cur: null, drag: null, by: 3 };
  shut(); if (sk.tool === 'text') await textTool(true); else setTool(sk.tool, true);
  if (!sk) return;
  await build();
  if (!sk) return;
  $('cv').setAttribute('hidden', ''); $('hint').textContent = '';
  await S3.enter(pg.frame, fitView());
  if (!sk) return;
  $('cv').removeAttribute('hidden');
  await cells(); panel();
}
function fitView() {
  const f = P.feats[sk.i], all = [...sk.under, ...f.paths.flatMap(S.repeated)], b = all.length ? S.box(all) : [-42, -42, 42, 42], w = Math.max(24, b[2] - b[0]) * 1.35, hh = Math.max(24, b[3] - b[1]) * 1.45;
  return { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, s: Math.min(S3.w / w, S3.h / hh) };
}
function leaveSketch() { clearTimeout(cellsT); sk = null; $('cv').setAttribute('hidden', ''); $('cv').innerHTML = ''; S3.leave(); }
async function doneSketch() {
  endPen();
  const f = P.feats[sk.i];
  clearTimeout(cellsT);
  await cells();
  if (!sk) return;
  if (f.paths.length && !sk.cells.some((c) => c.on)) { toast(sk.cells.length ? 'Color in at least one area to pull.' : "The shape isn't closed yet. Join the ends, then it fills with color."); return; }
  leaveSketch();
  if (!f.paths.length) { P.feats = P.feats.filter((q) => q !== f); act = null; commit(); return update(); }
  await prepare(); commit(); await update();
}
const page2 = (e) => { const b = $('cv').getBoundingClientRect(), v = S3.view; return [v.x + (e.clientX - b.left - S3.w / 2) / v.s, v.y - (e.clientY - b.top - S3.h / 2) / v.s]; };
const scr = ([x, y]) => { const v = S3.view; return [S3.w / 2 + (x - v.x) * v.s, S3.h / 2 - (y - v.y) * v.s]; };
const paths = () => P.feats[sk.i].paths;
/** The drawing changed: note it for undo and find the closed areas again. */
async function changed(noCommit) {
  const f = P.feats[sk.i];
  if (!noCommit) { f.picks = null; f.fill = true; commit(); }
  drawPage(); panel();
  await cells();
}
let cellsN = 0, cellsT = 0;
async function cells() {
  const me = ++cellsN, f = P.feats[sk.i];
  const c = await engine.call('cells', P.feats.slice(0, sk.i), f.on, f.paths, f.picks, f.fill);
  if (sk && me === cellsN) { const was = sk.joins; sk.cells = c; sk.joins = c.some((z) => z.join); drawPage(); if (was !== sk.joins) panel(); }
}
/** Colored areas that lie against each other become one shape: the lines between them go, the outline stays. */
async function joinUp() {
  endPen();
  const f = P.feats[sk.i], was = f.paths, l = await engine.call('join', P.feats.slice(0, sk.i), f.on, f.paths, f.picks, f.fill);
  if (!sk || P.feats[sk.i] !== f || f.paths !== was) return;
  if (!l) return toast("These couldn't be joined.");
  setPaths(l.map((p) => (p.id ? p : { id: uid(), ...p }))); sk.sel = null;
  if (sk.tool === 'color') setTool('move');
  changed(); toast('Joined into one shape.');
}
const setPaths = (l) => { P.feats[sk.i].paths = l; };
const put = (p) => setPaths(paths().map((q) => (q.id === p.id ? p : q)));
const picked = () => paths().find((p) => p.id === sk.sel);
/** Everything picked in the drawing. The others only count while the first one is still picked. */
const bunch = () => { const ids = sk.also?.of === sk.sel ? sk.also.ids : []; return paths().filter((p) => p.id === sk.sel || ids.includes(p.id)); };
function pickPaths(ids) { sk.sel = ids[0] || null; sk.also = { of: sk.sel, ids: ids.slice(1) }; }
/** Put back several shapes at once. */
const putAll = (l) => l.forEach(put);

/** Is this straight line exactly upright or exactly across? */
const isLevel = (a, b) => S.dist(a, b) > 0.3 && (Math.abs(a[0] - b[0]) < 1e-6 || Math.abs(a[1] - b[1]) < 1e-6);
/** Click a point into place: onto line ends and middles, onto lines, level with the points it is joined to (`from`) or with any other, or onto the grid. */
function snap(q, { from: to = null, skip = null } = {}) {
  const joins = !to ? [] : Array.isArray(to[0]) ? to : [to], from = joins[0];
  sk.mark = null; sk.guides = [];
  if (!snapOn) return q;
  const r = (sk.touch ? 18 : 11) / S3.view.s, spots = [[0, 0]];
  const mine = paths().filter((p) => p.id !== skip);
  for (const p of mine) { for (const n of S.nodes(p)) spots.push(n); for (const { s, g } of S.segs(p)) if (g.t !== 'C') spots.push(S.at(s, g, 0.5)); if (p.gen) spots.push([p.gen.x, p.gen.y]); if (hasMid(p.pat)) spots.push([p.pat.cx || 0, p.pat.cy || 0]); }
  for (const u of sk.under) { const n = S.nodes(u); spots.push(n[0], n[n.length - 1]); if (n.length === 2) spots.push([(n[0][0] + n[1][0]) / 2, (n[0][1] + n[1][1]) / 2]); }
  if (sk.under.length) { const b = S.box(sk.under); spots.push([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]); }
  for (const p of sk.pen) spots.push(p);
  let best = null, bd2 = r;
  for (const p of spots) { if (joins.some((j) => S.dist(p, j) < 1e-6)) continue; const d = S.dist(p, q); if (d < bd2) { bd2 = d; best = p; } }
  if (best) { sk.mark = best; return best; }
  const n = S.nearest([...mine, ...sk.under], q);
  if (n && n.d < r * 0.7) { // slide along the line, but keep level with the last point if that is close
    for (const j of joins) for (const i of [0, 1]) {
      if (Math.abs(q[i] - j[i]) > r) continue;
      let p = n.p;
      for (let k = 0; k < 40 && Math.abs(p[i] - j[i]) > 1e-7; k++) { const t = [...p]; t[i] = j[i]; p = S.nearest([...mine, ...sk.under], t).p; }
      if (Math.abs(p[i] - j[i]) < 1e-4 && S.dist(p, q) < r * 1.5 && S.dist(p, j) > r) { p = [...p]; p[i] = j[i]; sk.mark = p; return p; }
    }
    sk.mark = n.p; return n.p;
  }
  const g = S3.view.s > 14 ? 0.5 : 1, out = q.map((v) => Math.round(v / g) * g);
  const held = [false, false];
  for (const i of [0, 1]) { const j = joins.filter((p) => Math.abs(q[i] - p[i]) < r).sort((a, b) => Math.abs(q[i] - a[i]) - Math.abs(q[i] - b[i]))[0]; if (j) { out[i] = j[i]; held[i] = true; } }
  if (from && !held[0] && !held[1]) {
    const dx = q[0] - from[0], dy = q[1] - from[1];
    if (Math.abs(Math.abs(dx) - Math.abs(dy)) < r && Math.abs(dx) > r) { const k = Math.round((Math.abs(dx) + Math.abs(dy)) / 2 / g) * g; out[0] = from[0] + Math.sign(dx) * k; out[1] = from[1] + Math.sign(dy) * k; held.fill(true); }
  }
  // level with some other point: a thin line shows which
  for (const i of [0, 1]) {
    if (held[i]) continue;
    const p = spots.filter((z) => Math.abs(z[i] - q[i]) < r * 0.6).sort((a, b) => Math.abs(a[i] - q[i]) - Math.abs(b[i] - q[i]) || S.dist(a, q) - S.dist(b, q))[0];
    if (p) { out[i] = p[i]; sk.guides.push({ i, p }); }
  }
  sk.guides = sk.guides.map(({ i, p }) => ({ i, to: p[i], a: Math.min(p[1 - i], out[1 - i]), z: Math.max(p[1 - i], out[1 - i]) }));
  return out;
}

const SKHELP = {
  move: 'Tap a shape to change it. Drag it to move it.', line: 'Tap from corner to corner. Tap the first corner again to close the shape.', curvy: 'Tap dots and a smooth curve runs through them. Tap the first dot again to close the shape.', shapes: '', free: 'Draw with your finger, pen or mouse. Join the ends to close the shape.',
  bend: 'Drag a yellow dot to bend a line. Or tap two spots to make a new curved line.', corner: 'Drag a yellow dot away from its corner to make it round.', trim: 'Tap the bit of line you want to take away.', outline: 'Tap a closed shape to get a matching one around it.', color: 'Tap an area to color it in or leave it out. Colored areas get pulled.', text: 'Type your words, then drag them into place.',
};
function setTool(t, first) {
  if (!first) endPen();
  sk.tool = t; sk.drag = null; sk.piece = null; sk.out = null; sk.cur = null; sk.mark = null;
  if (t !== 'move' && !(t === 'text' && picked()?.words)) sk.sel = null;
  if (t === 'shapes') shapeShelf(); else shut();
  tools(); panel(); notes(); if (!first) drawPage();
}
function addShape(k) {
  const v = sk.under.length ? S.box(sk.under) : null, c = v ? [(v[0] + v[2]) / 2, (v[1] + v[3]) / 2] : [Math.round(S3.view.x), Math.round(S3.view.y)];
  const room = v ? Math.min(v[2] - v[0], v[3] - v[1]) : 0;
  let p = S.shape(k, c[0], c[1]);
  const b = S.box([p]), big = Math.max(b[2] - b[0], b[3] - b[1]);
  let want = room ? Math.min(1, (room * 0.5) / big) : 1;
  for (const q of paths()) { const z = S.box([q]), w = Math.max(z[2] - z[0], z[3] - z[1]); if (Math.hypot((z[0] + z[2]) / 2 - c[0], (z[1] + z[3]) / 2 - c[1]) < 1 && Math.abs(w - big * want) < w * 0.35) want *= 0.5; }
  if (want < 1) { const d = {}; for (const q of ['w', 'h', 'cr', 't']) if (p.gen[q]) d[q] = Math.max(1, Math.round(p.gen[q] * want)); p = S.shape(k, c[0], c[1], d); }
  const f = sk.page, up = f.y[2], low = f.o[2] + S.box([p])[1] * up;
  if (sk.where === 'board' && up > 0.3 && low < 0) p = S.moved(p, { d: [0, Math.ceil(-low / up)] }); // stand it on the table, not through it
  setPaths([...paths(), p]);
  setTool('move'); sk.sel = p.id;
  changed();
}
function endPen() {
  if (!sk) return;
  if (sk.tool === 'line' && sk.pen.length > 1) {
    const pts = sk.pen; sk.pen = [];
    if (curvy) { const q = S.dotted(pts, false), l = S.join(paths(), q), z = l[l.length - 1]; if (!z.c && z.g.length === q.g.length) z.dots = q.dots; setPaths(l); } // joined to another line, it is no longer just dots
    else setPaths(S.join(paths(), { id: uid(), c: false, s: pts[0], g: pts.slice(1).map((p) => ({ t: 'L', p })) }));
    changed();
  }
  sk.pen = []; sk.cur = null;
}
function penPoint(q) {
  const pen = sk.pen, last = pen[pen.length - 1];
  if (last && S.dist(last, q) < 0.05) return;
  const on = sk.tool === 'line' && curvy ? pen.findIndex((p, i) => i && S.dist(p, q) < 1e-6) : -1;
  if (on > 0) { pen[on] = [pen[on][0], pen[on][1], pen[on][2] ? 0 : 1]; sk.cur = null; return drawPage(); } // a dot in the middle turns into a corner, and back
  if (sk.tool === 'line' && pen.length > 2 && S.dist(q, pen[0]) < 1e-6) {
    const pts = pen.slice(); sk.pen = [];
    setPaths([...paths(), curvy ? S.dotted(pts, true) : { id: uid(), c: true, s: pts[0], g: [...pts.slice(1), pts[0]].map((p) => ({ t: 'L', p })) }]);
    return changed();
  }
  pen.push(q);
  if (sk.tool === 'bend' && pen.length === 2) {
    const [a, b] = pen, m = [(a[0] + b[0]) / 2 - (b[1] - a[1]) * 0.3, (a[1] + b[1]) / 2 + (b[0] - a[0]) * 0.3];
    sk.pen = [];
    setPaths(S.join(paths(), { id: uid(), c: false, s: a, g: [{ t: 'A', m, p: b }] }));
    return changed();
  }
  // a line that ends on another loose end joins up with it
  if (sk.tool === 'line' && pen.length > 1 && paths().some((p) => !p.c && [p.s, p.g[p.g.length - 1].p].some((z) => S.dist(z, q) < 1e-6))) return endPen();
  drawPage(); panel(); notes();
}
/** Straight or curvy. A line that was begun goes on from its last dot. */
function setCurvy(v) {
  const last = sk.pen.length > 1 && sk.pen[sk.pen.length - 1];
  endPen(); curvy = v;
  if (last) sk.pen = [[last[0], last[1]]];
  drawPage(); panel(); notes();
}
/** Yellow dots of the current tool: what can be dragged on the page. */
function dots() {
  const out = [];
  if (sk.tool === 'bend') paths().forEach((p) => !p.words && S.segs(p).forEach(({ s, g, i }) => g.t !== 'C' && out.push({ p: S.at(s, g, 0.5), do: 'bend', path: p, i })));
  if (sk.tool === 'corner') paths().forEach((p) => !p.words && S.corners(p).forEach((c) => out.push({ p: c.c, do: 'corner', path: p, i: c.i, k: c })));
  const q = (sk.tool === 'move' || sk.tool === 'text') && picked();
  if (q) {
    if (hasMid(q.pat)) { const { cx = 0, cy = 0 } = q.pat; out.push({ p: [cx, cy], do: 'mid', path: q }); if (q.pat.k === 'mirror') { const [x, y] = lineWay(q.pat), l = Math.min(S3.w, S3.h) * 0.36 / S3.view.s; out.push({ p: [cx + x * l, cy + y * l], do: 'mturn', path: q }); } }
    const all = bunch(), b = S.box(all), pad = 26 / S3.view.s;
    out.push({ p: [b[2] + pad, b[1] - pad], do: 'size', path: q, box: b, y: 1, ic: 'size' }, { p: [(b[0] + b[2]) / 2, b[3] + pad * 1.3], do: 'turn', path: q, box: b, y: 1 });
    if (all.length > 1) return out;
    if (q.dots) q.dots.forEach((p, i) => out.push({ p, do: 'node', path: q, i, w: !p[2] }));
    else if (S.segs(q).length <= 14 && !q.words && !(q.gen && ['circle', 'slot', 'round', 'half', 'pie'].includes(q.gen.k)) && !q.g.every((g) => g.t === 'C')) S.nodes(q).forEach((p, i) => out.push({ p, do: 'node', path: q, i, w: 1 }));
  }
  return out;
}
function drawPage() {
  if (!sk || !S3.view) return;
  const v = S3.view, W = S3.w, H = S3.h, out = [], g = 10 * (v.s < 2 ? 5 : 1);
  const x0 = Math.ceil((v.x - W / 2 / v.s) / g) * g, y0 = Math.ceil((v.y - H / 2 / v.s) / g) * g, P2 = ([x, y]) => { const q = scr([x, y]); return `${q[0].toFixed(1)} ${q[1].toFixed(1)}`; };
  for (let x = x0; x < v.x + W / 2 / v.s; x += g) { const a = scr([x, 0])[0]; out.push(`<line class="gridl${x % 50 ? '' : ' b'}" x1="${a}" x2="${a}" y1="0" y2="${H}"/>`); }
  for (let y = y0; y < v.y + H / 2 / v.s; y += g) { const a = scr([0, y])[1]; out.push(`<line class="gridl${y % 50 ? '' : ' b'}" y1="${a}" y2="${a}" x1="0" x2="${W}"/>`); }
  const D = (pts, c) => 'M' + pts.map(P2).join('L') + (c ? 'Z' : '');
  sk.cells.forEach((c) => { if (c.on || sk.tool === 'color') out.push(`<path class="cell${c.on ? '' : ' off'}" d="${c.loops.map((l) => D(l, true)).join('')}"/>`); });
  if (sk.where === 'board' && sk.page.y[2] > 0.3 && Math.abs(sk.page.x[2]) < 1e-6) { const a = scr([0, -sk.page.o[2] / sk.page.y[2]])[1]; out.push(`<line class="under" x1="0" x2="${W}" y1="${a}" y2="${a}"/><text class="tab" x="14" y="${a - 8}">Table</text>`); }
  sk.under.forEach((u) => out.push(`<path class="under" d="${D(S.points(u))}"/>`));
  paths().forEach((p) => S.repeated(p).forEach((q, i) => {
    const on = p.id === sk.sel || (sk.also?.of === sk.sel && sk.also.ids.includes(p.id)) ? ' on' : '', rep = i ? ' rep' : '';
    if (!p.words) return out.push(`<path class="pl${on}${rep}" d="${D(S.points(q), q.c)}"/>`);
    out.push(`<path class="pl let${on}${rep}" d="${S.letters(q).map((l) => D(S.points(l), true)).join('')}"/>`);
    if (on && !i) out.push(`<path class="pl box" d="${D(S.points(q), true)}"/>`);
  }));
  const pat = picked()?.pat;
  if (pat?.k === 'mirror') for (const k of pat.way === 'both' ? [0, 1] : [0]) { const [x, y] = lineWay(pat, k), c = [pat.cx || 0, pat.cy || 0]; out.push(`<path class="mir" d="${D([[c[0] - x * 2000, c[1] - y * 2000], [c[0] + x * 2000, c[1] + y * 2000]])}"/>`); }
  if (sk.piece) out.push(`<path class="pl cut" d="${D(S.points({ c: false, s: sk.piece.show.s, g: [sk.piece.show.g] }))}"/>`);
  if (sk.ink) out.push(`<path class="pl pen" d="${D(sk.ink)}"/>`);
  const lab = (a, b, t, cls = '') => { const w = t.length * 9 + 18, [x0, y] = scr([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]), x = x0 + (Math.abs(a[0] - b[0]) < 1e-6 && cls ? w / 2 + 12 : 0); return `<g transform="translate(${x.toFixed(1)} ${(y - (Math.abs(a[0] - b[0]) < 1e-6 && cls ? 0 : 24)).toFixed(1)})"><rect class="labb${cls}" x="${-w / 2}" y="-14" width="${w}" height="26" rx="10"/><text class="lab" y="5">${t}</text></g>`; };
  if (sk.pen.length) {
    const l = sk.cur ? [...sk.pen, sk.cur] : sk.pen;
    const bent = curvy && sk.tool === 'line';
    out.push(`<path class="pl pen" d="${D(bent && l.length > 1 ? S.points(S.dotted(l, false)) : l)}"/>`);
    if (!bent) l.forEach((p, i) => { if (i && isLevel(l[i - 1], p)) out.push(`<path class="level" d="${D([l[i - 1], p])}"/>`); });
    out.push(...sk.pen.map((p, i) => { const q = scr(p); return p[2] ? `<rect class="dot" x="${q[0] - 5}" y="${q[1] - 5}" width="10" height="10"/>` : `<circle class="dot${i ? '' : ' y'}" cx="${q[0]}" cy="${q[1]}" r="${i ? 5 : 9}"/>`; }));
    if (sk.cur) { const a = sk.pen[sk.pen.length - 1]; if (S.dist(a, sk.cur) > 0.5) out.push(lab(a, sk.cur, `${fmt(S.dist(a, sk.cur))} mm`, isLevel(a, sk.cur) ? ' lv' : '')); }
  }
  const green = (a, b) => out.push(`<path class="level" d="${D([a, b])}"/>`);
  if (sk.cur || sk.drag) for (const g of sk.guides || []) out.push(`<path class="guide" d="${D(g.i ? [[g.a, g.to], [g.z, g.to]] : [[g.to, g.a], [g.to, g.z]])}"/>`);
  if (sk.drag?.do === 'node' && sk.drag.go) { const p = paths().find((z) => z.id === sk.drag.path.id), at = p && (p.dots ? p.dots : S.nodes(p))[sk.drag.i]; if (at && !p.dots) for (const { s, g } of S.segs(p)) if (g.t === 'L' && isLevel(s, g.p) && (S.dist(s, at) < 1e-6 || S.dist(g.p, at) < 1e-6)) green(s, g.p); }
  if (sk.mark && (sk.cur || sk.drag)) { const q = scr(sk.mark); out.push(`<circle class="snapm" cx="${q[0]}" cy="${q[1]}" r="13"/>`); }
  for (const d of dots()) {
    const q = scr(d.p);
    if (d.do === 'size') out.push(`<g transform="translate(${q[0]} ${q[1]})"><circle class="dot y" r="13"/><path d="M-5-5L5 5M5 0v5h-5M-5 0v-5h5" fill="none" stroke="#14213d" stroke-width="2.4" stroke-linecap="round"/></g>`);
    else if (d.do === 'mid') out.push(`<g transform="translate(${q[0]} ${q[1]})"><circle class="dot p" r="14"/><path d="M-7 0H7M0-7V7" stroke="#fff" stroke-width="2.600" stroke-linecap="round"/></g>`);
    else if (d.do === 'turn' || d.do === 'mturn') out.push(`<g transform="translate(${q[0]} ${q[1]})"><circle class="dot y" r="13"/><path d="M5-3a6 6 0 1 0 1 4M6-7v5h-5" fill="none" stroke="#14213d" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></g>`);
    else out.push(`<circle class="dot${d.w ? '' : ' y'}" cx="${q[0]}" cy="${q[1]}" r="${d.w ? 7 : 9}"/>`);
  }
  if (sk.drag?.label) out.push(lab(sk.drag.label[0], sk.drag.label[0], sk.drag.label[1]));
  $('cv').innerHTML = out.join('');
}
const fingers = new Map();
let pinch = null;
function pageDown(e) {
  if (!sk || (e.button && e.button !== 1 && e.button !== 2)) return;
  e.preventDefault();
  document.activeElement?.blur?.();
  const cv = $('cv');
  try { cv.setPointerCapture(e.pointerId); } catch { /* gone already */ }
  fingers.set(e.pointerId, [e.clientX, e.clientY]);
  sk.touch = touchy(e);
  if (fingers.size === 2) { // two fingers move and zoom the page, whatever the tool
    if (sk.drag?.was) setPaths(sk.drag.was);
    sk.drag = null; sk.ink = null; sk.cur = null;
    const [a, b] = [...fingers.values()];
    pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], v: { ...S3.view } };
    return;
  }
  if (fingers.size > 2) return;
  const q = page2(e), near = (sk.touch ? 24 : 13) / S3.view.s, t = sk.tool, start = { e: [e.clientX, e.clientY], q, was: structuredClone(paths()) };
  if (e.button) { sk.drag = { do: 'pan', ...start, v: { ...S3.view } }; return; }
  const dot = dots().map((d) => ({ d, r: S.dist(d.p, q) })).filter((z) => z.r < near).sort((a, b) => a.r - b.r)[0]?.d;
  if (dot) { sk.drag = { ...start, ...dot, from: structuredClone(dot.path), all: structuredClone(bunch()) }; if (!P.feats[sk.i].picks) sk.cells = []; return; }
  if (t === 'free') { sk.ink = [q]; sk.drag = { do: 'ink', ...start }; return; }
  if (t === 'line' || t === 'bend') { sk.cur = snap(q, { from: sk.pen[sk.pen.length - 1] }); sk.drag = { do: 'pen', ...start }; return drawPage(); }
  if (t === 'move' || t === 'shapes' || t === 'text') {
    // any copy in a pattern can be picked up
    const E = paths().flatMap((p) => S.repeated(p).map((z, c) => ({ z, p, c }))), n = S.nearest(E.map((o) => o.z), q);
    let got = n && n.d < near ? E[n.k] : null;
    if (!got) { const l = E.filter((o) => o.z.c && insidePath(o.z, q)); got = l.find((o) => o.p.id === sk.sel) || l.sort((a, b) => areaBox(a.z) - areaBox(b.z))[0]; }
    const hit = got?.p;
    if (hit) { if (t === 'shapes') { sk.tool = 'move'; shut(); tools(); }
      const ids = bunch().map((p) => p.id), had = ids.includes(hit.id), add = more(e);
      if (add && had) { pickPaths(ids.filter((k) => k !== hit.id)); drawPage(); return panel(); }
      if (add) pickPaths([...ids, hit.id]); else if (!had) pickPaths([hit.id]);
      const all = structuredClone(bunch()); start.all = all; start.only = !add && had && all.length > 1 && hit.id;
      sk.drag = { do: 'shift', ...start, path: hit, from: structuredClone(hit), box: S.box([hit]), seen: all.length > 1 ? S.box(all) : S.box([got.z]), m: S.hasPat(hit) ? copies(hit)[got.c] : [1, 0, 0, 1, 0, 0] }; if (t === 'text' && !hit.words) { sk.tool = 'move'; tools(); } drawPage(); return; }
  }
  sk.drag = { do: 'pan', ...start, v: { ...S3.view } };
}
const insidePath = (p, [x, y]) => { const l = S.points(p); let c = false; for (let i = 0, j = l.length - 1; i < l.length; j = i++) { const a = l[i], b = l[j]; if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
const areaBox = (p) => { const b = S.box([p]); return (b[2] - b[0]) * (b[3] - b[1]); };
/** Where the middle of a dragged shape goes: `c` is where it began. */
function onto(q, c, D) {
  sk.mark = null; sk.guides = [];
  if (!snapOn) return q;
  const r = (sk.touch ? 16 : 9) / S3.view.s, g = S3.view.s > 14 ? 0.5 : 1, others = paths().filter((p) => !(D.all || [D.path]).some((z) => z.id === p.id)), T = others.flatMap(S.repeated).map((p) => S.box([p]));
  if (sk.under.length) T.push(S.box(sk.under));
  T.push([0, 0, 0, 0]);
  const spots = [...others.flatMap((p) => [...S.nodes(p), ...(p.gen ? [[p.gen.x, p.gen.y]] : [])]), ...T.map((b) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2])], hit = spots.map((p) => [S.dist(p, q), p]).filter((z) => z[0] < r).sort((a, b) => a[0] - b[0])[0]?.[1];
  const at = hit || q, { out, guides } = levelled(D.seen, T, at[0] - c[0], at[1] - c[1], hit ? 1e-6 : r, (v, i) => (hit ? v : Math.round((v + c[i]) / g) * g - c[i]));
  sk.mark = hit || null; sk.guides = guides;
  return [c[0] + out[0], c[1] + out[1]];
}
function pageMove(e) {
  if (!sk) return;
  if (fingers.has(e.pointerId)) fingers.set(e.pointerId, [e.clientX, e.clientY]);
  if (pinch) {
    if (fingers.size < 2) return;
    const [a, b] = [...fingers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], r = $('cv').getBoundingClientRect(), s = clamp((pinch.v.s * d) / pinch.d, 0.8, 60);
    const px = pinch.v.x + (pinch.m[0] - r.left - S3.w / 2) / pinch.v.s, py = pinch.v.y - (pinch.m[1] - r.top - S3.h / 2) / pinch.v.s;
    S3.view = { s, x: px - (m[0] - r.left - S3.w / 2) / s, y: py + (m[1] - r.top - S3.h / 2) / s };
    return S3.look2D();
  }
  const q = page2(e), D = sk.drag;
  if (!D) {
    if (sk.tool === 'trim') { const z = S.pieceAt(paths(), q, others()); sk.piece = z && !paths()[z.k].words && z.d < 14 / S3.view.s ? z : null; drawPage(); } else if ((sk.tool === 'line' || sk.tool === 'bend') && !touchy(e)) { sk.cur = snap(q, { from: sk.pen[sk.pen.length - 1] }); drawPage(); }
    return;
  }
  const far = Math.hypot(e.clientX - D.e[0], e.clientY - D.e[1]);
  if (!D.go && far < 5) return;
  D.go = true;
  const d = [q[0] - D.q[0], q[1] - D.q[1]];
  if (D.do === 'pan') { S3.view = { ...D.v, x: D.v.x - (e.clientX - D.e[0]) / D.v.s, y: D.v.y + (e.clientY - D.e[1]) / D.v.s }; return S3.look2D(); }
  if (D.do === 'ink') { for (const c of e.getCoalescedEvents?.() || [e]) { const z = page2(c), l = sk.ink[sk.ink.length - 1]; if (S.dist(z, l) > 1.5 / S3.view.s) sk.ink.push(z); } }
  if (D.do === 'pen') sk.cur = snap(q, { from: sk.pen[sk.pen.length - 1] });
  if (D.do === 'shift') { // the middle clicks onto points; otherwise its middle and edges click level with the other shapes, each way by itself
    const c0 = D.from.gen ? [D.from.gen.x, D.from.gen.y] : [(D.box[0] + D.box[2]) / 2, (D.box[1] + D.box[3]) / 2], [a, b, k, l, ox, oy] = D.m, c = [a * c0[0] + k * c0[1] + ox, b * c0[0] + l * c0[1] + oy], to = onto([c[0] + d[0], c[1] + d[1]], c, D);
    let v = [to[0] - c[0], to[1] - c[1]];
    if (D.all.length > 1) { putAll(D.all.map((p) => slid(p, v, true))); return drawPage(); }
    const all = together && S.hasPat(D.from), Q = a * l - b * k;
    if (!all) v = [(l * v[0] - k * v[1]) / Q, (a * v[1] - b * v[0]) / Q];
    put(slid(D.from, v, all));
  }
  const same = (o) => putAll((D.all?.length > 1 ? D.all.filter((p) => p.pat) : [D.from]).map((p) => ({ ...p, pat: { ...p.pat, ...o } }))); // shapes picked together share their pattern
  if (D.do === 'mid') { const [cx, cy] = snap(q, { skip: D.path.id }); same({ cx, cy }); }
  if (D.do === 'mturn') { let a = (Math.atan2(q[1] - (D.from.pat.cy || 0), q[0] - (D.from.pat.cx || 0)) * 180) / Math.PI - (D.from.pat.way === 'ud' ? 0 : 90); a = snapOn ? Math.round(a / 15) * 15 : Math.round(a); a = ((((a + 90) % 180) + 180) % 180) - 90; same({ a }); D.label = [[D.from.pat.cx || 0, D.from.pat.cy || 0], `${a}°`];
  }
  if (D.do === 'node' && D.from.dots) { const to = snap(q, { skip: D.path.id }); put(S.dotted(D.from.dots.map((d, i) => (i === D.i ? [...to.slice(0, 2), d[2]] : d)), D.from.c, { id: D.from.id, ...(D.from.pat && { pat: D.from.pat }) })); } else if (D.do === 'node') { const n = S.nodes(D.from), k = n.length; put(S.moveNode(D.from, D.i, snap(q, { skip: D.path.id, from: [[D.i - 1, D.i > 0], [D.i + 1, D.i < k - 1]].flatMap(([j, ok]) => (ok || D.from.c ? [n[(j + k) % k]] : [])) }))); }
  if (D.do === 'bend') { sk.mark = null; const p = S.bend(D.from, D.i, q, 6 / S3.view.s); put(p); D.label = null; }
  if (D.do === 'corner') { const r = Math.max(0, Math.round(S.dist(q, D.k.c) * 0.8 * 2) / 2), p = r > 0.2 && S.roundCorner(D.from, D.i, r); put(p || D.from); D.label = p ? [D.k.c, `${fmt(Math.min(r, D.k.room * Math.tan(D.k.half)))} mm`] : null; }
  if (D.do === 'size') {
    const many = D.all.length > 1, b = D.box, o = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], g = many ? null : D.from.gen;
    let k = Math.max(0.05, S.dist(q, o) / S.dist(D.p, o));
    if (snapOn && g) k = Math.max(1, Math.round(g.w * k)) / g.w;
    if (many && snapOn) k = Math.max(1, Math.round((b[2] - b[0]) * k)) / (b[2] - b[0]);
    const l = D.all.map((z) => { const p = S.moved(z, { k, o: g ? [g.x, g.y] : o }); if (p.words) p.words = { ...p.words, auto: undefined }; return p; });
    putAll(l); const z = S.box(l); D.label = [[(z[0] + z[2]) / 2, z[1]], `${fmt(z[2] - z[0])} × ${fmt(z[3] - z[1])} mm`];
  }
  if (D.do === 'turn') {
    const many = D.all.length > 1, b = D.box, o = D.from.gen && !many ? [D.from.gen.x, D.from.gen.y] : [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
    let a = ((Math.atan2(q[1] - o[1], q[0] - o[0]) - Math.atan2(D.q[1] - o[1], D.q[0] - o[0])) * 180) / Math.PI;
    if (snapOn) { const r0 = many ? 0 : D.from.gen?.r || 0; const t = Math.round((a + r0) / 15) * 15; a = t - r0; }
    putAll(D.all.map((p) => S.moved(p, { deg: a, o }))); D.label = [o, `${Math.round(((a % 360) + 360) % 360)}°`];
  }
  drawPage();
}
function pageUp(e) {
  if (!sk) return fingers.clear();
  fingers.delete(e.pointerId);
  if (pinch) { if (!fingers.size) pinch = null; return; }
  const D = sk.drag, q = page2(e);
  sk.drag = null;
  if (!D) return;
  if (D.do === 'ink') { const pts = sk.ink; sk.ink = null; const p = pts.length > 4 && S.freehand(pts); if (p) { setPaths(S.join(paths(), snapEnds(p))); return changed(); } return drawPage(); }
  if (D.do === 'pen') { const z = snap(q, { from: sk.pen[sk.pen.length - 1] }); if (touchy(e)) sk.cur = null; if (D.go && !sk.pen.length) penPoint(snap(D.q)); return penPoint(z); }
  if (D.go && D.do !== 'pan') return changed();
  if (D.do === 'node' && D.from.dots) { put(S.dotted(D.from.dots.map((d, i) => (i === D.i ? [d[0], d[1], d[2] ? 0 : 1] : d)), D.from.c, { id: D.from.id, ...(D.from.pat && { pat: D.from.pat }) })); return changed(); }
  if (D.go) return;
  if (sk.tool === 'trim') { const z = S.pieceAt(paths(), q, others()); sk.piece = null; if (z && !paths()[z.k].words && z.d < (sk.touch ? 24 : 14) / S3.view.s) { setPaths(S.trim(paths(), z)); return changed(); } }
  if (sk.tool === 'outline') {
    const n = S.nearest(paths(), q), hit = (n && n.d < (sk.touch ? 24 : 13) / S3.view.s && paths()[n.k].c && paths()[n.k]) || paths().filter((p) => p.c && insidePath(p, q)).sort((a, b) => areaBox(a) - areaBox(b))[0];
    if (hit?.words) return toast('Words can\'t have an outline yet. Tap a shape.');
    if (hit) { sk.out = { src: S.whole(hit), ids: [] }; return outline(sk.by).then(() => changed()); }
    toast('Tap a closed shape.');
  }
  if (sk.tool === 'color') {
    const inC = (c) => c.loops.reduce((k, l) => k + insidePath({ c: true, s: l[0], g: l.slice(1).map((p) => ({ t: 'L', p })) }, q), 0) === 1, c = sk.cells.find(inC);
    if (c) { c.on = !c.on; P.feats[sk.i].picks = sk.cells.filter((z) => z.on).map((z) => z.at); commit(); drawPage(); return cells(); }
  }
  if (D.only) pickPaths([D.only]);
  if (sk.tool === 'move' || sk.tool === 'text') { if (D.do === 'pan' && sk.tool === 'move') sk.sel = null; if (!sk.cells.length) cells(); drawPage(); panel(); }
}
/** Loose freehand ends click onto nearby line ends. */
function snapEnds(p) {
  if (p.c) return p;
  const e = p.g[p.g.length - 1], a = snap(p.s), b = snap(e.p); sk.mark = null;
  p.g[0].a = [p.g[0].a[0] + a[0] - p.s[0], p.g[0].a[1] + a[1] - p.s[1]]; p.s = a;
  e.b = [e.b[0] + b[0] - e.p[0], e.b[1] + b[1] - e.p[1]]; e.p = b;
  return p;
}
/** Lines that a trim can stop at but not remove: the face's outline, and every copy a pattern makes. */
const others = () => [...sk.under, ...paths().flatMap((p) => (p.words ? S.repeated(p).flatMap(S.letters) : S.repeated(p).slice(1)))];
/** Slide a shape. In one piece, its pattern's middle goes along. */
const slid = (p, d, all) => { const q = S.moved(p, { d }); return all && hasMid(p.pat) ? { ...q, pat: { ...p.pat, cx: (p.pat.cx || 0) + d[0], cy: (p.pat.cy || 0) + d[1] } } : q; };
function newPat(p, k) {
  const b = S.box([p]), u = sk.under.length ? S.box(sk.under) : [0, 0, 0, 0], c = p.gen ? [p.gen.x, p.gen.y] : [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  const r = makePat(k, p.pat, [(u[0] + u[2]) / 2, (u[1] + u[3]) / 2], c, b[2] - b[0], b[3] - b[1]);
  const room = Math.min(u[2] - u[0], u[3] - u[1]), m = r.pat && [r.pat.cx, r.pat.cy];
  if (k === 'circle' && S.dist(c, m) < 1 && Math.max(b[2] - b[0], b[3] - b[1]) < room * 0.25) r.at[1] = m[1] + room * 0.32; // small ones on a side start as a ring, not a clump
  return { ...S.moved(p, { d: [r.at[0] - c[0], r.at[1] - c[1]] }), pat: r.pat };
}

// ---------- words ----------
async function textTool(first) {
  const go = () => { if (!sk) return; setTool('text', first); if (innerWidth > 760) $('txt')?.focus(); };
  if (FONTS) return go();
  busy(true, 'Getting the letters');
  try { await loadFonts(); } catch { toast('The letters could not be loaded. Check the internet and try again.'); if (first && sk) setTool('shapes', true); return; } finally { busy(false); }
  go();
}
/** Letters start out filling a good part of the page, and shrink to fit while typing. */
function setWords(p, o) {
  const w = { ...p.words, ...o }, loops = textLoops(w), at = S.wordAt(p);
  if (!loops.length) return;
  const b = bounds(loops.map((l) => flatten(l, [1, 0, 0, 1, 0, 0], 0.05)));
  put(S.wordPath(w, loops, { id: p.id, c: at.c, deg: at.deg, k: w.auto ? Math.min(w.auto[0] / b.w, w.auto[1] / b.h) : at.k, pat: p.pat }));
}
function typeWords(value) {
  const text = cleanText(value), p = paths().find((q) => q.id === sk.word);
  if (!text.trim() || !textLoops({ ...word, text }).length) { if (p) { sk.gone = p; setPaths(paths().filter((q) => q !== p)); } } else if (p) setWords(p, { text });
  else {
    const u = sk.under.length ? S.box(sk.under) : null, c = u ? [(u[0] + u[2]) / 2, (u[1] + u[3]) / 2] : [Math.round(S3.view.x), Math.round(S3.view.y)], room = u ? [(u[2] - u[0]) * 0.8, (u[3] - u[1]) * 0.6] : [70, 24];
    const q = sk.gone ? { ...sk.gone } : S.wordPath({ text, font: word.font, bend: 0, gap: 0, auto: room }, textLoops({ text, font: word.font, bend: 0, gap: 0 }), { c });
    const f = P.feats[sk.i];
    if (!f.paths.length && act?.fresh && Math.abs(f.h) >= 5) f.h = f.on === 'bed' ? 3 : 1.5;
    sk.gone = null; sk.word = q.id; setPaths([...paths(), q]); sk.sel = q.id; setWords(q, { text });
  }
  P.feats[sk.i].picks = null;
  drawPage(); clearTimeout(cellsT); cellsT = setTimeout(() => sk && cells(), 220);
}
function wordPanel(p) {
  sk.word = p?.id || null;
  if (!FONTS) { loadFonts().then(() => sk && panel(), () => {}); return [note('Getting the letters')]; }
  const box = h('textarea', { id: 'txt', rows: Math.min(3, (p?.words.text.split('\n').length || 1) + 1), maxlength: 60, placeholder: 'Type here', 'aria-label': 'Your words', autocomplete: 'off', spellcheck: 'false' }), now = () => paths().find((q) => q.id === sk?.word);
  box.value = p?.words.text || '';
  box.addEventListener('input', () => typeWords(box.value));
  box.addEventListener('change', () => { commit(); setTimeout(() => { if (sk && box.isConnected && document.activeElement !== box) panel(); }, 250); });
  const out = [h('div', { class: 'f' }, box, h('div', { class: 'pics' }, Object.entries(PICS).map(([c, k]) => h('button', { 'aria-label': `Add a ${SHAPES[k][0].toLowerCase()}`, html: `<svg viewBox="-.6 -.6 1.200 1.200"><path d="${pathD(SHAPES[k][1])}" fill="currentColor" fill-rule="evenodd"/></svg>`, onclick: () => { box.setRangeText(c, box.selectionStart, box.selectionEnd, 'end'); typeWords(box.value); commit(); if (!p) panel(); } }))))];
  if (p) {
    const cap = 0.02 * (FONTS[p.words.font] || FONTS.round).cap, set = (o) => { const q = now(); if (q) { setWords(q, o); drawPage(); } }, end = { end: () => changed() };
    out.push(slider('Letter size', S.wordAt(p).k * cap, 2, 60, 0.5, (v) => { const q = now(); if (q) { const a = S.wordAt(q); put(S.moved({ ...q, words: { ...q.words, auto: undefined } }, { k: v / cap / a.k, o: a.c })); drawPage(); } }, end));
    out.push(slider('Bend', p.words.bend, -100, 100, 2, (v) => set({ bend: Math.abs(v) < 5 ? 0 : v }), { ...end, unit: '' }), slider('Letter spacing', p.words.gap, -10, 60, 1, (v) => set({ gap: v }), { ...end, unit: '' }));
  }
  out.push(h('div', { class: 'f' }, h('div', { class: 'opts fonts', role: 'group', 'aria-label': 'Letters' }, Object.entries(FONTS).map(([k, f]) => {
    const L = textLoops({ text: 'Abc', font: k }), b = bounds(L.map((l) => flatten(l, [1, 0, 0, 1, 0, 0], 0.1))), on = k === (p?.words.font || word.font);
    return h('button', { class: on ? 'on' : '', 'aria-pressed': String(on), html: `<svg viewBox="${b.x0} ${b.y0} ${b.w} ${b.h}"><path d="${pathD(L)}" fill="currentColor"/></svg>`, onclick: () => { word.font = k; const q = now(); if (q) { setWords(q, { font: k }); changed(); } else panel(); } }, h('span', {}, f.name));
  }))));
  return out;
}
async function outline(by) {
  sk.by = by;
  const o = sk.out;
  if (!o) return;
  const l = Math.abs(by) < 0.1 ? [] : await engine.call('outline', o.src, by);
  if (!sk || sk.out !== o) return;
  setPaths([...paths().filter((p) => !o.ids.includes(p.id)), ...l.map((p) => ({ ...p, id: uid(), ...(o.src.pat && { pat: o.src.pat }) }))]);
  o.ids = paths().slice(-l.length || paths().length).map((p) => p.id);
  if (!l.length) { o.ids = []; if (Math.abs(by) >= 0.1) toast("There's no room for an outline that far in."); }
  drawPage();
}
function pageWheel(e) {
  e.preventDefault();
  const q = page2(e), s = clamp(S3.view.s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), 0.8, 60), b = $('cv').getBoundingClientRect();
  S3.view = { s, x: q[0] - (e.clientX - b.left - S3.w / 2) / s, y: q[1] + (e.clientY - b.top - S3.h / 2) / s };
  S3.look2D();
}

// ---------- a page at any tilt ----------
async function openBoard(on, p) {
  arm = ''; sel = null;
  const pg = await engine.call('page', P.feats, on);
  if (pg.err) return toast(pg.err);
  const f = pg.frame, d = f.o.map((o, i) => p[i] - o), u = f.x.reduce((s, v, i) => s + v * d[i], 0), v = f.y.reduce((s, z, i) => s + z * d[i], 0);
  bd = { base: { p: on3(f, [Math.round(u), Math.round(v)]), x: f.x, y: f.y, n: f.n }, tilt: 90, turn: 0, lift: 0 };
  boardFrame(); panel(); tools(); notes(); overlay();
}
function boardFrame() {
  const { base: b, tilt, turn, lift } = bd, r = (d) => (d * Math.PI) / 180, mix = (a, ka, c, kc) => a.map((v, i) => v * ka + c[i] * kc);
  const x = mix(b.x, Math.cos(r(turn)), b.y, Math.sin(r(turn))), y0 = mix(b.y, Math.cos(r(turn)), b.x, -Math.sin(r(turn)));
  bd.frame = { o: b.p.map((v, i) => v + b.n[i] * lift), x, y: mix(y0, Math.cos(r(tilt)), b.n, Math.sin(r(tilt))), n: mix(b.n, Math.cos(r(tilt)), y0, -Math.sin(r(tilt))) };
  S3.setBoard(bd.frame); overlay();
}
function closeBoard() { if (!bd) return; bd = null; S3.setBoard(null); }

// ---------- shelves ----------
function shut() { $('shelf').hidden = true; delete $('shelf').dataset.k; }
function shelf(k, ...kids) { if ($('shelf').dataset.k === k && !$('shelf').hidden) { shut(); tools(); return; } $('shelf').dataset.k = k; $('shelf').replaceChildren(...kids.flat()); $('shelf').hidden = false; $('shelf').scrollTop = 0; }
const mini = (k) => { const p = S.shape(k, 0, 0), b = S.box([p]), m = Math.max(b[2] - b[0], b[3] - b[1]) * 1.12, x = (b[0] + b[2]) / 2, y = (b[1] + b[3]) / 2; return `<svg viewBox="${x - m / 2} ${-y - m / 2} ${m} ${m}"><path transform="scale(1 -1)" d="${S.svgD(p)}" fill="#2450d8"/></svg>`; };
function shapeShelf() {
  shut();
  shelf('shapes', h('h3', {}, 'Pick a shape'), Object.entries(S.KINDS).map(([k, s]) => h('button', { html: mini(k), onclick: () => addShape(k) }, h('span', {}, s.name))));
}
const SOLID = {
  box: ['Box', { w: 30, d: 30, h: 20 }], cylinder: ['Cylinder', { w: 30, h: 20 }], ball: ['Ball', { w: 30 }], cone: ['Cone', { w: 30, h: 30 }], pyramid: ['Pyramid', { w: 30, d: 30, h: 26 }], wedge: ['Wedge', { w: 30, d: 30, h: 20 }],
  halfball: ['Half ball', { w: 30 }], donut: ['Donut', { w: 36, t: 10 }], tube: ['Tube', { w: 30, h: 20, t: 3 }], egg: ['Egg', { w: 26, h: 34 }],
};
const HOLE = { screw: ['Screw hole', { w: 4.5, h: 10 }], round: ['Key ring hole', { w: 5, h: 10 }] };
const DIM = { w: 'Wide', d: 'Deep', h: 'Tall', t: 'Thick' };
function solidShelf() {
  const make = (k, [, d]) => () => pickUp({ k, d: { ...d }, ...(HOLE[k] && { thru: true }) });
  const row = (o) => Object.entries(o).map(([k, d]) => h('button', { html: icon(k === 'round' ? 'holeR' : k), onclick: make(k, d) }, h('span', {}, d[0])));
  shelf('solid', h('h3', {}, sel?.k === 'face' ? 'Add where you tapped' : 'Add a shape'), row(SOLID), h('h3', {}, 'Ready-made holes'), row(HOLE));
  tools();
}
function moreShelf() {
  const wide = (ic, name, text, f) => h('button', { class: 'wide', html: icon(ic), onclick: () => { shut(); f(); } }, h('span', {}, h('b', {}, name), text));
  const face = sel?.k === 'face' ? sel.ref : null, on = (k, f) => () => (face ? addStep({ ...f, f: face }).then(commit) : setArm(k));
  shelf('more', h('h3', {}, 'More tools'),
    wide('dome', 'Dome', 'Puff a flat side up, or press it in like a dish.', on('dome', { t: 'dome', h: 5 })),
    wide('hollow', 'Hollow it out', 'Turn a solid shape into a cup or a box.', on('hollow', { t: 'hollow', w: 2 })),
    wide('lid', 'Add a lid', 'Make a lid that fits what you hollowed out.', addLid),
    wide('copy', 'Copy', 'Make another one of a part, beside it.', () => (sel?.p ? copyPart(partsOf().at, partsOf().one) : setArm('copy'))),
    wide('mirror', 'Mirror', 'Copy a part across a line you can move.', () => (sel?.p ? mirrorPart(partsOf().at, partsOf().one, sel.l ? undefined : sel.ref?.n) : setArm('mirror'))),
    wide('board', 'Tilted page', 'Draw on a page at any angle.', () => (face ? openBoard(face, face.p) : setArm('board'))),
    wide('coin', prop === 'coin' ? 'Put the coin away' : 'Compare with a coin', 'See how big it is next to a quarter.', () => setProp('coin')),
    wide('pencil2', prop === 'pencil' ? 'Put the pencil away' : 'Compare with a pencil', 'A new pencil is about 190 mm long.', () => setProp('pencil')));
  tools();
}
function setProp(k) { prop = prop === k ? '' : k; S3.setProp(prop); tools(); }
async function addLid() {
  if (act) await finish(true);
  const i = P.feats.map((f) => f.t).lastIndexOf('hollow');
  if (i < 0) { toast('Hollow something out first, then it can have a lid.'); return update(); }
  await addStep({ t: 'lid', f: P.feats[i].f, h: 3, lip: 5, gap: 0.3 }); commit();
}

// ---------- the panel ----------
function panel() {
  const el = $('panel'), top = el.scrollTop, was = el.dataset.k, k = sk ? 'sk' + sk.tool + (sk.sel || '') : bd ? 'bd' : act ? act.id + mode : sel ? sel.k : arm;
  if (sk && was !== k) sk.fold = '';
  const kids = sk ? sketchPanel() : bd ? boardPanel() : act ? stepPanel() : sel ? selPanel() : placing ? placePanel() : arm === 'round' ? roundPanel() : null;
  el.hidden = !kids;
  if (kids) el.replaceChildren(...kids.flat().filter(Boolean));
  if (kids) el.append(h('div', { class: 'cue', hidden: true }, h('button', { onclick: () => el.scrollBy({ top: el.clientHeight * 0.7, behavior: 'smooth' }) }, 'More below', h('i', { html: icon('arrowD') }))));
  el.dataset.k = k; el.scrollTop = was === k ? top : 0;
  cue();
}
/** When a menu is too long for the screen, a button at its foot says so. */
function cue() {
  const el = $('panel'), c = el.querySelector('.cue');
  if (c) c.hidden = el.hidden || el.scrollHeight - el.clientHeight - el.scrollTop < 14;
}
const head = (t, done) => h('div', { class: 'head' }, h('h2', {}, t), done && h('button', { class: 'done', id: 'pDone', onclick: done }, 'Done'));
const roundPanel = () => [head('Round'), note('Tap an edge on your build. Tap more edges to round them together.'), btn('roundE', 'Round everything', () => { if (!cur) return toast('Make something first.'); addStep({ t: 'round', e: 'all', r: 2, keep: true }).then(commit); }, 'big')];
function selPanel() {
  if (sel.l) {
    const n = sel.l.length, clear = btn('close', 'Let go of all', letAllGo, 'big alt'), tip = note('Tap one again to leave it out.');
    if (sel.k === 'edge') return [head(`${n} edges`), btn('roundE', 'Round them', () => roundAll(), 'big'), btn('bevel', 'Slice them flat', () => roundAll(true), 'big alt'), clear, tip];
    const { at, one } = partsOf(), many = Array.isArray(at[0]);
    return [head(`${n} sides`), sel.l.every((q) => q.ref) && btn('pull', 'Push or pull them', pullAll, 'big'), group('Move and copy', tile('part', many ? `Move these ${at.length}` : one ? 'Select part' : 'Move this part', () => pickPart(at, one)),
      tile('copy', 'Copy', () => copyPart(at, one)), tile('mirror', 'Mirror', () => mirrorPart(at, one))), group('Look', dyeSides()), tiles(2, tile('close', 'Let go of all', letAllGo)), tip];
  }
  if (sel.k === 'edge') return [head('This edge'), btn('roundE', 'Round it', () => addStep({ t: 'round', e: [sel.ref], r: 3 }).then(commit), 'big'), btn('bevel', 'Slice it flat', () => addStep({ t: 'round', e: [sel.ref], r: 3, bevel: true }).then(commit), 'big alt')];
  const r = sel.ref, own = sel.own?.id && P.feats.find((f) => f.id === sel.own.id), name = own && (HOLE[own.k] || SOLID[own.k])[0].toLowerCase();
  const grab = (m) => () => { const { id } = own; edit(id).then(() => { mode = m; panel(); overlay(); }); }, mixed = inPieces(sel.i), mine = [];
  const whole = mixed && tile('piece', 'Select part', () => pickPart(sel.p, true));
  if (own && !sel.own.shared) mine.push(tile('mv', `Move the ${name}`, grab('move'), '', { title: `Move, turn or size the ${name}` }));
  if (!sel.own?.alone || sel.own.shared) mine.push(tile('part', cur.pieces > 1 ? (mixed ? 'Move joined parts' : 'Move this part') : 'Move the whole build', () => pickPart(sel.p, false)));
  mine.push(tile('copy', 'Copy', () => copyPart(sel.p, mixed)), tile('mirror', 'Mirror', () => mirrorPart(sel.p, mixed, sel.ref?.n)));
  const has = cur.faces[sel.i]?.tex, look = group('Look', dyeSides(), tile('texture', has ? 'Change texture' : 'Texture', () => textureOn(sel.i, sel.p))), move = group('Move and copy', whole, mine), more = tile('solid', 'Add a shape', solidShelf);
  if (sel.k === 'part') return [head(own ? (HOLE[own.k] || SOLID[own.k])[0] : 'This part'), move, look, group('Build on it', more), note('This side is curved. To draw over it, use a tilted page from More tools.')];
  const step = (o) => () => addStep({ f: r, ...o }).then(commit);
  return [head('This side'), h('div', { class: 'top' }, btn('draw', 'Draw on it', () => startDraw(r), 'big'), btn('pull', 'Push / Pull', step({ t: 'face', h: 5 }), 'big')), move, look,
    group('Build on it', more, tile('text', 'Write on it', () => startDraw(r, 'text')), tile('dome', 'Dome it', step({ t: 'dome', h: 5 })), tile('hollow', 'Hollow it', step({ t: 'hollow', w: 2 })))];
}
function boardPanel() {
  const set = (k) => (v) => { bd[k] = v; boardFrame(); }, o = { end: () => {} };
  return [head('Tilted page'), slider('Tilt', bd.tilt, 0, 180, 5, set('tilt'), { ...o, unit: '°' }), slider('Turn', bd.turn, 0, 345, 15, set('turn'), { ...o, unit: '°' }), h('div', { class: 'main' }, slider('Lift', bd.lift, -50, 150, 1, set('lift'), o)),
    btn('draw', 'Draw on it', () => { const f = bd.frame; closeBoard(); startDraw({ board: f }); }, 'big'), btn('', 'Never mind', () => { closeBoard(); update(); }, 'big alt')];
}
function stepPanel() {
  const f = F();
  if (!f) return null;
  const live = (fn) => (v) => { fn(v); overlay(); buildSoon(); }, pick = (fn) => (v) => { fn(v); commit(); update().then(fitIn); }, r = resultOf(f.id), out = [];
  const trash = idle(f) ? null : tile('trash', f.t === 'texture' ? 'Take it off' : f.t === 'part' && !f.copy && !f.flip ? 'Put it back' : act.fresh ? 'Take it away' : 'Delete step', f.over ? () => { f.d = 0; commit(); finish(); } : removeStep, 'no');
  const main = (s) => h('div', { class: 'main' }, s);
  const isCut = f.op === 'cut' || (!f.op && (act.page?.where === 'face' || f.t === 'face') && f.h < 0);
  const onPiece = !!cur && act.page?.where === 'face';
  let name = NAMES[f.t];
  if (f.t === 'draw') {
    name = { pull: 'Push or pull', twist: 'Twist', spin: 'Spin' }[f.how];
    out.push(options('', f.how, [['pull', 'Pull', 'pull'], ['twist', 'Twist', 'twist'], ['spin', 'Spin', 'spin']], pick((v) => { f.how = v; if (v === 'twist') { f.turn ??= 45; if (Math.abs(f.h) < 15) f.h = 30; } if (v !== 'pull') delete f.back; if (v !== 'pull') f.thru = false; })));
    if (f.how === 'spin') {
      out.push(options('Spin around its', f.side || 'left', [['left', 'Left side'], ['right', 'Right side']], pick((v) => { f.side = v; })), slider('Hole in the middle', f.gap || 0, 0, 40, 0.5, live((v) => { f.gap = v; })), kindPicker(f, f.op === 'cut', onPiece, pick((v) => { f.op = v; })));
    } else {
      const s = f.h < 0 ? -1 : 1;
      if (!f.thru) out.push(main(slider(isCut ? 'How deep' : 'How tall', Math.abs(f.h), 0.5, 120, 0.5, live((v) => { f.h = s * v; }))));
      if (f.how === 'twist') out.push(slider('Twist', f.turn, -360, 360, 5, live((v) => { f.turn = v; }), { unit: '°' }));
      const where = act.page?.where;
      if (where && cur) out.push(kindPicker(f, isCut || f.thru, onPiece, pick((v) => { if (v === 'add' && !isCut && !f.thru) { f.op = v; return; } f.thru = false; f.op = v; if (where !== 'bed') f.h = Math.abs(f.h || 5) * (v === 'cut' ? -1 : 1); })));
      if (where && where !== 'bed' && cur && !f.thru && f.how === 'pull') out.push(wayPicker(f.back !== undefined ? 0 : s, pick((v) => { f.op = isCut ? 'cut' : 'add'; if (v === 'both') f.back = Math.abs(f.h); else { delete f.back; f.h = Math.abs(f.h) * (v === 'in' ? -1 : 1); } })), f.back !== undefined && slider('How far the other way', f.back, 0, 120, 0.5, live((v) => { f.back = v; })));
      if (where === 'face' && (isCut || f.thru) && f.how === 'pull') out.push(btn('thruIn', f.thru ? 'Goes all the way through' : 'Cut all the way through', () => { f.thru = !f.thru; if (!f.thru) f.h = -5; commit(); update(); }, 'big alt'));
    }
    out.push(tiles(2, tile('draw', 'Change the drawing', () => openSketch(at(), 'move')), trash));
  }
  if (f.t === 'face') out.push(f.thru ? null : main(slider('How far', f.h, -60, 100, 0.5, live((v) => { f.h = v; }))), f.h > 0 && options('', f.apart ? 'new' : 'add', [['add', 'Add on', 'addOn'], ['new', 'New part', 'piece']], pick((v) => { if (v === 'new') f.apart = true; else delete f.apart; })), note('Out makes it bigger. In cuts it away.'));
  if (f.t === 'dome') out.push(options('', f.h < 0 ? 'in' : 'out', [['out', 'Puff out', 'dome'], ['in', 'Press in', 'dish']], pick((v) => { f.h = Math.abs(f.h || 5) * (v === 'in' ? -1 : 1); })), main(slider(f.h < 0 ? 'How deep' : 'How high', Math.abs(f.h), 0.5, 60, 0.5, live((v) => { f.h = f.h < 0 ? -v : v; }))), note(`It starts right at the edge and curves ${f.h < 0 ? 'down' : 'up'} to the middle.`));
  if (movable(f)) {
    if (!act.page || !act.tool) return [head(f.t === 'part' ? kindOf(f) : (HOLE[f.k] || SOLID[f.k])[0], () => finish()), h('p', { class: 'warn' }, r.err || 'The side this was on is gone.'), btn('trash', 'Delete this step', removeStep, 'big alt no')];
    name = f.t === 'part' ? (f.of || f.flip || f.copy ? kindOf(f) : !f.one && !act.pieces?.length ? 'The whole build' : 'This part') : (HOLE[f.k] || SOLID[f.k])[0];
    out.push(...movePanel(f, trash));
  }
  if (f.t === 'round') out.push(slider('How round', f.r, 0.5, 30, 0.5, live((v) => { f.r = v; })), options('', f.bevel ? 'b' : 'r', [['r', 'Round', 'roundE'], ['b', 'Flat slice', 'bevel']], pick((v) => { f.bevel = v === 'b'; })),
    f.e === 'all' ? h('button', { class: 'sw' + (f.keep ? ' on' : ''), role: 'switch', 'aria-checked': String(!!f.keep), onclick: () => { f.keep = !f.keep; commit(); update(); } }, 'Keep the bottom flat', h('i')) : note('Tap more edges to add them. Tap one again to leave it out.'));
  if (f.t === 'texture') {
    const keep = () => { tex = { k: f.k, d: Math.abs(f.d) < 0.05 ? 0.6 : f.d, size: f.size || 1 }; };
    const deep = slider('Depth', f.d, -1, 1, 0.1, live((v) => { f.d = clamp(v, -1, 1); keep(); mid(); }), { most: 1 }), bar = deep.querySelector('input[type=range]'), mid = () => { const a = ((clamp(f.d, -1, 1) + 1) / 2) * 100; bar.style.setProperty('--a', Math.min(50, a) + '%'); bar.style.setProperty('--b', Math.max(50, a) + '%'); };
    bar.classList.add('mid'); mid();
    deep.append(h('div', { class: 'ends' }, h('span', {}, 'Pressed in'), h('span', {}, 'Raised')));
    out.push(deep, h('div', { class: 'tex', role: 'group', 'aria-label': 'Texture' }, Object.entries(TEXTURES).map(([k, n]) => h('button', { class: k === f.k ? 'on' : '', 'aria-pressed': String(k === f.k), onclick: () => { f.k = k; if (Math.abs(f.d) < 0.05) f.d = 0.6; keep(); commit(); update(); } }, h('img', { src: `img/tex-${k}.webp`, alt: '' }), h('span', {}, n)))),
      options('Size', f.size || 1, [[0.7, 'Small'], [1, 'Medium'], [1.5, 'Large']], pick((v) => { f.size = v; keep(); })), tiles(2, f.f.n && tile('turn', 'Turn it', () => { f.turn = ((f.turn || 0) + 45) % 180; commit(); update(); }), trash), note('Tap another side to put it there too.'));
  }
  if (f.t === 'hollow') out.push(slider('Wall thickness', f.w, 0.8, 10, 0.2, live((v) => { f.w = v; })));
  if (f.t === 'lid') out.push(slider('Lid thickness', f.h, 1, 12, 0.5, live((v) => { f.h = v; })), slider('Rim that goes inside', f.lip, 1, 20, 0.5, live((v) => { f.lip = v; })), slider('Wiggle room', f.gap, 0, 1, 0.05, live((v) => { f.gap = v; })), options('Lay it down', f.up ? 'u' : 'd', [['d', 'Inside up'], ['u', 'Top up']], pick((v) => { f.up = v === 'u' || undefined; })), note(f.up ? 'Good for drawing on the top. Turn supports on in Bambu Studio to print it this way.' : 'Prints best this way. More wiggle room makes a looser lid.'));
  if (f.t === 'join') out.push(note('These parts count as one from here on. Delete this step to have them apart again.'));
  if (f.t === 'mirror') out.push(note('Everything so far is copied across that side.'));
  return [head(name, () => finish()), h('p', { id: 'say', class: 'warn', hidden: !r.err }, r.err || ''), ...out, movable(f) || f.t === 'draw' || f.t === 'texture' ? null : tiles(2, trash)];
}
/** Messages from the modeller, and what to do next. */
function notes() {
  const f = act && !sk && F(), r = f && resultOf(f.id), say = $('say');
  let t = '';
  if (say) { say.hidden = !r?.err; say.textContent = r?.err || ''; }
  if (sk) t = sk.pen.length ? '' : SKHELP[sk.tool === 'line' && curvy ? 'curvy' : sk.tool];
  else if (bd) t = 'Tilt the page, then draw on it';
  else if (placing) t = placing.move ? 'Tap the new spot' : HOLES.has(placing.k) ? 'Tap your build where the hole should go' : cur ? 'Tap your build or the table where it should go' : HINTS.place;
  else if (f?.apart && r && !r.err && r.tint) t = NEWPIECE;
  else if (f && r?.joins && !(f.one && !f.copy && !f.flip)) t = 'It touches another part, so they are joined. Slide it away to keep them apart.';
  else if (f?.t === 'texture') t = r?.used !== undefined && f.d < 0 && r.used < -f.d - 0.01 ? (r.used < 0.1 ? 'The wall is too thin here to press it in. Try raising it.' : `The wall is thin, so it goes in ${fmt(r.used)} mm here`) : '';
  else if (f && r?.used && r.used < (f.r ?? f.w) - 0.001) t = `${f.t === 'round' ? 'As round' : 'As thick'} as it can go here: ${fmt(r.used)} mm`;
  else if (several && !act && (!arm || ['pull', 'copy', 'mirror'].includes(arm))) t = `Tap all the ${arm ? 'sides' : 'sides or edges'} you want. Tap one again to leave it out.`;
  else if (arm) t = HINTS[arm];
  else if (P && !P.feats.length) t = 'Tap Draw to start, or add a ready-made shape';
  $('hint').textContent = t;
  $('stage').classList.toggle('aim', !!arm || !!placing);
}
const GEN = { w: 'Wide', h: 'Tall', t: 'Thick', cr: 'Corner', n: 'Sides', a: 'Slice' };
function sketchPanel() {
  const all = bunch(), p = all.length > 1 ? null : picked(), out = [];
  const extra = (pat, tools, kids) => { if (sk.fold === 'rep') return out.splice(0, out.length, ...inside(sk, 'Repeat', kids)); out.push(tiles(4, tools, opener(sk, 'rep', 'circle', 'Repeat', pat && pat.k !== 'none'))); };
  const title = all.length > 1 ? `${all.length} shapes` : { move: p?.words ? 'Words' : p ? (p.gen ? S.KINDS[p.gen.k].name : 'Your shape') : 'Drawing', line: 'Line', shapes: 'Shapes', free: 'Freehand', bend: 'Bend', corner: 'Round a corner', trim: 'Trim', outline: 'Outline', color: 'Color in', text: 'Words' }[sk.tool];
  if (sk.tool === 'text' || p?.words) out.push(...wordPanel(p?.words ? p : null));
  if (p) {
    const g = p.gen;
    if (g) for (const k of Object.keys(S.KINDS[g.k].d)) {
      const big = k === 'n' ? 12 : k === 'a' ? 350 : k === 't' || k === 'cr' ? 40 : 150, small = k === 'n' ? 3 : k === 'a' ? 10 : k === 'cr' ? 0 : 1;
      out.push(slider(GEN[k], g[k], small, big, k === 'n' ? 1 : k === 'a' ? 5 : 0.5, (v) => { const q = picked(); put(S.regen({ id: q.id, gen: { ...q.gen, [k]: k === 'n' ? clamp(Math.round(v), 3, 40) : Math.max(small, v) } })); drawPage(); }, { unit: k === 'n' ? '' : k === 'a' ? '°' : 'mm', end: () => changed() }));
    }
    const tools = [tile('copy', 'Copy', () => { const q = { ...S.moved(p, { d: [6, -6] }), id: uid() }; setPaths([...paths(), q]); sk.sel = q.id; changed(); }), tile('center', 'Middle', () => { const u = sk.under.length ? S.box(sk.under) : [0, 0, 0, 0], b = S.box([p]); const all = together && hasMid(p.pat), c = all ? [p.pat.cx || 0, p.pat.cy || 0] : [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; put(slid(p, [(u[0] + u[2]) / 2 - c[0], (u[1] + u[3]) / 2 - c[1]], all)); changed(); }), tile('trash', 'Delete', removePath)];
    extra(p.pat, tools, patternPanel(p.pat, (k) => { put({ ...p, ...newPat(p, k) }); changed(); }, (o) => { const q = picked(); put({ ...q, pat: { ...q.pat, ...o } }); changed(); }));
  }
  if (all.length > 1) {
    const b = S.box(all), c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], u = sk.under.length ? S.box(sk.under) : [0, 0, 0, 0], mid = [(u[0] + u[2]) / 2, (u[1] + u[3]) / 2], pat = all[0].pat;
    const tools = [tile('copy', 'Copy', () => { const l = all.map((q) => ({ ...S.moved(q, { d: [6, -6] }), id: uid() })); setPaths([...paths(), ...l]); pickPaths(l.map((q) => q.id)); changed(); }), tile('center', 'Middle', () => { putAll(all.map((q) => slid(q, [mid[0] - c[0], mid[1] - c[1]], true))); changed(); }), tile('trash', 'Delete', removePath)];
    out.push(note('Tap one again to leave it out.'));
    extra(pat, tools, patternPanel(pat, (k) => { const r = makePat(k, pat, mid, c, b[2] - b[0], b[3] - b[1]), d = [r.at[0] - c[0], r.at[1] - c[1]]; putAll(all.map(({ pat: gone, ...q }) => ({ ...S.moved(q, { d }), ...(r.pat && { pat: { ...r.pat } }) }))); changed(); }, (o) => { putAll(bunch().map((q) => ({ ...q, pat: { ...q.pat, ...o } }))); changed(); }));
  }
  if (sk.tool === 'outline') out.push(slider('How far out', sk.by, -20, 20, 0.5, (v) => { outline(v); }, { end: () => sk.out && changed() }), note('Below zero goes inside. Nice for frames and walls.'));
  if (sk.tool === 'line') out.push(options('', curvy ? 'c' : 's', [['s', 'Straight', 'line'], ['c', 'Curvy', 'curvy']], (k) => setCurvy(k === 'c')), curvy && note('Tap a dot in the middle to make it a corner.'));
  if (p?.dots) out.push(note('Drag a dot to move it. Tap it to switch between a curve and a corner.'));
  if (sk.tool === 'line' && sk.pen.length > 1) out.push(btn('check', 'Stop the line here', () => { endPen(); panel(); }, 'big alt'));
  return [head(title, doneSketch), sk.tool === 'shapes' ? note('Pick a shape. Put one inside another to make a hole.') : null, sk.joins && sk.fold !== 'rep' && btn('join', 'Join into one shape', joinUp, 'big'), ...out];
}
function removePath() { const gone = bunch(); setPaths(paths().filter((p) => !gone.includes(p))); sk.sel = null; changed(); }

// ---------- buttons round the edge ----------
function tools() {
  const t = $('tools'), one = (k, ic, name, f, on, sm) => h('button', { class: (on ? 'on' : '') + (sm ? ' sm' : ''), html: icon(ic), onclick: f, 'aria-pressed': String(!!on), 'data-t': k }, h('span', {}, name));
  t.classList.toggle('many', !!sk && moreOpen);
  if (sk) {
    const s = (k, ic, n, sm) => one(k, ic, n, () => setTool(k), sk.tool === k, sm);
    const extra = ['bend', 'corner', 'trim', 'outline'];
    if (extra.includes(sk.tool)) moreOpen = true;
    t.replaceChildren(s('shapes', 'shapes', 'Shapes'), s('line', 'line', 'Line'), s('free', 'free', 'Freehand'), one('text', 'text', 'Text', () => textTool(), sk.tool === 'text'), s('move', 'move', 'Move'), s('color', 'color', 'Color in'),
      ...(moreOpen ? [s('bend', 'bend', 'Bend', 1), s('corner', 'corner', 'Round corner', 1), s('trim', 'trim', 'Trim', 1), s('outline', 'outline', 'Outline', 1)] : []), one('more', moreOpen ? 'close' : 'more', moreOpen ? 'Fewer' : 'More', () => { moreOpen = !moreOpen; if (!moreOpen && extra.includes(sk.tool)) setTool('move'); tools(); }));
    if (moreOpen && t.scrollWidth > t.clientWidth) t.querySelector('.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  } else {
    const open = $('shelf').hidden ? '' : $('shelf').dataset.k, f = act && F(), go = (fn) => () => { shut(); closeBoard(); dropPlacing(); fn(); };
    t.replaceChildren(one('draw', 'draw', 'Draw', go(() => (sel?.k === 'face' ? startDraw(sel.ref) : !P.feats.length ? startDraw('bed') : setArm('draw'))), arm === 'draw'),
      one('pull', 'pull', 'Push / Pull', go(() => (sel?.k === 'face' && (sel.l || []).every((q) => q.ref) ? pullAll() : setArm('pull'))), arm === 'pull' || f?.t === 'face'),
      one('round', 'roundE', 'Round', go(() => (sel?.k === 'edge' ? roundAll() : setArm('round'))), arm === 'round' || f?.t === 'round'),
      one('solid', 'solid', 'Add a shape', async () => { closeBoard(); dropPlacing(); if (act) { await finish(true); update(); } arm = ''; panel(); notes(); solidShelf(); }, open === 'solid' || !!placing || f?.t === 'solid'),
      one('texture', 'texture', 'Textures', go(() => (sel?.p && cur ? textureOn(sel.i, sel.p) : setArm('texture'))), arm === 'texture' || f?.t === 'texture'),
      one('more', 'more', 'More tools', async () => { closeBoard(); dropPlacing(); if (act) { await finish(true); update(); } arm = ''; panel(); notes(); moreShelf(); }, open === 'more'));
  }
  $('zoom').replaceChildren(h('button', { id: 'bSnap', class: snapOn ? 'on' : '', role: 'switch', 'aria-checked': String(snapOn), html: icon('magnet'), onclick: () => { snapOn = !snapOn; store.set('snap', snapOn); tools(); } }, 'Snap'), h('button', { id: 'bMany', class: several ? 'on' : '', role: 'switch', 'aria-checked': String(several), html: icon('several'), onclick: () => { several = !several; if (several && sk && sk.tool !== 'move') setTool('move'); tools(); notes(); } }, 'Pick several'), btn('home', '', () => (sk ? (S3.view = fitView(), S3.look2D()) : S3.home()), 'ic', { 'aria-label': 'Back to the usual view', id: 'bView' }));
}
function story() {
  const el = $('story');
  if (!P) return;
  if (!P.feats.length) return el.replaceChildren(note('Your steps show up here. Tap one later to change it.'));
  el.replaceChildren(...P.feats.map((f, i) => { const r = resultOf(f.id), th = P.th?.[f.id]; return h('button', { class: (act?.id === f.id ? 'on' : '') + (r.err ? ' bad' : ''), 'aria-label': `Step ${i + 1}: ${kindOf(f)}${r.err ? ', needs fixing' : ''}`, title: kindOf(f), onclick: () => edit(f.id), html: th ? '' : icon(iconOf(f)) }, th && h('img', { src: th, alt: '' })); }));
  if (act?.fresh) el.scrollLeft = el.scrollWidth;
}
function size() { const b = cur?.full || cur?.box; $('dims').textContent = b ? `${[b[3] - b[0], b[4] - b[1], b[5] - b[2]].map((v) => fmt(v)).join(' × ')} mm` : ''; }
$('panel').addEventListener('scroll', cue, { passive: true }); addEventListener('resize', cue);
function heads() { $('bUndo').disabled = hi <= 0 && !sk?.pen.length; $('bRedo').disabled = hi >= hist.length - 1; }

// ---------- saving for the printer ----------
async function printSheet() {
  if (sk) await doneSketch();
  if (sk) return;
  if (act) await finish();
  if (!cur) return toast('Make something first.');
  const b = cur.full || cur.box, close = sheet(h('h2', {}, 'Ready to print'), h('img', { src: S3.shot(420, true), alt: '', style: 'width:100%;max-height:36vh;object-fit:contain' }), note(`${[b[3] - b[0], b[4] - b[1], b[5] - b[2]].map(fmt).join(' × ')} mm. Open the file in Bambu Studio to print it.`),
    h('div', { class: 'f' }, h('b', {}, 'Color on screen'), h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap' }, COLORS.map((c) => h('button', { 'aria-label': 'Color', style: `width:44px;height:44px;border-radius:50%;background:${c};border:4px solid ${c === hue(0, { key: '' }) ? '#14213d' : '#dde1ee'}`, onclick: () => { P.color = c; if (P.hues) delete P.hues['']; S3.color(hue); commit(); picture(); close(); printSheet(); } })))),
    btn('save', 'Save print file', () => saveFile(), 'big'), btn('', 'Keep building', () => close(), 'big alt'));
}
async function saveFile() {
  busy(true, 'Saving');
  const m = await engine.call('stl', P.feats), name = (P.name || 'build').trim(), filename = (name.replace(/[^\w -]+/g, '').trim() || 'build') + '.stl', data = new Blob([toSTL(m, name)], { type: 'model/stl' });
  busy(false);
  let d = null;
  if (window.claude) d = await Promise.race([saves, new Promise((r) => setTimeout(() => r(null), 4000))]);
  try {
    if (d) await d.save({ filename, data });
    else { const a = h('a', { href: URL.createObjectURL(data), download: filename }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
    toast(`${filename} is saved. Look in Downloads.`);
  } catch (e) { if (e?.code === 'declined') return; console.error(e); toast("It couldn't be saved here. Try again in a web browser on a computer."); }
}

// ---------- start screen ----------
function home() {
  dropPlacing(); gz = null; S3?.setTool(null);
  if (P) { if (sk) leaveSketch(); if (act) { const f = F(); if (f?.t === 'draw' && !f.paths.length) P.feats = P.feats.filter((q) => q !== f); act = null; } closeBoard(); save(true); }
  P = null; sel = null; arm = ''; cur = null; shut(); clearTimeout(saveT);
  $('studio').hidden = true; $('home').hidden = false;
  $('starts').replaceChildren(h('button', { class: 'new', onclick: () => open() }, h('i', { html: icon('plus') }), 'Start from nothing', h('small', {}, 'An empty table and four big buttons')),
    ...STARTERS.map((s) => h('button', { style: `--c:${s.card}`, onclick: () => open({ ...structuredClone(s.doc), id: uid(), th: {} }, s.tip) }, h('img', { src: `img/start-${s.k}.webp`, alt: '' }), s.name, h('small', {}, s.text))));
  const all = store.get('all', []);
  const last = all[0];
  $('keep').hidden = !last;
  if (last) { $('keep').replaceChildren(h('img', { src: last.thumb || 'img/blocks.webp', alt: '' }), h('span', {}, 'Keep building', h('small', {}, last.name || 'My build'))); $('keep').onclick = () => open(last); }
  $('mineBox').hidden = !all.length;
  $('mine').replaceChildren(...all.map((d) => h('div', { class: 'card' }, h('button', { onclick: () => open(d) }, h('img', { src: d.thumb || 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', alt: '' }), h('span', {}, d.name || 'My build')),
    h('button', { class: 'x', html: icon('trash'), 'aria-label': `Delete ${d.name || 'My build'}`, onclick: () => { const close = sheet(h('h2', {}, `Delete ${d.name || 'My build'}?`), note("You can't get it back."), h('div', { class: 'row' }, btn('', 'Keep it', () => close(), 'big alt'), btn('', 'Delete', () => { store.set('all', store.get('all', []).filter((q) => q.id !== d.id)); close(); home(); }, 'big'))); } }))));
}
async function open(d, tip) {
  P = d ? { th: {}, ...structuredClone(d) } : { id: uid(), name: 'My build', color: COLORS[0], feats: [], th: {} };
  act = null; sel = null; arm = ''; several = false; hist = []; hi = -1; results = []; cur = null; hover = -1; gz = null; placing = null; settled = Promise.resolve();
  $('home').hidden = true; $('studio').hidden = false;
  $('name').value = P.name;
  if (!S3) { S3 = new Scene($('three')); S3.ondraw = overlay; S3.onsize = () => sk && S3.look2D(); wire(); }
  S3.color(hue); S3.setModel(null); S3.lightFace(null, -1);
  commit(); panel(); tools(); story(); notes(); size();
  busy(true, 'Getting the tools ready');
  const me = P;
  try { await engine.ready; } catch { busy(false); $('hint').textContent = "The 3D tools couldn't start in this browser. Try the newest Chrome, Edge or Safari."; return; }
  if (P !== me) return;
  await build();
  if (P !== me) return;
  S3.home(false);
  if (P.feats.length && !P.thumb) { P.thumb = S3.shot(300, true); save(); }
  if (tip) $('hint').textContent = tip;
}

function wire() {
  const c = S3.r.domElement;
  let down = null;
  c.addEventListener('pointerdown', (e) => { down = down ? 'many' : { x: e.clientX, y: e.clientY, id: e.pointerId, b: e.button }; if (!$('shelf').hidden && !sk) { shut(); tools(); } document.activeElement?.blur?.(); });
  addEventListener('pointerup', (e) => { const d = down; if (e.isPrimary !== false) down = null; if (!d || d === 'many' || d.id !== e.pointerId || d.b || sk || bd || e.type !== 'pointerup') return; if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < (touchy(e) ? 9 : 5)) tap(e); });
  addEventListener('pointercancel', () => { down = null; });
  c.addEventListener('pointermove', (e) => { if (touchy(e) || down || sk || bd || act || placing || (arm && arm !== 'round')) { if (hover >= 0) { hover = -1; overlay(); } return; } const i = S3.edge(e, cur, arm === 'round' ? 16 : 8); if (i !== hover) { hover = i; overlay(); } });
  c.addEventListener('contextmenu', (e) => e.preventDefault());
  $('arrow').addEventListener('pointerdown', dragArrow);
  $('over').addEventListener('pointerdown', grabHandle);
  $('three').addEventListener('pointerdown', grabBody, true);
  c.addEventListener('pointermove', (e) => { if (placing && !touchy(e) && !down) hoverPlace(e); });
  $('sizeV').addEventListener('change', () => { const a = axis(), v = +$('sizeV').value; if (!a?.set || !Number.isFinite(v)) return; a.set(clamp(a.v < 0 && v > 0 ? -v : v, -400, 400)); $('sizeV').blur(); overlay(); if (bd) panel(); else { build(); commit(); panel(); } });
  const cv = $('cv');
  cv.addEventListener('pointerdown', pageDown); cv.addEventListener('pointermove', pageMove); cv.addEventListener('pointerup', pageUp);
  cv.addEventListener('pointercancel', (e) => { fingers.delete(e.pointerId); if (!fingers.size) pinch = null; if (sk) { if (sk.drag?.was && sk.drag.go) setPaths(sk.drag.was); sk.drag = null; sk.ink = null; drawPage(); } });
  cv.addEventListener('wheel', pageWheel, { passive: false }); cv.addEventListener('contextmenu', (e) => e.preventDefault());
}
$('bHome').innerHTML = icon('home'); $('bBack').innerHTML = icon('home') + 'All projects'; $('bBack').hidden = !!window.claude; // the private trial page has no other projects
$('bUndo').innerHTML = icon('undo'); $('bRedo').innerHTML = icon('redo');
$('bPrint').innerHTML = icon('save') + 'Print';
$('bHome').onclick = async () => { if (act && !sk) await finish(); home(); };
$('bUndo').onclick = () => go(-1); $('bRedo').onclick = () => go(1); $('bPrint').onclick = printSheet;
$('name').addEventListener('input', () => { P.name = $('name').value; save(); });
addEventListener('keydown', (e) => {
  if (!P || /INPUT|TEXTAREA/.test(e.target.tagName)) { if (e.key === 'Enter') e.target.blur?.(); return; }
  if (!$('sheet').hidden) { if (e.key === 'Escape') $('sheet').hidden = true; return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); go(e.shiftKey ? 1 : -1); } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); go(1); } else if (e.key === 'Escape') {
    if (sk) { if (sk.pen.length) { endPen(); panel(); } else { sk.sel = null; drawPage(); panel(); } } else if (bd) { closeBoard(); update(); } else if (placing) { dropPlacing(); update(); } else if (act) finish(); else { sel = null; arm = ''; shut(); update(); }
  } else if (e.key === ' ') {
    const b = e.target.closest?.('button'), some = sk ? sk.sel : sel || act;
    if (some || (b && !b.matches(':focus-visible'))) { e.preventDefault(); b?.blur(); } // the space bar lets go of what is picked, and never presses the last button that was clicked
    if (some) letAllGo();
  } else if (e.key === 'Enter' && sk?.pen.length) { endPen(); panel(); } else if ((e.key === 'Delete' || e.key === 'Backspace') && sk?.sel) removePath();
});
addEventListener('pagehide', () => save(true));
// a new version of the page reloads it: come back to the same build
window.claude?.hot?.snapshot?.(() => { if (!P) return {}; save(true); return { open: P.id }; });
const boot = (d = {}) => { home(); const was = d.open && store.get('all', []).find((q) => q.id === d.open); if (was) open(was); };
if (window.claude?.hot?.ready) window.claude.hot.ready(boot); else boot(window.claude?.hot?.data ?? {});
