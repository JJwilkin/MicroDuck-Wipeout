"""The season's hidden courses, drawn from the practice generator with a secret seed.

Entrants train on the 99 public courses; ranks come from these. Without the secret
(``SEASON_SECRET``) nobody can list them in advance, and a new secret starts a new season.
"""
from __future__ import annotations

import hashlib

from duck_rl.course import Course, generate_course

#: Courses per difficulty level.
MIX = {1: 12, 2: 12, 3: 6}


def season_courses(secret: str) -> list[Course]:
    courses = []
    i = 0
    for difficulty, count in MIX.items():
        for _ in range(count):
            digest = hashlib.sha256(f"{secret}:{i}".encode()).digest()
            # Practice courses use seeds 100-299; keep season seeds well away from them.
            seed = 10_000 + int.from_bytes(digest[:4], "big") % 1_000_000_000
            course = generate_course(difficulty, seed)
            course.name = f"season-{i + 1:02d}"
            courses.append(course)
            i += 1
    return courses
