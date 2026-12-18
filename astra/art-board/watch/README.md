# Pool Party · Watch designs

## Pool Party Island

![Eight numbered tracks around one pool](preview/island.jpg)

[Live walkthrough](preview/island.mp4) · [Free camera](preview/island-free.jpg) · [Chase camera](preview/island-chase.jpg) · [Phone](preview/island-phone.jpg)

Start `pnpm dev` in `render/` and open `/island/`. Eight local time trials run simultaneously. Choose a gate and **Follow duck** to join a heat already underway. The arrows take you to another track while the other ducks keep racing.

Press **F** to fly freely. Drag to look, move with **WASD**, change height with **Q/E** and hold **Shift** for speed. Tap a track to follow its duck or press **Escape** to return to the map. Touch controls work on phones.

Live attempts use the browser simulator and stay unranked. **Benchmark** holds the scored recordings. Choose a pilot, compare a local replay or use **Tour all eight** to follow the whole route. The island uses eight courses, separate from the 12-course Cup below.

## Competition and spectating

![Podium, Head to head and Replay TV](preview/layouts.jpg)

[Watch the competition walkthrough](preview/competition.mp4). To try the designs, run `pnpm dev` in `render/` and open `/design/?style=podium`.

| Layout | Try it | Previews |
| --- | --- | --- |
| Podium | Select a robot for a highlight, or choose **Compare pilots**. The 12-course Cup ranks pilots by average score. | [Desktop](preview/podium.jpg) · [Phone](preview/podium-phone.jpg) |
| Head to head | Choose two pilots, jump to **Slow-mo finish**, and share the pairing. Both lanes use one clock and camera setting. Sound follows lane 1. | [Desktop](preview/duel.jpg) · [Phone](preview/duel-phone.jpg) |
| Replay TV | Filter to wipeouts or finishes and enable autoplay. **Key moment** jumps to the lead-in for the first major event. | [Desktop](preview/tv.jpg) · [Phone](preview/tv-phone.jpg) |

**Recommendation** — Open the Cup on Podium and take viewers to Head to head for individual races. Dodger v2 leads the Cup, but Dodger v1 finished course 103 in 20.48 seconds to v2’s 20.74. That reversal gives viewers a reason to compare their runs. The split screen uses the three recorded pilots in `three-duck-race`, excluding ghosts. Each run was recorded independently.

## Replay room styles

![Splash Club and Poolside at the same recorded moment](preview/compare.jpg)

[Watch the walkthrough](preview/watch.mp4) or run `pnpm dev` from `render/` and open `/design/?style=poolside` on the local server. Switch designs mid-run, expand a pilot, or filter the reel to wipeouts. The prototype opens paused just before a swing ball hits.

| | Splash Club | Poolside | Race Day |
| --- | --- | --- | --- |
| Preview | [Desktop](preview/club.jpg) · [Phone](preview/club-phone.jpg) | [Desktop](preview/poolside.jpg) · [Phone](preview/poolside-phone.jpg) | [Desktop](preview/race.jpg) · [Phone](preview/race-phone.jpg) |
| Visual cues | Bright pool tiles, raised buttons and enamel medals | Faint tiles, flat medals and a smaller trophy | Checkered flag, slanted type and high-contrast scores |

Use Poolside for the general replay room and Play. The duck logo, gold cup and yellow Play button keep the pool theme clear. The quieter background leaves the robot and obstacles as the brightest part of the page.

## Applying it to the site

- Replace the design switch with Watch and Play. In Play, give Jump the yellow button and keep steering blue. Put restart and replay beside the recorded result.
- Keep the three ranks visible together. Expand a pilot to choose a specific course and show which replay is active. The prototype uses the [reported Cup standings](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/19) and opens a separate highlight for each pilot. The hosted page has the full course list.
- Preserve the existing personal runs on the same origin. This local prototype can open downloaded JSON and read runs saved in its own browser origin.

The [prototype](../../../render/design/) reuses the renderer, recorded poses, camera motion, sounds and score data. Run `node design/check.mjs` from `render/` with Chrome installed to check the narrow layout and pilot selection. [Credits and font licenses](../../../render/LICENSES.md).
