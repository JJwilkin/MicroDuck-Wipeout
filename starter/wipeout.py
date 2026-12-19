"""MicroDuck Wipeout command line: check, race, evaluate and publish a duck.

    python starter/wipeout.py check  <duck-folder>
    python starter/wipeout.py eval   <duck-folder> [--courses drills|cup|practice] [--replays DIR]
    python starter/wipeout.py race   <duck-folder> <course-name|my.course.json> [--out run.replay.json]
    python starter/wipeout.py publish <duck-folder> --repo <hf-user>/<repo-name>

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
    print(f"{duck.name}: ready to race. Senses {', '.join(duck.senses)}; drives {duck.drives}; "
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
            f"Senses: {', '.join(block['senses'])}. Drives: {block['drives']}.\n")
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


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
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
    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
