"""Score skills on the test gaps, in the game's simulator: what share of each width they cross.

    python training/roll_bench.py roll=roulade.onnx leap=sim/python/policies/leap-hill.onnx [--out r.jsonl]

Each skill takes every test gap once. The duck arrives as the row says, the skill takes over at
the row's distance from the edge, and it has crossed when it stands on the far deck, both feet past
the gap, for HOLD_S. A leap hands back to the walker once it lands, as in a race. ``walk`` needs no
file: the trail walker just keeps going. A duck that neither crosses nor drops is ``stuck``.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
from multiprocessing import Pool
from pathlib import Path

import mujoco
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "sim/python"))

from duck_rl.course import DECK_TOP_M, Course, Segment  # noqa: E402
from duck_rl.entry import LEAP_COMMAND, MAX_JUMP_S  # noqa: E402
from duck_rl.replay import MIN_JUMP_FLIGHT_S, attach_policy, hand_over, make_sim  # noqa: E402
from duck_rl.skills import STOCK  # noqa: E402

from gap_set import GAP_SET  # noqa: E402

RUN_UP_M = 0.6
HILL = Segment("slope", 0.48, size=0.21)
WALK_SPEED = 0.35
WALK_START_M = 0.35
#: A standing duck settles this long before the skill takes over.
SETTLE_S = 0.4
ARRIVE_S = 8.0
SKILL_S = 6.0
HOLD_S = 0.5
STAND_CLEARANCE_M = 0.09
UPRIGHT_COS = 0.9
FEET = ("left_foot_collision", "right_foot_collision")
COMMANDS = {"leap": LEAP_COMMAND, "walk": (WALK_SPEED, 0.0, 0.0)}


def gap_course(row: dict) -> Course:
    """The test course of a gap: up a hill, a run-up, the gap and the far deck."""
    course = Course(row["id"], 1, 0, [
        HILL, Segment("flat", RUN_UP_M), Segment("gap", row["gap_m"], size=row["step_m"]),
        Segment("flat", max(row["far_deck_m"] - 0.3, 0.01))])
    course.time_limit_s = 60.0
    return course


class GapTry:
    """One duck, one gap, one skill."""

    def __init__(self, row: dict, skill: str, onnx: str | None, seed: int = 0):
        self.row, self.skill = row, skill
        course = gap_course(row)
        self.sim = make_sim(course, seed)
        self.edge = course.segment_starts()[2]
        self.near_top = DECK_TOP_M + HILL.size * HILL.length
        self.far_top = self.near_top + row["step_m"]
        self.walker = self.sim.policy
        self.trail = attach_policy(self.sim, STOCK["trail"])
        self.policy = self.trail if skill == "walk" else attach_policy(self.sim, Path(onnx))
        model = self.sim.model
        self.feet = [mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_GEOM, name) for name in FEET]
        self.robot = model.body_rootid[mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, "trunk_base")]
        self.airborne_s = 0.0
        self.rotation = 0.0
        joint = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_JOINT, "trunk_base_freejoint")
        self.pitch_rate_adr = int(model.jnt_dofadr[joint]) + 4
        self.frames: list[np.ndarray] = []

    def foot_span(self) -> tuple[float, float]:
        """Rearmost and foremost x of the feet."""
        model, data = self.sim.model, self.sim.data
        low, high = math.inf, -math.inf
        for geom in self.feet:
            axis = data.geom_xmat[geom].reshape(3, 3)[0]
            centre = data.geom_xpos[geom][0] + axis @ model.geom_aabb[geom][:3]
            half = np.abs(axis) @ model.geom_aabb[geom][3:]
            low, high = min(low, centre - half), max(high, centre + half)
        return low, high

    def standing_across(self) -> bool:
        data = self.sim.data
        w, x, y, z = data.qpos[self.sim.qpos_adr + 3:self.sim.qpos_adr + 7]
        return (data.qpos[self.sim.qpos_adr + 2] > self.far_top + STAND_CLEARANCE_M
                and 1 - 2 * (x * x + y * y) > UPRIGHT_COS
                and self.foot_span()[0] > self.edge + self.row["gap_m"])

    def step(self, policy, command: tuple[float, float, float]) -> None:
        self.sim.set_command(*command)
        hand_over(self.sim, policy)
        self.sim.step()
        self.frames.append(self.sim.data.qpos.copy())

    def arrive(self) -> bool:
        """Put the duck in the row's starting state on the near deck."""
        sim, row = self.sim, self.row
        heading = math.radians(row["heading_deg"])
        data, adr = sim.data, sim.qpos_adr
        data.qpos[adr + 2] = self.near_top + 0.125
        data.qpos[adr + 3:adr + 7] = [math.cos(heading / 2), 0, 0, math.sin(heading / 2)]
        mujoco.mj_forward(sim.model, data)
        back = WALK_START_M if row["approach"] == "walk" else 0.0
        data.qpos[adr] += self.edge - row["toe_m"] - back - self.foot_span()[1]
        data.qpos[adr + 1] = -back * math.tan(heading)
        mujoco.mj_forward(sim.model, data)
        if not back:
            for _ in range(int(SETTLE_S * 50)):
                self.step(self.walker, (0.0, 0.0, 0.0))
            return True
        while self.foot_span()[1] < self.edge - row["toe_m"]:
            if sim.t > ARRIVE_S:
                return False
            turn = float(np.clip(1.5 * (heading - sim.pose().yaw), -1.0, 1.0))
            self.step(self.trail, (WALK_SPEED, 0.0, turn))
        return True

    def just_landed(self) -> bool:
        """Whether this step ended a flight long enough to be a jump."""
        model, data = self.sim.model, self.sim.data
        bodies = model.body_rootid[model.geom_bodyid[data.contact.geom[:data.ncon]]]
        if not np.any((bodies == self.robot).sum(axis=1) == 1):
            self.airborne_s += 1 / 50
            return False
        flight, self.airborne_s = self.airborne_s, 0.0
        return flight >= MIN_JUMP_FLIGHT_S

    def run(self) -> dict:
        result = {"id": self.row["id"], "gap_m": self.row["gap_m"], "skill": self.skill}
        if not self.arrive():
            return result | {"outcome": "never arrived"}
        start, held, leaping = self.sim.t, 0, self.skill == "leap"
        outcome = "stuck"
        for _ in range(int(SKILL_S * 50)):
            if self.skill == "leap" and not leaping:
                self.step(self.walker, (0.0, 0.0, 0.0))
            else:
                self.step(self.policy, COMMANDS.get(self.skill, (0.0, 0.0, 0.0)))
            leaping = leaping and not self.just_landed() and self.sim.t - start < MAX_JUMP_S
            self.rotation += float(self.sim.data.qvel[self.pitch_rate_adr]) / 50
            if self.sim.pose().z < min(self.near_top, self.far_top):
                outcome = "splash"
                break
            held = held + 1 if self.standing_across() else 0
            if held >= HOLD_S * 50:
                outcome = "crossed"
                break
        return result | {"outcome": outcome, "seconds": round(self.sim.t - start, 2),
                         "rotation_deg": round(math.degrees(self.rotation))}


def attempt(job: tuple[dict, str, str | None]) -> dict:
    return GapTry(*job).run()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("skills", nargs="+", help="name=file.onnx, or walk")
    parser.add_argument("--split", default="test", choices=("test", "train"))
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    rows = json.loads(GAP_SET.read_text())[args.split]
    results = []
    with Pool(os.cpu_count()) as pool:
        for entry in args.skills:
            name, _, onnx = entry.partition("=")
            tries = pool.map(attempt, [(row, name, onnx or None) for row in rows], chunksize=4)
            results += tries
            crossed = sum(r["outcome"] == "crossed" for r in tries)
            print(f"{name}: {crossed}/{len(tries)} crossed")
            for width in sorted({r["gap_m"] for r in tries}):
                outcomes = [r["outcome"] for r in tries if r["gap_m"] == width]
                counts = ", ".join(f"{outcomes.count(o)} {o}" for o in sorted(set(outcomes)))
                print(f"  {width * 100:4.1f} cm  {counts}")
    if args.out:
        args.out.write_text("".join(json.dumps(r) + "\n" for r in results))


if __name__ == "__main__":
    main()
