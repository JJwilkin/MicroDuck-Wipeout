"""Train the course-pilot duck with evolution strategies, on your own CPU.

    python starter/train_pilot.py --out my-duck --generations 30

It perturbs the pilot's linear weights, races each version on a set of practice courses,
and moves the weights towards the versions that scored more points. It is a small,
honest baseline: about 30 s per generation on 4 cores. For more, swap in a neural network
and a real RL algorithm (PPO with mjlab, on your GPU or Hugging Face Jobs); the duck file
stays the same.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "sim" / "python"))
import make_examples  # noqa: E402

TRAIN = ["course-d1-s100", "course-d1-s106", "course-d1-s115", "drill-sweeper-d2",
         "drill-swing_ball-d2", "drill-turntable-d2", "drill-beam-d3", "drill-steps-d1"]
SHAPES = [(34, 3), (3,), (34, 3), (3,)]


def unflatten(theta: np.ndarray) -> list[np.ndarray]:
    out, i = [], 0
    for shape in SHAPES:
        n = int(np.prod(shape))
        out.append(theta[i:i + n].reshape(shape))
        i += n
    return out


def score(job: tuple[np.ndarray, str, int]) -> float:
    theta, course_name, seed = job
    import tempfile

    from duck_rl.course import Course
    from duck_rl.entry import load_duck, race

    courses = {c["name"]: c for c in json.loads((HERE.parent / "sim/web/courses.json").read_text())}
    with tempfile.TemporaryDirectory() as tmp:
        make_examples.course_pilot(Path(tmp) / "duck", unflatten(theta))
        replay = race(load_duck(Path(tmp) / "duck"), Course.from_dict(courses[course_name]), seed)
    return replay["results"][0]["points"]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", default="my-duck", help="duck folder to write")
    parser.add_argument("--generations", type=int, default=30)
    parser.add_argument("--population", type=int, default=8, help="pairs of perturbations per generation")
    parser.add_argument("--sigma", type=float, default=0.05)
    parser.add_argument("--lr", type=float, default=0.03)
    args = parser.parse_args()
    os.environ.setdefault("MUJOCO_GL", "egl")
    theta = np.concatenate([p.ravel() for p in make_examples.course_pilot_start()])
    rng = np.random.default_rng(0)
    best, best_score = theta.copy(), -1.0
    with ProcessPoolExecutor() as pool:
        for gen in range(args.generations):
            noise = rng.normal(size=(args.population, theta.size))
            candidates = [theta + args.sigma * n for n in noise] + [theta - args.sigma * n for n in noise] + [theta]
            seed = gen  # new servo-lag draws each generation, so the pilot cannot overfit one
            jobs = [(c, name, seed) for c in candidates for name in TRAIN]
            points = np.array(list(pool.map(score, jobs))).reshape(len(candidates), len(TRAIN)).mean(axis=1)
            plus, minus = points[:args.population], points[args.population:2 * args.population]
            ranks = (plus - minus) / (points[:-1].std() + 1e-6)
            theta = theta + args.lr / (args.population * args.sigma) * (ranks @ noise)
            if points[-1] > best_score:
                best, best_score = candidates[-1].copy(), points[-1]
            print(f"generation {gen + 1}: current {points[-1]:.1f}, best {best_score:.1f}, "
                  f"population max {points.max():.1f}", flush=True)
    out = Path(args.out).resolve()
    make_examples.course_pilot(out, unflatten(best), name="My Duck")
    print(f"Wrote {out}. Next: python starter/wipeout.py eval {args.out}")


if __name__ == "__main__":
    main()
