import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";

export class Viewer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private mesh: THREE.Mesh | null = null;
  private grid: THREE.GridHelper | null = null;
  private material = new THREE.MeshStandardMaterial({ color: 0x6a5acd, roughness: 0.55, metalness: 0.05, flatShading: false });
  private needsRender = true;
  private hasFramed = false;
  /** Called with the point (part coordinates) and face normal of a click on the part, not a drag. */
  onPick: ((point: THREE.Vector3, normal: THREE.Vector3) => void) | null = null;

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    host.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 5000);
    this.camera.up.set(0, 0, 1); // OpenSCAD is Z-up
    this.camera.position.set(120, -160, 120);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.addEventListener("change", () => (this.needsRender = true));

    this.scene.background = new THREE.Color(0xf3f4f6);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1, -2, 3);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xffffff, 0.5);
    fill.position.set(-2, 1, 1);
    this.scene.add(fill);
    this.setGrid(200);

    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    if (import.meta.env.DEV) (window as unknown as { __viewer: Viewer }).__viewer = this; // for browser tests
    pickOn(this.renderer.domElement, this.camera, () => (this.mesh ? [this.mesh] : []), (hit) => {
      if (this.onPick && hit.face) this.onPick(hit.point.clone(), hit.face.normal.clone());
    });
    const loop = () => {
      requestAnimationFrame(loop);
      if (this.controls.update() || this.needsRender) {
        this.renderer.render(this.scene, this.camera);
        this.needsRender = false;
      }
    };
    loop();
  }

  private setGrid(size: number) {
    if (this.grid) this.scene.remove(this.grid);
    const step = 10;
    const n = Math.max(2, Math.ceil(size / step / 2) * 2);
    this.grid = new THREE.GridHelper(n * step, n, 0xb0b6c0, 0xd8dce2);
    this.grid.rotation.x = Math.PI / 2; // lie in XY plane
    this.scene.add(this.grid);
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.needsRender = true;
  }

  setColor(css: string) {
    const c = new THREE.Color();
    try {
      c.setStyle(css.toLowerCase());
      this.material.color.copy(c);
      this.needsRender = true;
    } catch {
      /* not a CSS color name; keep current */
    }
  }

  showStl(data: ArrayBuffer) {
    const geom = new STLLoader().parse(data);
    geom.computeVertexNormals();
    geom.computeBoundingBox();
    const bb = geom.boundingBox!;
    // Rest the part on the build plate.
    geom.translate(0, 0, -bb.min.z);
    geom.computeBoundingBox();
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
    }
    this.mesh = new THREE.Mesh(geom, this.material);
    this.scene.add(this.mesh);
    const size = new THREE.Vector3();
    geom.boundingBox!.getSize(size);
    this.setGrid(Math.max(size.x, size.y) * 1.4 + 20);
    if (!this.hasFramed) this.frame();
    this.needsRender = true;
    return size;
  }

  frame() {
    if (!this.mesh) return;
    const box = new THREE.Box3().setFromObject(this.mesh);
    const center = box.getCenter(new THREE.Vector3());
    const radius = box.getSize(new THREE.Vector3()).length() / 2 || 50;
    const dist = radius / Math.sin((this.camera.fov * Math.PI) / 360) * 1.1;
    const dir = new THREE.Vector3(0.55, -0.75, 0.6).normalize();
    this.camera.position.copy(center).addScaledVector(dir, dist);
    this.controls.target.copy(center);
    this.controls.update();
    this.hasFramed = true;
    this.needsRender = true;
  }

  private outline: THREE.Line | null = null;
  /** Draw the print bed (0,0 to w,d) under the part, or remove it with null. */
  setBed(bed: { w: number; d: number } | null) {
    if (this.outline) this.scene.remove(this.outline);
    this.outline = null;
    if (bed) {
      const pts = [[0, 0], [bed.w, 0], [bed.w, bed.d], [0, bed.d], [0, 0]].map(([x, y]) => new THREE.Vector3(x, y, 0.05));
      this.outline = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x5b4bc4 }));
      this.scene.add(this.outline);
      this.setGrid(Math.max(bed.w, bed.d) * 2.2);
    }
    this.needsRender = true;
  }

  resetFraming() {
    this.hasFramed = false;
  }
}

/** Calls back with the first hit when the canvas is clicked without dragging (orbit drags are ignored). */
export function pickOn(canvas: HTMLCanvasElement, camera: THREE.Camera, targets: () => THREE.Object3D[], cb: (hit: THREE.Intersection) => void) {
  let down: { x: number; y: number } | null = null;
  canvas.addEventListener("pointerdown", (e) => (down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null));
  canvas.addEventListener("pointerup", (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
    down = null;
    const r = canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    const hit = ray.intersectObjects(targets(), false)[0];
    if (hit) cb(hit);
  });
}
