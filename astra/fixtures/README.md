# Fixtures

Recorded replays the renderer is built and checked against. Each `<name>.replay.json`
validates against `contracts/replay.schema.json` and embeds its course. All but one come from
the Python simulation with the stock duck, at 50 Hz; `tools/make_fixtures.py` records them
again. `idle-timeout` comes from the browser game's own recorder.

| Name | Shows | Events beyond start and segment |
| --- | --- | --- |
| `clean-finish` | A four-obstacle course finished without a fall, 29 s | finish |
| `hits-but-finishes` | A harder course; swing balls clip the duck but it finishes, 26 s | hit, finish |
| `sweeper-knockdown` | A sweeper arm knocks the duck down on the deck | hit, fall |
| `sweeper-splash` | A fast sweeper knocks the duck into the water | hit, splash |
| `ball-knockoff` | A swing ball knocks the duck down, then off the deck | hit, fall, splash |
| `pusher-splash` | Paddles punch the duck off the deck | hit, splash |
| `beam-slip` | The duck walks off the narrow beam | splash |
| `steps-trip` | The duck trips on steps and falls on the deck | fall |
| `turntable-ride` | The duck rides a slow turntable, which carries it round, and finishes | finish |
| `turntable-spinout` | A fast turntable carries the duck off the deck into the water | splash |
| `three-duck-race` | Three ducks plus two ghosts on one course; Straight Line splashes, the rest finish, 24 s | finish, splash |
| `jump-and-finish` | On an open deck: a brisk walk, one jump, walks on to the finish | jump, land, finish |
| `double-jump-splash` | Two jumps; the second landing goes wrong and the duck ends in the water | jump, land, splash |
| `sprint` | A sprint down an open deck at about 0.5 m/s, finishing in 4.6 s | finish |
| `gap-splash` | Hilltop Leap: the duck climbs a 10 cm hill and steps into the 14 cm gap at the top | jump, land, splash |
| `ice-slide-fall` | Glacier Slide: climbs the hill, then falls on the ice chute | jump, land, fall |
| `ice-slide-finish` | Glacier Slide: a slow walk up, slipping down the walled ice chute, finished in 36 s | jump, land, finish |
| `idle-timeout` | Recorded by the browser game: the duck stands at the start until time runs out, 41 s | timeout |

Notes:

- Turntables are real hinged bodies: the disc carries the duck. Fixtures recorded before this
  fix showed the duck walking across a spinning disc as if it were still.
- In `three-duck-race` the ducks ran in separate simulations and pass through each other.
- Ducks carry a `color` of `yellow`, `blue`, `purple` or `gray`.
- The last three fixtures switch skills: `frames.skill` moves between `walk` (standing),
  `trail` (walking and sprinting) and `jump`. In the others it is `walk` throughout.
- `gap-splash`, `ice-slide-fall` and `ice-slide-finish` run on raised segments (`slope`, `gap`,
  `surface`, `walls`); see "Height" in `contracts/README.md`. Their short `jump` events are
  stumbles, not jumps.
- Slick pads became real ice on 2026-12-18 (they used to grip like deck) and are banked 8%;
  `clean-finish` and `three-duck-race` moved to courses without ice so they still show finishes.
- Recording is deterministic: running the tool again reproduces every frame.

Not yet recorded: the rollers body and the stilts body, which the Python sim does not load
yet.
