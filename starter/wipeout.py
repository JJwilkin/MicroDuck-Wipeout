"""MicroDuck Wipeout command line: check, race, evaluate and publish a duck.

    python starter/wipeout.py pack-skill <slot> <checkpoint.onnx> --name <name> --out <pack.skill.json>
    python starter/wipeout.py equip <duck-folder> <pack.skill.json> ... --out <new-folder>
    python starter/wipeout.py check  <duck-folder>
    python starter/wipeout.py eval   <duck-folder> [--courses drills|cup|practice] [--replays DIR]
    python starter/wipeout.py race   <duck-folder> <course-name|my.course.json> [--out run.replay.json]
    python starter/wipeout.py publish <duck-folder> --repo <hf-user>/<repo-name>
    python starter/wipeout.py train  --courses island --name my-duck   (see starter/train_level.py)
    python starter/wipeout.py runs   [--hub <hf-user>/<dataset>]
    python starter/wipeout.py stop   <run-id>
    python starter/wipeout.py log    <run-id> <duck-folder> [--skill trail=checkpoint.onnx]

`eval` uses the same simulator and scorer as the server, on the public practice courses, and
compares with Dodger v2, the reference duck. The server races on hidden courses drawn from the
same generator, so a duck that only memorises the practice courses will score lower there.
"""
from __future__ import annotations

import os

os.environ.setdefault("MUJOCO_GL", "egl")  # camera sense: must be set before mujoco loads

import argparse
import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "sim" / "python"))
sys.path.insert(0, str(ROOT / "starter"))

COURSES = ROOT / "sim" / "web" / "courses.json"
BASELINE = Path(__file__).resolve().parent / "baseline-dodge-v2.json"
CUP = ["course-d1-s100", "course-d1-s103", "course-d1-s124", "course-d1-s106", "course-d1-s118",
       "course-d1-s115", "course-d1-s121", "course-d2-s101", "course-d2-s122", "course-d1-s109",
       "course-d2-s113", "course-d2-s107"]
TAG = "microduck-wipeout"


def courses() -> dict[str, dict]:
    return {c["name"]: c for c in json.loads(COURSES.read_text())}


def course_spec(name: str) -> dict:
    """A practice course by name, or a course file such as one saved from the Playground."""
    if name.endswith(".json"):
        return json.loads(Path(name).read_text())
    return courses()[name]


def pick(which: str) -> list[str]:
    names = list(courses())
    if which == "drills":
        return [n for n in names if n.startswith("drill-")]
    if which == "cup":
        return CUP
    if which == "practice":
        return names
    return which.split(",")


def cmd_check(args) -> int:
    from duck_rl.entry import DuckError, check_duck

    try:
        duck, ms = check_duck(args.duck)
    except DuckError as e:
        print(f"Not ready to race: {e}")
        return 1
    gear = f"; gear {', '.join(duck.gear)}" if duck.gear else ""
    print(f"{duck.name}: ready to race. Senses {', '.join(duck.senses)}; drives {duck.drives}{gear}; "
          f"{ms:.2f} ms per step.")
    return 0


def _race_one(job: tuple[str, str, str | None]) -> dict:
    folder, name, replays = job
    from duck_rl.course import Course
    from duck_rl.entry import load_duck, race

    course = course_spec(name)
    replay = race(load_duck(folder), Course.from_dict(course), 0, kind=course.get("kind"),
                  title=course.get("title"))
    if replays:
        Path(replays).mkdir(parents=True, exist_ok=True)
        (Path(replays) / f"{course['name']}.replay.json").write_text(json.dumps(replay, separators=(",", ":")))
    result = replay["results"][0]
    return {"course": course["name"], "title": course.get("title", name), **{
        k: result.get(k) for k in ("outcome", "points", "finish_time_s", "stuck_on")}}


def cmd_eval(args) -> int:
    if cmd_check(args):
        return 1
    names = pick(args.courses)
    baseline = json.loads(BASELINE.read_text()) if BASELINE.exists() else {}
    jobs = [(str(args.duck), n, args.replays) for n in names]
    rows = []
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        for row in pool.map(_race_one, jobs):
            rows.append(row)
            base = baseline.get(row["course"], {}).get("points")
            print(f"{row['title'][:28]:28} {row['outcome']:9} {row['points']:6.1f}"
                  + (f"   Dodger v2 {base:6.1f}" if base is not None else ""), flush=True)
    mean = sum(r["points"] for r in rows) / len(rows)
    finished = sum(r["outcome"] == "finished" for r in rows)
    based = [baseline[r["course"]]["points"] for r in rows if r["course"] in baseline]
    print(f"\nMean points {mean:.1f}, finished {finished}/{len(rows)}.")
    if len(based) == len(rows):
        base_mean = sum(based) / len(based)
        verdict = "beats" if mean > base_mean else "does not beat"
        print(f"Dodger v2 scores {base_mean:.1f} on the same courses: your duck {verdict} it.")
    stuck: dict[str, int] = {}
    for r in rows:
        if r["outcome"] != "finished" and r.get("stuck_on"):
            stuck[r["stuck_on"]] = stuck.get(r["stuck_on"], 0) + 1
    if stuck:
        print("Fails most on: " + ", ".join(f"{k} ({v})" for k, v in sorted(stuck.items(), key=lambda kv: -kv[1])))
    if args.json:
        Path(args.json).write_text(json.dumps({"mean_points": mean, "finished": finished, "runs": rows}, indent=1))
    return 0


def cmd_race(args) -> int:
    from duck_rl.course import Course
    from duck_rl.entry import load_duck, race

    course = course_spec(args.course)
    replay = race(load_duck(args.duck), Course.from_dict(course), 0, kind=course.get("kind"),
                  title=course.get("title"))
    result = replay["results"][0]
    print(f"{course.get('title', args.course)}: {result['outcome']}, {result['points']:.1f} points")
    if args.out:
        Path(args.out).write_text(json.dumps(replay, separators=(",", ":")))
        print(f"Replay written to {args.out}. Open it on the Watch page with 'Open replay file'.")
    return 0


def cmd_pack(args) -> int:
    from duck_rl.skills import pack
    data = pack(args.slot, args.model, args.name or args.model.stem)
    target = args.out or Path(args.slot + ".skill.json")
    with target.open("x") as out:
        json.dump(data, out)
    print(target)
    return 0


def cmd_equip(args) -> int:
    import shutil
    import tempfile
    from duck_rl.entry import check_duck
    from duck_rl.skills import equip

    if args.out.exists():
        raise ValueError("Choose a new output directory.")
    duck, _ = check_duck(args.duck)
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp) / "duck"
        card = json.loads((args.duck / "manifest.json").read_text())["wipeout"]
        folder.mkdir()
        files = ["manifest.json", card.get("file", "duck.onnx")]
        files.extend(s + ".skill.json" for s in duck.skills)
        for filename in files:
            shutil.copyfile(args.duck / filename, folder / filename)
        equip(folder, args.skills)
        check_duck(folder)
        shutil.copytree(folder, args.out)
    print(args.out)
    return 0


def cmd_publish(args) -> int:
    if cmd_check(args):
        return 1
    from huggingface_hub import HfApi

    folder = Path(args.duck)
    manifest = json.loads((folder / "manifest.json").read_text())
    block = manifest["wipeout"]
    card = folder / "README.md"
    if not card.exists():
        card.write_text(
            "---\n"
            f"tags:\n- {TAG}\n- microduck\n- onnx\n- robotics\n"
            "library_name: onnx\n"
            "---\n\n"
            f"# {manifest.get('name', folder.name)}\n\n"
            f"{manifest.get('description', '')}\n\n"
            f"A duck for [MicroDuck Wipeout](https://huggingface.co/spaces/jjwilkin/microduck-wipeout). "
            f"Senses: {', '.join(block['senses'])}. Drives: {block['drives']}."
            + (f" Gear: {', '.join(block['gear'])}." if block.get("gear") else "") + "\n")
    elif TAG not in card.read_text():
        print(f"README.md exists but does not carry the {TAG} tag; add it under tags: in its front matter.")
        return 1
    api = HfApi()
    api.create_repo(args.repo, repo_type="model", exist_ok=True)
    api.upload_folder(folder_path=str(folder), repo_id=args.repo, repo_type="model",
                      commit_message="Publish duck for MicroDuck Wipeout")
    print(f"Published https://huggingface.co/{args.repo}. It races automatically once the "
          f"server sees the {TAG} tag.")
    return 0


def _status(meta: dict) -> str:
    """A run's status as it really is: a `running` run whose process or job is gone has failed."""
    from duck_rl.training_run import alive

    status = meta["status"]
    if status not in ("running", "queued"):
        return status
    if meta.get("job"):
        from huggingface_hub import HfApi

        stage = HfApi().inspect_job(job_id=meta["job"]["id"]).status.stage
        return status if stage in ("RUNNING", "SCHEDULING", "UPDATING") else f"job {stage.lower()}"
    if not alive(meta):
        return "interrupted"
    from datetime import datetime, timezone

    quiet = datetime.now(timezone.utc) - datetime.fromisoformat(meta["updated_at"].replace("Z", "+00:00"))
    minutes = int(quiet.total_seconds() // 60)
    return status if minutes < 30 else f"{status}, but silent for {minutes} min"


def _load_runs(args) -> list[tuple[dict, list[dict]]]:
    """Every run's `run.json` and progress rows, newest first, from the folder or the dataset."""
    root = Path(args.runs)
    if args.hub:
        from huggingface_hub import snapshot_download

        root = Path(snapshot_download(args.hub, repo_type="dataset",
                                      allow_patterns=["*/run.json", "*/progress.jsonl"]))
    found = []
    for path in root.glob("*/run.json"):
        rows = [json.loads(line) for line in (path.parent / "progress.jsonl").read_text().splitlines() if line]
        found.append((json.loads(path.read_text()), rows))
    return sorted(found, key=lambda pair: pair[0]["started_at"], reverse=True)


def cmd_runs(args) -> int:
    runs = [r for r in _load_runs(args) if not args.run or r[0]["id"] == args.run]
    if not runs:
        print("No training runs yet. Start one with: python starter/wipeout.py train --courses island")
        return 0
    for meta, rows in runs:
        status = _status(meta)
        last = rows[-1] if rows else None
        line = f"{meta['id']}  {status}"
        if last:
            line += (f"  checkpoint {last['checkpoint']}, {last['steps']:,} decisions, "
                     f"mean {last['mean_points']:.1f} points, "
                     f"{last['finished']}/{len(meta['levels'])} courses cleared")
        print(line)
        if not args.run and len(runs) > 1:
            continue
        for level in meta["levels"]:
            marks = []
            for row in rows[-12:]:
                result = row["levels"][level["id"]]
                marks.append(f"{result['points']:5.0f}" + ("*" if result["finished"] == result["runs"] else " "))
            print(f"  {level['title'][:22]:22} " + " ".join(marks))
        if rows:
            print("  points at each checkpoint (the last 12); * means it finished every race")
    return 0


def cmd_stop(args) -> int:
    from duck_rl.training_run import TrainingRun, pull

    folder = Path(args.runs) / args.run
    if not folder.exists() and args.hub:
        pull(args.hub, args.run, args.runs)
    run = TrainingRun(folder)
    if run.meta["status"] not in ("running", "queued"):
        print(f"{args.run} is already {run.meta['status']}.")
        return 0
    if run.meta.get("job"):
        from huggingface_hub import HfApi

        HfApi().cancel_job(job_id=run.meta["job"]["id"])
        latest = TrainingRun(pull(run.meta["hub"], args.run, args.runs))
        latest.finish("stopped")
        print(f"Cancelled the Hugging Face job and marked {args.run} stopped. Its checkpoints are kept.")
        return 0
    (folder / "stop").touch()
    print(f"Asked {args.run} to stop. It saves and exits after the iteration it is on; "
          f"continue it later with: python starter/wipeout.py train --resume {args.run}")
    return 0


def cmd_log(args) -> int:
    from duck_rl.training_run import TrainingRun, resolve_courses

    if cmd_check(args):
        return 1
    folder = Path(args.runs) / args.run
    skills = dict(pair.split("=", 1) for pair in args.skill)
    if folder.exists():
        run = TrainingRun(folder)
    else:
        manifest = json.loads((args.duck / "manifest.json").read_text())
        run = TrainingRun.create(args.run, args.method, resolve_courses(args.courses),
                                 manifest["wipeout"]["senses"], manifest["wipeout"]["drives"],
                                 {"skills": {k: Path(v).name for k, v in skills.items()}},
                                 root=args.runs, hub=args.hub)
        print(f"Started run {run.meta['id']}; pass this id to log the next checkpoint.")
    row = run.record(args.duck, args.steps if args.steps is not None else len(run.rows()),
                     seeds=args.seeds, skill_files=skills)
    if args.done:
        run.finish("done")
    print(f"{run.meta['id']} checkpoint {row['checkpoint']}: mean {row['mean_points']:.1f} points, "
          f"{row['finished']}/{len(row['levels'])} courses cleared.")
    return 0


def cmd_train(args) -> int:
    import train_level

    return train_level.train(args)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("pack-skill", help="package a trained motor checkpoint for the builder and races")
    p.add_argument("slot", choices=["walk", "trail", "jump", "skate"])
    p.add_argument("model", type=Path)
    p.add_argument("--name")
    p.add_argument("--out", type=Path)
    p.set_defaults(func=cmd_pack)
    p = sub.add_parser("equip", help="combine a pilot and motor skills in a new duck folder")
    p.add_argument("duck", type=Path)
    p.add_argument("skills", type=Path, nargs="+")
    p.add_argument("--out", type=Path, required=True)
    p.set_defaults(func=cmd_equip)
    p = sub.add_parser("check", help="validate a duck folder")
    p.add_argument("duck", type=Path)
    p.set_defaults(func=cmd_check)
    p = sub.add_parser("eval", help="race the practice courses and compare with Dodger v2")
    p.add_argument("duck", type=Path)
    p.add_argument("--courses", default="cup", help="drills, cup (default), practice, or names joined by commas")
    p.add_argument("--replays", help="folder to write each run's replay into")
    p.add_argument("--json", help="write the results here")
    p.add_argument("--workers", type=int, default=None)
    p.set_defaults(func=cmd_eval)
    p = sub.add_parser("race", help="race one course")
    p.add_argument("duck", type=Path)
    p.add_argument("course", help="a course name, or a .course.json file such as one from the Playground")
    p.add_argument("--out", help="write the replay here")
    p.set_defaults(func=cmd_race)
    p = sub.add_parser("publish", help="publish to Hugging Face with the microduck-wipeout tag")
    p.add_argument("duck", type=Path)
    p.add_argument("--repo", required=True, help="<your-hf-user>/<repo-name>")
    p.set_defaults(func=cmd_publish)
    import train_level

    p = sub.add_parser("train", help="train a pilot with RL on the courses you choose")
    train_level.add_arguments(p)
    p.set_defaults(func=cmd_train)
    p = sub.add_parser("runs", help="list training runs and each course's progress")
    p.add_argument("run", nargs="?", help="show one run")
    p.set_defaults(func=cmd_runs)
    p = sub.add_parser("stop", help="stop a training run; its checkpoints are kept")
    p.add_argument("run")
    p.set_defaults(func=cmd_stop)
    p = sub.add_parser("log", help="race a duck you trained elsewhere on a run's courses and add it as a checkpoint")
    p.add_argument("run", help="a run id, or a name for a new run")
    p.add_argument("duck", type=Path)
    p.add_argument("--courses", default="island", help="for a new run: sets, course names or .json files")
    p.add_argument("--method", default="external", help="for a new run: how the duck is trained")
    p.add_argument("--skill", action="append", default=[], metavar="NAME=FILE.onnx",
                   help="race with this ONNX behind a stock skill (trail, jump or leap), to score a skill in training")
    p.add_argument("--steps", type=int, help="training steps so far (default: the checkpoint number)")
    p.add_argument("--seeds", type=int, default=3, help="races per course")
    p.add_argument("--done", action="store_true", help="mark the run finished")
    p.set_defaults(func=cmd_log)
    for name in ("runs", "stop", "log"):
        sub.choices[name].add_argument("--runs", default="runs", help="folder that holds training runs")
        sub.choices[name].add_argument("--hub", help="the Hugging Face dataset the runs are mirrored to")
    args = parser.parse_args()
    try:
        return args.func(args)
    except (ValueError, OSError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    sys.exit(main())
