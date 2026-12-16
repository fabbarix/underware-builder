// Rendered pieces for the desk planner: a cache of STLs (one OpenSCAD job at a
// time, newest requests first), preview images, and a 3D viewer dialog.
import * as THREE from "three";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { CancelledError, type Engine } from "../engine";
import { Viewer } from "../viewer";

export interface PieceRef { file: string; defines: string[] }
const keyOf = (p: PieceRef) => `${p.file}|${p.defines.join("|")}`;

export class PieceCache {
  private stl = new Map<string, Promise<ArrayBuffer>>();
  private thumbs = new Map<string, Promise<string>>();
  private queue: { key: string; ref: PieceRef; resolve: (b: ArrayBuffer) => void; reject: (e: Error) => void }[] = [];
  private running = false;

  constructor(private engine: Engine) {}

  /** The STL for a piece; rendered once, then cached. */
  get(ref: PieceRef): Promise<ArrayBuffer> {
    const key = keyOf(ref);
    let p = this.stl.get(key);
    if (!p) {
      p = new Promise<ArrayBuffer>((resolve, reject) => this.queue.push({ key, ref, resolve, reject }));
      this.stl.set(key, p);
      p.catch(() => this.stl.delete(key)); // let a later call retry
      void this.pump();
    }
    return p;
  }

  private async pump() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length) {
        const job = this.queue.pop()!; // newest first: what the user just changed
        for (let attempt = 0; ; attempt++) {
          try {
            const res = await this.engine.render(job.ref.file, "binstl", job.ref.defines);
            job.resolve(res.data);
            break;
          } catch (e) {
            // the part editor can cancel a job by starting its own; try again
            if (e instanceof CancelledError && attempt < 3) continue;
            job.reject(e as Error);
            break;
          }
        }
      }
    } finally {
      this.running = false;
    }
  }

  /** A small preview image (data URL) of a piece. */
  thumb(ref: PieceRef): Promise<string> {
    const key = keyOf(ref);
    let p = this.thumbs.get(key);
    if (!p) {
      p = this.get(ref).then((buf) => snapshot(buf));
      this.thumbs.set(key, p);
      p.catch(() => this.thumbs.delete(key));
    }
    return p;
  }
}

// ------------------------------------------------------------------ preview images

let shot: { renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera } | null = null;
const material = new THREE.MeshStandardMaterial({ color: 0x6a5acd, roughness: 0.55, metalness: 0.05 });

export function parseStl(buf: ArrayBuffer) {
  const g = new STLLoader().parse(buf);
  g.computeVertexNormals();
  g.computeBoundingBox();
  return g;
}

function snapshot(buf: ArrayBuffer, size = 160): string {
  if (!shot) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(2);
    renderer.setSize(size, size, false);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1, -2, 3);
    scene.add(key);
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 10000);
    camera.up.set(0, 0, 1);
    shot = { renderer, scene, camera };
  }
  const g = parseStl(buf);
  const box = g.boundingBox!;
  const mesh = new THREE.Mesh(g, material);
  const c = box.getCenter(new THREE.Vector3());
  mesh.position.sub(c);
  shot.scene.add(mesh);
  const r = box.getSize(new THREE.Vector3()).length() / 2 || 10;
  const dir = new THREE.Vector3(0.55, -0.75, 0.75).normalize();
  shot.camera.position.copy(dir.multiplyScalar((r / Math.sin((30 * Math.PI) / 360)) * 1.02));
  shot.camera.lookAt(0, 0, 0);
  shot.renderer.render(shot.scene, shot.camera);
  const url = shot.renderer.domElement.toDataURL("image/png");
  shot.scene.remove(mesh);
  g.dispose();
  return url;
}

// ------------------------------------------------------------------ 3D dialog

let dialog: { el: HTMLDialogElement; title: HTMLElement; sub: HTMLElement; viewer: Viewer; status: HTMLElement } | null = null;

/** Open a dialog with an orbitable 3D view of one piece. */
export async function showPiece(cache: PieceCache, ref: PieceRef, title: string, sub: string) {
  if (!dialog) {
    const el = document.createElement("dialog");
    el.className = "piece-dialog";
    el.innerHTML = `<div class="pd-head"><div><h3></h3><p></p></div><button type="button" class="pd-close" aria-label="Close">✕</button></div><div class="pd-view"><div class="pd-status"></div></div>`;
    document.body.append(el);
    const view = el.querySelector<HTMLElement>(".pd-view")!;
    const viewer = new Viewer(view);
    el.querySelector<HTMLButtonElement>(".pd-close")!.onclick = () => el.close();
    el.addEventListener("click", (e) => { if (e.target === el) el.close(); });
    dialog = { el, title: el.querySelector("h3")!, sub: el.querySelector("p")!, viewer, status: el.querySelector(".pd-status")! };
  }
  const d = dialog;
  d.title.textContent = title;
  d.sub.textContent = sub;
  d.status.textContent = "Rendering…";
  d.status.hidden = false;
  d.el.showModal();
  try {
    const buf = await cache.get(ref);
    d.viewer.resetFraming();
    d.viewer.showStl(buf);
    d.status.hidden = true;
  } catch (e) {
    d.status.textContent = `Couldn't render this piece: ${(e as Error).message}`;
  }
}

// ------------------------------------------------------------------ print plates dialog

let platesDlg: { el: HTMLDialogElement; title: HTMLElement; sub: HTMLElement; viewer: Viewer; prev: HTMLButtonElement; next: HTMLButtonElement } | null = null;

/** Browse the packed print plates one at a time, each on an outline of the bed. */
export function showPlates(plates: { stl: Uint8Array; contents: string[]; oversize: boolean }[], bed: { w: number; d: number }) {
  if (!platesDlg) {
    const el = document.createElement("dialog");
    el.className = "piece-dialog plates-dialog";
    el.innerHTML = `<div class="pd-head"><div><h3></h3><p></p></div><div class="pd-nav"><button type="button" class="pd-prev" aria-label="Previous plate">‹</button><button type="button" class="pd-next" aria-label="Next plate">›</button><button type="button" class="pd-close" aria-label="Close">✕</button></div></div><div class="pd-view"></div>`;
    document.body.append(el);
    const viewer = new Viewer(el.querySelector<HTMLElement>(".pd-view")!);
    el.querySelector<HTMLButtonElement>(".pd-close")!.onclick = () => el.close();
    el.addEventListener("click", (e) => { if (e.target === el) el.close(); });
    platesDlg = { el, title: el.querySelector("h3")!, sub: el.querySelector("p")!, viewer, prev: el.querySelector(".pd-prev")!, next: el.querySelector(".pd-next")! };
  }
  const d = platesDlg;
  let i = 0;
  const show = () => {
    const pl = plates[i];
    d.title.textContent = `Plate ${i + 1} of ${plates.length}${pl.oversize ? " (larger than the bed)" : ""}`;
    d.sub.textContent = pl.contents.join(" · ");
    d.prev.disabled = i === 0;
    d.next.disabled = i === plates.length - 1;
    d.viewer.showStl(pl.stl.buffer.slice(pl.stl.byteOffset, pl.stl.byteOffset + pl.stl.byteLength) as ArrayBuffer);
    d.viewer.setBed(bed);
    d.viewer.frame();
  };
  d.prev.onclick = () => { if (i > 0) { i--; show(); } };
  d.next.onclick = () => { if (i < plates.length - 1) { i++; show(); } };
  d.el.onkeydown = (e) => {
    if (e.key === "ArrowLeft") d.prev.click();
    if (e.key === "ArrowRight") d.next.click();
  };
  d.el.showModal();
  d.viewer.resetFraming();
  show();
}
