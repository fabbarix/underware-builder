
// ---------------------------------------------------------------------------
// Underware addition (MIT), appended by scripts/setup.mjs: screw holes where
// cells meet, so no cell is used up by a screw. Countersunk from the socket
// side (the room side once the plate is under the desk).
//   - every point where four cells of the plate meet;
//   - a plate one cell wide or deep has none, so it gets one in the middle of
//     each wall between two cells instead; a single cell gets a centre hole.
// It also adds joints between tiles (Uw_Joint): round pegs or flat biscuits,
// slotted into the side faces of both tiles where an inner wall meets the tile's
// edge, where the frame is a full wall thick, so they work on the plain open
// frame. Connector_Only with Uw_Joint_Only prints one peg or biscuit.
// The wrapper call is inserted in front of the plate loop above.

/* [Hidden] */
// With Connector_Only: print only the straight-wall clip that joins tiles at a seam.
Clip_Seam_Only = false;
Intersection_Screws_Enabled = false;
Intersection_Screw_Diameter = 3.5;
Intersection_Screw_Head = 7;
// top of the frame (socket side) of the plain open-frame plate this is used with
Intersection_Screw_Top = 4;
Uw_Joint = "none";          // none, peg, biscuit
Uw_Joint_Only = false;
Uw_Joint_Clearance = 0.15;  // per side, between the piece and its hole
Uw_Peg_Diameter = 2.4;
Uw_Peg_Depth = 4.5;         // hole depth into each tile
Uw_Peg_Z = 1.3;             // hole centre above the plate's back face
Uw_Biscuit_Size = [11.4, 3.2, 1.4]; // across the seam, along it, thick
Uw_Biscuit_Z = 0.3;         // bottom of the slot above the plate's back face

function uw_cell_on(i, j, nx, ny) =
  i >= 0 && j >= 0 && i < nx && j < ny &&
  (!Custom_Grid_Enabled || ([xpos1, xpos2, xpos3, xpos4, xpos5, xpos6, xpos7][i][j] == 1));

// [x, y] of every screw, plate centred on the origin.
function uw_screw_points(nx, ny) =
  let(
    p = pitch.x, x0 = -nx * p / 2, y0 = -ny * p / 2,
    meet = [for (i = [1 : max(1, nx - 1)], j = [1 : max(1, ny - 1)])
      if (i < nx && j < ny && uw_cell_on(i - 1, j - 1, nx, ny) && uw_cell_on(i, j - 1, nx, ny) && uw_cell_on(i - 1, j, nx, ny) && uw_cell_on(i, j, nx, ny))
        [x0 + i * p, y0 + j * p]],
    walls = [
      for (i = [1 : max(1, nx - 1)], j = [0 : ny - 1]) if (i < nx && uw_cell_on(i - 1, j, nx, ny) && uw_cell_on(i, j, nx, ny)) [x0 + i * p, y0 + (j + 0.5) * p],
      for (i = [0 : nx - 1], j = [1 : max(1, ny - 1)]) if (j < ny && uw_cell_on(i, j - 1, nx, ny) && uw_cell_on(i, j, nx, ny)) [x0 + (i + 0.5) * p, y0 + j * p]],
    single = [for (i = [0 : nx - 1], j = [0 : ny - 1]) if (uw_cell_on(i, j, nx, ny)) [x0 + (i + 0.5) * p, y0 + (j + 0.5) * p]]
  )
  len(meet) ? meet : len(walls) ? walls : single;

// [x, y, angle] of every peg hole: where an inner wall meets the edge, pointing out.
function uw_peg_points(nx, ny) =
  let(p = pitch.x, x0 = -nx * p / 2, y0 = -ny * p / 2, on = function(i, j) uw_cell_on(i, j, nx, ny))
  [
    // bottom (-y) and top (+y) edges: corner between cells i and i + 1
    for (i = [0 : nx - 2], j = [0 : ny - 1], s = [-1, 1])
      if (on(i, j) && on(i + 1, j) && !on(i, j + s) && !on(i + 1, j + s))
        [x0 + (i + 1) * p, y0 + (j + (s > 0 ? 1 : 0)) * p, s > 0 ? 90 : -90],
    // left (-x) and right (+x) edges: corner between cells j and j + 1
    for (i = [0 : nx - 1], j = [0 : ny - 2], s = [-1, 1])
      if (on(i, j) && on(i, j + 1) && !on(i + s, j) && !on(i + s, j + 1))
        [x0 + (i + (s > 0 ? 1 : 0)) * p, y0 + (j + 1) * p, s > 0 ? 0 : 180],
  ];

// Stadium (rounded slot) shape, x across the seam.
module uw_stadium(l, w) {
  hull() for (s = [-1, 1]) translate([s * (l - w) / 2, 0]) circle(d = w, $fn = 24);
}

module uw_biscuit() {
  b = Uw_Biscuit_Size;
  c = 0.3; // chamfered edges so it slides in
  hull() {
    translate([0, 0, c]) linear_extrude(b.z - 2 * c) uw_stadium(b.x, b.y);
    linear_extrude(b.z) uw_stadium(b.x - 2 * c, b.y - 2 * c);
  }
}

module uw_joint_cut() {
  k = Uw_Joint_Clearance;
  if (Uw_Joint == "peg")
    translate([0, 0, Uw_Peg_Z]) rotate([0, 90, 0])
      translate([0, 0, -Uw_Peg_Depth]) cylinder(d = Uw_Peg_Diameter + 2 * k, h = Uw_Peg_Depth + 1, $fn = 24);
  if (Uw_Joint == "biscuit") {
    b = Uw_Biscuit_Size;
    translate([0, 0, Uw_Biscuit_Z - k]) linear_extrude(b.z + 2 * k) uw_stadium(b.x + 2 * k, b.y + 2 * k);
  }
}

module uw_peg() {
  d = Uw_Peg_Diameter;
  l = 2 * Uw_Peg_Depth - 0.4;
  c = 0.4;
  // printed standing up, chamfered ends so it starts easily
  cylinder(d1 = d - 2 * c, d2 = d, h = c, $fn = 24);
  translate([0, 0, c]) cylinder(d = d, h = l - 2 * c, $fn = 24);
  translate([0, 0, l - c]) cylinder(d1 = d, d2 = d - 2 * c, h = c, $fn = 24);
}

module uw_intersection_screws() {
  if ((!Intersection_Screws_Enabled && Uw_Joint == "none") || Connector_Only) children();
  else {
    nx = calcDimensionWidth(Width);
    ny = calcDimensionDepth(Depth);
    d = Intersection_Screw_Diameter;
    h = Intersection_Screw_Head;
    difference() {
      children();
      if (Uw_Joint != "none")
        for (pt = uw_peg_points(nx, ny)) translate([pt.x, pt.y, 0]) rotate([0, 0, pt[2]]) uw_joint_cut();
      if (Intersection_Screws_Enabled)
      for (pt = uw_screw_points(nx, ny)) translate([pt.x, pt.y, 0]) {
        translate([0, 0, -1]) cylinder(d = d, h = 100, $fn = 24);
        // countersink at the top of the frame (the socket side)
        translate([0, 0, Intersection_Screw_Top - (h - d) / 2]) cylinder(d1 = d, d2 = h + 0.02, h = (h - d) / 2 + 0.01, $fn = 32);
        translate([0, 0, Intersection_Screw_Top]) cylinder(d = h + 0.02, h = 50, $fn = 32);
      }
    }
  }
}
