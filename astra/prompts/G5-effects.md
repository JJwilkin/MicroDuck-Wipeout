# Run G5: effects from events

## Goal
Every replay event that should be felt has a visual effect, timed to the frame.

## Read first
`astra/AGENTS.md`, the event table in `contracts/README.md`, `astra/context/vision.md`.

## Build
- `splash`: water column, spray and ring ripples scaled by `speed`, at `pos`.
- `hit`: impact burst at `pos`, a short comic sticker, a brief camera shake scaled by `speed`.
- `land`: dust puff or pad squish on the surface (never on the duck).
- `fall`: a small stars-or-similar beat over the downed duck.
- `finish`: confetti and a finish-arch reaction. `start`: a gantry light sequence.
- Effects are owned by the world pack where they need its look; provide defaults.
- An effects on/off and intensity setting. Nothing may hide the duck for more than 0.2 s.

## Done when
Each event in each fixture fires its effect within one frame of the event time, shown in the
fixture videos, which you have watched. Frame-rate budget still holds during the largest splash.

## Hand back
One pull request from `graphics/g5-effects`.
