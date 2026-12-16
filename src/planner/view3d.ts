// 3D view of the whole desk plan: the desk, its blockings, the baseplate tiles
// screwed under it and the channels clipped into them.
//
// World frame: x and y are the plan's (mm from the desk's corner as drawn, the
// plan being the underside seen from below), z up. The desk's underside is at
// z = 0 and everything else hangs below it, so the default camera looks up at
// the desk from below and the picture matches the plan.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { PITCH, gridOf, itemCentre, itemDefines, itemPieces, itemWidth, tileDefines, tilesOf, toPlan, type Layout } from "./layout";
import { parseStl, type PieceCache } from "./pieces";
import { pickOn } from "../viewer";

const DESK_T = 25;
const BLOCK_H = 70;

export class Desk3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(35, 1, 1, 20000);
  private controls: OrbitControls;
  private content = new THREE.Group();
  private needsRender = true;
  private active = false;
  private build = 0;
  private lastDesk = "";
  /** A click on a channel's side wall: the item, the unit along the whole channel, the wall, and that unit within its printed piece. */
  onWallPick: ((itemId: string, unit: number, side: "left" | "right", pieceUnit: number, pieceLen: number) => void) | null = null;

  constructor(private host: HTMLElement, private cache: PieceCache, private colors: Record<string, string>, private files: Record<string, string>, private params: Record<string, string[] | undefined>) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    host.appendChild(this.renderer.domElement);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.addEventListener("change", () => (this.needsRender = true));
    this.scene.background = new THREE.Color(0xeef0f4);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.5));
    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(0.6, 1, -2); // from below, where the camera is
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xffffff, 0.6);
    fill.position.set(-1, -0.5, 1);
    this.scene.add(fill);
    this.scene.add(this.content);
    new ResizeObserver(() => this.resize()).observe(host);
    if (import.meta.env.DEV) (window as unknown as { __desk3d: Desk3D }).__desk3d = this; // for browser tests
    const channels = () => this.content.children.flatMap((g) => g.children.filter((m) => m.userData.channel));
    pickOn(this.renderer.domElement, this.camera, channels, (hit) => {
      const u = hit.object.userData as { itemId: string; offset: number; len: number; width: number };
      const p = hit.object.worldToLocal(hit.point.clone());
      const j = Math.round(p.y / PITCH + (u.len - 1) / 2);
      if (Math.abs(p.x) < u.width * 21 - 4 || j < 0 || j >= u.len) return;
      this.onWallPick?.(u.itemId, u.offset + j, p.x < 0 ? "left" : "right", j, u.len);
    });
    const loop = () => {
      requestAnimationFrame(loop);
      if (!this.active) return;
      if (this.controls.update() || this.needsRender) {
        this.renderer.render(this.scene, this.camera);
        this.needsRender = false;
      }
    };
    loop();
  }

  setActive(on: boolean) {
    this.active = on;
    this.resize();
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.needsRender = true;
  }

  /** Rebuild the scene for a layout. onProgress gets (done, total). */
  async show(l: Layout, onProgress: (done: number, total: number) => void) {
    const id = ++this.build;
    const deskKey = JSON.stringify(l.desk);
    const reframe = deskKey !== this.lastDesk;
    this.lastDesk = deskKey;
    const g = gridOf(l);
    const group = new THREE.Group();

    // desk and blockings
    const desk = new THREE.Mesh(new THREE.BoxGeometry(l.desk.w, l.desk.d, DESK_T), new THREE.MeshStandardMaterial({ color: 0xd9c49b, roughness: 0.8 }));
    desk.position.set(l.desk.w / 2, l.desk.d / 2, DESK_T / 2);
    group.add(desk);
    const blockMat = new THREE.MeshStandardMaterial({ color: 0x8d939e, roughness: 0.7, transparent: true, opacity: 0.55 });
    for (const b of l.blocks) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, BLOCK_H), blockMat);
      m.position.set(b.x + b.w / 2, b.y + b.h / 2, -BLOCK_H / 2);
      group.add(m);
    }

    // pieces: baseplate tiles, then channels
    const tiles = tilesOf(l);
    const jobs: (() => Promise<void>)[] = [];
    let plateH = 4.65;
    // Slightly see-through, so the channel clips show inside the sockets.
    const plateMat = new THREE.MeshStandardMaterial({ color: 0x7d8796, roughness: 0.6, transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide });
    const tileMeshes: THREE.Mesh[] = [];
    for (const t of tiles) {
      jobs.push(async () => {
        const geo = parseStl(await this.cache.get({ file: "gridfinity_baseplate.scad", defines: tileDefines(t, l) }));
        const bb = geo.boundingBox!;
        plateH = bb.max.z - bb.min.z;
        // Desk side (z = 0 in the STL) against the desk once flipped, sockets facing down.
        geo.translate(-(bb.min.x + bb.max.x) / 2, -(bb.min.y + bb.max.y) / 2, -bb.min.z);
        const m = new THREE.Mesh(geo, plateMat);
        m.rotation.x = Math.PI; // sockets face down; the plate's +Y becomes plan up
        m.position.set(g.ox + (t.c0 + t.cols / 2) * PITCH, g.oy + (t.r0 + t.rows / 2) * PITCH, 0);
        tileMeshes.push(m);
        group.add(m);
      });
    }
    for (const it of l.items) for (const pc of itemPieces(it, l)) {
      jobs.push(async () => {
        const geo = parseStl(await this.cache.get({ file: this.files[it.part], defines: itemDefines(it, l, this.params[it.part], pc.values) }));
        const bb = geo.boundingBox!;
        const h = Number(it.values.Height_Units ?? l.globals?.channel?.Height_Units ?? 6) * 7; // rim height in the part's frame
        geo.translate(-(bb.min.x + bb.max.x) / 2, -(bb.min.y + bb.max.y) / 2, -h);
        const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: new THREE.Color(this.colors[it.part] ?? "#5b4bc4"), roughness: 0.55 }));
        // part +Y ("forward") points up on the plan (world -Y), then turn clockwise as placed
        m.rotation.z = Math.PI + (it.rot * Math.PI) / 2;
        const [cx, cy] = toPlan(it, ...(itemCentre(it) ?? [(itemWidth(it) - 1) / 2, pc.offset + (pc.len - 1) / 2]));
        m.position.set(g.ox + (cx + 0.5) * PITCH, g.oy + (cy + 0.5) * PITCH, 0);
        m.userData = { channel: true, itemId: it.id, offset: pc.offset, len: pc.len, width: itemWidth(it) };
        group.add(m);
      });
    }

    const total = jobs.length;
    let done = 0;
    onProgress(0, total);
    for (const j of jobs) {
      if (id !== this.build) return; // superseded
      try { await j(); } catch { /* leave the piece out */ }
      onProgress(++done, total);
    }
    if (id !== this.build) return;
    // channels hang from the plate's open face
    for (const m of group.children) if (m.userData.channel) m.position.z = -plateH;
    this.content.clear();
    this.content.add(group);
    if (reframe) this.frame(l);
    this.needsRender = true;
  }

  frame(l: Layout) {
    const c = new THREE.Vector3(l.desk.w / 2, l.desk.d / 2, -30);
    const r = Math.hypot(l.desk.w, l.desk.d) / 2;
    const dist = (r / Math.sin((this.camera.fov * Math.PI) / 360)) * 0.95;
    // from below the desk, on the side drawn at the top of the plan, so left and right match the plan
    const dir = new THREE.Vector3(0.15, -0.7, -0.7).normalize();
    this.camera.position.copy(c).addScaledVector(dir, dist);
    this.controls.target.copy(c);
    this.controls.update();
    this.needsRender = true;
  }
}
