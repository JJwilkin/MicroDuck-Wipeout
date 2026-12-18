"""Record the replays and leaderboard that the Watch page serves.

Usage, from the repository root, with MICRODUCK_RL_DIR set (see sim/python/README.md):

    PYTHONPATH=sim/python python tools/make_site_data.py

Writes site/content/ (not committed; tools/build_site.sh copies it into the Space):

- replays/cup/<build>/<course>.replay.json: every build on every cup course, seed 0.
- replays/highlights/<fixture>.replay.json: hand-picked fixtures from astra/fixtures.
- data/leaderboard.json: builds ranked by mean points over the cup.

Runs are recorded by the same Python sim and scorer as the fixtures, so the page shows
what the server would score. The ranking is a showcase, not the benchmark: the cup
courses are public.
"""
import json
import shutil
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "site" / "content"

CUP = {
    "name": "Pool Party Cup",
    "about": "Twelve courses over the pool, from a gentle warm-up to sweepers, swing balls and "
             "turntables. Each autopilot gets one try per course.",
    #: Course names; their titles come from sim/web/courses.json (tools/name_courses.py).
    "courses": [
        "course-d1-s100", "course-d1-s103", "course-d1-s124", "course-d1-s106",
        "course-d1-s118", "course-d1-s115", "course-d1-s121", "course-d2-s101",
        "course-d2-s122", "course-d1-s109", "course-d2-s113", "course-d2-s107",
    ],
}

#: Build id -> (display name, pilot, description, colour). All use the stock body and
#: Pollen's velstand walker.
BUILDS = {
    "dodge-v2": ("Dodger v2", "dodge-v2", "Stock duck. Times sweepers, balls and turntables; "
                 "knobs tuned by CMA-ES on the drills.", "yellow"),
    "dodge-v1": ("Dodger v1", "dodge-v1", "Stock duck. Waits for moving obstacles to pass, "
                 "hand-tuned.", "blue"),
    "centerline-v0": ("Straight Line", "centerline-v0", "Stock duck. Walks the middle of the deck "
                      "and never waits.", "purple"),
}

#: Fixture -> title, in reel order.
HIGHLIGHTS = {
    "three-duck-race": "Three autopilots and two ghosts race the same course",
    "sweeper-splash": "A fast sweeper sends Straight Line swimming",
    "turntable-spinout": "A fast turntable flings the duck off the deck",
    "hits-but-finishes": "Clipped by swing balls, Dodger v2 still finishes",
    "ball-knockoff": "Knocked down, then knocked off",
    "double-jump-splash": "Two jumps; the second one ends in the pool",
    "pusher-splash": "Paddles punch the duck into the water",
    "jump-and-finish": "Trail walk, one jump, and home",
    "steps-trip": "Tripped up by the steps",
    "sprint": "A sprint down an open deck",
}


def record(job: tuple[str, str]) -> dict:
    build, course_name = job
    from duck_rl.course import Course
    from duck_rl.pilots import load_pilot
    from duck_rl.replay import record_replay

    courses = {c["name"]: c for c in json.loads((ROOT / "sim/web/courses.json").read_text())}
    name, pilot, _, color = BUILDS[build]
    replay = record_replay(
        Course.from_dict(courses[course_name]), load_pilot(pilot), 0, duck_id=f"{build}-s0",
        label=name, pilot_name=pilot, color=color, kind=courses[course_name]["kind"],
        title=courses[course_name].get("title"))
    replay["id"] = f"{build}-{course_name}"
    rel = f"replays/cup/{build}/{course_name}.replay.json"
    path = OUT / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(replay, separators=(",", ":")))
    result = replay["results"][0]
    print(f"{build} {course_name}: {result['outcome']} {result['points']:.0f}", flush=True)
    return {
        "build": build, "course": course_name,
        "title": courses[course_name].get("title", course_name), "outcome": result["outcome"],
        "points": round(result["points"], 1),
        "time_s": round(result.get("finish_time_s") or result["duration_s"], 2), "replay": rel,
    }


def main() -> None:
    jobs = [(b, c) for b in BUILDS for c in CUP["courses"]]
    with ProcessPoolExecutor() as pool:
        runs = list(pool.map(record, jobs))

    builds = []
    for build, (name, _, about, _) in BUILDS.items():
        mine = [{k: v for k, v in r.items() if k != "build"} for r in runs if r["build"] == build]
        count = lambda outcome: sum(r["outcome"] == outcome for r in mine)  # noqa: E731
        builds.append({
            "id": build, "name": name, "about": about,
            "points": round(sum(r["points"] for r in mine) / len(mine), 1),
            "finished": count("finished"), "splashed": count("splashed"), "fell": count("fell"),
            "runs": mine,
        })
    builds.sort(key=lambda b: -b["points"])

    highlights = []
    (OUT / "replays/highlights").mkdir(parents=True, exist_ok=True)
    for fixture, title in HIGHLIGHTS.items():
        rel = f"replays/highlights/{fixture}.replay.json"
        shutil.copy(ROOT / "astra/fixtures" / f"{fixture}.replay.json", OUT / rel)
        highlights.append({"title": title, "replay": rel})

    (OUT / "data").mkdir(parents=True, exist_ok=True)
    board = {"cup": CUP, "builds": builds, "highlights": highlights}
    (OUT / "data/leaderboard.json").write_text(json.dumps(board, indent=1))
    for b in builds:
        print(f"{b['name']}: {b['points']} points, {b['finished']}/{len(b['runs'])} finished")


if __name__ == "__main__":
    main()
