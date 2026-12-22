"""Train a duck that sees only through its head camera.

    python starter/train_camera.py --out camera-duck --rounds 5
    python starter/train_camera.py --on hf --hub <you>/camera-duck --size large --train wide --rounds 10

The teacher is Dodger v2, which reads exact obstacle positions from the simulator. Each
round races the training courses, records every head-camera frame with the command the
teacher would give, and fits a small vision network to those commands (DAgger). From the
second round on, the student drives part of each race, so it also learns what to do
after its own mistakes. The result is a normal duck folder with senses body + camera.

Racing is CPU work (MuJoCo and a 64 x 64 render per frame); fitting uses a GPU when
there is one. ``--on hf`` runs the same command as a Hugging Face Job and uploads the
duck folder to ``--hub`` after every round.
"""
from __future__ import annotations

import argparse
import json
import multiprocessing
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "sim" / "python"))
from duck_rl.training_run import cores  # noqa: E402

os.environ.setdefault("MUJOCO_GL", "egl")

DRILLS = [f"drill-{kind}-d{d}" for kind in ("sweeper", "swing_ball", "turntable", "pusher", "beam", "slick", "ramp")
          for d in (1, 2, 3)]
TEST = [f"course-d{1 + i % 3}-s{100 + i}" for i in range(30, 60)]
TRAIN_SETS = {
    "small": DRILLS + [f"course-d{1 + i % 3}-s{100 + i}" for i in range(0, 30)],
    # Every drill and gauntlet plus the first 30 random courses; never the TEST courses.
    "wide": [f"drill-{kind}-d{d}" for kind in ("steps", "ramp", "rubble", "slick", "bouncy", "beam", "sweeper",
                                               "swing_ball", "turntable", "pusher") for d in (1, 2, 3)]
    + [f"course-d{1 + i % 3}-s{100 + i}" for i in range(0, 30)] + [f"gauntlet-d{1 + i % 3}-s{200 + i}" for i in range(9)],
}
#: Network sizes: ``width`` scales every layer, ``features`` is one frame's summary.
SIZES = {"small": {"width": 1, "features": 64}, "large": {"width": 2, "features": 128}}


def courses() -> dict[str, dict]:
    return {c["name"]: c for c in json.loads((HERE.parent / "sim/web/courses.json").read_text())}


def _collect(job: tuple[str, int, dict | None, float]):
    from duck_rl.course import Course
    from duck_rl.vision import CameraStudent, collect

    name, seed, saved, beta = job
    student = None
    if saved is not None:
        student = CameraStudent(**saved["config"])
        student.load_state_dict(saved["state"])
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


def workers(n: int) -> ProcessPoolExecutor:
    """A fresh pool. Spawned, not forked: a fork after torch has trained can deadlock."""
    return ProcessPoolExecutor(n, mp_context=multiprocessing.get_context("spawn"))


def summary(results: list[dict]) -> str:
    done = sum(r["outcome"] == "finished" for r in results)
    return f"{done}/{len(results)} finished, mean points {np.mean([r['points'] for r in results]):.1f}"


def upload(out: Path, hub: str | None, message: str) -> None:
    if not hub:
        return
    from huggingface_hub import HfApi

    HfApi().upload_folder(repo_id=hub, folder_path=str(out), commit_message=message)


def launch(args: argparse.Namespace) -> None:
    """Run this same command as a Hugging Face Job."""
    from huggingface_hub import HfApi, get_token

    if not args.hub:
        raise SystemExit("--on hf needs --hub <user>/<model repo>: the job uploads the duck there.")
    repo = os.environ.get("WIPEOUT_REPO", "https://github.com/JJwilkin/MicroDuck-Wipeout")
    ref = os.environ.get("WIPEOUT_REF", "main")
    forwarded = [a for a in sys.argv[1:] if a not in ("--on", "hf")]
    script = (
        "apt-get update -qq && apt-get install -y -qq git libegl1 libegl-mesa0 libgl1-mesa-dri >/dev/null && "
        f"git clone --depth 1 -b {ref} {repo} wipeout && cd wipeout && bash starter/setup.sh && "
        "uv pip install --python .venv/bin/python torch onnxscript && "
        "source .venv/bin/activate && export MICRODUCK_RL_DIR=$PWD/.pollen/microduck_rl && "
        f"python starter/train_camera.py --out /tmp/camera-duck {' '.join(forwarded)}")
    api = HfApi()
    api.create_repo(args.hub, exist_ok=True, private=True)
    job = api.run_job(image="ghcr.io/astral-sh/uv:python3.12-bookworm", command=["bash", "-c", script],
                      flavor=args.flavor, timeout=args.timeout, secrets={"HF_TOKEN": get_token()})
    print(f"Training on Hugging Face ({args.flavor}): {job.url}\nThe duck uploads to "
          f"https://huggingface.co/{args.hub} after every round.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", default="camera-duck", help="duck folder to write")
    parser.add_argument("--rounds", type=int, default=5)
    parser.add_argument("--epochs", type=int, default=6, help="passes over all data after each round")
    parser.add_argument("--size", choices=sorted(SIZES), default="small", help="network size")
    parser.add_argument("--train", default="small",
                        help=f"a course set ({', '.join(TRAIN_SETS)}) or comma-separated course names")
    parser.add_argument("--test", default=",".join(TEST), help="comma-separated held-out course names")
    parser.add_argument("--seeds", type=int, default=1, help="races per training course each round")
    parser.add_argument("--workers", type=int, default=cores(), help="parallel races")
    parser.add_argument("--hub", help="Hugging Face model repo to upload the duck to after every round")
    parser.add_argument("--on", choices=["here", "hf"], default="here")
    parser.add_argument("--flavor", default="a10g-largex2", help="Hugging Face Jobs hardware")
    parser.add_argument("--timeout", default="4h", help="Hugging Face Jobs time limit")
    args = parser.parse_args()
    if args.on == "hf":
        launch(args)
        return

    import torch

    from duck_rl.vision import CameraStudent, Dataset, export, fit

    torch.manual_seed(0)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    train = TRAIN_SETS.get(args.train) or args.train.split(",")
    test = [n for n in args.test.split(",") if n]
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    print(f"{len(train)} training courses x {args.seeds} seeds, {args.size} network, fitting on {device}, "
          f"{args.workers} racing workers", flush=True)
    student = CameraStudent(**SIZES[args.size])
    data = Dataset.empty()
    for r in range(args.rounds):
        beta = 1.0 if r == 0 else 0.5 ** r
        saved = None if r == 0 else {"config": student.config, "state": student.state_dict()}
        jobs = [(n, 1000 * r + 100 * s + i, saved, beta) for s in range(args.seeds) for i, n in enumerate(train)]
        t0 = time.time()
        # Fresh workers each round: every race builds a MuJoCo model and a camera context.
        with workers(args.workers) as pool:
            got = list(pool.map(_collect, jobs))
        data = data.add([e for _, e in got])
        raced = summary([e.result for _, e in got])
        student.train()
        loss = fit(student, data, args.epochs, device=device)
        torch.save({"config": student.config, "state": student.state_dict()}, out / "student.pt")
        export(student, out, "Camera Duck", "Sees only its head camera; distilled from Dodger v2 with DAgger.")
        line = {"round": r + 1, "beta": beta, "frames": len(data.teacher), "loss": round(loss, 5),
                "collect_runs": raced, "seconds": round(time.time() - t0)}
        print(json.dumps(line), flush=True)
        with (out / "log.jsonl").open("a") as f:
            f.write(json.dumps(line) + "\n")
        upload(out, args.hub, f"round {r + 1}: {raced}")
    if test:
        with workers(args.workers) as pool:
            results = dict(pool.map(_race, [(str(out), n, 0) for n in test]))
            lines = [f"held-out, camera duck: {summary(list(results.values()))}"]
            for pilot, label in (("dodge-v2", "teacher (exact obstacle positions)"),
                                 ("centerline-v0", "blind, walks straight")):
                ref = dict(pool.map(_pilot_race, [(pilot, n, 0) for n in test]))
                lines.append(f"held-out, {label}: {summary(list(ref.values()))}")
        (out / "test.json").write_text(json.dumps(results, indent=1) + "\n")
        (out / "test.txt").write_text("\n".join(lines) + "\n")
        print("\n".join(lines), flush=True)
        upload(out, args.hub, "held-out scores")


if __name__ == "__main__":
    main()
