// Gridfinity X junction (crossing) for the Underware desk planner. MIT licence, see LICENSE.
// Plain OpenSCAD; shared geometry in lib/junction.scad. Each arm can have its own width;
// the hub takes the widest, and narrower arms are centred on it with rounded inside corners.

/*[Widths]*/
// Width of the start arm, in Gridfinity units (42 mm each)
Start_Width = 1; // [1:1:4]
// Width of the arm straight ahead, in Gridfinity units (42 mm each)
End_Width = 1; // [1:1:4]
// Width of the right arm, in Gridfinity units (42 mm each)
Right_Width = 1; // [1:1:4]
// Width of the left arm, in Gridfinity units (42 mm each)
Left_Width = 1; // [1:1:4]

/*[Arms]*/
// Length of each arm in Gridfinity units, counted from the hub. Clips sit on the arm's last unit and every other unit back towards the hub.
Arm_Units = 1; // [1:1:6]
// Height below the baseplate in Gridfinity height units (7 mm each)
Height_Units = 6; // [2:2 units = 14 mm, 3:3 units = 21 mm, 4:4 units = 28 mm, 5:5 units = 35 mm, 6:6 units = 42 mm, 7:7 units = 49 mm, 8:8 units = 56 mm, 9:9 units = 63 mm, 10:10 units = 70 mm]
// Outward lean of the clips in degrees. 0 = straight clips, no slits.
Clip_Flare = 0; // [0:0.5:5]

/*[Floor slots]*/
// Slots through the floor: one per hub cell, plus arm units between clips; in every unit; or none.
Floor_Slots = "between"; // [between:Between clips only, all:Every unit, none:No slots]
// Slot length in mm. Capped to leave at least 4 mm of floor at each end of the unit.
Slot_Length = 34; // [10:1:34]
// Slot width in mm. Capped to leave at least 4 mm of floor along each wall.
Slot_Width = 37; // [10:0.5:150]

/*[Side cutouts]*/
// Where to notch the walls: the hub's outer walls (where no arm opens), the arm units between clips, both, or none.
Cutouts = "none"; // [none:No cutouts, hub:Hub outer walls, arms:Arm units between clips, all:Hub and arms]
// Width of a cutout, in mm.
Cutout_Width = 16; // [6:1:34]
// Height of a cutout, measured down from the rim, in mm.
Cutout_Height = 16; // [4:1:60]
// Radius of the cutout's bottom corners, in mm.
Cutout_Radius = 4; // [0:0.5:10]

/*[Hidden]*/
include <underware/junction.scad>

uw_junction_part([["S", Start_Width], ["N", End_Width], ["E", Right_Width], ["W", Left_Width]]);
