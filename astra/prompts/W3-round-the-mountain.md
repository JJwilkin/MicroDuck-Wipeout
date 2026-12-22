# Run W3: Snow Peak round the mountain

## Goal
Make Snow Peak one mountain in the middle of its world, with the cup winding round it. Josh's
words (2026-12-19): "restructure the world to be more like a mountain and the world goes around
it, it doesn't need to be so forward oriented, let's make it actually 3d. let's think about
courses that could fit the contours of a mountain."

The cup now has eight courses that **curve**. A new segment type, `bend`, turns the deck along a
circular arc, so each course follows a contour of the mountain instead of running straight up
its front. Laid end to end, they climb about two and a half times round the peak, from Base Camp
Loop on the south foot to Summit Spiral near the top. The camera can orbit the whole mountain,
and courses are visible on every face.

The eight straight `peak-*` courses from W2 stay playable but leave the mountain. The new ones
are `peak-camp-loop`, `peak-mogul-traverse`, `peak-switchbacks`, `peak-ice-ring`,
`peak-spur-ridge`, `peak-bobsled`, `peak-glacier` and `peak-summit-spiral` (titles in
`sim/web/courses.json`).

## Read first
`astra/AGENTS.md`, `contracts/README.md` (the `bend` row and the "Bends" section: the
centre-line formula, and how every other segment is drawn in its start pose's frame),
`astra/context/snow-peak.md`, `render/course.ts`, `render/island/island.ts`,
`render/island/peak.ts`, `sim/web/island-worker.js`, and the `astra/fixtures/round-*.replay.json`
fixtures. Mock-ups rendered from the simulator, for shapes only and not for looks:
`astra/context/snow-peak-round/`.

## Where you may write
`render/`, `worlds/`, `site/`. Never compute physics. Every deck pose comes from the
CourseSpec through the contract's centre-line formula, and duck and obstacle poses come from
the replay or the live frames, which are already in world coordinates.

## Parts
Part 1 is done: `render/track.ts` and `render/course.ts` draw bends, and the cameras follow them.
Check the look and carry on from part 2.

1. **Draw bends** in `render/course.ts`, for every world. Put each segment in a group placed at
   its start pose `(X, Y, heading)`, and draw a bend as a curved deck strip at the right height,
   with walls on curves, and the ice or packed-snow skin from `surface`. Straight courses must
   render exactly as before. The fixtures must show the duck's feet on the drawn deck all the
   way round, including through the hairpins on `round-switchbacks`.
2. **One mountain in the middle.** Build Snow Peak as a single peak with the eight courses on
   ledges cut into its flanks, so the snow sits around each track and drops away below it. A
   suggested placement for each course is in `astra/context/peak-round-layout.json` (start
   point, heading and height on a mountain of 4.6 m radius). Josh may change the orientation,
   so read placements from one table, never hard-code them twice. Courses keep their true size;
   the mountain grows around them.
3. **Orbit.** The Snow Peak view orbits the mountain (drag, and a slow idle turn), and Follow
   duck tracks a duck round bends without swinging wildly. Pins number the courses 1 to 8 in
   climbing order, and the arrows between courses follow that order.
4. **Live lanes.** The eight new courses are in `sim/web/courses.json` and `scenes.json`, so
   `island-worker.js` runs them like any other. Point the Snow Peak lanes at them.
5. **From Pool Party Island**, the distant mountain and the gondola keep working as in W2.

## Done when
- Every `round-*` fixture plays in the Watch viewer and on Snow Peak with the duck on the drawn
  deck for the whole run. Screenshots of each go in `render/preview/`.
- Videos: one orbit of the whole mountain with live ducks on at least three courses, and
  Follow duck through the Switchback Stairs hairpins.
- Straight courses and the island look unchanged, and `tools/build_site.sh` still builds.

## Hand back
One pull request from `graphics/round-the-mountain` against `main`. Set W3 to `in review`.
