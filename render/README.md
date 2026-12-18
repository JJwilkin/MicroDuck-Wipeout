# Renderer

Draws a `CourseSpec` and one or more `Replay`s in a world. It has no physics: every pose on
screen is a recorded frame or a blend of two neighbouring frames, and every score shown comes
from `Replay.results`.

```ts
import { createRenderer } from '@microduck/render'

const renderer = createRenderer(canvas, { world: '/worlds/pool-party' })
await renderer.load([replay])        // one or more replays that share a course
renderer.on('splash', (event) => {}) // replay events, re-emitted as playback passes them
renderer.setCamera('chase')          // chase, side, overhead, orbit, wide
renderer.play()
```

Also: `pause()`, `seek(t)`, `setSpeed(x)`, `pushFrame(frame)` for live play, `frame()` (a
promise for the next drawn frame), `setOverlay(true)` to draw collision shapes, `dispose()`.

## Commands

Run these from `render/`.

| Command | What it does |
| --- | --- |
| `pnpm dev` | Dev page: lists fixtures and worlds, plays the chosen one, scrubs, switches cameras, shows the collision overlay |
| `pnpm test` | Unit tests: poses, interpolation, course layout, effects |
| `pnpm check:poses` | The pose test in the real renderer: each drawn body against its replay pose, all fixtures |
| `pnpm check:world --world <name>` | Validates a world pack: schema, names, budgets, set pieces clear of the deck |
| `pnpm render:fixtures --world <name>` | One MP4 per fixture into `worlds/<name>/preview/` |
| `pnpm render:turntable --world <name>` | A turntable MP4 of every model in the pack; `--duck` for the four duck variants |
| `pnpm typecheck`, `pnpm build` | Type check; production build of the dev page |

The headless commands need `ffmpeg` on the path and a Chromium (`CHROMIUM_PATH`, or an
installed Chrome). They draw with WebGL2 by default (`--backend auto` tries WebGPU first).

## How it is put together

| Path | Holds |
| --- | --- |
| `src/index.ts` | `createRenderer`: loading, the clock, events, the draw loop |
| `src/timeline.ts` | Frame lookup and pose interpolation (lerp and slerp, clamped to the recording) |
| `src/course/layout.ts` | Every collision shape of a course, from the `CourseSpec` numbers alone |
| `src/course/build.ts` | Meshes for those shapes, supports for moving obstacles, painted marks |
| `src/duck/` | The Microduck: mesh mounts per rigid body, colour variants, ghosts |
| `src/world/` | The world pack: materials, models, sky, water, set dressing |
| `src/effects.ts` | Splash, hit, landing and finish effects, each a pure function of time since its event |
| `src/cameras.ts` | Cameras, each a pure function of replay time |
| `world.schema.json` | JSON Schema for `world.json` (proposed for `contracts/`) |

Coordinates: the scene holds one group rotated to the contract's z-up axes, and everything on
the course is built inside it in contract coordinates, unchanged.

## Guarantees that keep the benchmark honest

- A body is placed at its recorded pose. Between frames, position is interpolated linearly and
  rotation along the shortest arc; past the last frame it holds. Nothing is predicted.
- Seeking to a time draws the same picture however you got there. Effects, water, cameras and
  set dressing all take replay time as their only clock.
- Static obstacles are drawn at the sizes the course builder gives the physics, including the
  rubble blocks, whose heights come from the same seeded generator.
- The collision overlay draws those shapes as wireframes on top of any world's skins.

## The duck model

`public/microduck.glb` is built from the meshes of the model the replays are recorded with
(`tools/build_duck_glb.py`), and `src/duck/mounts.json` places each mesh on its rigid body
(`tools/gen_duck_mounts.py`). See `LICENSES.md`.
