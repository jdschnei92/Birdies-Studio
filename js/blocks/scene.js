// The 3D side of Building Blocks: the model on a printer bed, picking faces and edges, and moving the camera onto a page.
import * as THREE from 'three';
import { OrbitControls } from '../../vendor/OrbitControls.js';
import { RoomEnvironment } from '../../vendor/RoomEnvironment.js';

const v3 = (p) => new THREE.Vector3(...p);
export const BED = 180; // Bambu Lab A1 mini, mm

export class Scene {
  constructor(el) {
    this.el = el;
    const r = (this.r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }));
    r.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    el.prepend(r.domElement);
    const s = (this.scene = new THREE.Scene());
    s.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
    s.environmentIntensity = 0.55;
    this.cam = new THREE.PerspectiveCamera(30, 1, 1, 6000);
    this.cam.up.set(0, 0, 1);
    const key = (this.key = new THREE.DirectionalLight(0xffffff, 1.9));
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.radius = 6;
    key.shadow.normalBias = 0.3;
    s.add(key, key.target);
    this.mat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.45, clearcoat: 0.2, clearcoatRoughness: 0.4, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    this.toolMat = new THREE.MeshPhysicalMaterial({ roughness: 0.45, clearcoat: 0.2, clearcoatRoughness: 0.4 });
    this.hue = () => '#ff4f70'; // the color of each separate part, by its number
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.mat);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.pick = new THREE.Mesh(new THREE.BufferGeometry(), this.mat);
    this.lineMat = new THREE.LineBasicMaterial({ color: 0x14213d, transparent: true, opacity: 0.55 });
    this.lines = new THREE.LineSegments(new THREE.BufferGeometry(), this.lineMat);
    this.hi = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0x2450d8, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide }));
    this.hi.renderOrder = 2;
    s.add(this.mesh, this.lines, this.hi);
    this.bed = this.grid(BED, 0xd9c98f, 0xb9a45c);
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(BED, BED), new THREE.MeshBasicMaterial({ color: 0xfffdf6, toneMapped: false, transparent: true, opacity: 0.9, depthWrite: false }));
    plate.position.z = -0.12; plate.renderOrder = -2;
    const shade = (this.shade = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.ShadowMaterial({ opacity: 0.2 })));
    shade.position.z = -0.08; shade.receiveShadow = true;
    this.bed.add(plate, shade);
    s.add(this.bed);
    this.board = new THREE.Group(); this.board.visible = false;
    this.board.matrixAutoUpdate = false;
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), new THREE.MeshBasicMaterial({ color: 0x2450d8, transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false }));
    this.board.add(this.grid(120, 0x7d97ea, 0x2450d8), sheet);
    this.props = new THREE.Group();
    this.tool = new THREE.Group(); this.toolGeo = new THREE.BufferGeometry();
    this.ghostMat = new THREE.MeshBasicMaterial({ color: 0x2450d8, transparent: true, opacity: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    s.add(this.board, this.props, this.tool);
    this.ctl = new OrbitControls(this.cam, r.domElement);
    this.ctl.enableDamping = false;
    this.ctl.maxPolarAngle = Math.PI * 0.94;
    this.ctl.addEventListener('change', () => this.draw());
    this.box = [-20, -20, 0, 20, 20, 20];
    this.model = null;
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    this.home(false);
  }
  grid(size, thin, bold) {
    const g = new THREE.Group(), h = size / 2;
    for (const [every, color, op, skip] of [[10, thin, 0.55, true], [50, bold, 0.7, false]]) {
      const p = [];
      for (let v = -h; v <= h + 0.01; v += 10) { const b = Math.abs(v % 50) < 0.01 || Math.abs(Math.abs(v) - h) < 0.01; if (every === 50 ? !b : skip && b) continue; p.push(v, -h, -0.05, v, h, -0.05, -h, v, -0.05, h, v, -0.05); }
      const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      const l = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, toneMapped: false, transparent: true, opacity: op }));
      l.renderOrder = -1;
      g.add(l);
    }
    return g;
  }
  get w() { return this.el.clientWidth; }
  get h() { return this.el.clientHeight; }
  resize() {
    if (!this.w || !this.h) return;
    this.r.setSize(this.w, this.h);
    this.cam.aspect = this.w / this.h;
    this.cam.updateProjectionMatrix();
    if (this.page) this.look2D(); else this.draw();
    this.onsize?.();
  }
  draw() {
    if (this.queued) return;
    this.queued = requestAnimationFrame(() => { this.queued = 0; this.render(); });
  }
  render() {
    this.bed.children[2].visible = this.cam.position.z > 0;
    this.r.render(this.scene, this.cam);
    this.ondraw?.();
  }
  /** `hue` gives the color of a part by its number. */
  color(hue) { this.hue = hue; if (this.toolOf?.of) this.toolOf = null; this.paint(); this.draw(); }
  /** Every separate part in its own color. */
  paint() {
    const m = this.model;
    if (!m) return;
    const g = this.mesh.geometry, c = new Float32Array(g.attributes.position.count * 3), rgb = (m.tints?.length ? m.tints : [0]).map((t, i) => new THREE.Color(this.hue(t, m.keys?.[i])).toArray()), at = (v, s) => c.set(rgb[s] || rgb[0], v * 3);
    if (m.skin) for (let v = 0; v < c.length / 3; v++) at(v, m.skin.of ? m.skin.of[v] : 0);
    else for (const f of m.faces) for (let i = f.a; i < f.a + f.n; i++) at(m.idx[i], f.h ?? f.s);
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  }
  ghost(on) {
    this.mat.transparent = on; this.mat.opacity = on ? 0.28 : 1; this.mat.depthWrite = !on; this.mat.needsUpdate = true;
    this.mesh.castShadow = !on; this.lineMat.opacity = on ? 0.25 : 0.55;
  }

  setModel(m) {
    this.model = m;
    for (const o of [this.mesh, this.lines, this.pick]) o.geometry.dispose();
    const g = (this.mesh.geometry = new THREE.BufferGeometry()), l = (this.lines.geometry = new THREE.BufferGeometry());
    this.mesh.visible = this.lines.visible = !!m;
    if (m) {
      // pointing always goes by the plain sides; with textures on, the screen shows `skin` instead
      const q = m.skin ? (this.pick.geometry = new THREE.BufferGeometry()) : (this.pick.geometry = g);
      q.setAttribute('position', new THREE.BufferAttribute(m.pos, 3));
      q.setAttribute('normal', new THREE.BufferAttribute(m.nor, 3));
      q.setIndex(new THREE.BufferAttribute(m.idx, 1));
      if (m.skin) { g.setAttribute('position', new THREE.BufferAttribute(m.skin.pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(m.skin.nor, 3)); }
      const p = [];
      for (const e of m.edges) for (let i = 0; i + 5 < e.pts.length; i += 3) p.push(...e.pts.slice(i, i + 6));
      l.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      this.paint();
      this.box = m.box;
    } else this.box = [-20, -20, 0, 20, 20, 20];
    const b = this.box, c = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2], R = Math.max(20, Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) / 2);
    this.c = c; this.R = R;
    this.key.position.set(c[0] - R * 1.3, c[1] - R * 1.6, c[2] + R * 3);
    this.key.target.position.set(...c);
    const sc = this.key.shadow.camera;
    sc.left = sc.bottom = -R * 1.9; sc.right = sc.top = R * 1.9; sc.near = R * 0.3; sc.far = R * 9;
    sc.updateProjectionMatrix();
    this.placeProps();
    this.draw();
  }
  /** Light up one flat face of a model. */
  lightFace(m, i) { this.lightFaces(m, i >= 0 ? [i] : []); }
  lightFaces(m, list) {
    this.hi.geometry.dispose();
    this.hi.geometry = new THREE.BufferGeometry();
    this.hi.visible = !!m && list.length > 0;
    if (this.hi.visible) {
      const idx = new Uint32Array(list.reduce((n, i) => n + m.faces[i].n, 0));
      let at = 0;
      for (const i of list) { const f = m.faces[i]; idx.set(m.idx.subarray(f.a, f.a + f.n), at); at += f.n; }
      let pos = m.pos;
      if (list.some((i) => m.faces[i].up)) { pos = m.pos.slice(); for (const i of list) { const f = m.faces[i]; if (f.up) for (const v of new Set(m.idx.subarray(f.a, f.a + f.n))) for (let k = 0; k < 3; k++) pos[v * 3 + k] += m.nor[v * 3 + k] * (f.up + 0.05); } } // over the top of a raised texture
      this.hi.geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      this.hi.geometry.setIndex(new THREE.BufferAttribute(idx, 1));
    }
    this.draw();
  }
  home(anim = true) {
    const b = this.box, c = new THREE.Vector3((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2);
    const R = Math.max(30, Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) / 2) * 1.25, k = Math.min(1, this.cam.aspect || 1);
    const pos = c.clone().add(new THREE.Vector3(0.62, -1, 0.72).normalize().multiplyScalar(R / Math.sin((this.cam.fov * Math.PI) / 360) / k));
    this.fly(pos, c, anim);
  }
  fly(pos, target, anim = true, up = new THREE.Vector3(0, 0, 1)) {
    cancelAnimationFrame(this.flying);
    const p0 = this.cam.position.clone(), q0 = this.cam.quaternion.clone(), end = this.cam.clone();
    end.up.copy(up); end.position.copy(pos); end.lookAt(target);
    this.ctl.enabled = false;
    const done = () => { this.cam.position.copy(pos); this.cam.quaternion.copy(end.quaternion); this.ctl.target.copy(target); this.ctl.enabled = !this.page; if (!this.page) this.ctl.update(); this.draw(); };
    if (!anim || matchMedia('(prefers-reduced-motion:reduce)').matches) return done(), Promise.resolve();
    const t0 = performance.now();
    return new Promise((ok) => {
      const go = () => {
        const t = Math.min(1, (performance.now() - t0) / 380), e = t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
        this.cam.position.lerpVectors(p0, pos, e); this.cam.quaternion.slerpQuaternions(q0, end.quaternion, e);
        if (t < 1) { this.draw(); this.flying = requestAnimationFrame(go); } else { done(); ok(); }
      };
      go();
    });
  }

  // ---------- looking straight at a page ----------
  /** view: { x, y: middle of the screen on the page, s: pixels per mm }. */
  async enter(page, view) {
    if (!this.page) this.was = { pos: this.cam.position.clone(), target: this.ctl.target.clone() };
    this.page = page; this.view = view;
    this.ghost(true);
    const { pos, target } = this.pose2D();
    await this.fly(pos, target, true, v3(page.y));
    this.look2D();
  }
  pose2D() {
    const { o, x, y, n } = this.page, v = this.view, t = v3(o).addScaledVector(v3(x), v.x).addScaledVector(v3(y), v.y), D = this.h / 2 / (v.s * Math.tan((this.cam.fov * Math.PI) / 360));
    return { pos: t.clone().addScaledVector(v3(n), D), target: t };
  }
  look2D() {
    if (!this.page) return this.draw();
    const { pos, target } = this.pose2D(), up = this.cam.up.clone();
    this.cam.position.copy(pos); this.cam.up.copy(v3(this.page.y)); this.cam.lookAt(target); this.cam.up.copy(up);
    this.draw();
  }
  leave() {
    if (!this.page) return;
    this.page = null;
    this.ghost(false);
    this.fly(this.was.pos, this.was.target);
  }

  // ---------- pointing at things ----------
  ray(e) {
    const b = this.r.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
    this.cam.updateMatrixWorld();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2), this.cam);
    return ray;
  }
  project(p) {
    this.cam.updateMatrixWorld();
    const v = v3(p).project(this.cam);
    return [((v.x + 1) / 2) * this.w, ((1 - v.y) / 2) * this.h, v.z];
  }
  /** The face under the pointer: { i, p }. */
  face(e, m = this.model) {
    if (!m) return null;
    let mesh = this.pick;
    if (m !== this.model) { // picking on the model as it was before this step
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(m.nor, 3)); g.setIndex(new THREE.BufferAttribute(m.idx, 1));
      mesh = new THREE.Mesh(g, this.mat);
    }
    const h = this.ray(e).intersectObject(mesh)[0];
    if (!h) return null;
    const at = h.faceIndex * 3, i = m.faces.findIndex((f) => at >= f.a && at < f.a + f.n);
    return i < 0 ? null : { i, p: h.point.toArray(), n: (h.normal || h.face.normal).toArray(), dist: h.distance };
  }
  /** The nearest edge within `reach` pixels that isn't hidden behind the model. */
  edge(e, m = this.model, reach = 12) {
    if (!m) return -1;
    const b = this.r.domElement.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
    const hits = [];
    m.edges.forEach((g, i) => {
      let bd = reach, bp = null, A = this.project(g.pts.slice(0, 3));
      for (let j = 3; j + 2 < g.pts.length; j += 3) {
        const q = g.pts.slice(j, j + 3), B = this.project(q), vx = B[0] - A[0], vy = B[1] - A[1], t = Math.max(0, Math.min(1, ((x - A[0]) * vx + (y - A[1]) * vy) / (vx * vx + vy * vy || 1))), d = Math.hypot(A[0] + vx * t - x, A[1] + vy * t - y);
        if (d < bd) { bd = d; bp = [0, 1, 2].map((k) => g.pts[j - 3 + k] + (q[k] - g.pts[j - 3 + k]) * t); }
        A = B;
      }
      if (bp) hits.push({ i, d: bd, p: bp });
    });
    hits.sort((a, c) => a.d - c.d);
    for (const h of hits) {
      const [px, py] = this.project(h.p), f = this.face({ clientX: px + b.left, clientY: py + b.top }, m);
      if (!f || f.dist > v3(h.p).distanceTo(this.cam.position) - 0.6 - f.dist * 0.002) return h.i;
    }
    return -1;
  }
  /** Where the pointer meets a flat page, in page coordinates. */
  onPage(e, f) {
    const p = this.ray(e).ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(v3(f.n), v3(f.o)), new THREE.Vector3());
    if (!p) return null;
    p.sub(v3(f.o));
    return [p.dot(v3(f.x)), p.dot(v3(f.y))];
  }
  /** How far along a line (from o, direction n) the pointer is. */
  along(e, o, n) {
    const ray = this.ray(e).ray, w = v3(o).sub(ray.origin), d = v3(n), b = d.dot(ray.direction), den = 1 - b * b;
    if (den < 0.003) return null;
    return (b * ray.direction.dot(w) - d.dot(w)) / den;
  }
  /** Screen pixels to a millimetre at a point, and the direction from there to the viewer. */
  perMm(p) { this.cam.updateMatrixWorld(); return this.h / 2 / (Math.max(1, -v3(p).applyMatrix4(this.cam.matrixWorldInverse).z) * Math.tan((this.cam.fov * Math.PI) / 360)); }
  toCam(p) { return this.cam.position.clone().sub(v3(p)).normalize().toArray(); }

  // ---------- the shape being moved ----------
  /** Show a shape at some places in the world, without waiting for the modeller. look: 'on' like the build, 'ghost' see-through, 'off' only there to be grabbed. */
  setTool(mesh, places = [], look = 'on', tint = 0) {
    this.toolMat.color.set(mesh?.of ? '#ffffff' : typeof tint === 'string' ? tint : this.hue(tint));
    if (this.toolMat.vertexColors !== !!mesh?.of) { this.toolMat.vertexColors = !!mesh?.of; this.toolMat.needsUpdate = true; }
    if (this.toolOf !== mesh) {
      this.toolGeo.dispose(); this.toolGeo = new THREE.BufferGeometry(); this.toolOf = mesh;
      if (mesh) { this.toolGeo.setAttribute('position', new THREE.BufferAttribute(mesh.pos, 3)); this.toolGeo.setAttribute('normal', new THREE.BufferAttribute(mesh.nor, 3)); this.toolGeo.setIndex(new THREE.BufferAttribute(mesh.idx, 1)); }
      if (mesh?.of) { const c = new Float32Array(mesh.pos.length), rgb = mesh.tints.map((t, i) => new THREE.Color(this.hue(t, mesh.keys?.[i])).toArray()); mesh.of.forEach((k, v) => c.set(rgb[k] || rgb[0], v * 3)); this.toolGeo.setAttribute('color', new THREE.BufferAttribute(c, 3)); }
    }
    this.tool.clear();
    if (mesh) for (const m of places) {
      const o = new THREE.Mesh(this.toolGeo, look === 'ghost' ? this.ghostMat : this.toolMat);
      o.matrixAutoUpdate = false; o.matrix.set(...m, 0, 0, 0, 1); o.visible = look !== 'off'; o.castShadow = look === 'on'; o.receiveShadow = true;
      this.tool.add(o);
    }
    this.tool.updateMatrixWorld(true);
    this.draw();
  }
  /** Is the pointer on that shape, and not on something in front of it? { c: which copy, p } */
  onTool(e, m) {
    const h = this.ray(e).intersectObjects(this.tool.children)[0];
    if (!h) return null;
    const f = this.face(e, m);
    return f && f.dist < h.distance - 0.5 ? null : { c: this.tool.children.indexOf(h.object), p: h.point.toArray() };
  }
  setBoard(f) {
    this.board.visible = !!f;
    if (f) { this.board.matrix.makeBasis(v3(f.x), v3(f.y), v3(f.n)).setPosition(v3(f.o)); this.board.matrixWorldNeedsUpdate = true; }
    this.draw();
  }

  // ---------- real things to compare with ----------
  setProp(k) {
    this.props.clear();
    const add = (g, color, o = {}) => { const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, roughness: 0.6, ...o })); m.castShadow = m.receiveShadow = true; this.props.add(m); return m; };
    if (k === 'coin') { // a US quarter: 24.26 mm across, 1.75 mm thick
      add(new THREE.CylinderGeometry(12.13, 12.13, 1.75, 96).rotateX(Math.PI / 2).translate(-12.13, 0, 0.875), 0xb9bec8, { metalness: 0.75, roughness: 0.35 });
      add(new THREE.TorusGeometry(11.4, 0.35, 8, 96).translate(-12.13, 0, 1.75), 0xcfd4dc, { metalness: 0.75, roughness: 0.35 });
    } else if (k === 'pencil') { // a new pencil: about 190 mm long, 7 mm thick
      const y = -95, r = 3.8, hex = (len, at, c, a = r, b = r, n = 6) => add(new THREE.CylinderGeometry(b, a, len, n).translate(0, at + len / 2 + y, 0).translate(-r, 0, r * 0.9), c);
      hex(10, 0, 0xff8fa5, r * 0.95, r * 0.95, 24); hex(12, 10, 0xb9bec8, r, r, 24); hex(148, 22, 0xffc21f); hex(16, 170, 0xe9c79a, r, 1.1, 24); hex(4, 186, 0x33363d, 1.1, 0.15, 24);
    }
    this.prop = k;
    this.placeProps();
    this.draw();
  }
  placeProps() { this.props.position.set(this.box[0] - 10, (this.box[1] + this.box[4]) / 2, 0); }

  shot(size, hideBed) {
    const vis = this.hi.visible;
    this.hi.visible = false; if (hideBed) this.bed.visible = false;
    const cam = this.cam, pos = cam.position.clone(), quat = cam.quaternion.clone(), asp = cam.aspect, b = this.box;
    const c = new THREE.Vector3((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2), R = Math.max(8, Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) / 2) * 1.05;
    cam.aspect = 1; cam.position.copy(c).add(new THREE.Vector3(0.62, -1, 0.72).normalize().multiplyScalar(R / Math.sin((cam.fov * Math.PI) / 360))); cam.lookAt(c); cam.updateProjectionMatrix();
    const pr = this.r.getPixelRatio();
    this.r.setPixelRatio(1); this.r.setSize(size, size, false);
    this.r.render(this.scene, cam);
    const cv = document.createElement('canvas'); cv.width = cv.height = size;
    cv.getContext('2d').drawImage(this.r.domElement, 0, 0, size, size);
    this.hi.visible = vis; this.bed.visible = true;
    cam.aspect = asp; cam.position.copy(pos); cam.quaternion.copy(quat); cam.updateProjectionMatrix();
    this.r.setPixelRatio(pr); this.r.setSize(this.w, this.h);
    this.render();
    return cv.toDataURL('image/webp', 0.8);
  }
}
