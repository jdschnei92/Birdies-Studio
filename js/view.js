// The 3D preview.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { RoomEnvironment } from '../vendor/RoomEnvironment.js';

export class View {
  constructor(el) {
    this.el = el;
    const r = (this.r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }));
    r.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    el.append(r.domElement);
    const s = (this.scene = new THREE.Scene());
    const pm = new THREE.PMREMGenerator(r);
    s.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    s.environmentIntensity = 0.55;
    this.cam = new THREE.PerspectiveCamera(32, 1, 1, 4000);
    const key = (this.key = new THREE.DirectionalLight(0xffffff, 1.9));
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.radius = 7;
    s.add(key, key.target);
    this.mat = new THREE.MeshPhysicalMaterial({ color: 0xff5a76, roughness: 0.42, clearcoat: 0.25, clearcoatRoughness: 0.4 });
    this.group = new THREE.Group();
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.mat);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.lines = new THREE.Group();
    this.group.add(this.mesh, this.lines);
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.2 }));
    this.floor.receiveShadow = true;
    s.add(this.group, this.floor);
    this.ctl = new OrbitControls(this.cam, r.domElement);
    this.ctl.enableDamping = false;
    this.ctl.addEventListener('change', () => this.draw());
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el);
    this.pose = '';
    this.resize();
  }
  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.r.setSize(w, h);
    this.cam.aspect = w / h;
    this.cam.updateProjectionMatrix();
    this.draw();
  }
  draw() {
    if (this.queued) return;
    this.queued = requestAnimationFrame(() => { this.queued = 0; this.r.render(this.scene, this.cam); this.ondraw?.(); });
  }
  color(hex) { this.mat.color.set(hex); this.draw(); }
  /** pose: 'flat' lies on the table seen from above, 'stand' has z pointing up. */
  setMesh(m, pose) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(m.nor, 3));
    g.setIndex(new THREE.BufferAttribute(m.idx, 1));
    g.computeBoundingBox();
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;
    this.group.rotation.x = pose === 'flat' ? 0 : -Math.PI / 2;
    this.group.updateMatrixWorld(true);
    const b = (this.box = g.boundingBox.clone().applyMatrix4(this.group.matrixWorld)), c = b.getCenter(new THREE.Vector3()), R = b.getSize(new THREE.Vector3()).length() / 2 || 10;
    this.floor.scale.setScalar(R * 14);
    if (pose === 'flat') { this.floor.rotation.x = 0; this.floor.position.set(c.x, c.y, b.min.z - 0.02); this.key.position.set(c.x - R * 1.6, c.y + R * 2.2, c.z + R * 3.2); }
    else { this.floor.rotation.x = -Math.PI / 2; this.floor.position.set(c.x, b.min.y - 0.02, c.z); this.key.position.set(c.x - R * 1.7, c.y + R * 3, c.z + R * 2); }
    this.key.target.position.copy(c);
    const sc = this.key.shadow.camera;
    sc.left = sc.bottom = -R * 1.7; sc.right = sc.top = R * 1.7; sc.near = R * 0.5; sc.far = R * 9;
    sc.updateProjectionMatrix();
    this.key.shadow.bias = -0.0004; this.key.shadow.normalBias = R * 0.004;
    this.R = R; this.c = c;
    if (this.pose !== pose) { this.pose = pose; this.fit(); }
    this.draw();
  }
  fit(dir) {
    if (!this.box) return;
    const d = new THREE.Vector3(...(dir || (this.pose === 'flat' ? [0.3, -0.42, 1] : [0.55, 0.62, 1]))).normalize();
    const fov = (this.cam.fov * Math.PI) / 180, k = Math.min(1, this.cam.aspect);
    this.cam.position.copy(this.c).addScaledVector(d, (this.R * 1.08) / Math.sin(fov / 2) / k);
    this.cam.near = this.R * 0.05; this.cam.far = this.R * 60;
    this.cam.updateProjectionMatrix();
    this.ctl.target.copy(this.c);
    this.ctl.update();
    this.draw();
  }
  /** Outline loops (lists of [x,y,z]) drawn over the model to show what is picked. */
  outline(loops) {
    for (const l of this.lines.children) l.geometry.dispose();
    this.lines.clear();
    for (const l of loops) {
      const g = new THREE.BufferGeometry().setFromPoints(l.map((p) => new THREE.Vector3(...p)));
      const a = new THREE.LineLoop(g, new THREE.LineBasicMaterial({ color: 0x14213d, depthTest: false }));
      a.renderOrder = 5;
      this.lines.add(a);
    }
    this.draw();
  }
  /** The point on the model under the pointer, in the model's own coordinates. */
  pick(e) {
    const b = this.r.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2), this.cam);
    const h = ray.intersectObject(this.mesh)[0];
    return h ? this.group.worldToLocal(h.point.clone()).toArray() : null;
  }
  /** Where a point of the model shows up, in pixels from the corner of the view. */
  project(p) {
    this.cam.updateMatrixWorld();
    const v = this.group.localToWorld(new THREE.Vector3(...p)).project(this.cam);
    return [((v.x + 1) / 2) * this.el.clientWidth, ((1 - v.y) / 2) * this.el.clientHeight];
  }
  /** The point under the pointer at height z of the model, or null when looking along it. */
  onPlane(e, z) {
    const b = this.r.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2), this.cam);
    const at = this.group.localToWorld(new THREE.Vector3(0, 0, z)), n = new THREE.Vector3(0, 0, 1).transformDirection(this.group.matrixWorld);
    const h = ray.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, at), new THREE.Vector3());
    return h && this.group.worldToLocal(h).toArray();
  }
  shot(size) {
    const w = this.el.clientWidth, h = this.el.clientHeight, src = this.r.domElement, k = Math.min(w, h), c = document.createElement('canvas');
    this.r.render(this.scene, this.cam);
    c.width = c.height = size;
    const s = src.width / w;
    c.getContext('2d').drawImage(src, ((w - k) / 2) * s, ((h - k) / 2) * s, k * s, k * s, 0, 0, size, size);
    return c.toDataURL('image/webp', 0.85);
  }
}
