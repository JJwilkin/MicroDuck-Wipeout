# UI4: Training page

## Goal
Someone training a duck opens this page to answer three questions fast: is my run still going,
is my duck getting better on each course, and what does it actually do there now. It should feel
like watching a creature learn: each course is a small story from "falls at the sweeper" to
"clears it every time".

A plain working version is already on `main`: `site/training.html`, `site/training.ts` and
`site/training.css`. Keep what it does (where it reads from, polling while a run is live, which
replay opens, the commands it shows) and redesign how it looks.

## Read first
`astra/AGENTS.md`, `contracts/training-run.md`, the sample in `astra/fixtures/site/training/`,
the merged results of tasks UI, UI2 and UI3 (same tokens, header and components).

## Where you may write
`site/` only. Read the files; never compute a score, and never change what a checkpoint's
numbers mean.

## Parts
1. The run list: name, status (queued, running, done, stopped, failed), checkpoints, best result,
   when it started. A live run should look live.
2. The run header: what was trained and how (method, senses, local or Hugging Face job), and one
   sentence on where it stands against where it started.
3. One progress chart per course: points at each checkpoint, a mark for "finished every race",
   the finish line at 100 points and the Dodger v2 reference. Selecting a checkpoint plays its
   replay. Keep it readable without colour alone, with a hover or focus tip on every checkpoint.
   The course cards could show the course itself (its obstacles are in `run.json`).
4. The stage: the renderer playing the selected checkpoint's replay, with course, checkpoint,
   outcome and points. Consider a before-and-after: the first checkpoint as a ghost beside the
   latest (`merge_replays`-style multi-duck replays are not provided; load two and say if you
   need one from the platform).
5. The latest-checkpoint table (it is also the accessible view of the charts).
6. The commands: start a run, stop it, continue it, publish the best duck. Copy buttons.
7. States: sample data (nobody's dataset entered yet), dataset not found or private, a run with no
   checkpoint yet, a replay that was not kept.
8. Works on a phone.

## Done when
Screenshots at 1440 x 900 and 390 x 844 in `site/preview/` with the sample data, and
`tools/build_site.sh` and `node site/check.mjs` still pass.

## Hand back
One pull request from `graphics/site-training` against `main`.
