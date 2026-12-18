# MicroDuck Wipeout

An open obstacle course for Pollen's Microduck robot. People bring a duck build (a body, skills
from the Hugging Face hub and a pilot), run it through a slapstick course over water in real
MuJoCo physics, watch other runs and climb a leaderboard. Ranked runs are re-simulated on the
server on hidden courses, so the leaderboard is a benchmark.

"MicroDuck Wipeout" is a working name.

## Layout

| Path | What it holds | Owner |
| --- | --- | --- |
| `contracts/` | `CourseSpec` and `Replay`: the two file formats everything shares | Platform |
| `sim/python/` | Python simulation: courses, pilots, scoring, the replay recorder | Platform |
| `sim/web/` | Browser simulation and the current game: MuJoCo WASM, servo model, policies | Platform |
| `tools/` | Scripts, such as the one that records the fixture replays | Platform |
| `server/` | Evaluation worker, submissions, leaderboard API | Platform |
| `render/` | The renderer: draws a `CourseSpec` and one or more `Replay`s. No physics | Graphics (Astra) |
| `worlds/` | Theme packs, one folder per world | Graphics (Astra) |
| `astra/` | Context, fixtures and prompts for the graphics agent | Platform writes, Astra reads |
| `media/` | Trailers and highlight reels | Graphics (Astra) |

The rule that keeps the benchmark honest: graphics code owns everything a viewer sees and
hears, and nothing that changes a score. See `AGENTS.md`.

## Status

Milestone 0 is in progress. Done: the contracts, the Astra context kit and task queue, the
existing simulation and game moved in, and fourteen fixture replays.
The browser game records every run as a `Replay` too, with a seed
that reproduces it. Not yet done: the rollers and stilts bodies, and `server/` and `render/`
are empty. The scorer lives in `sim/python/duck_rl/scoring.py` with a
JavaScript port in `sim/web/scoring.js`.
