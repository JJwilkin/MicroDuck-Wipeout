# Pool Party · Watch designs

## Pool Party Island

![Eight numbered tracks around one pool](preview/island.jpg)

[Island walkthrough](preview/island.mp4) · [Chase camera](preview/island-chase.jpg) · [Phone](preview/island-phone.jpg)

Start `pnpm dev` in `render/` and open `/island/`. Follow the buoys from Spin Pier to Summit Circuit or choose any gate. Drag to explore, then select **Watch run**. The camera rises over the water to the next start when you choose **Next course**. **Benchmark → Tour all eight** follows the full route automatically.

Each gate keeps its own recorded course geometry, timing and score. The buoys mark the route between missions. Live steering remains in the simulator. For a direct comparison, choose one of three pilots on Twin Beams or load a matching scored replay with **Open my run**. The island uses eight fixture courses, separate from the 12-course Cup below.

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
