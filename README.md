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

## Gridfinity parts

The channels are being rebuilt one by one as native Gridfinity parts in plain
OpenSCAD (no BOSL2), so they render in well under a second.

`models/I_channel.scad` is the straight channel. Its settings are the length in
Gridfinity units (42 mm), the height in Gridfinity height units (7 mm, measured
from the baseplate down) and the clip flare. The clips on top of the walls
follow the baseplate socket like the edge of a bin foot. There is a pair on the
first and last cell and on every other cell in between (one empty cell between
clips; an even length puts clips on the last two cells, and 1 or 2 units get a
pair on every cell). With a flare of 0.5 to 5 degrees, two vertical slits cut the wall under
each clip free and that piece leans out, so the clip springs against the socket
wall on its own.

`lib/gridfinity_underware.scad` (feet added to the old Monokini parts, rendered
in two passes by the web app) is kept for parts not yet rebuilt; no part in
`models/` uses it now.

The baseplate is Gridfinity Extended's (`combined/gridfinity_baseplate.scad`,
pinned in `scripts/setup.mjs`). Setup patches the copy it serves (the patch is
`scripts/baseplate_screws.scad`, under the baseplate's GPL-3.0):
`Intersection_Screws_Enabled` adds countersunk screw holes where four cells meet,
so no cell is used up by a screw. `Uw_Joint` cuts matching slots where tiles meet:
`"biscuit"` is a flat woodworking-style biscuit that slots into a pocket in the
side face of both tiles, `"peg"` is a printed round peg in matching holes, and
Gridfinity Extended's own butterfly key sits in its bottom indent.
`Uw_Joint_Only` with `Connector_Only` prints just the chosen biscuit or peg
(`Uw_Joint_Clearance` sets the fit). The planner's Tile joiner picks one.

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
- **Text labels** use the bundled Liberation fonts; the font names in the
  dropdown (Raleway, Noto, …) fall back to Liberation Sans.

## Licences

- App code: MIT (see LICENSE). The OpenSCAD engine is not committed; `npm run setup`
  downloads it, and it stays under its own GPL-2.0 licence when you deploy it.
- Rebuilt Gridfinity parts (`models/I_channel.scad`): MIT, written from scratch for
  this project, inspired by Underware 2.0 (Hands on Katie, BlackjackDuck) and
  Monokini (Pedro Leite, CC BY-NC-SA 4.0), whose code they don't use.
- BOSL2: BSD-2-Clause. Liberation fonts: SIL OFL 1.1.
- Baseplate: Gridfinity Extended by ostat, GPL-3.0. Not committed; `npm run setup`
  downloads it.
