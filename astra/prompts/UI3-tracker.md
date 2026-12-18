# UI3: Live tracker page

## Goal
Social proof and spectating in one screen. Someone opens the tracker and sees, at a glance, how
many people have entered ducks, then watches new entries race as they arrive, and the best ducks
so far when nothing new is racing. It should feel live: numbers tick, runs cut in as they land,
the feed scrolls.

A plain working version is already on `main`: `site/tracker.html` and `site/tracker.ts`. Keep what
it does (polling, which run plays when, links to duck pages) and redesign how it looks.

## Read first
`astra/AGENTS.md`, `contracts/live-feed.md`, the sample `astra/fixtures/site/live.json`, the merged
results of tasks UI and UI2 (same tokens, header and components), `site/arena.ts`.

## Where you may write
`site/` only. Read data; never compute scores or counts.

## Parts
1. Counters: ducks entered, builders, entered today, races run. Animate changes.
2. The stage: the renderer playing the run that just landed ("Racing now", duck name, course,
   outcome, points, progress through the season), or a best run when idle ("Best so far").
3. Best so far: the top ducks with sense badges, linking to their duck pages.
4. The feed: entered / started racing / run / scored / rejected, newest first, with times.
5. A clear "Enter your duck" call to action, and states for: server waking up, no entries yet,
   nothing racing.
6. Works on a phone and as a big screen on a wall (full-screen mode with no page chrome).

## Done when
Screenshots at 1440 x 900, 390 x 844 and full-screen 1920 x 1080 in `site/preview/` with the
sample data, and `tools/build_site.sh` still builds.

## Hand back
One pull request from `graphics/site-tracker` against `main`.
