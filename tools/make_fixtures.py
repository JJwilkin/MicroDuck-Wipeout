"""Record the fixture replays in astra/fixtures/ and check them against the schema.

Usage, from the repository root, with MICRODUCK_RL_DIR set (see sim/python/README.md):

    PYTHONPATH=sim/python python tools/make_fixtures.py [fixture-name ...]

With no names it records every fixture.
"""
import json
import sys
from pathlib import Path

import jsonschema
from referencing import Registry, Resource

from duck_rl.course import Course, Segment, hill_courses, peak_round_courses, snow_peak_courses
from duck_rl.pilots import load_pilot
from duck_rl.replay import merge_replays, record_replay, scripted_pilot, skate_pilot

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
    "turntable-ride": {"runs": [("drill-turntable-d1", "dodge-v2", 0, "yellow")]},
    "turntable-spinout": {"runs": [("drill-turntable-d3", "dodge-v2", 0, "blue")]},
    "three-duck-race": {
        "runs": [("course-d1-s103", "dodge-v2", 0, "yellow"),
                 ("course-d1-s103", "dodge-v1", 0, "blue"),
                 ("course-d1-s103", "centerline-v0", 0, "purple"),
                 ("course-d1-s103", "dodge-v2", 1, "gray"),
                 ("course-d1-s103", "dodge-v2", 2, "gray")],
        "ghosts": (3, 4),
    },
}

POLICIES = ROOT / "sim" / "python" / "policies"
SKILLS = {"trail": POLICIES / "trail-run1-r250.onnx", "jump": POLICIES / "jump-run1-r250.onnx"}
#: An open deck for showing skills: 1.8 m of flat segments.
FLAT = Course("flat-run", 1, 0, [Segment("flat", 0.9), Segment("flat", 0.9)], time_limit_s=30.0)
#: Fixture name -> (pilot, colour) for runs on FLAT that switch between skills.
SKILL_FIXTURES = {
    "jump-and-finish": (lambda: scripted_pilot(0.35, "trail", jump_at=(2.0,)), "yellow"),
    "double-jump-splash": (lambda: scripted_pilot(0.35, "trail", jump_at=(2.0, 4.5)), "blue"),
    "sprint": (lambda: scripted_pilot(0.8, "trail"), "purple"),
}

#: Fixture name -> (course, walker, speed, seed, colour) for runs on the hill courses.
HILL_FIXTURES = {
    "gap-splash": ("hill-gap", "trail", 0.5, 0, "yellow"),
    "ice-slide-fall": ("ice-slide", "trail", 0.5, 2, "blue"),
    "ice-slide-finish": ("ice-slide", "walk", 0.25, 2, "purple"),
}

#: The same, on the Snow Peak cup: one run per course, plus a few that drop off the mountain.
SNOW_FIXTURES = {
    "peak-base-camp": ("peak-base-camp", "trail", 0.65, 0, "yellow"),
    "peak-mogul-meadow": ("peak-mogul-meadow", "trail", 0.5, 0, "blue"),
    "peak-snow-stairs": ("peak-snow-stairs", "trail", 0.35, 0, "purple"),
    "peak-ice-shelf": ("peak-ice-shelf", "trail", 0.5, 1, "gray"),
    "peak-ridge-walk": ("peak-ridge-walk", "trail", 0.5, 1, "yellow"),
    "peak-ridge-drop": ("peak-ridge-walk", "trail", 0.65, 1, "blue"),
    "peak-frozen-chute": ("peak-frozen-chute", "trail", 0.35, 1, "purple"),
    "peak-crevasse": ("peak-crevasse", "trail", 0.35, 0, "gray"),
    "peak-crevasse-drop": ("peak-crevasse", "trail", 0.5, 1, "yellow"),
    "peak-summit-run": ("peak-summit-run", "trail", 0.5, 1, "blue"),
}


#: The Snow Peak cup round the mountain: courses that curve (``bend``), one run each plus drops.
ROUND_FIXTURES = {
    "round-camp-loop": ("peak-camp-loop", "trail", 0.65, 0, "yellow"),
    "round-mogul-traverse": ("peak-mogul-traverse", "trail", 0.5, 0, "blue"),
    "round-switchbacks": ("peak-switchbacks", "trail", 0.5, 0, "purple"),
    "round-ice-ring": ("peak-ice-ring", "trail", 0.5, 0, "gray"),
    "round-ice-ring-drop": ("peak-ice-ring", "trail", 0.65, 0, "yellow"),
    "round-spur-ridge": ("peak-spur-ridge", "trail", 0.65, 0, "blue"),
    "round-bobsled": ("peak-bobsled", "trail", 0.5, 1, "purple"),
    "round-glacier": ("peak-glacier", "trail", 0.65, 0, "gray"),
    "round-glacier-drop": ("peak-glacier", "trail", 0.5, 1, "yellow"),
    "round-summit-spiral": ("peak-summit-spiral", "trail", 0.5, 0, "blue"),
}

#: Fixture name -> (course, seed, colour) for ducks on skates: walk up with blades raised,
#: lower them where the ice descent starts (segment 3 on both courses) and glide down.
SKATE_FIXTURES = {
    "skates-glacier-slide": ("ice-slide", 0, "yellow"),
    "skates-frozen-chute": ("peak-frozen-chute", 1, "blue"),
}


def write(name: str, replay: dict, validator) -> None:
    replay["id"] = name
    validator.validate(replay)
    path = OUT / f"{name}.replay.json"
    path.write_text(json.dumps(replay, separators=(",", ":")))
    seen = [e["type"] for e in replay["events"] if e["type"] not in ("start", "segment")]
    outcomes = [r["outcome"] for r in replay["results"]]
    print(f"{name}: {len(replay['frames']['t'])} frames, {path.stat().st_size // 1024} KB, "
          f"{outcomes}, events {sorted(set(seen))}", flush=True)


def main() -> None:
    courses = {c["name"]: c for c in json.loads((ROOT / "sim/web/courses.json").read_text())}
    contracts = ROOT / "contracts"
    course_schema = json.loads((contracts / "course-spec.schema.json").read_text())
    replay_schema = json.loads((contracts / "replay.schema.json").read_text())
    registry = Registry().with_resource("course-spec.schema.json", Resource.from_contents(course_schema))
    validator = jsonschema.Draft202012Validator(replay_schema, registry=registry)
    OUT.mkdir(parents=True, exist_ok=True)
    only = set(sys.argv[1:])
    for name in [n for n in FIXTURES if only and n not in only]:
        del FIXTURES[name]
    for name in [n for n in SKILL_FIXTURES if only and n not in only]:
        del SKILL_FIXTURES[name]
    for name in [n for n in HILL_FIXTURES if only and n not in only]:
        del HILL_FIXTURES[name]
    for name in [n for n in SNOW_FIXTURES if only and n not in only]:
        del SNOW_FIXTURES[name]
    for name in [n for n in SKATE_FIXTURES if only and n not in only]:
        del SKATE_FIXTURES[name]
    for name in [n for n in ROUND_FIXTURES if only and n not in only]:
        del ROUND_FIXTURES[name]
    for name, fixture in FIXTURES.items():
        replays = []
        for course_name, pilot, seed, color in fixture["runs"]:
            course = Course.from_dict(courses[course_name])
            replays.append(record_replay(
                course, load_pilot(pilot), seed, duck_id=f"{pilot}-s{seed}", label=pilot,
                pilot_name=pilot, color=color, kind=courses[course_name]["kind"],
                title=courses[course_name].get("title")))
        replay = replays[0] if len(replays) == 1 else merge_replays(replays, fixture.get("ghosts", ()))
        write(name, replay, validator)
    for name, (pilot, color) in SKILL_FIXTURES.items():
        write(name, record_replay(FLAT, pilot(), 0, duck_id="scripted-s0", label="scripted",
                                  pilot_name="scripted", color=color, kind="custom",
                                  skills=SKILLS), validator)
    hills = {c.name: c for c in hill_courses() + snow_peak_courses() + peak_round_courses()}
    for name, (course_name, walker, speed, seed, color) in (
            HILL_FIXTURES | SNOW_FIXTURES | ROUND_FIXTURES).items():
        write(name, record_replay(hills[course_name], scripted_pilot(speed, walker), seed,
                                  duck_id=f"scripted-s{seed}", label="scripted",
                                  pilot_name="scripted", color=color, kind="custom",
                                  title=courses[course_name]["title"], skills=SKILLS), validator)

    for name, (course_name, seed, color) in SKATE_FIXTURES.items():
        course = hills[course_name]
        pilot = skate_pilot(0.4, blades_at=(course.segment_starts()[3] - 0.05,))
        write(name, record_replay(course, pilot, seed, duck_id=f"skates-s{seed}",
                                  label="skates", pilot_name="scripted", color=color,
                                  kind="custom", title=courses[course_name]["title"],
                                  skills=SKILLS, skates=True), validator)


if __name__ == "__main__":
    main()
