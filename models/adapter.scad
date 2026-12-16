// Gridfinity N to M adapter for the Underware desk planner: joins a channel N units
// wide to one M units wide. MIT licence, see LICENSE. Plain OpenSCAD (no libraries).
//
// The first and last unit are straight, with clips like models/I_channel.scad, so
// they line up with the channels on either side. In between, the side walls follow
// a smooth S-curve that leaves each straight end tangent to it.

/*[Adapter]*/
// Width at the start, in Gridfinity units (42 mm each)
From_Units = 1; // [1:1:4]
// Width at the end, in Gridfinity units
To_Units = 2; // [1:1:4]
// Length in Gridfinity units, including the straight first and last unit. Longer gives a gentler curve.
Length_Units = 3; // [3:1:8]
// Which side stays straight. Centred needs the widths to differ by an even number of units to stay on the grid; otherwise the narrow end sits half a unit to the left of centre.
Align = "left"; // [left:Left side straight, center:Centred, right:Right side straight]
// Height below the baseplate in Gridfinity height units (7 mm each)
Height_Units = 6; // [2:2 units = 14 mm, 3:3 units = 21 mm, 4:4 units = 28 mm, 5:5 units = 35 mm, 6:6 units = 42 mm, 7:7 units = 49 mm, 8:8 units = 56 mm, 9:9 units = 63 mm, 10:10 units = 70 mm]

// Outward lean of the clips in degrees. 0 = straight clips, no slits.
Clip_Flare = 0; // [0:0.5:5]

/*[Floor slots]*/
// Slots through the floor, one per unit: only in the curved units between the clips, in every unit, or none.
Floor_Slots = "between"; // [between:Between clips only, all:Every unit, none:No slots]
// Slot length along the adapter in mm. Capped to leave at least 4 mm of floor at each end of the unit.
Slot_Length = 34; // [10:1:34]
// Slot width in mm. It follows the curve and always leaves at least 4 mm of floor along each wall.
Slot_Width = 37; // [10:0.5:150]

/*[Hidden]*/
pitch = 42;
z_pitch = 7;
clearance = 0.25;
end_gap = 0.25;
wall = 2;
floor_t = 2;
bottom_chamfer = 1.5;
plate_depth = 4;
clip_len = 32;
clip_t = 1.5;
clip_fit = 0.1;
slit_w = 0.8;
slit_gap = 1;
sock_top = 2.15;
clip_top = plate_depth - 0.3;
steps = 48; // points along the curve

N = max(1, From_Units);
M = max(1, To_Units);
L = max(3, Length_Units);
H = Height_Units * z_pitch;
Wmax = max(N, M);
flap_len = clip_len + 2 * slit_gap;
slit_depth = max(4, min(12, H - floor_t - 3));

// Grid coordinates: x from 0 across the widest end, y from 0 along the adapter.
shift = function(w) Align == "left" ? 0 : Align == "right" ? Wmax - w : floor((Wmax - w) / 2);
lx = function(w) shift(w) * pitch;
rx = function(w) (shift(w) + w) * pitch;
y0 = end_gap;
y1 = L * pitch - end_gap;
ya = pitch;           // end of the straight first unit
yb = (L - 1) * pitch; // start of the straight last unit

// S-curve: cosine ease, so the walls leave each straight end tangent to it.
ease = function(t) (1 - cos(180 * t)) / 2;
edge = function(f0, f1, y) y <= ya ? f0 : y >= yb ? f1 : f0 + (f1 - f0) * ease((y - ya) / (yb - ya));
ys = [y0, for (i = [0 : steps]) ya + (yb - ya) * i / steps, y1];
left_x = function(y, inset = 0) edge(lx(N), lx(M), y) + clearance + inset;
right_x = function(y, inset = 0) edge(rx(N), rx(M), y) - clearance - inset;

module outline() {
  polygon(concat([for (y = ys) [right_x(y), y]], [for (i = [len(ys) - 1 : -1 : 0]) [left_x(ys[i]), ys[i]]]));
}

// Outer solid, lofted along the curve, with the bottom side edges chamfered like the I channel.
module outer() {
  c = bottom_chamfer;
  prof = function(y) let(l = left_x(y), r = right_x(y))
    [[l + c, y, 0], [r - c, y, 0], [r, y, c], [r, y, H], [l, y, H], [l, y, c]];
  n = len(ys);
  pts = [for (y = ys) each prof(y)];
  faces = [
    [5, 4, 3, 2, 1, 0],
    [for (j = [0 : 5]) (n - 1) * 6 + j],
    for (k = [0 : n - 2], j = [0 : 5]) [k * 6 + j, k * 6 + (j + 1) % 6, (k + 1) * 6 + (j + 1) % 6, (k + 1) * 6 + j],
  ];
  polyhedron(pts, faces, convexity = 4);
}

// One slot per unit, following the curve, with rounded corners.
slot_l = min(Slot_Length, pitch - 8);
module floor_slots() {
  if (Floor_Slots != "none")
    for (i = [0 : L - 1]) if (Floor_Slots == "all" || (i > 0 && i < L - 1))
      translate([0, 0, -1]) linear_extrude(floor_t + 2) offset(r = 3, $fn = 24) offset(delta = -3) intersection() {
        offset(delta = -(wall + 4)) outline();
        translate([-1, (i + 0.5) * pitch - slot_l / 2]) square([Wmax * pitch + 2, slot_l]);
        polygon(concat(
          [for (y = ys) [(left_x(y) + right_x(y)) / 2 + Slot_Width / 2, y]],
          [for (i = [len(ys) - 1 : -1 : 0]) [(left_x(ys[i]) + right_x(ys[i])) / 2 - Slot_Width / 2, ys[i]]]));
      }
}

// Clips: on the straight first and last unit, on both outer walls, as on the I channel.
// Local frame of a straight unit of width w: x across from its centre, z up.
module clip_profile(w) {
  w0 = w * pitch / 2 - clearance;
  wi = w0 - wall;
  xs = w * pitch / 2 - sock_top - clip_fit;
  h1 = sock_top;
  h3 = clip_top;
  h2 = h3 - 0.2;
  xin = xs - clip_t;
  polygon([
    [w0, H - 0.01], [w0, H], [xs, H + h1], [xs, H + h2], [xs - (h3 - h2), H + h3],
    [xin, H + h3], [xin, H], [wi, H - (wi - xin)], [wi, H - 0.01],
  ]);
}

module flap_profile(w, clip = false) {
  wi = w * pitch / 2 - clearance - wall;
  z0 = H - slit_depth;
  translate([wi, z0]) rotate(-Clip_Flare) translate([-wi, -z0]) {
    if (clip) clip_profile(w);
    else translate([wi, z0 - 0.5]) square([wall, slit_depth + 0.5]);
  }
}

module along_y(y, l) {
  translate([0, y, 0]) rotate([90, 0, 0]) linear_extrude(l, center = true) children();
}

ends = [[N, pitch / 2], [M, (L - 0.5) * pitch]];
centre_x = function(w) (lx(w) + rx(w)) / 2;

module slits() {
  if (Clip_Flare > 0)
    for (e = ends, s = [-1, 1]) translate([centre_x(e[0]), 0, 0]) mirror([s < 0 ? 1 : 0, 0, 0])
      translate([e[0] * pitch / 2 - clearance - wall - 0.01, e[1] - flap_len / 2 - slit_w, H - slit_depth])
        cube([wall + 1, flap_len + 2 * slit_w, slit_depth + 1]);
}

module clips() {
  for (e = ends, s = [-1, 1]) translate([centre_x(e[0]), 0, 0]) mirror([s < 0 ? 1 : 0, 0, 0])
    if (Clip_Flare > 0) {
      along_y(e[1], flap_len) flap_profile(e[0]);
      along_y(e[1], clip_len) flap_profile(e[0], clip = true);
    } else along_y(e[1], clip_len) clip_profile(e[0]);
}

module adapter() {
  difference() {
    outer();
    translate([0, 0, floor_t]) linear_extrude(H) offset(r = -wall, $fn = 24) outline();
    // open ends
    translate([-1, -1, floor_t]) cube([Wmax * pitch + 2, y0 + wall + 1, H]);
    translate([-1, y1 - wall, floor_t]) cube([Wmax * pitch + 2, wall + 2, H]);
    floor_slots();
    slits();
  }
  clips();
}

// Centred on the origin, like the I channel.
translate([-Wmax * pitch / 2, -L * pitch / 2, 0]) adapter();
