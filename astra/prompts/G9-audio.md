# Run G9: audio

## Goal
The course sounds alive and every event is heard.

## Read first
`astra/AGENTS.md`, the event table in `contracts/README.md`, `astra/context/vision.md`.

## Build
- Ambience per world (water, crowd, air).
- Event sounds: splash scaled by speed, hits by obstacle type, landings, finish, start.
- Footsteps from foot contacts if the replay carries them; otherwise omit rather than guess.
- Obstacle loops positioned in 3D (sweeper whoosh, paddle thump).
- Duck chirps: Pollen's Apache-2.0 sound pack in the `pollen-robotics/microduck-simulator`
  Space is the source; record the licence.
- A mute control, volume, and no sound before a user gesture.

## Done when
Fixture videos are attached with sound, every event is audible at the right moment, and you
have listened to each.

## Hand back
One pull request from `graphics/g9-audio`.
