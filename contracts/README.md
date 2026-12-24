# Contracts

Two JSON formats. `course-spec.schema.json` and `replay.schema.json` are the authority;
this page explains them. Both carry `"version": 1`.

## Units and axes

Metres, seconds, radians. Right-handed, **z up**: `x` runs down the course from start to
finish, `y` is to the duck's left, `z` is up. Quaternions are `[w, x, y, z]` (MuJoCo order).
The duck is small: the deck is 0.44 m wide and the duck stands about 0.2 m tall.

A three.js scene is y-up. Put the whole course under one group rotated -90 degrees about X
(`group.rotation.x = -Math.PI / 2`) and use contract coordinates unchanged inside it. When
copying a quaternion into three.js use `quaternion.set(x, y, z, w)`.

## CourseSpec

A course is a deck over water: a run-up, then segments in order, then a run-out. It runs
straight along +x unless it has a `bend` (see Bends).

- `name` is the course id (`course-d1-s100`); runs, scores and replays key on it.
  `title` (optional) is a display name for people ("Bounce House"). Show `name` when it is
  missing. Adding an optional field like this keeps `version` 1: every v1 reader still works.

- `world` (optional) names the world the course belongs to, a folder in `worlds/`
  (`snow-peak`). Missing means `pool-party`. The renderer draws the course in that world.
  Snow Peak courses are built from the same segment types; off the deck is a long drop to
  a snowfield instead of water (the physics is the same: below `deck.top_z` is out).

- `deck`: `top_z` 0.03 (walking surface), `half_width` 0.22, `runup` 0.35 (flat deck before
  the first segment, starting at x = -0.2), `runout` 0.3 (flat deck after the finish line).
- `water_z`: 0. A duck whose trunk drops below `deck.top_z` has splashed (see Height for gaps).
- Segment `i` starts at `x0 = runup + sum(length of segments before it)` and ends at
  `x0 + length`. `finish_x` is the end of the last segment.

Each segment has `type`, `length`, and three numbers whose meaning depends on the type:

| Type | Shape | `size` | `count` | `rate` |
| --- | --- | --- | --- | --- |
| `flat` | Plain deck | unused | unused | unused |
| `steps` | A stepped pyramid across the full width, up then down | rise per step (m) | steps up | unused |
| `ramp` | Up-slope, flat top, down-slope, each a third of the length | slope (rise over run) | unused | unused |
| `rubble` | A grid of 5 cm blocks of random height, seeded by the course `seed` | max block height (m) | unused | unused |
| `slick` | An ice sheet with low friction, banked: level with the deck on the centre line, rising towards the left edge (+y) | friction coefficient | unused | sideways grade (0 is flat) |
| `bouncy` | `count` soft pads, 12 mm thick, along the segment | softness (higher is bouncier) | pads | unused |
| `beam` | The deck narrows; water on both sides | beam half-width (m) | unused | unused |
| `sweeper` | A post at the segment centre with a high arm and a low arm that spin | spin (rad/s) | unused | start angle (rad) |
| `swing_ball` | `count` balls of radius 0.07 swinging across the deck | swing amplitude (m) | balls | cycles per second |
| `turntable` | A spinning disc replaces the deck; radius is half the length | spin (rad/s) | unused | start angle (rad) |
| `pusher` | `count` paddles on alternating sides punch across the deck | reach (m) | paddles | cycles per second |
| `slope` | The deck climbs (or drops) at a steady grade; later segments start at the new height | signed grade (rise over run) | unused | unused |
| `gap` | Open water across the full width: no deck at all | signed landing height change (m) | unused | unused |
| `snowball` | `count` snowballs roll across the deck from left (+y) to right, spaced along the segment, each starting off the deck and wrapping round once it has rolled off the other side | snowball radius (m) | snowballs | rolling speed (m/s) |
| `bend` | The deck turns along a circular arc; `length` is the arc length on the centre line, and every later segment follows the new heading | turn (degrees, positive is to the left) | unused | grade while turning (rise over run, signed) |

### Height

A course can climb. Each segment starts at a base height above `deck.top_z`: 0 for the
first, then each `slope` adds `size * length`, each `bend` adds `rate * length` and each
`gap` adds `size`. A segment's deck
is solid from the water up to `top_z + base`, and every shape above is placed relative to
that surface (a sweeper's arm heights, a ball's centre, a step's rise). The run-out sits at
the height the last segment ends at. A `slope` is a 1 cm slab over a deck at its lower
end's height; a `gap` has nothing under it, so a duck that drops in lands in the water.

### Optional segment fields

- `surface`: `{"friction": f}` sets the sliding friction of the segment's walkable surfaces
  (plain deck is 1). Ice is about 0.03 to 0.1. Like `slick`, it uses contact priority, so the
  surface's own friction is what the duck's feet get (MuJoCo would otherwise use the larger
  of the two).
- `walls`: height (m) of low walls, 12 mm thick, standing on the deck surface along both
  edges (inner face 0.208 m from the centre line), on `flat`, `slope`, `slick` and `bend`
  segments. They follow a slope's grade and a bend's curve.

A duck is down when its trunk is less than 0.07 m above the surface under it. Being down does
not end a run: the duck may roll, or get up and carry on, and can finish that way. The run
ends as `fell` once the duck lies still (trunk within 3 cm of one spot) for more than 2 s, or
is not back on its feet (up for 0.5 s) 5 s after going down. It is in the water
(`splashed`), which ends the run at once, when it is off the deck edge, below `top_z`, or
over a gap and below the gap's lower lip.

### Bends

A `bend` makes a course curve. Course coordinates are then measured along its centre line:
`x` is the distance along it and `y` the offset to its left, so `x0`, `finish_x`, base
heights, segment sizes and the down and out rules above all read as before. Only where the
deck sits in the world changes.

The run-up starts at the world origin facing +x. A segment's start pose `(X, Y, heading)` is
the previous segment's end pose; straight segments keep the heading, and a bend of turn `θ`
(radians, `size` in degrees times π/180) over arc length `L` has curvature `k = θ / L`.
After `s` metres of a bend that starts at `(X, Y, h)`:

```
X(s) = X + (sin(h + k s) - sin h) / k
Y(s) = Y - (cos(h + k s) - cos h) / k
heading(s) = h + k s
```

Every segment's shapes are drawn exactly as on a straight course, in a frame whose origin is
its start pose: rotate its local x along the heading. A bend's deck is a curved strip of width
`2 * half_width`, at the base height plus `rate` times the distance along it. The physics
builds each bend from 3-degree straight pieces, so a smooth curve within 1 mm of them is
correct. Moving obstacles after a bend move along that segment's turned y axis, and their
poses in the Replay are already in the world.

Replay frames and event `pos` values are world coordinates, as always. Scoring and pilots use
course coordinates. A `segment` event still fires when the duck passes a segment's start `x0`.

Moving obstacles are named bodies, and a `Replay` carries their poses, so the renderer never
computes motion. Body names: `s<i>_sweeper`, `s<i>_turntable`, `s<i>_ball<k>`,
`s<i>_paddle<k>`, where `i` is the segment index and `k` counts from 0.

Reference dimensions for skins (these are the collision shapes; a skin should enclose them
closely, because a viewer must see what the duck actually hits). On a raised segment, add
its base height to every z below:

- Sweeper: high arm is a capsule of radius 0.018 at z = top_z + 0.17, reaching 0.27 m along
  the body's +x; low arm radius 0.012 at z = top_z + 0.04, reaching 0.27 m along -x. The post
  is visual only.
- Swing ball: sphere of radius 0.07, centre at z = top_z + 0.13. It moves along y only.
- Pusher paddle: box 0.10 x 0.04 x 0.14 (x, y, z), centre at z = top_z + 0.07, resting just
  outside the deck edge.
- Turntable: cylinder of radius `length / 2`, top flush with the deck.

## Replay

One run of one or more ducks on one course, sampled at a fixed rate (`hz`; recorded runs use 50, the
robot's control rate). The same structure is streamed frame by frame during live play.

- `course`: the full `CourseSpec`, embedded, so a replay is self-contained.
- `ducks[]`: `id`, `label`, `build` (`body`, `skills`, `pilot`), `color` (a variant name),
  and `bodies`: the ordered list of rigid body names that `frames.ducks` poses refer to.
- `obstacles`: ordered list of moving obstacle body names.
- `frames.t`: time of each frame.
- `frames.ducks[d][f]`: for duck `d`, frame `f`, a flat array of 7 numbers per body in
  `bodies` order: `x, y, z, qw, qx, qy, qz`, world frame.
- `frames.obstacles[f]`: the same layout for `obstacles`.
- `frames.skill[d][f]` (optional): name of the skill driving the duck, for the HUD.
- `frames.command[d][f]` (optional): the pilot's command for the step that produced the
  frame: forward m/s, lateral m/s, yaw rate rad/s. With `seed` it is what a server needs to
  run a human's run again.
- `seed`: seed of the run's servo-lag noise. The same seed and commands reproduce a run
  exactly on the same simulator build; the browser and Python simulators use different
  generators, so a seed does not carry across them.
- `events[]`: `t`, `type`, `duck` (index), and where relevant `pos`, `speed`, `body`,
  `segment`.
- `results[]`: per duck, the scorer's output (`outcome`, `finish_time_s`, `progress`,
  `points`, ...). Display only; never recompute a score in the renderer.

Event types:

| Type | Meaning | Extra fields |
| --- | --- | --- |
| `start` | The run begins | |
| `segment` | The duck's trunk enters a segment | `segment` |
| `jump` | Both feet leave the deck | `pos` |
| `land` | A foot touches down after a jump | `pos`, `speed` |
| `hit` | An obstacle strikes the duck | `body`, `pos`, `speed` |
| `fall` | The run ends because the duck crashed: it lay still on the deck, or did not get back up in time. A tumble it recovers from has no event | `pos` |
| `splash` | The trunk reaches the water surface | `pos`, `speed` |
| `finish` | The trunk crosses `finish_x` | `pos` |
| `timeout` | The time limit ran out | |
| `blades` | A duck on skates lowered (`down` true) or raised (`down` false) its blades | `down` |

Bodies are rigid. The renderer places each mesh at its recorded pose and interpolates between
frames (lerp position, slerp rotation) when the display rate differs from `hz`.

The stock duck's bodies, in order: `trunk_base`, `yaw2roll`, `hip_l`, `upper_leg_left`,
`leg_left`, `ankle_left`, `cable_guide`, `neck_pitch`, `yaw_bearing_surface`,
`bottom_head_shell`, `jaw`, `yaw2roll_2`, `hip_l_2`, `upper_leg_right`, `leg_right`,
`ankle_right`. Gear variants add bodies; always read the list from the replay.

Skates (`build.body` `skates`) add `skate_l` and `skate_r`, the blade holders that slide 15 mm
out of the feet, and `skate_l_w0`..`skate_l_w2`, `skate_r_w0`..`skate_r_w2`, the 12 mm wheels
that stand in for each blade in the physics. Each wheel touches the course through a contact
pair whose grip and rolling drag depend on the surface: long glides on ice, short ones on
packed snow, almost none on the deck (`sim/python/duck_rl/skates.py`).

The simulation has no water. A duck that leaves the deck falls freely through `water_z`, and
recording stops when its trunk is 12 cm under the surface, or 2 s after the run is decided.
The renderer hides what is under the surface with the splash. A `hit` can follow a `fall`:
obstacles keep moving and may strike a downed duck.

`speed` on a `hit` is the closing speed between the obstacle's surface and the duck's trunk at
the contact point; on a `splash` it is the trunk's speed.
