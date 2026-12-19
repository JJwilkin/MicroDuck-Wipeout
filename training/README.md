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
