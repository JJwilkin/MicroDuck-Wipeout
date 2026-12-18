# Pool Party · Watch designs

![Splash Club and Poolside at the same recorded moment](preview/compare.jpg)

[Watch the walkthrough](preview/watch.mp4) or run `pnpm dev` from `render/` and open `/design/?style=poolside` on the local server. Switch designs mid-run, expand a pilot, or filter the reel to wipeouts. The prototype opens paused just before a swing ball hits.

| | Splash Club | Poolside | Race Day |
| --- | --- | --- | --- |
| Preview | [Desktop](preview/club.jpg) · [Phone](preview/club-phone.jpg) | [Desktop](preview/poolside.jpg) · [Phone](preview/poolside-phone.jpg) | [Desktop](preview/race.jpg) · [Phone](preview/race-phone.jpg) |
| Visual cues | Bright pool tiles, raised buttons and enamel medals | Faint tiles, flat medals and a smaller trophy | Checkered flag, slanted type and high-contrast scores |

**Recommendation** — Use Poolside for Watch and Play. The duck logo, gold cup and yellow Play button keep the pool theme clear. The quieter background leaves the robot and obstacles as the brightest part of the page.

## Applying it to the site

- Replace the design switch with Watch and Play. In Play, give Jump the yellow button and keep steering blue. Put restart and replay beside the recorded result.
- Keep the three ranks visible together. Expand a pilot to choose a specific course and show which replay is active. The prototype uses the [reported Cup standings](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/19) and opens a separate highlight for each pilot. The hosted page has the full course list.
- Preserve the existing personal runs on the same origin. This local prototype can open downloaded JSON and read runs saved in its own browser origin.

The [prototype](../../../render/design/) reuses the renderer, recorded poses, camera motion, sounds and score data. Run `node design/check.mjs` from `render/` with Chrome installed to check the narrow layout and pilot selection. [Credits and font licenses](../../../render/LICENSES.md).
