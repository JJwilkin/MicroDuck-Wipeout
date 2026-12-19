"""Add the hand-built courses (hills and both Snow Peak cups) to the browser game.

Usage, from the repository root, with MICRODUCK_RL_DIR set (see sim/python/README.md):

    PYTHONPATH=sim/python python tools/add_courses.py [course names...]

Writes each course into sim/web/courses.json (kind ``custom``, title from
tools/name_courses.py, and dodge-v2's result as the rival) and its MuJoCo scene into
sim/web/scenes.json. A course that is already there is replaced, so rerun it after
changing a course.
"""
import json
import sys
import tempfile
from pathlib import Path

from duck_rl.course import build_scene_xml, hill_courses, peak_round_courses, snow_peak_courses
from duck_rl.pilots import load_pilot
from duck_rl.run import run_course

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "sim" / "web"
RIVAL = "dodge-v2"
sys.path.insert(0, str(ROOT / "tools"))
from name_courses import HAND  # noqa: E402


def main() -> None:
    courses = json.loads((WEB / "courses.json").read_text())
    scenes = json.loads((WEB / "scenes.json").read_text())
    scene = Path(tempfile.mkdtemp()) / "scene.xml"
    only = set(sys.argv[1:])
    for course in hill_courses() + snow_peak_courses() + peak_round_courses():
        if only and course.name not in only:
            continue
        score = run_course(course, load_pilot(RIVAL)).score
        row = course.to_dict() | {
            "kind": "custom",
            "bot": [score["outcome"], score["finish_time_s"], score["progress"]],
            "title": HAND.get(course.name, course.name),
        }
        courses = [c for c in courses if c["name"] != course.name] + [row]
        # The browser loads the robot from robot.xml next to the scene.
        build_scene_xml(course, Path("robot.xml"), scene)
        scenes[course.name] = scene.read_text()
        print(f"{course.name}: {row['title']}, {RIVAL} {row['bot']}")
    (WEB / "courses.json").write_text(json.dumps(courses, separators=(",", ":")))
    (WEB / "scenes.json").write_text(json.dumps(scenes))


if __name__ == "__main__":
    main()
