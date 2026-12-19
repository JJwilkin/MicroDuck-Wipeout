# Python simulation

The Microduck in MuJoCo on Pollen's CPU runtime: courses, pilots, scoring and the replay
recorder. Moved here from the project's earlier `duck-rl` workspace.

| Path | What it is |
| --- | --- |
| `duck_rl/sim.py` | Headless duck with BAM actuators, backlash and a walking policy |
| `duck_rl/course.py` | Course data, generators, MuJoCo scene builder, moving obstacles |
| `duck_rl/run.py` | Runs a pilot through a course |
| `duck_rl/replay.py` | Records a run as a `Replay`, switching skills when the pilot asks; merges runs into a multi-duck replay |
| `duck_rl/level_env.py` | A reset/step training environment for any courses; each episode is a real race |
| `duck_rl/training_run.py` | A training run on disk: checkpoints raced on every course, replays, the Hugging Face mirror (`contracts/training-run.md`) |
| `duck_rl/scoring.py` | Outcome and points from a run's path |
| `duck_rl/perception.py`, `dodge.py`, `pilots.py` | What a pilot can see, the dodging pilot, named pilots |
| `duck_rl/jump.py`, `render.py` | Jump skill hand-off and measurement; chase-camera clips |
| `policies/` | ONNX policies. Pollen's are Apache-2.0 from `pollen-robotics/microduck-policies` on Hugging Face; the `dash`, `jump` and `trail` files were trained in this project |

## Setup

Python 3.12 (the BAM actuator package needs a version below 3.13).

```bash
git clone --depth 1 https://github.com/pollen-robotics/microduck_rl ~/pollen-robotics/microduck_rl
export MICRODUCK_RL_DIR=~/pollen-robotics/microduck_rl
uv venv -p 3.12 && source .venv/bin/activate
uv pip install mujoco onnxruntime onnx numpy scipy colorama jsonschema
uv pip install --no-deps "better-actuator-models @ git+https://github.com/Rhoban/bam.git@xl330m288t-mg-rl"
```

Record the fixtures, from the repository root:

```bash
PYTHONPATH=sim/python python tools/make_fixtures.py
```
