# Run G1: renderer shell

Blocked until `astra/fixtures/` holds replays. Do not start before then.

## Goal

A renderer package in `render/` that loads a `CourseSpec`, a world pack and one or more
`Replay`s and plays them, with a plain but clean default world.

## Read first

`astra/AGENTS.md`, `contracts/README.md` and both schemas, `astra/context/duck.md`,
`astra/context/obstacles.md`, `worlds/README.md`, `astra/decisions.md`.

## Build

- TypeScript, three.js with the WebGPU renderer and a WebGL2 fallback, built with Vite,
  managed with pnpm. No other runtime dependencies without a stated reason.
- API: `createRenderer(canvas, { world })` returning an object with `load(replays)`,
  `play()`, `pause()`, `seek(t)`, `setSpeed(x)`, `setCamera(name)`, `pushFrame(frame)` for
  live play, `dispose()`, and an `on(event, handler)` hook that re-emits replay events.
- Geometry for every segment type built from the `CourseSpec` numbers alone, so any course
  draws with no hand-made assets. World skins replace these later.
- The duck from Pollen's `microduck.glb`, one mesh per replay body, colour variants, ghosts.
- Frame interpolation between replay frames; correct at 30, 60 and 120 Hz displays.
- Cameras: chase, side, overhead, free orbit.
- The `world.json` schema, written to `contracts/world.schema.json` as a proposal in the pull
  request description (the platform owns `contracts/`; do not write the file there yourself),
  and a `worlds/default/` pack that uses it.
- `pnpm render:fixtures`: a headless script that renders each fixture to an MP4 from fixed
  cameras, and `pnpm render:turntable` for models.
- A dev page that lists fixtures and plays the chosen one.

## Done when

- Every fixture plays start to finish in Chrome and Safari with no console errors.
- 60 fps on an M1 MacBook Air at 1440 x 900.
- A pose test passes: for sampled frames, each drawn duck body's world matrix equals the
  replay pose within 1e-4 m and 1e-4 rad.
- `pnpm render:fixtures` output is attached, and you have watched it.

## Hand back

One pull request from `graphics/g1-renderer`, as described in `astra/AGENTS.md`.
