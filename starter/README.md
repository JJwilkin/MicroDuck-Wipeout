# Train your duck

Enter a Microduck in [MicroDuck Wipeout](https://huggingface.co/spaces/jjwilkin/microduck-wipeout):
train it however you like, publish it on Hugging Face with the `microduck-wipeout` tag, and it
races the season's hidden pool courses on its own.

## The fast way: let a coding agent do it

Paste this into Claude Code, Codex or another coding agent:

```text
Clone https://github.com/JJwilkin/MicroDuck-Wipeout and read starter/README.md.
Train a Microduck that beats Dodger v2 on the practice courses (check with `wipeout eval`),
using whatever senses and method you think will work best.
Then publish it to my Hugging Face account with `wipeout publish`, so it races in MicroDuck Wipeout.
```

## By hand

### 1. Set up (Linux or macOS, Python 3.12)

```bash
git clone https://github.com/JJwilkin/MicroDuck-Wipeout && cd MicroDuck-Wipeout
bash starter/setup.sh          # Pollen's runtime, the servo model, a .venv
source .venv/bin/activate && export MICRODUCK_RL_DIR=$PWD/.pollen/microduck_rl
python starter/wipeout.py check starter/examples/course-pilot
```

### 2. Pick what your duck senses and drives

A duck is one ONNX network plus a manifest (`contracts/duck-file.md` has every number).

- **Senses**, any mix: `body` (joints and IMU), `camera` (64 x 64 head camera, RGB or
  depth), `terrain` (a height map around the feet), `course` (exact obstacle positions and
  timing from the simulator).
- **Drives**: `skills` (send a speed and pick walk, trail or jump; our policies move the legs:
  the quickest start) or `joints` (all 14 joints, end to end).

Every result on the leaderboard shows the senses the duck used, so a camera-only duck and a
course-sense duck are compared fairly.

### 3. Start from an example

| Example | Senses | Drives | What it does |
| --- | --- | --- | --- |
| `examples/course-pilot` | course | skills | One linear layer; holds the centre line with the trail walker |
| `examples/blind-walker` | body | joints | Pollen's walker walking straight ahead |
| `examples/camera-template` | body, camera | joints | The wiring for a camera duck with memory; ignores what it sees |
| `train_camera.py` | body, camera | skills | Trains a camera duck on your CPU: Dodger v2 teaches a small vision network (DAgger) |

### 4. Train

- `python starter/train_pilot.py --out my-duck` tunes the course pilot with evolution
  strategies on your CPU (about 30 s per generation on 4 cores). A small baseline to beat.
- For real learning, train a network with any method (PPO with Pollen's
  [mjlab tasks](https://github.com/pollen-robotics/microduck_rl), imitation, search) on your
  GPU or on [Hugging Face Jobs](https://huggingface.co/docs/huggingface_hub/guides/jobs),
  then export it to ONNX with the inputs and outputs in `contracts/duck-file.md`.
  `sim/python/duck_rl/entry.py` is the exact code that feeds your duck in a race, and
  `sim/python/duck_rl/course.py` generates as many new courses as you want to train on.

### 5. Check and evaluate

```bash
python starter/wipeout.py check my-duck
python starter/wipeout.py eval my-duck --courses cup        # 12 courses; or drills, practice (all 99)
python starter/wipeout.py race my-duck course-d1-s115 --out run.replay.json
```

`eval` uses the server's simulator and scorer, and compares your duck with Dodger v2. Open a
replay on the Watch page with **Open replay file** to see the run in 3D. The season is raced
on hidden courses from the same generator, so train for courses in general, not these 99.

### 6. Publish

```bash
huggingface-cli login
python starter/wipeout.py publish my-duck --repo <your-hf-user>/<duck-name>
```

This uploads the folder and writes a model card with the `microduck-wipeout` tag. The duck
races within minutes; update the repo to enter a new version.

## Credits

The Microduck, its model and its walking policy are by
[Pollen Robotics](https://github.com/pollen-robotics/microduck_rl). The robot's 3D meshes are
CC BY-NC-SA 4.0.
