// Presentation hints for parameters: friendlier labels, live size readouts,
// stepper controls and live drawings. Keyed by OpenSCAD parameter name; any
// parameter without a hint gets the plain control.
import type { Value } from "./params";

const NS = "http://www.w3.org/2000/svg";
const svgEl = (tag: string, attrs: Record<string, string | number> = {}, text?: string) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
};

// ------------------------------------------------------------------ clip flare drawing
// Whole channel in section, in mm (x across, z up, rim at z = 0), matching
// models/I_channel.scad: 41.5 mm wide, 2 mm walls, clips following the socket.
// The height is drawn short (schematic) and the lean is exaggerated so small
// angles are visible.
const W = 20.75, WI = 18.75, BOTTOM = -20, FLOOR = BOTTOM + 2, HINGE = -11;
const CLIP: [number, number][] = [[W, 0], [18.75, 2.15], [18.75, 3.95], [18.35, 4.35], [17.25, 4.35], [17.25, 0], [WI, -1.5]];
const FLAP: [number, number][] = [[WI, HINGE], [W, HINGE], ...CLIP];
const RIGHT_WALL_FIXED: [number, number][] = [[WI, FLOOR], [W, FLOOR], [W, HINGE], [WI, HINGE]];
// Baseplate frame between two cells (point at the open face), seen in section.
const FRAME: [number, number][] = [[21, 0], [18.85, 2.15], [18.85, 3.95], [18.15, 4.65], [23.85, 4.65], [23.15, 3.95], [23.15, 2.15]];
const EXAGGERATE = 3;

const pts = (p: [number, number][], s = 1) => p.map(([x, z]) => `${s * x},${-z}`).join(" ");
const rad = (d: number) => (d * Math.PI) / 180;

function clipFlare(v: Value): SVGSVGElement {
  const deg = typeof v === "number" ? v : 0;
  const a = deg * EXAGGERATE;
  const svg = svgEl("svg", { viewBox: "-27 -8 54 30", class: "illus-svg", role: "img", "aria-label": `Channel section, clips ${deg ? `flared ${deg} degrees` : "straight"}` }) as SVGSVGElement;
  // desk and baseplate
  svg.append(svgEl("rect", { x: -27, y: -7.4, width: 54, height: 2.75, class: "il-desk" }));
  for (const s of [-1, 1]) svg.append(svgEl("polygon", { points: pts(FRAME, s), class: "il-plate" }));
  // channel: floor plus the fixed part of both walls
  svg.append(svgEl("rect", { x: -W, y: -FLOOR, width: 2 * W, height: FLOOR - BOTTOM, rx: 0.6, class: "il-part" }));
  for (const s of [-1, 1]) {
    const g = svgEl("g", s < 0 ? { transform: "scale(-1 1)" } : {});
    if (deg > 0) {
      g.append(svgEl("polygon", { points: pts(RIGHT_WALL_FIXED), class: "il-part" }));
      g.append(svgEl("polyline", { points: pts([[W, HINGE], [W, 0], CLIP[1], CLIP[2], CLIP[3], CLIP[4]]), class: "il-ghost" }));
      const f = svgEl("g", { transform: `rotate(${a} ${WI} ${-HINGE})` });
      f.append(svgEl("polygon", { points: pts(FLAP), class: "il-part" }));
      g.append(f);
      g.append(svgEl("line", { x1: WI - 0.2, y1: -HINGE, x2: W + 0.2, y2: -HINGE, class: "il-slit" }));
    } else {
      g.append(svgEl("polygon", { points: pts([[WI, FLOOR], [W, FLOOR], ...CLIP]), class: "il-part" }));
    }
    svg.append(g);
  }
  // angle arc on the right wall
  const r = 9.5, cx = W, cz = HINGE;
  if (deg > 0) {
    const ex = cx + r * Math.sin(rad(a)), ez = cz + r * Math.cos(rad(a));
    svg.append(svgEl("line", { x1: cx, y1: -cz, x2: cx, y2: -(cz + r + 1), class: "il-guide" }));
    svg.append(svgEl("path", { d: `M ${cx} ${-(cz + r)} A ${r} ${r} 0 0 1 ${ex} ${-ez}`, class: "il-arc" }));
  }
  return svg;
}

// ------------------------------------------------------------------ hints

export interface FieldHint {
  /** Label shown instead of the parameter name. */
  label?: string;
  /** Muted text after the value, e.g. the size in mm. */
  readout?: (v: number) => string;
  /** Unit shown in the value chip of a slider. */
  unit?: string;
  /** − / + stepper instead of a slider or dropdown. */
  stepper?: boolean;
  /** Full-width live drawing above the control. */
  draw?: (v: Value) => SVGSVGElement;
  /** Caption under the drawing. */
  drawCaption?: (v: number) => string;
  /** Extra sentence for the ⓘ popover. */
  note?: string;
}

export const FIELD_HINTS: Record<string, FieldHint> = {
  Length_Units: { label: "Length", stepper: true, readout: (v) => `${v} × 42 mm = ${v * 42} mm` },
  Height_Units: { label: "Height", stepper: true, readout: (v) => `${v * 7} mm below the baseplate` },
  Clip_Flare: {
    label: "Clip flare", unit: "°", draw: clipFlare,
    drawCaption: (v) => (v > 0 ? "Slits free the wall under each clip" : "Straight clips, solid walls"),
    note: "The drawing is a section of the channel, with the lean exaggerated 3 times so small angles show.",
  },
  Slot_Length: { label: "Slot length", unit: " mm" },
  Width_Units: { label: "Width", stepper: true, readout: (v) => `${v} × 42 mm = ${v * 42} mm` },
  From_Units: { label: "Start width", stepper: true, readout: (v) => `${v} × 42 mm = ${v * 42} mm` },
  To_Units: { label: "End width", stepper: true, readout: (v) => `${v} × 42 mm = ${v * 42} mm` },
  Align: { label: "Straight side" },
  Start_Width: { label: "Start width", stepper: true, readout: (v) => `${v} × 42 mm = ${v * 42} mm` },
  End_Width: { label: "Straight-on width", stepper: true, readout: (v) => `${v} × 42 mm = ${v * 42} mm` },
  Turn_Width: { label: "Turn width", stepper: true, readout: (v) => `${v} × 42 mm = ${v * 42} mm` },
  Branch_Width: { label: "Branch width", stepper: true, readout: (v) => `${v} × 42 mm = ${v * 42} mm` },
  Right_Width: { label: "Right arm width", stepper: true, readout: (v) => `${v} × 42 mm = ${v * 42} mm` },
  Left_Width: { label: "Left arm width", stepper: true, readout: (v) => `${v} × 42 mm = ${v * 42} mm` },
  Arm_Units: { label: "Arm length", stepper: true, readout: (v) => `${v} × 42 mm = ${v * 42} mm` },
  Hole_Shape: { label: "Cable hole" },
  Hole_Size: { label: "Hole width", unit: " mm" },
  Hole_Height: { label: "Hole height", unit: " mm", note: "0 = same as the width. Circles stay round." },
  Hole_Lift: { label: "Hole centre above the floor", unit: " mm", note: "0 = halfway up the wall." },
  Slot_Width: { label: "Slot width", unit: " mm", note: "A Schuko plug face is about 36.5 mm across: it needs a 2-unit-wide channel." },
  Cutout_Height: { label: "Cutout height", unit: " mm" },
  Cutout_Radius: { label: "Corner radius", unit: " mm" },
  Cutout_Width: { label: "Cutout width", unit: " mm", note: "To add or remove a cutout, click a side wall between clips in the 3D preview." },
  Cutouts_Left: { label: "Left wall cutouts", note: "Easier: click a side wall between clips in the 3D view to add or remove a cutout." },
  Cutouts_Right: { label: "Right wall cutouts", note: "Easier: click a side wall between clips in the 3D view to add or remove a cutout." },
};

// ------------------------------------------------------------------ ⓘ popover

/** An ⓘ button whose text pops over on hover or focus. The popover is
 *  fixed-positioned so the scrolling sidebar doesn't clip it. */
export function infoButton(text: string): HTMLElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "info";
  btn.setAttribute("aria-label", text);
  btn.textContent = "i";
  const tip = document.createElement("div");
  tip.className = "pop";
  tip.textContent = text;
  const show = () => {
    hidePopovers();
    document.body.appendChild(tip);
    const r = btn.getBoundingClientRect();
    tip.style.left = `${Math.min(window.innerWidth - 268, Math.max(8, r.left - 12))}px`;
    tip.style.top = `${r.bottom + 8}px`;
  };
  const hide = () => tip.remove();
  btn.addEventListener("mouseenter", show);
  btn.addEventListener("focus", show);
  btn.addEventListener("mouseleave", hide);
  btn.addEventListener("blur", hide);
  return btn;
}

/** Remove any open popover (e.g. when the form is rebuilt under the pointer). */
export const hidePopovers = () => document.querySelectorAll("body > .pop").forEach((e) => e.remove());
