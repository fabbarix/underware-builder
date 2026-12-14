// Gridfinity adapter for Monokini / Underware channels.
// Replaces the openGrid snap grips with Gridfinity bin feet (42 mm pitch) that
// press into a Gridfinity baseplate screwed under the desk, like a plain bin.
// Dimensions follow https://gridfinity.xyz/specification/ (see gridfinity_constants).
//
// Usage inside a part file (board side of the channel is +Z):
//   gf_underware(rim_z = H - 3.4, offset = [ox, oy]) <channel geometry>;
// rim_z   height of the channel rim (where the openGrid grips started).
// offset  where cell centres sit: [0, 0] or 21 on an axis with an even cell count.
// Feet go on every cell the channel covers; the cable slot through them is found
// from the channel walls at the rim, so open ends stay open.

gf_pitch = 42;
gf_foot_size = 41.5;          // bin foot outer size at its widest
gf_foot_radius = 3.75;
gf_foot_upper_taper = 2.15;
gf_foot_riser = 1.8;
gf_foot_lower_taper = 0.8;
gf_foot_height = gf_foot_upper_taper + gf_foot_riser + gf_foot_lower_taper; // 4.75
gf_magnet_d = 6.5;
gf_magnet_h = 2.4;
gf_magnet_offset = 13;        // magnet centres at +-13 mm from the cell centre

// Width of the cable slot left open through the feet.
GF_Slot_Width = 24;
// Channel wall thickness (Monokini snapWallThickness).
GF_Wall = 2;

module gf_rounded_square(size, r) {
  offset(r = r) square(size - 2 * r, center = true);
}

module gf_slab(size, r, z) {
  translate([0, 0, z]) linear_extrude(0.01) gf_rounded_square(size, r);
}

// One bin foot, wide end at z = 0, narrowing towards +Z (the baseplate).
module gf_foot(magnets = false) {
  s1 = gf_foot_size;
  s2 = s1 - 2 * gf_foot_upper_taper;
  s3 = s2 - 2 * gf_foot_lower_taper;
  r1 = gf_foot_radius;
  r2 = r1 - gf_foot_upper_taper;
  r3 = max(0.2, r2 - gf_foot_lower_taper);
  difference() {
    union() {
      hull() { gf_slab(s1, r1, 0); gf_slab(s2, max(0.2, r2), gf_foot_upper_taper); }
      hull() { gf_slab(s2, max(0.2, r2), gf_foot_upper_taper); gf_slab(s2, max(0.2, r2), gf_foot_upper_taper + gf_foot_riser); }
      hull() { gf_slab(s2, max(0.2, r2), gf_foot_upper_taper + gf_foot_riser); gf_slab(s3, r3, gf_foot_height - 0.01); }
    }
    if (magnets)
      for (x = [-1, 1], y = [-1, 1])
        translate([x * gf_magnet_offset, y * gf_magnet_offset, gf_foot_height - gf_magnet_h])
          cylinder(d = gf_magnet_d, h = gf_magnet_h + 1, $fn = 40);
  }
}

// 2D: the channel walls just below the rim.
module gf_walls(rim_z) {
  projection(cut = true) translate([0, 0, -(rim_z - 0.3)]) children();
}

module gf_underware(rim_z, offset = [0, 0], magnets = false, max_cells = 12) {
  inset = (gf_pitch - 1.6) / 2 - GF_Slot_Width / 2; // outer wall face to slot edge
  // Channel without the openGrid grips (they all sit above the rim).
  intersection() {
    children();
    translate([0, 0, -500 + rim_z + 0.01]) cube(1000, center = true);
  }
  // Feet, clipped to the channel outline (feet of cells the channel doesn't
  // cover fall outside it), with the cable slot cut through.
  difference() {
    intersection() {
      for (i = [-max_cells : max_cells], j = [-max_cells : max_cells])
        translate([offset[0] + i * gf_pitch, offset[1] + j * gf_pitch, rim_z]) gf_foot(magnets);
      translate([0, 0, rim_z - 1]) linear_extrude(gf_foot_height + 2) projection() children();
    }
    translate([0, 0, rim_z - 1]) linear_extrude(gf_foot_height + 2)
      difference() {
        offset(delta = 1) projection() children();
        offset(delta = inset - GF_Wall) gf_walls(rim_z) children();
      }
  }
  // 45 degree shelves inside the channel so the feet print without support.
  step = 0.5;
  for (d = [0 : step : inset - GF_Wall])
    translate([0, 0, rim_z - d - step]) linear_extrude(step + 0.01)
      intersection() {
        projection() children();
        offset(delta = inset - GF_Wall - d) gf_walls(rim_z) children();
      }
}
