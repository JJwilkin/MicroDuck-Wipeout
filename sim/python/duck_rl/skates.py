"""Skates for the Microduck: blades the duck can lower to glide and raise to walk.

Each foot carries a blade holder on a 15 mm slide joint. In the holder, three thin wheels
(12 mm radius) sit in a line along the foot on free hinges. Each is a sphere on its
hinge, so it touches the course at one point and rolls only along the foot. Rolling lets the blade glide
forward; the wheels' sideways grip lets the edge bite, so the duck can push off sideways and
hold a line across a slope. Nothing is scripted: gliding and edging come from MuJoCo
contacts between the wheels and the course.

The holder is held up or down by a latch: the slide joint's stops close on the raised or the
lowered position (``Blades.set``), and MuJoCo's limit constraint carries the duck's weight.
It is not a servo, so the duck's 14 actuators, its BAM motor model and every existing policy
are unchanged.

The wheels touch the course only through explicit contact pairs written by
``skate_pairs``, one per wheel and course geom, so each surface sets its own blade grip and
rolling drag: long glides on ice, a little on packed snow, almost none on the deck.
"""

from __future__ import annotations

import re
from pathlib import Path

import mujoco

#: Holder travel: blades fully down put the wheels 12 mm below the sole.
TRAVEL_M = 0.015
WHEEL_RADIUS_M = 0.012
#: Wheel centres along the foot, in the sole frame (x forward from the foot site).
WHEEL_X_M = (-0.012, 0.008, 0.028)
#: Raised, the wheels' lowest point is this far above the sole.
RAISED_CLEARANCE_M = 0.003
#: Stiffness of the stops that hold the holder (MuJoCo solref time constant, damping ratio).
LATCH_SOLREF = "0.01 1"
SIDES = {"left": "l", "right": "r"}


def _holder(side: str, site_pos: str, site_quat: str) -> str:
    s = SIDES[side]
    z = WHEEL_RADIUS_M + RAISED_CLEARANCE_M
    wheels = "".join(
        f'<body name="skate_{s}_w{k}" pos="{x} 0 {z}">'
        # frictionloss="0": the wheels inherit Pollen's joint defaults, whose 0.1 N m of dry
        # friction would hold them still, so the blade would slide instead of rolling.
        f'<joint name="skate_{s}_w{k}_spin" type="hinge" axis="0 1 0" limited="false" damping="2e-6" armature="1e-6" frictionloss="0"/>'
        # A sphere on a hinge rolls like a thin wheel and touches at a single point; a cylinder
        # lying on a box gets several contacts across its width, which jam the rolling.
        f'<geom name="skate_{s}_w{k}_geom" type="sphere" size="{WHEEL_RADIUS_M}" '
        f'mass="0.004" contype="0" conaffinity="0" group="3"/></body>'
        for k, x in enumerate(WHEEL_X_M)
    )
    return (
        f'<body name="skate_{s}" pos="{site_pos}" quat="{site_quat}">'
        f'<joint name="skate_{s}_slide" type="slide" axis="0 0 -1" limited="true" range="0 {TRAVEL_M}" '
        f'solreflimit="{LATCH_SOLREF}" damping="1"/>'
        # The holder: a steel strip along the blade, drawn only.
        f'<geom name="skate_{s}_holder" type="box" pos="0.008 0 {z}" size="0.026 0.0015 0.006" '
        f'mass="0.008" rgba="0.75 0.78 0.82 1" contype="0" conaffinity="0"/>'
        f"{wheels}</body>"
    )


def skates_robot_xml(robot_dir: Path, base: str, out_name: str) -> str:
    """Write a copy of Pollen's robot ``base`` with skates on both feet; return its name."""
    text = (robot_dir / base).read_text()
    for side in SIDES:
        match = re.search(
            rf'<site group="3" name="{side}_foot" pos="([^"]+)" quat="([^"]+)"/>', text
        )
        if match is None:
            raise ValueError(f"{base} has no {side}_foot site to mount a skate on")
        text = text.replace(match.group(0), match.group(0) + _holder(side, *match.groups()), 1)
    (robot_dir / out_name).write_text(text)
    return out_name


def wheel_geoms() -> list[str]:
    return [f"skate_{s}_w{k}_geom" for s in SIDES.values() for k in range(len(WHEEL_X_M))]


def _blade_contact(friction: float) -> tuple[float, float]:
    """Blade grip (sliding friction) and rolling drag on a surface of this friction."""
    if friction < 0.3:  # ice
        return 0.8, 0.0001
    if friction < 0.7:  # packed snow
        return 0.6, 0.002
    return 0.8, 0.01  # deck and rock: the wheels barely roll


def skate_pairs(course_geoms: list[str]) -> str:
    """Contact pairs between every wheel and every colliding course geom, as XML."""
    pairs = []
    for geom in course_geoms:
        name = re.search(r'name="([^"]+)"', geom)
        if name is None or 'contype="0"' in geom:
            continue
        friction = re.search(r'friction="([\d.]+)', geom)
        grip, drag = _blade_contact(float(friction.group(1)) if friction else 1.0)
        soft = re.search(r'(solref="[^"]+" solimp="[^"]+")', geom)
        for wheel in wheel_geoms():
            pairs.append(
                f'<pair geom1="{wheel}" geom2="{name.group(1)}" condim="6" '
                f'friction="{grip} {grip} 0.005 {drag} {drag}"{" " + soft.group(1) if soft else ""}/>'
            )
    return "<contact>" + "".join(pairs) + "</contact>"


class Blades:
    """Raises and lowers a duck's skate blades by closing the holders' stops on one end."""

    def __init__(self, model: mujoco.MjModel):
        self.model = model
        self.joints = [
            mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_JOINT, f"skate_{s}_slide")
            for s in SIDES.values()
        ]
        if min(self.joints) < 0:
            raise ValueError("this model has no skates")
        self.set(False)

    def set(self, down: bool) -> None:
        self.down = down
        for joint in self.joints:
            self.model.jnt_range[joint] = (TRAVEL_M, TRAVEL_M) if down else (0.0, 0.0)

    def extension(self, data: mujoco.MjData) -> float:
        """How far the blades are down, 0 (raised) to 1 (down), averaged over both feet."""
        return sum(data.qpos[self.model.jnt_qposadr[j]] for j in self.joints) / (
            len(self.joints) * TRAVEL_M
        )
