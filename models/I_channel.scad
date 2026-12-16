// Gridfinity I channel (straight) for the Underware desk planner.
// MIT licence, see LICENSE. Plain OpenSCAD (no libraries) so it renders in a second.
//
// The channel hangs under a standard Gridfinity baseplate screwed to the desk.
// Board side is +Z: the clips on top of the walls press into the baseplate's
// sockets like the edges of a bin foot. With a flare, the wall under each clip is
// cut free by two vertical slits and leans out, so the clip springs against the
// socket wall on its own while the rest of the channel stays straight.

/*[Channel]*/
// Length in Gridfinity units (42 mm each)
Length_Units = 3; // [1:1:12]
// Height below the baseplate in Gridfinity height units (7 mm each)
Height_Units = 6; // [2:2 units = 14 mm, 3:3 units = 21 mm, 4:4 units = 28 mm, 5:5 units = 35 mm, 6:6 units = 42 mm, 7:7 units = 49 mm, 8:8 units = 56 mm, 9:9 units = 63 mm, 10:10 units = 70 mm]

// Outward lean of the clips in degrees. 0 = straight clips, no slits.
Clip_Flare = 0; // [0:0.5:5]

/*[Slots]*/
// Where slots are cut through the channel, for cables to leave it or to save filament.
Slot_Face = "sides"; // [sides:Side walls, floor:Floor, both:Side walls and floor, none:No slots]
// Slots in each Gridfinity unit. 0 = no slots.
Slots_Per_Unit = 1; // [0:1:2]
// Length of a slot along the channel, in mm.
Slot_Length = 28; // [10:1:34]
// Height of a slot in mm (rounded ends). Side slots shrink to keep the wall under the clips solid.
Slot_Width = 10; // [4:1:16]

/*[Hidden]*/
pitch = 42;          // Gridfinity cell
z_pitch = 7;         // Gridfinity height unit
clearance = 0.25;    // per side, as a Gridfinity bin
end_gap = 0.25;      // per end, so channels butt together on the grid
wall = 2;
floor_t = 2;
bottom_chamfer = 1.5;
plate_depth = 4;     // socket depth of the open-frame baseplate (Gridfinity Extended, no base)
clip_len = 32;       // along the channel: most of the socket's straight side (34 mm between its rounded corners)
clip_t = 1.5;        // thickness of the clip tab
clip_fit = 0.1;      // gap between clip and socket wall when straight
slit_w = 0.8;
slit_gap = 1;        // wall left on each side of the clip inside the slits

// Gridfinity baseplate socket, from its open face towards the desk:
// 2.15 at 45 deg, then straight (https://gridfinity.xyz/specification/). The
// open-frame plate is only plate_depth deep, so the clip stops 0.3 mm short of the desk.
sock_top = 2.15;
clip_top = plate_depth - 0.3;

L = Length_Units;
H = Height_Units * z_pitch;
w0 = pitch / 2 - clearance;               // half outer width (20.75)
wi = w0 - wall;                           // half inner width
len = L * pitch - 2 * end_gap;
flap_len = clip_len + 2 * slit_gap;
slit_depth = max(4, min(12, H - floor_t - 3));

// 2D (x, z) profiles, right-hand side only where noted.
module u_profile() {
  polygon([
    [-w0 + bottom_chamfer, 0], [w0 - bottom_chamfer, 0], [w0, bottom_chamfer], [w0, H],
    [wi, H], [wi, floor_t], [-wi, floor_t], [-wi, H], [-w0, H], [-w0, bottom_chamfer],
  ]);
}

// Clip tab on the right wall, root at z = H. Its outer face follows the socket.
module clip_profile() {
  xs = pitch / 2 - sock_top - clip_fit;   // straight part of the socket, less fit gap
  h1 = sock_top;
  h3 = clip_top;
  h2 = h3 - 0.2;
  xin = xs - clip_t;
  polygon([
    [w0, H - 0.01], [w0, H], [xs, H + h1], [xs, H + h2], [xs - (h3 - h2), H + h3],
    [xin, H + h3], [xin, H], [wi, H - (wi - xin)], [wi, H - 0.01],
  ]);
}

// Wall piece cut free by the slits, with its clip, leaning out by Clip_Flare
// about the bottom of the slits.
module flap_profile(clip = false) {
  z0 = H - slit_depth;
  translate([wi, z0]) rotate(-Clip_Flare) translate([-wi, -z0]) {
    if (clip) clip_profile();
    else translate([wi, z0 - 0.5]) square([wall, slit_depth + 0.5]);
  }
}

// Extrude an (x, z) profile along Y, centred on y.
module along_y(y, l) {
  translate([0, y, 0]) rotate([90, 0, 0]) linear_extrude(l, center = true) children();
}

// Clip pairs on the first and last cell, and on every other cell from the start
// in between (one empty cell between clips). With an even length the last two
// cells both get clips; 1 or 2 units have a clip on every cell.
clip_cells = [for (i = [0 : L - 1]) if (i % 2 == 0 || i == L - 1) (i - (L - 1) / 2) * pitch];

// Slots: centred in each of the Slots_Per_Unit parts of every unit, with at least
// 7 mm of solid wall between them. Side slots stay 3 mm above the floor and well
// below the clips (6 mm under the rim, or 3 mm under the slits of a flared clip),
// so the wall that carries the clips stays stiff.
slot_n = Slots_Per_Unit;
slot_l = min(Slot_Length, pitch / max(1, slot_n) - 7);
side_lo = floor_t + bottom_chamfer + 2;
side_hi = Clip_Flare > 0 ? H - slit_depth - 3 : H - 6;
side_w = min(Slot_Width, side_hi - side_lo);
floor_w = min(Slot_Width, 2 * wi - 8);
slot_ys = [for (i = [0 : L - 1], k = [0 : max(0, slot_n - 1)]) (i - (L - 1) / 2) * pitch + (k + 0.5 - slot_n / 2) * pitch / max(1, slot_n)];

// Stadium slot, length along Y, width along the second axis, cut along the third.
module slot_shape(l, w, depth) {
  hull() for (s = [-1, 1]) translate([0, s * (l - w) / 2, 0]) cylinder(d = w, h = depth, center = true, $fn = 32);
}

module slots() {
  if (slot_n > 0 && Slot_Face != "none") {
    if ((Slot_Face == "sides" || Slot_Face == "both") && side_w >= 4)
      for (y = slot_ys) translate([0, y, (side_lo + side_hi) / 2]) rotate([0, 90, 0]) slot_shape(slot_l, side_w, 2 * w0 + 2);
    if ((Slot_Face == "floor" || Slot_Face == "both") && floor_w >= 4)
      for (y = slot_ys) translate([0, y, 0]) slot_shape(slot_l, floor_w, 2 * floor_t + 2);
  }
}

module channel() {
  difference() {
    along_y(0, len) u_profile();
    slots();
    if (Clip_Flare > 0)
      for (y = clip_cells, s = [-1, 1])
        mirror([s < 0 ? 1 : 0, 0, 0])
          translate([wi - 0.01, y - flap_len / 2 - slit_w, H - slit_depth])
            cube([wall + 1, flap_len + 2 * slit_w, slit_depth + 1]);
  }
  for (y = clip_cells, s = [-1, 1])
    mirror([s < 0 ? 1 : 0, 0, 0])
      if (Clip_Flare > 0) {
        along_y(y, flap_len) flap_profile();
        along_y(y, clip_len) flap_profile(clip = true);
      } else along_y(y, clip_len) clip_profile();
}

channel();
