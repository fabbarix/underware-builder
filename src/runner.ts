// Runs OpenSCAD (WebAssembly). Used by the Web Worker (worker.ts) and, when a
// part needs more stack than a worker has, directly on the page (engine.ts).
// Each job gets a fresh emscripten instance (OpenSCAD's main() is not re-entrant),
// but the compiled WebAssembly.Module, BOSL2 and fonts are fetched once and reused.
import { unzipSync } from "fflate";
import type { WorkerRequest, WorkerResponse } from "./protocol";

// This module lives one level below the site root in both dev (/src/runner.ts)
// and production (/assets/*.js), so "../" is the site root even when the app
// is served from a sub-path.
const BASE = new URL("../", import.meta.url).href;
const asset = (p: string) => new URL(p, BASE).href;

type EmscriptenFS = {
  writeFile(path: string, data: Uint8Array | string): void;
  readFile(path: string): Uint8Array;
  readFile(path: string, opts: { encoding: "utf8" }): string;
  mkdirTree(path: string): void;
  unlink(path: string): void;
};
type OpenSCADInstance = { FS: EmscriptenFS; callMain(args: string[]): number };
type Factory = (opts: Record<string, unknown>) => Promise<OpenSCADInstance>;

let factoryP: Promise<Factory> | undefined;
let stackHooksP: Promise<StackHooks | null> | undefined;
let wasmP: Promise<WebAssembly.Module> | undefined;
let libsP: Promise<Record<string, Uint8Array>> | undefined;
const sourceCache = new Map<string, Promise<Uint8Array>>();

function loadFactory(): Promise<Factory> {
  return (factoryP ??= import(/* @vite-ignore */ asset("openscad/openscad.js")).then((m) => m.default as Factory));
}
// The official OpenSCAD WebAssembly build has a ~124 KB C stack. Deeply nested
// BOSL2 code (e.g. the mitre channel's seven chained transforms) overflows it
// and corrupts memory ("null function or function signature mismatch").
// We move the stack into a large block from the engine's own allocator before
// running main(). The export names are minified, so read them from openscad.js.
const STACK_BYTES = 16 << 20;
type StackHooks = { memalign: string; stackRestore: string };
function loadStackHooks(): Promise<StackHooks | null> {
  return (stackHooksP ??= fetch(asset("openscad/openscad.js"))
    .then((r) => r.text())
    .then((js) => {
      const memalign = /_emscripten_builtin_memalign=wasmExports\["(\w+)"\]/.exec(js)?.[1];
      const stackRestore = /__emscripten_stack_restore=wasmExports\["(\w+)"\]/.exec(js)?.[1];
      return memalign && stackRestore ? { memalign, stackRestore } : null;
    })
    .catch(() => null));
}
function growStack(exports: WebAssembly.Exports, hooks: StackHooks | null) {
  if (!hooks) return;
  const memalign = exports[hooks.memalign] as (align: number, size: number) => number;
  const restore = exports[hooks.stackRestore] as (sp: number) => void;
  const base = memalign(16, STACK_BYTES);
  if (base) restore(base + STACK_BYTES);
}

function loadWasm(): Promise<WebAssembly.Module> {
  return (wasmP ??= (async () => {
    const res = await fetch(asset("openscad/openscad.wasm"));
    if (!res.ok) throw new Error(`Could not load openscad.wasm (HTTP ${res.status}). Did you run npm run setup?`);
    return WebAssembly.compileStreaming
      ? WebAssembly.compileStreaming(res).catch(async () => WebAssembly.compile(await (await fetch(asset("openscad/openscad.wasm"))).arrayBuffer()))
      : WebAssembly.compile(await res.arrayBuffer());
  })());
}
async function fetchZip(p: string, prefix: string): Promise<Record<string, Uint8Array>> {
  const res = await fetch(asset(p));
  if (!res.ok) throw new Error(`Could not load ${p} (HTTP ${res.status})`);
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
  const out: Record<string, Uint8Array> = {};
  for (const [name, data] of Object.entries(files)) if (!name.endsWith("/")) out[prefix + name] = data;
  return out;
}
function loadLibs() {
  return (libsP ??= Promise.all([
    fetchZip("libs/BOSL2.zip", "/libraries/BOSL2/"),
    fetchZip("fonts.zip", "/"),
    fetchZip("libs/underware.zip", "/libraries/underware/"),
  ]).then(([a, b, c]) => ({ ...a, ...b, ...c })));
}
function loadSource(file: string) {
  let p = sourceCache.get(file);
  if (!p) {
    p = fetch(asset(`models/${file}`)).then(async (r) => {
      if (!r.ok) throw new Error(`Could not load ${file} (HTTP ${r.status})`);
      return new Uint8Array(await r.arrayBuffer());
    });
    sourceCache.set(file, p);
  }
  return p;
}

export type Post = (msg: WorkerResponse, transfer?: Transferable[]) => void;

async function newInstance(id: number, log: string[], post: Post) {
  const [factory, wasm, libs, hooks] = await Promise.all([loadFactory(), loadWasm(), loadLibs(), loadStackHooks()]);
  let exports: WebAssembly.Exports | undefined;
  const onLine = (stream: "out" | "err") => (line: string) => {
    log.push(line);
    post({ id, type: "log", stream, line });
  };
  const inst = await factory({
    noInitialRun: true,
    print: onLine("out"),
    printErr: onLine("err"),
    instantiateWasm(imports: WebAssembly.Imports, done: (i: WebAssembly.Instance) => void) {
      WebAssembly.instantiate(wasm, imports).then((i) => {
        exports = i.exports;
        done(i);
      });
      return {};
    },
  });
  if (exports) growStack(exports, hooks);
  for (const [p, data] of Object.entries(libs)) {
    inst.FS.mkdirTree(p.slice(0, p.lastIndexOf("/")) || "/");
    inst.FS.writeFile(p, data);
  }
  return inst;
}

function run(inst: OpenSCADInstance, args: string[]) {
  try {
    return inst.callMain(args);
  } catch (e) {
    // emscripten throws ExitStatus objects on exit(); anything else is a crash.
    const status = (e as { status?: number })?.status;
    if (typeof status === "number") return status;
    throw new Error(`OpenSCAD crashed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function lastError(log: string[]) {
  const errs = log.filter((l) => /ERROR|Assertion|Aborted/.test(l));
  return errs.length ? errs.slice(-3).join("\n") : log.slice(-3).join("\n");
}

async function handle(req: WorkerRequest, post: Post) {
  const log: string[] = [];
  const inst = await newInstance(req.id, log, post);
  const src = await loadSource(req.file);
  inst.FS.writeFile("/input.scad", src);
  const t0 = performance.now();

  if (req.type === "params") {
    const code = run(inst, ["/input.scad", "--export-format", "param", "-o", "/out.json"]);
    if (code !== 0) throw new Error(`Reading parameters failed (exit ${code}).\n${lastError(log)}`);
    const json = JSON.parse(inst.FS.readFile("/out.json", { encoding: "utf8" }));
    post({ id: req.id, type: "params", parameters: json.parameters ?? [] });
    return;
  }

  const out = `/out.${req.format === "3mf" ? "3mf" : "stl"}`;
  const defs = req.defines.flatMap((d) => ["-D", d]);
  // Gridfinity parts: work out the channel walls in a first, shallow pass (see
  // lib/gridfinity_underware.scad), then build the part from them.
  if (usesGridfinityFeet(src)) {
    const walls = run(inst, ["/input.scad", "--backend", "Manifold", "--export-format", "dxf", ...defs, "-D", "GF_Walls_Only=true", "-o", "/walls.dxf"]);
    if (walls === 0) {
      const dxf = inst.FS.readFile("/walls.dxf");
      const second = await newInstance(req.id, log, post);
      second.FS.writeFile("/input.scad", src);
      second.FS.writeFile("/walls.dxf", dxf);
      return finish(second, defs.concat(["-D", 'GF_Walls_File="/walls.dxf"']));
    }
    post({ id: req.id, type: "log", stream: "err", line: "Could not pre-compute the channel walls; rendering in one pass." });
    return finish(await newInstance(req.id, log, post), defs);
  }
  return finish(inst, defs);

  function finish(inst: OpenSCADInstance, defs: string[]) {
    if (req.type !== "render") return;
    inst.FS.writeFile("/input.scad", src);
    const code = run(inst, ["/input.scad", "--backend", "Manifold", "--export-format", req.format, ...defs, "-o", out]);
    if (code !== 0) throw new Error(`Render failed (exit ${code}).\n${lastError(log)}`);
    const data = inst.FS.readFile(out);
    const buf = data.slice().buffer as ArrayBuffer;
    post({ id: req.id, type: "rendered", format: req.format, data: buf, seconds: (performance.now() - t0) / 1000 }, [buf]);
  }
}

const usesGridfinityFeet = (src: Uint8Array) => new TextDecoder().decode(src).includes("gf_underware(");

/** Runs one request; replies (logs, result or error) go to `reply`. */
export async function runRequest(req: WorkerRequest, post: Post) {
  try {
    await handle(req, post);
  } catch (e) {
    post({ id: req.id, type: "error", message: e instanceof Error ? e.message : String(e) });
  }
}

/** Starts the downloads (engine, wasm, libraries) so the first job is faster. */
export function warmUp() {
  return Promise.all([loadFactory(), loadWasm(), loadLibs(), loadStackHooks()]);
}
