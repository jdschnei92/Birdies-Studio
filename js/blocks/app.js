// Building Blocks: draw on any flat side, pull it, draw on that. Screens, tools and the list of steps.
import { uid, clamp } from '../geo.js';
import { toSTL } from '../cutter.js';
import { Scene } from './scene.js';
import { icon } from './icons.js';
import * as S from './sketch.js';
import { STARTERS } from './starters.js';

const $ = (id) => document.getElementById(id);
const COLORS = ['#ff4f70', '#ffc400', '#2a9df4', '#19a974', '#8a4fd6', '#ff7a2f', '#f4f1ea', '#3a3f4b'];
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
let nid = 0;
/** A slider with a number she can type. `set` runs while it moves; `end` once it stops. */
function slider(label, val, min, max, st, set, { unit = 'mm', end = commit } = {}) {
  const id = 's' + ++nid, r = h('input', { type: 'range', id, min, max, step: st, value: val }), n = h('input', { type: 'number', inputmode: 'decimal', min, step: st, value: fmt(val), 'aria-label': `${label}, typed` });
  const paint = () => r.style.setProperty('--v', clamp((r.value - min) / (max - min), 0, 1) * 100 + '%');
  paint();
  r.addEventListener('input', () => { n.value = fmt(r.value); paint(); set(+r.value); });
  r.addEventListener('change', () => end());
  n.addEventListener('change', () => { const v = min >= 0 ? Math.abs(+n.value) : +n.value; if (!Number.isFinite(v) || n.value === '') { n.value = fmt(r.value); return; } const q = clamp(v, min, max * 3); n.value = fmt(q); r.value = q; paint(); set(q); end(); });
  return h('div', { class: 'f' }, h('div', { class: 'n' }, h('label', { for: id }, h('b', {}, label)), h('span', {}, n, unit)), r);
}
const options = (label, val, list, set, n = list.length) => h('div', { class: 'f' }, label && h('b', {}, label), h('div', { class: 'opts', style: `--n:${n}`, role: 'group', 'aria-label': label || 'Choose' },
  list.map(([k, name, ic]) => h('button', { class: k === val ? 'on' : '', 'aria-pressed': String(k === val), html: ic ? icon(ic) : '', onclick: () => set(k) }, h('span', {}, name)))));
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
let P = null, act = null, sel = null, arm = '', sk = null, bd = null, hist = [], hi = -1, S3 = null, moreOpen = false, snapOn = store.get('snap', true), prop = '';
let results = [], cur = null; // what the modeller said about each step, and the model on screen
let saveT = 0;
function save(now) {
  clearTimeout(saveT);
  const go = () => {
    if (!P) return;
    const all = store.get('all', []).filter((d) => d.id !== P.id);
    if (P.feats.length) all.unshift({ ...P, t: Date.now() });
    if (!store.set('all', all.slice(0, 30)) && !store.set('all', all.slice(0, 8).map((d) => ({ ...d, th: {} }))) && !save.told) { save.told = true; toast("This browser can't keep builds. Save the print file before you leave."); }
  };
  if (now) go(); else saveT = setTimeout(go, 500);
}
const snapDoc = () => JSON.stringify({ feats: P.feats, color: P.color });
function commit() {
  const s = snapDoc();
  if (hist[hi]?.s !== s) { hist = hist.slice(Math.max(0, hi - 80), hi + 1); hist.push({ s, act: act?.id, sk: !!sk }); hi = hist.length - 1; save(); }
  heads();
}
async function go(d) {
  if (sk?.pen.length && d < 0) { sk.pen.pop(); return drawPage(); }
  if (!hist[hi + d]) return;
  hi += d;
  const w = hist[hi];
  Object.assign(P, JSON.parse(w.s));
  S3.color(P.color);
  sel = null; arm = ''; save(); heads();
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
  let n = 0, w = null, local = null, ok, bad;
  const ready = new Promise((a, b) => { ok = a; bad = b; });
  const fallback = async () => { if (local) return; local = true; w?.terminate(); try { local = await (await import('./worker.js')).start(); ok(); } catch (e) { console.error(e); bad(e); } };
  try {
    w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    w.onmessage = ({ data: d }) => { if (d.ready) ok(); else if (d.failed) { console.warn('worker:', d.failed); fallback(); } else { const q = wait.get(d.id); wait.delete(d.id); if (d.err) q?.[1](new Error(d.err)); else q?.[0](d.out); } };
    w.onerror = (e) => { console.warn('worker:', e.message); if (!wait.size) fallback(); };
  } catch (e) { console.warn(e); fallback(); }
  const call = async (fn, ...args) => {
    await ready;
    if (local) { await new Promise((r) => setTimeout(r)); return local[fn](...structuredClone(args)); }
    return new Promise((a, b) => { wait.set(++n, [a, b]); w.postMessage({ id: n, fn, args }); });
  };
  return { ready, call };
})();
let busyT = 0;
function busy(on, text = 'Building') { clearTimeout(busyT); if (!on) $('busy').hidden = true; else busyT = setTimeout(() => { $('busy').textContent = text; $('busy').hidden = false; }, 350); }

let building = null, again = false;
/** Show the build as it stands (up to the step being changed). Only the newest wish is worked out. */
function build() {
  if (building) { again = true; return building; }
  building = (async () => {
    do {
      again = false;
      const p = P, feats = act ? P.feats.slice(0, at() + 1) : P.feats;
      busy(true);
      try {
        const r = await engine.call('build', sk ? feats.slice(0, -1) : feats);
        if (p !== P || !P) break;
        r.steps.forEach((s, i) => { results[i] = { ...s, id: feats[i].id }; });
        cur = r.model;
        if (!again) { S3.setModel(cur); lights(); size(); }
      } catch (e) { console.error(e); toast('Something went wrong. Try undo.'); }
    } while (again);
    building = null; busy(false);
    if (P) { story(); notes(); }
  })();
  return building;
}
const resultOf = (id) => results.find((r) => r.id === id) || {};
function update() { panel(); tools(); story(); lights(); return build(); }

// ---------- steps ----------
const NAMES = { draw: 'Drawing', face: 'Push or pull', solid: 'Shape', round: 'Round', hollow: 'Hollow', lid: 'Lid', mirror: 'Mirror' };
const ICONS = { draw: 'draw', face: 'pull', solid: 'solid', round: 'roundE', hollow: 'hollow', lid: 'lid', mirror: 'mirror' };
/** Gather what the handles need for the step being changed: its page and the model before it. */
async function prepare() {
  const f = F(), id = act?.id;
  if (!f) return;
  const fs = before();
  if (f.t === 'draw' || f.t === 'solid') { const pg = await engine.call('page', fs, f.on); if (act?.id !== id) return; act.page = pg.err ? null : pg; }
  if (f.t === 'draw' && act.page) { const cs = (await engine.call('cells', fs, f.on, f.paths, f.picks)).filter((c) => c.on); if (act?.id !== id) return; act.cells = cs; const big = cs.sort((a, b) => b.area - a.area)[0]; act.mid = big ? big.at : [0, 0]; }
  if (f.t === 'round') { const r = await engine.call('build', fs); if (act?.id === id) act.base = r.model; }
}
async function addStep(f) {
  if (act) await finish(true);
  const s = { id: uid(), ...f };
  P.feats.push(s);
  act = { id: s.id, fresh: true };
  sel = null; arm = ''; shut();
  await prepare();
  if (act?.id !== s.id) return s;
  await update();
  return s;
}
/** Done with the step on screen. Steps that do nothing are dropped. */
async function finish(quiet) {
  if (!act) return;
  const f = F(), id = act.id;
  if (f && ((f.t === 'draw' && !f.paths.length) || (f.t === 'face' && !f.h && !f.thru))) P.feats = P.feats.filter((q) => q !== f);
  if (building) await building;
  if (act?.id !== id) return;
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
  closeBoard(); shut();
  if (act?.id === id) return finish();
  if (act) await finish(true);
  sel = null; arm = '';
  act = { id };
  await prepare();
  update();
}
async function removeStep() {
  const id = act.id;
  P.feats = P.feats.filter((f) => f.id !== id);
  delete P.th?.[id];
  act = null; commit(); await update();
  if (P.feats.length) P.thumb = S3.shot(300, true);
}

// ---------- choosing on the model ----------
const refFace = (i, p) => { const f = cur.faces[i]; return { p, n: f.plane.n, ...(f.k && { k: f.k }) }; };
const refEdge = (m, i) => { const e = m.edges[i]; return { p: e.p, k: e.k }; };
const HINTS = {
  draw: 'Tap a flat side to draw on it, or tap the table', pull: 'Tap a flat side to push or pull it', round: 'Tap an edge to round it', hollow: 'Tap the side that should be open', mirror: 'Tap the flat side to mirror across', solid: 'Tap where it should go', board: 'Tap a flat side, or the table, to stand the page on',
};
async function setArm(k) {
  if (act) await finish(true);
  sel = null; arm = arm === k ? '' : k; panel(); tools(); lights(); notes();
}
async function tap(e) {
  const reach = touchy(e) ? 20 : 11;
  if (act && F()?.t === 'round' && act.base) { // tapping more edges adds them, tapping again takes them off
    const f = F(), i = S3.edge(e, act.base, reach);
    if (i >= 0) {
      const r = refEdge(act.base, i), same = (q) => Math.hypot(...q.p.map((v, j) => v - r.p[j])) < 0.01;
      if (f.e === 'all') f.e = [r]; else if (f.e.some(same)) { if (f.e.length > 1) f.e = f.e.filter((q) => !same(q)); } else f.e = [...f.e, r];
      commit(); return update();
    }
  }
  if (act) await finish(true);
  const face = S3.face(e), flat = face && cur.faces[face.i].plane;
  if (arm === 'round') {
    const i = S3.edge(e, cur, reach * 1.6);
    if (i < 0) { toast('Tap right on an edge, where two sides meet.'); return update(); }
    return addStep({ t: 'round', e: [refEdge(cur, i)], r: 3 }).then(commit);
  }
  if (arm) {
    if (face && !flat) { toast('That side is curved. Pick a flat one.'); return update(); }
    const on = face ? refFace(face.i, face.p) : 'bed', q = face ? null : S3.onPage(e, BEDF);
    if (!face && (arm === 'pull' || arm === 'hollow' || arm === 'mirror')) { toast(cur ? 'Tap a flat side of your build.' : 'Make something first.'); return update(); }
    if (!face && (!q || Math.max(...q.map(Math.abs)) > 110)) return update();
    const k = arm;
    if (k === 'draw') return startDraw(on);
    if (k === 'pull') return addStep({ t: 'face', f: on, h: 5 }).then(commit);
    if (k === 'hollow') return addStep({ t: 'hollow', f: on, w: 2 }).then(commit);
    if (k === 'mirror') return addStep({ t: 'mirror', f: on }).then(commit);
    if (k === 'board') return openBoard(on, face?.p || [...q, 0]);
  }
  const i = S3.edge(e, cur, touchy(e) ? 14 : 8);
  if (i >= 0) sel = { k: 'edge', i, ref: refEdge(cur, i) };
  else if (flat) sel = { k: 'face', i: face.i, ref: refFace(face.i, face.p) };
  else if (face) { sel = null; toast('That side is curved. Tap a flat side or an edge.'); } else sel = null;
  update();
}
const BEDF = { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] };
let hover = -1;
/** What is lit up: the chosen side, or the edges being rounded. */
function lights() { if (!S3) return; S3.lightFace(cur, sel?.k === 'face' && !sk && sel.i < (cur?.faces.length || 0) ? sel.i : -1); overlay(); }

// ---------- lines and handles drawn over the 3D view ----------
const path3 = (pts, close) => { let d = '', on = false; for (let i = 0; i < pts.length; i += 3) { const [x, y, z] = S3.project(pts.slice(i, i + 3)); if (z > 1) { on = false; continue; } d += `${on ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`; on = true; } return d + (close && d ? 'Z' : ''); };
const on3 = (f, [x, y], z = 0) => f.o.map((o, i) => o + f.x[i] * x + f.y[i] * y + f.n[i] * z);
/** The line the size arrow slides along: { o, n, v: size now, set }. */
function axis() {
  if (sk) return null;
  if (bd) { const o = bd.base.p; return { o, n: bd.base.n, v: bd.lift, set: (v) => { bd.lift = v; boardFrame(); } }; }
  if (sel?.k === 'face') return { o: sel.ref.p, n: sel.ref.n, v: 0, start: true };
  const f = act && F();
  if (!f) return null;
  if (f.t === 'face' && !f.thru) return { o: f.f.p, n: f.f.n, v: f.h, set: (v) => { f.h = v; } };
  if (f.t === 'draw' && act.page && f.how !== 'spin' && !f.thru) return { o: on3(act.page.frame, act.mid || [0, 0]), n: act.page.frame.n, v: f.h, set: (v) => { f.h = act.page.where === 'bed' && f.op !== 'cut' ? Math.max(0.5, v) : v; } };
  if (f.t === 'solid' && act.page && 'h' in f.d && !f.thru) { const s = f.op === 'cut' || HOLE[f.k] ? -1 : 1, o = on3(act.page.frame, [f.u, f.v]); return { o, n: act.page.frame.n.map((v) => v * s), v: f.d.h, set: (v) => { f.d.h = Math.max(1, v); } }; }
  return null;
}
function overlay() {
  if (!S3 || !P) return;
  let s = '';
  const f = act && F(), ax = sk ? null : axis();
  if (!sk) {
    if (sel?.k === 'edge' && cur?.edges[sel.i]) s += `<path class="e" d="${path3(cur.edges[sel.i].pts)}"/>`;
    if (hover >= 0 && cur?.edges[hover] && !act) s += `<path class="e hover" d="${path3(cur.edges[hover].pts)}"/>`;
    if (f?.t === 'round' && act.base) for (const e of act.base.edges) if (f.e !== 'all' && f.e.some((r) => Math.hypot(...r.p.map((v, j) => v - e.p[j])) < 0.01)) s += `<path class="e" d="${path3(e.pts)}"/>`;
    if (f?.t === 'draw' && act.page && act.cells) s += `<path class="sk" d="${act.cells.flatMap((c) => c.loops.map((l) => path3(l.flatMap((p) => on3(act.page.frame, p)), true))).join('')}"/>`;
  }
  const A = $('arrow'), Z = $('size'), M = $('mv');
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
  const mv = f?.t === 'solid' && act.page && !sk;
  M.hidden = !mv;
  if (mv) { const p = S3.project(on3(act.page.frame, [f.u, f.v])); M.style.transform = `translate(${clamp(p[0], 26, S3.w - 26)}px,${clamp(p[1] + (HOLE[f.k] ? 0 : 30), 26, S3.h - 26)}px)`; }
  $('over').innerHTML = s;
  if (sk) drawPage();
}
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
      made = { t: 'face', f: sel.ref, h: v };
      const s = { id: uid(), ...made };
      P.feats.push(s); act = { id: s.id, fresh: true }; sel = null;
      panel(); tools(); lights(); build();
      return;
    }
    a = axis() || a;
    if (v === a.v) return;
    const side = Math.sign(a.v);
    a.set(v);
    if (act && F()?.t === 'draw' && Math.sign(v) !== side) panel();
    overlay(); if (!bd) build(); 
    sync();
  };
  const up = () => { A.removeEventListener('pointermove', move); A.removeEventListener('pointerup', up); A.removeEventListener('pointercancel', up); if (bd) panel(); else if (act) { commit(); panel(); } };
  A.addEventListener('pointermove', move); A.addEventListener('pointerup', up); A.addEventListener('pointercancel', up);
}
/** Keep the panel's own slider for the same size in step with the arrow. */
function sync() { const a = axis(), r = $('panel').querySelector('.main input[type=range]'), n = $('panel').querySelector('.main input[type=number]'); if (a && r) { const v = +r.min > 0 ? Math.abs(a.v) : a.v; r.value = v; n.value = fmt(v); r.style.setProperty('--v', clamp((v - r.min) / (r.max - r.min), 0, 1) * 100 + '%'); } }
function dragMove(e) {
  e.preventDefault();
  const f = F(), M = $('mv'), fr = act.page.frame, p0 = S3.onPage(e, fr), u0 = f.u, v0 = f.v;
  try { M.setPointerCapture(e.pointerId); } catch { /* gone already */ }
  const mid = act.page.lines.length ? S.box(act.page.lines.map((l) => ({ c: false, s: l[0], g: l.slice(1).map((p) => ({ t: 'L', p })) }))) : [0, 0, 0, 0], c = [(mid[0] + mid[2]) / 2, (mid[1] + mid[3]) / 2];
  const move = (m) => {
    const p = S3.onPage(m, fr);
    if (!p || !p0) return;
    const q = [u0 + p[0] - p0[0], v0 + p[1] - p0[1]].map((v, i) => (snapOn && Math.abs(v - c[i]) < 2 ? c[i] : Math.round(v / stepFor()) * stepFor()));
    if (q.some((v) => Math.abs(v) > 400)) return;
    [f.u, f.v] = q; overlay(); build();
  };
  const up = () => { M.removeEventListener('pointermove', move); M.removeEventListener('pointerup', up); M.removeEventListener('pointercancel', up); commit(); };
  M.addEventListener('pointermove', move); M.addEventListener('pointerup', up); M.addEventListener('pointercancel', up);
}

// ---------- the drawing page ----------
async function startDraw(on) {
  if (act) await finish(true);
  const s = { id: uid(), t: 'draw', on, paths: [], picks: null, how: 'pull', h: on === 'bed' ? 10 : on.board ? 10 : 5 };
  P.feats.push(s); act = { id: s.id, fresh: true };
  sel = null; arm = '';
  return openSketch(P.feats.length - 1, 'shapes');
}
async function openSketch(i, tool) {
  const f = P.feats[i], pg = await engine.call('page', P.feats.slice(0, i), f.on);
  if (!P || P.feats[i] !== f) return;
  if (pg.err) { toast(pg.err); return update(); }
  act = { ...act, id: f.id, page: pg };
  const L = pg.lines.map((l) => ({ c: false, s: l[0], g: l.slice(1).map((p) => ({ t: 'L', p })) }));
  sk = { i, page: pg.frame, where: pg.where, under: L, tool: tool || (f.paths.length ? 'move' : 'shapes'), sel: null, pen: [], cells: [], cur: null, drag: null, by: 3 };
  shut(); setTool(sk.tool, true);
  await build();
  if (!sk) return;
  $('cv').setAttribute('hidden', ''); $('hint').textContent = '';
  await S3.enter(pg.frame, fitView());
  if (!sk) return;
  $('cv').removeAttribute('hidden');
  await cells(); panel();
}
function fitView() {
  const f = P.feats[sk.i], all = [...sk.under, ...f.paths], b = all.length ? S.box(all) : [-42, -42, 42, 42], w = Math.max(24, b[2] - b[0]) * 1.35, hh = Math.max(24, b[3] - b[1]) * 1.45;
  return { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, s: Math.min(S3.w / w, S3.h / hh) };
}
function leaveSketch() { sk = null; $('cv').setAttribute('hidden', ''); $('cv').innerHTML = ''; S3.leave(); }
async function doneSketch() {
  endPen();
  const f = P.feats[sk.i];
  await cells();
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
  if (!noCommit) { f.picks = null; commit(); }
  drawPage(); panel();
  await cells();
}
let cellsN = 0;
async function cells() {
  const me = ++cellsN, f = P.feats[sk.i];
  const c = await engine.call('cells', P.feats.slice(0, sk.i), f.on, f.paths, f.picks);
  if (sk && me === cellsN) { sk.cells = c; drawPage(); }
}
const setPaths = (l) => { P.feats[sk.i].paths = l; };
const put = (p) => setPaths(paths().map((q) => (q.id === p.id ? p : q)));
const picked = () => paths().find((p) => p.id === sk.sel);

/** Click a point into place: onto line ends and middles, onto lines, level with the last point, or onto the grid. */
function snap(q, { from = null, skip = null } = {}) {
  sk.mark = null;
  if (!snapOn) return q;
  const r = (sk.touch ? 18 : 11) / S3.view.s, spots = [[0, 0]];
  const mine = paths().filter((p) => p.id !== skip);
  for (const p of mine) { for (const n of S.nodes(p)) spots.push(n); for (const { s, g } of S.segs(p)) if (g.t !== 'C') spots.push(S.at(s, g, 0.5)); if (p.gen) spots.push([p.gen.x, p.gen.y]); }
  for (const u of sk.under) { const n = S.nodes(u); spots.push(n[0], n[n.length - 1]); if (n.length === 2) spots.push([(n[0][0] + n[1][0]) / 2, (n[0][1] + n[1][1]) / 2]); }
  if (sk.under.length) { const b = S.box(sk.under); spots.push([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]); }
  for (const p of sk.pen) spots.push(p);
  let best = null, bd2 = r;
  for (const p of spots) { if (from && S.dist(p, from) < 1e-6) continue; const d = S.dist(p, q); if (d < bd2) { bd2 = d; best = p; } }
  if (best) { sk.mark = best; return best; }
  const n = S.nearest([...mine, ...sk.under], q);
  if (n && n.d < r * 0.7) { // slide along the line, but keep level with the last point if that is close
    sk.mark = n.p; return n.p;
  }
  const g = S3.view.s > 14 ? 0.5 : 1, out = q.map((v) => Math.round(v / g) * g);
  if (from) {
    if (Math.abs(q[0] - from[0]) < r) out[0] = from[0];
    if (Math.abs(q[1] - from[1]) < r) out[1] = from[1];
    const dx = q[0] - from[0], dy = q[1] - from[1];
    if (Math.abs(Math.abs(dx) - Math.abs(dy)) < r && Math.abs(dx) > r) { const k = Math.round((Math.abs(dx) + Math.abs(dy)) / 2 / g) * g; out[0] = from[0] + Math.sign(dx) * k; out[1] = from[1] + Math.sign(dy) * k; }
  }
  return out;
}

const SKHELP = {
  move: 'Tap a shape to change it. Drag it to move it.', line: 'Tap from corner to corner. Tap the first corner again to close the shape.', shapes: '', free: 'Draw with your finger, pen or mouse. Join the ends to close the shape.',
  bend: 'Drag a yellow dot to bend a line. Or tap two spots to make a new curved line.', corner: 'Drag a yellow dot away from its corner to make it round.', trim: 'Tap the bit of line you want to take away.', outline: 'Tap a closed shape to get a matching one around it.', color: 'Tap an area to color it in or leave it out. Colored areas get pulled.',
};
function setTool(t, first) {
  if (!first) endPen();
  sk.tool = t; sk.drag = null; sk.piece = null; sk.out = null; sk.cur = null; sk.mark = null;
  if (t !== 'move') sk.sel = null;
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
    setPaths(S.join(paths(), { id: uid(), c: false, s: pts[0], g: pts.slice(1).map((p) => ({ t: 'L', p })) }));
    changed();
  }
  sk.pen = []; sk.cur = null;
}
function penPoint(q) {
  const pen = sk.pen, last = pen[pen.length - 1];
  if (last && S.dist(last, q) < 0.05) return;
  if (sk.tool === 'line' && pen.length > 2 && S.dist(q, pen[0]) < 1e-6) {
    const pts = pen.slice(); sk.pen = [];
    setPaths([...paths(), { id: uid(), c: true, s: pts[0], g: [...pts.slice(1), pts[0]].map((p) => ({ t: 'L', p })) }]);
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
/** Yellow dots of the current tool: what can be dragged on the page. */
function dots() {
  const out = [];
  if (sk.tool === 'bend') paths().forEach((p) => S.segs(p).forEach(({ s, g, i }) => g.t !== 'C' && out.push({ p: S.at(s, g, 0.5), do: 'bend', path: p, i })));
  if (sk.tool === 'corner') paths().forEach((p) => S.corners(p).forEach((c) => out.push({ p: c.c, do: 'corner', path: p, i: c.i, k: c })));
  const q = sk.tool === 'move' && picked();
  if (q) {
    const b = S.box([q]), pad = 26 / S3.view.s;
    out.push({ p: [b[2] + pad, b[1] - pad], do: 'size', path: q, box: b, y: 1, ic: 'size' }, { p: [(b[0] + b[2]) / 2, b[3] + pad * 1.3], do: 'turn', path: q, box: b, y: 1 });
    if (S.segs(q).length <= 14 && !(q.gen && ['circle', 'slot', 'round', 'half', 'pie'].includes(q.gen.k)) && !q.g.every((g) => g.t === 'C')) S.nodes(q).forEach((p, i) => out.push({ p, do: 'node', path: q, i, w: 1 }));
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
  paths().forEach((p) => out.push(`<path class="pl${p.id === sk.sel ? ' on' : ''}" d="${D(S.points(p), p.c)}"/>`));
  if (sk.piece) out.push(`<path class="pl cut" d="${D(S.points({ c: false, s: sk.piece.show.s, g: [sk.piece.show.g] }))}"/>`);
  if (sk.ink) out.push(`<path class="pl pen" d="${D(sk.ink)}"/>`);
  const lab = (a, b, t) => { const [x, y] = scr([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]), w = t.length * 9 + 18; return `<g transform="translate(${x.toFixed(1)} ${(y - 24).toFixed(1)})"><rect class="labb" x="${-w / 2}" y="-14" width="${w}" height="26" rx="10"/><text class="lab" y="5">${t}</text></g>`; };
  if (sk.pen.length) {
    const l = sk.cur ? [...sk.pen, sk.cur] : sk.pen;
    out.push(`<path class="pl pen" d="${D(l)}"/>`, ...sk.pen.map((p, i) => { const q = scr(p); return `<circle class="dot${i ? '' : ' y'}" cx="${q[0]}" cy="${q[1]}" r="${i ? 5 : 9}"/>`; }));
    if (sk.cur) { const a = sk.pen[sk.pen.length - 1]; if (S.dist(a, sk.cur) > 0.5) out.push(lab(a, sk.cur, `${fmt(S.dist(a, sk.cur))} mm`)); }
  }
  if (sk.mark && (sk.cur || sk.drag)) { const q = scr(sk.mark); out.push(`<circle class="snapm" cx="${q[0]}" cy="${q[1]}" r="13"/>`); }
  for (const d of dots()) {
    const q = scr(d.p);
    if (d.do === 'size') out.push(`<g transform="translate(${q[0]} ${q[1]})"><circle class="dot y" r="13"/><path d="M-5-5L5 5M5 0v5h-5M-5 0v-5h5" fill="none" stroke="#14213d" stroke-width="2.4" stroke-linecap="round"/></g>`);
    else if (d.do === 'turn') out.push(`<g transform="translate(${q[0]} ${q[1]})"><circle class="dot y" r="13"/><path d="M5-3a6 6 0 1 0 1 4M6-7v5h-5" fill="none" stroke="#14213d" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></g>`);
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
  if (dot) { sk.drag = { ...start, ...dot, from: structuredClone(dot.path) }; if (!P.feats[sk.i].picks) sk.cells = []; return; }
  if (t === 'free') { sk.ink = [q]; sk.drag = { do: 'ink', ...start }; return; }
  if (t === 'line' || t === 'bend') { sk.cur = snap(q, { from: sk.pen[sk.pen.length - 1] }); sk.drag = { do: 'pen', ...start }; return drawPage(); }
  if (t === 'move' || t === 'shapes') {
    const n = S.nearest(paths(), q);
    let hit = n && n.d < near ? paths()[n.k] : null;
    if (!hit) { const l = paths().filter((p) => p.c && insidePath(p, q)); hit = l.find((p) => p.id === sk.sel) || l.sort((a, b) => areaBox(a) - areaBox(b))[0]; }
    if (hit) { if (t === 'shapes') { sk.tool = 'move'; shut(); tools(); } sk.sel = hit.id; sk.drag = { do: 'shift', ...start, path: hit, from: structuredClone(hit), box: S.box([hit]) }; drawPage(); return; }
  }
  sk.drag = { do: 'pan', ...start, v: { ...S3.view } };
}
const insidePath = (p, [x, y]) => { const l = S.points(p); let c = false; for (let i = 0, j = l.length - 1; i < l.length; j = i++) { const a = l[i], b = l[j]; if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
const areaBox = (p) => { const b = S.box([p]); return (b[2] - b[0]) * (b[3] - b[1]); };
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
    if (sk.tool === 'trim') { const z = S.pieceAt(paths(), q, sk.under); sk.piece = z && z.d < 14 / S3.view.s ? z : null; drawPage(); } else if ((sk.tool === 'line' || sk.tool === 'bend') && !touchy(e)) { sk.cur = snap(q, { from: sk.pen[sk.pen.length - 1] }); drawPage(); }
    return;
  }
  const far = Math.hypot(e.clientX - D.e[0], e.clientY - D.e[1]);
  if (!D.go && far < 5) return;
  D.go = true;
  const d = [q[0] - D.q[0], q[1] - D.q[1]];
  if (D.do === 'pan') { S3.view = { ...D.v, x: D.v.x - (e.clientX - D.e[0]) / D.v.s, y: D.v.y + (e.clientY - D.e[1]) / D.v.s }; return S3.look2D(); }
  if (D.do === 'ink') { for (const c of e.getCoalescedEvents?.() || [e]) { const z = page2(c), l = sk.ink[sk.ink.length - 1]; if (S.dist(z, l) > 1.5 / S3.view.s) sk.ink.push(z); } }
  if (D.do === 'pen') sk.cur = snap(q, { from: sk.pen[sk.pen.length - 1] });
  if (D.do === 'shift') { // the middle clicks to other middles and to the face's middle
    const c = D.from.gen ? [D.from.gen.x, D.from.gen.y] : [(D.box[0] + D.box[2]) / 2, (D.box[1] + D.box[3]) / 2], to = snap([c[0] + d[0], c[1] + d[1]], { skip: D.path.id });
    put(S.moved(D.from, { d: [to[0] - c[0], to[1] - c[1]] }));
  }
  if (D.do === 'node') { const n = S.nodes(D.from), k = n.length; put(S.moveNode(D.from, D.i, snap(q, { skip: D.path.id, from: n[(D.i + k - 1) % k] }))); }
  if (D.do === 'bend') { sk.mark = null; const p = S.bend(D.from, D.i, q, 6 / S3.view.s); put(p); D.label = null; }
  if (D.do === 'corner') { const r = Math.max(0, Math.round(S.dist(q, D.k.c) * 0.8 * 2) / 2), p = r > 0.2 && S.roundCorner(D.from, D.i, r); put(p || D.from); D.label = p ? [D.k.c, `${fmt(Math.min(r, D.k.room * Math.tan(D.k.half)))} mm`] : null; }
  if (D.do === 'size') {
    const b = D.box, o = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], g = D.from.gen;
    let k = Math.max(0.05, S.dist(q, o) / S.dist(D.p, o));
    if (snapOn && g) k = Math.max(1, Math.round(g.w * k)) / g.w;
    const p = S.moved(D.from, { k, o: g ? [g.x, g.y] : o });
    put(p); const z = S.box([p]); D.label = [[(z[0] + z[2]) / 2, z[1]], `${fmt(z[2] - z[0])} × ${fmt(z[3] - z[1])} mm`];
  }
  if (D.do === 'turn') {
    const b = D.box, o = D.from.gen ? [D.from.gen.x, D.from.gen.y] : [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
    let a = ((Math.atan2(q[1] - o[1], q[0] - o[0]) - Math.atan2(D.q[1] - o[1], D.q[0] - o[0])) * 180) / Math.PI;
    if (snapOn) { const r0 = D.from.gen?.r || 0; const t = Math.round((a + r0) / 15) * 15; a = t - r0; }
    put(S.moved(D.from, { deg: a, o })); D.label = [o, `${Math.round(((a % 360) + 360) % 360)}°`];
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
  if (D.go) return;
  if (sk.tool === 'trim') { const z = S.pieceAt(paths(), q, sk.under); sk.piece = null; if (z && z.d < (sk.touch ? 24 : 14) / S3.view.s) { setPaths(S.trim(paths(), z)); return changed(); } }
  if (sk.tool === 'outline') {
    const n = S.nearest(paths(), q), hit = (n && n.d < (sk.touch ? 24 : 13) / S3.view.s && paths()[n.k].c && paths()[n.k]) || paths().filter((p) => p.c && insidePath(p, q)).sort((a, b) => areaBox(a) - areaBox(b))[0];
    if (hit) { sk.out = { src: S.whole(hit), ids: [] }; return outline(sk.by).then(() => changed()); }
    toast('Tap a closed shape.');
  }
  if (sk.tool === 'color') {
    const inC = (c) => c.loops.reduce((k, l) => k + insidePath({ c: true, s: l[0], g: l.slice(1).map((p) => ({ t: 'L', p })) }, q), 0) === 1, c = sk.cells.find(inC);
    if (c) { c.on = !c.on; P.feats[sk.i].picks = sk.cells.filter((z) => z.on).map((z) => z.at); commit(); return drawPage(); }
  }
  if (sk.tool === 'move') { if (D.do === 'pan') sk.sel = null; if (!sk.cells.length) cells(); drawPage(); panel(); }
}
/** Loose freehand ends click onto nearby line ends. */
function snapEnds(p) {
  if (p.c) return p;
  const e = p.g[p.g.length - 1], a = snap(p.s), b = snap(e.p); sk.mark = null;
  p.g[0].a = [p.g[0].a[0] + a[0] - p.s[0], p.g[0].a[1] + a[1] - p.s[1]]; p.s = a;
  e.b = [e.b[0] + b[0] - e.p[0], e.b[1] + b[1] - e.p[1]]; e.p = b;
  return p;
}
async function outline(by) {
  sk.by = by;
  const o = sk.out;
  if (!o) return;
  const l = Math.abs(by) < 0.1 ? [] : await engine.call('outline', o.src, by);
  if (!sk || sk.out !== o) return;
  setPaths([...paths().filter((p) => !o.ids.includes(p.id)), ...l.map((p) => ({ ...p, id: uid() }))]);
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
  const make = (k, [, d]) => async () => {
    const hole = !!HOLE[k], s = sel?.k === 'face' ? sel.ref : null;
    if (hole && !s) { shut(); toast('Tap a flat side first, then pick the hole.'); sel = null; return update(); }
    let on = s || 'bed', u = 0, v = 0;
    if (s) { const pg = await engine.call('page', P.feats, s); if (!pg.err) { const q = pg.frame, z = s.p.map((c, i) => c - q.o[i]); u = Math.round(q.x.reduce((t, c, i) => t + c * z[i], 0)); v = Math.round(q.y.reduce((t, c, i) => t + c * z[i], 0)); } } else if (cur) { u = Math.round(cur.box[3] + d.w / 2 + 6); if (u + d.w / 2 > 88) u = 0; }
    await addStep({ t: 'solid', k, on, u, v, r: 0, d: { ...d }, ...(hole && { thru: true }) }); commit();
  };
  const row = (o) => Object.entries(o).map(([k, d]) => h('button', { html: icon(k === 'round' ? 'holeR' : k), onclick: make(k, d) }, h('span', {}, d[0])));
  shelf('solid', h('h3', {}, sel?.k === 'face' ? 'Add to the side you picked' : 'Add a shape'), row(SOLID), h('h3', {}, 'Ready-made holes'), row(HOLE));
  tools();
}
function moreShelf() {
  const wide = (ic, name, text, f) => h('button', { class: 'wide', html: icon(ic), onclick: () => { shut(); f(); } }, h('span', {}, h('b', {}, name), text));
  const face = sel?.k === 'face' ? sel.ref : null, on = (k, f) => () => (face ? addStep({ ...f, f: face }).then(commit) : setArm(k));
  shelf('more', h('h3', {}, 'More tools'),
    wide('hollow', 'Hollow it out', 'Turn a solid shape into a cup or a box.', on('hollow', { t: 'hollow', w: 2 })),
    wide('lid', 'Add a lid', 'Make a lid that fits what you hollowed out.', addLid),
    wide('mirror', 'Mirror', 'Copy everything across a flat side.', on('mirror', { t: 'mirror' })),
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
  const el = $('panel'), top = el.scrollTop, was = el.dataset.k, k = sk ? 'sk' + sk.tool + (sk.sel || '') : bd ? 'bd' : act ? act.id : sel ? sel.k : arm;
  const kids = sk ? sketchPanel() : bd ? boardPanel() : act ? stepPanel() : sel ? selPanel() : arm === 'round' ? roundPanel() : null;
  el.hidden = !kids;
  if (kids) el.replaceChildren(...kids.flat().filter(Boolean));
  el.dataset.k = k; el.scrollTop = was === k ? top : 0;
}
const head = (t, done) => h('div', { class: 'head' }, h('h2', {}, t), done && h('button', { class: 'done', id: 'pDone', onclick: done }, 'Done'));
const roundPanel = () => [head('Round'), note('Tap an edge on your build. Tap more edges to round them together.'), btn('roundE', 'Round everything', () => { if (!cur) return toast('Make something first.'); addStep({ t: 'round', e: 'all', r: 2, keep: true }).then(commit); }, 'big')];
function selPanel() {
  if (sel.k === 'edge') return [head('This edge'), btn('roundE', 'Round it', () => addStep({ t: 'round', e: [sel.ref], r: 3 }).then(commit), 'big'), btn('bevel', 'Slice it flat', () => addStep({ t: 'round', e: [sel.ref], r: 3, bevel: true }).then(commit), 'big alt')];
  const r = sel.ref;
  return [head('This side'), btn('draw', 'Draw on it', () => startDraw(r), 'big'), btn('pull', 'Push or pull it', () => addStep({ t: 'face', f: r, h: 5 }).then(commit), 'big alt'), btn('solid', 'Add a shape here', solidShelf, 'big alt'), btn('hollow', 'Hollow out from here', () => addStep({ t: 'hollow', f: r, w: 2 }).then(commit), 'big alt'), note('Or drag the yellow arrow.')];
}
function boardPanel() {
  const set = (k) => (v) => { bd[k] = v; boardFrame(); }, o = { end: () => {} };
  return [head('Tilted page'), slider('Tilt', bd.tilt, 0, 180, 5, set('tilt'), { ...o, unit: '°' }), slider('Turn', bd.turn, 0, 345, 15, set('turn'), { ...o, unit: '°' }), h('div', { class: 'main' }, slider('Lift', bd.lift, -50, 150, 1, set('lift'), o)),
    btn('draw', 'Draw on it', () => { const f = bd.frame; closeBoard(); startDraw({ board: f }); }, 'big'), btn('', 'Never mind', () => { closeBoard(); update(); }, 'big alt')];
}
function stepPanel() {
  const f = F();
  if (!f) return null;
  const live = (fn) => (v) => { fn(v); overlay(); build(); }, pick = (fn) => (v) => { fn(v); commit(); update().then(fitIn); }, r = resultOf(f.id), out = [];
  const main = (s) => h('div', { class: 'main' }, s);
  const isCut = f.op === 'cut' || (!f.op && (act.page?.where === 'face' || f.t === 'face') && f.h < 0);
  let name = NAMES[f.t];
  if (f.t === 'draw') {
    name = { pull: 'Push or pull', twist: 'Twist', spin: 'Spin' }[f.how];
    out.push(options('', f.how, [['pull', 'Pull', 'pull'], ['twist', 'Twist', 'twist'], ['spin', 'Spin', 'spin']], pick((v) => { f.how = v; if (v === 'twist') { f.turn ??= 45; if (Math.abs(f.h) < 15) f.h = 30; } if (v !== 'pull') f.thru = false; })));
    if (f.how === 'spin') {
      out.push(options('Spin around its', f.side || 'left', [['left', 'Left side'], ['right', 'Right side']], pick((v) => { f.side = v; })), slider('Hole in the middle', f.gap || 0, 0, 40, 0.5, live((v) => { f.gap = v; })), options('', f.op === 'cut' ? 'cut' : 'add', [['add', 'Add on', 'addOn'], ['cut', 'Cut away', 'cutIn']], pick((v) => { f.op = v; })));
    } else {
      const s = f.h < 0 ? -1 : 1;
      if (!f.thru) out.push(main(slider(isCut ? 'How deep' : 'How tall', Math.abs(f.h), 0.5, 120, 0.5, live((v) => { f.h = s * v; }))));
      if (f.how === 'twist') out.push(slider('Twist', f.turn, -360, 360, 5, live((v) => { f.turn = v; }), { unit: '°' }));
      const where = act.page?.where;
      if (where && cur) out.push(options('', isCut || f.thru ? 'cut' : 'add', [['add', 'Add on', 'addOn'], ['cut', 'Cut away', 'cutIn']], pick((v) => { f.thru = false; if (where === 'face') { f.op = undefined; f.h = Math.abs(f.h || 5) * (v === 'cut' ? -1 : 1); } else f.op = v === 'cut' ? 'cut' : undefined; })));
      if (where === 'face' && (isCut || f.thru) && f.how === 'pull') out.push(btn('thruIn', f.thru ? 'Goes all the way through' : 'Cut all the way through', () => { f.thru = !f.thru; if (!f.thru) f.h = -5; commit(); update(); }, 'big alt'));
    }
    out.push(btn('draw', 'Change the drawing', () => openSketch(at(), 'move'), 'big alt'));
  }
  if (f.t === 'face') out.push(f.thru ? null : main(slider('How far', f.h, -60, 100, 0.5, live((v) => { f.h = v; }))), note('Out makes it bigger. In cuts it away.'));
  if (f.t === 'solid') {
    const hole = HOLE[f.k]; name = (hole || SOLID[f.k])[0];
    for (const k of Object.keys(f.d)) if (!(k === 'h' && f.thru)) { const s = slider(hole && k === 'h' ? 'Deep' : DIM[k], f.d[k], k === 't' || hole ? 1 : 2, k === 't' ? 30 : hole ? 20 : 120, 0.5, live((v) => { f.d[k] = Math.max(0.5, v); })); out.push(k === 'h' ? main(s) : s); }
    if (['box', 'pyramid', 'wedge'].includes(f.k)) out.push(slider('Turn', f.r, 0, 345, 15, live((v) => { f.r = v; }), { unit: '°' }));
    if (hole) out.push(options('', f.thru ? 't' : 'd', [['t', 'All the way through'], ['d', 'Part way']], pick((v) => { f.thru = v === 't'; })));
    else if (at() > 0) out.push(options('', f.op === 'cut' ? 'cut' : 'add', [['add', 'Add on', 'addOn'], ['cut', 'Cut away', 'cutIn']], pick((v) => { f.op = v === 'cut' ? 'cut' : undefined; })));
    if (act.page?.lines.length) out.push(btn('center', 'Put it in the middle', () => { const b = S.box(act.page.lines.map((l) => ({ c: false, s: l[0], g: l.slice(1).map((p) => ({ t: 'L', p })) }))); f.u = (b[0] + b[2]) / 2; f.v = (b[1] + b[3]) / 2; commit(); update(); }, 'big alt'));
  }
  if (f.t === 'round') out.push(slider('How round', f.r, 0.5, 30, 0.5, live((v) => { f.r = v; })), options('', f.bevel ? 'b' : 'r', [['r', 'Round', 'roundE'], ['b', 'Flat slice', 'bevel']], pick((v) => { f.bevel = v === 'b'; })),
    f.e === 'all' ? h('button', { class: 'sw' + (f.keep ? ' on' : ''), role: 'switch', 'aria-checked': String(!!f.keep), onclick: () => { f.keep = !f.keep; commit(); update(); } }, 'Keep the bottom flat', h('i')) : note('Tap more edges to add them. Tap one again to leave it out.'));
  if (f.t === 'hollow') out.push(slider('Wall thickness', f.w, 0.8, 10, 0.2, live((v) => { f.w = v; })));
  if (f.t === 'lid') out.push(slider('Lid thickness', f.h, 1, 12, 0.5, live((v) => { f.h = v; })), slider('Rim that goes inside', f.lip, 1, 20, 0.5, live((v) => { f.lip = v; })), slider('Wiggle room', f.gap, 0, 1, 0.05, live((v) => { f.gap = v; })), options('Lay it down', f.up ? 'u' : 'd', [['d', 'Inside up'], ['u', 'Top up']], pick((v) => { f.up = v === 'u' || undefined; })), note(f.up ? 'Good for drawing on the top. Turn supports on in Bambu Studio to print it this way.' : 'Prints best this way. More wiggle room makes a looser lid.'));
  if (f.t === 'mirror') out.push(note('Everything so far is copied across that side.'));
  return [head(name, () => finish()), h('p', { id: 'say', class: 'warn', hidden: !r.err }, r.err || ''), ...out, btn('trash', act.fresh ? 'Take it away' : 'Delete this step', removeStep, 'big alt no')];
}
/** Messages from the modeller, and what to do next. */
function notes() {
  const f = act && !sk && F(), r = f && resultOf(f.id), say = $('say');
  let t = '';
  if (say) { say.hidden = !r?.err; say.textContent = r?.err || ''; }
  if (sk) t = sk.pen.length ? '' : SKHELP[sk.tool];
  else if (bd) t = 'Tilt the page, then draw on it';
  else if (f && r?.used && r.used < (f.r ?? f.w) - 0.001) t = `${f.t === 'round' ? 'As round' : 'As thick'} as it can go here: ${fmt(r.used)} mm`;
  else if (arm) t = HINTS[arm];
  else if (P && !P.feats.length) t = 'Tap Draw to start, or add a ready-made shape';
  $('hint').textContent = t;
  $('stage').classList.toggle('aim', !!arm);
}
const GEN = { w: 'Wide', h: 'Tall', t: 'Thick', cr: 'Corner', n: 'Sides', a: 'Slice' };
function sketchPanel() {
  const p = picked(), out = [];
  const title = { move: p ? (p.gen ? S.KINDS[p.gen.k].name : 'Your shape') : 'Drawing', line: 'Line', shapes: 'Shapes', free: 'Freehand', bend: 'Bend', corner: 'Round a corner', trim: 'Trim', outline: 'Outline', color: 'Color in' }[sk.tool];
  if (p) {
    const g = p.gen;
    if (g) for (const k of Object.keys(S.KINDS[g.k].d)) {
      const big = k === 'n' ? 12 : k === 'a' ? 350 : k === 't' || k === 'cr' ? 40 : 150, small = k === 'n' ? 3 : k === 'a' ? 10 : k === 'cr' ? 0 : 1;
      out.push(slider(GEN[k], g[k], small, big, k === 'n' ? 1 : k === 'a' ? 5 : 0.5, (v) => { const q = picked(); put(S.regen({ id: q.id, gen: { ...q.gen, [k]: k === 'n' ? clamp(Math.round(v), 3, 40) : Math.max(small, v) } })); drawPage(); }, { unit: k === 'n' ? '' : k === 'a' ? '°' : 'mm', end: () => changed() }));
    }
    out.push(h('div', { class: 'act', style: 'grid-template-columns:repeat(3,1fr)' }, btn('copy', 'Copy', () => { const q = { ...S.moved(p, { d: [6, -6] }), id: uid() }; setPaths([...paths(), q]); sk.sel = q.id; changed(); }), btn('center', 'Middle', () => { const u = sk.under.length ? S.box(sk.under) : [0, 0, 0, 0], b = S.box([p]); put(S.moved(p, { d: [(u[0] + u[2] - b[0] - b[2]) / 2, (u[1] + u[3] - b[1] - b[3]) / 2] })); changed(); }), btn('trash', 'Delete', removePath)));
  }
  if (sk.tool === 'outline') out.push(slider('How far out', sk.by, -20, 20, 0.5, (v) => { outline(v); }, { end: () => sk.out && changed() }), note('Below zero goes inside. Nice for frames and walls.'));
  if (sk.tool === 'line' && sk.pen.length > 1) out.push(btn('check', 'Stop the line here', () => { endPen(); panel(); }, 'big alt'));
  return [head(title, doneSketch), sk.tool === 'shapes' ? note('Pick a shape. Put one inside another to make a hole.') : null, ...out];
}
function removePath() { setPaths(paths().filter((p) => p.id !== sk.sel)); sk.sel = null; changed(); }

// ---------- buttons round the edge ----------
function tools() {
  const t = $('tools'), one = (k, ic, name, f, on, sm) => h('button', { class: (on ? 'on' : '') + (sm ? ' sm' : ''), html: icon(ic), onclick: f, 'aria-pressed': String(!!on), 'data-t': k }, h('span', {}, name));
  t.classList.toggle('many', !!sk && moreOpen);
  if (sk) {
    const s = (k, ic, n, sm) => one(k, ic, n, () => setTool(k), sk.tool === k, sm);
    const extra = ['bend', 'corner', 'trim', 'outline'];
    if (extra.includes(sk.tool)) moreOpen = true;
    t.replaceChildren(s('shapes', 'shapes', 'Shapes'), s('line', 'line', 'Line'), s('free', 'free', 'Freehand'), s('move', 'move', 'Move'), s('color', 'color', 'Color in'),
      ...(moreOpen ? [s('bend', 'bend', 'Bend', 1), s('corner', 'corner', 'Round corner', 1), s('trim', 'trim', 'Trim', 1), s('outline', 'outline', 'Outline', 1)] : []), one('more', moreOpen ? 'close' : 'more', moreOpen ? 'Fewer' : 'More', () => { moreOpen = !moreOpen; if (!moreOpen && extra.includes(sk.tool)) setTool('move'); tools(); }));
    if (moreOpen && t.scrollWidth > t.clientWidth) t.querySelector('.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  } else {
    const open = $('shelf').hidden ? '' : $('shelf').dataset.k, f = act && F(), go = (fn) => () => { shut(); closeBoard(); fn(); };
    t.replaceChildren(one('draw', 'draw', 'Draw', go(() => (sel?.k === 'face' ? startDraw(sel.ref) : !P.feats.length ? startDraw('bed') : setArm('draw'))), arm === 'draw'),
      one('pull', 'pull', 'Push / Pull', go(() => (sel?.k === 'face' ? addStep({ t: 'face', f: sel.ref, h: 5 }).then(commit) : setArm('pull'))), arm === 'pull' || f?.t === 'face'),
      one('round', 'roundE', 'Round', go(() => (sel?.k === 'edge' ? addStep({ t: 'round', e: [sel.ref], r: 3 }).then(commit) : setArm('round'))), arm === 'round' || f?.t === 'round'),
      one('solid', 'solid', 'Add a shape', async () => { closeBoard(); if (act) { await finish(true); update(); } arm = ''; panel(); notes(); solidShelf(); }, open === 'solid' || f?.t === 'solid'),
      one('more', 'more', 'More tools', async () => { closeBoard(); if (act) { await finish(true); update(); } arm = ''; panel(); notes(); moreShelf(); }, open === 'more'));
  }
  $('zoom').replaceChildren(h('button', { id: 'bSnap', class: snapOn ? 'on' : '', role: 'switch', 'aria-checked': String(snapOn), html: icon('magnet'), onclick: () => { snapOn = !snapOn; store.set('snap', snapOn); tools(); } }, 'Snap'), btn('home', '', () => (sk ? (S3.view = fitView(), S3.look2D()) : S3.home()), 'ic', { 'aria-label': 'Back to the usual view', id: 'bView' }));
}
function story() {
  const el = $('story');
  if (!P) return;
  if (!P.feats.length) return el.replaceChildren(note('Your steps show up here. Tap one later to change it.'));
  el.replaceChildren(...P.feats.map((f, i) => { const r = resultOf(f.id), th = P.th?.[f.id]; return h('button', { class: (act?.id === f.id ? 'on' : '') + (r.err ? ' bad' : ''), 'aria-label': `Step ${i + 1}: ${NAMES[f.t]}${r.err ? ', needs fixing' : ''}`, title: NAMES[f.t], onclick: () => edit(f.id), html: th ? '' : icon(f.t === 'solid' ? (f.k === 'round' ? 'holeR' : f.k) : ICONS[f.t]) }, th && h('img', { src: th, alt: '' })); }));
  if (act?.fresh) el.scrollLeft = el.scrollWidth;
}
function size() { const b = cur?.box; $('dims').textContent = b ? `${[b[3] - b[0], b[4] - b[1], b[5] - b[2]].map((v) => fmt(v)).join(' × ')} mm` : ''; }
function heads() { $('bUndo').disabled = hi <= 0 && !sk?.pen.length; $('bRedo').disabled = hi >= hist.length - 1; }

// ---------- saving for the printer ----------
async function printSheet() {
  if (sk) await doneSketch();
  if (sk) return;
  if (act) await finish();
  if (!cur) return toast('Make something first.');
  const b = cur.box, close = sheet(h('h2', {}, 'Ready to print'), h('img', { src: S3.shot(420, true), alt: '', style: 'width:100%;max-height:36vh;object-fit:contain' }), note(`${[b[3] - b[0], b[4] - b[1], b[5] - b[2]].map(fmt).join(' × ')} mm. Open the file in Bambu Studio to print it.`),
    h('div', { class: 'f' }, h('b', {}, 'Color on screen'), h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap' }, COLORS.map((c) => h('button', { 'aria-label': 'Color', style: `width:44px;height:44px;border-radius:50%;background:${c};border:4px solid ${c === P.color ? '#14213d' : '#dde1ee'}`, onclick: () => { P.color = c; S3.color(c); commit(); picture(); close(); printSheet(); } })))),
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
  if (P) { if (sk) leaveSketch(); if (act) { const f = F(); if (f?.t === 'draw' && !f.paths.length) P.feats = P.feats.filter((q) => q !== f); act = null; } closeBoard(); save(true); }
  P = null; sel = null; arm = ''; cur = null; shut(); clearTimeout(saveT);
  $('studio').hidden = true; $('home').hidden = false;
  $('starts').replaceChildren(h('button', { class: 'new', onclick: () => open() }, h('i', { html: icon('plus') }), 'Start from nothing', h('small', {}, 'An empty table and four big buttons')),
    ...STARTERS.map((s) => h('button', { style: `--c:${s.card}`, onclick: () => open({ ...structuredClone(s.doc), id: uid(), th: {} }, s.tip) }, h('img', { src: `img/start-${s.k}.webp`, alt: '' }), s.name, h('small', {}, s.text))));
  const all = store.get('all', []);
  $('mineBox').hidden = !all.length;
  $('mine').replaceChildren(...all.map((d) => h('div', { class: 'card' }, h('button', { onclick: () => open(d) }, h('img', { src: d.thumb || 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', alt: '' }), h('span', {}, d.name || 'My build')),
    h('button', { class: 'x', html: icon('trash'), 'aria-label': `Delete ${d.name || 'My build'}`, onclick: () => { const close = sheet(h('h2', {}, `Delete ${d.name || 'My build'}?`), note("You can't get it back."), h('div', { class: 'row' }, btn('', 'Keep it', () => close(), 'big alt'), btn('', 'Delete', () => { store.set('all', store.get('all', []).filter((q) => q.id !== d.id)); close(); home(); }, 'big'))); } }))));
}
async function open(d, tip) {
  P = d ? { th: {}, ...structuredClone(d) } : { id: uid(), name: 'My build', color: COLORS[0], feats: [], th: {} };
  act = null; sel = null; arm = ''; hist = []; hi = -1; results = []; cur = null; hover = -1;
  $('home').hidden = true; $('studio').hidden = false;
  $('name').value = P.name;
  if (!S3) { S3 = new Scene($('three')); S3.ondraw = overlay; S3.onsize = () => sk && S3.look2D(); wire(); }
  S3.color(P.color); S3.setModel(null); S3.lightFace(null, -1);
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
  c.addEventListener('pointermove', (e) => { if (touchy(e) || down || sk || bd || act || (arm && arm !== 'round')) { if (hover >= 0) { hover = -1; overlay(); } return; } const i = S3.edge(e, cur, arm === 'round' ? 16 : 8); if (i !== hover) { hover = i; overlay(); } });
  c.addEventListener('contextmenu', (e) => e.preventDefault());
  $('arrow').addEventListener('pointerdown', dragArrow);
  $('mv').innerHTML = icon('mv'); $('mv').addEventListener('pointerdown', dragMove);
  $('sizeV').addEventListener('change', () => { const a = axis(), v = +$('sizeV').value; if (!a?.set || !Number.isFinite(v)) return; a.set(clamp(a.v < 0 && v > 0 ? -v : v, -400, 400)); $('sizeV').blur(); overlay(); if (bd) panel(); else { build(); commit(); panel(); } });
  const cv = $('cv');
  cv.addEventListener('pointerdown', pageDown); cv.addEventListener('pointermove', pageMove); cv.addEventListener('pointerup', pageUp);
  cv.addEventListener('pointercancel', (e) => { fingers.delete(e.pointerId); if (!fingers.size) pinch = null; if (sk) { if (sk.drag?.was && sk.drag.go) setPaths(sk.drag.was); sk.drag = null; sk.ink = null; drawPage(); } });
  cv.addEventListener('wheel', pageWheel, { passive: false }); cv.addEventListener('contextmenu', (e) => e.preventDefault());
}
$('bHome').innerHTML = icon('home'); $('bUndo').innerHTML = icon('undo'); $('bRedo').innerHTML = icon('redo');
$('bPrint').innerHTML = icon('save') + 'Print';
$('bHome').onclick = async () => { if (act && !sk) await finish(); home(); };
$('bUndo').onclick = () => go(-1); $('bRedo').onclick = () => go(1); $('bPrint').onclick = printSheet;
$('name').addEventListener('input', () => { P.name = $('name').value; save(); });
addEventListener('keydown', (e) => {
  if (!P || /INPUT|TEXTAREA/.test(e.target.tagName)) { if (e.key === 'Enter') e.target.blur?.(); return; }
  if (!$('sheet').hidden) { if (e.key === 'Escape') $('sheet').hidden = true; return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); go(e.shiftKey ? 1 : -1); } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); go(1); } else if (e.key === 'Escape') {
    if (sk) { if (sk.pen.length) { endPen(); panel(); } else { sk.sel = null; drawPage(); panel(); } } else if (bd) { closeBoard(); update(); } else if (act) finish(); else { sel = null; arm = ''; shut(); update(); }
  } else if (e.key === 'Enter' && sk?.pen.length) { endPen(); panel(); } else if ((e.key === 'Delete' || e.key === 'Backspace') && sk?.sel) removePath();
});
addEventListener('pagehide', () => save(true));
// a new version of the page reloads it: come back to the same build
window.claude?.hot?.snapshot?.(() => { if (!P) return {}; save(true); return { open: P.id }; });
const boot = (d = {}) => { home(); const was = d.open && store.get('all', []).find((q) => q.id === d.open); if (was) open(was); };
if (window.claude?.hot?.ready) window.claude.hot.ready(boot); else boot(window.claude?.hot?.data ?? {});
