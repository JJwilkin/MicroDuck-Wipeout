# Train a skill on the game's levels (GPU)

`wipeout.py train` (see `starter/README.md`) trains a pilot: which way to go and which equipped
skill to use. This folder trains what is underneath, the walking skill itself, on the same
courses. It uses Pollen's GPU trainer (`microduck_rl`: mjlab, MuJoCo Warp, PPO), with the
terrain built from each course's `CourseSpec`, so a course from the playground works too.

```
# 1. start a run (a Hugging Face Job on your account, billed by Hugging Face)
WARM_CKPT=model_250.pt training/train_level_skill.sh ice-slide,drill-steps-d3

# 2. follow it on the levels while it trains
python training/track_level_skill.py <hf-user>/duck-level-<date> --courses ice-slide,drill-steps-d3 --watch 15
python starter/wipeout.py runs
```

To share a running skill, use the exported ONNX checkpoint from the run’s `skills/` folder.

```sh
python starter/wipeout.py pack-skill trail runs/YOUR_RUN/skills/model_250.onnx --name Stride --out trail.skill.json
```

Replace `YOUR_RUN` and the iteration with your saved checkpoint. Try the file under **Build duck →
Skills** or [equip it on a pilot](../starter/README.md#install-a-motor-skill). Pilot training
keeps the motor weights fixed. This GPU task trains the motor weights.

| File | What it does |
| --- | --- |
| `duck_level_env_cfg.py` | The task `Mjlab-DuckLevel-Backlash-MicroDuck`. One terrain column per course, six rows from an eased copy (obstacle sizes and slipperiness at 30%, gaps a step wide) to the course as raced. The duck is told to walk the centre line at 0.3 to 0.7 m/s; it is paid for ground covered and for reaching the finish, and an episode ends in the water, on a fall, after 2.5 s without new ground, or at the finish. Not finishing costs points: the water least, a fall or a stall most. Finishing moves a duck up a row; covering less than half moves it down. |
| `setup_level_task.sh` | Puts the task and the chosen courses into a checkout of `microduck_rl` (cloned to `~/pollen-robotics/microduck_rl`, or `$MICRODUCK_TRAIN_DIR`). |
| `train_level_skill.sh` | Starts the run. `WHERE=hf` (default) or `WHERE=here`; `FLAVOR`, `TIMEOUT`, `ITERS`, `ENVS`; `WARM_CKPT` is the walking checkpoint to start from. |
| `track_level_skill.py` | Exports each checkpoint to ONNX, races it behind a pilot's `trail` skill on the courses and records a training run, so `wipeout.py runs` and the Training page show progress per level. The ONNX files are kept in the run folder under `skills/`. |
| `level_bench.py` | Runs a checkpoint inside the training sim on one row and prints finishes, splashes and distance per course. Run it from the `microduck_rl` checkout. |

Watch a run's first hour: `Curriculum/terrain_levels` falling back to 0 with no finishes means the
duck has found something better paid than walking the course. Stop the run and look at the
per-term rewards in its log.

Limits to know about:

- Moving obstacles (sweeper, pendulum, pusher, turntable) are plain deck in the training sim.
  The skill learns the ground; dodging stays with the pilot.
- The skill is blind (body senses only), so it cannot time a jump over a wide gap such as
  Hilltop Leap's. Gaps need a jump skill and a pilot that calls it.
- On a CPU the trainer runs, slowly; it is enough to test a change (`WHERE=here ENVS=32 ITERS=2`).

# Teach the duck to roll across gaps (GPU)

A second task, `Mjlab-DuckRoll-Backlash-MicroDuck`, starts from Pollen's forward roll and widens
the gap it crosses: the duck plants its head on the far deck and its legs swing over.

```
training/train_roll_skill.sh                                    # a Hugging Face Job, billed by Hugging Face
training/score_roll_checkpoint.sh model_500.pt runs/roll-500    # export to ONNX and score it
python training/roll_bench.py roll=roll.onnx leap=sim/python/policies/leap-hill.onnx walk
```

`roll_bench.py` needs `MICRODUCK_RL_DIR` set to the `microduck_rl` checkout.

| File | What it does |
| --- | --- |
| `roll_gaps.json`, `gap_set.py` | The gaps, as data: 504 to train on (4 to 24 cm wide) and 160 to test on, at widths and arrivals the trainer never sees. Each row has the gap's width and step, the far deck's length, and how the duck arrives. |
| `duck_roll_env_cfg.py` | The task. Its docstring explains what is paid and what ends a try. |
| `dash_run_states.pt` | Recorded moments of a running duck, for the tries that start mid-run. |
| `setup_roll_task.sh`, `train_roll_skill.sh` | Install the task in a `microduck_rl` checkout and start a run (`WHERE=hf` or `WHERE=here`). |
| `roll_bench.py`, `score_roll_checkpoint.sh` | Score skills on the test gaps in the game's simulator. |

Before any training, on the 160 test gaps: Pollen's roll crosses 43 (28 of the 32 under 8 cm, none
from 15 cm up), the walker 17 and the stock leap 13.

The first run (4,096 ducks, stopped at iteration 490) crossed 65 of the 160 at iteration 100 and 66
at 400, including 4 of 8 at 15.5 cm. It then stayed level: it practised only gaps up to 8 cm,
because widening needed 60% success and training noise held it near 57%. Widening now starts at
14 cm and needs 40%.

The second run (from the first's iteration 400, 80 minutes) crossed 96 of the 160 at iteration 200
and levelled off at 117 to 118 from 500 to 900. The practice gaps reached 22 cm.
