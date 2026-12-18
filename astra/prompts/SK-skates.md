# Run SK: skates

## Goal
Make the duck's skates look and sound right: blades lowering and raising, gliding, edging.

## Read first
`astra/AGENTS.md`, `astra/context/snow-peak.md` (Skates), `astra/context/duck.md`, the approved
Snow Peak concept's `skates.png`, and the skate fixtures in `astra/fixtures/`.

## Build
- A blade holder mesh for `skate_l` and `skate_r`, and a continuous steel blade that encloses
  the three wheels. Drawn at the recorded poses, so the holder visibly slides into the foot when
  the blades go up. Hide the wheels or draw them inside the blade.
- Effects: ice spray from the blade edge on `slip` and hard pushes, faint scratch trails on ice,
  a glint and click on `blades`.
- A HUD badge showing blades down or up, from the `blades` events.

## Done when
- The G1 pose test passes with the skate bodies.
- A turntable of the skate foot (blades up and down) and every skate fixture's video are
  attached and you have watched them.

## Hand back
One pull request from `graphics/skates` against `main`.
