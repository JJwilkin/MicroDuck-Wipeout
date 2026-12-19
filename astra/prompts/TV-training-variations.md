# Run TV: ten ways to show a duck learning

## Goal
Ten short, different treatments of the same idea, "watch a duck get better with training",
rendered from the training fixtures in our worlds. Josh will compare them side by side and
pick the ones worth keeping, so each one must be a clearly different idea, finished enough to
judge, not a polished final.

## Read first
`astra/AGENTS.md`, `astra/fixtures/training/README.md`, `astra/prompts/SC-social-clips.md`
(its rules apply here too).

## Rules
- Use only `astra/fixtures/training/**` (plus the existing renderer, worlds and effects). The
  duck's motion comes from the replay frames; never edit, smooth or retime frames to make a
  run look better than it was. Slow motion and freeze frames are fine.
- Outcomes, points and round numbers on screen come from the replays' `results`, the file
  names and `progress.jsonl` only. A "round" is a training update.
- The long jump never clears the gap. Do not show or suggest that it does.
- Glacier Slide, Frozen Chute and Ice Shelf are Snow Peak courses for this purpose: render
  them in the Snow Peak look if it is on `main`, else Pool Party.
- Captions short enough to read muted.

## Build
One scripted, re-runnable render per variation, using the renderer itself. For each, write to
`media/variations/<id>/`:
- `<id>.mp4`: 1920 x 1080 (V10: 1080 x 1920), H.264, 30 fps, 8 to 20 s, under 15 MB
- `cover.jpg`: 1600 x 900, its best frame
- `NOTES.md`: three lines: the idea, the fixtures it uses, what to judge it on

| Id | Idea | Fixtures |
| --- | --- | --- |
| `v01-triptych` | Start, middle and end side by side on one shared clock: `r000`, `r250`, `r499` on Glacier Slide. Labels "start", "round 250", "round 499"; the outcome stamps on each panel when it happens. | `skate-walker/glacier-slide-*` |
| `v02-ghost-parade` | All eleven Glacier Slide checkpoints in one shot as ghosts, coloured cold (early) to warm (late); the best is the solid duck. Legend of rounds. | `skate-walker/glacier-slide-*` |
| `v03-evolution-cut` | One camera on Glacier Slide. Play r000; at the moment it fails, cut to the next checkpoint at the same moment, round counter ticking up, until r400 finishes. | `skate-walker/glacier-slide-*` |
| `v04-wipeout-reel` | The early failures only: falls, splashes, time-outs, each with a slow-motion beat and a one-word caption. Ends on "...then it learned" and one clean finish. | `island-skater/*-c00` (fell, splashed), `skate-walker/*-r000`, `long-jump/*` |
| `v05-score-climb` | A live line chart of mean points per round from `skate-walker/progress.jsonl` along the bottom; above it the race of the checkpoint the chart's cursor is on, swapping as the cursor moves. | `skate-walker/*` |
| `v06-level-grid` | A 2 x 4 grid of the eight island levels at c00, each tile turning green or red as its run ends; then all tiles flip to c11 and run again. Count "3/8 → 6/8" style from the results. | `island-skater/*` |
| `v07-slider-wipe` | Before and after in the same frame: c00 and c11 on The Sweeper, overlaid, with a vertical wipe line that sweeps across, before on the left, after on the right. | `island-skater/drill-sweeper-d3-*` |
| `v08-path-traces` | Top-down: each Glacier Slide checkpoint's trunk path drawn as a glowing line, early to late, building up over the course until the finishing lines overlap. Brief duck footage at the end. | `skate-walker/glacier-slide-*` |
| `v09-broadcast` | Sports-broadcast style: lower thirds, a stat box ("Round 400: first clean Glacier Slide"), an instant replay of the r000 fall with telestrator arrows, then the r499 run. | `skate-walker/*` |
| `v10-vertical-short` | 9:16 short for phones. Hook text in the first second ("It took 500 rounds to learn to skate"), three beats (fall, stall, finish), end card. | `skate-walker/glacier-slide-r000`, `r250`, `r499` |

## Done when
All ten folders exist with their three files, and the pull request description has a table
of the ten covers with one line each. Mark TV `in review` in `astra/TASKS.md`.
