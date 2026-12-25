// Try the ring on a photo of a hand. Hand tracking (MediaPipe, runs on this device, the photo is never sent
// anywhere) loads only when a photo is chosen. If it can't find the hand, the ring is placed by dragging.
import * as THREE from 'three';
import { RoomEnvironment } from '../vendor/RoomEnvironment.js';
import { loadBitmap } from './imgutil.js';
import { unpack } from './kernel.js';

const here = (p) => new URL('../vendor/' + p, import.meta.url).href;
let tracker = null;
/** The hand finder, started once. */
export const handFinder = () => (tracker ||= (async () => {
  const [{ HandLandmarker }, wasm, model] = await Promise.all([import('../vendor/vision_bundle.js'), import('../vendor/vision-wasm.js').then((m) => unpack(m.default)), import('../vendor/hand-model.js').then((m) => unpack(m.default))]);
  // the library insists on fetching its engine from an address: hand it the copy we already have
  const at = 'https://vision.invalid/engine.wasm', real = window.fetch;
  window.fetch = (u, o) => (String(u?.url || u) === at ? Promise.resolve(new Response(wasm, { headers: { 'content-type': 'application/wasm' } })) : real.call(window, u, o));
  try {
    return await HandLandmarker.createFromOptions({ wasmLoaderPath: here('vision_wasm_internal.js'), wasmBinaryPath: at }, { baseOptions: { modelAssetBuffer: model, delegate: 'CPU' }, runningMode: 'IMAGE', numHands: 1, minHandDetectionConfidence: 0.35 });
  } finally { window.fetch = real; }
})().catch((e) => { tracker = null; throw e; }));

/** Half the finger's width in pixels, from where the picture changes most on each side of it. */
function halfWidth(img, p, d, guess) {
  const n = [-d[1], d[0]], { width: w, height: hh, data } = img;
  const px = (x, y) => { const i = (clampI(y, hh) * w + clampI(x, w)) * 4; return [data[i], data[i + 1], data[i + 2]]; };
  const row = (t) => { const s = [0, 0, 0]; for (let k = -3; k <= 3; k++) { const c = px(p[0] + n[0] * t + d[0] * k * guess * 0.12, p[1] + n[1] * t + d[1] * k * guess * 0.12); for (let j = 0; j < 3; j++) s[j] += c[j] / 7; } return s; };
  const side = (g) => {
    let best = 0, at = 0;
    const e = Math.max(1.5, guess * 0.07);
    for (let t = guess * 0.62; t < guess * 1.45; t += 0.5) { const a = row(g * (t - e)), b = row(g * (t + e)), v = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); if (v > best) (best = v), (at = t); }
    return best > 26 ? at : null;
  };
  const a = side(1), b = side(-1);
  if (a && b) return { r: (a + b) / 2, shift: (a - b) / 2 };
  return { r: a || b || guess, shift: 0 };
}
const THICK = { 5: 1, 9: 1, 13: 0.94, 17: 0.82 }; // how wide each finger is next to the pointer
const clampI = (v, n) => Math.max(0, Math.min(n - 1, Math.round(v)));

export function openTryOn({ h, btn, sheet, mesh, ri, color, size, toast }) {
  let img = null, marks = null, finger = 13, pose = null, three = null, gone = false;
  const input = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const photo = h('canvas'), stage = h('div', { style: 'position:relative;touch-action:none;margin:auto;width:fit-content;max-width:100%' }, photo);
  const msg = h('p'), close = () => { gone = true; three?.dispose(); sheet.hidden = true; sheet.replaceChildren(); };
  const pickPhoto = () => input.click();
  input.addEventListener('change', async () => {
    const f = input.files[0];
    input.value = '';
    if (!f) return;
    let bmp;
    try { bmp = await loadBitmap(f); } catch { return toast("That picture couldn't be opened. Try another one."); }
    const k = Math.min(1, 1100 / Math.max(bmp.width, bmp.height));
    photo.width = Math.round(bmp.width * k); photo.height = Math.round(bmp.height * k);
    const g = photo.getContext('2d', { willReadFrequently: true });
    g.drawImage(bmp, 0, 0, photo.width, photo.height);
    img = g.getImageData(0, 0, photo.width, photo.height);
    marks = null;
    layout();
    msg.textContent = 'Finding your hand';
    // start somewhere sensible while the finder loads
    pose = { x: photo.width / 2, y: photo.height / 2, f: [0, -1, 0], n: [0, 0, 1], s: photo.width / 9 / (2 * ri) };
    try {
      const find = await handFinder();
      if (gone) return;
      marks = find.detect(photo).landmarks?.[0] || null;
      // a hand far from the camera: move in on it, using the photo's full detail
      const xs = marks?.map((m) => m.x * bmp.width), ys = marks?.map((m) => m.y * bmp.height);
      const span = marks && Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      if (marks && span < 0.5 * Math.max(bmp.width, bmp.height)) {
        const side = Math.min(span * 1.7, bmp.width, bmp.height), mid = (l, max) => Math.max(0, Math.min(max - side, (Math.max(...l) + Math.min(...l) - side) / 2));
        photo.width = photo.height = 900;
        g.imageSmoothingQuality = 'high';
        g.drawImage(bmp, mid(xs, bmp.width), mid(ys, bmp.height), side, side, 0, 0, 900, 900);
        img = g.getImageData(0, 0, 900, 900);
        pose = { ...pose, x: 450, y: 450 };
        marks = find.detect(photo).landmarks?.[0] || null;
      }
    } catch (e) { console.error(e); }
    if (gone) return;
    if (marks) { place(); msg.textContent = 'Drag the ring to move it. It is shown at its real size next to your finger.'; }
    else msg.textContent = 'Drag the ring onto your finger. Pinch, or use the sliders, to fit it.';
    layout();
  });
  /** Middle of a finger's lowest bone and half its width there, on the photo. */
  function measureFinger(i) {
    const W = photo.width, H = photo.height, P = (k) => [marks[k].x * W, marks[k].y * H], D = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const a = P(i), b = P(i + 1), bone = D(a, b) || 1, d = [(b[0] - a[0]) / bone, (b[1] - a[1]) / bone], c = [a[0] + (b[0] - a[0]) * 0.52, a[1] + (b[1] - a[1]) * 0.52];
    return { c, d, ...halfWidth(img, c, d, Math.max(4, (Math.max(D(P(5), P(17)) * 0.29, bone * 0.46) * THICK[i]) / 2)) };
  }
  function place() {
    const W = photo.width, H = photo.height, P = (i) => [marks[i].x * W, marks[i].y * H, marks[i].z * W], sub = (a, b) => a.map((v, i) => v - b[i]);
    const a = P(finger), b = P(finger + 1), unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((q) => q / l); };
    const f = unit(sub(b, a)), w = measureFinger(finger), c = w.c, d2 = w.d;
    // fingers that touch are hard to tell apart, so check the width against the other fingers
    const all = Object.keys(THICK).map((i) => measureFinger(+i).r / THICK[i]).sort((x, y) => x - y), usual = ((all[1] + all[2]) / 2) * THICK[finger];
    if (Math.abs(w.r / usual - 1) > 0.14) { w.r = usual; w.shift = 0; }
    let n = [0, 0, 0];
    { const u = sub(P(5), P(0)), v = sub(P(17), P(0)); n = unit([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]); if (n[2] > 0) n = n.map((q) => -q); }
    // pictures have y down and near things at negative depth; the 3D scene has y up and near things positive
    const flip = (v) => [v[0], -v[1], -v[2]], soft = flip(n);
    // the finger fits the ring, so the finger's width on the photo gives the true scale
    pose = { x: c[0] - d2[1] * w.shift, y: c[1] + d2[0] * w.shift, f: unit([f[0], -f[1], -f[2] * 0.35]), n: unit([soft[0] * 0.6, soft[1] * 0.6, Math.max(0.7, soft[2])]), s: w.r / ri };
  }
  function start3() {
    if (three) return;
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }), scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(0, 1, 1, 0, -5000, 5000);
    r.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;max-height:none;border-radius:16px';
    stage.append(r.domElement);
    scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.7;
    const L = new THREE.DirectionalLight(0xffffff, 1.8);
    L.position.set(-1, 2, 3);
    const g = new THREE.Group(), ring = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshPhysicalMaterial({ color, roughness: 0.42, clearcoat: 0.25 }));
    // an unseen finger hides the far side of the band
    const fing = new THREE.Mesh(new THREE.CylinderGeometry(ri * 0.985, ri * 0.985, 90, 48), new THREE.MeshBasicMaterial({ colorWrite: false }));
    fing.renderOrder = -1;
    g.add(ring, fing);
    scene.add(L, g);
    three = {
      set(m) { const q = new THREE.BufferGeometry(); q.setAttribute('position', new THREE.BufferAttribute(m.pos, 3)); q.setAttribute('normal', new THREE.BufferAttribute(m.nor, 3)); q.setIndex(new THREE.BufferAttribute(m.idx, 1)); ring.geometry.dispose(); ring.geometry = q; },
      draw() {
        const w = photo.width, hh = photo.height, box = photo.getBoundingClientRect();
        if (!box.width || !pose) return;
        r.setSize(box.width, box.height, false);
        cam.right = w; cam.top = hh; cam.updateProjectionMatrix();
        const y = new THREE.Vector3(...pose.f).normalize(), z = new THREE.Vector3(...pose.n);
        z.addScaledVector(y, -z.dot(y)).normalize();
        // lean a little, so the band is seen to go round
        const m = new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(y, z), y, z);
        g.quaternion.setFromRotationMatrix(m).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.2));
        g.position.set(pose.x, hh - pose.y, 0);
        g.scale.setScalar(pose.s);
        r.render(scene, cam);
      },
      dispose() { ring.geometry.dispose(); r.dispose(); r.forceContextLoss?.(); },
    };
    three.set(mesh);
  }
  // drag to move, two fingers to size and turn, wheel to size
  const pts = new Map();
  let from = null;
  const two = () => { const [a, b] = [...pts.values()]; return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, a: Math.atan2(b[1] - a[1], b[0] - a[0]) }; };
  const begin = () => { from = pts.size ? { p: structuredClone(pose), c: pts.size > 1 ? two() : { x: [...pts.values()][0][0], y: [...pts.values()][0][1], d: 1, a: 0 }, n: pts.size } : null; };
  const turn = (v, a) => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a), v[2]];
  stage.addEventListener('pointerdown', (e) => { if (!pose) return; stage.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); begin(); });
  stage.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId) || !from) return;
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    const k = photo.width / photo.getBoundingClientRect().width, c = from.n > 1 && pts.size > 1 ? two() : { x: e.clientX, y: e.clientY, d: 1, a: 0 };
    pose.x = from.p.x + (c.x - from.c.x) * k; pose.y = from.p.y + (c.y - from.c.y) * k;
    if (from.n > 1) { pose.s = (from.p.s * c.d) / from.c.d; pose.f = turn(from.p.f, from.c.a - c.a); pose.n = turn(from.p.n, from.c.a - c.a); }
    three.draw();
  });
  const end = (e) => { if (pts.delete(e.pointerId)) begin(); };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  stage.addEventListener('wheel', (e) => { if (!pose) return; e.preventDefault(); pose.s *= Math.exp(-e.deltaY * 0.001); three.draw(); }, { passive: false });

  const range = (label, min, max, step, val, f, done) => {
    const r = h('input', { type: 'range', min, max, step, value: val, 'aria-label': label }), paint = () => r.style.setProperty('--v', ((r.value - min) / (max - min)) * 100 + '%');
    paint();
    r.addEventListener('input', () => { paint(); f(+r.value); });
    if (done) r.addEventListener('change', () => done(+r.value));
    return h('div', { class: 'f' }, h('b', {}, label), r);
  };
  function layout() {
    if (!img) {
      sheet.replaceChildren(h('div', { class: 'box small' }, h('h2', {}, 'Try it on'), h('p', {}, 'Take a photo of the back of your hand from straight above, with your fingers apart. The photo stays on this device.'), h('div', { class: 'row' }, h('button', { class: 'big alt', onclick: close }, 'Cancel'), h('button', { class: 'big', onclick: pickPhoto }, 'Choose a photo')), input));
      return;
    }
    start3();
    const base = pose?.s || 1, f0 = pose?.f, n0 = pose?.n;
    const names = [['Pointer', 5], ['Middle', 9], ['Ring', 13], ['Little', 17]];
    sheet.replaceChildren(h('div', { class: 'box' }, h('h2', {}, 'Try it on'), h('div', { class: 'two' }, stage, h('div', { class: 'col' }, msg,
      marks && h('div', { class: 'f' }, h('b', {}, 'Which finger?'), h('div', { class: 'opts', style: '--n:4' }, names.map(([t, i]) => h('button', { class: i === finger ? 'on' : '', 'aria-pressed': String(i === finger), onclick: () => { finger = i; place(); layout(); } }, t)))),
      size && range('Size of the design', size.min, size.max, 0.5, size.value, () => {}, async (v) => { size.value = v; try { three.set(size.set(v)); three.draw(); } catch (e) { console.error(e); } }),
      range('Fit it to your finger', 0.5, 2, 0.01, 1, (v) => { pose.s = base * v; three.draw(); }),
      range('Turn it', -90, 90, 1, 0, (v) => { const a = (-v * Math.PI) / 180; pose.f = turn(f0, a); pose.n = turn(n0, a); three.draw(); }),
      h('div', { class: 'row' }, h('button', { class: 'big alt', onclick: pickPhoto }, 'New photo'), h('button', { class: 'big', onclick: close }, 'Done'))))), input);
    requestAnimationFrame(() => three.draw());
  }
  new ResizeObserver(() => three?.draw()).observe(stage);
  sheet.hidden = false;
  layout();
}
