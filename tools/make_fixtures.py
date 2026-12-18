"""Record the fixture replays in astra/fixtures/ and check them against the schema.

Usage, from the repository root, with MICRODUCK_RL_DIR set (see sim/python/README.md):

    PYTHONPATH=sim/python python tools/make_fixtures.py
"""
import json
from pathlib import Path

import jsonschema
from referencing import Registry, Resource

from duck_rl.course import Course
from duck_rl.pilots import load_pilot
from duck_rl.replay import merge_replays, record_replay

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "astra" / "fixtures"

#: Fixture name -> runs as (course, pilot, seed, colour). Several runs make one multi-duck
#: replay; ``ghosts`` marks which of them are drawn as ghosts.
FIXTURES = {
    "clean-finish": {"runs": [("course-d1-s100", "dodge-v2", 0, "yellow")]},
    "hits-but-finishes": {"runs": [("course-d2-s101", "dodge-v2", 0, "blue")]},
    "sweeper-knockdown": {"runs": [("drill-sweeper-d1", "centerline-v0", 0, "yellow")]},
    "sweeper-splash": {"runs": [("drill-sweeper-d3", "centerline-v0", 0, "purple")]},
    "ball-knockoff": {"runs": [("drill-swing_ball-d2", "centerline-v0", 0, "yellow")]},
    "pusher-splash": {"runs": [("drill-pusher-d3", "centerline-v0", 0, "gray")]},
    "beam-slip": {"runs": [("drill-beam-d3", "centerline-v0", 0, "yellow")]},
    "steps-trip": {"runs": [("drill-steps-d1", "centerline-v0", 0, "blue")]},
    "turntable-ride": {"runs": [("drill-turntable-d3", "dodge-v2", 0, "yellow")]},
    "three-duck-race": {
        "runs": [("course-d1-s103", "dodge-v2", 0, "yellow"),
                 ("course-d1-s103", "dodge-v1", 0, "blue"),
                 ("course-d1-s103", "centerline-v0", 0, "purple"),
                 ("course-d1-s103", "dodge-v2", 1, "gray"),
                 ("course-d1-s103", "dodge-v2", 2, "gray")],
        "ghosts": (3, 4),
    },
}


def main() -> None:
    courses = {c["name"]: c for c in json.loads((ROOT / "sim/web/courses.json").read_text())}
    contracts = ROOT / "contracts"
    course_schema = json.loads((contracts / "course-spec.schema.json").read_text())
    replay_schema = json.loads((contracts / "replay.schema.json").read_text())
    registry = Registry().with_resource("course-spec.schema.json", Resource.from_contents(course_schema))
    validator = jsonschema.Draft202012Validator(replay_schema, registry=registry)
    OUT.mkdir(parents=True, exist_ok=True)
    for name, fixture in FIXTURES.items():
        replays = []
        for course_name, pilot, seed, color in fixture["runs"]:
            course = Course.from_dict(courses[course_name])
            replays.append(record_replay(
                course, load_pilot(pilot), seed, duck_id=f"{pilot}-s{seed}", label=pilot,
                pilot_name=pilot, color=color, kind=courses[course_name]["kind"]))
        replay = replays[0] if len(replays) == 1 else merge_replays(replays, fixture.get("ghosts", ()))
        replay["id"] = name
        validator.validate(replay)
        path = OUT / f"{name}.replay.json"
        path.write_text(json.dumps(replay, separators=(",", ":")))
        seen = [e["type"] for e in replay["events"] if e["type"] not in ("start", "segment")]
        outcomes = [r["outcome"] for r in replay["results"]]
        print(f"{name}: {len(replay['frames']['t'])} frames, {path.stat().st_size // 1024} KB, "
              f"{outcomes}, events {sorted(set(seen))}", flush=True)


if __name__ == "__main__":
    main()
