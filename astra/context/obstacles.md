# Obstacles

Exact shapes and parameters are in `contracts/README.md`. This page says what each one does
to the duck and what its skin must communicate. Colours are per world; silhouettes are not.

| Type | What it does | The skin must show |
| --- | --- | --- |
| `flat` | Rest area between obstacles | Clear, calm deck |
| `steps` | A low stepped pyramid, 1 to 3 cm per step. The duck trips on tall ones | Each step edge distinctly; height is the whole challenge |
| `ramp` | Up, across, down | The slope, with a surface that looks grippy |
| `rubble` | Uneven blocks up to about 2 cm | Individual bumps the feet catch on |
| `slick` | Low friction; the duck slides | Wet, icy or soapy, obviously slippery from a distance |
| `bouncy` | Soft pads that spring | Inflated, springy pads, visibly separate |
| `beam` | The deck narrows to as little as 12 cm with water either side | The narrow edge and the water beside it |
| `sweeper` | Two arms spin on a post: a high arm that hits the head and a low arm that hits the legs | Both arms and which way they turn; the low arm is the one that can be jumped |
| `swing_ball` | Balls swing side to side across the deck | The ball's path and size; something it hangs from |
| `turntable` | A spinning disc; the duck is carried round | That it turns, and which way (surface markings) |
| `pusher` | Paddles punch in fast from alternating sides, then retract slowly | Where each paddle is, which side, and how far it reaches |

Snow Peak adds mountain pieces (slope, camber, ledge, ridge, chute, gap, moguls, snowball) and
surfaces; see `astra/context/snow-peak.md`.

Notes for skins:

- A sweeper arm, ball or paddle is drawn at the pose of its body in the `Replay`. Supports
  (posts, ropes, pistons, gantries) are decoration you add; anchor them to the fixed course
  and make them follow the body.
- A swing ball moves in a straight line along y in the physics. Hanging it from a gantry on
  a rope is a good read, as long as the ball itself stays on the recorded pose.
- Effects are driven by events: `hit` carries the obstacle body, position and speed;
  `splash` carries position and speed.
- New obstacle ideas are welcome as proposals in a pull request description. They become real
  only when the platform adds them to the course generator.
