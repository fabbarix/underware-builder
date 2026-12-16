import { CancelledError, Engine } from "./engine";
import { buildForm, definesFor, sameValue, type Value } from "./params";
import { PartPicker } from "./partPicker";
import { Planner, type EditorLink } from "./planner/planner";
import type { CatalogPart, ExportFormat, ScadParameter } from "./protocol";
import { Viewer } from "./viewer";
import { CUTOUT_KEYS, isClipCell } from "./planner/layout";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const formHost = $("form");
const statusEl = $("status");
const logEl = $("log");
const autoCb = $<HTMLInputElement>("auto");
const renderBtn = $<HTMLButtonElement>("render");
const stlBtn = $<HTMLButtonElement>("stl");
const mfBtn = $<HTMLButtonElement>("threemf");

const BASE = import.meta.env.BASE_URL;
const engine = new Engine();
const viewer = new Viewer($("viewer"));
const picker = new PartPicker($("part"), (p) => `${BASE}thumbs/${p.id}.webp`);

let parts: CatalogPart[] = [];
let part: CatalogPart | null = null;
let params: ScadParameter[] = [];
let values: Record<string, Value> = {};
let syncForm: () => void = () => {};
/** The form's parameters: as params, but a linked piece's shared settings default to the plan's value. */
let formParams: ScadParameter[] = [];
/** Set while the editor edits a piece placed on the desk plan. */
let link: EditorLink | null = null;
/** Last successful STL render, keyed by the defines that produced it. */
let lastStl: { key: string; data: ArrayBuffer } | null = null;
let renderTimer: number | undefined;
let renderSeq = 0;

function setStatus(text: string, kind: "busy" | "ok" | "error" = "ok") {
  statusEl.textContent = text;
  statusEl.className = `status ${kind}`;
}

function appendLog(line: string, stream: "out" | "err") {
  const span = document.createElement("span");
  if (stream === "err" && /ERROR|WARNING/.test(line)) span.className = "err";
  span.textContent = line + "\n";
  logEl.appendChild(span);
  while (logEl.childNodes.length > 2000) logEl.firstChild!.remove();
  logEl.scrollTop = logEl.scrollHeight;
}
engine.onLog = appendLog;
engine.onFatal = (msg) => setStatus(`OpenSCAD failed to load: ${msg}`, "error");
engine.onMainThreadFallback = () =>
  setStatus("This part needs more memory than the background worker has. Rendering on the page; it may freeze for a moment…", "busy");

const currentKey = () => (part ? `${part.file}|${definesFor(params, values).join("|")}` : "");

function updateButtons() {
  const ready = !!part && params.length > 0;
  renderBtn.disabled = !ready;
  stlBtn.disabled = !ready;
  mfBtn.disabled = !ready;
}

// ---------------------------------------------------------------- URL state
function readHash(): { part?: string; values: Record<string, Value> } {
  const h = new URLSearchParams(location.hash.slice(1));
  const vals: Record<string, Value> = {};
  for (const [k, v] of h) {
    if (k === "part") continue;
    try {
      vals[k] = JSON.parse(v);
    } catch {
      vals[k] = v;
    }
  }
  return { part: h.get("part") ?? undefined, values: vals };
}
function writeHash() {
  if (!part) return;
  const h = new URLSearchParams({ part: part.id });
  for (const p of params) {
    if (JSON.stringify(values[p.name]) !== JSON.stringify(p.initial)) h.set(p.name, JSON.stringify(values[p.name]));
  }
  lastWrittenHash = `#${h.toString()}`;
  history.replaceState(null, "", lastWrittenHash);
}

// ---------------------------------------------------------------- parts
async function loadCatalog() {
  const res = await fetch(`${BASE}models/catalog.json`);
  if (!res.ok) throw new Error("models/catalog.json missing. Run npm run setup.");
  parts = (await res.json()).parts;
  picker.setParts(parts);
}

async function selectPart(id: string, preset: Record<string, Value> = {}, linkTo: EditorLink | null = null) {
  const next = parts.find((p) => p.id === id) ?? parts[0];
  link = linkTo;
  renderLinkBanner();
  part = next;
  picker.setValue(next.id);
  params = [];
  lastStl = null;
  updateButtons();
  formHost.innerHTML = '<p class="muted">Reading parameters…</p>';
  setStatus(`Reading parameters of ${next.label}…`, "busy");
  try {
    const ps = await engine.params(next.file);
    if (part !== next) return; // user switched again
    // OpenSCAD leaves empty-vector parameters (the side cutouts, picked in the 3D view) out of its
    // parameter export, so add them back without a form field.
    const picked: ScadParameter[] = ps.some((p) => p.name === "Cutout_Width")
      ? CUTOUT_KEYS.filter((k) => !ps.some((p) => p.name === k)).map((name) => ({ name, group: "Side cutouts", type: "number", initial: [] }))
      : [];
    params = [...ps, ...picked];
    values = {};
    for (const p of params) values[p.name] = structuredClone(p.initial) as Value;
    for (const [k, v] of Object.entries(preset)) if (k in values) values[k] = v;
    const lk = link;
    formParams = params.filter((p) => ps.includes(p)).map((p) => lk && p.name in lk.shared
      ? { ...p, initial: structuredClone(lk.shared[p.name]), resetTitle: `Use the desk plan's shared value (${String(lk.shared[p.name])})` }
      : p);
    syncForm = buildForm(formHost, formParams, values, onParamChange);
    updateButtons();
    writeHash();
    viewer.resetFraming();
    applyColor();
    // Heavy textured parts take a while; don't render them until asked.
    if (autoCb.checked && !next.heavy) await render();
    else setStatus(next.heavy ? "This part is slow to render (up to a minute). Press Render when ready." : "Press Render to preview.");
  } catch (e) {
    if (e instanceof CancelledError) return;
    setStatus(String((e as Error).message), "error");
    formHost.innerHTML = '<p class="muted">Could not read parameters.</p>';
  }
}

// Side cutouts: clicking a side wall of the channel in the preview adds or removes one in that unit.
viewer.onPick = (pt) => {
  if (!part || !("Cutouts_Left" in values)) return;
  const L = Number(values.Length_Units ?? 1);
  const i = Math.round(pt.y / 42 + (L - 1) / 2);
  const W = Number(values.Width_Units ?? 1);
  if (Math.abs(pt.x) < W * 21 - 4 || i < 0 || i >= L) return setStatus("Click the outside or inside of a side wall to add a cutout.");
  const key = pt.x < 0 ? "Cutouts_Left" : "Cutouts_Right";
  const side = pt.x < 0 ? "left" : "right";
  if (isClipCell(i, L)) return setStatus(`Unit ${i + 1} holds a clip, so its walls stay solid. Pick a unit between clips.`, "error");
  const cur = Array.isArray(values[key]) ? (values[key] as number[]) : [];
  const on = !cur.includes(i);
  values[key] = on ? [...cur, i].sort((a, b) => a - b) : cur.filter((x) => x !== i);
  syncForm();
  writeHash();
  writeBack();
  setStatus(`${on ? "Added" : "Removed"} a cutout in the ${side} wall of unit ${i + 1}. Rendering…`, "busy");
  clearTimeout(renderTimer);
  void render();
};

// ---------------------------------------------------------------- piece on the desk plan
const linkBanner = document.createElement("div");
linkBanner.className = "link-banner";
linkBanner.hidden = true;
formHost.before(linkBanner);

function renderLinkBanner() {
  linkBanner.hidden = !link;
  linkBanner.replaceChildren();
  if (!link) return;
  const text = document.createElement("div");
  text.innerHTML = `<strong></strong><span>Changes apply to this piece on your desk plan. ↺ on a shared setting goes back to the plan's value.</span>`;
  text.querySelector("strong")!.textContent = `Editing ${link.label} on your desk plan`;
  const back = document.createElement("button");
  back.type = "button";
  back.className = "primary";
  back.textContent = "Back to desk planner";
  back.onclick = () => setMode("plan");
  linkBanner.append(text, back);
}

/** Write the editor's values to the linked piece: its own sizes always, shared settings only where they differ from
 *  the plan's, anything else where it differs from the model's default. */
function writeBack() {
  if (!link || !planner) return;
  const out: Record<string, Value> = {};
  for (const p of params) {
    const v = values[p.name];
    if (p.name in link.shared) {
      if (!sameValue(v, link.shared[p.name])) out[p.name] = v;
    } else if (link.keep.includes(p.name) || !sameValue(v, p.initial as Value)) out[p.name] = v;
  }
  if (!planner.setItemValues(link.itemId, out)) {
    link = null;
    renderLinkBanner();
  }
}

function applyColor() {
  const c = values["Global_Color"];
  if (typeof c === "string") viewer.setColor(c);
}

function onParamChange(name: string) {
  writeHash();
  writeBack();
  if (name === "Global_Color") applyColor();
  if (autoCb.checked && part && !part.heavy) {
    clearTimeout(renderTimer);
    renderTimer = window.setTimeout(() => void render(), 600);
  }
}

// ---------------------------------------------------------------- render/export
async function renderFormat(format: ExportFormat) {
  if (!part) throw new Error("No part selected");
  const defines = definesFor(params, values);
  appendLog(`\n> ${part.file} --export-format ${format} ${defines.map((d) => `-D ${d}`).join(" ")}`, "out");
  return engine.render(part.file, format, defines);
}

async function render(): Promise<boolean> {
  if (!part) return false;
  const seq = ++renderSeq;
  const key = currentKey();
  setStatus(`Rendering ${part.label}…`, "busy");
  try {
    const res = await renderFormat("binstl");
    if (seq !== renderSeq) return false;
    lastStl = { key, data: res.data };
    const size = viewer.showStl(res.data);
    setStatus(`Rendered in ${res.seconds.toFixed(1)} s · ${size.x.toFixed(1)} × ${size.y.toFixed(1)} × ${size.z.toFixed(1)} mm`);
    return true;
  } catch (e) {
    if (e instanceof CancelledError) return false;
    if (seq === renderSeq) setStatus((e as Error).message, "error");
    return false;
  }
}

function fileBase() {
  const changed = definesFor(params, values)
    .map((d) => d.replace(/[^A-Za-z0-9=.-]+/g, ""))
    .filter((d) => /Units|Height|Width|Length/.test(d))
    .map((d) => d.split("=")[1])
    .slice(0, 3);
  return ["underware", part!.id, ...changed].join("_");
}

function download(data: ArrayBuffer, name: string, mime: string) {
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function exportStl() {
  if (!part) return;
  if (!lastStl || lastStl.key !== currentKey()) {
    if (!(await render())) return;
  }
  download(lastStl!.data, `${fileBase()}.stl`, "model/stl");
}

async function export3mf() {
  if (!part) return;
  const seq = ++renderSeq;
  setStatus(`Building 3MF for ${part.label}…`, "busy");
  try {
    const res = await renderFormat("3mf");
    if (seq !== renderSeq) return;
    download(res.data, `${fileBase()}.3mf`, "model/3mf");
    setStatus(`3MF ready (${res.seconds.toFixed(1)} s)`);
  } catch (e) {
    if (e instanceof CancelledError) return;
    setStatus((e as Error).message, "error");
  }
}

// ---------------------------------------------------------------- wiring
picker.onChange = (id) => void selectPart(id);
renderBtn.onclick = () => void render();
stlBtn.onclick = () => void exportStl();
mfBtn.onclick = () => void export3mf();
$("frame").onclick = () => viewer.frame();
$("reset-all").onclick = () => {
  for (const p of params) values[p.name] = structuredClone((formParams.find((f) => f.name === p.name) ?? p).initial) as Value;
  syncForm();
  onParamChange("Global_Color");
};
$("share").onclick = async () => {
  writeHash();
  try {
    await navigator.clipboard.writeText(location.href);
    setStatus("Link copied.");
  } catch {
    setStatus("Copy the address bar to share these settings.");
  }
};

// ---------------------------------------------------------------- modes
type Mode = "plan" | "part";
let mode: Mode | null = null;
let planner: Planner | null = null;
let editorStarted = false;

function setMode(next: Mode) {
  mode = next;
  $("planner").hidden = next !== "plan";
  $("editor").hidden = next !== "part";
  document.body.dataset.mode = next;
  $("tab-plan").setAttribute("aria-selected", String(next === "plan"));
  $("tab-part").setAttribute("aria-selected", String(next === "part"));
  if (next === "plan") {
    planner ??= new Planner($("planner"), {
      // Its own OpenSCAD worker: the parts list previews and 3D view render in the background and
      // must not cancel (or be cancelled by) the part editor's jobs.
      engine: new Engine(),
      parts,
      thumb: (p) => `${BASE}thumbs/${p.id}.webp`,
      openInEditor: (id, vals, lk) => {
        editorStarted = true;
        setMode("part");
        void selectPart(id, vals, lk ?? null);
      },
    });
    if (part) history.replaceState(null, "", location.pathname + location.search);
  } else {
    if (!editorStarted) {
      editorStarted = true;
      const h = readHash();
      if (!part) void selectPart(h.part ?? "I_channel", h.values);
    } else writeHash();
  }
}
$("tab-plan").onclick = () => setMode("plan");
$("tab-part").onclick = () => setMode("part");

// Follow links that change the part or settings in the hash (e.g. a pasted share link).
let lastWrittenHash = "";
window.addEventListener("hashchange", () => {
  if (location.hash === lastWrittenHash || location.hash.startsWith("#plan=")) return;
  const h = readHash();
  if (!h.part) return;
  if (mode !== "part") {
    editorStarted = true;
    setMode("part");
  }
  void selectPart(h.part ?? part?.id ?? "I_channel", h.values);
});

(async () => {
  fetch(`${BASE}openscad/engine.json`)
    .then((r) => r.json())
    .then((m) => ($("engine-label").textContent = `Engine: ${m.source === "official" ? "OpenSCAD " : ""}${m.label}`))
    .catch(() => {});
  try {
    await loadCatalog();
    const h = readHash();
    if (h.part) setMode("part");
    else setMode("plan");
  } catch (e) {
    setStatus((e as Error).message, "error");
  }
})();
