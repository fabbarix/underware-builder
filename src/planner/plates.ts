import { strToU8, zipSync } from "fflate";
// Packs printed pieces onto print-bed sized plates and writes one binary STL per plate.

export interface PlateInput {
  /** Name shown in the parts list. */
  label: string;
  /** Binary STL of one piece. */
  stl: ArrayBuffer;
  /** How many copies to place. */
  qty: number;
}

export interface Plate {
  /** Binary STL with every piece placed on the bed, origin at the bed's front-left corner. */
  stl: Uint8Array;
  /** Pieces on this plate, as "2 x label". */
  contents: string[];
  /** True when a piece is larger than the bed and got a plate of its own. */
  oversize: boolean;
  /** The pieces and where they sit, for 3MF export. */
  placed: Placed[];
}

interface Mesh { tris: Float32Array; w: number; d: number; h: number }
interface Rect { x: number; y: number; w: number; d: number }
export interface Placed { mesh: Mesh; label: string; x: number; y: number; rot: boolean }

/** Gap between pieces, in mm. Pieces may touch the bed edge so a tile sized to the bed still fits. */
const GAP = 4;

/** Reads a binary STL into a flat list of triangle vertices, moved so the piece starts at 0,0,0. */
function readStl(buf: ArrayBuffer): Mesh {
  const v = new DataView(buf);
  const n = v.getUint32(80, true);
  const tris = new Float32Array(n * 9);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    const o = 84 + i * 50 + 12;
    for (let k = 0; k < 9; k++) {
      const c = v.getFloat32(o + k * 4, true);
      tris[i * 9 + k] = c;
      const a = k % 3;
      if (c < lo[a]) lo[a] = c;
      if (c > hi[a]) hi[a] = c;
    }
  }
  for (let i = 0; i < tris.length; i++) tris[i] -= lo[i % 3];
  return { tris, w: hi[0] - lo[0], d: hi[1] - lo[1], h: hi[2] - lo[2] };
}

/** One bed, filled with the MaxRects best-short-side-fit rule. */
class Bin {
  free: Rect[];
  placed: Placed[] = [];
  constructor(readonly w: number, readonly d: number) {
    this.free = [{ x: 0, y: 0, w, d }];
  }

  /** Best spot for a w × d box (rotation allowed), or null when it does not fit. */
  find(w: number, d: number) {
    let best: { x: number; y: number; rot: boolean; score: number } | null = null;
    for (const f of this.free) {
      for (const rot of [false, true]) {
        const [bw, bd] = rot ? [d, w] : [w, d];
        if (bw > f.w + 1e-6 || bd > f.d + 1e-6) continue;
        const score = Math.min(f.w - bw, f.d - bd) * 1e4 + f.y + f.x * 1e-3;
        if (!best || score < best.score) best = { x: f.x, y: f.y, rot, score };
      }
    }
    return best;
  }

  place(r: Rect) {
    const next: Rect[] = [];
    for (const f of this.free) {
      if (r.x >= f.x + f.w || r.x + r.w <= f.x || r.y >= f.y + f.d || r.y + r.d <= f.y) {
        next.push(f);
        continue;
      }
      if (r.x > f.x) next.push({ x: f.x, y: f.y, w: r.x - f.x, d: f.d });
      if (r.x + r.w < f.x + f.w) next.push({ x: r.x + r.w, y: f.y, w: f.x + f.w - r.x - r.w, d: f.d });
      if (r.y > f.y) next.push({ x: f.x, y: f.y, w: f.w, d: r.y - f.y });
      if (r.y + r.d < f.y + f.d) next.push({ x: f.x, y: r.y + r.d, w: f.w, d: f.y + f.d - r.y - r.d });
    }
    // Drop free rectangles contained in another one.
    this.free = next.filter((a, i) => !next.some((b, j) => j !== i &&
      a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.d <= b.y + b.d &&
      (j < i || a.x !== b.x || a.y !== b.y || a.w !== b.w || a.d !== b.d)));
  }
}

/** Places every copy of every piece on as few beds of bedW × bedD mm as it can. */
export function packPlates(inputs: PlateInput[], bedW: number, bedD: number): Plate[] {
  const items: { mesh: Mesh; label: string }[] = [];
  for (const inp of inputs) {
    const mesh = readStl(inp.stl);
    for (let i = 0; i < inp.qty; i++) items.push({ mesh, label: inp.label });
  }
  // Largest first: big pieces set the layout, small ones fill the gaps.
  items.sort((a, b) => b.mesh.w * b.mesh.d - a.mesh.w * a.mesh.d || Math.max(b.mesh.w, b.mesh.d) - Math.max(a.mesh.w, a.mesh.d));
  // Each piece reserves its size plus one gap after it, so the bin is the bed plus one gap.
  const binW = bedW + GAP, binD = bedD + GAP;
  const bins: Bin[] = [];
  const oversize: Placed[] = [];
  for (const it of items) {
    const w = it.mesh.w + GAP, d = it.mesh.d + GAP;
    let spot: ReturnType<Bin["find"]> = null;
    let bin: Bin | undefined;
    for (const b of bins) {
      spot = b.find(w, d);
      if (spot) { bin = b; break; }
    }
    if (!spot) {
      const b = new Bin(binW, binD);
      spot = b.find(w, d);
      if (!spot) {
        oversize.push({ mesh: it.mesh, label: it.label, x: 0, y: 0, rot: false });
        continue;
      }
      bins.push(b);
      bin = b;
    }
    const [bw, bd] = spot.rot ? [d, w] : [w, d];
    bin!.place({ x: spot.x, y: spot.y, w: bw, d: bd });
    bin!.placed.push({ mesh: it.mesh, label: it.label, x: spot.x, y: spot.y, rot: spot.rot });
  }
  // Centre each plate's pieces on the bed.
  for (const b of bins) {
    const ext = (p: Placed) => (p.rot ? [p.mesh.d, p.mesh.w] : [p.mesh.w, p.mesh.d]);
    const mx = Math.max(...b.placed.map((p) => p.x + ext(p)[0])), my = Math.max(...b.placed.map((p) => p.y + ext(p)[1]));
    const dx = Math.max(0, (bedW - mx) / 2), dy = Math.max(0, (bedD - my) / 2);
    for (const p of b.placed) { p.x += dx; p.y += dy; }
  }
  const plates: Plate[] = bins.map((b) => ({ stl: writeStl(b.placed), contents: tally(b.placed), oversize: false, placed: b.placed }));
  for (const p of oversize) plates.push({ stl: writeStl([p]), contents: tally([p]), oversize: true, placed: [p] });
  return plates;
}

function tally(placed: Placed[]) {
  const n = new Map<string, number>();
  for (const p of placed) n.set(p.label, (n.get(p.label) ?? 0) + 1);
  return [...n].map(([label, q]) => `${q} x ${label}`);
}

/** Triangle vertices of a placed piece in bed coordinates. A rotated piece is turned 90° about Z;
 *  rotating (x, y) to (d - y, x) keeps it in its own box and keeps the winding order. */
function* placedTris(p: Placed): Generator<Float32Array> {
  const t = p.mesh.tris;
  const out = new Float32Array(9);
  for (let i = 0; i < t.length; i += 9) {
    for (let k = 0; k < 9; k += 3) {
      const x = t[i + k], y = t[i + k + 1];
      out[k] = p.rot ? p.x + (p.mesh.d - y) : p.x + x;
      out[k + 1] = p.rot ? p.y + x : p.y + y;
      out[k + 2] = t[i + k + 2];
    }
    yield out;
  }
}

/** Writes the placed pieces as one binary STL. */
function writeStl(placed: Placed[]): Uint8Array {
  const n = placed.reduce((s, p) => s + p.mesh.tris.length / 9, 0);
  const buf = new ArrayBuffer(84 + n * 50);
  const v = new DataView(buf);
  new Uint8Array(buf).set(new TextEncoder().encode("Underware print plate"));
  v.setUint32(80, n, true);
  let o = 84;
  for (const p of placed) {
    for (const p3 of placedTris(p)) {
      const ux = p3[3] - p3[0], uy = p3[4] - p3[1], uz = p3[5] - p3[2];
      const wx = p3[6] - p3[0], wy = p3[7] - p3[1], wz = p3[8] - p3[2];
      let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      v.setFloat32(o, nx, true); v.setFloat32(o + 4, ny, true); v.setFloat32(o + 8, nz, true);
      for (let k = 0; k < 9; k++) v.setFloat32(o + 12 + k * 4, p3[k], true);
      o += 50;
    }
  }
  return new Uint8Array(buf);
}

// ------------------------------------------------------------------ 3MF

const xmlEscape = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

/** A 3MF file (a zip) with one object per piece, so a slicer can still move them one by one. */
export function write3mf(pieces: { name: string; tris: Iterable<Float32Array> }[]): Uint8Array {
  const objects: string[] = [];
  const items: string[] = [];
  pieces.forEach((pc, n) => {
    const index = new Map<string, number>();
    const verts: string[] = [];
    const tris: string[] = [];
    const vid = (x: number, y: number, z: number) => {
      const k = `${x.toFixed(4)} ${y.toFixed(4)} ${z.toFixed(4)}`;
      let i = index.get(k);
      if (i === undefined) {
        i = verts.length;
        index.set(k, i);
        verts.push(`<vertex x="${x.toFixed(4)}" y="${y.toFixed(4)}" z="${z.toFixed(4)}"/>`);
      }
      return i;
    };
    for (const t of pc.tris) {
      const a = vid(t[0], t[1], t[2]), b = vid(t[3], t[4], t[5]), c = vid(t[6], t[7], t[8]);
      if (a !== b && b !== c && a !== c) tris.push(`<triangle v1="${a}" v2="${b}" v3="${c}"/>`);
    }
    const id = n + 1;
    objects.push(`<object id="${id}" type="model" name="${xmlEscape(pc.name)}"><mesh><vertices>${verts.join("")}</vertices><triangles>${tris.join("")}</triangles></mesh></object>`);
    items.push(`<item objectid="${id}"/>`);
  });
  const model = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>${objects.join("")}</resources><build>${items.join("")}</build></model>\n`;
  return zipSync({
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>\n`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>\n`),
    "3D/3dmodel.model": strToU8(model),
  }, { level: 6 });
}

/** A print plate as 3MF, one object per piece. */
export const plate3mf = (pl: Plate) => write3mf(pl.placed.map((p, i) => ({ name: `${p.label} ${i + 1}`, tris: placedTris(p) })));

/** One piece's binary STL as a 3MF with a single object. */
export function stlTo3mf(buf: ArrayBuffer, name: string) {
  const m = readStl(buf);
  return write3mf([{ name, tris: placedTris({ mesh: m, label: name, x: 0, y: 0, rot: false }) }]);
}
