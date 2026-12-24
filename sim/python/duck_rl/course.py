"""Splash-course obstacle runs for the Microduck.

A course is a raised deck along +x over water, made of segments: static
obstacles (steps, ramp, rubble, slick and bouncy pads, a narrow beam) and
moving ones (sweeper arms, swinging balls, turntables). Anything off the deck
is water: a duck whose trunk drops below deck level has splashed.

Courses can curve: a ``bend`` turns the deck, and every later segment is laid along the
new heading (``duck_rl.track``). Course ``x`` is then the distance along the centreline.

Segments can climb: a ``slope`` raises (or lowers) the deck for every segment
after it, and a ``gap`` is open water between two deck ends, possibly at
different heights. Any segment can carry a ``surface`` (its friction) and
``walls`` (low side walls).

A course is plain data (``Course.to_dict()``) so it can live in a Judgment
dataset row or test case input. ``build_scene_xml`` turns it into a MuJoCo
scene with Pollen's robot included, and ``MovingObstacles`` animates the moving
parts each control step through mocap bodies.

Sizes are calibrated to the duck (about 25 cm tall, walking about 0.1 m/s).
Pollen's rough-terrain training saw steps up to 1.5 cm, 1 cm rubble and slopes
up to about 6 degrees, so difficulty 1 stays near that range and higher levels
go past it.
"""

from __future__ import annotations

import math
import random
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Literal

import mujoco
import numpy as np

from duck_rl.scoring import segment_bases
from duck_rl.track import Track

SegmentType = Literal[
    "flat", "steps", "ramp", "rubble", "slick", "bouncy", "beam",
    "sweeper", "swing_ball", "turntable", "pusher", "slope", "gap", "bend", "snowball",
]
STATIC_TYPES = ("steps", "ramp", "rubble", "slick", "bouncy", "beam")
MOVING_TYPES = ("sweeper", "swing_ball", "turntable", "pusher")
#: Moving parts outside the generated courses and the test set (adding them there would change
#: every drawn course, and with it the race server's season). Snow Peak layouts use them.
WORLD_MOVING_TYPES = ("snowball",)

DECK_TOP_M = 0.03
DECK_HALF_WIDTH_M = 0.22
START_RUNUP_M = 0.35
FINISH_RUNOUT_M = 0.3
#: Sideways grade of slick pads from level 2.
SLICK_BANK = 0.08
DECK_RGBA = "0.95 0.8 0.25 1"
WATER_RGBA = "0.15 0.45 0.85 1"


@dataclass
class Segment:
    type: SegmentType
    length: float
    #: Step rise, ramp rise/run, rubble height, friction, softness, beam
    #: half-width, sweeper/turntable rad/s, swing amplitude in metres, slope
    #: signed grade (rise/run), gap landing height change in metres, bend turn in
    #: degrees (positive to the left), or snowball radius in metres.
    size: float = 0.0
    #: Steps: steps up (then down). Swing ball, snowball: balls. Bouncy: pads.
    count: int = 0
    #: Swing ball: cycles per second. Snowball: rolling speed in m/s.
    #: Slick: sideways grade (the left edge is higher).
    #: Bend: grade while turning (rise/run along the centreline). Others: phase offset in radians.
    rate: float = 0.0
    #: Optional surface of the segment's walkable geoms, e.g. ``{"friction": 0.05}``.
    surface: dict | None = None
    #: Height in metres of low walls along both deck edges; 0 means none.
    walls: float = 0.0


@dataclass
class Course:
    name: str
    difficulty: int
    seed: int
    segments: list[Segment] = field(default_factory=list)
    time_limit_s: float = 60.0
    #: World the course belongs to (``snow-peak``); ``None`` means Pool Party.
    world: str | None = None

    @property
    def finish_x(self) -> float:
        return START_RUNUP_M + sum(s.length for s in self.segments)

    @property
    def deck_length(self) -> float:
        return self.finish_x + FINISH_RUNOUT_M

    def segment_starts(self) -> list[float]:
        starts, x = [], START_RUNUP_M
        for seg in self.segments:
            starts.append(x)
            x += seg.length
        return starts

    def to_dict(self) -> dict:
        data = asdict(self) | {"finish_x": round(self.finish_x, 4)}
        if data["world"] is None:
            del data["world"]
        for seg in data["segments"]:
            # Optional fields stay out of the data unless a segment uses them.
            if seg["surface"] is None:
                del seg["surface"]
            if not seg["walls"]:
                del seg["walls"]
        return data

    @staticmethod
    def from_dict(data: dict) -> "Course":
        return Course(
            name=data["name"],
            difficulty=data["difficulty"],
            seed=data["seed"],
            segments=[Segment(**s) for s in data["segments"]],
            time_limit_s=data.get("time_limit_s", 60.0),
            world=data.get("world"),
        )


#: Snowballs roll across the deck from left to right and start again this far off each edge.
SNOWBALL_CLEARANCE_M = 0.12


def snowball_track(seg: Segment) -> float:
    """Length of one snowball's crossing, from off the left edge to off the right edge."""
    return 2 * (DECK_HALF_WIDTH_M + SNOWBALL_CLEARANCE_M + seg.size)


def snowball_y(seg: Segment, k: int, t: float) -> float:
    """Where snowball ``k`` is across the deck at time ``t`` (+ left). It rolls left to right."""
    span = snowball_track(seg)
    return span / 2 - (seg.rate * t + k * 0.43 * span) % span


def sweeper_arm_length() -> float:
    """Each sweeper arm reaches just past the deck edge."""
    return DECK_HALF_WIDTH_M + 0.05


def _segment(kind: str, d: int, rng: random.Random) -> Segment:
    """One obstacle of ``kind`` at difficulty ``d`` (1 = gentlest)."""
    phase = round(rng.uniform(0, 2 * math.pi), 3)
    if kind == "steps":
        return Segment("steps", 0.6, size=round(0.008 + 0.005 * d, 3), count=2)
    if kind == "ramp":
        return Segment("ramp", 0.9, size=round(0.05 + 0.03 * d, 3))
    if kind == "rubble":
        return Segment("rubble", 0.5, size=round(0.004 + 0.004 * d, 3))
    if kind == "slick":
        # From level 2 the ice is banked 8% to one side: standing still, the duck creeps
        # downhill and off the edge (in 3 to 9 s at friction 0.25); walking gets across.
        # Level 1 stays flat so the gentle courses stay finishable.
        return Segment("slick", 0.5, size=round(0.4 - 0.05 * d, 3),
                       rate=SLICK_BANK if d >= 2 else 0.0)
    if kind == "bouncy":
        return Segment("bouncy", 0.6, size=round(0.01 + 0.015 * d, 3), count=3)
    if kind == "beam":
        return Segment("beam", 0.6, size=round(max(0.14 - 0.025 * d, 0.06), 3))
    if kind == "sweeper":
        return Segment("sweeper", 0.6, size=round(0.4 + 0.3 * d, 2), rate=phase)
    if kind == "swing_ball":
        return Segment("swing_ball", 0.6, size=0.2, count=min(d, 3),
                       rate=round(0.15 + 0.08 * d, 3))
    if kind == "pusher":
        # Paddles on alternating sides punch in fast and pull back slowly.
        return Segment("pusher", 0.7, size=round(0.10 + 0.07 * (d - 1), 3), count=min(d, 3),
                       rate=round(0.3 + 0.1 * d, 3))
    if kind == "turntable":
        return Segment("turntable", 0.5, size=round(0.3 + 0.35 * d, 2), rate=phase)
    return Segment("flat", 0.3)


def _time_limit(course: Course) -> float:
    return round(15 + course.deck_length / 0.06, 1)


def generate_course(difficulty: int, seed: int, n_obstacles: int = 4) -> Course:
    """A random course: ``n_obstacles`` obstacles with flat breathers between."""
    rng = random.Random(seed * 1000 + difficulty)
    kinds = list(STATIC_TYPES + MOVING_TYPES)
    segments: list[Segment] = []
    for _ in range(n_obstacles):
        segments.append(_segment(rng.choice(kinds), difficulty, rng))
        segments.append(Segment("flat", 0.3))
    course = Course(f"course-d{difficulty}-s{seed}", difficulty, seed, segments)
    course.time_limit_s = _time_limit(course)
    return course


def gauntlet_course(difficulty: int, seed: int) -> Course:
    """Every moving obstacle plus the slick and bouncy pads, back to back."""
    rng = random.Random(seed * 7919 + difficulty)
    kinds = ["sweeper", "swing_ball", "turntable", "pusher", "slick", "bouncy"]
    rng.shuffle(kinds)
    segments: list[Segment] = []
    for kind in kinds:
        segments.append(_segment(kind, difficulty, rng))
        segments.append(Segment("flat", 0.15))
    course = Course(f"gauntlet-d{difficulty}-s{seed}", difficulty, seed, segments)
    course.time_limit_s = _time_limit(course)
    return course


def hill_courses() -> list[Course]:
    """Hand-built courses that climb a hill: leap a gap at the top, or slide down ice.

    The gap was 14 cm until 2026-12-22: past a walking stride (the trail walker never
    stepped across it in 18 tries) and past any upright long jump trained for it (best
    10-12 cm). At 8 cm the stock leap skill clears it, and walking still does not.
    """
    up, down = Segment("slope", 0.48, size=0.21), Segment("slope", 0.48, size=-0.21)
    courses = [
        Course("hill-gap", 2, 0, [
            Segment("flat", 0.2), up, Segment("flat", 0.36), Segment("gap", 0.08),
            Segment("flat", 0.36), down, Segment("flat", 0.3)]),
        Course("ice-slide", 2, 0, [
            Segment("flat", 0.2), Segment("slope", 1.0, size=0.12), Segment("flat", 0.2),
            Segment("slope", 0.8, size=-0.15, surface={"friction": 0.08}, walls=0.03),
            Segment("flat", 0.4)]),
    ]
    for course in courses:
        course.time_limit_s = _time_limit(course)
    return courses


#: Snow Peak surfaces: friction of packed snow and of ice.
PACKED_SNOW = {"friction": 0.5}
ICE = {"friction": 0.08}


def snow_peak_courses() -> list[Course]:
    """The Snow Peak cup: eight mountain courses that climb, narrow and ice over.

    Built from the shared pieces (slopes, gaps, surfaces, walls, banked ice, beams, steps
    and rubble), mostly on packed snow. Courses climb overall: each ends higher than it
    starts, and the finale climbs about 0.3 m.
    """
    def snow(kind: str, length: float, **kw) -> Segment:
        return Segment(kind, length, surface=kw.pop("surface", PACKED_SNOW), **kw)

    def ice_bank(length: float, friction: float) -> Segment:
        return Segment("slick", length, size=friction, rate=SLICK_BANK)

    courses = [
        Course("peak-base-camp", 1, 0, [
            snow("flat", 0.3), snow("slope", 0.8, size=0.08), snow("flat", 0.3),
            snow("slope", 0.8, size=0.1), snow("flat", 0.3)]),
        Course("peak-mogul-meadow", 1, 7, [
            snow("flat", 0.2), snow("slope", 0.6, size=0.1), snow("rubble", 0.6, size=0.008),
            snow("flat", 0.2), snow("rubble", 0.6, size=0.012), snow("slope", 0.6, size=0.1),
            snow("flat", 0.3)]),
        Course("peak-snow-stairs", 2, 0, [
            snow("flat", 0.2), snow("steps", 0.6, size=0.01, count=2),
            snow("slope", 0.6, size=0.12), snow("steps", 0.6, size=0.014, count=2),
            Segment("slick", 0.5, size=0.3), snow("flat", 0.3)]),
        Course("peak-ice-shelf", 2, 0, [
            snow("flat", 0.2), snow("slope", 0.6, size=0.12), snow("flat", 0.2),
            Segment("slick", 0.5, size=0.25), snow("flat", 0.2), Segment("slick", 0.6, size=0.3),
            snow("flat", 0.3)]),
        Course("peak-ridge-walk", 2, 0, [
            snow("flat", 0.2), snow("slope", 0.8, size=0.12), snow("flat", 0.2),
            snow("beam", 0.6, size=0.12), snow("flat", 0.2), snow("beam", 0.6, size=0.09),
            snow("flat", 0.3)]),
        Course("peak-frozen-chute", 2, 0, [
            snow("flat", 0.2), snow("slope", 0.8, size=0.15), snow("flat", 0.2),
            Segment("slope", 0.9, size=-0.08, surface={"friction": 0.15}, walls=0.03),
            snow("flat", 0.4)]),
        Course("peak-crevasse", 2, 0, [
            snow("flat", 0.2), snow("slope", 0.6, size=0.12), snow("flat", 0.3),
            Segment("gap", 0.05), snow("flat", 0.3), Segment("gap", 0.07, size=0.01),
            snow("flat", 0.3), snow("slope", 0.5, size=0.1), snow("flat", 0.3)]),
        Course("peak-summit-run", 3, 11, [
            snow("flat", 0.2), snow("slope", 0.8, size=0.15), snow("rubble", 0.5, size=0.01),
            snow("slope", 0.6, size=0.15), ice_bank(0.5, 0.4), snow("beam", 0.6, size=0.09),
            snow("flat", 0.2), Segment("gap", 0.06), snow("flat", 0.3),
            snow("slope", 0.8, size=0.15), snow("flat", 0.2),
            Segment("slope", 0.6, size=-0.08, surface=ICE, walls=0.03), snow("flat", 0.3)]),
    ]
    for course in courses:
        course.world = "snow-peak"
        course.time_limit_s = _time_limit(course)
    return courses


def peak_round_courses() -> list[Course]:
    """The Snow Peak cup laid round the mountain: eight courses that curve along its contours.

    Laid end to end they wind about two and a half times round the peak, from Base Camp on
    the south foot to the summit (``tools/peak_layout.py`` places them). Bends turn left, the
    way round the mountain, except the S of the Mogul Traverse and the Switchbacks' hairpins.
    """
    def snow(kind: str, length: float, **kw) -> Segment:
        return Segment(kind, length, surface=kw.pop("surface", PACKED_SNOW), **kw)

    def bend(length: float, turn: float, grade: float = 0.0, **kw) -> Segment:
        return snow("bend", length, size=turn, rate=grade, **kw)

    courses = [
        Course("peak-camp-loop", 1, 0, [
            snow("flat", 0.3), bend(0.9, 30), snow("slope", 0.8, size=0.08),
            bend(1.0, 40, 0.06), snow("flat", 0.3)]),
        Course("peak-mogul-traverse", 1, 7, [
            snow("flat", 0.2), bend(0.8, 35), snow("rubble", 0.6, size=0.008),
            bend(0.8, -20), snow("rubble", 0.6, size=0.012), bend(0.8, 45, 0.08),
            snow("flat", 0.3)]),
        Course("peak-switchbacks", 2, 0, [
            snow("flat", 0.2), snow("steps", 0.6, size=0.01, count=2), bend(1.6, 180),
            snow("slope", 0.6, size=0.12), bend(1.6, -180), snow("steps", 0.6, size=0.014, count=2),
            bend(0.6, 60), snow("flat", 0.3)]),
        Course("peak-ice-ring", 2, 0, [
            snow("flat", 0.2), snow("slope", 0.6, size=0.12), snow("flat", 0.2),
            bend(1.2, 60, surface={"friction": 0.25}, walls=0.03), snow("flat", 0.2),
            bend(1.2, 60, surface={"friction": 0.3}, walls=0.03), snow("flat", 0.3)]),
        Course("peak-spur-ridge", 2, 0, [
            snow("flat", 0.2), snow("slope", 0.8, size=0.12), snow("beam", 0.6, size=0.12),
            bend(0.8, 40), snow("beam", 0.6, size=0.09), snow("flat", 0.3)]),
        Course("peak-bobsled", 2, 0, [
            snow("flat", 0.2), snow("slope", 0.8, size=0.15),
            bend(1.4, 90, -0.08, surface={"friction": 0.15}, walls=0.03), snow("flat", 0.4)]),
        Course("peak-glacier", 2, 0, [
            snow("flat", 0.2), bend(0.8, 40), Segment("gap", 0.05), snow("flat", 0.3),
            bend(0.8, 40, 0.1), Segment("gap", 0.07, size=0.01), snow("flat", 0.3),
            snow("slope", 0.5, size=0.1), snow("flat", 0.3)]),
        Course("peak-summit-spiral", 3, 11, [
            snow("flat", 0.2), bend(1.2, 90, 0.12), snow("rubble", 0.5, size=0.01),
            bend(0.9, 60, 0.12), snow("beam", 0.6, size=0.09), bend(0.9, 60, surface={"friction": 0.4}),
            Segment("gap", 0.06), bend(0.9, 60, 0.12), snow("flat", 0.3)]),
    ]
    for course in courses:
        course.world = "snow-peak"
        course.time_limit_s = _time_limit(course)
    return courses


def drill_courses(levels: tuple[int, ...] = (1, 2, 3)) -> list[Course]:
    """One single-obstacle course per obstacle type and level."""
    drills = []
    for d in levels:
        for kind in STATIC_TYPES + MOVING_TYPES:
            rng = random.Random(f"{kind}-{d}")
            course = Course(
                f"drill-{kind}-d{d}", d, 0,
                [_segment(kind, d, rng), Segment("flat", 0.3)],
            )
            course.time_limit_s = _time_limit(course)
            drills.append(course)
    return drills


_COLLIDES = 'contype="1" conaffinity="1" condim="3" '
WALL_RGBA = "1 1 1 1"
WALL_HALF_THICKNESS_M = 0.006
#: Largest turn of one bend piece, in degrees.
BEND_PIECE_DEG = 3.0


def _friction(mu: float) -> str:
    """Attributes for a surface of friction ``mu``.

    MuJoCo takes the larger friction of the two geoms in contact unless one has a higher
    priority. The duck's feet are 1.0, so a slippery surface needs priority to count.
    """
    return f'priority="1" friction="{mu} 0.005 0.0001" '


def _box(name: str, pos, size, rgba: str = DECK_RGBA, extra: str = "") -> str:
    return (
        f'<geom name="{name}" type="box" pos="{pos[0]:.4f} {pos[1]:.4f} {pos[2]:.4f}" '
        f'size="{size[0]:.4f} {size[1]:.4f} {size[2]:.4f}" rgba="{rgba}" '
        f'{"" if "contype" in extra else _COLLIDES}{extra}/>'
    )


def _deck(name: str, x0: float, length: float, half_width: float = DECK_HALF_WIDTH_M,
          extra: str = "", rgba: str = DECK_RGBA, base: float = 0.0) -> str:
    """Deck from the water up to ``base`` above the usual deck top."""
    top = DECK_TOP_M + base
    return _box(name, (x0 + length / 2, 0, top / 2),
                (length / 2, half_width, top / 2), rgba, extra)


def _slab(name: str, x0: float, length: float, z0: float, z1: float, rgba: str,
          extra: str = "", half_width: float = DECK_HALF_WIDTH_M, y: float = 0.0,
          thickness: float = 0.01, lift: float = 0.0) -> str:
    """A box whose top face runs from height ``z0`` at ``x0`` to ``z1`` at ``x0 + length``.

    ``lift`` raises the box along the slab's normal, for walls standing on the slab.
    """
    angle = math.atan2(z1 - z0, length)
    nx, nz = -math.sin(angle), math.cos(angle)
    offset = lift - thickness / 2
    return _box(name, (x0 + length / 2 + nx * offset, y, (z0 + z1) / 2 + nz * offset),
                (math.hypot(length, z1 - z0) / 2, half_width, thickness / 2), rgba,
                f'{extra}euler="0 {-angle:.5f} 0"')


def course_xml(course: Course) -> tuple[list[str], list[str]]:
    """Static geoms and mocap bodies for the course."""
    geoms: list[str] = [_deck("deck_start", -0.2, START_RUNUP_M + 0.2)]
    bodies: list[str] = []
    rng = random.Random(course.seed)
    bases, finish_base = segment_bases(course.to_dict())
    track = Track(course.to_dict())
    placed = [(0, 0)] * len(course.segments)
    for i, (seg, x, e) in enumerate(zip(course.segments, course.segment_starts(), bases)):
        p = f"s{i}"
        top = DECK_TOP_M + e
        surface = _friction(seg.surface["friction"]) if seg.surface else ""
        mark = (len(geoms), len(bodies))
        if seg.type == "bend":
            geoms.extend(_bend(p, seg, x, top, e, surface))
        elif seg.type == "slope":
            rise = seg.size * seg.length
            geoms.append(_deck(f"{p}_deck", x, seg.length, base=e + min(rise, 0.0)))
            geoms.append(_slab(f"{p}_slope", x, seg.length, top, top + rise,
                               "0.85 0.35 0.3 1" if not seg.surface else "0.75 0.93 1 1",
                               surface))
        elif seg.type not in ("beam", "turntable", "gap", "bend"):
            extra = surface
            rgba = DECK_RGBA
            if seg.type == "slick":
                extra = _friction(seg.size)
                rgba = "0.6 0.9 1 1"
            if seg.type == "slick" and seg.rate:
                # A banked ice sheet, level with the deck on the centre line and rising at
                # grade ``rate`` towards the left (+y), so a duck standing on it slides off.
                drop = seg.rate * DECK_HALF_WIDTH_M
                bank = math.atan(seg.rate)
                slab = 0.01
                if top - abs(drop) - slab > 0.002:
                    geoms.append(_deck(f"{p}_deck", x, seg.length, base=e - abs(drop) - slab))
                geoms.append(_box(
                    f"{p}_ice", (x + seg.length / 2, 0, top - slab / (2 * math.cos(bank))),
                    (seg.length / 2, DECK_HALF_WIDTH_M / math.cos(bank), slab / 2), rgba,
                    f'{extra}euler="{bank:.5f} 0 0"'))
            else:
                geoms.append(_deck(f"{p}_deck", x, seg.length, extra=extra, rgba=rgba, base=e))
        if seg.walls and seg.type in ("flat", "slope", "slick"):
            rise = seg.size * seg.length if seg.type == "slope" else 0.0
            for side in (-1, 1):
                geoms.append(_slab(
                    f"{p}_wall{'l' if side > 0 else 'r'}", x, seg.length, top, top + rise,
                    WALL_RGBA, surface, half_width=WALL_HALF_THICKNESS_M,
                    y=side * (DECK_HALF_WIDTH_M - WALL_HALF_THICKNESS_M),
                    thickness=seg.walls, lift=seg.walls))
        if seg.type == "steps":
            depth = seg.length / (2 * seg.count + 1)
            for k in range(seg.count):
                h = seg.size * (k + 1)
                half_len = seg.length / 2 - depth * (k + 0.5)
                geoms.append(_box(f"{p}_step{k}", (x + seg.length / 2, 0, top + h / 2),
                                  (half_len, DECK_HALF_WIDTH_M, h / 2), "0.85 0.35 0.3 1",
                                  surface))
        elif seg.type == "ramp":
            run = seg.length / 3
            angle = math.atan(seg.size)
            rise = run * seg.size
            slab = 0.01
            half = run / (2 * math.cos(angle))
            for side, cx, sign in (("up", x + run / 2, -1), ("down", x + 2.5 * run, 1)):
                geoms.append(_box(
                    f"{p}_{side}", (cx, 0, top + rise / 2 - slab / 2),
                    (half, DECK_HALF_WIDTH_M, slab / 2), "0.85 0.35 0.3 1",
                    f'{surface}euler="0 {sign * angle:.5f} 0"'))
            geoms.append(_box(f"{p}_top", (x + 1.5 * run, 0, top + rise / 2),
                              (run / 2, DECK_HALF_WIDTH_M, rise / 2), "0.85 0.35 0.3 1",
                              surface))
        elif seg.type == "rubble":
            cell = 0.05
            for a in range(int(seg.length / cell)):
                for b in range(int(2 * DECK_HALF_WIDTH_M / cell)):
                    h = rng.uniform(0.2, 1.0) * seg.size
                    geoms.append(_box(
                        f"{p}_r{a}_{b}",
                        (x + cell * (a + 0.5), -DECK_HALF_WIDTH_M + cell * (b + 0.5),
                         top + h / 2),
                        (cell / 2, cell / 2, h / 2), "0.55 0.5 0.45 1", surface))
        elif seg.type == "bouncy":
            pad = seg.length / seg.count
            for k in range(seg.count):
                geoms.append(_box(
                    f"{p}_pad{k}", (x + pad * (k + 0.5), 0, top + 0.006),
                    (pad / 2 - 0.01, DECK_HALF_WIDTH_M, 0.006), "1 0.4 0.7 1",
                    f'{surface}solref="{seg.size:.3f} 0.15" solimp="0.5 0.9 0.02"'))
        elif seg.type == "beam":
            geoms.append(_deck(f"{p}_beam", x, seg.length, half_width=seg.size,
                               rgba="0.75 0.55 0.35 1", extra=surface, base=e))
        elif seg.type == "turntable":
            r = seg.length / 2
            grip = surface or 'friction="1.2 0.005 0.0001" '
            geoms.append(_deck(f"{p}_rim", x, seg.length, half_width=DECK_HALF_WIDTH_M,
                               rgba=DECK_RGBA, extra='contype="0" conaffinity="0" group="3"',
                               base=e))
            bodies.append(
                # A real spinning body, not a mocap one: mocap bodies have no velocity, so
                # friction would not carry the duck round. MovingObstacles drives the hinge.
                f'<body name="{p}_turntable" pos="{x + r:.4f} 0 {e + DECK_TOP_M / 2:.4f}">'
                f'<joint name="{p}_turntable_spin" type="hinge" axis="0 0 1" armature="100"/>'
                f'<geom type="cylinder" size="{r:.4f} {DECK_TOP_M / 2:.4f}" rgba="0.3 0.8 0.4 1" '
                f'{grip}contype="1" conaffinity="1"/>'
                f'<geom type="box" pos="{r * 0.6:.4f} 0 {DECK_TOP_M / 2 + 0.001:.4f}" '
                f'size="0.03 0.01 0.001" rgba="1 1 1 1" contype="0" conaffinity="0"/></body>')
        elif seg.type == "sweeper":
            arm = sweeper_arm_length()
            bodies.append(
                f'<body name="{p}_sweeper" mocap="true" pos="{x + seg.length / 2:.4f} 0 {e:.4f}">'
                f'<geom type="cylinder" fromto="0 0 0 0 0 {DECK_TOP_M + 0.2:.3f}" size="0.015" '
                f'rgba="0.3 0.3 0.3 1" contype="0" conaffinity="0"/>'
                f'<geom type="capsule" fromto="0 0 {DECK_TOP_M + 0.17:.3f} {arm:.3f} 0 {DECK_TOP_M + 0.17:.3f}" '
                f'size="0.018" rgba="0.95 0.2 0.15 1" contype="1" conaffinity="1"/>'
                f'<geom type="capsule" fromto="0 0 {DECK_TOP_M + 0.04:.3f} {-arm:.3f} 0 {DECK_TOP_M + 0.04:.3f}" '
                f'size="0.012" rgba="0.95 0.2 0.15 1" contype="1" conaffinity="1"/></body>')
        elif seg.type == "swing_ball":
            for k in range(seg.count):
                bx = x + seg.length * (k + 1) / (seg.count + 1)
                bodies.append(
                    f'<body name="{p}_ball{k}" mocap="true" pos="{bx:.4f} 0 {top + 0.13:.4f}">'
                    f'<geom type="sphere" size="0.07" rgba="0.9 0.15 0.15 1" contype="1" conaffinity="1"/>'
                    f'</body>')
        elif seg.type == "snowball":
            for k in range(seg.count):
                bx = x + seg.length * (k + 1) / (seg.count + 1)
                bodies.append(
                    f'<body name="{p}_snow{k}" mocap="true" pos="{bx:.4f} 0 {top + seg.size:.4f}">'
                    f'<geom type="sphere" size="{seg.size:.4f}" rgba="0.97 0.97 1 1" contype="1" conaffinity="1"/>'
                    f'</body>')
        _place(geoms, bodies, mark, track, i, x)
    for i, (seg, x, e) in enumerate(zip(course.segments, course.segment_starts(), bases)):
        if seg.type != "pusher":
            continue
        mark = (len(geoms), len(bodies))
        for k in range(seg.count):
            side = 1 if k % 2 == 0 else -1
            px = x + seg.length * (k + 1) / (seg.count + 1)
            bodies.append(
                f'<body name="s{i}_paddle{k}" mocap="true" '
                f'pos="{px:.4f} {side * (DECK_HALF_WIDTH_M + 0.03):.4f} {DECK_TOP_M + e + 0.07:.4f}">'
                f'<geom type="box" size="0.05 0.02 0.07" rgba="0.15 0.35 0.95 1" '
                f'contype="1" conaffinity="1"/></body>')
        _place(geoms, bodies, mark, track, i, x)
    mark = (len(geoms), len(bodies))
    geoms.append(_deck("deck_finish", course.finish_x, FINISH_RUNOUT_M, base=finish_base))
    geoms.append(_box("finish_line", (course.finish_x, 0, DECK_TOP_M + finish_base + 0.0005),
                      (0.008, DECK_HALF_WIDTH_M, 0.0005), "1 1 1 1",
                      'contype="0" conaffinity="0"'))
    _place(geoms, bodies, mark, track, len(course.segments), course.finish_x)
    return geoms, bodies


def _place(geoms: list[str], bodies: list[str], mark: tuple[int, int], track: Track,
           i: int, x0: float) -> None:
    """Lay the parts added since ``mark``, built along +x from ``x0``, at segment ``i``'s pose."""
    X, Y, h = track.start(i)
    if abs(X - x0) < 1e-9 and abs(Y) < 1e-9 and abs(h) < 1e-9:
        return
    frame = (f'<frame pos="{X - x0 * math.cos(h):.5f} {Y - x0 * math.sin(h):.5f} 0" '
             f'euler="0 0 {h:.6f}">')
    for parts, start in ((geoms, mark[0]), (bodies, mark[1])):
        if len(parts) > start:
            parts[start:] = [frame + "".join(parts[start:]) + "</frame>"]


def _bend(p: str, seg: Segment, x0: float, top: float, base: float, surface: str) -> list[str]:
    """Deck pieces that turn ``seg.size`` degrees over ``seg.length``, built from ``x0`` along +x.

    Each piece is a short straight deck turned to the arc's heading at its middle and long
    enough to cover the outer edge, so the walkable top has no gaps. With a grade ``rate``
    each piece is a sloped slab on a support, like ``slope``.
    """
    turn = math.radians(seg.size)
    n = max(1, math.ceil(abs(seg.size) / BEND_PIECE_DEG - 1e-9))
    radius = seg.length / abs(turn) if turn else math.inf
    piece = seg.length / n * (1 + DECK_HALF_WIDTH_M / radius) + 0.002
    k = turn / seg.length
    rgba = "0.75 0.93 1 1" if seg.surface else DECK_RGBA
    parts = []
    for j in range(n):
        u = seg.length * (j + 0.5) / n
        h = k * u
        if k:
            cx, cy = x0 + math.sin(h) / k, (1 - math.cos(h)) / k
        else:
            cx, cy = x0 + u, 0.0
        z0 = top + seg.rate * (u - piece / 2)
        z1 = top + seg.rate * (u + piece / 2)
        inner = [_deck(f"{p}_bend{j}", -piece / 2, piece, extra=surface if not seg.rate else "",
                       rgba=rgba, base=base + seg.rate * u + min(0.0, -abs(seg.rate) * piece / 2)
                       if seg.rate else base)]
        if seg.rate:
            inner.append(_slab(f"{p}_bend{j}_top", -piece / 2, piece, z0, z1, rgba, surface))
        if seg.walls:
            for side in (-1, 1):
                inner.append(_slab(
                    f"{p}_bend{j}_wall{'l' if side > 0 else 'r'}", -piece / 2, piece, z0, z1,
                    WALL_RGBA, surface, half_width=WALL_HALF_THICKNESS_M,
                    y=side * (DECK_HALF_WIDTH_M - WALL_HALF_THICKNESS_M),
                    thickness=seg.walls, lift=seg.walls))
        parts.append(f'<frame pos="{cx:.5f} {cy:.5f} 0" euler="0 0 {h:.6f}">'
                     + "".join(inner) + "</frame>")
    return parts


def build_scene_xml(course: Course, robot_xml: Path, out_path: Path,
                    skates: bool = False) -> Path:
    """Write a scene with Pollen's robot, the deck, the water and the obstacles.

    With ``skates`` the robot must be a skates model (``duck_rl.skates``); the scene then adds
    the contact pairs between its blade wheels and the course.
    """
    geoms, bodies = course_xml(course)
    contact = ""
    if skates:
        from duck_rl.skates import skate_pairs
        contact = f"    {skate_pairs(geoms)}\n"
    # Water under the whole course, wherever its bends take it.
    track = Track(course.to_dict())
    ends = [track.at(x)[:2] for x in np.linspace(-0.2, course.deck_length, 64)]
    lo, hi = np.min(ends, axis=0), np.max(ends, axis=0)
    water_x, water_y = (lo + hi) / 2
    half_x, half_y = (hi - lo) / 2 + np.array([1.0, 1.5])
    water = (f'size="{half_x:.2f} {half_y:.2f} 0.01" pos="{water_x:.3f} {water_y:.3f} -0.01"')
    if not track.curved:
        water_x = course.deck_length / 2
        water = f'size="{water_x + 1:.2f} 1.5 0.01" pos="{water_x:.3f} 0 -0.01"'
    out_path.write_text(f"""<mujoco model="{course.name}">
    <include file="{robot_xml}" />
    <visual>
        <headlight diffuse="0.6 0.6 0.6" ambient="0.35 0.35 0.35" specular="0 0 0" />
        <global offwidth="1280" offheight="720" />
        <quality shadowsize="8192" />
        <map znear="0.02" zfar="20" shadowclip="0.4" />
    </visual>
    <asset>
        <texture type="skybox" builtin="gradient" rgb1="0.6 0.8 1" rgb2="0.2 0.3 0.5"
            width="512" height="3072" />
    </asset>
    <worldbody>
        <light pos="0 0 3.5" dir="0 0 -1" directional="true" castshadow="false" />
        <geom name="water" {water} type="box"
            rgba="{WATER_RGBA}" contype="0" conaffinity="0" />
        {chr(10).join("        " + g for g in geoms)}
        {chr(10).join("        " + b for b in bodies)}
    </worldbody>
{contact}</mujoco>
""")
    return out_path


class MovingObstacles:
    """Moves the course's mocap bodies, and spins its turntables, to their pose at time ``t``."""

    def __init__(self, course: Course, model: mujoco.MjModel):
        self.parts: list[tuple[str, Segment, int, int, np.ndarray, float]] = []
        track = Track(course.to_dict())
        #: (segment, qpos address, dof address) of each turntable's hinge.
        self.spinners: list[tuple[Segment, int, int]] = []
        for i, seg in enumerate(course.segments):
            if seg.type not in MOVING_TYPES + WORLD_MOVING_TYPES:
                continue
            k = 0
            while True:
                suffix = {"sweeper": "sweeper", "turntable": "turntable", "pusher": f"paddle{k}",
                          "snowball": f"snow{k}"}.get(seg.type, f"ball{k}")
                body = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, f"s{i}_{suffix}")
                if body < 0:
                    break
                if seg.type == "turntable":
                    joint = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_JOINT, f"s{i}_turntable_spin")
                    self.spinners.append((seg, int(model.jnt_qposadr[joint]), int(model.jnt_dofadr[joint])))
                    break
                mocap = int(model.body_mocapid[body])
                self.parts.append((seg.type, seg, k, mocap, model.body_pos[body].copy(),
                                   track.start(i)[2]))
                if seg.type not in ("swing_ball", "pusher", "snowball"):
                    break
                k += 1

    def update(self, data: mujoco.MjData, t: float) -> None:
        for seg, qpos, dof in self.spinners:
            data.qpos[qpos] = seg.size * t + seg.rate
            data.qvel[dof] = seg.size
        for kind, seg, k, mocap, home, heading in self.parts:
            # Sideways moves follow the segment's own y axis, which a bend may have turned.
            across = np.array([-math.sin(heading), math.cos(heading), 0.0])
            if kind == "sweeper":
                angle = seg.size * t + seg.rate + heading
                data.mocap_quat[mocap] = [math.cos(angle / 2), 0, 0, math.sin(angle / 2)]
            elif kind == "pusher":
                # Punch in over the first 15% of each cycle, pull back over the rest.
                cycle = (seg.rate * t + k * 0.37) % 1.0
                reach = seg.size * (cycle / 0.15 if cycle < 0.15 else (1 - cycle) / 0.85)
                side = 1 if k % 2 == 0 else -1
                data.mocap_pos[mocap] = home - side * reach * across
            elif kind == "snowball":
                # Rolls without slipping: it turns about the course's forward axis as it crosses.
                y = snowball_y(seg, k, t)
                data.mocap_pos[mocap] = home + y * across
                spin = (snowball_track(seg) / 2 - y) / seg.size / 2
                data.mocap_quat[mocap] = [math.cos(spin), math.sin(spin) * math.cos(heading),
                                          math.sin(spin) * math.sin(heading), 0.0]
            else:
                phase = k * math.pi * 0.7
                y = seg.size * math.sin(2 * math.pi * seg.rate * t + phase)
                data.mocap_pos[mocap] = home + y * across
