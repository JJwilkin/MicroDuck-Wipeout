# UI: pool party design for the Watch and Play pages

## Goal
The public Space looks and feels like the pool party world, not a generic dashboard. Watch
(`site/`) and Play (`sim/web/`) read as one site: header, navigation, leaderboards, buttons,
controls, HUD and results cards all share one themed design that you choose.

You own the visual design. Nothing below is a visual spec; it lists what the pages must do.

## Read first
`astra/AGENTS.md`, `astra/context/art-direction.md`, the pool party images in
`astra/art-board/concept-pool-party/`, `site/index.html`, `site/watch.ts`, `sim/web/index.html`,
`render/hud.ts`, and the live Space https://huggingface.co/spaces/jjwilkin/microduck-wipeout.

## Where you may write for this task
`site/` (all of it), `render/` (HUD and results card), and in `sim/web/` only
`index.html` and the DOM/CSS presentation code in `app.js`. Do not change how `app.js` drives
the simulation, records runs or scores them, and never edit `ducksim.js`, `scoring.js`,
`replay.js`, `courses.json`, `duck.json` or `scenes.json`. Fonts and icons must be
self-hosted or from Google Fonts with a licence recorded in `site/LICENSES.md`.

## Requirements
1. **One look across Watch and Play**: shared header and navigation, type, colour tokens and
   button styles. Put the tokens in one stylesheet both pages load.
2. **Leaderboard**: ranks that stand out (top three distinct), build name and one-line about,
   points and finishes; per-build course breakdown with outcome (finished / fell / splashed)
   shown by more than colour alone. All numbers come from `data/leaderboard.json`.
3. **Readable course names**: show a friendly name and the course's obstacle list instead of
   ids like `course-d1-s100`. Names come from data, not hard-coded in the page: propose them
   in the PR description and read them from the optional `title` field (CourseSpec,
   `sim/web/courses.json` and each run in `leaderboard.json`), falling back to `name`, the
   course id. (A platform PR adds the field.)
4. **Replay controls**: play/pause, scrubber with markers for events from `Replay.events`
   (jump, hit, splash, fall, finish), speed, camera as visible choices (not a bare select),
   sound and share. Keyboard: Space play/pause, arrows seek, number keys cameras.
5. **HUD and results card** restyled to match (canvas or DOM, your call), still drawing only
   values from the replay, as in `prompts/HUD.md`.
6. **Play page**: course picker, timer, rival/ghost progress, tilt meter, controls legend and
   the end-of-run card (finished / splashed / fell) in the same design, with clear "Try
   again", "Next course" and "Watch replay" actions. Keyboard, gamepad and touch still work.
7. **Watch to Play**: from a replay or leaderboard row, one action opens Play on that course.
8. **Phone layout**: both pages usable at 390 px wide; touch targets at least 44 px.
9. **Accessibility**: real buttons and links, visible focus, text contrast 4.5:1 or better.
10. **Budget**: the page chrome adds at most 300 KB (fonts included) to first load.

Optional reference only, not a spec: an earlier set of three directions is at
https://claude.ai/artifact/CcL1YbsUkX3G7K8AvLSKyJ. Use, mix or ignore it.

## Done when
Screenshots or short clips of Watch and Play at 1440 x 900 and 390 x 844 are in
`site/preview/`, including a leaderboard, a replay mid-run with event markers, and each Play
end-of-run outcome. `tools/build_site.sh` still builds.

## Hand back
One pull request from `graphics/site-ui` against `main`.
