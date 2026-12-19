"""Score a skate run's checkpoints on the game's ice courses.

    python training/track_skate_skill.py <hf-user>/duck-skate-<date> [--seeds 3] [--every 50]

Each checkpoint is exported to ONNX (Pollen's exporter, in the microduck_rl checkout; PYTHON
picks its interpreter) and raced in the game's simulator by a scripted skater: blades up and
the trail walker off the ice, blades down and the checkpoint as the `skate` skill where the
surface 0.10 m ahead is ice. Prints finishes per course; ONNX files go to --out.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "sim" / "python"))
from duck_rl.course import Course  # noqa: E402
from duck_rl.entry import SKILL_FILES, friction_at  # noqa: E402
from duck_rl.replay import record_replay  # noqa: E402

TASK = "Mjlab-DuckSkate-Backlash-MicroDuck"
COURSES = ("ice-slide", "peak-frozen-chute", "peak-ice-shelf")
ICE_BELOW = 0.3


def skater(course: dict, speed: float = 0.3):
    def pilot(sim, _course):
        pose = sim.pose()
        ice = friction_at(course, pose.x + 0.10) < ICE_BELOW
        if sim.blades.down != ice:
            sim.blades.set(ice)
        turn = float(np.clip(-3.0 * pose.y - 2.0 * pose.yaw, -0.8, 0.8))
        return (speed, 0.0, turn, "skate") if ice else (0.4, 0.0, turn, "trail")
    return pilot


def export(repo: str, file: str, onnx: Path) -> None:
    from huggingface_hub import hf_hub_download
    checkpoint = hf_hub_download(repo, file)
    pollen = Path(os.environ.get("MICRODUCK_TRAIN_DIR", Path.home() / "pollen-robotics" / "microduck_rl"))
    onnx.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run([os.environ.get("PYTHON", "python"), "scripts/export.py", TASK, "--checkpoint-file",
                    checkpoint, "--onnx-file", str(onnx.resolve()), "--device", "cpu"],
                   cwd=pollen, check=True, capture_output=True)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("repo")
    parser.add_argument("--seeds", type=int, default=3)
    parser.add_argument("--every", type=int, default=50)
    parser.add_argument("--only", type=int, nargs="*", help="checkpoint iterations to score")
    parser.add_argument("--out", type=Path, default=Path("skate-runs"))
    args = parser.parse_args()
    from huggingface_hub import list_repo_files
    found = {int(m.group(1)): f for f in list_repo_files(args.repo)
             if (m := re.search(r"model_(\d+)\.pt$", f))}
    wanted = sorted(i for i in found if (args.only and i in args.only) or (not args.only and i % args.every == 0))
    courses = {c["name"]: c for c in json.loads((ROOT / "sim/web/courses.json").read_text())}
    for iteration in wanted:
        onnx = args.out / args.repo.split("/")[-1] / f"model_{iteration}.onnx"
        if not onnx.exists():
            export(args.repo, found[iteration], onnx)
        row = []
        for name in COURSES:
            spec = courses[name]
            outcomes = []
            for seed in range(args.seeds):
                replay = record_replay(Course.from_dict(spec), skater(spec), seed,
                                       skills={**SKILL_FILES, "skate": onnx}, skates=True, kind="custom")
                outcomes.append(replay["results"][0]["outcome"])
            row.append(f"{name} {outcomes.count('finished')}/{args.seeds} ({', '.join(outcomes)})")
        print(f"r{iteration}: " + "; ".join(row), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
