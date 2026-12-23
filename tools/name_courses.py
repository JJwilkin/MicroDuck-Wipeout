"""Give every course in sim/web/courses.json a display ``title``.

Usage, from the repository root: ``python tools/name_courses.py``. It rewrites
courses.json in place and keeps titles that are already set, so a hand-edited
title survives. Titles are for people only: runs, scores and replays still key on
``name``.
"""
import json
import random
from pathlib import Path

COURSES = Path(__file__).resolve().parent.parent / "sim" / "web" / "courses.json"

#: The Pool Party Cup (tools/make_site_data.py), named by hand.
HAND = {
    "course-d1-s100": "Bounce House",
    "course-d1-s103": "Tightrope Terrace",
    "course-d1-s124": "Up and Over",
    "course-d1-s106": "Wrecking Ball Way",
    "course-d1-s118": "Sweep Street",
    "course-d1-s115": "Spin Cycle",
    "course-d1-s121": "Double Spin",
    "course-d2-s101": "Wipeout Alley",
    "course-d2-s122": "Rubble Rumble",
    "course-d1-s109": "Slip 'n' Spin",
    "course-d2-s113": "Funhouse",
    "course-d2-s107": "Last Lap Lagoon",
    "hill-gap": "Hilltop Leap",
    "ice-slide": "Glacier Slide",
    "peak-base-camp": "Base Camp",
    "peak-mogul-meadow": "Mogul Meadow",
    "peak-snow-stairs": "Snow Stairs",
    "peak-ice-shelf": "Ice Shelf",
    "peak-ridge-walk": "Ridge Walk",
    "peak-frozen-chute": "Frozen Chute",
    "peak-crevasse": "Crevasse Crossing",
    "peak-summit-run": "Summit Run",
    "peak-camp-loop": "Base Camp Loop",
    "peak-mogul-traverse": "Mogul Traverse",
    "peak-switchbacks": "Switchback Stairs",
    "peak-ice-ring": "Ice Shelf Ring",
    "peak-spur-ridge": "Spur Ridge",
    "peak-bobsled": "Bobsled Bend",
    "peak-glacier": "Glacier Crossing",
    "peak-summit-spiral": "Summit Spiral",
}

OBSTACLE = {
    "steps": "Steps", "ramp": "Ramp", "rubble": "Rubble", "slick": "Slick", "bouncy": "Bounce Pad",
    "beam": "Beam", "sweeper": "Sweeper", "swing_ball": "Swing Ball", "turntable": "Turntable",
    "pusher": "Paddles", "slope": "Slope", "gap": "Gap", "snowball": "Snowball",
}
#: Words for generated titles, by obstacle type: (adjectives, places).
WORDS = {
    "steps": (["Stumble", "Tiptoe", "Stair"], ["Stairs", "Landing", "Climb"]),
    "ramp": (["Uphill", "Slope", "Hilltop"], ["Rise", "Ridge", "Hill"]),
    "rubble": (["Rocky", "Rubble", "Pebble"], ["Rumble", "Quarry", "Rockpile"]),
    "slick": (["Slippery", "Soapy", "Splashy"], ["Slide", "Skate", "Slip"]),
    "bouncy": (["Bouncy", "Springy", "Boing"], ["Bounce", "Hop", "Trampoline"]),
    "beam": (["Wobbly", "Narrow", "Tightrope"], ["Beam", "Plank", "Bridge"]),
    "sweeper": (["Sweeping", "Swooshing", "Whirling"], ["Sweep", "Broom", "Arm"]),
    "swing_ball": (["Swinging", "Wrecking", "Pendulum"], ["Ball", "Swing", "Knock"]),
    "turntable": (["Spinning", "Dizzy", "Twirling"], ["Spin", "Whirl", "Carousel"]),
    "pusher": (["Punchy", "Shoving", "Paddle"], ["Push", "Shove", "Paddles"]),
    "slope": (["Hilltop", "Uphill", "Downhill"], ["Hill", "Slope", "Slide"]),
    "gap": (["Cliffside", "Leaping", "Gappy"], ["Gap", "Leap", "Chasm"]),
    "snowball": (["Rolling", "Snowy", "Tumbling"], ["Snowball", "Roll", "Avalanche"]),
}


def title_for(course: dict, rng: random.Random, taken: set[str]) -> str:
    if course["name"] in HAND:
        return HAND[course["name"]]
    types = [s["type"] for s in course["segments"] if s["type"] != "flat"]
    if course["kind"] == "drill":
        return f"{OBSTACLE[types[0]]} drill, level {course['difficulty']}"
    if course["kind"] == "gauntlet":
        return f"Gauntlet {course['seed'] - 199}"
    for _ in range(50):
        a, b = rng.sample(types, 2) if len(set(types)) > 1 else (types[0], types[0])
        title = f"{rng.choice(WORDS[a][0])} {rng.choice(WORDS[b][1])}"
        if title not in taken and len(set(title.split())) == 2:
            return title
    return f"{OBSTACLE[types[0]]} course {course['seed']}"


def main() -> None:
    courses = json.loads(COURSES.read_text())
    taken = {c["title"] for c in courses if c.get("title")}
    for course in courses:
        if not course.get("title"):
            course["title"] = title_for(course, random.Random(course["seed"]), taken)
            taken.add(course["title"])
    COURSES.write_text(json.dumps(courses, separators=(",", ":")))
    for course in courses:
        print(f"{course['name']}: {course['title']}")


if __name__ == "__main__":
    main()
