# PERF: Keep the island responsive on slow machines

## Problem
On a machine without a fast GPU (software WebGL, an older laptop, a busy CI runner) the island
renders back-to-back heavy frames: shadows, ambient occlusion, bloom, and the live local races.
The page then stops answering input. Measured in headless Chromium with other load on the CPU, a
click on the Leaderboard button took 10 s to register, against instant when the machine was idle.
The site check (`site/check.mjs`) times out on this about one run in three, and real visitors on
slow laptops feel the same lag.

## Goal
Input stays responsive (a click is handled within about 200 ms) on a slow machine, with no visible
change on a fast one.

## Read first
`astra/AGENTS.md`, `render/island/island.ts` (the `tick` loop), `render/quality.ts`, `site/island/hub.ts`.

## Where you may write
`render/` and `site/` only.

## What to do
1. Don't draw the 3D scene while a full-page dialog (Leaderboard, Train your duck) covers it, or
   while the tab is hidden. Keep simulation and feeds running.
2. When frames are slow, draw less often instead of back-to-back: for example, skip frames so
   that the time spent drawing stays under about half of the wall-clock time, and let the
   `low` quality tier also turn off ambient occlusion and bloom.
3. Keep every behaviour the site check relies on (live races, camera flights, the driver).

## Done when
`site/check.mjs` passes 5 times in a row on CI-like load: run it with four `yes > /dev/null`
processes in the background, and use the cloud Chromium at `/opt/pw-browsers/chromium` with
swiftshader if Chrome is not installed. A Leaderboard click registers in under 1 s under that load.
Note the before and after timings in the pull request.

## Hand back
One pull request from `graphics/island-perf` against `main`.
