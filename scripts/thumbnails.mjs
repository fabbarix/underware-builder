#!/usr/bin/env node
// Renders a preview image of every part at its default settings into
// public/thumbs/<part-id>.webp, for the part picker. The images are committed,
// so this only needs re-running when a part's .scad changes.
//
// Usage: npm run thumbnails [-- part-id ...] [--force]
//   Needs `npm run setup` first, and Playwright's Chromium (require("playwright")).
//   STLs are cached in .cache/stl; --force re-renders them.
import { spawnSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STL_DIR = path.join(ROOT, ".cache", "stl");
const OUT_DIR = path.join(ROOT, "public", "thumbs");
const WIDTH = 480;
const HEIGHT = 360;

const argv = process.argv.slice(2);
const force = argv.includes("--force");
const only = argv.filter((a) => !a.startsWith("--"));
let parts = JSON.parse(readFileSync(path.join(ROOT, "public", "models", "catalog.json"), "utf8")).parts;
if (only.length) parts = parts.filter((p) => only.includes(p.id));

// 1. STLs at default settings (reuses the smoke test's Node renderer).
if (force) for (const p of parts) rmSync(path.join(STL_DIR, `${p.id}.stl`), { force: true });
const missing = parts.filter((p) => !existsSync(path.join(STL_DIR, `${p.id}.stl`))).map((p) => p.id);
if (missing.length) {
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts", "smoke-test.mjs"), ...missing, `--out=${STL_DIR}`, "--timeout=900"], { stdio: "inherit" });
  if (r.status !== 0) console.warn("some parts failed to render; their thumbnails are skipped");
}

// 2. Draw each STL with three.js in headless Chromium.
const page = `<!doctype html><html><body style="margin:0;background:transparent">
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<script type="module">
import * as THREE from "three";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(${WIDTH}, ${HEIGHT});
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.6));
const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(1, -2, 3); scene.add(key);
const fill = new THREE.DirectionalLight(0xffffff, 0.5); fill.position.set(-2, 1, 1); scene.add(fill);
const material = new THREE.MeshStandardMaterial({ color: 0x6a5acd, roughness: 0.55, metalness: 0.05 });
const camera = new THREE.PerspectiveCamera(30, ${WIDTH} / ${HEIGHT}, 0.1, 10000);
camera.up.set(0, 0, 1);
let mesh;
window.thumb = async (url) => {
  const geom = new STLLoader().parse(await (await fetch(url)).arrayBuffer());
  geom.computeVertexNormals();
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); }
  mesh = new THREE.Mesh(geom, material);
  scene.add(mesh);
  // Same viewing direction as the main viewer; fit the projected box to the frame.
  const dir = new THREE.Vector3(0.55, -0.75, 0.6).normalize();
  const box = new THREE.Box3().setFromObject(mesh);
  const center = box.getCenter(new THREE.Vector3());
  camera.position.copy(center).addScaledVector(dir, 1000);
  camera.lookAt(center);
  camera.updateMatrixWorld();
  const corners = [];
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z));
  // Find the distance at which all corners fit with a small margin.
  const tanV = Math.tan((camera.fov * Math.PI) / 360), tanH = tanV * camera.aspect;
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  let dist = 0;
  for (const c of corners) {
    const v = c.clone().sub(center);
    const depth = v.dot(dir); // towards the camera
    dist = Math.max(dist, depth + Math.abs(v.dot(right)) / (tanH * 0.9), depth + Math.abs(v.dot(up)) / (tanV * 0.9));
  }
  camera.position.copy(center).addScaledVector(dir, dist);
  camera.near = dist / 100; camera.far = dist * 10;
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
  return renderer.domElement.toDataURL("image/webp", 0.85);
};
window.ready = true;
</script></body></html>`;

const server = createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (url === "/") return res.writeHead(200, { "content-type": "text/html" }).end(page);
  const file = url.startsWith("/three/") ? path.join(ROOT, "node_modules", url.slice(1)) : url.startsWith("/stl/") ? path.join(STL_DIR, url.slice(5)) : null;
  if (!file || !existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": file.endsWith(".js") ? "text/javascript" : "application/octet-stream" });
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const tab = await browser.newPage();
tab.on("pageerror", (e) => console.error(e));
await tab.goto(`http://127.0.0.1:${server.address().port}/`);
await tab.waitForFunction(() => window.ready);
mkdirSync(OUT_DIR, { recursive: true });
let made = 0;
for (const p of parts) {
  if (!existsSync(path.join(STL_DIR, `${p.id}.stl`))) continue;
  const dataUrl = await tab.evaluate((u) => window.thumb(u), `/stl/${p.id}.stl`);
  writeFileSync(path.join(OUT_DIR, `${p.id}.webp`), Buffer.from(dataUrl.split(",")[1], "base64"));
  console.log(`thumb ${p.id}`);
  made++;
}
await browser.close();
server.close();
console.log(`${made}/${parts.length} thumbnails in public/thumbs`);
