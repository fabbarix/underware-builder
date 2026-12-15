// Small live drawings shown next to some parameters instead of their text help
// (the help pops over on hover). Keyed by parameter name.
import type { Value } from "./params";

const NS = "http://www.w3.org/2000/svg";
const svgEl = (tag: string, attrs: Record<string, string | number>) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};

// Right wall of the I channel in section, in mm (x out, z up, rim at z = 0),
// matching models/I_channel.scad: wall 2 mm, clip following the baseplate socket.
const WALL_IN = 18.75, WALL_OUT = 20.75, HINGE_Z = -12;
const CLIP: [number, number][] = [
  [WALL_OUT, 0], [18.75, 2.15], [18.75, 3.95], [18.35, 4.35], [17.25, 4.35], [17.25, 0], [WALL_IN, -1.5],
];
const WALL: [number, number][] = [[WALL_IN, -16], [WALL_OUT, -16], [WALL_OUT, 0], [WALL_IN, -1.5]];
const SOCKET: [number, number][] = [[21, 0], [18.85, 2.15], [18.85, 3.95], [18.15, 4.65], [24, 4.65], [24, 0]];
const FLAP: [number, number][] = [[WALL_IN, HINGE_Z], [WALL_OUT, HINGE_Z], [WALL_OUT, 0], ...CLIP.slice(1)];
const EXAGGERATE = 3; // so 0.5 degrees is still visible at this size

const pts = (p: [number, number][]) => p.map(([x, z]) => `${x},${-z}`).join(" ");

function clipFlare(v: Value): SVGSVGElement {
  const deg = typeof v === "number" ? v : 0;
  const svg = svgEl("svg", { viewBox: "13.5 -7 11 24", class: "illus-svg", "aria-hidden": "true" }) as SVGSVGElement;
  // baseplate socket and desk
  svg.append(svgEl("rect", { x: 13.5, y: -6.2, width: 11, height: 1.55, fill: "#d8c7a2" }));
  svg.append(svgEl("polygon", { points: pts(SOCKET), fill: "#c9ccd2", stroke: "#8a8f98", "stroke-width": 0.12 }));
  if (deg === 0) {
    svg.append(svgEl("polygon", { points: pts([...WALL.slice(0, 3), ...CLIP.slice(1)]), class: "illus-part" }));
    return svg;
  }
  // wall below the slits stays put; the flap and clip lean out about the bottom of the slits
  svg.append(svgEl("polygon", { points: pts([[WALL_IN, -16], [WALL_OUT, -16], [WALL_OUT, HINGE_Z], [WALL_IN, HINGE_Z]]), class: "illus-part" }));
  svg.append(svgEl("polyline", { points: pts([[WALL_OUT, HINGE_Z], [WALL_OUT, 0], CLIP[1], CLIP[2], CLIP[3]]), class: "illus-ghost" }));
  const g = svgEl("g", { transform: `rotate(${deg * EXAGGERATE} ${WALL_IN} ${-HINGE_Z})` });
  g.append(svgEl("polygon", { points: pts(FLAP), class: "illus-part" }));
  svg.append(g);
  // slit marker at the hinge
  svg.append(svgEl("line", { x1: WALL_IN - 0.6, y1: -HINGE_Z, x2: WALL_OUT + 0.6, y2: -HINGE_Z, class: "illus-slit" }));
  return svg;
}

export const ILLUSTRATIONS: Record<string, { draw: (v: Value) => SVGSVGElement; note?: string }> = {
  Clip_Flare: { draw: clipFlare, note: "The drawing shows the clip in section, the lean exaggerated 3 times." },
};

/** A drawing box with a hover/focus popover for the help text. The popover is
 *  fixed-positioned so the scrolling sidebar doesn't clip it. */
export function illustrationBox(name: string, value: Value, help?: string) {
  const ill = ILLUSTRATIONS[name];
  const box = document.createElement("div");
  box.className = "illus";
  box.tabIndex = 0;
  const tip = document.createElement("div");
  tip.className = "illus-tip";
  tip.textContent = [help, ill.note].filter(Boolean).join(" ");
  const show = () => {
    const r = box.getBoundingClientRect();
    tip.style.left = `${Math.max(8, r.right - 240)}px`;
    tip.style.top = `${r.bottom + 6}px`;
    tip.classList.add("open");
  };
  const hide = () => tip.classList.remove("open");
  box.addEventListener("mouseenter", show);
  box.addEventListener("focus", show);
  box.addEventListener("mouseleave", hide);
  box.addEventListener("blur", hide);
  const update = (v: Value) => box.replaceChildren(ill.draw(v), tip);
  update(value);
  return { box, update };
}
