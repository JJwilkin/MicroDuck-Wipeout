# C1: Hills, gaps and ice

## Goal
Courses can now climb. Draw the two new segment types and the two new optional segment fields
so a viewer sees exactly what the duck stands on, then put the first two hill courses on the
island as courses 7 and 8.

## Read first
`astra/AGENTS.md`, `contracts/README.md` (segment table, "Height" and "Optional segment
fields"), `render/course.ts`, `render/island/island.ts`, and these fixtures:
`gap-splash` (hill-gap: climb, 14 cm gap at the top, the duck drops in), `ice-slide-finish`
(ice-slide: climb, then a walled ice chute down, finished), `ice-slide-fall` (falls on the ice).

## Where you may write
`render/`, `worlds/`, `site/`. Never compute physics: every height comes from the CourseSpec.

## Parts
1. Base heights. Compute each segment's base height as the contract says (each `slope` adds
   `size * length`, each `gap` adds `size`) and raise every segment's deck and shapes by it.
   A raised deck is solid from the water up; the run-out sits at the final height.
2. `slope`: a solid wedge from the water up to a top face that runs at the given grade.
3. `gap`: open water, no deck. Make the two deck ends read as cliff edges so the gap is
   obvious from the chase camera.
4. Banked slick pads: a `slick` segment's `rate` is now its sideways grade (0.08 on level 2 and 3
   generated courses, 0 on level 1): level with the deck on the centre line, higher on the left edge, lower
   on the right. Tilt the ice sheet to match; today it is drawn flat, so ducks look like they
   float or sink by up to 2 cm on it.
5. `surface.friction`: below about 0.3 it is ice. Make it look slippery and different from
   both the deck and the existing `slick` pads.
6. `walls`: low walls of the given height, 12 mm thick, standing on both deck edges and
   following a slope.
7. Island: replace courses 7 and 8 (Twin Beams, Summit Circuit) with `gap-splash` ("Hilltop
   Leap") and `ice-slide-finish` ("Glacier Slide"). Keep their pins numbered 7 and 8.

## Done when
The three fixtures play on the Watch renderer and on the island with the duck's feet on the
drawn surfaces (no floating, no sinking) along the whole run. Screenshots of each in
`render/preview/`, and `tools/build_site.sh` still builds.

## Hand back
One pull request from `graphics/hills` against `main`.
