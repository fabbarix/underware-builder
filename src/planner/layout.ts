// Desk layout model: desk size, blockings, painted Gridfinity cells and placed parts.
// Plan coordinates are millimetres from the desk's top-left corner as drawn
// (the underside of the desk seen from below), x to the right, y down.
import { scadLiteral, type Value } from "../params";

export const PITCH = 42;

export interface Block { id: string; x: number; y: number; w: number; h: number; label: string }
export interface Item { id: string; part: string; c: number; r: number; rot: 0 | 1 | 2 | 3; values: Record<string, Value> }
export interface Layout {
  version: 1;
  desk: { w: number; d: number };
  bed: { w: number; d: number };
  /** Settings shared by every channel / every baseplate tile (only values that differ from the defaults). */
  globals?: { channel: Record<string, Value>; plate: Record<string, Value> };
  blocks: Block[];
  /** Painted cells as "col,row". */
  cells: string[];
  items: Item[];
}

export const newLayout = (): Layout => ({
  version: 1,
  desk: { w: 1400, d: 700 },
  bed: { w: 256, d: 256 },
  globals: { channel: {}, plate: {} },
  blocks: [],
  cells: [],
  items: [],
});

// ------------------------------------------------------------------ shared settings

export interface Setting { name: string; label: string; initial: Value; min?: number; max?: number; step?: number; options?: string[]; choices?: [Value, string][]; help?: string; /** only shown for this tile joiner */ when?: Joiner[] }

/** Channel settings applied to every part that has them (a part's own value wins). */
export const CHANNEL_SETTINGS: Setting[] = [
  { name: "Height_Units", label: "Channel height", initial: 6, choices: Array.from({ length: 9 }, (_, i) => [i + 2, `${i + 2} units (${(i + 2) * 7} mm)`] as [number, string]),
    help: "Gridfinity height units of 7 mm, measured from the baseplate down. The clips sit inside the baseplate." },
  { name: "Clip_Flare", label: "Clip flare (degrees)", initial: 0, choices: Array.from({ length: 11 }, (_, i) => [i / 2, i ? `${i / 2}°` : "0° (straight)"] as [number, string]),
    help: "How far the clips lean out to grip the baseplate. Above 0, slits free the wall under each clip so it springs on its own." },
  { name: "Floor_Slots", label: "Floor slots", initial: "between", choices: [["between", "Between clips only"], ["all", "In every unit"], ["none", "None"]],
    help: "A slot through the floor of each unit, leaving at least 4 mm of floor all round. Between clips only keeps a full floor under every clip so the walls stay stiff. A 2-unit-wide channel gets a slot wide enough for a Schuko plug. Side cutouts are added per channel: click a side wall between clips in the 3D view." },
]

/** Gridfinity Extended baseplate settings applied to every tile. */
export const PLATE_SETTINGS: Setting[] = [
  { name: "Screws", label: "Screw holes", initial: "between",
    choices: [["between", "Where cells meet"], ["centre", "In each cell's centre"], ["none", "None"]],
    help: "Where the baseplate is screwed to the desk. Where cells meet keeps every cell free: a countersunk hole at each point where four cells meet (a plate one cell wide gets one in each wall between cells instead). In each cell's centre adds a floor with a screw boss to every cell." },
  { name: "Joiner", label: "Tile joiners", initial: "biscuit",
    choices: [["biscuit", "Biscuits"], ["butterfly", "Butterfly keys"], ["peg", "Round pegs"], ["none", "None"]],
    help: "What joins neighbouring baseplate tiles at their seams, all printed: flat biscuits that slot into the side faces of both tiles (as in woodworking), butterfly keys set into the back of the plates, or round pegs. Biscuits and pegs sit where an inner wall meets the seam, where the frame is thickest." },
  { name: "Uw_Joint_Clearance", label: "Joiner fit (mm)", initial: 0.15, min: 0, max: 0.4, step: 0.05, help: "Gap on each side between a biscuit or peg and its slot. Raise it if they are too tight on your printer.", when: ["biscuit", "peg"] },
];

export interface BedPreset { label: string; w: number; d: number }
export const BED_PRESETS: BedPreset[] = [
  { label: "Bambu Lab A1 mini", w: 180, d: 180 },
  { label: "Bambu Lab A1 / P1P / P1S / P2S / X1 series", w: 256, d: 256 },
  { label: "Bambu Lab X2D", w: 256, d: 256 },
  { label: "Bambu Lab X2D, both nozzles", w: 235.5, d: 256 },
  { label: "Bambu Lab A2L", w: 330, d: 320 },
  { label: "Bambu Lab H2C", w: 330, d: 320 },
  { label: "Bambu Lab H2D", w: 350, d: 320 },
  { label: "Bambu Lab H2S", w: 340, d: 320 },
  { label: "Prusa MINI+", w: 180, d: 180 },
  { label: "Prusa MK4S", w: 250, d: 210 },
  { label: "Prusa CORE One", w: 250, d: 220 },
  { label: "Creality Ender-3 V3 SE", w: 220, d: 220 },
  { label: "Creality K1 Max", w: 300, d: 300 },
  { label: "Voron 2.4 (350)", w: 350, d: 350 },
];

export type Joiner = "biscuit" | "butterfly" | "peg" | "none";
export const JOINER_LABELS: Record<Joiner, string> = { biscuit: "Biscuit", butterfly: "Butterfly key", peg: "Round peg", none: "" };
/** The tile joiner in use (older plans stored Connector_Clip_Enabled). */
export function joinerOf(l: Layout): Joiner {
  const p = globalsOf(l).plate;
  if (p.Joiner === "butterfly" || p.Joiner === "peg" || p.Joiner === "none" || p.Joiner === "biscuit") return p.Joiner;
  return p.Connector_Clip_Enabled === false ? "none" : "biscuit"; // older plans: flat clips, now biscuits
}

export type ScrewMode = "between" | "centre" | "none";
export const screwModeOf = (l: Layout): ScrewMode => {
  const v = globalsOf(l).plate.Screws;
  return v === "centre" || v === "none" ? v : "between";
};

export const globalsOf = (l: Layout) => l.globals ?? { channel: {}, plate: {} };

export const uid = () => Math.random().toString(36).slice(2, 9);
export const cellKey = (c: number, r: number) => `${c},${r}`;

export interface Grid { cols: number; rows: number; ox: number; oy: number }
/** Whole cells that fit the desk, centred on it. */
export function gridOf(l: Layout): Grid {
  const cols = Math.max(0, Math.floor(l.desk.w / PITCH));
  const rows = Math.max(0, Math.floor(l.desk.d / PITCH));
  return { cols, rows, ox: (l.desk.w - cols * PITCH) / 2, oy: (l.desk.d - rows * PITCH) / 2 };
}

export function cellBlocked(l: Layout, g: Grid, c: number, r: number) {
  const x = g.ox + c * PITCH, y = g.oy + r * PITCH;
  return l.blocks.some((b) => x < b.x + b.w && x + PITCH > b.x && y < b.y + b.h && y + PITCH > b.y);
}

// ------------------------------------------------------------------ parts
// Each part kind maps its size parameters to the cells it covers, in the part's
// own frame (x right, y "forward" = up on the plan), origin at the start cell.

type Num = (name: string, dflt?: number) => number;
/** stretch: the length parameter, in cells along the part's forward axis, that can be dragged and (unless split is false) is
 *  split to fit the bed. minLen: shortest length. choices: text parameters shown as a select. width: cells across. */
interface Kind {
  params: [string, string, number][];
  choices?: { name: string; label: string; initial: string; options: [string, string][] }[];
  cells: (n: Num, s: (name: string, dflt: string) => string) => [number, number][];
  stretch?: string; minLen?: number; split?: boolean;
  width?: (n: Num) => number;
  /** Centre of the part's footprint in part-frame cells, when it isn't the middle of its width × length. */
  centre?: (n: Num) => [number, number];
}

// Junctions, as in lib/junction.scad: a hub as wide as the widest arm on each axis, arms Arm_Units long,
// each centred on its side of the hub (half a cell towards the hub's origin when the difference is odd).
// Model frame: hub cells [0, hx) × [0, hy), S arm below, N above, E at +x, W at -x. The plan is the desk seen
// from below, so the model's +x is the plan's left: part frame x = (first S cell + S width - 1) - model x.
type Side = "S" | "N" | "E" | "W";
const junction = (widths: [Side, string, string][]): Kind => {
  const geo = (n: Num) => {
    const w = (side: Side) => {
      const e = widths.find((x) => x[0] === side);
      return e ? Math.max(1, Math.round(n(e[1], 1))) : 0;
    };
    const A = Math.max(1, Math.round(n("Arm_Units", 1)));
    const hx = Math.max(1, w("S"), w("N")), hy = Math.max(1, w("E"), w("W"));
    const shift = (side: Side) => Math.floor(((side === "S" || side === "N" ? hx : hy) - w(side)) / 2);
    const ox = shift("S") + w("S") - 1; // model x of the part frame's x = 0
    return { w, A, hx, hy, shift, ox };
  };
  return {
    params: [...widths.map(([, name, label]) => [name, label, 1] as [string, string, number]), ["Arm_Units", "Arm length (cells)", 1]],
    cells: (n) => {
      const { w, A, hx, hy, shift, ox } = geo(n);
      const m: [number, number][] = []; // the start arm first: the plan's start arrow goes on the first cell
      for (const [side] of widths) {
        const s = shift(side), k = w(side);
        if (side === "S") m.push(...rect(s, s + k - 1, -A, -1));
        if (side === "N") m.push(...rect(s, s + k - 1, hy, hy + A - 1));
        if (side === "E") m.push(...rect(hx, hx + A - 1, s, s + k - 1));
        if (side === "W") m.push(...rect(-A, -1, s, s + k - 1));
      }
      m.push(...rect(0, hx - 1, 0, hy - 1));
      return m.map(([x, y]) => [ox - x, y + A] as [number, number]);
    },
    width: (n) => { const g = geo(n); return g.hx; },
    centre: (n) => {
      const { w, A, hx, hy, ox } = geo(n);
      const x0 = w("W") ? -A : 0, x1 = hx + (w("E") ? A : 0), y0 = w("S") ? -A : 0, y1 = hy + (w("N") ? A : 0);
      return [ox - ((x0 + x1) / 2 - 0.5), (y0 + y1) / 2 - 0.5 + A];
    },
  };
};

const range = (a: number, b: number) => (b < a ? [] : Array.from({ length: b - a + 1 }, (_, i) => a + i));
const rect = (x0: number, x1: number, y0: number, y1: number) =>
  range(Math.min(x0, x1), Math.max(x0, x1)).flatMap((x) => range(Math.min(y0, y1), Math.max(y0, y1)).map((y) => [x, y] as [number, number]));

const straight = (len: string, width = "Channel_Width_in_Units"): Kind => ({
  params: [[len, "Length (cells)", 3], [width, "Width (cells)", 1]],
  cells: (n) => rect(0, Math.max(1, n(width, 1)) - 1, 0, Math.max(1, n(len, 1)) - 1),
});
const corner: Kind = {
  params: [["L_Channel_Length_in_Units_Y_Axis", "Arm forward (cells)", 1], ["L_Channel_Length_in_Units_X_Axis", "Arm sideways (cells)", 1]],
  cells: (n) => {
    const s = n("Mirror_Channel", 0) ? -1 : 1;
    return [[0, 0], ...range(1, n("L_Channel_Length_in_Units_Y_Axis", 1)).map((y) => [0, y] as [number, number]),
      ...range(1, n("L_Channel_Length_in_Units_X_Axis", 1)).map((x) => [s * x, 0] as [number, number])];
  },
};
const jog = (pre: string): Kind => ({
  params: [[`${pre}_Length_in_Units_Y_Axis_Bottom`, "Start length (cells)", 1], ["Units_Up", "Jog length (cells)", 2],
    ["Units_Over", "Jog sideways (cells)", 2], [`${pre}_Length_in_Units_Y_Axis_Top`, "End length (cells)", 1]],
  cells: (n) => {
    const b = n(`${pre}_Length_in_Units_Y_Axis_Bottom`, 1), t = n(`${pre}_Length_in_Units_Y_Axis_Top`, 1);
    const up = n("Units_Up", 2), over = Math.round(n("Units_Over", 2));
    return [...rect(0, 0, 0, b - 1), ...rect(0, over, b, b + up - 1), ...rect(over, over, b + up, b + up + t - 1)];
  },
});

export const KINDS: Record<string, Kind> = {
  I_channel: { params: [["Length_Units", "Length (cells)", 3], ["Width_Units", "Width (cells)", 1]],
    cells: (n) => rect(0, Math.max(1, n("Width_Units", 1)) - 1, 0, Math.max(1, n("Length_Units", 1)) - 1), stretch: "Length_Units",
    width: (n) => Math.max(1, Math.round(n("Width_Units", 1))) },
  // models/adapter.scad: straight first and last unit, S-curve between. The plan is the desk's underside seen from
  // below, so the part's own left (its -x, as in the part editor) is on the right of the plan.
  adapter: {
    params: [["From_Units", "Start width (cells)", 1], ["To_Units", "End width (cells)", 2], ["Length_Units", "Length (cells)", 3]],
    choices: [{ name: "Align", label: "Straight side", initial: "left", options: [["right", "Left on the plan"], ["center", "Centred"], ["left", "Right on the plan"]] }],
    cells: (n, s) => {
      const N = Math.max(1, Math.round(n("From_Units", 1))), M = Math.max(1, Math.round(n("To_Units", 2)));
      const L = Math.max(3, Math.round(n("Length_Units", 3))), W = Math.max(N, M), a = s("Align", "left");
      const shift = (w: number) => (a === "left" ? 0 : a === "right" ? W - w : Math.floor((W - w) / 2));
      // cells in the part's own x (0 = its left), mirrored onto the plan
      const row = (w: number, y: number) => range(shift(w), shift(w) + w - 1).map((x) => [W - 1 - x, y] as [number, number]);
      return [...row(N, 0), ...range(1, L - 2).flatMap((y) => row(W, y)), ...row(M, L - 1)];
    },
    stretch: "Length_Units", minLen: 3, split: false,
    width: (n) => Math.max(1, Math.round(n("From_Units", 1)), Math.round(n("To_Units", 2))),
  },
  // Arm names are the part's own (as in the part editor); the plan shows its right arm on the left.
  L_junction: junction([["S", "Start_Width", "Start width (cells)"], ["E", "Turn_Width", "Turn width (cells)"]]),
  T_junction: junction([["S", "Start_Width", "Start width (cells)"], ["N", "End_Width", "Straight-on width (cells)"], ["E", "Branch_Width", "Branch width (cells)"]]),
  X_junction: junction([["S", "Start_Width", "Start width (cells)"], ["N", "End_Width", "Straight-on width (cells)"],
    ["E", "Right_Width", "Width, left on the plan (cells)"], ["W", "Left_Width", "Width, right on the plan (cells)"]]),
  end_cap: {
    params: [["Width_Units", "Width (cells)", 1]],
    choices: [{ name: "Hole_Shape", label: "Cable hole", initial: "circle", options: [["circle", "Circle"], ["squircle", "Squircle"], ["square", "Square"], ["none", "No hole"]] }],
    cells: (n) => rect(0, Math.max(1, Math.round(n("Width_Units", 1))) - 1, 0, 0),
    width: (n) => Math.max(1, Math.round(n("Width_Units", 1))),
  },
};

export const placeable = (partId: string) => partId in KINDS;

/** Centre of an item's footprint in part-frame cells, for parts that aren't a plain width × length run. */
export const itemCentre = (it: Item): [number, number] | undefined => KINDS[it.part]?.centre?.(numOf(it));

/** Part frame cell (x right, y forward) to plan cell. */
export function toPlan(it: Item, x: number, y: number): [number, number] {
  // part frame (y up) -> plan (y down), then rotate clockwise rot * 90 degrees
  let px = x, py = -y;
  for (let i = 0; i < it.rot; i++) [px, py] = [-py, px];
  return [it.c + px, it.r + py];
}

/** Width of a channel in cells (its cells run from x = 0 to width - 1 in the part frame). */
export const itemWidth = (it: Item) => KINDS[it.part]?.width?.(numOf(it)) ?? 1;
export const CUTOUT_KEYS = ["Cutouts_Left", "Cutouts_Right"] as const;
/** Units of a channel piece that carry clips (as in models/I_channel.scad): no side cutout there. */
export const isClipCell = (i: number, len: number) => i % 2 === 0 || i === len - 1;

/** Longest straight piece, in cells, that lies on the print bed (along its longer side). */
export const maxRun = (l: Layout) => Math.max(1, Math.floor((Math.max(l.bed.w, l.bed.d) + 0.5) / PITCH));

/** The printed pieces of an item: a stretchable part longer than the bed is split into even pieces.
 *  offset and len are in cells along the part's forward axis. */
export function itemPieces(it: Item, l: Layout): { offset: number; len: number; values: Record<string, Value> }[] {
  const s = KINDS[it.part]?.stretch;
  const total = s ? Math.max(1, Math.round(Number(it.values[s] ?? 1))) : 0;
  if (!s || total <= maxRun(l) || KINDS[it.part].split === false) return [{ offset: 0, len: total || 1, values: it.values }];
  // Side cutouts are stored per unit of the whole channel; each piece gets its own units, counted from 0.
  const cut = (key: string, off: number, len: number) => {
    const v = it.values[key];
    return Array.isArray(v) ? v.filter((i) => i >= off && i < off + len).map((i) => i - off) : v;
  };
  const n = Math.ceil(total / maxRun(l));
  const base = Math.floor(total / n), extra = total % n;
  const out: { offset: number; len: number; values: Record<string, Value> }[] = [];
  let off = 0;
  for (let i = 0; i < n; i++) {
    const len = base + (i < extra ? 1 : 0);
    const values: Record<string, Value> = { ...it.values, [s]: len };
    for (const k of CUTOUT_KEYS) if (k in it.values) values[k] = cut(k, off, len)!;
    out.push({ offset: off, len, values });
    off += len;
  }
  return out;
}

/** Plan cells covered by an item. */
export function itemCells(it: Item): [number, number][] {
  const kind = KINDS[it.part];
  if (!kind) return [[it.c, it.r]];
  const str = (name: string, d: string) => (typeof it.values[name] === "string" ? (it.values[name] as string) : d);
  return kind.cells(numOf(it), str).map(([x, y]) => toPlan(it, x, y));
}

function numOf(it: Item): Num {
  return (name, d = 1) => {
    const v = it.values[name];
    return typeof v === "number" ? v : typeof v === "boolean" ? (v ? 1 : 0) : d;
  };
}

export function defaultValues(partId: string): Record<string, Value> {
  const v: Record<string, Value> = {};
  for (const [name, , d] of KINDS[partId]?.params ?? []) v[name] = d;
  for (const c of KINDS[partId]?.choices ?? []) v[c.name] = c.initial;
  return v;
}

export interface Problem { itemId?: string; text: string }
export interface Check { bad: Set<string>; problems: Problem[] }

export function checkLayout(l: Layout, labels: Record<string, string>): Check {
  const g = gridOf(l);
  const painted = new Set(l.cells);
  const owner = new Map<string, string>();
  const bad = new Set<string>();
  const problems: Problem[] = [];
  for (const it of l.items) {
    const name = labels[it.part] ?? it.part;
    let off = false, blocked = false, overlap = false;
    for (const [c, r] of itemCells(it)) {
      const k = cellKey(c, r);
      if (c < 0 || r < 0 || c >= g.cols || r >= g.rows || !painted.has(k)) off = true;
      if (c >= 0 && r >= 0 && c < g.cols && r < g.rows && cellBlocked(l, g, c, r)) blocked = true;
      const o = owner.get(k);
      if (o && o !== it.id) overlap = true;
      else owner.set(k, it.id);
    }
    if (off || blocked || overlap) bad.add(it.id);
    if (off) problems.push({ itemId: it.id, text: `${name} hangs off the baseplate` });
    if (blocked) problems.push({ itemId: it.id, text: `${name} hits a blocking` });
    if (overlap) problems.push({ itemId: it.id, text: `${name} overlaps another part` });
    const k = KINDS[it.part];
    if (k?.stretch && k.split === false && Number(it.values[k.stretch] ?? 1) > maxRun(l))
      problems.push({ itemId: it.id, text: `${name} is longer than your print bed (${maxRun(l)} cells) and can't be split` });
  }
  return { bad, problems };
}

// ------------------------------------------------------------------ baseplate tiles

/** mask: one string per column (left to right), one char per row from the plate's Y = 0 (bottom on the plan); "" when full. */
export interface Tile { id: string; c0: number; r0: number; cols: number; rows: number; mask: string[]; count: number }

/** Splits the painted cells into tiles that fit the print bed, sized evenly across the painted area. */
export function tilesOf(l: Layout): Tile[] {
  const g = gridOf(l);
  // Gridfinity Extended's custom grid holds at most 7 x 7 cells.
  const maxC = Math.min(7, Math.max(1, Math.floor(l.bed.w / PITCH)));
  const maxR = Math.min(7, Math.max(1, Math.floor(l.bed.d / PITCH)));
  const painted = new Set(l.cells.filter((k) => {
    const [c, r] = k.split(",").map(Number);
    return c < g.cols && r < g.rows;
  }));
  if (!painted.size) return [];
  const cs = [...painted].map((k) => Number(k.split(",")[0])), rs = [...painted].map((k) => Number(k.split(",")[1]));
  const c0 = Math.min(...cs), c1 = Math.max(...cs), r0 = Math.min(...rs), r1 = Math.max(...rs);
  const even = (span: number, max: number) => {
    const n = Math.ceil(span / max);
    const base = Math.floor(span / n), extra = span % n;
    return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
  };
  const colSizes = even(c1 - c0 + 1, maxC), rowSizes = even(r1 - r0 + 1, maxR);
  const tiles: Tile[] = [];
  let ty = r0;
  for (const th of rowSizes) {
    let tx = c0;
    for (const tw of colSizes) {
      tiles.push(...tileIn(painted, tx, ty, tw, th, tiles.length));
      tx += tw;
    }
    ty += th;
  }
  return tiles;
}

function tileIn(painted: Set<string>, tc0: number, tr0: number, tw: number, th: number, n: number): Tile[] {
  let minC = Infinity, maxC = -1, minR = Infinity, maxR = -1;
  for (let r = tr0; r < tr0 + th; r++)
    for (let c = tc0; c < tc0 + tw; c++)
      if (painted.has(cellKey(c, r))) {
        minC = Math.min(minC, c); maxC = Math.max(maxC, c); minR = Math.min(minR, r); maxR = Math.max(maxR, r);
      }
  if (maxC < 0) return [];
  const cols = maxC - minC + 1, rows = maxR - minR + 1;
  const columns: string[] = [];
  let count = 0;
  for (let c = minC; c <= maxC; c++) {
    let s = "";
    for (let r = maxR; r >= minR; r--) {
      const on = painted.has(cellKey(c, r));
      s += on ? "1" : "0";
      if (on) count++;
    }
    columns.push(s);
  }
  return [{ id: `T${n + 1}`, c0: minC, r0: minR, cols, rows, mask: count === cols * rows ? [] : columns, count }];
}

/** Settings for Gridfinity Extended's baseplate: screw holes for the desk and clips between tiles. */
export function tileDefines(t: Tile, l: Layout) {
  const plate = globalsOf(l).plate;
  const d = [`Width=[${t.cols},0]`, `Depth=[${t.rows},0]`];
  for (const s of PLATE_SETTINGS) if (s.name !== "Joiner" && s.name !== "Screws" && (!s.when || s.when.includes(joinerOf(l)))) d.push(`${s.name}=${scadLiteral(plate[s.name] ?? s.initial)}`);
  const sc = screwModeOf(l);
  d.push(`Intersection_Screws_Enabled=${sc === "between"}`, `Center_Screw_Enabled=${sc === "centre"}`, "Corner_Screw_Enabled=false");
  const j = joinerOf(l);
  d.push("Connector_Clip_Enabled=false", `Connector_Butterfly_Enabled=${j === "butterfly"}`, "Connector_Filament_Enabled=false",
    `Uw_Joint=${scadLiteral(j === "biscuit" || j === "peg" ? j : "none")}`);
  if (t.mask.length) {
    d.push("Custom_Grid_Enabled=true");
    for (let i = 0; i < 7; i++) {
      const col = t.mask[i] ?? "";
      d.push(`xpos${i + 1}=[${Array.from({ length: 7 }, (_, j) => (col[j] === "1" ? 1 : 0)).join(",")}]`);
    }
  }
  return d;
}

// ------------------------------------------------------------------ bill of materials

/** file "" = nothing to print. printOne: the STL holds one piece, print it qty times. */
export interface BomLine { key: string; kind: "plate" | "part"; label: string; file: string; defines: string[]; qty: number; filename: string; printOne?: boolean }

/** -D settings for a placed part: shared channel settings it has, then its own sizes. */
export function itemDefines(it: Item, l: Layout, partParams?: string[], values = it.values) {
  const vals: Record<string, Value> = {};
  for (const [k, v] of Object.entries(globalsOf(l).channel)) if (!partParams || partParams.includes(k)) vals[k] = v;
  Object.assign(vals, values);
  return Object.entries(vals).map(([k, v]) => `${k}=${scadLiteral(v)}`).sort();
}

export function bomOf(l: Layout, files: Record<string, string>, labels: Record<string, string>, params: Record<string, string[] | undefined> = {}): { lines: BomLine[]; screws: number } {
  const map = new Map<string, BomLine>();
  const add = (line: Omit<BomLine, "qty">) => {
    const e = map.get(line.key);
    if (e) e.qty++;
    else map.set(line.key, { ...line, qty: 1 });
  };
  let screws = 0;
  const tiles = tilesOf(l);
  for (const t of tiles) {
    const defines = tileDefines(t, l);
    const shape = t.mask.length ? ` (${t.count} cells)` : "";
    add({ key: `plate|${defines.join("|")}`, kind: "plate", label: `Baseplate ${t.cols} × ${t.rows}${shape}`, file: "gridfinity_baseplate.scad", defines,
      filename: `baseplate_${t.cols}x${t.rows}${t.mask.length ? `_${t.mask.join("-")}` : ""}` });
    const plate = globalsOf(l).plate;

  }
  // Joiners between neighbouring tiles: one per cell edge along each seam.
  const plate = globalsOf(l).plate;
  const seams = seamsOf(l, tiles).length;
  const joiner = joinerOf(l);
  const joints = joiner === "biscuit" || joiner === "peg" ? jointsOf(l, tiles).length : 0;
  if (joints > 0) {
    const clear = plate.Uw_Joint_Clearance ?? 0.15;
    map.set("joiners", { key: "joiners", kind: "plate", label: joiner === "biscuit" ? "Biscuits" : "Round pegs", file: "gridfinity_baseplate.scad",
      defines: ["Connector_Only=true", "Connector_Clip_Enabled=false", `Uw_Joint=${scadLiteral(joiner)}`, "Uw_Joint_Only=true", `Uw_Joint_Clearance=${scadLiteral(clear)}`],
      qty: joints, filename: joiner === "biscuit" ? "biscuit" : "round_peg", printOne: true });
  } else if (seams > 0 && joiner === "butterfly") {
    map.set("joiners", { key: "joiners", kind: "plate", label: "Butterfly keys", file: "gridfinity_baseplate.scad",
      defines: ["Connector_Only=true", "Connector_Clip_Enabled=false", "Connector_Butterfly_Enabled=true"], qty: seams, filename: "butterfly_key", printOne: true });
  }
  for (const it of l.items) for (const pc of itemPieces(it, l)) {
    const defines = itemDefines(it, l, params[it.part], pc.values);
    const size = Object.values(pc.values).filter((v) => typeof v === "number").join("-");
    const picks = (KINDS[it.part]?.choices ?? []).map((c) => [c, String(pc.values[c.name] ?? c.initial)] as const);
    const pickLabel = picks.map(([c, v]) => ` · ${c.options.find((o) => o[0] === v)?.[1] ?? v}`).join("");
    const pickFile = picks.map(([, v]) => `_${v}`).join("");
    const cuts = CUTOUT_KEYS.reduce((n, k) => n + (Array.isArray(pc.values[k]) ? (pc.values[k] as number[]).filter((i) => !isClipCell(i, pc.len)).length : 0), 0);
    add({ key: `part|${it.part}|${defines.join("|")}`, kind: "part",
      label: `${labels[it.part] ?? it.part}${size ? ` · ${size.replace(/-/g, " × ")}` : ""}${pickLabel}${cuts ? ` · ${cuts} side cutout${cuts > 1 ? "s" : ""}` : ""}`,
      file: files[it.part] ?? "", defines, filename: `${it.part}_${size || "default"}${pickFile}${cuts ? `_cut${CUTOUT_KEYS.map((k) => ((pc.values[k] as number[] | undefined) ?? []).join("")).join("-")}` : ""}` });
  }
  return { lines: [...map.values()], screws: screwsOf(l, tiles).length };
}

/** Painted cell edges shared by two different tiles: "v" = between (c, r) and (c + 1, r), "h" = between (c, r) and (c, r + 1). */
export function seamsOf(l: Layout, tiles = tilesOf(l)): { c: number; r: number; dir: "v" | "h" }[] {
  const painted = new Set(l.cells);
  const owner = new Map<string, string>();
  for (const t of tiles)
    for (let c = t.c0; c < t.c0 + t.cols; c++)
      for (let r = t.r0; r < t.r0 + t.rows; r++) if (painted.has(cellKey(c, r))) owner.set(cellKey(c, r), t.id);
  const out: { c: number; r: number; dir: "v" | "h" }[] = [];
  for (const [k, id] of owner) {
    const [c, r] = k.split(",").map(Number);
    const right = owner.get(cellKey(c + 1, r)), below = owner.get(cellKey(c, r + 1));
    if (right && right !== id) out.push({ c, r, dir: "v" });
    if (below && below !== id) out.push({ c, r, dir: "h" });
  }
  return out;
}
/** Biscuits and round pegs: where an inner wall of both tiles meets the seam, i.e. between two seam edges in a row whose cells
 *  pair up in the same two tiles. Plan mm, with the seam's direction. */
export function jointsOf(l: Layout, tiles = tilesOf(l)): { x: number; y: number; dir: "v" | "h" }[] {
  const g = gridOf(l);
  const owner = new Map<string, string>();
  const painted = new Set(l.cells);
  for (const t of tiles)
    for (let c = t.c0; c < t.c0 + t.cols; c++)
      for (let r = t.r0; r < t.r0 + t.rows; r++) if (painted.has(cellKey(c, r))) owner.set(cellKey(c, r), t.id);
  const seams = new Set(seamsOf(l, tiles).map((s) => `${s.c},${s.r},${s.dir}`));
  const o = (c: number, r: number) => owner.get(cellKey(c, r));
  const out: { x: number; y: number; dir: "v" | "h" }[] = [];
  for (const k of seams) {
    const [c, r, dir] = k.split(",");
    const C = Number(c), R = Number(r);
    if (dir === "v" && seams.has(`${C},${R + 1},v`) && o(C, R) === o(C, R + 1) && o(C + 1, R) === o(C + 1, R + 1))
      out.push({ x: g.ox + (C + 1) * PITCH, y: g.oy + (R + 1) * PITCH, dir: "v" });
    if (dir === "h" && seams.has(`${C + 1},${R},h`) && o(C, R) === o(C + 1, R) && o(C, R + 1) === o(C + 1, R + 1))
      out.push({ x: g.ox + (C + 1) * PITCH, y: g.oy + (R + 1) * PITCH, dir: "h" });
  }
  return out;
}
export const seamCount = (l: Layout, tiles = tilesOf(l)) => seamsOf(l, tiles).length;

/** Screw holes in plan mm, matching the baseplate (scripts/baseplate_screws.scad): per tile, every point where
 *  four of its cells meet; a tile without one gets a hole in each wall between two of its cells; a single cell gets a
 *  centre hole. Or one in each cell's centre. */
export function screwsOf(l: Layout, tiles = tilesOf(l)): { x: number; y: number }[] {
  const g = gridOf(l);
  const mode = screwModeOf(l);
  const painted = new Set(l.cells);
  const out: { x: number; y: number }[] = [];
  if (mode === "none") return out;
  for (const t of tiles) {
    const on = (c: number, r: number) => c >= t.c0 && r >= t.r0 && c < t.c0 + t.cols && r < t.r0 + t.rows && painted.has(cellKey(c, r));
    const X = (c: number) => g.ox + c * PITCH, Y = (r: number) => g.oy + r * PITCH;
    if (mode === "centre") {
      for (let c = t.c0; c < t.c0 + t.cols; c++) for (let r = t.r0; r < t.r0 + t.rows; r++) if (on(c, r)) out.push({ x: X(c + 0.5), y: Y(r + 0.5) });
      continue;
    }
    const meet: { x: number; y: number }[] = [], walls: { x: number; y: number }[] = [], single: { x: number; y: number }[] = [];
    for (let c = t.c0; c < t.c0 + t.cols; c++)
      for (let r = t.r0; r < t.r0 + t.rows; r++) {
        if (!on(c, r)) continue;
        single.push({ x: X(c + 0.5), y: Y(r + 0.5) });
        if (on(c + 1, r)) walls.push({ x: X(c + 1), y: Y(r + 0.5) });
        if (on(c, r + 1)) walls.push({ x: X(c + 0.5), y: Y(r + 1) });
        if (on(c + 1, r) && on(c, r + 1) && on(c + 1, r + 1)) meet.push({ x: X(c + 1), y: Y(r + 1) });
      }
    out.push(...(meet.length ? meet : walls.length ? walls : single));
  }
  return out;
}

// ------------------------------------------------------------------ persistence

export function parseLayout(json: unknown): Layout {
  const o = json as Partial<Layout>;
  if (!o || o.version !== 1 || !o.desk || !Array.isArray(o.cells)) throw new Error("Not a desk layout file");
  const base = newLayout();
  return { ...base, ...o, bed: o.bed ?? base.bed, globals: o.globals ?? base.globals, blocks: o.blocks ?? [], items: o.items ?? [] } as Layout;
}
