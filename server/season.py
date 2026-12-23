"""The season's courses, drawn from a secret seed (``SEASON_SECRET``).

- **Showcase** courses have public replays, so anyone can download their layout and train on
  them. They are for watching and never count towards rank.
- **Hidden** courses decide points and rank. Their layouts and single results never leave the
  server: only totals per skill do.

A new secret, or a change to how courses are drawn or to when a fall ends a run, starts a new
season, so every duck on the board raced under the same rules.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass

from duck_rl.course import Course
from duck_rl.scoring import MAX_DOWN_S, MAX_STILL_S
from duck_rl.test_set import mixed_courses, test_set

SHOWCASE = 8
#: Races per hidden course, each with its own motor delays, so one lucky run moves a rank less.
REPEATS = 3


@dataclass(frozen=True)
class HiddenRace:
    skill: str  # the skill the course tests, or ``mixed``
    course: Course
    seed: int


@dataclass(frozen=True)
class Season:
    showcase: list[Course]
    hidden: list[HiddenRace]

    @property
    def fingerprint(self) -> str:
        """Changes whenever any race of the season or the fall rule does. Private: it is derived from the layouts."""
        races = [{"max_still_s": MAX_STILL_S, "max_down_s": MAX_DOWN_S}]
        races += [c.to_dict() for c in self.showcase]
        races += [[r.skill, r.course.to_dict(), r.seed] for r in self.hidden]
        return hashlib.sha256(json.dumps(races, sort_keys=True).encode()).hexdigest()


def draw_season(secret: str) -> Season:
    # Showcase replays publish their course's seed. Hashing the secret with a different label for
    # each set keeps that seed from saying anything about the hidden courses.
    def seed(label: str) -> str:
        return hashlib.sha256(f"{secret}:{label}".encode()).hexdigest()

    hidden = test_set(seed("hidden"))
    return Season(
        showcase=mixed_courses(seed("showcase"), SHOWCASE, "showcase"),
        hidden=[HiddenRace(skill, course, repeat) for repeat in range(REPEATS) for skill, course in hidden],
    )
