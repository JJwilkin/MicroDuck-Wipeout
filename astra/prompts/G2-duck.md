# Run G2: duck materials, variants and gear

## Goal
Make the duck look like the real desk robot, in every colour variant and with each gear.

## Read first
`astra/AGENTS.md`, `astra/context/duck.md`, the approved board in `astra/art-board/`.

## Build
- Physically based materials on Pollen's meshes: matte printed plastic with fine layer lines,
  darker servo bodies, glossy lens eye. The four colour variants.
- Meshes and materials for gear bodies present in the fixtures (rollers, stilts), mapped by
  body name.
- A ghost material: translucent, no shadow.
- Soft contact shadow under the feet so the duck reads as grounded.

## Done when
- The G1 pose test still passes for every body, gear included.
- A turntable video of each variant and each gear is attached and you have watched it.
- The duck is readable at 64 px tall on a phone-sized frame.

## Hand back
One pull request from `graphics/g2-duck`.
