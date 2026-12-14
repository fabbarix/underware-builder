/// <reference lib="webworker" />
// Runs OpenSCAD (WebAssembly) off the main thread.
// Each job gets a fresh emscripten instance (OpenSCAD's main() is not re-entrant),
// but the compiled WebAssembly.Module, BOSL2 and fonts are fetched once and reused.
import { unzipSync } from "fflate";
import type { WorkerRequest, WorkerResponse } from "./protocol";

// The worker lives one level below the site root in both dev (/src/worker.ts)
// and production (/assets/worker-*.js), so "../" is the site root even when
// the app is served from a sub-path.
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
let wasmP: Promise<WebAssembly.Module> | undefined;
let libsP: Promise<Record<string, Uint8Array>> | undefined;
const sourceCache = new Map<string, Promise<Uint8Array>>();

function loadFactory(): Promise<Factory> {
  return (factoryP ??= import(/* @vite-ignore */ asset("openscad/openscad.js")).then((m) => m.default as Factory));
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
  ]).then(([a, b]) => ({ ...a, ...b })));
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

const post = (msg: WorkerResponse, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

async function newInstance(id: number, log: string[]) {
  const [factory, wasm, libs] = await Promise.all([loadFactory(), loadWasm(), loadLibs()]);
  const onLine = (stream: "out" | "err") => (line: string) => {
    log.push(line);
    post({ id, type: "log", stream, line });
  };
  const inst = await factory({
    noInitialRun: true,
    print: onLine("out"),
    printErr: onLine("err"),
    instantiateWasm(imports: WebAssembly.Imports, done: (i: WebAssembly.Instance) => void) {
      WebAssembly.instantiate(wasm, imports).then(done);
      return {};
    },
  });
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

async function handle(req: WorkerRequest) {
  const log: string[] = [];
  const inst = await newInstance(req.id, log);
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
  const code = run(inst, [
    "/input.scad",
    "--backend", "Manifold",
    "--export-format", req.format,
    ...defs,
    "-o", out,
  ]);
  if (code !== 0) throw new Error(`Render failed (exit ${code}).\n${lastError(log)}`);
  const data = inst.FS.readFile(out);
  const buf = data.slice().buffer as ArrayBuffer;
  post({ id: req.id, type: "rendered", format: req.format, data: buf, seconds: (performance.now() - t0) / 1000 }, [buf]);
}

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  try {
    await handle(req);
  } catch (e) {
    post({ id: req.id, type: "error", message: e instanceof Error ? e.message : String(e) });
  }
};

// Warm up downloads as soon as the worker starts.
Promise.all([loadFactory(), loadWasm(), loadLibs()]).then(
  () => post({ id: 0, type: "ready" }),
  (e) => post({ id: 0, type: "error", message: String(e?.message ?? e) }),
);
