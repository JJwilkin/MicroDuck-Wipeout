"""Jump skills: hand the duck from walking to a jump policy and measure the jump.

A jump skill is any ONNX policy Pollen's runtime can drive: the published 61-D /
14-action layout of the velstand walk, or the newer 65-D / 15-action mouth layout
that policies trained on the current microduck_rl export. Each policy gets its own
observation builder on the shared simulation, so they can swap mid-walk. ``jump_take`` walks the
duck, switches to the skill, switches back once it has landed, and reports how
high the lowest part of the duck got while nothing touched the floor.
"""

from __future__ import annotations

import contextlib
import io
from dataclasses import asdict, dataclass
from pathlib import Path

import mujoco
import numpy as np

from duck_rl.sim import BACKLASH_SCENE, CONTROL_HZ, POLLEN_RL_DIR, DuckSim, runtime

#: Trunk height when standing still on velstand, measured in DuckSim.
STAND_Z_M = 0.116
#: Low sweeper arm in the splash course: capsule axis 40 mm up, radius 12 mm.
SWEEPER_LOW_ARM_TOP_M = 0.052


@dataclass
class JumpTake:
    seed: int
    walk_speed: float
    #: Highest the lowest point of any colliding robot part got during a flight.
    clearance_mm: float
    #: Highest trunk point above standing height.
    trunk_rise_mm: float
    longest_flight_ms: int
    flights: int
    #: Forward distance covered while airborne, summed over flights.
    air_travel_mm: float
    fell: bool
    #: Still upright and walking at the end of the take.
    recovered: bool

    def clears(self, bar_top_m: float = SWEEPER_LOW_ARM_TOP_M) -> bool:
        return self.clearance_mm / 1000 > bar_top_m and not self.fell


def lowest_point(model: mujoco.MjModel, data: mujoco.MjData, geoms: list[int]) -> float:
    """World height of the lowest vertex of the given geoms (meshes exactly)."""
    low = np.inf
    for g in geoms:
        rotation = data.geom_xmat[g].reshape(3, 3)
        if model.geom_type[g] == mujoco.mjtGeom.mjGEOM_MESH:
            mesh = model.geom_dataid[g]
            start, count = model.mesh_vertadr[mesh], model.mesh_vertnum[mesh]
            vertices = model.mesh_vert[start : start + count] @ rotation.T
            low = min(low, data.geom_xpos[g][2] + vertices[:, 2].min())
        else:
            low = min(low, data.geom_xpos[g][2] - model.geom_rbound[g])
    return float(low)


def attach_policy(sim: DuckSim, onnx: Path):
    """A second policy driving the same simulated duck, with its own observation layout.

    Shares the servo models and command delay with ``sim.policy`` and reads joints
    through the backlash the same way. Swap it in by assigning ``sim.policy``.
    """
    walk = sim.policy
    with contextlib.redirect_stdout(io.StringIO()):
        policy = runtime().PolicyInference(
            sim.model,
            sim.data,
            bam_ctrl=sim.bam_ctrl,
            walking_onnx_path=str(onnx),
            new_cmd_obs=True,
            use_projected_gravity=True,
        )
    policy.bam_delay = walk.bam_delay
    sim.policy = policy
    sim._read_joints_through_backlash()
    sim.policy = walk
    return policy


def hand_over(sim: DuckSim, policy) -> None:
    """Make ``policy`` drive from the next step, starting from its own neutral history."""
    if policy is sim.policy:
        return
    policy.last_action = np.zeros_like(policy.last_action)
    sim.policy = policy


def jump_take(
    skill_onnx: Path,
    seed: int = 0,
    walk_speed: float = 0.3,
    walk_s: float = 1.5,
    max_skill_s: float = 2.0,
    jumps: int = 1,
    after_s: float = 2.0,
) -> JumpTake:
    """Walk, jump ``jumps`` times with the skill, hand back to walking, measure."""
    sim = DuckSim(seed=seed)
    walk = sim.policy
    skill = attach_policy(sim, skill_onnx)
    model, data = sim.model, sim.data
    floor = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_GEOM, "floor")
    robot_geoms = [
        g
        for g in range(model.ngeom)
        if model.geom_bodyid[g] > 0 and (model.geom_contype[g] or model.geom_conaffinity[g])
    ]

    mode, mode_started = "walk", 0.0
    clearance = trunk_peak = air_travel = 0.0
    flights = flight_ms = longest = 0
    takeoff_x = None
    fell = False
    total_s = walk_s + max_skill_s + after_s
    for k in range(int(total_s * CONTROL_HZ)):
        t = k / CONTROL_HZ
        if mode == "walk" and t >= walk_s:
            mode, mode_started = "skill", t
        elif mode == "skill" and (flights >= jumps or t - mode_started >= max_skill_s):
            if flight_ms == 0:
                mode, mode_started = "walk_after", t
        hand_over(sim, skill if mode == "skill" else walk)
        sim.set_command(0.0 if mode == "skill" else walk_speed, 0.0, 0.0)
        sim.step()

        x, z = data.qpos[sim.qpos_adr], data.qpos[sim.qpos_adr + 2]
        trunk_peak = max(trunk_peak, z)
        airborne = not any(floor in (c.geom1, c.geom2) for c in data.contact[: data.ncon])
        if airborne:
            takeoff_x = x if takeoff_x is None else takeoff_x
            flight_ms += 1000 // CONTROL_HZ
            clearance = max(clearance, lowest_point(model, data, robot_geoms))
        elif flight_ms:
            if flight_ms >= 60:
                flights += 1
                air_travel += x - takeoff_x
            longest = max(longest, flight_ms)
            flight_ms, takeoff_x = 0, None
        if sim.fallen():
            fell = True
            break

    upright = data.xmat[1][8] > 0.9
    return JumpTake(
        seed=seed,
        walk_speed=walk_speed,
        clearance_mm=round(clearance * 1000, 1),
        trunk_rise_mm=round((trunk_peak - STAND_Z_M) * 1000, 1),
        longest_flight_ms=longest,
        flights=flights,
        air_travel_mm=round(air_travel * 1000, 1),
        fell=fell,
        recovered=bool(not fell and upright and mode == "walk_after"),
    )


#: The hurdle task's bar: as tall as the low sweeper arm's axis, as thick as the arm.
BAR_HEIGHT_M = 0.04
BAR_THICKNESS_M = 0.024
#: Toes sit about this far ahead of the trunk origin when standing.
TOE_AHEAD_OF_TRUNK_M = 0.034
FEET_AND_SHINS = ("leg_left", "ankle_left", "leg_right", "ankle_right")


@dataclass
class HurdleTake:
    seed: int
    walk_speed: float
    trigger_gap_m: float
    #: Every foot and shin got past the bar's far edge.
    crossed: bool
    touched_bar: bool
    fell: bool
    recovered: bool

    @property
    def clean(self) -> bool:
        return self.crossed and not self.touched_bar and not self.fell


def hurdle_scene(bar_x: float, height: float = BAR_HEIGHT_M) -> Path:
    """Pollen's backlash scene with a bar across the path at ``bar_x`` (its near edge)."""
    scene_dir = (POLLEN_RL_DIR / BACKLASH_SCENE).parent
    out = scene_dir / f"_hurdle_{bar_x:.3f}_{height:.3f}.xml"
    out.write_text(
        f'''<mujoco model="hurdle">
  <include file="{Path(BACKLASH_SCENE).name}"/>
  <worldbody>
    <body name="bar" pos="{bar_x + BAR_THICKNESS_M / 2:.4f} 0 {height / 2:.4f}">
      <geom name="bar_geom" type="box" size="{BAR_THICKNESS_M / 2} 0.5 {height / 2:.4f}"
            rgba="0.95 0.2 0.15 1"/>
    </body>
  </worldbody>
</mujoco>
'''
    )
    return out


def hurdle_take(
    skill_onnx: Path,
    seed: int = 0,
    walk_speed: float = 0.3,
    bar_x: float = 0.6,
    trigger_gap_m: float = 0.12,
    max_skill_s: float = 2.0,
    after_s: float = 2.0,
) -> HurdleTake:
    """Walk at a bar, hand over to the skill ``trigger_gap_m`` before it, walk on once past."""
    sim = DuckSim(scene_xml=str(hurdle_scene(bar_x)), seed=seed)
    walk = sim.policy
    skill = attach_policy(sim, skill_onnx)
    model, data = sim.model, sim.data
    bar = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_GEOM, "bar_geom")
    floor = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_GEOM, "floor")
    bodies = [mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, n) for n in FEET_AND_SHINS]

    mode, started = "walk", 0.0
    touched = crossed = fell = False
    for k in range(int((bar_x / 0.1 + max_skill_s + after_s) * CONTROL_HZ)):
        t = k / CONTROL_HZ
        toe_x = data.qpos[sim.qpos_adr] + TOE_AHEAD_OF_TRUNK_M
        rearmost = min(data.xpos[b][0] for b in bodies) - bar_x
        crossed = crossed or rearmost > BAR_THICKNESS_M
        if mode == "walk" and bar_x - toe_x <= trigger_gap_m:
            mode, started = "skill", t
        elif mode == "skill":
            on_floor = any(floor in (c.geom1, c.geom2) for c in data.contact[: data.ncon])
            if (crossed and on_floor) or t - started >= max_skill_s:
                mode, started = "walk_after", t
        elif mode == "walk_after" and t - started >= after_s:
            break
        hand_over(sim, skill if mode == "skill" else walk)
        sim.set_command(0.0 if mode == "skill" else walk_speed, 0.0, 0.0)
        sim.step()
        touched = touched or any(bar in (c.geom1, c.geom2) for c in data.contact[: data.ncon])
        if sim.fallen():
            fell = True
            break

    upright = data.xmat[1][8] > 0.9
    return HurdleTake(
        seed=seed,
        walk_speed=walk_speed,
        trigger_gap_m=trigger_gap_m,
        crossed=bool(crossed),
        touched_bar=bool(touched),
        fell=fell,
        recovered=bool(not fell and upright and mode == "walk_after"),
    )


def summarize(takes: list[JumpTake], bar_top_m: float = SWEEPER_LOW_ARM_TOP_M) -> dict:
    """Headline numbers for a set of takes, as a test run would report them."""
    # A tumble also leaves the floor: a take that fell scores no clearance.
    clearances = [0.0 if t.fell else t.clearance_mm for t in takes]
    return {
        "takes": len(takes),
        "median_clearance_mm": float(np.median(clearances)),
        "best_clearance_mm": float(max(clearances)),
        "clears_sweeper": sum(t.clears(bar_top_m) for t in takes),
        "recovered": sum(t.recovered for t in takes),
        "fell": sum(t.fell for t in takes),
        "rows": [asdict(t) for t in takes],
    }
