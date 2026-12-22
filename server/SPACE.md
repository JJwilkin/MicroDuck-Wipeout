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
commit in MuJoCo, and serves the board at `/api/board`.

## Showcase and hidden courses

Each duck first races 8 showcase courses. Their replays are public, so they never count towards
rank. It then races 54 hidden courses three times each: three courses for each of 14 skills and
12 mixed ones. Hidden results are served only as totals, overall and per skill
(`skill_results`). The same author can enter five times a day, new commits included.

A new `SEASON_SECRET`, or a change to how courses are drawn, starts a new season: old results
move to `seasons/` in the results dataset and every duck races again.

Source: https://github.com/JJwilkin/MicroDuck-Wipeout (`server/`).
Microduck model © Pollen Robotics; meshes CC BY-NC-SA 4.0.

## Overall ranking

`GET /api/overall` returns the season board plus `overall.rankings` and `overall.courses`.
Only scored ducks with a complete set of runs qualify. On each hidden race a finish earns 70 points
plus 20 times the fraction of the time limit remaining. Avoiding both a fall and a splash
earns 10 points, including on a timeout. The mean across races is rounded to two decimals.
Equal scores share a rank. The season rank and points are separate.

`results` and `overall.courses` cover the showcase courses, in order. Completion rates and falls per run include every
attempt. Average and total finish times exclude failed runs and are null when none finish.
The simulator records one terminal outcome per attempt. Falls and splashes are separate.

Duck records can include `gear`, `camera` and `used`. The first two describe available
hardware. The last lists controls actually selected during races, including `skates` when
the blades were lowered.
