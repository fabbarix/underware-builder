#!/usr/bin/env node
// Prepares everything the browser needs under public/:
//   public/openscad/  OpenSCAD WebAssembly engine (openscad.js + openscad.wasm)
//   public/libs/BOSL2.zip  BOSL2 library (.scad files only), pinned commit
//   public/fonts.zip  fontconfig + Liberation fonts for text()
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
  I_bridge_channel: "I bridge channel",
  I_channel_hok: "I channel, Hands on Katie texture",
  I_channel_leaf: "I channel, leaf texture",
  I_channel_tex: "I channel, textured",
  I_channel_wood: "I channel, wood texture",
  I_height_change_channel: "I channel, height change",
  I_width_change_channel: "I channel, width change",
  L_channel: "L channel (corner)",
  S_channel: "S channel",
  T_channel: "T channel",
  X_channel: "X channel (cross)",
  bridge_channel: "Bridge channel",
  cable_winder: "Cable winder",
  diagonal_channel: "Diagonal channel",
  mitre_channel: "Mitre channel",
  text_label: "Text label",
};

function setupModels() {
  const src = path.join(ROOT, "models");
  const dst = path.join(PUBLIC, "models");
  rmSync(dst, { recursive: true, force: true });
  mkdirSync(dst, { recursive: true });
  const parts = [];
  for (const f of readdirSync(src).sort()) {
    if (!f.endsWith(".scad")) continue;
    copyFileSync(path.join(src, f), path.join(dst, f));
    const id = f.replace(/^monokini_/, "").replace(/\.scad$/, "");
    const size = statSync(path.join(src, f)).size;
    parts.push({ id, file: f, label: LABELS[id] ?? id.replace(/_/g, " "), heavy: size > 60_000 });
  }
  writeFileSync(path.join(dst, "catalog.json"), JSON.stringify({ parts }, null, 2));
  log(`models: ${parts.length} parts`);
}

await setupEngine();
setupBosl2();
await setupFonts();
setupModels();
log("done");
