# Duck file

A duck is a Hugging Face model repo (or a local folder) with two files at its top level, plus
the `microduck-wipeout` tag on the model card. Publishing or updating the repo enters it: the
server lists tagged repos, pins the commit, checks the duck and races it.

```
manifest.json   Pollen's manifest (schema 2) with a "wipeout" block
duck.onnx       one network, called every 20 ms (50 Hz)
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
| `version` | `1` | This document |
| `file` | default `duck.onnx` | The network |
| `senses` | one or more of `body`, `camera`, `terrain`, `course` | Each becomes an input of the same name |
| `drives` | `joints` or `skills` | What the outputs control |
| `camera` | `rgb` (default) or `depth` | Only with the `camera` sense |
| `memory` | 0 (default) to 1024 | Size of a state vector carried between steps |

## Inputs (float32, batch dimension 1)

| Input | Shape | What it holds |
| --- | --- | --- |
| `body` | [1, 61] | Pollen's walker observation: trunk angular velocity (3), gravity in the trunk frame (3), joint positions relative to the default pose (14), joint velocities (14), last action (14), command (13). The servo encoders read after the gear backlash, as on the real robot. In a `joints` duck the command part is all zero; in a `skills` duck it is the command your duck sent last step. |
| `course` | [1, 34] | The simulator's view of the course (what Dodger v2 sees): 0 sideways offset y (m), 1 heading (rad), 2 distance to the finish (m, capped at 2), 3 deck height (constant), 4-9 deck half-width and obstacle type code at 0.10, 0.25 and 0.40 m ahead, 10-27 the next three moving obstacles (present flag, then five numbers each: distance ahead, sideways offset, and where it is in its cycle), 28 x / finish x, 29 share of time left, 30 trunk height above the surface under it, 31-33 turntable spin rate at 0.10, 0.25 and 0.40 m ahead. Zeros where there is nothing. |
| `terrain` | [1, 81] | A 9 x 9 height map, 4 cm apart, centred 8 cm ahead of the trunk and turned with the duck's heading; row index runs from behind to ahead, column index from right to left. Heights in metres relative to the surface under the trunk (the deck top on a flat course), clipped to ±0.1; -0.1 or below means no deck. |
| `camera` | [1, 3, 64, 64] or [1, 1, 64, 64] | The head camera (`head_camera` in Pollen's model), looking forward out of the face with a 45 degree vertical field of view, refreshed every second step (25 Hz). RGB in 0-1, channels first; depth in metres, capped at 2. |
| `memory` | [1, M] | Your previous `memory_next` (zeros at the start). |

## Outputs (float32, batch dimension 1)

| `drives` | Output | Shape | Meaning |
| --- | --- | --- | --- |
| `joints` | `joints` | [1, 14] | Joint actions in Pollen's convention (target = default pose + action, same order as `body`). Clipped to ±10. |
| `skills` | `command` | [1, 3] | Forward m/s (-0.5 to 0.8), sideways m/s (±0.3), turn rad/s (±1.5) for the walking skills |
| `skills` | `skill` | [1, 3] | Scores for `walk` (Pollen's velstand: stands, turns, sidesteps), `trail` (our fast walker, forward and back only), `jump` (one jump; the walker takes over again on landing or after 2 s) |
| any, with `memory` | `memory_next` | [1, M] | State for the next step |

Every duck runs on the stock Microduck: Pollen's model with servo dynamics, command delay and
gear backlash. Bodies and gear (rollers, stilts) come in a later version of this file.

## Checks before racing

- `manifest.json` parses and the `wipeout` block is as above.
- `duck.onnx` loads in onnxruntime on CPU, is at most 25 MB, and its input and output names
  and shapes match the table exactly.
- Smoke test: 50 calls with zeros and noise give finite outputs that change with the inputs,
  at under 10 ms per call on one CPU thread.

`python starter/wipeout.py check <folder>` runs the same checks, with the same messages.
