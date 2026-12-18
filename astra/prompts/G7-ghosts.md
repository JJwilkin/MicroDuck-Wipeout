# Run G7: ghosts, races and name tags

## Goal
Several ducks on one course read clearly.

## Read first
`astra/AGENTS.md`, the `ducks` and `ghost` fields in `contracts/README.md`.

## Build
- Any number of ducks from one replay, or several replays of the same course aligned at
  `start`.
- Ghosts drawn translucent, with no shadows and no effects.
- Name tags that face the camera, avoid overlapping and fade with distance.
- A position strip showing each duck's progress along the course.

## Done when
The multi-duck fixture plays with all ducks plus two ghosts at the frame-rate budget, tags stay
legible in its video, and you have watched it.

## Hand back
One pull request from `graphics/g7-ghosts`.
