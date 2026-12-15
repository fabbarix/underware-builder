// Gridfinity adapter for Monokini / Underware channels.
// Replaces the openGrid snap grips with Gridfinity bin feet (42 mm pitch) that
// press into a Gridfinity baseplate screwed under the desk, like a plain bin.
// Dimensions follow https://gridfinity.xyz/specification/ (see gridfinity_constants).
//
// Usage inside a part file (board side of the channel is +Z):
//   gf_underware(rim_z = H - 3.4, offset = [ox, oy], every = 2) <channel geometry>;
// The part file must stub out its openGrid grip modules.
// rim_z   height of the channel rim (where the openGrid grips started).
// offset  where cell centres sit: [0, 0] or 21 on an axis with an even cell count.
// every   a foot on every Nth cell (2 = one empty cell between feet).
// Feet go on the cells the channel covers, built up from the channel walls at the
// rim, so the channel stays open for cables and open ends stay open.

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

// Two-pass rendering (used by the web app): deriving the walls from the part
// inside the same run nests too deep for a browser worker's stack, and repeats
// the part's evaluation several times. Pass 1 runs with GF_Walls_Only = true and
// exports the walls as DXF; pass 2 reads them back with GF_Walls_File.
GF_Walls_Only = false;
GF_Walls_File = "";

// 2D: the channel walls just below the rim.
module gf_walls(rim_z) {
  if (GF_Walls_File != "") import(GF_Walls_File);
  else projection(cut = true) translate([0, 0, -(rim_z - 0.3)]) children();
}

// 2D: the channel's outline, closed between its walls. Much cheaper than
// projection() of the whole part.
module gf_outline(rim_z) {
  r = gf_pitch / 2;
  offset(delta = -r) offset(r = r, $fn = 32) gf_walls(rim_z) children();
}

module gf_underware(rim_z, offset = [0, 0], magnets = false, max_cells = 12, every = 1) {
  fh = gf_foot_height;
  if (GF_Walls_Only) projection(cut = true) translate([0, 0, -(rim_z - 0.3)]) children();
  else {
    // The part files stub out the openGrid grips, so the channel is used as is.
    children();
    // Feet on the channel walls. Their inner faces step in at about 45 degrees from the
    // top of the walls, so they print without support and leave the channel open
    // for cables. Clipping to the channel outline drops feet on cells it doesn't cover.
    intersection() {
      for (i = [-max_cells : max_cells], j = [-max_cells : max_cells])
        if (((i + j + 1) % every + every) % every == 0) // skip the centre cell, which is often a junction
        translate([offset[0] + i * gf_pitch, offset[1] + j * gf_pitch, rim_z]) gf_foot(magnets);
      // Three steps approximate the 45 degree lean (each step overhangs ~1.6 mm).
      for (k = [1 : 3])
        translate([0, 0, rim_z + (k - 1) * fh / 3 - (k == 1 ? 0.01 : 0)])
          linear_extrude(fh / 3 + 0.02) offset(delta = k * fh / 3) gf_walls(rim_z) children();
      translate([0, 0, rim_z - 1]) linear_extrude(fh + 2) gf_outline(rim_z) children();
    }
  }
}
