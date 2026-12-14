#!/usr/bin/env node
// Renders every part in public/models with the engine in public/openscad,
// in Node, to check the engine + BOSL2 + models work together.
// Usage: node scripts/smoke-test.mjs [part-id ...] [--format=binstl|3mf] [--timeout=300]
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { unzipSync } from "fflate";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUB = path.join(ROOT, "public");

if (!isMainThread) {
  const { file, format } = workerData;
  const { default: factory } = await import(pathToFileURL(path.join(PUB, "openscad", "openscad.js")).href);
  const wasm = await WebAssembly.compile(readFileSync(path.join(PUB, "openscad", "openscad.wasm")));
  const log = [];
  let exports;
  const inst = await factory({
    noInitialRun: true, print: (l) => log.push(l), printErr: (l) => log.push(l),
    instantiateWasm(imports, done) { WebAssembly.instantiate(wasm, imports).then((i) => { exports = i.exports; done(i); }); return {}; },
  });
  // Same stack relocation as src/worker.ts (the engine's built-in C stack is ~124 KB).
  const js = readFileSync(path.join(PUB, "openscad", "openscad.js"), "utf8");
  const memalign = /_emscripten_builtin_memalign=wasmExports\["(\w+)"\]/.exec(js)?.[1];
  const restore = /__emscripten_stack_restore=wasmExports\["(\w+)"\]/.exec(js)?.[1];
  if (memalign && restore && !process.env.NO_STACK_FIX) {
    const size = 16 << 20;
    exports[restore](exports[memalign](16, size) + size);
  }
  const libs = { ...prefixed(unzipSync(readFileSync(path.join(PUB, "libs", "BOSL2.zip"))), "/libraries/BOSL2/"), ...prefixed(unzipSync(readFileSync(path.join(PUB, "fonts.zip"))), "/") };
  for (const [p, d] of Object.entries(libs)) { inst.FS.mkdirTree(p.slice(0, p.lastIndexOf("/"))); inst.FS.writeFile(p, d); }
  inst.FS.writeFile("/input.scad", readFileSync(path.join(PUB, "models", file)));
  const t = Date.now();
  let code;
  try { code = inst.callMain(["/input.scad", "--backend", "Manifold", "--export-format", format, "-o", "/out"]); }
  catch (e) { code = typeof e?.status === "number" ? e.status : `crash: ${e?.message ?? e}`; }
  let bytes = 0;
  try { bytes = inst.FS.readFile("/out").length; } catch {}
  parentPort.postMessage({ code, bytes, seconds: (Date.now() - t) / 1000, errors: log.filter((l) => /ERROR|WARNING/.test(l)).slice(0, 3) });
} else {
  const argv = process.argv.slice(2);
  const format = argv.find((a) => a.startsWith("--format="))?.split("=")[1] ?? "binstl";
  const timeout = Number(argv.find((a) => a.startsWith("--timeout="))?.split("=")[1] ?? 300) * 1000;
  const only = argv.filter((a) => !a.startsWith("--"));
  const engine = JSON.parse(readFileSync(path.join(PUB, "openscad", "engine.json"), "utf8"));
  console.log(`engine: ${engine.source} ${engine.label}`);
  let parts = JSON.parse(readFileSync(path.join(PUB, "models", "catalog.json"), "utf8")).parts;
  if (only.length) parts = parts.filter((p) => only.includes(p.id));
  let failed = 0;
  for (const part of parts) {
    const r = await new Promise((resolve) => {
      const w = new Worker(fileURLToPath(import.meta.url), { workerData: { file: part.file, format } });
      const timer = setTimeout(() => { w.terminate(); resolve({ code: "timeout" }); }, timeout);
      w.on("message", (m) => { clearTimeout(timer); w.terminate(); resolve(m); });
      w.on("error", (e) => { clearTimeout(timer); resolve({ code: `crash: ${e.message}` }); });
    });
    const ok = r.code === 0 && r.bytes > 0;
    if (!ok) failed++;
    console.log(`${ok ? "ok  " : "FAIL"} ${part.id.padEnd(26)} ${String(r.seconds ?? "-").padStart(6)}s ${r.bytes ?? 0} bytes ${ok ? "" : r.code} ${(r.errors ?? []).join(" | ")}`);
  }
  console.log(`${parts.length - failed}/${parts.length} parts rendered`);
  process.exit(failed ? 1 : 0);
}
function prefixed(files, prefix) {
  const out = {};
  for (const [k, v] of Object.entries(files)) if (!k.endsWith("/")) out[prefix + k] = v;
  return out;
}
