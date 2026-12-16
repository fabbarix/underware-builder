// Shared geometry for the Underware junctions (L, T, X) and the end cap.
// MIT licence, see LICENSE. Plain OpenSCAD (no libraries).
//
// The including part file sets the Customizer parameters this file reads:
// Arm_Units, Height_Units, Clip_Flare, Floor_Slots, Slot_Length, Slot_Width,
// Cutouts, Cutout_Width, Cutout_Height, Cutout_Radius.
// Clips, walls and floor match models/I_channel.scad, so the parts line up.

uw_pitch = 42;
uw_clearance = 0.25;
uw_wall = 2;
uw_floor = 2;
uw_chamfer = 1.5;
uw_fillet = 6;          // radius of the inside corners where arms meet the hub
uw_clip_len = 32;
uw_clip_t = 1.5;
uw_clip_fit = 0.1;
uw_sock_top = 2.15;
uw_clip_top = 4 - 0.3;  // open-frame baseplate socket depth, less 0.3
uw_slit_w = 0.8;
uw_slit_gap = 1;

function uw_H() = Height_Units * 7;
function uw_slit_depth() = max(4, min(12, uw_H() - uw_floor - 3));

// ------------------------------------------------------------------ clips
// Local frame of a straight run of width w (units): x across from its centre, z up.
module uw_clip_profile(w) {
  H = uw_H();
  w0 = w * uw_pitch / 2 - uw_clearance;
  wi = w0 - uw_wall;
  xs = w * uw_pitch / 2 - uw_sock_top - uw_clip_fit;
  h3 = uw_clip_top;
  h2 = h3 - 0.2;
  xin = xs - uw_clip_t;
  polygon([
    [w0, H - 0.01], [w0, H], [xs, H + uw_sock_top], [xs, H + h2], [xs - (h3 - h2), H + h3],
    [xin, H + h3], [xin, H], [wi, H - (wi - xin)], [wi, H - 0.01],
  ]);
}

module uw_flap_profile(w, clip = false) {
  H = uw_H();
  wi = w * uw_pitch / 2 - uw_clearance - uw_wall;
  z0 = H - uw_slit_depth();
  translate([wi, z0]) rotate(-Clip_Flare) translate([-wi, -z0]) {
    if (clip) uw_clip_profile(w);
    else translate([wi, z0 - 0.5]) square([uw_wall, uw_slit_depth() + 0.5]);
  }
}

module uw_along_y(y, l) {
  translate([0, y, 0]) rotate([90, 0, 0]) linear_extrude(l, center = true) children();
}

// A clip pair centred at y on a run of width w; with a flare, the flap leans out.
module uw_clip_pair(w, y) {
  flap = uw_clip_len + 2 * uw_slit_gap;
  for (s = [-1, 1]) mirror([s < 0 ? 1 : 0, 0, 0])
    if (Clip_Flare > 0) {
      uw_along_y(y, flap) uw_flap_profile(w);
      uw_along_y(y, uw_clip_len) uw_flap_profile(w, clip = true);
    } else uw_along_y(y, uw_clip_len) uw_clip_profile(w);
}

module uw_clip_slits(w, y) {
  H = uw_H();
  flap = uw_clip_len + 2 * uw_slit_gap;
  if (Clip_Flare > 0)
    for (s = [-1, 1]) mirror([s < 0 ? 1 : 0, 0, 0])
      translate([w * uw_pitch / 2 - uw_clearance - uw_wall - 0.01, y - flap / 2 - uw_slit_w, H - uw_slit_depth()])
        cube([uw_wall + 1, flap + 2 * uw_slit_w, uw_slit_depth() + 1]);
}

// ------------------------------------------------------------------ floor slots, cutouts
module uw_rounded_rect(l, w, r, depth) {
  hull() for (sx = [-1, 1], sy = [-1, 1]) translate([sx * (w / 2 - r), sy * (l / 2 - r), 0]) cylinder(r = r, h = depth, center = true, $fn = 24);
}

function uw_slot_l() = min(Slot_Length, uw_pitch - 8);

// Slot in one unit of a run of width w, centred at y.
module uw_run_slot(w, y) {
  wi = w * uw_pitch / 2 - uw_clearance - uw_wall;
  l = uw_slot_l();
  sw = min(Slot_Width, 2 * wi - 8);
  translate([0, y, 0]) uw_rounded_rect(l, sw, min(6, sw / 2 - 0.01, l / 2 - 0.01), 2 * uw_floor + 2);
}

// Notch down from the rim through a wall whose outside faces +x at x = 0, centred at y.
module uw_notch(y) {
  H = uw_H();
  cw = min(Cutout_Width, uw_pitch - 8);
  ch = min(Cutout_Height, H - uw_floor - 3);
  cr = max(0.01, min(Cutout_Radius, cw / 2 - 0.01, ch - 0.01));
  translate([-uw_wall / 2, y, 0]) {
    hull() for (s = [-1, 1]) translate([0, s * (cw / 2 - cr), H - ch + cr]) rotate([0, 90, 0]) cylinder(r = cr, h = uw_wall + 2, center = true, $fn = 24);
    translate([-(uw_wall + 2) / 2, -cw / 2, H - ch + cr]) cube([uw_wall + 2, cw, ch]);
  }
}

// ------------------------------------------------------------------ junction
// arms: list of [side, width] with side "S" (start, -y), "N" (+y), "E" (+x) or "W" (-x).
// The hub is as wide as the widest arm on each axis; each arm is centred on its side
// of the hub (half a unit towards the origin when the difference is odd), Arm_Units long.

function uw_arm(arms, side) = [for (a = arms) if (a[0] == side) a[1]];
function uw_has(arms, side) = len(uw_arm(arms, side)) > 0;
function uw_w(arms, side) = uw_has(arms, side) ? max(1, uw_arm(arms, side)[0]) : 0;
function uw_hub(arms) = [
  max(1, uw_w(arms, "S"), uw_w(arms, "N")),
  max(1, uw_w(arms, "E"), uw_w(arms, "W")),
];
// first cell of an arm along its hub side
function uw_shift(arms, side) = let(h = uw_hub(arms), span = side == "S" || side == "N" ? h[0] : h[1]) floor((span - uw_w(arms, side)) / 2);

// [outer end centre (x, y) in mm, rotation that points local +y into the hub]
function uw_arm_frame(arms, side) = let(
  h = uw_hub(arms), A = Arm_Units, w = uw_w(arms, side), s = uw_shift(arms, side),
  c = (s + w / 2) * uw_pitch
) side == "S" ? [[c, -A * uw_pitch], 0]
  : side == "N" ? [[c, (h[1] + A) * uw_pitch], 180]
  : side == "E" ? [[(h[0] + A) * uw_pitch, c], 90]
  : [[-A * uw_pitch, c], -90];

module uw_in_arm(arms, side) {
  f = uw_arm_frame(arms, side);
  translate([f[0][0], f[0][1], 0]) rotate(f[1]) children();
}

// Grid outline of the hub and arms, arms stretched by ext past their open ends.
module uw_grid_outline(arms, ext = 0) {
  h = uw_hub(arms);
  A = Arm_Units;
  square([h[0] * uw_pitch, h[1] * uw_pitch]);
  for (a = arms) uw_in_arm(arms, a[0]) translate([-a[1] * uw_pitch / 2, -ext]) square([a[1] * uw_pitch, A * uw_pitch + ext + 0.01]);
}

// Part outline: clearance all round, rounded inside corners.
module uw_outline(arms, ext = 0) {
  offset(delta = -uw_clearance) offset(r = -uw_fillet, $fn = 32) offset(delta = uw_fillet) uw_grid_outline(arms, ext);
}

// Clip units: from each arm's open end, every other unit.
function uw_is_clip(i) = i % 2 == 0;

module uw_junction(arms) {
  H = uw_H();
  A = Arm_Units;
  h = uw_hub(arms);
  c = uw_chamfer;
  difference() {
    union() {
      // bottom chamfer in three steps, square at the open ends
      for (k = [0 : 2]) translate([0, 0, k * c / 3]) linear_extrude(c / 3 + 0.01)
        intersection() { offset(delta = -(c - (k + 0.5) * c / 3)) uw_outline(arms, ext = 5); uw_outline(arms); }
      translate([0, 0, c]) linear_extrude(H - c) uw_outline(arms);
    }
    translate([0, 0, uw_floor]) linear_extrude(H) offset(r = -uw_wall, $fn = 24) uw_outline(arms);
    // open arm ends
    for (a = arms) uw_in_arm(arms, a[0]) translate([-a[1] * uw_pitch / 2 + uw_clearance + uw_wall + 0.01, -1, uw_floor]) cube([a[1] * uw_pitch - 2 * (uw_clearance + uw_wall) - 0.02, uw_wall + 2, H]);
    // floor slots
    if (Floor_Slots != "none") {
      for (a = arms, i = [0 : A - 1]) if (Floor_Slots == "all" || !uw_is_clip(i)) uw_in_arm(arms, a[0]) uw_run_slot(a[1], (i + 0.5) * uw_pitch);
      l = uw_slot_l();
      sw = min(Slot_Width, uw_pitch - 8);
      for (x = [0 : h[0] - 1], y = [0 : h[1] - 1]) translate([(x + 0.5) * uw_pitch, (y + 0.5) * uw_pitch, 0]) uw_rounded_rect(l, sw, min(6, sw / 2 - 0.01, l / 2 - 0.01), 2 * uw_floor + 2);
    }
    // side cutouts
    if (Cutouts == "arms" || Cutouts == "all")
      for (a = arms, i = [0 : A - 1]) if (!uw_is_clip(i)) uw_in_arm(arms, a[0])
        for (s = [-1, 1]) mirror([s < 0 ? 1 : 0, 0, 0]) translate([a[1] * uw_pitch / 2 - uw_clearance, 0, 0]) uw_notch((i + 0.5) * uw_pitch);
    if (Cutouts == "hub" || Cutouts == "all") uw_hub_cutouts(arms);
    for (a = arms, i = [0 : A - 1]) if (uw_is_clip(i)) uw_in_arm(arms, a[0]) uw_clip_slits(a[1], (i + 0.5) * uw_pitch);
  }
  for (a = arms, i = [0 : A - 1]) if (uw_is_clip(i)) uw_in_arm(arms, a[0]) uw_clip_pair(a[1], (i + 0.5) * uw_pitch);
}

// One notch in every outer wall cell of the hub that no arm opens onto, keeping clear of the corners.
module uw_hub_cutouts(arms) {
  h = uw_hub(arms);
  free = function(side, i) !uw_has(arms, side) || i < uw_shift(arms, side) || i >= uw_shift(arms, side) + uw_w(arms, side);
  for (i = [0 : h[0] - 1]) {
    if (free("S", i)) translate([(i + 0.5) * uw_pitch, uw_clearance, 0]) rotate(-90) uw_notch(0);
    if (free("N", i)) translate([(i + 0.5) * uw_pitch, h[1] * uw_pitch - uw_clearance, 0]) rotate(90) uw_notch(0);
  }
  for (i = [0 : h[1] - 1]) {
    if (free("W", i)) translate([uw_clearance, (i + 0.5) * uw_pitch, 0]) rotate(180) uw_notch(0);
    if (free("E", i)) translate([h[0] * uw_pitch - uw_clearance, (i + 0.5) * uw_pitch, 0]) uw_notch(0);
  }
}

// Bounding box of a junction in mm: [[x0, y0], [x1, y1]] of its grid footprint.
function uw_bounds(arms) = let(h = uw_hub(arms), A = Arm_Units) [
  [uw_has(arms, "W") ? -A * uw_pitch : 0, uw_has(arms, "S") ? -A * uw_pitch : 0],
  [(h[0] + (uw_has(arms, "E") ? A : 0)) * uw_pitch, (h[1] + (uw_has(arms, "N") ? A : 0)) * uw_pitch],
];

// Centred on the middle of its grid footprint, like the other parts.
module uw_junction_part(arms) {
  b = uw_bounds(arms);
  translate([-(b[0][0] + b[1][0]) / 2, -(b[0][1] + b[1][1]) / 2, 0]) uw_junction(arms);
}
