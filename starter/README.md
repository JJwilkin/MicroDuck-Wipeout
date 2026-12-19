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

**On the game's levels, with RL, on your CPU.** One command trains a pilot (it reads the senses
you pick and drives the stock skills) on the courses you name, with PPO:

```bash
python starter/wipeout.py train --courses island --name my-duck
```

`--courses` takes any mix, joined by commas, of sets (`island` is the eight courses of the island
map, `peak` the eight of Snow Peak; also `cup`, `drills`, `practice`), practice course names, and course files ending in
`.json`, such as one saved from the playground. Every ten iterations the current pilot is saved
as a duck folder and raced three times on each course, so you see where it stands course by
course:

```bash
python starter/wipeout.py runs                 # every run; one run shows points per course per checkpoint
python starter/wipeout.py stop <run-id>        # saves a checkpoint and stops
python starter/wipeout.py train --resume <run-id> --iterations 300   # carry on, to a new total
```

A run lives in `runs/<run-id>/` (`contracts/training-run.md`): its courses, every checkpoint as a
duck folder, the results, and replays you can open on the Watch page. The best checkpoint is
copied to `my-duck/`, ready for step 5.

- **See it in the browser.** Add `--hub <your-hf-user>/wipeout-training` and the run is mirrored
  to that Hugging Face dataset as it trains. Make the dataset public and open the
  [Training page](https://huggingface.co/spaces/jjwilkin/microduck-wipeout) with it: charts of
  each course over the checkpoints, and the replay behind every point.
- **Train on Hugging Face instead of your machine.** Add `--on hf --hub <dataset>` (optionally
  `--flavor cpu-upgrade --timeout 2h`). It starts a [Job](https://huggingface.co/docs/huggingface_hub/guides/jobs)
  on your account, which Hugging Face bills; `runs --hub <dataset>` follows it and
  `stop <run-id> --hub <dataset>` cancels it.
- **Bring your own RL.** `duck_rl.level_env.LevelEnv` is a reset/step environment for any list of
  courses, any senses, and either drive (`skills` or all 14 `joints`). It runs the race code
  itself, so what you train on is what you are scored on, and an episode's rewards add up to its
  points. `starter/train_level.py` is a complete trainer built on it, in plain NumPy.
- **Score a duck or a skill you trained elsewhere on the same courses.**
  `python starter/wipeout.py log my-run my-duck --courses island` adds it to a run as the next
  checkpoint, so its progress shows up the same way. `--skill trail=checkpoint.onnx` races with
  your ONNX in place of a stock skill (same inputs and outputs as Pollen's walking policies),
  which is how to follow a walking or jumping skill while it trains on a GPU.

Other ways in:

- `python starter/train_pilot.py --out my-duck` tunes the one-layer course pilot with evolution
  strategies (about 30 s per generation on 4 cores). A small baseline to beat.
- For a skill or a whole joints duck, train a network with any method (PPO with Pollen's
  [mjlab tasks](https://github.com/pollen-robotics/microduck_rl) on a GPU, imitation, search),
  then export it to ONNX with the inputs and outputs in `contracts/duck-file.md`.
  `sim/python/duck_rl/entry.py` is the exact code that feeds your duck in a race, and
  `sim/python/duck_rl/course.py` generates as many new courses as you want to train on.

To train a duck that wears skates, add `--gear skates --senses course,surface`: the pilot feels
the surface ahead and learns when to lower the blades.

To train the walking skill itself on the levels with a GPU, see
[`training/README.md`](../training/README.md).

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
