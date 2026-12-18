# Pool Party · Watch designs

![Splash Club and Race Day at the same recorded moment](preview/compare.jpg)

[Watch the walkthrough](preview/watch.mp4) or run `pnpm dev` from `render/` and open `/design/` on the local server. Switch designs mid-run, expand a pilot, or filter the reel to wipeouts. The prototype opens paused just before a swing ball hits.

| | Splash Club | Race Day |
| --- | --- | --- |
| Preview | [Desktop](preview/club.jpg) · [Phone](preview/club-phone.jpg) | [Desktop](preview/race.jpg) · [Phone](preview/race-phone.jpg) |
| First read | Watch the obstacle and the duck | Compare the pilots |
| Visual cues | Pool tiles, a gold cup, raised buttons and enamel medals | Checkered flag, slanted type and high-contrast scores |

**Recommendation** — Use Splash Club for Watch and Play. The medal colors echo the pool set, and the yellow primary control stays easy to spot against the water. Borrow Race Day’s large numbers for split times and personal bests. Keep the replay first on a phone.

## Applying it to the site

- Replace the design switch with Watch and Play. In Play, give Jump the yellow button and keep steering blue. Put restart and replay beside the recorded result.
- Keep the three ranks visible together. Expand a pilot to choose a specific course and show which replay is active. The prototype uses the [reported Cup standings](https://github.com/JJwilkin/MicroDuck-Wipeout/pull/19) and opens a separate highlight for each pilot. The hosted page has the full course list.
- Preserve the existing personal runs on the same origin. This local prototype can open downloaded JSON and read runs saved in its own browser origin.

The [prototype](../../../render/design/) reuses the renderer, recorded poses, camera motion, sounds and score data. Run `node design/check.mjs` from `render/` with Chrome installed to check the narrow layout and pilot selection. [Credits and font licenses](../../../render/LICENSES.md).
