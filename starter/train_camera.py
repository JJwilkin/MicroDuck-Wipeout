"""Train a duck that sees only through its head camera, on your own CPU.

    python starter/train_camera.py --out camera-duck --rounds 5

The teacher is Dodger v2, which reads exact obstacle positions from the simulator. Each
round races the training courses, records every head-camera frame with the command the
teacher would give, and fits a small vision network to those commands (DAgger). From the
second round on, the student drives part of each race, so it also learns what to do
after its own mistakes. The result is a normal duck folder with senses body + camera.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import multiprocessing
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "sim" / "python"))
os.environ.setdefault("MUJOCO_GL", "egl")

TRAIN = [f"drill-{kind}-d{d}" for kind in ("sweeper", "swing_ball", "turntable", "pusher", "beam", "slick", "ramp")
         for d in (1, 2, 3)] + [f"course-d{1 + i % 3}-s{100 + i}" for i in range(0, 30)]
TEST = [f"course-d{1 + i % 3}-s{100 + i}" for i in range(30, 60)]


def courses() -> dict[str, dict]:
    return {c["name"]: c for c in json.loads((HERE.parent / "sim/web/courses.json").read_text())}


def _collect(job: tuple[str, int, dict | None, float]):
    import torch

    from duck_rl.course import Course
    from duck_rl.vision import CameraStudent, collect

    name, seed, weights, beta = job
    student = None
    if weights is not None:
        student = CameraStudent()
        student.load_state_dict(weights)
        student.eval()
    return name, collect(Course.from_dict(courses()[name]), seed, student, beta)


def _race(job: tuple[str, str, int]) -> tuple[str, dict]:
    from duck_rl.course import Course
    from duck_rl.entry import load_duck, race

    folder, name, seed = job
    return name, race(load_duck(folder), Course.from_dict(courses()[name]), seed)["results"][0]


def _pilot_race(job: tuple[str, str, int]) -> tuple[str, dict]:
    from duck_rl.course import Course
    from duck_rl.pilots import load_pilot
    from duck_rl.replay import record_replay

    pilot, name, seed = job
    return name, record_replay(Course.from_dict(courses()[name]), load_pilot(pilot), seed)["results"][0]


def workers() -> ProcessPoolExecutor:
    """A fresh pool. Spawned, not forked: a fork after torch has trained can deadlock."""
    return ProcessPoolExecutor(mp_context=multiprocessing.get_context("spawn"))


def evaluate(pool: ProcessPoolExecutor, folder: Path, names: list[str]) -> dict[str, dict]:
    return dict(pool.map(_race, [(str(folder), n, 0) for n in names]))


def summary(results: dict[str, dict]) -> str:
    done = sum(r["outcome"] == "finished" for r in results.values())
    pts = np.mean([r["points"] for r in results.values()])
    return f"{done}/{len(results)} finished, mean points {pts:.1f}"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", default="camera-duck", help="duck folder to write")
    parser.add_argument("--rounds", type=int, default=5)
    parser.add_argument("--epochs", type=int, default=6, help="passes over all data after each round")
    parser.add_argument("--train", default=",".join(TRAIN), help="comma-separated training course names")
    parser.add_argument("--test", default=",".join(TEST), help="comma-separated held-out course names")
    args = parser.parse_args()

    import torch

    from duck_rl.vision import CameraStudent, Dataset, export, fit

    torch.manual_seed(0)
    train, test = args.train.split(","), [n for n in args.test.split(",") if n]
    out = Path(args.out)
    log = out / "log.jsonl"
    out.mkdir(parents=True, exist_ok=True)
    student = CameraStudent()
    data = Dataset.empty()
    for r in range(args.rounds):
        # Fresh workers each round: every race builds a MuJoCo model and a camera context.
        with workers() as pool:
            beta = 1.0 if r == 0 else 0.5 ** r
            weights = None if r == 0 else {k: v.clone() for k, v in student.state_dict().items()}
            t0 = time.time()
            got = list(pool.map(_collect, [(n, 1000 * r + i, weights, beta) for i, n in enumerate(train)]))
            data = data.add([e for _, e in got])
            mixed = summary({n: e.result for n, e in got})
            student.train()
            loss = fit(student, data, args.epochs)
            torch.save(student.state_dict(), out / "student.pt")
            export(student, out, "Camera Duck", "Sees only its head camera; distilled from Dodger v2 with DAgger.")
            line = {"round": r + 1, "beta": beta, "frames": len(data.teacher),
                    "loss": round(loss, 5), "collect_runs": mixed, "seconds": round(time.time() - t0)}
            print(json.dumps(line), flush=True)
            with log.open("a") as f:
                f.write(json.dumps(line) + "\n")
    if test:
        with workers() as pool:
            results = evaluate(pool, out, test)
            (out / "test.json").write_text(json.dumps(results, indent=1) + "\n")
            print(f"held-out, camera duck: {summary(results)}", flush=True)
            for pilot, label in (("dodge-v2", "teacher (exact obstacle positions)"), ("centerline-v0", "blind, walks straight")):
                ref = dict(pool.map(_pilot_race, [(pilot, n, 0) for n in test]))
                print(f"held-out, {label}: {summary(ref)}", flush=True)


if __name__ == "__main__":
    main()
