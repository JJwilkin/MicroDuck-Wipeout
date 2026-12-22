"""Draws test courses that cover every obstacle, from a seed.

A test set has two parts. ``skill_courses`` holds one obstacle each, so a failure says which
skill is missing. ``mixed_courses`` chains four obstacles, so a duck must also recover between
them. Sizes and lengths are drawn fresh each time: none of these courses is a practice course.

The race server draws the season's hidden set from its secret (``server/season.py``). Anyone
can draw a set of their own with another seed, to test a duck on courses it did not train on.
"""

from __future__ import annotations

import random

from duck_rl.course import (MOVING_TYPES, STATIC_TYPES, Course, Segment, _segment,
                            _time_limit)

#: What a test set covers: every obstacle, and the skills that hills, gaps, ice and turns need.
SKILLS = STATIC_TYPES + MOVING_TYPES + ("hill", "gap", "ice_slide", "bend")
MIXED = "mixed"
MIXED_OBSTACLES = 4
PER_SKILL = 3
MIXED_COUNT = 12


def _vary(value: float, rng: random.Random) -> float:
    return round(value * rng.uniform(0.85, 1.15), 3)


def _skill_segments(skill: str, difficulty: int, rng: random.Random) -> list[Segment]:
    """One obstacle, with the run-up it needs. ``difficulty`` is 1 to 3."""
    if skill == "hill":
        grade, length = _vary(0.05 + 0.05 * difficulty, rng), _vary(0.6, rng)
        return [Segment("slope", length, size=grade), Segment("flat", 0.3),
                Segment("slope", length, size=-grade)]
    if skill == "gap":
        # Level 1 is a long step. Levels 2 and 3 need the leap, which clears about 10 cm.
        return [Segment("flat", 0.3), Segment("gap", round(rng.uniform(0.02, 0.035) + 0.02 * difficulty, 3)),
                Segment("flat", 0.3)]
    if skill == "ice_slide":
        friction = round(rng.uniform(0.18, 0.22) - 0.035 * difficulty, 3)
        length, grade = _vary(0.8, rng), _vary(0.04 + 0.03 * difficulty, rng)
        # Climb at least as far as the slide drops, or the deck after it ends up under water.
        return [Segment("slope", 1.0, size=round(length * grade + 0.005, 3)), Segment("flat", 0.2),
                Segment("slope", length, size=-grade, surface={"friction": friction}, walls=0.03)]
    if skill == "bend":
        turn = round(rng.choice((-1, 1)) * _vary(30.0 * difficulty, rng), 1)
        return [Segment("bend", _vary(1.0, rng), size=turn)]
    segment = _segment(skill, difficulty, rng)
    segment.size = _vary(segment.size, rng)
    if skill != "turntable":  # its length is the diameter of the disc
        segment.length = _vary(segment.length, rng)
    return [segment]


def _course(name: str, difficulty: int, skills: list[str], rng: random.Random) -> Course:
    segments: list[Segment] = []
    for skill in skills:
        segments += [*_skill_segments(skill, difficulty, rng), Segment("flat", 0.3)]
    course = Course(name, difficulty, rng.randrange(2**31), segments)
    course.time_limit_s = _time_limit(course)
    return course


def skill_courses(seed: str, per_skill: int) -> dict[str, list[Course]]:
    """``per_skill`` courses for each of SKILLS, spread over the difficulty levels."""
    return {
        skill: [_course(f"{skill}-{i + 1}", i % 3 + 1, [skill], random.Random(f"{seed}:{skill}:{i}"))
                for i in range(per_skill)]
        for skill in SKILLS
    }


def mixed_courses(seed: str, count: int, name: str = "mixed") -> list[Course]:
    """``count`` courses of four different obstacles, each skill used about equally often."""
    rng = random.Random(f"{seed}:{name}")
    courses, deck = [], []
    for i in range(count):
        if len(deck) < MIXED_OBSTACLES:
            deck = rng.sample(SKILLS, len(SKILLS))
        skills, deck = deck[:MIXED_OBSTACLES], deck[MIXED_OBSTACLES:]
        courses.append(_course(f"{name}-{i + 1}", i % 3 + 1, skills, rng))
    return courses


def test_set(seed: str) -> list[tuple[str, Course]]:
    """A whole test set, as the skill each course tests (or MIXED) and the course."""
    single = [(skill, c) for skill, courses in skill_courses(seed, PER_SKILL).items() for c in courses]
    return single + [(MIXED, c) for c in mixed_courses(seed, MIXED_COUNT)]
