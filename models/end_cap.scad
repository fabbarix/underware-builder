// Gridfinity end cap for the Underware desk planner: closes the end of a channel.
// MIT licence, see LICENSE. Plain OpenSCAD; shared clips in lib/junction.scad.
// One unit long, open at the start, with an optional cable hole in the end wall.

/*[Cap]*/
// Width in Gridfinity units (42 mm each), to match the channel it closes
Width_Units = 1; // [1:1:4]
// Height below the baseplate in Gridfinity height units (7 mm each)
Height_Units = 6; // [2:2 units = 14 mm, 3:3 units = 21 mm, 4:4 units = 28 mm, 5:5 units = 35 mm, 6:6 units = 42 mm, 7:7 units = 49 mm, 8:8 units = 56 mm, 9:9 units = 63 mm, 10:10 units = 70 mm]
// Outward lean of the clips in degrees. 0 = straight clips, no slits.
Clip_Flare = 0; // [0:0.5:5]

/*[Cable hole]*/
// Hole through the end wall for a cable to leave the channel
Hole_Shape = "circle"; // [none:No hole, circle:Circle, squircle:Squircle, square:Square]
// Hole width in mm. Capped to fit the end wall.
Hole_Size = 20; // [6:1:150]
// Hole height in mm (circles stay round, so this only changes squares and squircles). 0 = same as the width.
Hole_Height = 0; // [0:1:60]
// Height of the hole's centre above the floor, in mm. 0 = halfway up the wall.
Hole_Lift = 0; // [0:1:60]

/*[Floor slots]*/
// A slot through the floor. The cap's only unit holds the clips, so "between clips" leaves it solid.
Floor_Slots = "between"; // [between:Between clips only, all:Every unit, none:No slots]
// Slot length in mm. Capped to leave at least 4 mm of floor all round.
Slot_Length = 34; // [10:1:34]
// Slot width in mm. Capped to leave at least 4 mm of floor along each wall.
Slot_Width = 37; // [10:0.5:150]

/*[Hidden]*/
include <underware/junction.scad>

W = Width_Units;
H = uw_H();
P = uw_pitch;
corner_r = 6;   // outer corners of the end wall, seen from above
y0 = -P / 2 + uw_clearance;   // open end (same gap as a channel end)
y1 = P / 2 - uw_clearance;    // outside of the end wall
x0 = W * P / 2 - uw_clearance;

module outline(ext = 0) {
  hull() {
    translate([-x0, y0 - ext]) square([2 * x0, 1]);
    for (s = [-1, 1]) translate([s * (x0 - corner_r), y1 - corner_r]) circle(r = corner_r, $fn = 32);
  }
}

// inner size of the end wall and the hole that fits in it
wall_w = 2 * (x0 - uw_wall) - 8;
wall_h = H - uw_floor - 4;
hw = min(Hole_Size, wall_w);
hh = min(Hole_Shape == "circle" ? hw : Hole_Height > 0 ? Hole_Height : hw, wall_h);
hd = Hole_Shape == "circle" ? min(hw, hh) : 0;
lift = Hole_Lift > 0 ? Hole_Lift : (H - uw_floor) / 2;
zc = min(max(uw_floor + lift, uw_floor + 2 + hh / 2), H - 2 - hh / 2);

module hole2d() {
  if (Hole_Shape == "circle") circle(d = hd, $fn = 64);
  else if (Hole_Shape == "square") offset(r = 1, $fn = 16) square([hw - 2, hh - 2], center = true);
  else if (Hole_Shape == "squircle") // superellipse, exponent 4
    polygon([for (i = [0 : 71]) let(t = i * 5, c = cos(t), s = sin(t))
      [hw / 2 * sign(c) * pow(abs(c), 0.5), hh / 2 * sign(s) * pow(abs(s), 0.5)]]);
}

module cap() {
  c = uw_chamfer;
  difference() {
    union() {
      for (k = [0 : 2]) translate([0, 0, k * c / 3]) linear_extrude(c / 3 + 0.01)
        intersection() { offset(delta = -(c - (k + 0.5) * c / 3)) outline(ext = 5); outline(); }
      translate([0, 0, c]) linear_extrude(H - c) outline();
    }
    translate([0, 0, uw_floor]) linear_extrude(H) offset(r = -uw_wall, $fn = 24) outline(ext = 5);
    if (Hole_Shape != "none") translate([0, y1 + 1, zc]) rotate([90, 0, 0]) linear_extrude(uw_wall + 4) hole2d();
    if (Floor_Slots == "all") uw_run_slot(W, -uw_wall / 2);
    uw_clip_slits(W, 0);
  }
  uw_clip_pair(W, 0);
}

cap();
