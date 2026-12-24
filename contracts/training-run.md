# Training run

What a training run leaves behind: which courses it trains on, how every checkpoint did on each
of them, and the replays worth watching. `sim/python/duck_rl/training_run.py` writes it,
`starter/wipeout.py runs` and the Training page (`site/training.html`) read it, and they compute
nothing beyond layout. A sample is in `astra/fixtures/site/training/`.

Any trainer can keep one, whatever it trains (a pilot, a skill, a whole joints duck) and
wherever it runs: `wipeout train` does it itself, and `wipeout log` adds a checkpoint from a
duck trained elsewhere.

## Layout

```text
<runs>/                         a local folder (runs/ by default), or the root of a Hugging Face dataset
  index.json                    every run, newest first
  <run id>/
    run.json                    what the run is
    courses.json                the CourseSpecs it trains on, so a custom course travels with it
    progress.jsonl              one line per checkpoint
    checkpoints/c0000/          each checkpoint as a duck folder (manifest.json, duck.onnx)
    best/                       the checkpoint with the highest mean points
    replays/c0000/<course>.replay.json
    state.npz                   the trainer's own state, for --resume (optional, any format)
```

Mirrored to a dataset `<user>/<name>`, the same paths sit under
`https://huggingface.co/datasets/<user>/<name>/resolve/main/`. The dataset must be public for
the Training page to read it.

## `index.json`

```jsonc
{ "version": 1,
  "runs": [ { "id": "island-pilot-20261219-011702", "name": "Island Pilot", "method": "ppo-pilot",
              "senses": ["course"], "drives": "skills", "status": "running",
              "started_at": "2026-12-19T01:17:02Z", "updated_at": "2026-12-19T01:40:10Z",
              "checkpoints": 4, "levels": 8,          // how many courses
              "best": { "checkpoint": 3, "mean_points": 131.2, "finished": 6 },
              "job": null } ] }
```

## `run.json`

The index entry plus:

```jsonc
{ "version": 1,
  "status": "running",        // queued, running, done, stopped, failed
  "host": "my-laptop", "pid": 4242,   // where a local run lives
  "hub": "user/wipeout-training",     // the dataset it is mirrored to, or null
  "job": { "id": "...", "url": "https://huggingface.co/jobs/...", "flavor": "cpu-upgrade" },  // or null
  "levels": [ { "id": "drill-steps-d1",     // the course name
                "title": "Coral Steps",
                "obstacles": ["steps"],
                "time_limit_s": 30,
                "reference_points": 133.1 } ],   // Dodger v2 on this course, or null
  "config": { },                      // the trainer's settings, free-form
  "checkpoints": 4,
  "best": { "checkpoint": 3, "mean_points": 131.2, "finished": 6 } }
```

`status` is what the trainer last wrote. A run that died without saying so still reads
`running`; `wipeout runs` checks the process or the job and says so.

A run started on the site (`site/hub.ts`) is written by the browser before its job exists: `status`
is `queued`, `host` and `pid` are null, `progress.jsonl` is empty, and `config` holds only the
settings that differ from the trainer's defaults. The job then opens it with `--resume`. Its course
set is also kept at `sets/<set>.courses.json` in the dataset root. `browsers.json`, a list of random
keys, lets the browser that started a run find this dataset again (`site/my-runs.ts`).

A job that is cut off cannot write its last status. The site writes `failed` or `stopped` for it the
next time its owner, signed in, opens the run or starts another. Until then the Training page shows a
run that has not reported for 45 minutes as "no reports".

`config.from_duck` is the duck a run was trained on top of (`--from-duck`, or "Remix" on the site),
pinned as `owner/name@commit`. The run has that duck's senses, gear and skills.

## `progress.jsonl`

One JSON object per line, in checkpoint order. Checkpoint 0 is the duck before any training.

```jsonc
{ "checkpoint": 3,
  "steps": 122880,              // training steps so far, in the trainer's own unit
  "at": "2026-12-19T01:40:10Z", "elapsed_s": 1388.2,
  "mean_points": 131.2,         // mean of the courses' points
  "finished": 6,                // courses finished in every race
  "train": { },                 // the trainer's own numbers, free-form
  "levels": {
    "drill-steps-d1": {
      "points": 134.9,          // mean over the races, scored by sim/python/duck_rl/scoring.py
      "finished": 3, "runs": 3, // races finished, races run (each with a different servo-lag seed)
      "outcome": "finished",    // the first race's outcome: finished, fell, splashed, timed_out
      "progress": 1.0,          // mean share of the course covered
      "finish_time_s": 5.14,    // the fastest finish, or null
      "stuck_on": null,         // the obstacle type a failed race stopped at, or null
      "replay": "replays/c0003/drill-steps-d1.replay.json"   // relative to the run folder
    } } }
```

A course's replay is kept when its outcome changes or its points beat every earlier
checkpoint's by more than a point; otherwise `replay` repeats the path already kept. It is the
first race of that checkpoint, and may be missing from a sample.

## Stopping

A file named `stop` in a local run's folder asks the trainer to save a checkpoint and exit after
the iteration it is on (`wipeout stop <id>` writes it). A run on a Hugging Face Job is stopped by
cancelling the job, after which `wipeout stop` marks the mirrored run `stopped`.
