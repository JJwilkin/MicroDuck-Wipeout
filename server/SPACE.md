---
title: MicroDuck Wipeout race server
emoji: 🏁
colorFrom: blue
colorTo: yellow
sdk: docker
app_port: 7860
pinned: false
license: cc-by-nc-sa-4.0
short_description: Races entered Microducks on hidden courses
---

The race server behind [MicroDuck Wipeout](https://huggingface.co/spaces/jjwilkin/microduck-wipeout).
It finds ducks tagged `microduck-wipeout` on Hugging Face (or pasted on the site), races each
commit on the season's hidden courses in MuJoCo, and serves the board at `/api/board`.

Source: https://github.com/JJwilkin/MicroDuck-Wipeout (`server/`).
Microduck model © Pollen Robotics; meshes CC BY-NC-SA 4.0.

## Overall ranking

`GET /api/overall` returns the season board plus `overall.rankings` and `overall.courses`.
Only scored ducks with a complete set of runs qualify. On each course a finish earns 70 points
plus 20 times the fraction of the time limit remaining. Avoiding both a fall and a splash
earns 10 points, including on a timeout. The mean across courses is rounded to two decimals.
Equal scores share a rank. The original season rank and points remain unchanged.

Each duck's results follow course order. Completion rates and falls per run include every
attempt. Average and total finish times exclude failed runs and are null when none finish.
The simulator records one terminal outcome per attempt. Falls and splashes are separate.

Duck records can include `gear`, `camera` and `used`. The first two describe available
hardware. The last lists controls actually selected during races, including `skates` when
the blades were lowered. Missing replay data can leave usage unknown for older entries.

## World and course standings

`GET /api/overall` also returns `worlds`. Each world lists its eight public courses in map
order, with rankings per course and for the world. After season scoring, the arena runs
that same duck revision on the map tracks. Existing scored ducks get any missing trials
when the server starts. Season jobs take priority over queued map trials.

Each course uses simulator points. A finish earns 100 plus the seconds remaining.
Otherwise, points reflect progress and `time_s` is null. A world score is the mean of all
eight course scores, rounded to two decimals. The world clock averages only finishes.
Equal points share a rank. A duck appears on individual courses as results arrive and
qualifies for the world board once all eight are complete. Replacing its model clears its
map results. These runs never contribute to season totals or change the season replays.

The separate hidden-course rows in `overall.rankings[].results` now include the score
out of 100 used for the overall average. Live browser practice remains unranked.
