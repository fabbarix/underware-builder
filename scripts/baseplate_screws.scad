
// ---------------------------------------------------------------------------
// Underware addition (MIT), appended by scripts/setup.mjs: screw holes where
// cells meet, so no cell is used up by a screw. Countersunk from the socket
// side (the room side once the plate is under the desk).
//   - every point where four cells of the plate meet;
//   - a plate one cell wide or deep has none, so it gets one in the middle of
//     each wall between two cells instead; a single cell gets a centre hole.
// The wrapper call is inserted in front of the plate loop above.

/* [Hidden] */
// With Connector_Only: print only the straight-wall clip that joins tiles at a seam.
Clip_Seam_Only = false;
Intersection_Screws_Enabled = false;
Intersection_Screw_Diameter = 3.5;
Intersection_Screw_Head = 7;
// top of the frame (socket side) of the plain open-frame plate this is used with
Intersection_Screw_Top = 4;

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

module uw_intersection_screws() {
  if (!Intersection_Screws_Enabled || Connector_Only) children();
  else {
    nx = calcDimensionWidth(Width);
    ny = calcDimensionDepth(Depth);
    d = Intersection_Screw_Diameter;
    h = Intersection_Screw_Head;
    difference() {
      children();
      for (pt = uw_screw_points(nx, ny)) translate([pt.x, pt.y, 0]) {
        translate([0, 0, -1]) cylinder(d = d, h = 100, $fn = 24);
        // countersink at the top of the frame (the socket side)
        translate([0, 0, Intersection_Screw_Top - (h - d) / 2]) cylinder(d1 = d, d2 = h + 0.02, h = (h - d) / 2 + 0.01, $fn = 32);
        translate([0, 0, Intersection_Screw_Top]) cylinder(d = h + 0.02, h = 50, $fn = 32);
      }
    }
  }
}
