"""Splash-course obstacle runs for the Microduck.

A course is a raised deck along +x over water, made of segments: static
obstacles (steps, ramp, rubble, slick and bouncy pads, a narrow beam) and
moving ones (sweeper arms, swinging balls, turntables). Anything off the deck
is water: a duck whose trunk drops below deck level has splashed.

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

SegmentType = Literal[
    "flat", "steps", "ramp", "rubble", "slick", "bouncy", "beam",
    "sweeper", "swing_ball", "turntable", "pusher",
]
STATIC_TYPES = ("steps", "ramp", "rubble", "slick", "bouncy", "beam")
MOVING_TYPES = ("sweeper", "swing_ball", "turntable", "pusher")

DECK_TOP_M = 0.03
DECK_HALF_WIDTH_M = 0.22
START_RUNUP_M = 0.35
FINISH_RUNOUT_M = 0.3
DECK_RGBA = "0.95 0.8 0.25 1"
WATER_RGBA = "0.15 0.45 0.85 1"


@dataclass
class Segment:
    type: SegmentType
    length: float
    #: Step rise, ramp rise/run, rubble height, friction, softness, beam
    #: half-width, sweeper/turntable rad/s, or swing amplitude in metres.
    size: float = 0.0
    #: Steps: steps up (then down). Swing ball: balls. Bouncy: pads.
    count: int = 0
    #: Swing ball: cycles per second. Others: phase offset in radians.
    rate: float = 0.0


@dataclass
class Course:
    name: str
    difficulty: int
    seed: int
    segments: list[Segment] = field(default_factory=list)
    time_limit_s: float = 60.0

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
        return asdict(self) | {"finish_x": round(self.finish_x, 4)}

    @staticmethod
    def from_dict(data: dict) -> "Course":
        return Course(
            name=data["name"],
            difficulty=data["difficulty"],
            seed=data["seed"],
            segments=[Segment(**s) for s in data["segments"]],
            time_limit_s=data.get("time_limit_s", 60.0),
        )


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
        return Segment("slick", 0.5, size=round(max(0.5 - 0.12 * d, 0.08), 3))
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


def _box(name: str, pos, size, rgba: str = DECK_RGBA, extra: str = "") -> str:
    return (
        f'<geom name="{name}" type="box" pos="{pos[0]:.4f} {pos[1]:.4f} {pos[2]:.4f}" '
        f'size="{size[0]:.4f} {size[1]:.4f} {size[2]:.4f}" rgba="{rgba}" '
        f'{"" if "contype" in extra else _COLLIDES}{extra}/>'
    )


def _deck(name: str, x0: float, length: float, half_width: float = DECK_HALF_WIDTH_M,
          extra: str = "", rgba: str = DECK_RGBA) -> str:
    return _box(name, (x0 + length / 2, 0, DECK_TOP_M / 2),
                (length / 2, half_width, DECK_TOP_M / 2), rgba, extra)


def course_xml(course: Course) -> tuple[list[str], list[str]]:
    """Static geoms and mocap bodies for the course."""
    geoms: list[str] = [_deck("deck_start", -0.2, START_RUNUP_M + 0.2)]
    bodies: list[str] = []
    rng = random.Random(course.seed)
    for i, (seg, x) in enumerate(zip(course.segments, course.segment_starts())):
        p = f"s{i}"
        if seg.type not in ("beam", "turntable"):
            extra = ""
            rgba = DECK_RGBA
            if seg.type == "slick":
                extra = f'friction="{seg.size} 0.005 0.0001"'
                rgba = "0.6 0.9 1 1"
            geoms.append(_deck(f"{p}_deck", x, seg.length, extra=extra, rgba=rgba))
        if seg.type == "steps":
            depth = seg.length / (2 * seg.count + 1)
            for k in range(seg.count):
                h = seg.size * (k + 1)
                half_len = seg.length / 2 - depth * (k + 0.5)
                geoms.append(_box(f"{p}_step{k}", (x + seg.length / 2, 0, DECK_TOP_M + h / 2),
                                  (half_len, DECK_HALF_WIDTH_M, h / 2), "0.85 0.35 0.3 1"))
        elif seg.type == "ramp":
            run = seg.length / 3
            angle = math.atan(seg.size)
            top = run * seg.size
            slab = 0.01
            half = run / (2 * math.cos(angle))
            for side, cx, sign in (("up", x + run / 2, -1), ("down", x + 2.5 * run, 1)):
                geoms.append(_box(
                    f"{p}_{side}", (cx, 0, DECK_TOP_M + top / 2 - slab / 2),
                    (half, DECK_HALF_WIDTH_M, slab / 2), "0.85 0.35 0.3 1",
                    f'euler="0 {sign * angle:.5f} 0"'))
            geoms.append(_box(f"{p}_top", (x + 1.5 * run, 0, DECK_TOP_M + top / 2),
                              (run / 2, DECK_HALF_WIDTH_M, top / 2), "0.85 0.35 0.3 1"))
        elif seg.type == "rubble":
            cell = 0.05
            for a in range(int(seg.length / cell)):
                for b in range(int(2 * DECK_HALF_WIDTH_M / cell)):
                    h = rng.uniform(0.2, 1.0) * seg.size
                    geoms.append(_box(
                        f"{p}_r{a}_{b}",
                        (x + cell * (a + 0.5), -DECK_HALF_WIDTH_M + cell * (b + 0.5),
                         DECK_TOP_M + h / 2),
                        (cell / 2, cell / 2, h / 2), "0.55 0.5 0.45 1"))
        elif seg.type == "bouncy":
            pad = seg.length / seg.count
            for k in range(seg.count):
                geoms.append(_box(
                    f"{p}_pad{k}", (x + pad * (k + 0.5), 0, DECK_TOP_M + 0.006),
                    (pad / 2 - 0.01, DECK_HALF_WIDTH_M, 0.006), "1 0.4 0.7 1",
                    f'solref="{seg.size:.3f} 0.15" solimp="0.5 0.9 0.02"'))
        elif seg.type == "beam":
            geoms.append(_deck(f"{p}_beam", x, seg.length, half_width=seg.size,
                               rgba="0.75 0.55 0.35 1"))
        elif seg.type == "turntable":
            r = seg.length / 2
            geoms.append(_deck(f"{p}_rim", x, seg.length, half_width=DECK_HALF_WIDTH_M,
                               rgba=DECK_RGBA, extra='contype="0" conaffinity="0" group="3"'))
            bodies.append(
                # A real spinning body, not a mocap one: mocap bodies have no velocity, so
                # friction would not carry the duck round. MovingObstacles drives the hinge.
                f'<body name="{p}_turntable" pos="{x + r:.4f} 0 {DECK_TOP_M / 2:.4f}">'
                f'<joint name="{p}_turntable_spin" type="hinge" axis="0 0 1" armature="100"/>'
                f'<geom type="cylinder" size="{r:.4f} {DECK_TOP_M / 2:.4f}" rgba="0.3 0.8 0.4 1" '
                f'friction="1.2 0.005 0.0001" contype="1" conaffinity="1"/>'
                f'<geom type="box" pos="{r * 0.6:.4f} 0 {DECK_TOP_M / 2 + 0.001:.4f}" '
                f'size="0.03 0.01 0.001" rgba="1 1 1 1" contype="0" conaffinity="0"/></body>')
        elif seg.type == "sweeper":
            arm = sweeper_arm_length()
            bodies.append(
                f'<body name="{p}_sweeper" mocap="true" pos="{x + seg.length / 2:.4f} 0 0">'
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
                    f'<body name="{p}_ball{k}" mocap="true" pos="{bx:.4f} 0 {DECK_TOP_M + 0.13:.4f}">'
                    f'<geom type="sphere" size="0.07" rgba="0.9 0.15 0.15 1" contype="1" conaffinity="1"/>'
                    f'</body>')
    for i, (seg, x) in enumerate(zip(course.segments, course.segment_starts())):
        if seg.type != "pusher":
            continue
        for k in range(seg.count):
            side = 1 if k % 2 == 0 else -1
            px = x + seg.length * (k + 1) / (seg.count + 1)
            bodies.append(
                f'<body name="s{i}_paddle{k}" mocap="true" '
                f'pos="{px:.4f} {side * (DECK_HALF_WIDTH_M + 0.03):.4f} {DECK_TOP_M + 0.07:.4f}">'
                f'<geom type="box" size="0.05 0.02 0.07" rgba="0.15 0.35 0.95 1" '
                f'contype="1" conaffinity="1"/></body>')
    geoms.append(_deck("deck_finish", course.finish_x, FINISH_RUNOUT_M))
    geoms.append(_box("finish_line", (course.finish_x, 0, DECK_TOP_M + 0.0005),
                      (0.008, DECK_HALF_WIDTH_M, 0.0005), "1 1 1 1",
                      'contype="0" conaffinity="0"'))
    return geoms, bodies


def build_scene_xml(course: Course, robot_xml: Path, out_path: Path) -> Path:
    """Write a scene with Pollen's robot, the deck, the water and the obstacles."""
    geoms, bodies = course_xml(course)
    water_x = course.deck_length / 2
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
        <geom name="water" size="{water_x + 1:.2f} 1.5 0.01" pos="{water_x:.3f} 0 -0.01" type="box"
            rgba="{WATER_RGBA}" contype="0" conaffinity="0" />
        {chr(10).join("        " + g for g in geoms)}
        {chr(10).join("        " + b for b in bodies)}
    </worldbody>
</mujoco>
""")
    return out_path


class MovingObstacles:
    """Moves the course's mocap bodies, and spins its turntables, to their pose at time ``t``."""

    def __init__(self, course: Course, model: mujoco.MjModel):
        self.parts: list[tuple[str, Segment, int, int, np.ndarray]] = []
        #: (segment, qpos address, dof address) of each turntable's hinge.
        self.spinners: list[tuple[Segment, int, int]] = []
        for i, seg in enumerate(course.segments):
            if seg.type not in MOVING_TYPES:
                continue
            k = 0
            while True:
                suffix = {"sweeper": "sweeper", "turntable": "turntable",
                          "pusher": f"paddle{k}"}.get(seg.type, f"ball{k}")
                body = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, f"s{i}_{suffix}")
                if body < 0:
                    break
                if seg.type == "turntable":
                    joint = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_JOINT, f"s{i}_turntable_spin")
                    self.spinners.append((seg, int(model.jnt_qposadr[joint]), int(model.jnt_dofadr[joint])))
                    break
                mocap = int(model.body_mocapid[body])
                self.parts.append((seg.type, seg, k, mocap, model.body_pos[body].copy()))
                if seg.type not in ("swing_ball", "pusher"):
                    break
                k += 1

    def update(self, data: mujoco.MjData, t: float) -> None:
        for seg, qpos, dof in self.spinners:
            data.qpos[qpos] = seg.size * t + seg.rate
            data.qvel[dof] = seg.size
        for kind, seg, k, mocap, home in self.parts:
            if kind == "sweeper":
                angle = seg.size * t + seg.rate
                data.mocap_quat[mocap] = [math.cos(angle / 2), 0, 0, math.sin(angle / 2)]
            elif kind == "pusher":
                # Punch in over the first 15% of each cycle, pull back over the rest.
                cycle = (seg.rate * t + k * 0.37) % 1.0
                reach = seg.size * (cycle / 0.15 if cycle < 0.15 else (1 - cycle) / 0.85)
                side = 1 if home[1] > 0 else -1
                data.mocap_pos[mocap] = [home[0], home[1] - side * reach, home[2]]
            else:
                phase = k * math.pi * 0.7
                y = seg.size * math.sin(2 * math.pi * seg.rate * t + phase)
                data.mocap_pos[mocap] = [home[0], y, home[2]]
