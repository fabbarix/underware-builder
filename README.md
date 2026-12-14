# Underware Customizer

A fully browser-based planner and customizer for Monokini / Underware 2.0 cable
channels mounted under a desk on a Gridfinity (42 mm) baseplate.

- **Desk planner:** enter the desk's width and depth, draw blockings (legs,
  crossbars, drawers), paint the cells that get a baseplate, then drop channels
  onto it. Plates are split into tiles that fit your print bed. You get a parts
  list and a zip with every STL (baseplate tiles and channels).
- **Part editor:** pick any part, change all its parameters, preview it in 3D,
  and download STL or 3MF.
 Everything runs client-side: OpenSCAD is compiled to WebAssembly
and runs in a Web Worker, so the site can be hosted as static files
(GitHub Pages, Netlify, S3, any web server). No backend.

## Quick start

```sh
npm install
npm run setup      # fetch the OpenSCAD engine, BOSL2, fonts; copy the parts
npm run dev        # http://localhost:5173
```

`npm run build` writes a static site to `dist/`; `npm run preview` serves it.

## How it works

| Piece | Where | Notes |
| --- | --- | --- |
| OpenSCAD engine | `public/openscad/openscad.{js,wasm}` | Official **OpenSCAD 2026.11-RC1 WebAssembly** release by default (see below). |
| BOSL2 | `public/libs/BOSL2.zip` | Cloned from GitHub at a pinned commit (`BOSL2_COMMIT` in `scripts/setup.mjs`), `.scad` files only. Mounted at `/libraries/BOSL2` in the engine. |
| Fonts | `public/fonts.zip` | Liberation fonts + `fonts.conf`, for `text()` labels. |
| Parts | `models/*.scad` → `public/models/` | The Monokini source files, unchanged. `catalog.json` lists them. |
| Parameters | read at runtime | The worker runs OpenSCAD with `--export-format param`, so the form always matches the file's own Customizer annotations (groups, captions, ranges, dropdowns). |
| Preview | `src/viewer.ts` | Renders binary STL with the Manifold backend and shows it with three.js. |
| Export | `src/main.ts` | STL reuses the preview render; 3MF is OpenSCAD's native 3MF export with the same parameters. |

Only parameters you change are passed to OpenSCAD (`-D name=value`); the rest
keep the file's defaults. Settings are kept in the URL hash, so "Copy link"
shares an exact configuration.

### Choosing the engine

`npm run setup` downloads the official release from
`https://files.openscad.org/rc/OpenSCAD-2026.11-RC1-WebAssembly-web.zip`
(override with `OPENSCAD_WASM_URL=...`). If that host is unreachable it falls
back to the `@lofcz/openscad-wasm` npm build, which has the same emscripten
interface, and prints a warning. `public/openscad/engine.json` records which
engine is installed, and the app footer shows it.

```sh
npm run setup -- --force                 # re-fetch everything
npm run setup:npm-engine                 # force the npm fallback engine
OPENSCAD_WASM_URL=https://... npm run setup -- --force
```

### Smoke test

`npm run test:render` renders every part in Node with the installed engine and
reports time, size and any OpenSCAD errors. Pass part ids to test a subset,
`--format=3mf` to test 3MF, `--timeout=<s>` per part, `--out=<dir>` to keep
the rendered files.

## Gridfinity adaptation

The Monokini parts in `models/` were written for openGrid (28 mm) with snap
grips. Here each one uses `Grid_Size = 42`, stubs out its grip modules, and wraps
its geometry in `gf_underware()` from `lib/gridfinity_underware.scad`, which adds
plain Gridfinity bin feet (no magnets) on the cells the channel covers. By
default there is one empty cell between feet (`Empty_Cells_Between_Feet`). The
feet are built up from the channel walls, stepping in at about 45 degrees, so they
print without support and leave the channel open for cables.

The web app renders these parts in two passes: the first exports the channel
walls as DXF (`GF_Walls_Only`), the second builds the feet from that file
(`GF_Walls_File`). Doing both in one run nests too deep for a browser worker's
stack and evaluates the part several times. Desktop OpenSCAD can still open the
files directly; it just does it in one (slower) pass.

The baseplate is Gridfinity Extended's (`combined/gridfinity_baseplate.scad`,
pinned in `scripts/setup.mjs`), screwed to the desk through its centre holes and
joined with its clip connectors.

## Adding or updating parts

Drop `.scad` files into `models/` and run `npm run setup`. Add a friendly name
in `LABELS` in `scripts/setup.mjs`. Files over 60 KB are flagged as slow and
don't auto-render.

The part picker shows a preview of each part from `public/thumbs/<id>.webp`.
These are committed; regenerate them after adding or changing a part with
`npm run thumbnails` (optionally followed by `-- <part-id> ... --force`). It
renders each part at its default settings in Node, then draws it with three.js
in headless Chromium, so it needs Playwright's Chromium installed. A part with
no image still appears in the picker, just without a preview.

## Deployment

`.github/workflows/pages.yml` builds the site on every push to `main` and
publishes `dist/` to GitHub Pages. Pull requests run the same build and a
render smoke test without deploying. One-time setup: in the repository's
**Settings → Pages**, set **Source** to **GitHub Actions**.

## Known issues (official OpenSCAD 2026.11-RC1 engine)

- **Engine stack size.** The RC1 WebAssembly build has a ~124 KB C stack.
  Deeply nested BOSL2 code (the mitre channel chains seven transforms)
  overflows it and corrupts memory. The worker and the smoke test move the
  stack into a 16 MB block from the engine's own allocator before running
  OpenSCAD; with that, all 17 parts render.
- **Browser stack size.** OpenSCAD + BOSL2 also recurse deeply on the
  browser's own (JS/WebAssembly) stack, and browsers give Web Workers much
  less of it than the page (Chrome: about a third). Most parts need close to
  a worker's limit, so on some machines a render fails with "Maximum call
  stack size exceeded". The app then re-runs that job on the page itself,
  which has more room but freezes the UI while it renders.
- **I channel, Hands on Katie texture** expects a `default.png` texture and
  OpenSCAD's experimental `surface()` function; without both it renders
  without the texture (OpenSCAD warns "Ignoring unknown function 'surface'").
- **Text labels** use the bundled Liberation fonts; the font names in the
  dropdown (Raleway, Noto, …) fall back to Liberation Sans.
- The parts are the **openGrid** Monokini profile (28 mm grid). Gridfinity
  constants are in `gridfinity_constants.scad` in the project but not yet used.

## Licences

- App code: MIT (see LICENSE). The OpenSCAD engine is not committed; `npm run setup`
  downloads it, and it stays under its own GPL-2.0 licence when you deploy it.
- Monokini parts: Pedro Leite, inspired by Underware 2.0 by Hands on Katie
  and BlackjackDuck. CC BY-NC-SA 4.0.
- BOSL2: BSD-2-Clause. Liberation fonts: SIL OFL 1.1.
- Baseplate: Gridfinity Extended by ostat, GPL-3.0. Not committed; `npm run setup`
  downloads it.
