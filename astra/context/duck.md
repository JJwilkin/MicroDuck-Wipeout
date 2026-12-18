# The duck

Pollen Robotics' Microduck: open hardware, 3D-printed shells, 14 Dynamixel XL330 servos
(5 per leg, 4 for neck and head), about 20 cm tall.

- **Meshes:** Pollen publishes the robot as `microduck.glb` in the Space
  `pollen-robotics/microduck-simulator` on Hugging Face (Apache-2.0), with four colour
  variants defined in its `app/src/game/variants.js`. Use these as the source; credit them
  in `render/LICENSES.md`.
- **Posing:** a `Replay` lists rigid bodies per duck and gives each a world pose per frame.
  Map each mesh to its body by name and place it. The stock body list is in
  `contracts/README.md`.
- **Bodies and gear:** `stock` (legs), `rollers` (Pollen's wheeled variant, four passive
  wheels), `stilts-<height>` (extended legs). Gear adds or replaces bodies; the replay's
  `build.body` says which, and its `bodies` list is the truth.
- **Colour:** `ducks[].color` names a variant. Ghost ducks (`ghost: true`) are drawn
  translucent with no shadows and no effects.
- **Materials:** matte printed plastic with fine layer lines, darker servo bodies, a glossy
  camera-lens eye. It should look like a real desk robot.
- **Never** deform, re-pose, smooth or animate the duck beyond its recorded poses.
