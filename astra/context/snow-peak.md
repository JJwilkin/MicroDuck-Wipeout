# World 2: Snow Peak

Status: **approved, being built** (2026-12-19). The Snow Peak cup is real: eight courses with
`"world": "snow-peak"` in `sim/web/courses.json`, built from the contract's segment types
(`slope`, `gap`, `surface`, `walls`, `slick`, `beam`, `steps`, `rubble`), with fixtures
`astra/fixtures/peak-*.replay.json`. The pieces in the "Pieces" table that are not contract
types yet (camber, ledge, ridge, chute, moguls, snowball) and skates are still proposals.
Where this page and `contracts/README.md` differ, the contract wins.

## The Snow Peak cup

| # | Course (`name`) | Title | What it is | Climbs |
| --- | --- | --- | --- | --- |
| 1 | `peak-base-camp` | Base Camp | Two gentle packed-snow slopes | 0.14 m |
| 2 | `peak-mogul-meadow` | Mogul Meadow | Slopes and two mogul fields (rubble) | 0.12 m |
| 3 | `peak-snow-stairs` | Snow Stairs | Snow steps, a slope, taller steps, an ice patch | 0.07 m |
| 4 | `peak-ice-shelf` | Ice Shelf | A climb, then two ice sheets | 0.07 m |
| 5 | `peak-ridge-walk` | Ridge Walk | A climb, then two narrow ridges (12 and 9 cm half-width) | 0.10 m |
| 6 | `peak-frozen-chute` | Frozen Chute | A climb, then a walled ice chute down | 0.05 m |
| 7 | `peak-crevasse` | Crevasse Crossing | Two crevasses (5 and 7 cm) between packed snow | 0.13 m |
| 8 | `peak-summit-run` | Summit Run | The finale: slopes, moguls, banked ice, a ridge, a crevasse, an icy descent | 0.28 m |

Packed snow is `surface.friction` 0.5; ice is below 0.3 (a `slick` segment, or a surface of
0.08 to 0.15). The physics is the same as Pool Party: a trunk below `deck.top_z` is out
(`splash` event). In this world draw that as a drop to a snowfield far below, never water.
The fixtures `peak-ridge-drop`, `peak-crevasse-drop` and `peak-summit-run` show ducks going off.

Full design: <https://claude.ai/artifact/SLtVPeLXZmLh3VU2TgP4jG>

## Round the mountain (2026-12-19)

Josh asked for Snow Peak to be one real 3D mountain with the courses wrapping round its
contours, not a forward-facing stack. A `bend` segment now curves the deck (see
`contracts/README.md`, "Bends"), and a second cup of eight curved courses winds about two and
a half times round the peak:

| # | Course | Title | Shape |
| --- | --- | --- | --- |
| 1 | `peak-camp-loop` | Base Camp Loop | Two gentle left curves on packed snow |
| 2 | `peak-mogul-traverse` | Mogul Traverse | S-bend over moguls along the contour |
| 3 | `peak-switchbacks` | Switchback Stairs | Snow steps and two 180-degree hairpins |
| 4 | `peak-ice-ring` | Ice Shelf Ring | Two long icy bends with low walls |
| 5 | `peak-spur-ridge` | Spur Ridge | Narrow beams along a spur, joined by a bend |
| 6 | `peak-bobsled` | Bobsled Bend | Downhill icy 90-degree turn with walls |
| 7 | `peak-glacier` | Glacier Crossing | Gaps between climbing bends |
| 8 | `peak-summit-spiral` | Summit Spiral | Three-quarter climbing loop round the summit, beam and ice patch |

`peak-round-layout.json` suggests where each sits on a 4.6 m mountain; the orientation may
change. `snow-peak-round/` holds rough renders of the shapes from the simulator, not looks.

## The idea

A miniature mountain at duck scale. The course climbs, tilts and narrows; snow and ice change
the grip under every step, and falling off is easy. Pool Party is a sunny pool; Snow Peak is
crisp, high and windswept, with the same toy-like, built-at-duck-scale charm (a pine cone the
size of a boulder, a thermos as a ski hut).

## Worlds are places you travel to

The site becomes a map of worlds: Pool Party is World 1, Snow Peak is World 2. A gondola carries
the duck from the pool deck, up through cloud, to a mountain station (about 4 s, skippable).
Use an original look: nothing that reads as another game's world map, pipes or characters.

A Snow Peak course has `"world": "snow-peak"` in its CourseSpec. Its shapes still come only
from the CourseSpec; the world pack never changes a size, position or motion.

## Surfaces

Any piece can be laid in one of four surfaces. A viewer, and a camera duck, must tell them
apart at a glance, because the grip is the challenge.

| Surface | Grip | Must look |
| --- | --- | --- |
| `rock` | High | Dry stone, grippy |
| `packed` | Medium | Firm, groomed snow with texture |
| `powder` | Sticky; feet sink about 1 cm | Soft, deep, fluffy; footprints |
| `ice` | Very low | Glassy, blue, reflective; obviously slippery from far away |

## Pieces (proposed)

| Piece | Shape | The skin must show |
| --- | --- | --- |
| `slope` | A slab that climbs or drops (grade up to 30%); the next piece starts at the new height | The gradient, and whether it goes up or down |
| `camber` | Path tilted across its width (5 to 20 degrees), low edge open to the drop | Which side is downhill, and the drop beyond it |
| `ledge` | Path 6 to 14 cm wide along a rock wall, drop on the other side | The wall, the narrow path, the void |
| `ridge` | Crest 8 to 16 cm wide with steep slopes both sides | The crest line; the slopes you would slide down |
| `chute` | Corridor 10 to 18 cm wide between walls, sometimes roofed (0.24 to 0.32 m) | Tightness; the roof if there is one |
| `gap` | A crevasse across the path, 5 to 25 cm | Its edges and depth; where to land |
| `moguls` | Rounded bumps 1 to 3 cm high | Each bump |
| `snowball` | 1 to 3 balls (5 to 8 cm radius) rolling down a slope, simulated freely | The ball and where it comes from |

Off the course is a drop to a snowfield far below, not water. A duck whose trunk falls 12 cm
below the surface is out.

## Skates (built)

Gear the duck wears on both feet (`build.body` is `skates`). Each foot has a blade holder that
slides 15 mm down out of the foot (blades down: glide) or up into it (blades up: walk); a
`blades` event with `down` true or false marks each change. Bodies, in the replay's list:
`skate_l`, `skate_r` (the holder, which moves) and `skate_l_w0`..`skate_l_w2`,
`skate_r_w0`..`skate_r_w2` (wheels). In the physics each wheel is a 12 mm sphere on a hinge, a
stand-in for a thin blade: draw one thin steel blade on the holder, about 55 mm long, its lower
edge 3 mm above the holder body's origin (so 12 mm below the sole when the blades are down and
3 mm above it when they are up), and do not draw the wheels. Fixtures:
`skates-glacier-slide` and `skates-frozen-chute` (walk up with blades raised, lower them at the
top of the ice and glide down).

## Events (proposed)

| Event | Meaning | Show |
| --- | --- | --- |
| `drop` | The duck left the course (instead of `splash`) | A powder burst far below; a small cloud |
| `slip` | A foot slid more than 3 cm on one step | Ice spray or a skid mark |
| `blades` | Skates went down or up (`state`) | A short metallic click and glint |
| `land`, `hit`, `fall`, `finish` | As in Pool Party | Snow puffs, not water |
