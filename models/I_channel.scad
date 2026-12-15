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

/*[Hidden]*/
pitch = 42;          // Gridfinity cell
z_pitch = 7;         // Gridfinity height unit
clearance = 0.25;    // per side, as a Gridfinity bin
end_gap = 0.25;      // per end, so channels butt together on the grid
wall = 2;
floor_t = 2;
bottom_chamfer = 1.5;
clip_len = 32;       // along the channel: most of the socket's straight side (34 mm between its rounded corners)
clip_t = 1.5;        // thickness of the clip tab
clip_fit = 0.1;      // gap between clip and socket wall when straight
slit_w = 0.8;
slit_gap = 1;        // wall left on each side of the clip inside the slits

// Gridfinity baseplate socket, from its open face towards the desk:
// 2.15 at 45 deg, 1.8 straight, 0.7 at 45 deg (https://gridfinity.xyz/specification/)
sock_top = 2.15;
sock_mid = 1.8;
sock_low = 0.7;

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
  h2 = sock_top + sock_mid;
  h3 = sock_top + sock_mid + sock_low - 0.3;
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

module channel() {
  difference() {
    along_y(0, len) u_profile();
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
