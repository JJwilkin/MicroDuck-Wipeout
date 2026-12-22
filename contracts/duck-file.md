# Duck file

A duck is a Hugging Face model repo (or a local folder) with a pilot, a manifest, optional motor packs and
the `microduck-wipeout` tag on the model card. Publishing or updating the repo enters it: the
server lists tagged repos, pins the commit, checks the duck and races it.

```
manifest.json   Pollen's manifest (schema 2) with a "wipeout" block
duck.onnx       pilot or direct joint network, called every 20 ms (50 Hz)
<slot>.skill.json   one per custom motor slot in v2
README.md       model card; its front matter carries the tag
```

## `manifest.json`

Pollen's existing format, so a duck repo is also a normal Microduck policy repo. Only the
`wipeout` block is read by the race:

```json
{
  "schema_version": 2, "model_api": 1, "obs_len": 61, "action_len": 14,
  "robot": {"model": "microduck", "hw_rev": 1, "servos": "xl330", "control_hz": 50},
  "name": "Zoomer",
  "description": "Camera-only duck trained with PPO.",
  "policies": [{"file": "duck.onnx", "kind": "perpetual", "slot": "wipeout"}],
  "wipeout": {
    "version": 1,
    "senses": ["body", "camera"],
    "drives": "joints",
    "camera": "rgb",
    "memory": 64
  }
}
```

| Key | Values | Meaning |
| --- | --- | --- |
| `version` | `1` or `2` | v1 for stock skills or direct joints, v2 for custom motor packs |
| `skills` | v2 only | Nonempty array of unique custom motor slot names |
| `file` | default `duck.onnx` | A single top-level .onnx filename |
| `senses` | one or more of `body`, `camera`, `terrain`, `course`, `surface` | Each becomes an input of the same name |
| `drives` | `joints` or `skills` | What the outputs control |
| `camera` | `rgb` (default) or `depth` | Only with the `camera` sense |
| `memory` | 0 (default) to 1024 | Size of a state vector carried between steps |
| `gear` | `[]` (default) or `["skates"]` | Gear the duck wears for every run; each item adds an output |

## Pilot and motor skills

A pilot reads the senses and chooses a command. Each motor model turns a command into
joint actions. In manual Play, the human supplies the decisions. A direct joint model
already supplies joint actions and cannot equip motors.

For example, this pilot needs `trail.skill.json` and `skate.skill.json` beside its ONNX file.
All other slots use the stock weights. Ranked races use the same commit for every file.

```json
{"version":2,"senses":["course","surface"],"drives":"skills","gear":["skates"],"skills":["trail","skate"]}
```

| Slot | Human control | Pilot control |
| --- | --- | --- |
| `walk` | Stand, turn or sidestep | Skill index 0 |
| `trail` | Move forward or back, push fully forward to sprint | Skill index 1 |
| `jump` | Jump button or Space | Skill index 2 |
| `skate` | Skate button or B | Positive `blades` with walk or trail, requires skates |

The three-way `skill` output stays the same. The plural `skills` field declares replacements.
The client defines icons, controls and gear by slot. A download supplies only these JSON fields.

| Field | Format |
| --- | --- |
| `version` | Integer 1 for the motor file, independent of the duck version |
| `slot` | Must match the filename |
| `name` | 1–48 ASCII letters, digits, spaces, dots, underscores or hyphens, starting with a letter or digit |
| `weights` | Standard padded base64 of little-endian float32, entire JSON file at most 1,500,000 bytes |

Use [pack-skill](../starter/README.md#install-a-motor-skill) with a compatible Pollen export.
It checks the graph, joint order and tensor shapes against the slot template. The browser and
arena supply the observation layout, pose, joint mapping and ELU network. In order, store the
input mean, normalization divisor, then the row-major weight matrix (output rows) and bias of
each dense layer. Hidden widths are 512, 256 and 128. Walk has 61 inputs and 14 outputs
(791,584 bytes total). Other slots have 65 inputs and 15 outputs (800,324 bytes). All values
must be finite with magnitude at most 1,000 and divisors at least 0.000001.

## Inputs (float32, batch dimension 1)

| Input | Shape | What it holds |
| --- | --- | --- |
| `body` | [1, 61] | Pollen's walker observation: trunk angular velocity (3), gravity in the trunk frame (3), joint positions relative to the default pose (14), joint velocities (14), last action (14), command (13). The servo encoders read after the gear backlash, as on the real robot. In a `joints` duck the command part is all zero; in a `skills` duck it is the command your duck sent last step. |
| `course` | [1, 34] | The simulator's view of the course (what Dodger v2 sees): 0 sideways offset y (m), 1 heading (rad), 2 distance to the finish (m, capped at 2), 3 deck height (constant), 4-9 deck half-width and obstacle type code at 0.10, 0.25 and 0.40 m ahead, 10-27 the next three moving obstacles (present flag, then five numbers each: distance ahead, sideways offset, and where it is in its cycle), 28 x / finish x, 29 share of time left, 30 trunk height above the surface under it, 31-33 turntable spin rate at 0.10, 0.25 and 0.40 m ahead. Zeros where there is nothing. |
| `terrain` | [1, 81] | A 9 x 9 height map, 4 cm apart, centred 8 cm ahead of the trunk and turned with the duck's heading; row index runs from behind to ahead, column index from right to left. Heights in metres relative to the surface under the trunk (the deck top on a flat course), clipped to ±0.1; -0.1 or below means no deck. |
| `camera` | [1, 3, 64, 64] or [1, 1, 64, 64] | The head camera (`head_camera` in Pollen's model), looking forward out of the face with a 45 degree vertical field of view, refreshed every second step (25 Hz). RGB in 0-1, channels first; depth in metres, capped at 2. |
| `surface` | [1, 3] | Sliding friction of the walkable surface at 0.10, 0.25 and 0.40 m ahead along the course: 1 is plain deck, 0.5 packed snow, about 0.05 ice. |
| `memory` | [1, M] | Your previous `memory_next` (zeros at the start). |

## Outputs (float32, batch dimension 1)

| `drives` | Output | Shape | Meaning |
| --- | --- | --- | --- |
| `joints` | `joints` | [1, 14] | Joint actions in Pollen's convention (target = default pose + action, same order as `body`). Clipped to ±10. |
| `skills` | `command` | [1, 3] | Forward m/s (-0.5 to 0.8), sideways m/s (±0.3), turn rad/s (±1.5) for the walking skills |
| `skills` | `skill` | [1, 4] | Scores for `walk` (Pollen's velstand: stands, turns, sidesteps), `trail` (our fast walker, forward and back only), `jump` (one jump in place; the walker takes over again on landing or after 2 s), `leap` (one long jump straight ahead across a gap, from a standstill or a run; pick it with the toes a few centimetres from the edge; it lands upright up to about 10 cm past where it takes off; the walker takes over again on landing or after 2 s). Ducks made before `leap` may output [1, 3] and still race. |
| any, with `gear: ["skates"]` | `blades` | [1, 1] | Above 0 lowers the skate blades (wheels on the snow, the duck glides along its feet); 0 or below raises them (soles on the snow). Read every step, so the duck can switch mid-run. |
| any, with `memory` | `memory_next` | [1, M] | State for the next step |

Every duck runs on the stock Microduck: Pollen's model with servo dynamics, command delay and
gear backlash. Other bodies and gear (rollers, stilts) come in a later version of this file.

## Skates

With `gear: ["skates"]` the duck wears skates on every course (see `sim/python/duck_rl/skates.py`):
each foot carries a blade of three passive wheels on a holder that slides 15 mm. Blades down,
the wheels touch the snow and roll freely along the foot but grip across it, so the duck glides
forward and holds a sideways tilt on ice. Blades up, the soles touch as usual. They start up.
Rolling drag is about 1% of the load on ice, so a duck with its blades down speeds up on any
icy downhill and coasts on the flat; on rock and deck the wheels barely roll. Like a real
skater, it cannot walk forward on free wheels: it moves by pushing sideways off an edge or by
rolling downhill. The walking skills were trained without skates and lose their balance once
the duck is rolling, so with the blades down a `skills` duck's `walk` and `trail` are driven by
the equipped `skate` skill instead (by default `policies/skate-run1-r499.onnx`, trained on wheels on icy
flats, descents and banks; it follows the command like the walkers). `jump` uses the equipped jump model. A `joints` duck drives its own joints either way. Results
show a `blades` event each time they change and the body `skates`.

## Checks before racing

- `manifest.json` parses and the `wipeout` block is as above.
- `duck.onnx` loads in onnxruntime on CPU, is at most 25 MB, and its input and output names
  and shapes match the table exactly.
- Smoke test: 50 calls with zeros and noise give finite outputs that change with the inputs,
  at under 10 ms per call on one CPU thread.

`python starter/wipeout.py check <folder>` runs the same checks, with the same messages.
