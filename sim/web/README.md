# Splash course game

A three.js game where a person drives the Microduck through the same 99 courses
the pilots are tested on (30 drills, 60 random, 9 gauntlets). The physics is
MuJoCo 4.2.0 compiled to WebAssembly (`@mujoco/mujoco`), running Pollen's
velstand walking policy and the BAM servo model, as `duck_rl/sim.py` does.

| File | What it is |
| --- | --- |
| `index.html`, `app.js` | Page, three.js view, input, HUD and run recording |
| `ducksim.js` | Port of `duck_rl/sim.py`, Pollen's `infer_policy.py` and the BAM controller |
| `scoring.js` | Port of `duck_rl/scoring.py` |
| `replay.js` | Port of `duck_rl/replay.py`: records a run as a `Replay` (see `contracts/`) |
| `mujoco.js`, `mujoco.wasm` | `@mujoco/mujoco` 4.2.0, single-threaded build |
| `duck.json` | Robot MJCF with BAM edits baked in, collision hulls, BAM parameters, policy weights |
| `duckmesh.json` | The duck's visual meshes, decimated, one per body |
| `scenes.json`, `courses.json` | Each course's MuJoCo scene and data, with dodge-v2's result as the rival |
| `tools/` | `export.py`, `visual.py`, `pack.py` rebuild the data files; `ref.py` writes a Python reference rollout |

## How close it is to the Python sim

- The exported robot keeps only the collision hulls (the same 64-vertex hulls
  MuJoCo builds). Against the full model in Python the trunk pose agrees to
  1e-12 on the first step.
- With the same command-delay draws, the JavaScript sim agrees with Python to
  about 1e-6 for the first 0.2 s. After that the two drift apart the way any two
  runs of this contact-rich sim do (two Python runs differ by millimetres after 1 s).
- The command delay is drawn from a seeded generator (`DuckSim.reset(x, y, yaw, seed)`).
  The game picks a new seed for each run and saves it, so the same seed and commands replay
  a run exactly in the same build. Python draws its delays from a different generator, so a
  seed does not carry between the two.

## Runs

Each run is one row: the `collect.py` columns plus `course`, `path`
(`[t, x, y, z, yaw]` at 10 Hz, ended the way `run_course` ends a run) and
`commands` (`[vx, vy, wz]` sent to the walker, one per path sample).

## Jump and sprint (2026-12-18)

- Space jumps, Shift+W sprints (gamepad: A, right bumper). Each is its own policy, swapped in `DuckSim.use(name)`:
  walk = `velstand.onnx`, jump = `jump-run1-r250.onnx`, sprint = `dash-run2-r250.onnx`.
  `python tools/policies.py duck.json walk=<onnx> jump=<onnx> sprint=<onnx>` packs them into `duck.json`.
- The jump policy only holds the duck for one jump, so the game hands back to walk/sprint as soon as a
  flight of 60 ms or more has landed (or after 2 s). Left in charge it falls.
- Sprint uses dash round 250, not 500: jumping out of a round-500 sprint fell 3 of 10, round 250 fell 0 of 10.
  Sprint cannot sidestep, reverse or turn in place.
- S sends -0.5 m/s, because the walker stands still at -0.3.
- Run rows gained `skills` (policy per 10 Hz sample), `jumps` (press times, s), `jump_count`, `sprinted`,
  `policies` (name to source onnx).

## Trail walk (2026-12-18, later)

- `trail-run1-r250.onnx` now drives whenever |vx| >= 0.2: W = 0.35 command (0.30 m/s), Shift+W = 0.8 (0.51 m/s),
  S = -0.5. Velstand (`walk`) only stands, turns on the spot and sidesteps, which trail cannot do. Dash is no longer packed.
  `python tools/policies.py duck.json walk=velstand.onnx trail=trail-run1-r250.onnx jump=jump-run1-r250.onnx`
- `sprinted` is now a flag set while Shift is held; `skills` holds walk / trail / jump per sample.
- Jump clearance (10 takes each, flat): from a trail walk 52 mm, from a trail sprint 44 mm, 0 falls.
  From standing still 4 of 10 fall, with either walker. Jumping while reversing falls 9 of 10.
- Random 0.8 s command switches for 20 s tip the duck in 8 to 11 of 20 runs with every policy mix tried,
  so abrupt reversals are a walker limit, not a handoff problem.

## Replays (2026-12-18)

Each run is also recorded as a `Replay` (`contracts/replay.schema.json`) by `replay.js`: every
body pose at 50 Hz, obstacle poses, events, the skill and the command per frame, and the seed.
"Download last replay" saves it; `window.splashGame.replay` holds it. Replays are not kept in
the browser or the page's database, because one is about 20 KB per second of run.

## Playground (2026-12-19)

The site's Playground (`site/playground.html`) builds a course from pieces and runs the duck on it.

- `scene.js` builds any CourseSpec's MuJoCo scene in the browser, a port of `course.py`'s
  `course_xml` and `build_scene_xml` (including Python's `random` for rubble and its float
  formatting). It writes the same XML as Python for all 101 exported courses; `site/check.mjs`
  checks that. `completeCourse` adds `finish_x` and the usual time limit.
- `playground-worker.js` runs a built course: the autopilot (the trail walker on the centre line,
  jumping at each gap's edge, a baseline only) or keyboard driving with the game's skill handover.
  It streams frames to the renderer and returns the scored run and its Replay.
- A saved `<name>.course.json` races in Python with `starter/wipeout.py race <duck> <file>` and
  `eval --courses <file>,...`, and trains with `wipeout.py train --courses <file>,...`.
