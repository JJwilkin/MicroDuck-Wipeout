# Training fixtures

Replays of ducks at different points of their training, for showing progress (task TV). Same
Replay format as the other fixtures. Every file is seed 0 on the stated course; only the
checkpoint changes, so two files of one series show the same race at two moments of training.
Outcomes and points are in each file's `results`; do not show any other.

## `skate-walker/`: learning to skate (GPU run duck-skate-20261219-0635)

The duck wears skates with the blades down on the ice. A round is one training update; the
run had 500. `progress.jsonl` holds the mean points over three ice levels at each checkpoint
(`steps` = round).

| File | Outcome |
| --- | --- |
| `glacier-slide-r000` | falls on the ice chute |
| `glacier-slide-r050` … `r350` (every 50) | stands on the ice but runs out of time |
| `glacier-slide-r400` | first finish |
| `glacier-slide-r450`, `r499` | finish |
| `frozen-chute-r000` / `r499` | falls / finishes |
| `ice-shelf-r000` / `r499` | finishes / finishes, faster |

## `island-skater/`: the pilot learning all eight island levels (run island-skater-v2)

`<course>-c00` is the first checkpoint, `<course>-c11` the best (checkpoint 11 of 15).
Courses: `drill-turntable-d1` Spin Pier, `drill-steps-d1` Coral Steps, `drill-sweeper-d3`
The Sweeper, `drill-swing_ball-d2` Pendulum Point, `course-d1-s100` Spring Run,
`drill-pusher-d3` Paddle Alley, `hill-gap` Hilltop Leap, `ice-slide` Glacier Slide.

| Course | c00 | c11 |
| --- | --- | --- |
| Spin Pier | fell | finished |
| Coral Steps | finished | finished |
| The Sweeper | fell | finished |
| Pendulum Point | fell | finished |
| Spring Run | finished | finished |
| Paddle Alley | fell | splashed |
| Hilltop Leap | splashed | splashed |
| Glacier Slide | finished | finished |

## `long-jump/`: four versions of the long jump on Hilltop Leap

`hilltop-leap-v1-c0`, `v1-c2`, `v2-c1`, `v3-c0`, `v4-c0`: each version of the jump trainer
in order. None clears the gap yet (splashed, fell, splashed, splashed, splashed). Never show
or imply a clear.
