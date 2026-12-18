# Run G6: cameras, auto-director, instant replay

## Goal
Spectating feels like a broadcast with no hand-placed keyframes.

## Read first
`astra/AGENTS.md`, `astra/context/vision.md`, the event table in `contracts/README.md`.

## Build
- Cameras: chase, side rail, overhead, obstacle-mounted, finish line, free orbit.
- An auto-director for replays. It knows the whole replay in advance, so it can cut to the
  best angle shortly before a `hit`, `jump`, `splash` or `finish`.
- Instant replay: after a fall or splash, replay the last three seconds in slow motion from a
  second angle, then return.
- Smooth following that never clips through set pieces and keeps the duck in the middle third.
- A photo mode: pause, orbit, depth of field, save a PNG.

## Done when
A 60-second auto-directed reel of each fixture is attached, cuts land before the action, the
duck is in frame at every event, and you have watched every reel.

## Hand back
One pull request from `graphics/g6-cameras`.
