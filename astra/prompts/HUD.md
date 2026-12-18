# Run HUD: in-run HUD and results card

## Goal
A viewer always knows who is running, how far, how fast, and how it ended.

## Read first
`astra/AGENTS.md`, `results` and `events` in `contracts/README.md`, the board's typography.

## Build
- Timer, progress along the course with obstacle markers, current skill (from
  `frames.skill`), duck and build name.
- A results card at the end from `Replay.results`: outcome, time, points, obstacles cleared.
- Layouts for desktop and phone, safe areas respected, usable by keyboard and screen reader.
- All values come from the replay. Compute nothing that is a score.

## Done when
Fixture videos with the HUD are attached for a desktop and a phone frame, and no HUD element
covers the duck during an event.

## Hand back
One pull request from `graphics/hud`.
