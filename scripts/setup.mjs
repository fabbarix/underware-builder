#!/usr/bin/env node
// Prepares everything the browser needs under public/:
//   public/openscad/  OpenSCAD WebAssembly engine (openscad.js + openscad.wasm)
//   public/libs/BOSL2.zip  BOSL2 library (.scad files only), pinned commit
//   public/fonts.zip  fontconfig + Liberation fonts for text()
//   public/libs/underware.zip  the shared Gridfinity adapter in lib/ (include <underware/...>)
//   public/models/    the monokini .scad parts + catalog.json
//
// Usage: node scripts/setup.mjs [--engine=official|npm] [--force]
//   --engine=official (default) downloads the official OpenSCAD WebAssembly
//     release named in OPENSCAD_WASM_URL. If that download fails, the script
//     falls back to the @lofcz/openscad-wasm npm build and says so.
//   --engine=npm skips the download and uses the npm build directly.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { unzipSync, zipSync } from "fflate";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = path.join(ROOT, "public");
const args = new Set(process.argv.slice(2));
const engineArg = [...args].find((a) => a.startsWith("--engine="))?.split("=")[1] ?? "official";
const force = args.has("--force");

export const OPENSCAD_WASM_URL =
  process.env.OPENSCAD_WASM_URL ?? "https://files.openscad.org/rc/OpenSCAD-2026.11-RC1-WebAssembly-web.zip";
const BOSL2_REPO = "https://github.com/BelfrySCAD/BOSL2.git";
const BOSL2_COMMIT = process.env.BOSL2_COMMIT ?? "5f7d7e5c4a591b39a9b3e94334a08afbb36dd35e";
// Gridfinity Extended (GPL-3.0) supplies the baseplate; its single-file "combined" build is used as a part.
const GFE_REPO = "https://github.com/ostat/gridfinity_extended_openscad.git";
const GFE_COMMIT = process.env.GFE_COMMIT ?? "94d5a3e2d39e0b90894c042a255fc487cfcc9197";

const log = (...m) => console.log("[setup]", ...m);

// ---------------------------------------------------------------- engine
async function setupEngine() {
  const dir = path.join(PUBLIC, "openscad");
  const manifestPath = path.join(dir, "engine.json");
  if (!force && existsSync(manifestPath)) {
    const m = JSON.parse(readFileSync(manifestPath, "utf8"));
    if (engineArg === "npm" ? m.source === "npm" : m.source === "official" && m.url === OPENSCAD_WASM_URL) {
      log(`engine already present (${m.source}: ${m.label})`);
      return;
    }
  }
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });

  if (engineArg === "official") {
    try {
      log(`downloading ${OPENSCAD_WASM_URL}`);
      const res = await fetch(OPENSCAD_WASM_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
      let found = 0;
      for (const [name, data] of Object.entries(files)) {
        const base = path.basename(name);
        if (!base || name.endsWith("/")) continue;
        if (/^openscad\.(js|wasm|wasm\.map)$/.test(base) || base.endsWith(".d.ts")) {
          writeFileSync(path.join(dir, base), data);
          found++;
        }
      }
      if (!existsSync(path.join(dir, "openscad.js")) || !existsSync(path.join(dir, "openscad.wasm")))
        throw new Error(`zip did not contain openscad.js and openscad.wasm (entries: ${Object.keys(files).join(", ")})`);
      const label = path.basename(OPENSCAD_WASM_URL, ".zip");
      writeFileSync(manifestPath, JSON.stringify({ source: "official", url: OPENSCAD_WASM_URL, label }, null, 2));
      log(`engine: official ${label} (${found} files)`);
      return;
    } catch (e) {
      console.warn(`[setup] WARNING: could not fetch the official OpenSCAD build (${e.message}).`);
      console.warn("[setup] Falling back to the @lofcz/openscad-wasm npm build. Re-run with network access to files.openscad.org to use the official release.");
    }
  }

  const pkg = path.join(ROOT, "node_modules", "@lofcz", "openscad-wasm");
  if (!existsSync(pkg)) throw new Error("@lofcz/openscad-wasm is not installed; run npm install");
  // openscad.wasm.js is the raw emscripten ES module factory, same shape as the official web build.
  copyFileSync(path.join(pkg, "openscad.wasm.js"), path.join(dir, "openscad.js"));
  copyFileSync(path.join(pkg, "openscad.wasm"), path.join(dir, "openscad.wasm"));
  const version = JSON.parse(readFileSync(path.join(pkg, "package.json"), "utf8")).version;
  writeFileSync(manifestPath, JSON.stringify({ source: "npm", label: `@lofcz/openscad-wasm ${version}` }, null, 2));
  log(`engine: npm @lofcz/openscad-wasm ${version}`);
}

// ---------------------------------------------------------------- BOSL2
function collectScad(dir, prefix, out) {
  for (const f of readdirSync(dir)) {
    if (f.startsWith(".") || f === "tests" || f === "examples" || f === "tutorials" || f === "images") continue;
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) collectScad(p, `${prefix}${f}/`, out);
    else if (f.endsWith(".scad") || f === "LICENSE") out[`${prefix}${f}`] = readFileSync(p);
  }
}

function setupBosl2() {
  const out = path.join(PUBLIC, "libs", "BOSL2.zip");
  const stamp = path.join(PUBLIC, "libs", "BOSL2.commit");
  if (!force && existsSync(out) && existsSync(stamp) && readFileSync(stamp, "utf8").trim() === BOSL2_COMMIT) {
    log(`BOSL2 already present (${BOSL2_COMMIT.slice(0, 10)})`);
    return;
  }
  const cache = path.join(ROOT, ".cache", "BOSL2");
  if (!existsSync(path.join(cache, ".git"))) {
    mkdirSync(path.dirname(cache), { recursive: true });
    execFileSync("git", ["clone", "--quiet", BOSL2_REPO, cache], { stdio: "inherit" });
  } else {
    execFileSync("git", ["-C", cache, "fetch", "--quiet", "origin"], { stdio: "inherit" });
  }
  execFileSync("git", ["-C", cache, "checkout", "--quiet", BOSL2_COMMIT], { stdio: "inherit" });
  const files = {};
  collectScad(cache, "", files);
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, zipSync(files, { level: 9 }));
  writeFileSync(stamp, BOSL2_COMMIT + "\n");
  log(`BOSL2 ${BOSL2_COMMIT.slice(0, 10)}: ${Object.keys(files).length} files`);
}

// ---------------------------------------------------------------- Gridfinity Extended baseplate
function setupGridfinityBaseplate() {
  const cache = path.join(ROOT, ".cache", "gridfinity_extended");
  if (!existsSync(path.join(cache, ".git"))) {
    mkdirSync(path.dirname(cache), { recursive: true });
    execFileSync("git", ["clone", "--quiet", GFE_REPO, cache], { stdio: "inherit" });
  } else if (execFileSync("git", ["-C", cache, "rev-parse", "HEAD"]).toString().trim() !== GFE_COMMIT) {
    execFileSync("git", ["-C", cache, "fetch", "--quiet", "origin"], { stdio: "inherit" });
  }
  execFileSync("git", ["-C", cache, "checkout", "--quiet", GFE_COMMIT], { stdio: "inherit" });
  // Add screw holes where cells meet (scripts/baseplate_screws.scad): wrap the plate loop in uw_intersection_screws().
  let gfe = readFileSync(path.join(cache, "combined", "gridfinity_baseplate.scad"), "utf8");
  const loop = "  for(iy=[0:len(plate_list)-1])";
  if (gfe.split(loop).length !== 2) throw new Error("Gridfinity Extended baseplate: plate loop not found, update the screw patch");
  // Connector_Only prints one of each clip style; Clip_Seam_Only keeps only the straight-wall clip used on seams.
  const clips = "  if(Connector_Clip_Enabled) {\n    ClipConnector(";
  if (gfe.split(clips).length !== 2 || gfe.split("    translate([0,15,0])\n    ClipConnector(").length !== 2)
    throw new Error("Gridfinity Extended baseplate: clip block not found, update the clip patch");
  gfe = gfe.replace(clips, "  if(Connector_Clip_Enabled) {\n    if(!Clip_Seam_Only) ClipConnector(")
    .replace("    translate([0,15,0])\n    ClipConnector(", "    if(!Clip_Seam_Only) translate([0,15,0])\n    ClipConnector(")
    .replace("    translate([0,30,0])\n    ClipConnector(", "    translate([0, Clip_Seam_Only ? 0 : 30, 0])\n    ClipConnector(");
  if (gfe.split("if(Connector_Only)\n{\n").length !== 2) throw new Error("Gridfinity Extended baseplate: Connector_Only block not found, update the peg patch");
  gfe = gfe.replace("if(Connector_Only)\n{\n", "if(Connector_Only)\n{\n  if(Uw_Joint_Only && Uw_Joint == \"peg\") uw_peg();\n  if(Uw_Joint_Only && Uw_Joint == \"biscuit\") uw_biscuit();\n");
  gfe = gfe.replace(loop, "  uw_intersection_screws()\n" + loop) + readFileSync(path.join(ROOT, "scripts", "baseplate_screws.scad"), "utf8");
  writeFileSync(path.join(PUBLIC, "models", "gridfinity_baseplate.scad"), gfe);
  log(`Gridfinity Extended baseplate ${GFE_COMMIT.slice(0, 10)}`);
}

// ---------------------------------------------------------------- fonts
async function setupFonts() {
  const out = path.join(PUBLIC, "fonts.zip");
  if (!force && existsSync(out)) return log("fonts already present");
  const fontsJs = path.join(ROOT, "node_modules", "@lofcz", "openscad-wasm", "openscad.fonts.js");
  const { addFonts } = await import(pathToFileURL(fontsJs).href);
  const files = {};
  // Capture the files addFonts would write into an emscripten FS.
  const fakeFs = {
    writeFile: (p, data) => (files[p.replace(/^\//, "")] = data instanceof Uint8Array ? data : new TextEncoder().encode(data)),
    mkdir: () => {},
    mkdirTree: () => {},
    analyzePath: () => ({ exists: true }),
    stat: () => ({}),
  };
  addFonts({ FS: fakeFs });
  writeFileSync(out, zipSync(files, { level: 9 }));
  log(`fonts: ${Object.keys(files).length} files`);
}

// ---------------------------------------------------------------- models
const LABELS = {
  I_channel: "I channel (straight)",
  adapter: "N to M adapter",
  L_junction: "L junction",
  T_junction: "T junction",
  X_junction: "X junction",
  end_cap: "End cap",
  gridfinity_baseplate: "Gridfinity baseplate",
};

function setupModels() {
  const src = path.join(ROOT, "models");
  const dst = path.join(PUBLIC, "models");
  rmSync(dst, { recursive: true, force: true });
  mkdirSync(dst, { recursive: true });
  const parts = [];
  setupGridfinityBaseplate();
  for (const f of [...readdirSync(src).filter((f) => f.endsWith(".scad")), "gridfinity_baseplate.scad"].sort()) {
    if (!f.endsWith(".scad")) continue;
    if (existsSync(path.join(src, f))) copyFileSync(path.join(src, f), path.join(dst, f));
    const id = f.replace(/^monokini_/, "").replace(/\.scad$/, "");
    const size = statSync(path.join(dst, f)).size;
    // Customizer parameter names (top-level assignments before [Hidden]), so the
    // planner knows which shared settings apply to which part.
    const text = readFileSync(path.join(dst, f), "utf8");
    const visible = text.split(/\/\*\s*\[Hidden\]\s*\*\//)[0];
    const params = [...new Set([...visible.matchAll(/^([A-Za-z_][A-Za-z0-9_]*)\s*=/gm)].map((m) => m[1]))];
    parts.push({ id, file: f, label: LABELS[id] ?? id.replace(/_/g, " "), heavy: size > 60_000 && id !== "gridfinity_baseplate", params });
  }
  writeFileSync(path.join(dst, "catalog.json"), JSON.stringify({ parts }, null, 2));
  log(`models: ${parts.length} parts`);
  const lib = {};
  for (const f of readdirSync(path.join(ROOT, "lib"))) if (f.endsWith(".scad")) lib[f] = readFileSync(path.join(ROOT, "lib", f));
  mkdirSync(path.join(PUBLIC, "libs"), { recursive: true });
  writeFileSync(path.join(PUBLIC, "libs", "underware.zip"), zipSync(lib, { level: 9 }));
  log(`underware lib: ${Object.keys(lib).length} files`);
}

await setupEngine();
setupBosl2();
await setupFonts();
setupModels();
log("done");
