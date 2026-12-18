# Run MAP: world map and travel between worlds

## Goal
Let people travel between worlds. The site gets a world map; the renderer gets the gondola trip
between worlds.

## Read first
`astra/AGENTS.md`, `astra/context/snow-peak.md` (Worlds are places you travel to),
`astra/art-board/worlds-map.png`, the approved Snow Peak `travel.png`, `site/`, `worlds/`.

## Where you may write
`site/` and `render/` (this task is allowed to edit the site like task UI).

## Build
- A world map on Watch and Play: one stop per folder in `worlds/` that passes the checks, each
  with its name, its cup and its best run from the data the site already loads. Picking a world
  opens its courses.
- The gondola trip (about 4 s, skippable) played when moving between worlds, in Play and between
  worlds in the Watch reel. It is a camera move over both world packs' sets; no duck physics.
- Courses without a `world` field use `pool-party`.

## Done when
Screenshots of the map at 1440 x 900 and 390 x 844 and a video of the trip both ways are in
`site/preview/`, and you have watched them.

## Hand back
One pull request from `graphics/world-map` against `main`.
