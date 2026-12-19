# Run W2: Snow Peak, a real world

## Goal
Make Snow Peak a world you can look at, travel to and watch ducks race on, not a diorama.
Josh's words (2026-12-19): "It needs to be much bigger and I feel like it should be a little bit
in the distance and actually have ducks walking on it."

Today `render/island/peak.ts` puts a small mountain model right beside Pool Party Island, and
the Snow Peak view has no courses or ducks. Replace that with:

1. **From Pool Party Island:** a big mountain rising out of the sea some distance away, across
   open water, clearly a separate place. It should dominate the horizon behind the island
   (several times the island's height) without crowding it, and stay readable through the fog
   at that distance. The gondola cable runs from the island out across the water to it.
2. **At Snow Peak:** the mountain itself is the world. The eight Snow Peak cup courses are laid
   on its flanks, climbing from a base station by the water to the summit, each with a numbered
   pin like the island's gates. Ducks race on them live, the way the island's lanes do
   (`sim/web/island-worker.js` already runs any course in `sim/web/courses.json`, the Snow Peak
   ones included): Follow duck, Drive yourself, the arrows between courses, Free camera and the
   Leaderboard all work here as on the island.
3. **Travel:** the gondola trip between the two, both ways, as today, but now covering the
   real distance.

Courses keep their true size (each is 3 to 6 m long, the deck 0.44 m wide, the duck about
0.2 m tall). The mountain is what grows: build it around the courses, with the drop beside each
course reading as a long fall to snow far below.

## Read first
Everything `prompts/world-template.md` lists, plus `astra/context/snow-peak.md` (the cup table),
the approved concept in `astra/art-board/snow-peak/combined/`, `astra/decisions.md`,
`render/island/island.ts`, `render/island/peak.ts`, `sim/web/island-worker.js`, and the
`astra/fixtures/peak-*.replay.json` fixtures.

## Where you may write
`render/`, `worlds/`, `site/`. Never compute physics: every height and pose comes from the
CourseSpec and the replay or live frames.

## Build
- `worlds/snow-peak/`: a skin for every segment type the cup uses; packed snow, ice and rock
  that a viewer tells apart instantly (ice glassy and blue; packed snow groomed); Bluebird by
  day and Lantern Vale at night as the approved concept pairs them.
- The mountain set: base station, chalets, pines, lamps on the rock side of ledges, peaks and
  cloud beyond, red gondolas and navy gates. Light falling snow.
- Effects: a powder burst far below for `splash` in this world, snow puffs for `land` and
  `fall`, ice spray when a duck slides on ice. Wind ambience; crunch and skid sounds.
- Courses with `"world": "snow-peak"` render in this world in the Watch viewer too.
- Keep the island's frame rate: the distant mountain is a cheap level of detail; full detail
  only once you travel there.

## Done when
- From the island the mountain reads as big and far away (screenshots at 1440 x 900 and
  390 x 844), and on Snow Peak all eight courses run live ducks (a video of at least three
  lanes racing, and of Follow duck on Summit Run).
- Every `peak-*` fixture renders in the Watch viewer with the duck's feet on the drawn
  surfaces along the whole run, and the drops read as falls, not splashes.
- The template's checks pass, and `tools/build_site.sh` still builds.

## Hand back
One pull request from `graphics/world-snow-peak` against `main`. Set W2 to `in review`.
