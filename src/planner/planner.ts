// Desk planner: set the desk size, draw blockings (legs, crossbars), paint the
// Gridfinity cells that get baseplates, then drop channels onto them.
import { FIELD_HINTS, hidePopovers, infoButton } from "../illustrations";
import { deflateSync, inflateSync, strFromU8, strToU8, zipSync } from "fflate";
import type { Engine } from "../engine";
import { PieceCache, showPiece, showPlates, type PieceRef } from "./pieces";
import { Desk3D } from "./view3d";
import { packPlates, plate3mf, stlTo3mf } from "./plates";
import type { Value } from "../params";
import type { CatalogPart } from "../protocol";
import {
  BED_PRESETS, CHANNEL_SETTINGS, JOINER_LABELS, KINDS, PITCH, PLATE_SETTINGS, bomOf, joinerOf, jointsOf, screwsOf, seamsOf, cellBlocked, cellKey, checkLayout, defaultValues, globalsOf, gridOf, isClipCell, itemCells, itemPieces, itemWidth, maxRun, newLayout, toPlan,
  parseLayout, placeable, tilesOf, uid, type Block, type BomLine, type Item, type Layout, type Setting,
} from "./layout";

type Tool = "select" | "paint" | "erase" | "block" | "place";
const SVGNS = "http://www.w3.org/2000/svg";
const STORE = "underware-desk-plan";

const PALETTE_COLORS = ["#5b4bc4", "#1f8a70", "#c2571a", "#2a6fb0", "#a3336d", "#6b7d1a", "#8a5a12", "#3b7f8f"];

/** A placed piece opened in the part editor: its edits are written back to it. */
export interface EditorLink { itemId: string; label: string; shared: Record<string, Value>; keep: string[] }

export interface PlannerDeps {
  engine: Engine;
  parts: CatalogPart[];
  thumb: (p: CatalogPart) => string;
  openInEditor: (partId: string, values: Record<string, Value>, link?: EditorLink) => void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), props) as HTMLElementTagNameMap[K];
  e.append(...kids);
  return e;
};

const cardHead = (title: string, step?: string) =>
  el("h3", { className: "card-head" }, ...(step ? [el("span", { className: "step" }, step)] : []), el("span", {}, title));
const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) => {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};

export class Planner {
  private layout: Layout;
  private tool: Tool = "paint";
  private selected: { kind: "item" | "block"; id: string } | null = null;
  private placing: Item | null = null;
  private labels: Record<string, string> = {};
  private files: Record<string, string> = {};
  private color: Record<string, string> = {};
  private params: Record<string, string[] | undefined> = {};
  private undoStack: string[] = [];

  private side: HTMLElement;
  private stage: HTMLElement;
  private svgEl: SVGSVGElement;
  private layers: Record<"desk" | "cells" | "blocks" | "items" | "marks" | "ghost", SVGGElement>;
  private cache: PieceCache;
  private view3d: Desk3D | null = null;
  private host3d!: HTMLElement;
  private mode: "plan" | "3d" = "plan";
  private legend!: HTMLElement;
  private view = { x: 0, y: 0, scale: 1 };
  private drag: null | { mode: "paint" | "erase" | "block" | "move" | "pan" | "stretch"; x0: number; y0: number; id?: string; dc?: number; dr?: number; sx?: number; sy?: number; snapshot?: string;
    /** stretch: which end is pulled and the item's start cell and length when the drag began */
    end?: "start" | "end"; c0?: number; r0?: number; len0?: number } = null;
  private statusEl: HTMLElement;
  private sections: Record<string, HTMLElement> = {};

  constructor(private host: HTMLElement, private deps: PlannerDeps) {
    for (const [i, p] of deps.parts.entries()) {
      this.labels[p.id] = p.label;
      this.files[p.id] = p.file;
      this.color[p.id] = PALETTE_COLORS[i % PALETTE_COLORS.length];
      this.params[p.id] = p.params;
    }
    this.layout = this.load();
    // Drop parts that no longer exist (e.g. removed from the catalog since the plan was saved).
    this.layout.items = this.layout.items.filter((it) => it.part in this.files);

    this.side = el("aside", { className: "planner-side" });
    this.stage = el("section", { className: "planner-stage" });
    this.svgEl = svg("svg", { class: "planner-svg" });
    this.layers = {
      desk: svg("g"), cells: svg("g"), blocks: svg("g"), items: svg("g"), marks: svg("g", { "pointer-events": "none", class: "marks" }), ghost: svg("g", { "pointer-events": "none" }),
    };
    this.svgEl.append(this.layers.desk, this.layers.cells, this.layers.blocks, this.layers.items, this.layers.marks, this.layers.ghost);
    this.cache = new PieceCache(deps.engine);
    this.statusEl = el("div", { className: "status planner-status" });
    this.statusEl.hidden = true;
    const hint = el("div", { className: "planner-hint" });
    hint.innerHTML = "Drag to paint · <kbd>R</kbd> rotate · <kbd>Del</kbd> delete · <kbd>Ctrl Z</kbd> undo · scroll to zoom · drag with right button to pan";
    // Plan / 3D switch and the 3D view
    this.host3d = el("div", { className: "planner-3d" });
    this.host3d.hidden = true;
    const modeBtn = (m: "plan" | "3d", label: string) => {
      const b = el("button", { type: "button", className: `seg${m === "plan" ? " on" : ""}` }, label);
      b.dataset.mode = m;
      b.onclick = () => this.setMode(m);
      return b;
    };
    const switcher = el("div", { className: "view-switch", role: "group", "aria-label": "View" }, modeBtn("plan", "Plan"), modeBtn("3d", "3D"));
    this.legend = el("div", { className: "planner-legend" });
    const hint3d = el("div", { className: "planner-hint hint-3d" }, "Click a channel's side wall between clips to add or remove a cutout · drag to orbit · scroll to zoom");
    this.stage.append(this.svgEl, this.host3d, switcher, this.statusEl, this.legend, hint, hint3d);
    host.replaceChildren(this.side, this.stage);

    this.buildSide();
    this.syncBedSelect();
    this.bindStage();
    new ResizeObserver(() => this.fit()).observe(this.stage);
    this.render();
  }

  // ------------------------------------------------------------ persistence
  private load(): Layout {
    const h = new URLSearchParams(location.hash.slice(1)).get("plan");
    if (h) {
      try {
        return parseLayout(JSON.parse(strFromU8(inflateSync(b64urlDecode(h)))));
      } catch { /* fall through */ }
    }
    try {
      const s = localStorage.getItem(STORE);
      if (s) return parseLayout(JSON.parse(s));
    } catch { /* ignore */ }
    return newLayout();
  }
  private save() {
    try {
      localStorage.setItem(STORE, JSON.stringify(this.layout));
    } catch { /* storage full or blocked */ }
  }
  private commit() {
    this.save();
    this.render();
  }
  private checkpoint() {
    this.undoStack.push(JSON.stringify(this.layout));
    if (this.undoStack.length > 100) this.undoStack.shift();
  }
  private undo() {
    const s = this.undoStack.pop();
    if (!s) return;
    this.layout = JSON.parse(s);
    this.selected = null;
    this.syncDeskInputs();
    this.commit();
  }
  shareLink() {
    const data = b64urlEncode(deflateSync(strToU8(JSON.stringify(this.layout)), { level: 9 }));
    return `${location.href.split("#")[0]}#plan=${data}`;
  }

  // ------------------------------------------------------------ sidebar
  private deskInputs: Record<string, HTMLInputElement> = {};
  private syncDeskInputs() {
    this.syncBedSelect();
    this.renderSettings();
    const l = this.layout;
    const v: Record<string, number> = { dw: l.desk.w, dd: l.desk.d, bw: l.bed.w, bd: l.bed.d };
    for (const [k, inp] of Object.entries(this.deskInputs)) inp.value = String(v[k]);
  }

  private buildSide() {
    const num = (key: string, label: string, get: () => number, set: (v: number) => void, min: number) => {
      const inp = el("input", { type: "number", min: String(min), step: "1", value: String(get()) });
      inp.onchange = () => {
        const v = Math.max(min, Number(inp.value) || min);
        this.checkpoint();
        set(v);
        inp.value = String(v);
        this.commit();
        this.fit();
      };
      this.deskInputs[key] = inp;
      return el("label", { className: "pfield" }, el("span", {}, label), inp, el("span", { className: "unit" }, "mm"));
    };
    const l = () => this.layout;

    const desk = el("section", { className: "psec" },
      cardHead("Desk", "1"),
      el("div", { className: "prow" },
        num("dw", "Width", () => l().desk.w, (v) => (l().desk.w = v), PITCH),
        num("dd", "Depth", () => l().desk.d, (v) => (l().desk.d = v), PITCH)),
      el("p", { className: "help" }, "Drawn as seen from below the desk. The grid is 42 mm Gridfinity, centred on the desk."),
    );

    const toolBtn = (t: Tool, label: string, title: string) => {
      const b = el("button", { type: "button", className: "tool", title }, label);
      b.dataset.tool = t;
      b.onclick = () => this.setTool(t);
      return b;
    };
    const blocks = el("section", { className: "psec" },
      cardHead("Blockings", "2"),
      el("div", { className: "prow" }, toolBtn("block", "Draw blocking", "Drag a rectangle for a leg, crossbar or drawer")),
      el("p", { className: "help" }, "Legs, crossbars, drawers: anything a plate can't go on. Select one to type its exact size."),
    );
    this.sections.blockEdit = el("div");
    blocks.append(this.sections.blockEdit);

    const fillBtn = el("button", { type: "button", title: "Paint every free cell" }, "Fill free");
    fillBtn.onclick = () => {
      this.checkpoint();
      const g = gridOf(this.layout);
      const cells: string[] = [];
      for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) if (!cellBlocked(this.layout, g, c, r)) cells.push(cellKey(c, r));
      this.layout.cells = cells;
      this.commit();
    };
    const clearBtn = el("button", { type: "button" }, "Clear");
    clearBtn.onclick = () => {
      this.checkpoint();
      this.layout.cells = [];
      this.commit();
    };
    const paint = el("section", { className: "psec" },
      cardHead("Baseplate", "3"),
      el("div", { className: "prow" }, toolBtn("paint", "Paint", "Drag over cells to add baseplate"), toolBtn("erase", "Erase", "Drag over cells to remove baseplate"), fillBtn, clearBtn),
      this.bedPicker(),
      el("div", { className: "prow" },
        num("bw", "Bed X", () => l().bed.w, (v) => (l().bed.w = v), PITCH),
        num("bd", "Bed Y", () => l().bed.d, (v) => (l().bed.d = v), PITCH)),
      el("p", { className: "help" }, "Painted cells are split into tiles that fit your print bed (at most 7 × 7 cells each), joined with clips and screwed to the desk."),
    );

    const pal = el("div", { className: "palette" });
    for (const p of this.deps.parts) {
      if (!placeable(p.id)) continue;
      const b = el("button", { type: "button", className: "pal", title: `Place ${p.label}`, draggable: true },
        el("span", { className: "pal-thumb" }, el("img", { src: this.deps.thumb(p), alt: "", loading: "lazy" })),
        el("span", {}, p.label));
      b.style.setProperty("--c", this.color[p.id]);
      b.onclick = () => this.startPlacing(p.id);
      b.ondragstart = (e) => {
        e.dataTransfer?.setData("text/x-part", p.id);
        this.startPlacing(p.id);
      };
      pal.append(b);
    }
    const parts = el("section", { className: "psec" },
      cardHead("Channels", "4"),
      el("div", { className: "prow" }, toolBtn("select", "Select / move", "Select, move and rotate parts")),
      pal,
    );
    this.sections.itemEdit = el("div");
    parts.append(this.sections.itemEdit);

    this.sections.bom = el("div");
    this.sections.problems = el("div");
    const exportBtn = el("button", { type: "button", className: "primary" }, "Download all (.zip)");
    exportBtn.onclick = () => void this.exportZip(exportBtn);
    const viewBtn = el("button", { type: "button", title: "See how the pieces are laid out on each print plate" }, "View plates");
    viewBtn.onclick = () => void this.viewPlates(viewBtn);
    const packSel = el("select", { className: "pack-select" },
      el("option", { value: "parts" }, "One file per part"),
      el("option", { value: "plates" }, "Full print plates for my bed"));
    packSel.value = localStorage.getItem(PACK_KEY) === "plates" ? "plates" : "parts";
    const fmtSel = el("select", { className: "fmt-select" }, el("option", { value: "stl" }, "STL"), el("option", { value: "3mf" }, "3MF"));
    fmtSel.value = localStorage.getItem(FMT_KEY) === "3mf" ? "3mf" : "stl";
    const syncExport = () => {
      viewBtn.disabled = packSel.value !== "plates";
      viewBtn.title = viewBtn.disabled ? "Pick Full print plates to see them" : "See how the pieces are laid out on each print plate";
    };
    packSel.onchange = () => {
      localStorage.setItem(PACK_KEY, packSel.value);
      syncExport();
    };
    fmtSel.onchange = () => localStorage.setItem(FMT_KEY, fmtSel.value);
    syncExport();
    this.packSel = packSel;
    this.fmtSel = fmtSel;
    const packField = el("div", { className: "prow two" },
      el("label", { className: "pfield" }, el("span", {}, "Files in the zip"), packSel),
      el("label", { className: "pfield" }, el("span", {}, "Format"), fmtSel));
    const packHelp = el("p", { className: "help" }, "Full plates fill the printer bed set above with as many pieces as fit, all copies included. 3MF keeps each piece a separate object in the slicer.");
    const saveBtn = el("button", { type: "button" }, "Save plan");
    saveBtn.onclick = () => download(strToU8(JSON.stringify(this.layout, null, 2)), "desk-plan.json", "application/json");
    const openInp = el("input", { type: "file", accept: ".json,application/json" });
    openInp.hidden = true;
    openInp.onchange = async () => {
      const f = openInp.files?.[0];
      if (!f) return;
      try {
        const next = parseLayout(JSON.parse(await f.text()));
        this.checkpoint();
        this.layout = next;
        this.selected = null;
        this.syncDeskInputs();
        this.commit();
        this.fit();
      } catch (e) {
        this.flash((e as Error).message, "error");
      }
      openInp.value = "";
    };
    const openBtn = el("button", { type: "button" }, "Open plan…");
    openBtn.onclick = () => openInp.click();
    const linkBtn = el("button", { type: "button" }, "Copy link");
    linkBtn.onclick = async () => {
      const url = this.shareLink();
      try {
        await navigator.clipboard.writeText(url);
        this.flash("Link to this plan copied.");
      } catch {
        history.replaceState(null, "", url);
        this.flash("Copy the address bar to share this plan.");
      }
    };
    const newBtn = el("button", { type: "button", className: "link" }, "Start over");
    newBtn.onclick = () => {
      this.checkpoint();
      this.layout = newLayout();
      this.selected = null;
      this.syncDeskInputs();
      this.commit();
      this.fit();
    };
    const out = el("section", { className: "psec" },
      cardHead("Parts list", "5"),
      this.sections.problems, this.sections.bom,
      packField, packHelp,
      el("div", { className: "prow wrap" }, exportBtn, viewBtn),
      el("div", { className: "prow wrap" }, saveBtn, openBtn, linkBtn, newBtn, openInp),
    );
    this.sections.settings = el("div", { className: "psettings" });
    const settings = el("section", { className: "psec" },
      cardHead("Shared settings"),
      el("p", { className: "help" }, "Applied to every part in the plan. A part's own size settings still win."),
      this.sections.settings);
    this.side.append(desk, blocks, paint, parts, settings, out);
    this.renderSettings();
  }

  private packSel!: HTMLSelectElement;
  private fmtSel!: HTMLSelectElement;
  private bedSelect!: HTMLSelectElement;
  private bedPicker() {
    const sel = el("select", { className: "bed-select" });
    sel.append(el("option", { value: "" }, "Custom size"));
    for (const [i, b] of BED_PRESETS.entries()) sel.append(el("option", { value: String(i) }, `${b.label} (${b.w} × ${b.d})`));
    sel.onchange = () => {
      const b = BED_PRESETS[Number(sel.value)];
      if (!sel.value || !b) return;
      this.checkpoint();
      this.layout.bed = { w: b.w, d: b.d };
      this.syncDeskInputs();
      this.commit();
    };
    this.bedSelect = sel;
    return el("label", { className: "pfield" }, el("span", {}, "Printer"), sel);
  }
  private syncBedSelect() {
    if (!this.bedSelect) return;
    const { w, d } = this.layout.bed;
    // Several printers share a bed size: keep the one the person picked when it still matches.
    const cur = BED_PRESETS[Number(this.bedSelect.value)];
    const i = this.bedSelect.value && cur?.w === w && cur.d === d ? Number(this.bedSelect.value) : BED_PRESETS.findIndex((b) => b.w === w && b.d === d);
    this.bedSelect.value = i < 0 ? "" : String(i);
  }

  private renderSettings() {
    const host = this.sections.settings;
    hidePopovers();
    host.replaceChildren();
    const g = (this.layout.globals ??= { channel: {}, plate: {} });
    const field = (s: Setting, store: Record<string, Value>) => {
      const cur = store[s.name] ?? s.initial;
      const set = (v: Value) => {
        this.checkpoint();
        if (JSON.stringify(v) === JSON.stringify(s.initial)) delete store[s.name];
        else store[s.name] = v;
        this.commit();
        if (s.name === "Joiner") this.renderSettings();
      };
      let input: HTMLElement;
      if (typeof s.initial === "boolean") {
        const cb = el("input", { type: "checkbox", checked: Boolean(cur) });
        cb.onchange = () => set(cb.checked);
        return el("label", { className: "pfield check" }, cb, el("span", {}, s.label));
      } else if (s.choices) {
        const sel = el("select");
        for (const [i, [v, label]] of s.choices.entries()) sel.append(el("option", { value: String(i), selected: v === cur }, label));
        sel.onchange = () => set(s.choices![Number(sel.value)][0]);
        input = sel;
      } else if (s.options) {
        const sel = el("select");
        for (const o of s.options) sel.append(el("option", { value: o, selected: o === cur }, o));
        sel.onchange = () => set(sel.value);
        input = sel;
      } else if (typeof s.initial === "number") {
        const inp = el("input", { type: "number", value: String(cur), min: String(s.min ?? ""), max: String(s.max ?? ""), step: String(s.step ?? "any") });
        inp.onchange = () => set(Number(inp.value));
        input = inp;
      } else {
        const inp = el("input", { type: "text", value: String(cur) });
        inp.onchange = () => set(inp.value);
        input = inp;
      }
      const draw = FIELD_HINTS[s.name]?.draw;
      const head = el("span", { className: "pfield-head" }, el("span", {}, s.label));
      if (s.help) head.append(infoButton(s.help));
      const f = el("div", { className: "pfield" }, head);
      if (draw) {
        const fig = el("figure", { className: "figure" }, draw(cur));
        input.addEventListener("change", () => fig.replaceChildren(draw(g.channel[s.name] ?? s.initial)));
        f.append(fig);
      }
      f.append(input);
      return f;
    };
    host.append(el("h4", {}, "Channels"));
    for (const s of CHANNEL_SETTINGS) host.append(field(s, g.channel));
    host.append(el("h4", {}, "Baseplate"));
    const joiner = joinerOf(this.layout);
    for (const s of PLATE_SETTINGS) {
      if (s.when && !s.when.includes(joiner)) continue;
      const cur = s.name === "Joiner" ? { ...g.plate, Joiner: joiner } : g.plate;
      host.append(field(s, s.name === "Joiner" ? new Proxy(cur, { set: (_t, k, v) => { g.plate[k as string] = v; delete g.plate.Connector_Clip_Enabled; return true; }, deleteProperty: (_t, k) => { delete g.plate[k as string]; delete g.plate.Connector_Clip_Enabled; return true; } }) : cur));
    }
  }

  private setTool(t: Tool) {
    this.tool = t;
    if (t !== "place") {
      this.placing = null;
      this.layers.ghost.replaceChildren();
    }
    for (const b of this.side.querySelectorAll<HTMLButtonElement>("button.tool")) b.classList.toggle("on", b.dataset.tool === t);
    this.svgEl.dataset.tool = t;
  }

  private startPlacing(partId: string) {
    this.placing = { id: uid(), part: partId, c: 0, r: 0, rot: 0, values: defaultValues(partId) };
    this.setTool("place");
    this.selected = null;
    this.renderSide();
  }

  private renderItemEdit() {
    const host = this.sections.itemEdit;
    host.replaceChildren();
    const it = this.selected?.kind === "item" ? this.layout.items.find((i) => i.id === this.selected!.id) : undefined;
    if (!it) return;
    const kind = KINDS[it.part];
    const box = el("div", { className: "pedit" }, el("strong", {}, this.labels[it.part] ?? it.part));
    for (const [name, label] of kind.params) {
      const min = name === kind.stretch ? kind.minLen ?? 1 : 1;
      const inp = el("input", { type: "number", step: "1", min: String(min), value: String(it.values[name] ?? 1) });
      inp.onchange = () => {
        this.checkpoint();
        it.values[name] = Math.max(min, Math.round(Number(inp.value)) || min);
        this.commit();
      };
      box.append(el("label", { className: "pfield" }, el("span", {}, label), inp));
    }
    for (const c of kind.choices ?? []) {
      const sel = el("select", {}, ...c.options.map(([v, t]) => el("option", { value: v, selected: (it.values[c.name] ?? c.initial) === v }, t)));
      sel.onchange = () => {
        this.checkpoint();
        it.values[c.name] = sel.value;
        this.commit();
      };
      box.append(el("label", { className: "pfield" }, el("span", {}, c.label), sel));
    }
    if (kind.stretch && kind.split === false) {
      box.append(el("p", { className: "help" }, `Drag the handles at either end to make it longer or shorter (${kind.minLen ?? 1} to ${maxRun(this.layout)} cells, it prints in one piece).`));
    } else if (kind.stretch) {
      const pcs = itemPieces(it, this.layout);
      box.append(el("p", { className: "help" }, pcs.length > 1
        ? `Longer than your print bed allows (${maxRun(this.layout)} cells), so it prints as ${pcs.length} pieces: ${pcs.map((x) => x.len).join(" + ")} cells.`
        : "Drag the handles at either end to make it longer or shorter."));
    }
    const rot = el("button", { type: "button" }, "Rotate (R)");
    rot.onclick = () => this.rotateSelected();
    const del = el("button", { type: "button" }, "Delete");
    del.onclick = () => this.deleteSelected();
    const edit = el("button", { type: "button", title: "Open this part in the part editor to change its other settings" }, "Customize…");
    edit.onclick = () => this.customize(it);
    box.append(el("div", { className: "prow wrap" }, rot, del, edit));
    host.append(box);
  }

  private renderBlockEdit() {
    const host = this.sections.blockEdit;
    host.replaceChildren();
    const b = this.selected?.kind === "block" ? this.layout.blocks.find((x) => x.id === this.selected!.id) : undefined;
    if (!b) return;
    const box = el("div", { className: "pedit" });
    const label = el("input", { type: "text", value: b.label });
    label.onchange = () => {
      this.checkpoint();
      b.label = label.value;
      this.commit();
    };
    box.append(el("label", { className: "pfield" }, el("span", {}, "Name"), label));
    const row = el("div", { className: "prow wrap" });
    for (const k of ["x", "y", "w", "h"] as const) {
      const inp = el("input", { type: "number", step: "1", value: String(Math.round(b[k])) });
      inp.onchange = () => {
        this.checkpoint();
        b[k] = Math.max(k === "w" || k === "h" ? 1 : -1e6, Number(inp.value) || 0);
        this.commit();
      };
      row.append(el("label", { className: "pfield small" }, el("span", {}, { x: "X", y: "Y", w: "Width", h: "Depth" }[k]), inp));
    }
    const del = el("button", { type: "button" }, "Delete");
    del.onclick = () => this.deleteSelected();
    box.append(row, el("div", { className: "prow" }, del));
    host.append(box);
  }

  private renderBom() {
    const { lines, screws } = bomOf(this.layout, this.files, this.labels, this.params);
    const host = this.sections.bom;
    host.replaceChildren();
    if (!lines.length) {
      host.append(el("p", { className: "help" }, "Paint some cells and place channels to see what to print."));
      return;
    }
    const list = el("ul", { className: "bom-list" });
    for (const line of lines) {
      const printable = !!line.file;
      const ref: PieceRef = { file: line.file, defines: line.defines };
      const img = el("img", { alt: "", className: "bom-img" });
      const thumb = el("span", { className: "bom-thumb loading" }, img);
      if (printable)
        this.cache.thumb(ref).then((url) => { img.src = url; thumb.classList.remove("loading"); }).catch(() => thumb.classList.replace("loading", "failed"));
      else {
        thumb.classList.replace("loading", "none");
        thumb.append(svg("svg", { viewBox: "-6 -6 12 12", class: "legend-icon joiner peg" }));
        (thumb.lastChild as SVGSVGElement).append(svg("circle", { cx: 0, cy: 0, r: 3 }));
      }
      const qty = line.printOne ? `print ${line.qty}` : `${line.qty}×`;
      const body = el("span", { className: "bom-text" }, el("span", { className: "bom-label" }, line.label), el("span", { className: "bom-qty" }, qty));
      const row = printable
        ? el("button", { type: "button", className: "bom-row", title: "Show in 3D" }, thumb, body)
        : el("div", { className: "bom-row static" }, thumb, body);
      if (printable) (row as HTMLButtonElement).onclick = () => void showPiece(this.cache, ref, line.label, qty);
      list.append(el("li", {}, row));
    }
    const cells = this.layout.cells.length;
    host.append(list, el("p", { className: "help" }, `${cells} cells (${((cells * PITCH * PITCH) / 1e6).toFixed(2)} m²), ${screws} screws to fix the plates. Click a piece to see it in 3D.`));
  }

  private renderProblems() {
    const { problems } = checkLayout(this.layout, this.labels);
    const host = this.sections.problems;
    host.replaceChildren();
    if (!problems.length) return;
    const ul = el("ul", { className: "problems" });
    for (const p of problems) {
      const li = el("li", {}, p.text);
      if (p.itemId) li.onclick = () => this.select({ kind: "item", id: p.itemId! });
      ul.append(li);
    }
    host.append(ul);
  }

  private renderSide() {
    this.renderItemEdit();
    this.renderBlockEdit();
    this.renderBom();
    this.renderProblems();
  }

  private select(s: Planner["selected"]) {
    this.selected = s;
    this.render();
  }

  private rotateSelected() {
    if (this.placing) {
      this.placing.rot = ((this.placing.rot + 1) % 4) as Item["rot"];
      this.renderGhost();
      return;
    }
    const it = this.selected?.kind === "item" && this.layout.items.find((i) => i.id === this.selected!.id);
    if (!it) return;
    this.checkpoint();
    it.rot = ((it.rot + 1) % 4) as Item["rot"];
    this.commit();
  }
  private deleteSelected() {
    if (!this.selected) return;
    this.checkpoint();
    const id = this.selected.id;
    if (this.selected.kind === "item") this.layout.items = this.layout.items.filter((i) => i.id !== id);
    else this.layout.blocks = this.layout.blocks.filter((b) => b.id !== id);
    this.selected = null;
    this.commit();
  }

  // ------------------------------------------------------------ stage
  private fit() {
    const r = this.stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const pad = 40;
    const { w, d } = this.layout.desk;
    const scale = Math.min((r.width - pad * 2) / w, (r.height - pad * 2) / d);
    this.view = { scale, x: (r.width - w * scale) / 2, y: (r.height - d * scale) / 2 };
    this.applyView();
  }
  private applyView() {
    const { x, y, scale } = this.view;
    const t = `translate(${x} ${y}) scale(${scale})`;
    for (const g of Object.values(this.layers)) g.setAttribute("transform", t);
    // Keep labels the same size on screen at any zoom.
    this.svgEl.style.setProperty("--u", String(1 / scale));
  }
  private toMm(e: { clientX: number; clientY: number }) {
    const r = this.svgEl.getBoundingClientRect();
    return { x: (e.clientX - r.left - this.view.x) / this.view.scale, y: (e.clientY - r.top - this.view.y) / this.view.scale };
  }
  private toCell(p: { x: number; y: number }) {
    const g = gridOf(this.layout);
    return { c: Math.floor((p.x - g.ox) / PITCH), r: Math.floor((p.y - g.oy) / PITCH) };
  }

  private bindStage() {
    const s = this.svgEl;
    s.addEventListener("contextmenu", (e) => e.preventDefault());
    s.addEventListener("wheel", (e) => {
      e.preventDefault();
      const r = s.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      const k = Math.exp(-e.deltaY * 0.0015);
      const scale = Math.min(20, Math.max(0.05, this.view.scale * k));
      const f = scale / this.view.scale;
      this.view = { scale, x: mx - (mx - this.view.x) * f, y: my - (my - this.view.y) * f };
      this.applyView();
    }, { passive: false });

    s.addEventListener("pointerdown", (e) => {
      const p = this.toMm(e);
      if (e.button === 1 || e.button === 2) {
        this.drag = { mode: "pan", x0: e.clientX, y0: e.clientY, sx: this.view.x, sy: this.view.y };
        s.setPointerCapture(e.pointerId);
        return;
      }
      if (e.button !== 0) return;
      const handle = (e.target as Element).closest<SVGElement>("[data-handle]");
      if (handle && this.tool !== "place") {
        const it = this.layout.items.find((i) => i.id === handle.dataset.item)!;
        const s = KINDS[it.part].stretch!;
        this.drag = { mode: "stretch", x0: p.x, y0: p.y, id: it.id, end: handle.dataset.handle as "start" | "end", c0: it.c, r0: it.r, len0: Number(it.values[s] ?? 1), snapshot: JSON.stringify(this.layout) };
        this.svgEl.setPointerCapture(e.pointerId);
        return;
      }
      const target = (e.target as Element).closest<SVGElement>("[data-item],[data-block]");
      if (this.tool === "place" && this.placing) {
        const { c, r } = this.toCell(p);
        this.checkpoint();
        const it = { ...this.placing, id: uid(), c, r, values: { ...this.placing.values } };
        this.layout.items.push(it);
        if (!e.shiftKey) {
          this.setTool("select");
          this.selected = { kind: "item", id: it.id };
        }
        this.commit();
        return;
      }
      if (this.tool === "select" || (target && this.tool !== "paint" && this.tool !== "erase")) {
        if (target?.dataset.item) {
          const it = this.layout.items.find((i) => i.id === target.dataset.item)!;
          const { c, r } = this.toCell(p);
          this.selected = { kind: "item", id: it.id };
          this.drag = { mode: "move", x0: p.x, y0: p.y, id: it.id, dc: c - it.c, dr: r - it.r, snapshot: JSON.stringify(this.layout) };
        } else if (target?.dataset.block) {
          const b = this.layout.blocks.find((x) => x.id === target.dataset.block)!;
          this.selected = { kind: "block", id: b.id };
          this.drag = { mode: "move", x0: p.x, y0: p.y, id: b.id, sx: b.x, sy: b.y, snapshot: JSON.stringify(this.layout) };
        } else {
          this.selected = null;
          this.drag = { mode: "pan", x0: e.clientX, y0: e.clientY, sx: this.view.x, sy: this.view.y };
        }
        s.setPointerCapture(e.pointerId);
        this.render();
        return;
      }
      if (this.tool === "paint" || this.tool === "erase") {
        this.checkpoint();
        this.drag = { mode: this.tool, x0: p.x, y0: p.y };
        this.paintAt(p, this.tool === "paint");
        s.setPointerCapture(e.pointerId);
        return;
      }
      if (this.tool === "block") {
        this.drag = { mode: "block", x0: snap(p.x), y0: snap(p.y) };
        s.setPointerCapture(e.pointerId);
      }
    });

    s.addEventListener("pointermove", (e) => {
      const p = this.toMm(e);
      if (this.tool === "place" && this.placing) {
        const { c, r } = this.toCell(p);
        if (c !== this.placing.c || r !== this.placing.r) {
          this.placing.c = c;
          this.placing.r = r;
          this.renderGhost();
        }
      }
      const d = this.drag;
      if (!d) return;
      if (d.mode === "pan") {
        this.view.x = d.sx! + (e.clientX - d.x0);
        this.view.y = d.sy! + (e.clientY - d.y0);
        this.applyView();
      } else if (d.mode === "paint" || d.mode === "erase") {
        this.paintAt(p, d.mode === "paint");
      } else if (d.mode === "block") {
        this.renderGhostRect(d.x0, d.y0, snap(p.x), snap(p.y));
      } else if (d.mode === "stretch") {
        this.stretchTo(d, p);
      } else if (d.mode === "move") {
        const it = this.layout.items.find((i) => i.id === d.id);
        if (it) {
          const { c, r } = this.toCell(p);
          if (it.c !== c - d.dc! || it.r !== r - d.dr!) {
            it.c = c - d.dc!;
            it.r = r - d.dr!;
            this.render();
          }
        }
        const b = this.layout.blocks.find((x) => x.id === d.id);
        if (b) {
          b.x = snap(d.sx! + p.x - d.x0);
          b.y = snap(d.sy! + p.y - d.y0);
          this.render();
        }
      }
    });

    const end = (e: PointerEvent) => {
      const d = this.drag;
      this.drag = null;
      if (!d) return;
      if (d.mode === "block") {
        const p = this.toMm(e);
        const x1 = snap(p.x), y1 = snap(p.y);
        this.layers.ghost.replaceChildren();
        const w = Math.abs(x1 - d.x0), h = Math.abs(y1 - d.y0);
        if (w >= 10 && h >= 10) {
          this.checkpoint();
          const b: Block = { id: uid(), x: Math.min(d.x0, x1), y: Math.min(d.y0, y1), w, h, label: `Blocking ${this.layout.blocks.length + 1}` };
          this.layout.blocks.push(b);
          // Plates can't sit on a blocking.
          const g = gridOf(this.layout);
          this.layout.cells = this.layout.cells.filter((k) => {
            const [c, r] = k.split(",").map(Number);
            return !cellBlocked(this.layout, g, c, r);
          });
          this.selected = { kind: "block", id: b.id };
          this.setTool("select");
        }
      } else if ((d.mode === "move" || d.mode === "stretch") && d.snapshot && d.snapshot !== JSON.stringify(this.layout)) {
        this.undoStack.push(d.snapshot);
      }
      this.commit();
    };
    s.addEventListener("pointerup", end);
    s.addEventListener("pointercancel", end);
    s.addEventListener("pointerleave", () => {
      if (this.tool === "place") this.layers.ghost.replaceChildren();
    });

    s.addEventListener("dragover", (e) => {
      e.preventDefault();
      if (this.placing) {
        const { c, r } = this.toCell(this.toMm(e));
        this.placing.c = c;
        this.placing.r = r;
        this.renderGhost();
      }
    });
    s.addEventListener("drop", (e) => {
      e.preventDefault();
      const id = e.dataTransfer?.getData("text/x-part");
      if (!id || !this.placing) return;
      const { c, r } = this.toCell(this.toMm(e));
      this.checkpoint();
      const it = { ...this.placing, id: uid(), c, r };
      this.layout.items.push(it);
      this.setTool("select");
      this.selected = { kind: "item", id: it.id };
      this.commit();
    });

    window.addEventListener("keydown", (e) => {
      if (!this.host.offsetParent) return; // planner hidden
      if ((e.target as HTMLElement).closest("input,textarea,select")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        this.undo();
      } else if (e.key === "r" || e.key === "R") this.rotateSelected();
      else if (e.key === "Delete" || e.key === "Backspace") this.deleteSelected();
      else if (e.key === "Escape") {
        this.setTool("select");
        this.select(null);
      }
    });
  }

  private paintAt(p: { x: number; y: number }, on: boolean) {
    const g = gridOf(this.layout);
    const { c, r } = this.toCell(p);
    if (c < 0 || r < 0 || c >= g.cols || r >= g.rows) return;
    const k = cellKey(c, r);
    const has = this.layout.cells.includes(k);
    if (on && !has && !cellBlocked(this.layout, g, c, r)) this.layout.cells.push(k);
    else if (!on && has) this.layout.cells = this.layout.cells.filter((x) => x !== k);
    else return;
    this.renderCells();
  }

  // ------------------------------------------------------------ drawing
  render() {
    this.renderDesk();
    this.renderCells();
    this.renderBlocks();
    this.renderItems();
    this.renderMarks();
    this.renderSide();
    this.setTool(this.tool);
    this.schedule3d();
  }

  // ------------------------------------------------------------ screws and joiners on the plan
  private renderMarks() {
    const L = this.layers.marks;
    L.replaceChildren();
    const g = gridOf(this.layout);
    for (const { x, y } of screwsOf(this.layout)) {
      L.append(svg("circle", { cx: x, cy: y, r: 2.6, class: "screw" }));
      L.append(svg("path", { d: `M${x - 1.5} ${y}h3M${x} ${y - 1.5}v3`, class: "screw-x" }));
    }
    const joiner = joinerOf(this.layout);
    if (joiner === "peg" || joiner === "biscuit")
      for (const pg of jointsOf(this.layout)) {
        // drawn across the seam (x), as seen from below
        const grp = svg("g", { transform: `translate(${pg.x} ${pg.y})${pg.dir === "h" ? " rotate(90)" : ""}`, class: `joiner ${joiner}` });
        grp.append(joiner === "peg" ? svg("rect", { x: -4.5, y: -1.3, width: 9, height: 2.6, rx: 1.3 }) : svg("rect", { x: -5.7, y: -1.6, width: 11.4, height: 3.2, rx: 1.6 }));
        L.append(grp);
      }
    else if (joiner !== "none")
      for (const sm of seamsOf(this.layout)) {
        // midpoint of the shared cell edge; shapes are drawn across a vertical seam, then turned
        const x = g.ox + (sm.c + (sm.dir === "v" ? 1 : 0.5)) * PITCH, y = g.oy + (sm.r + (sm.dir === "h" ? 1 : 0.5)) * PITCH;
        const grp = svg("g", { transform: `translate(${x} ${y})${sm.dir === "h" ? " rotate(90)" : ""}`, class: `joiner ${joiner}` });
        grp.append(svg("path", { d: "M-5 -4 L0 -1.4 L5 -4 L5 4 L0 1.4 L-5 4 Z" }));
        L.append(grp);
      }
    this.renderLegend(joiner);
  }

  private renderLegend(joiner: ReturnType<typeof joinerOf>) {
    const icon = (cls: string, shape: SVGElement) => {
      const s2 = svg("svg", { viewBox: "-6 -6 12 12", class: `legend-icon ${cls}` });
      s2.append(shape);
      return s2;
    };
    const items: HTMLElement[] = [];
    if (screwsOf(this.layout).length) {
      const g2 = svg("g", { class: "screw-icon" });
      g2.append(svg("circle", { cx: 0, cy: 0, r: 3.2, class: "screw" }), svg("path", { d: "M-2 0h4M0 -2v4", class: "screw-x" }));
      items.push(el("span", {}, icon("", g2), "Screw hole"));
    }
    if (joiner === "peg" || joiner === "biscuit" ? jointsOf(this.layout).length : joiner !== "none" && seamsOf(this.layout).length) {
      const shape = joiner === "biscuit" ? svg("rect", { x: -5.7, y: -1.8, width: 11.4, height: 3.6, rx: 1.8 })
        : joiner === "butterfly" ? svg("path", { d: "M-5 -4 L0 -1.4 L5 -4 L5 4 L0 1.4 L-5 4 Z" }) : svg("rect", { x: -5, y: -1.5, width: 10, height: 3, rx: 1.5 });
      items.push(el("span", {}, icon(`joiner ${joiner}`, shape), JOINER_LABELS[joiner]));
    }
    this.legend.replaceChildren(...items);
    this.legend.hidden = !items.length || this.mode === "3d";
  }

  // ------------------------------------------------------------ 3D view
  private setMode(m: "plan" | "3d") {
    this.mode = m;
    for (const b of this.stage.querySelectorAll<HTMLButtonElement>(".view-switch .seg")) b.classList.toggle("on", b.dataset.mode === m);
    this.svgEl.style.display = m === "3d" ? "none" : "";
    this.host3d.hidden = m !== "3d";
    this.stage.classList.toggle("is-3d", m === "3d");
    this.legend.hidden = m === "3d" || !this.legend.childElementCount;
    if (m === "3d" && !this.view3d) {
      this.view3d = new Desk3D(this.host3d, this.cache, this.color, this.files, this.params);
      this.view3d.onWallPick = (id, unit, side, pu, plen) => this.toggleCutout(id, unit, side, pu, plen);
    }
    this.view3d?.setActive(m === "3d");
    if (m === "3d") this.refresh3d();
  }

  /** Add or remove a side cutout where a channel's wall was clicked in the 3D view. */
  private toggleCutout(id: string, unit: number, side: "left" | "right", pieceUnit: number, pieceLen: number) {
    const it = this.layout.items.find((i) => i.id === id);
    if (!it || !this.params[it.part]?.includes("Cutout_Width")) return;
    if (isClipCell(pieceUnit, pieceLen)) return this.flash(`Unit ${unit + 1} of this channel holds a clip, so its walls stay solid. Click a unit between clips.`, "error");
    const key = side === "left" ? "Cutouts_Left" : "Cutouts_Right";
    const cur = Array.isArray(it.values[key]) ? (it.values[key] as number[]) : [];
    const on = !cur.includes(unit);
    this.checkpoint();
    it.values[key] = on ? [...cur, unit].sort((a, b) => a - b) : cur.filter((x) => x !== unit);
    this.selected = { kind: "item", id };
    this.commit();
    this.flash(`${on ? "Added" : "Removed"} a cutout in the ${side} wall of unit ${unit + 1}.`);
  }

  /** Open a placed piece in the part editor, starting from its shared settings plus its own values. */
  private customize(it: Item) {
    const known = this.params[it.part];
    const shared: Record<string, Value> = {};
    for (const st of CHANNEL_SETTINGS) if (!known || known.includes(st.name)) shared[st.name] = globalsOf(this.layout).channel[st.name] ?? st.initial;
    const n = this.layout.items.filter((x) => x.part === it.part).indexOf(it) + 1;
    this.checkpoint();
    this.deps.openInEditor(it.part, { ...shared, ...it.values }, {
      itemId: it.id, label: `${this.labels[it.part] ?? it.part} #${n}`, shared, keep: KINDS[it.part]?.params.map(([k]) => k) ?? [],
    });
  }

  /** Values edited in the part editor for a placed piece. */
  setItemValues(id: string, values: Record<string, Value>) {
    const it = this.layout.items.find((i) => i.id === id);
    if (!it) return false;
    it.values = values;
    this.save();
    this.render();
    return true;
  }

  private t3d = 0;
  private schedule3d() {
    if (this.mode !== "3d") return;
    clearTimeout(this.t3d);
    this.t3d = window.setTimeout(() => this.refresh3d(), 400);
  }

  private refresh3d() {
    if (!this.view3d) return;
    void this.view3d.show(this.layout, (done, total) => {
      if (done < total) this.flash(`Building 3D view: ${done} of ${total} pieces…`, "busy");
      else this.statusEl.hidden = true;
    });
  }

  private renderDesk() {
    const { w, d } = this.layout.desk;
    const g = gridOf(this.layout);
    const L = this.layers.desk;
    L.replaceChildren(svg("rect", { x: 0, y: 0, width: w, height: d, rx: 6, class: "desk" }));
    const path: string[] = [];
    for (let c = 0; c <= g.cols; c++) path.push(`M${g.ox + c * PITCH} ${g.oy}v${g.rows * PITCH}`);
    for (let r = 0; r <= g.rows; r++) path.push(`M${g.ox} ${g.oy + r * PITCH}h${g.cols * PITCH}`);
    L.append(svg("path", { d: path.join(""), class: "gridline" }));
    const label = svg("text", { x: w / 2, y: 0, dy: "-0.6em", class: "dim" });
    label.textContent = `${w} × ${d} mm · ${g.cols} × ${g.rows} cells`;
    L.append(label);
  }

  private renderCells() {
    const g = gridOf(this.layout);
    const L = this.layers.cells;
    L.replaceChildren();
    const painted = new Set(this.layout.cells);
    for (const k of painted) {
      const [c, r] = k.split(",").map(Number);
      if (c >= g.cols || r >= g.rows) continue;
      L.append(svg("rect", { x: g.ox + c * PITCH + 1, y: g.oy + r * PITCH + 1, width: PITCH - 2, height: PITCH - 2, rx: 4, class: "cell" }));
    }
    for (const t of tilesOf(this.layout)) {
      L.append(svg("rect", { x: g.ox + t.c0 * PITCH, y: g.oy + t.r0 * PITCH, width: t.cols * PITCH, height: t.rows * PITCH, class: "tile" }));
      const tx = svg("text", { x: g.ox + t.c0 * PITCH + 3, y: g.oy + t.r0 * PITCH + 3, dy: "1em", class: "tile-label" });
      tx.textContent = t.id;
      L.append(tx);
    }
    this.renderBom();
    this.renderProblems();
  }

  private renderBlocks() {
    const L = this.layers.blocks;
    L.replaceChildren();
    for (const b of this.layout.blocks) {
      const g = svg("g", { "data-block": b.id, class: `block${this.selected?.id === b.id ? " sel" : ""}` });
      g.dataset.block = b.id;
      g.append(svg("rect", { x: b.x, y: b.y, width: b.w, height: b.h }));
      const t = svg("text", { x: b.x + b.w / 2, y: b.y + b.h / 2 });
      t.textContent = b.label;
      g.append(t);
      L.append(g);
    }
  }

  /** Pull one end of a stretchable part (an I channel) along its axis, a whole cell at a time. */
  private stretchTo(d: NonNullable<Planner["drag"]>, p: { x: number; y: number }) {
    const it = this.layout.items.find((i) => i.id === d.id);
    if (!it) return;
    const s = KINDS[it.part].stretch!;
    const g = gridOf(this.layout);
    const base = { ...it, c: d.c0!, r: d.r0! };
    const [fx, fy] = toPlan({ ...base, c: 0, r: 0 }, 0, 1); // forward, in plan cells
    const t = Math.round(((p.x - g.ox) / PITCH - 0.5 - d.c0!) * fx + ((p.y - g.oy) / PITCH - 0.5 - d.r0!) * fy);
    const len0 = d.len0!;
    const kind = KINDS[it.part];
    const lo = kind.minLen ?? 1, hi = kind.split === false ? Math.max(lo, maxRun(this.layout)) : 60;
    let len: number, c = d.c0!, r = d.r0!;
    if (d.end === "end") len = Math.max(lo, Math.min(hi, t + 1));
    else {
      const k = Math.min(len0 - lo, Math.max(len0 - hi, t)); // new start, in cells from the old one
      len = len0 - k;
      [c, r] = toPlan(base, 0, k);
    }
    if (len === it.values[s] && c === it.c && r === it.r) return;
    it.values[s] = len;
    it.c = c;
    it.r = r;
    this.render();
  }

  private itemShape(it: Item, cls: string) {
    const g = gridOf(this.layout);
    const grp = svg("g", { class: cls });
    grp.style.setProperty("--c", this.color[it.part] ?? "#5b4bc4");
    const cells = itemCells(it);
    const set = new Set(cells.map(([c, r]) => cellKey(c, r)));
    for (const [c, r] of cells) {
      const x = g.ox + c * PITCH, y = g.oy + r * PITCH;
      // Extend into neighbouring cells of the same part so it reads as one piece.
      const l = set.has(cellKey(c - 1, r)) ? 0 : 3, rr = set.has(cellKey(c + 1, r)) ? 0 : 3;
      const t = set.has(cellKey(c, r - 1)) ? 0 : 3, b = set.has(cellKey(c, r + 1)) ? 0 : 3;
      grp.append(svg("rect", { x: x + l, y: y + t, width: PITCH - l - rr, height: PITCH - t - b, class: "body" }));
    }
    // Start marker + direction arrow, on the part's first cell (an adapter's start cell can be empty).
    const [c0, r0] = cells[0] ?? [it.c, it.r];
    const cx = g.ox + c0 * PITCH + PITCH / 2, cy = g.oy + r0 * PITCH + PITCH / 2;
    const ang = it.rot * 90;
    const arrow = svg("path", { d: "M-6 6 L0 -8 L6 6 Z", class: "arrow", transform: `translate(${cx} ${cy}) rotate(${ang})` });
    grp.append(arrow);
    const stretch = KINDS[it.part]?.stretch;
    if (stretch) {
      const mm = ([c, r]: [number, number]) => [g.ox + (c + 0.5) * PITCH, g.oy + (r + 0.5) * PITCH];
      // Side cutouts, as a pale bar along the wall. The plan is seen from below, so the part's left wall is on the right.
      const W = itemWidth(it);
      for (const pc of itemPieces(it, this.layout))
        for (const [k, sx] of [["Cutouts_Left", W - 0.6], ["Cutouts_Right", -0.4]] as const) {
          const v = pc.values[k];
          if (!Array.isArray(v)) continue;
          for (const j of v) {
            if (j < 0 || j >= pc.len || isClipCell(j, pc.len)) continue;
            const [x1, y1] = mm(toPlan(it, sx, pc.offset + j - 0.33)), [x2, y2] = mm(toPlan(it, sx, pc.offset + j + 0.33));
            grp.append(svg("line", { x1, y1, x2, y2, class: "cutout" }));
          }
        }
      // Where a channel longer than the bed is split into printed pieces.
      for (const pc of itemPieces(it, this.layout).slice(1)) {
        const [x1, y1] = mm(toPlan(it, -0.5, pc.offset - 0.5)), [x2, y2] = mm(toPlan(it, W - 0.5, pc.offset - 0.5));
        grp.append(svg("line", { x1, y1, x2, y2, class: "split" }));
      }
      if (cls.includes("sel")) {
        const len = Number(it.values[stretch] ?? 1);
        for (const [end, y] of [["start", -0.5], ["end", len - 0.5]] as const) {
          const [hx, hy] = mm(toPlan(it, (W - 1) / 2, y));
          const h = svg("g", { class: "handle", transform: `translate(${hx} ${hy})` });
          h.dataset.handle = end;
          h.dataset.item = it.id;
          h.append(svg("rect", { x: -9, y: -9, width: 18, height: 18, rx: 5, transform: `rotate(${ang})` }), svg("path", { d: "M-4 -2 L0 -6 L4 -2 M-4 2 L0 6 L4 2", transform: `rotate(${ang})` }));
          const t = svg("title");
          t.textContent = "Drag to make the channel longer or shorter";
          h.append(t);
          grp.append(h);
        }
      }
    }
    return grp;
  }

  private renderItems() {
    const L = this.layers.items;
    L.replaceChildren();
    const { bad } = checkLayout(this.layout, this.labels);
    for (const it of this.layout.items) {
      const g = this.itemShape(it, `item${bad.has(it.id) ? " bad" : ""}${this.selected?.id === it.id ? " sel" : ""}`);
      g.dataset.item = it.id;
      const title = svg("title");
      title.textContent = this.labels[it.part] ?? it.part;
      g.append(title);
      L.append(g);
    }
  }

  private renderGhost() {
    this.layers.ghost.replaceChildren();
    if (this.placing) this.layers.ghost.append(this.itemShape(this.placing, "item ghost"));
  }
  private renderGhostRect(x0: number, y0: number, x1: number, y1: number) {
    this.layers.ghost.replaceChildren(svg("rect", { x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0), class: "block-ghost" }));
  }

  // ------------------------------------------------------------ export
  private flash(text: string, kind: "ok" | "busy" | "error" = "ok") {
    this.statusEl.hidden = false;
    this.statusEl.textContent = text;
    this.statusEl.className = `status planner-status ${kind}`;
    if (kind !== "busy") {
      clearTimeout((this.statusEl as unknown as { t?: number }).t);
      (this.statusEl as unknown as { t?: number }).t = window.setTimeout(() => (this.statusEl.hidden = true), 5000);
    }
  }

  /** Renders every printed piece of the plan (from the cache when it can). */
  private async renderPieces(lines: BomLine[]) {
    const out: { line: BomLine; data: ArrayBuffer }[] = [];
    const todo = lines.filter((l) => l.file);
    for (const [i, line] of todo.entries()) {
      this.flash(`Rendering ${i + 1} of ${todo.length}: ${line.label}…`, "busy");
      out.push({ line, data: await this.cache.get({ file: line.file, defines: line.defines }) });
    }
    return out;
  }

  private packed(rendered: { line: BomLine; data: ArrayBuffer }[]) {
    this.flash("Arranging pieces on print plates…", "busy");
    return packPlates(rendered.map(({ line, data }) => ({ label: line.label, stl: data, qty: line.qty })), this.layout.bed.w, this.layout.bed.d);
  }

  private async viewPlates(btn: HTMLButtonElement) {
    const { lines } = bomOf(this.layout, this.files, this.labels, this.params);
    if (!lines.length) return this.flash("Nothing to print yet.", "error");
    btn.disabled = true;
    try {
      const plates = this.packed(await this.renderPieces(lines));
      this.statusEl.hidden = true;
      showPlates(plates, this.layout.bed);
    } catch (e) {
      this.flash(`Couldn't build the plates: ${(e as Error).message}`, "error");
    } finally {
      btn.disabled = this.packSel.value !== "plates";
    }
  }

  private async exportZip(btn: HTMLButtonElement) {
    const { lines, screws } = bomOf(this.layout, this.files, this.labels, this.params);
    if (!lines.length) return this.flash("Nothing to export yet.", "error");
    const { problems } = checkLayout(this.layout, this.labels);
    btn.disabled = true;
    const files: Record<string, Uint8Array> = {};
    const bom: string[] = ["Underware desk plan, Gridfinity 42 mm", ""];
    const plates = this.packSel.value === "plates";
    const fmt = this.fmtSel.value === "3mf" ? "3mf" : "stl";
    try {
      const rendered = await this.renderPieces(lines);
      for (const line of lines) if (!line.file) bom.push(`${line.qty} x ${line.label}`);
      let count = 0;
      if (plates) {
        for (const { line } of rendered) bom.push(`${line.printOne ? `print ${line.qty}: ` : `${line.qty} x `}${line.label}`);
        const packed = this.packed(rendered);
        const { w, d } = this.layout.bed;
        bom.push("", `Print plates for a ${w} x ${d} mm bed:`);
        for (const [i, pl] of packed.entries()) {
          const name = `plates/plate_${String(i + 1).padStart(2, "0")}.${fmt}`;
          files[name] = fmt === "3mf" ? plate3mf(pl) : pl.stl;
          bom.push(`${name}: ${pl.contents.join(", ")}${pl.oversize ? "  (larger than the bed!)" : ""}`);
        }
        count = packed.length;
      } else {
        for (const { line, data } of rendered) {
          const name = `${line.kind === "plate" ? "baseplates" : "channels"}/${line.filename.replace(/[^A-Za-z0-9_.-]+/g, "_")}${line.printOne ? `_print${line.qty}` : `_x${line.qty}`}.${fmt}`;
          files[name] = fmt === "3mf" ? stlTo3mf(data, line.label) : new Uint8Array(data);
          bom.push(`${line.printOne ? `print ${line.qty}: ` : `${line.qty} x `}${line.label}  ->  ${name}`);
        }
        count = rendered.length;
      }
      bom.push("", `${screws} screws (countersunk, about 4 mm) to fix the baseplates under the desk.`);
      if (problems.length) bom.push("", "Warnings:", ...problems.map((p) => `- ${p.text}`));
      files["parts-list.txt"] = strToU8(bom.join("\n") + "\n");
      files["desk-plan.json"] = strToU8(JSON.stringify(this.layout, null, 2));
      download(zipSync(files, { level: 6 }), "underware-desk.zip", "application/zip");
      this.flash(plates ? `Exported ${count} print plates (${fmt.toUpperCase()}).` : `Exported ${count} ${fmt.toUpperCase()} files.`);
    } catch (e) {
      this.flash(`Export failed: ${(e as Error).message}`, "error");
    } finally {
      btn.disabled = false;
    }
  }
}

const PACK_KEY = "underware-pack";
const FMT_KEY = "underware-format";
const snap = (v: number) => Math.round(v / 5) * 5;

function download(data: Uint8Array, name: string, mime: string) {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function b64urlEncode(u8: Uint8Array) {
  let s = "";
  for (const b of u8) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecode(s: string) {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
