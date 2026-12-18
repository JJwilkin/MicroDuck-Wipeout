# Run G8: post-processing and quality tiers

## Goal
The final image quality, and presets that hold the frame-rate budgets.

## Read first
`astra/AGENTS.md` (budgets), the approved board in `astra/art-board/`.

## Build
- Tone mapping and colour grade matched to the art board; restrained bloom; ambient occlusion;
  anti-aliasing; depth of field in replays and photo mode only.
- Presets low, medium, high, with automatic selection from a short benchmark at load and a
  manual override.
- Dynamic resolution to hold the target frame rate.

## Done when
High holds 60 fps on an M1 MacBook Air, low holds 30 fps on a recent phone, a comparison
frame of each preset is attached, and obstacles are as readable on low as on high.

## Hand back
One pull request from `graphics/g8-post`.
