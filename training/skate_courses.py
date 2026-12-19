"""Write the skate task's courses: all ice, raised behind a step so descents stay above the water.

    python training/skate_courses.py training/skate_courses.json
"""
import json
import sys

ICE = 0.06  # Glacier Slide's ice
LIFT_M = 0.15  # duck_skate_env_cfg.LIFT_M


def course(name: str, title: str, middle: list[dict]) -> dict:
    ice = {"surface": {"friction": ICE}}
    segments = [{"type": "gap", "length": 0.02, "size": LIFT_M, "count": 0, "rate": 0.0},
                {"type": "flat", "length": 0.4, "size": 0.0, "count": 0, "rate": 0.0, **ice}]
    segments += [{"count": 0, "rate": 0.0, **ice, **seg} for seg in middle]
    segments += [{"type": "flat", "length": 0.6, "size": 0.0, "count": 0, "rate": 0.0, **ice}]
    finish = round(0.35 + sum(s["length"] for s in segments), 4)
    return {"name": name, "title": title, "difficulty": 1, "seed": 0, "segments": segments,
            "time_limit_s": 40.0, "finish_x": finish, "kind": "custom"}


#: Flat ice to push along, two descents (the second as steep as Glacier Slide's) and a banked sheet.
COURSES = [
    course("skate-flat", "Flat ice", [{"type": "flat", "length": 1.6, "size": 0.0}]),
    course("skate-descent-8", "Gentle descent", [{"type": "slope", "length": 1.0, "size": -0.08, "walls": 0.03}]),
    course("skate-descent-15", "Steep descent", [{"type": "slope", "length": 0.8, "size": -0.15, "walls": 0.03}]),
    course("skate-bank", "Banked ice", [{"type": "slick", "length": 0.9, "size": ICE, "rate": 0.08}]),
]

if __name__ == "__main__":
    with open(sys.argv[1], "w") as f:
        json.dump(COURSES, f, indent=1)
