"""Follow a GPU skill run on the game's levels.

    python training/track_level_skill.py <hf-user>/<run-name> --courses ice-slide,drill-steps-d3

Each checkpoint the GPU job saves (``model_<iteration>.pt`` in the run's Hugging Face model repo)
is exported to ONNX with Pollen's exporter, put behind the ``trail`` skill of a pilot duck, and
raced on the courses. The result is a training run like the ones ``wipeout.py train`` writes, so
``wipeout.py runs`` and the Training page show the skill's progress on every level. The ONNX files
are kept in the run folder under ``skills/``.

``--from-folder`` reads checkpoints from a local folder (a ``WHERE=here`` run) instead of the hub.
"""

from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "sim" / "python"))

from duck_rl.training_run import RUNS, TrainingRun, resolve_courses  # noqa: E402

TASK = "Mjlab-DuckLevel-Backlash-MicroDuck"
CHECKPOINT = re.compile(r"model_(\d+)\.pt$")


def checkpoints(args) -> dict[int, str]:
    """Iteration -> where its checkpoint is (a path in the hub repo, or a local file)."""
    if args.from_folder:
        names = [str(p) for p in Path(args.from_folder).rglob("model_*.pt")]
    else:
        from huggingface_hub import list_repo_files

        names = list_repo_files(args.source, repo_type="model")
    return {int(m.group(1)): name for name in names if (m := CHECKPOINT.search(name))}


def export(args, where: str, onnx: Path) -> None:
    if args.from_folder:
        checkpoint = Path(where).resolve()
    else:
        from huggingface_hub import hf_hub_download

        checkpoint = Path(hf_hub_download(args.source, where, repo_type="model"))
    onnx.parent.mkdir(parents=True, exist_ok=True)
    env = {k: v for k, v in os.environ.items() if k != "MUJOCO_GL"}
    subprocess.run(
        [*os.environ.get("TRAIN_PYTHON", "uv run python").split(), "scripts/export.py", args.task, "--checkpoint-file", str(checkpoint),
         "--onnx-file", str(onnx.resolve()), "--device", "cpu"],
        cwd=args.trainer, env=env, check=True, stdout=subprocess.DEVNULL)


def open_run(args) -> TrainingRun:
    name = args.name or Path(args.source).name
    mine = sorted(p for p in Path(args.runs).glob(f"{name}-*") if (p / "run.json").exists())
    if mine:
        return TrainingRun(mine[-1])
    import json

    manifest = json.loads((args.pilot / "manifest.json").read_text())["wipeout"]
    return TrainingRun.create(
        name, "GPU skill on the levels (mjlab PPO)", resolve_courses(args.courses),
        manifest["senses"], manifest["drives"],
        {"source": args.source, "skill": args.skill, "pilot": args.pilot.name},
        root=args.runs, hub=args.hub)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("source", help="the run's Hugging Face model repo, or a label with --from-folder")
    parser.add_argument("--courses", default="ice-slide,drill-steps-d3",
                        help="sets, course names or .json files, as for `wipeout.py train`")
    parser.add_argument("--from-folder", help="read model_*.pt from this folder instead of the hub")
    parser.add_argument("--pilot", type=Path, default=ROOT / "starter" / "examples" / "course-pilot",
                        help="the duck that drives the skill")
    parser.add_argument("--skill", default="trail", help="the stock skill the checkpoint stands in for")
    parser.add_argument("--task", default=TASK, help="the mjlab task the checkpoints come from")
    parser.add_argument("--name", help="name of the training run (default: the repo's name)")
    parser.add_argument("--every", type=int, default=1, help="score every Nth checkpoint")
    parser.add_argument("--seeds", type=int, default=3, help="races per course")
    parser.add_argument("--watch", type=float, default=0,
                        help="keep checking for new checkpoints every this many minutes")
    parser.add_argument("--runs", default=str(RUNS), help="folder that holds training runs")
    parser.add_argument("--hub", help="mirror the run to this Hugging Face dataset")
    parser.add_argument("--trainer", default=os.environ.get(
        "MICRODUCK_TRAIN_DIR", str(Path.home() / "pollen-robotics" / "microduck_rl")),
        help="the microduck_rl checkout that training/setup_level_task.sh prepared")
    args = parser.parse_args()

    run = open_run(args)
    while True:
        done = {row["train"].get("iteration") for row in run.rows()}
        found = sorted(checkpoints(args).items())
        todo = [(n, where) for n, where in found[::args.every] if n not in done]
        for iteration, where in todo:
            onnx = run.folder / "skills" / f"model_{iteration}.onnx"
            export(args, where, onnx)
            row = run.record(args.pilot, iteration, seeds=args.seeds,
                             train={"iteration": iteration, "skill": f"skills/{onnx.name}"},
                             skill_files={args.skill: onnx})
            levels = ", ".join(f"{k} {v['finished']}/{v['runs']}" for k, v in row["levels"].items())
            print(f"iteration {iteration}: mean {row['mean_points']:.1f} points ({levels})", flush=True)
        if not args.watch:
            break
        time.sleep(args.watch * 60)
    print(f"Run {run.meta['id']} in {run.folder}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
