"""Microduck level: a walking skill trained on the game's own courses.

The terrain is built from CourseSpec files with the same geometry code the races use
(`duck_rl.course.course_xml`), so a slope, an ice chute or a staircase here has the size,
friction and walls it has in the game. Each course is one column of terrain patches. Down
a column the course gets harder, from 30% of its heights, grades and slipperiness in the
first row to the real thing in the last. A duck moves to the next row when it reaches the
finish line and back when it covers less than half the course.

The duck is asked to do what a pilot asks of the walking skill in a race: go forward at a
set speed and steer back to the centre line. The policy stays blind, with the same inputs
and outputs as Pollen's velstand walker, so its ONNX drops in as the game's `trail` skill
and a warm start from any walking checkpoint loads unchanged.

Not simulated here yet: sweepers, swing balls, paddles and turntables. Their segments are
plain deck in training, so this trains the walking, not the dodging. Gaps are real: the
walker cannot cross a wide one, and a course with one is only trained up to its edge.

Built on Pollen's velstand task with rough-terrain settings. Episodes end in the water
(off the side, into a gap) and at the finish line.
"""

from __future__ import annotations

import json
import math
import sys
import xml.etree.ElementTree as ET
from copy import deepcopy
from dataclasses import dataclass, field
from pathlib import Path

import mujoco
import numpy as np
import torch
from mjlab.envs import ManagerBasedRlEnv, ManagerBasedRlEnvCfg
from mjlab.managers import CurriculumTermCfg, EventTermCfg, RewardTermCfg, TerminationTermCfg
from mjlab.rl import RslRlOnPolicyRunnerCfg
from mjlab.terrains.terrain_generator import (
    SubTerrainCfg,
    TerrainGeneratorCfg,
    TerrainGeometry,
    TerrainOutput,
)

from mjlab_microduck.tasks.microduck_velstand_env_cfg import (
    MicroduckVelStandRlCfg,
    make_microduck_velstand_env_cfg,
)

HERE = Path(__file__).resolve().parent
# The launch script copies MicroDuck Wipeout's course code and the chosen courses beside this file.
sys.path.insert(0, str(HERE / "duck_level"))
from duck_rl.course import DECK_HALF_WIDTH_M, DECK_TOP_M, FINISH_RUNOUT_M, Course, course_xml  # noqa: E402

COURSES: list[dict] = json.loads((HERE / "duck_level" / "courses.json").read_text())

#: Rows per course, easiest first. The last row is the course as raced.
ROWS = 6
#: Share of a course's heights, grades and slipperiness in the first row.
EASIEST = 0.3
#: Deck friction that ice is eased towards in the easy rows.
GRIPPY = 0.6
#: Water around each course (m): ahead of the start, and to each side.
MARGIN_X_M = 0.6
MARGIN_Y_M = 0.5
#: Course x of the spawn point: the middle of the run-up.
SPAWN_X_M = 0.05
#: Forward speed the duck is asked for, drawn per episode (m/s).
SPEED_RANGE = (0.3, 0.7)
#: Steering back to the centre line, as the game's pilots do it.
STEER_Y, STEER_YAW, STEER_MAX = 3.0, 1.5, 1.0
#: Past the edge of the deck by this much is in the water (`scoring.verdict`).
EDGE_SLACK_M = 0.03
TABLE_STEP_M = 0.005
#: Width of the velocity-tracking Gaussian (velstand: sqrt(0.1) m/s), so a slow duck still feels the faster command.
TRACKING_STD = math.sqrt(0.3)
FORWARD_SPEED_WEIGHT = 4.0
PROGRESS_WEIGHT = 2.0
FINISH_BONUS = 20.0
STEP_ACROSS_M = 0.02
STALL_S = 2.5
WATER_COST = 10.0
STOPPED_COST = 20.0
#: Kinds of segment that only move in the game; here they are plain deck.
MOVING = ("sweeper", "swing_ball", "pusher", "turntable")


def eased(course: dict, difficulty: float) -> dict:
    """The course at ``difficulty`` 0 to 1: the same layout, with gentler shapes below 1."""
    share = EASIEST + (1.0 - EASIEST) * difficulty
    out = deepcopy(course)
    segments = []
    for seg in out["segments"]:
        segments.append(seg)
        if seg["type"] == "gap":
            # A blind walker cannot time a jump, so a gap opens with the rows: a step across at
            # first, its full width only on the last row. The far deck starts where the gap ends.
            width = max(STEP_ACROSS_M, seg["length"] * difficulty)
            if width < seg["length"]:
                segments.append({**seg, "type": "flat", "length": seg["length"] - width, "size": 0.0})
                seg["length"] = width
    out["segments"] = segments
    for seg in out["segments"]:
        if seg["type"] in MOVING:
            seg["type"] = "flat"
        elif seg["type"] in ("steps", "ramp", "rubble", "slope"):
            seg["size"] = seg["size"] * share
        elif seg["type"] == "slick":
            seg["size"] = seg["size"] + (1.0 - share) * max(GRIPPY - seg["size"], 0.0)
            seg["rate"] = seg.get("rate", 0.0) * share
        if seg.get("surface"):
            mu = seg["surface"]["friction"]
            seg["surface"] = {**seg["surface"], "friction": mu + (1.0 - share) * max(GRIPPY - mu, 0.0)}
    return out


def _numbers(text: str) -> list[float]:
    return [float(v) for v in text.split()]


@dataclass(kw_only=True)
class CourseTerrainCfg(SubTerrainCfg):
    """One course over water, eased by the row's difficulty."""

    course: dict = field(default_factory=dict)

    def function(self, difficulty: float, spec: mujoco.MjSpec, rng: np.random.Generator) -> TerrainOutput:
        del rng  # A course's rubble is seeded by the course itself.
        body = spec.body("terrain")
        shift = np.array([MARGIN_X_M, self.size[1] / 2, 0.0])
        water = body.add_geom(type=mujoco.mjtGeom.mjGEOM_BOX,
                              size=(self.size[0] / 2, self.size[1] / 2, 0.5),
                              pos=(self.size[0] / 2, self.size[1] / 2, -0.5))
        geometries = [TerrainGeometry(geom=water, color=(0.2, 0.45, 0.75, 1.0))]
        static, _moving = course_xml(Course.from_dict(eased(self.course, difficulty)))
        for xml in static:
            attrs = ET.fromstring(xml).attrib
            if attrs.get("contype") == "0":
                continue  # markings
            geom = body.add_geom(type=mujoco.mjtGeom.mjGEOM_BOX, size=_numbers(attrs["size"]),
                                 pos=np.array(_numbers(attrs["pos"])) + shift)
            if "euler" in attrs:
                quat = np.zeros(4)
                mujoco.mju_euler2Quat(quat, np.array(_numbers(attrs["euler"])), "xyz")
                geom.quat = quat
            if "friction" in attrs:
                geom.friction = _numbers(attrs["friction"])
                geom.priority = int(attrs.get("priority", 0))
            if "solref" in attrs:
                geom.solref = _numbers(attrs["solref"])
                geom.solimp[:3] = _numbers(attrs["solimp"])
            color = tuple(_numbers(attrs["rgba"]))
            geom.rgba[:] = color
            geometries.append(TerrainGeometry(geom=geom, color=color))
        origin = shift + np.array([SPAWN_X_M, 0.0, DECK_TOP_M])
        return TerrainOutput(origin=origin, geometries=geometries)


def _half_width_table(course: dict, length: int) -> list[float]:
    """Walkable half-width at each TABLE_STEP_M of course x from the start deck; 0 over a gap or past the run-out."""
    spans = [(-0.2, 0.35, DECK_HALF_WIDTH_M)]
    x = 0.35
    for seg in course["segments"]:
        width = 0.0 if seg["type"] == "gap" else seg["size"] if seg["type"] == "beam" else DECK_HALF_WIDTH_M
        spans.append((x, x + seg["length"], width))
        x += seg["length"]
    spans.append((x, x + FINISH_RUNOUT_M, DECK_HALF_WIDTH_M))
    table = []
    for i in range(length):
        at = -0.2 + i * TABLE_STEP_M
        table.append(next((w for x0, x1, w in spans if x0 <= at < x1), 0.0))
    return table


def _state(env: ManagerBasedRlEnv) -> dict[str, torch.Tensor]:
    if not hasattr(env, "_level"):
        n, device = env.num_envs, env.device
        longest = max(c["finish_x"] for c in COURSES) + FINISH_RUNOUT_M + 0.2
        cells = int(longest / TABLE_STEP_M) + 1
        env._level = {
            "half_width": torch.tensor([_half_width_table(c, cells) for c in COURSES], device=device),
            "finish_x": torch.tensor([c["finish_x"] for c in COURSES], device=device),
            "speed": torch.full((n,), SPEED_RANGE[0], device=device),
            "best_x": torch.zeros(n, device=device),
            "gain": torch.zeros(n, device=device),
            "finished": torch.zeros(n, dtype=torch.bool, device=device),
            "splashed": torch.zeros(n, dtype=torch.bool, device=device),
            "idle_steps": torch.zeros(n, dtype=torch.long, device=device),
            "last_step": torch.tensor(-1),
        }
    return env._level


def _update(env: ManagerBasedRlEnv) -> dict[str, torch.Tensor]:
    """Once per control step: where each duck is on its course, and the command a pilot would give it."""
    state = _state(env)
    step = int(env.common_step_counter)
    if int(state["last_step"]) == step:
        return state
    robot, terrain = env.scene["robot"], env.scene.terrain
    course = terrain.terrain_types
    local = torch.nan_to_num(robot.data.root_link_pos_w - env.scene.env_origins, nan=0.0)
    x, y, z = local[:, 0] + SPAWN_X_M, local[:, 1], local[:, 2]
    quat = torch.nan_to_num(robot.data.root_link_quat_w, nan=0.0)
    yaw = torch.atan2(2 * (quat[:, 0] * quat[:, 3] + quat[:, 1] * quat[:, 2]),
                      1 - 2 * (quat[:, 2] ** 2 + quat[:, 3] ** 2))

    twist = env.command_manager.get_term("twist").vel_command_b
    twist[:, 0] = state["speed"]
    twist[:, 1] = 0.0
    twist[:, 2] = torch.clamp(-STEER_Y * y - STEER_YAW * yaw, -STEER_MAX, STEER_MAX)

    table = state["half_width"]
    cell = torch.clamp(((x + 0.2) / TABLE_STEP_M).long(), 0, table.shape[1] - 1)
    half_width = table[course, cell]
    # Trunk below the deck top, or beyond the walkable width: in the water.
    state["splashed"] = (z < 0.0) | (y.abs() > half_width + EDGE_SLACK_M)
    finish_x = state["finish_x"][course]
    state["finished"] = (x >= finish_x) & ~state["splashed"]
    ahead = torch.minimum(x, finish_x)
    state["gain"] = torch.clamp(ahead - state["best_x"], min=0.0)
    state["best_x"] = torch.maximum(state["best_x"], ahead)
    state["idle_steps"] = torch.where(state["gain"] > 0.0, 0, state["idle_steps"] + 1)
    state["last_step"] = torch.tensor(step)
    return state


def start_run(env: ManagerBasedRlEnv, env_ids: torch.Tensor) -> None:
    """On reset: a new speed to hold, and the course ahead uncovered again."""
    if env_ids is None or len(env_ids) == 0:
        return
    state = _state(env)
    low, high = SPEED_RANGE
    state["speed"][env_ids] = low + (high - low) * torch.rand(len(env_ids), device=env.device)
    state["best_x"][env_ids] = SPAWN_X_M
    state["gain"][env_ids] = 0.0
    state["idle_steps"][env_ids] = 0


def course_progress(env: ManagerBasedRlEnv) -> torch.Tensor:
    """New course covered this step, as a speed (m/s), capped at the commanded speed."""
    state = _update(env)
    return torch.minimum(state["gain"] / env.step_dt, state["speed"])


def reached_finish(env: ManagerBasedRlEnv) -> torch.Tensor:
    return _update(env)["finished"].float() / env.step_dt


def forward_speed_to_command(env: ManagerBasedRlEnv, command_name: str = "twist") -> torch.Tensor:
    """Body-frame forward speed, clipped to [0, commanded forward speed]."""
    command = env.command_manager.get_command(command_name)[:, 0]
    vx = torch.nan_to_num(env.scene["robot"].data.root_link_lin_vel_b[:, 0], nan=0.0)
    return torch.minimum(torch.clamp(vx, min=0.0), command)


def in_water(env: ManagerBasedRlEnv) -> torch.Tensor:
    return _update(env)["splashed"]


def stalled(env: ManagerBasedRlEnv) -> torch.Tensor:
    """No new ground for ``STALL_S``: standing, sitting and lying all end the attempt."""
    return _update(env)["idle_steps"] * env.step_dt > STALL_S


def ended_early(env: ManagerBasedRlEnv) -> torch.Tensor:
    """What an attempt that did not finish costs, once: the water least, a fall or a stall most."""
    state = _update(env)
    over = env.termination_manager.terminated & ~state["finished"]
    cost = torch.where(state["splashed"], WATER_COST, STOPPED_COST)
    return over.float() * cost / env.step_dt


def at_finish(env: ManagerBasedRlEnv) -> torch.Tensor:
    return _update(env)["finished"]


def course_levels(env: ManagerBasedRlEnv, env_ids: torch.Tensor) -> dict[str, torch.Tensor]:
    """Move a duck that finished to the next row, and one that covered under half the course back a row.

    Runs on reset, before `start_run` clears the finished episodes' progress.
    """
    state, terrain = _state(env), env.scene.terrain
    if isinstance(env_ids, torch.Tensor) and len(env_ids) > 0:
        finish_x = state["finish_x"][terrain.terrain_types[env_ids]]
        move_up = state["best_x"][env_ids] >= finish_x
        move_down = (state["best_x"][env_ids] < 0.5 * finish_x) & ~move_up
        terrain.update_env_origins(env_ids, move_up, move_down)
    rows = terrain.terrain_levels.float()
    result = {"mean_row": rows.mean()}
    for index, course in enumerate(COURSES):
        on_course = terrain.terrain_types == index
        if on_course.any():
            result[course["name"]] = rows[on_course].mean()
    return result


def make_duck_level_env_cfg(play: bool = False) -> ManagerBasedRlEnvCfg:
    cfg = make_microduck_velstand_env_cfg(play=play, rough=True)
    length = MARGIN_X_M + max(c["finish_x"] for c in COURSES) + FINISH_RUNOUT_M + MARGIN_X_M
    cfg.scene.terrain.terrain_generator = TerrainGeneratorCfg(
        size=(length, 2 * (DECK_HALF_WIDTH_M + MARGIN_Y_M)),
        border_width=2.0,
        num_rows=1 if play else ROWS,
        # Curriculum mode makes one column per course whatever this says, but mjlab's
        # out_of_terrain_bounds reads it, so it must match.
        num_cols=len(COURSES),
        curriculum=True,
        difficulty_range=(1.0, 1.0) if play else (0.0, 1.0),
        sub_terrains={c["name"]: CourseTerrainCfg(proportion=1.0 / len(COURSES), course=c) for c in COURSES},
        add_lights=False,
    )
    cfg.scene.terrain.max_init_terrain_level = 0
    pose = cfg.events["reset_base"].params["pose_range"]
    pose.update(x=(-0.05, 0.05), y=(-0.08, 0.08), yaw=(-0.4, 0.4))
    cfg.events["start_run"] = EventTermCfg(func=start_run, mode="reset")
    # Velstand starts many episodes prone or sitting and topples walkers on purpose, to train
    # getting up. On a narrow deck those episodes end in the water, and they would hold every
    # duck on the first row. A warm start already gets up.
    for name in ("random_prone_init", "topple_push"):
        cfg.events.pop(name, None)
    for name in ("prone_init_prob", "topple_push_range"):
        cfg.curriculum.pop(name, None)
    # Velstand stops ending episodes on a fall after a while and starts paying for getting up.
    # On a course that made sitting down the best-paid thing to do: two runs learned the steps,
    # then sat. Here a fall always ends the attempt, so does going nowhere, and both cost more
    # than the water, so that trying is never the worst choice.
    for name in ("fell_over_disable", "fallen_tax_weight", "recovery_success_weight", "com_upward_weight"):
        cfg.curriculum.pop(name, None)
    cfg.terminations["stalled"] = TerminationTermCfg(func=stalled)
    cfg.rewards["ended_early"] = RewardTermCfg(func=ended_early, weight=-1.0)

    cfg.rewards["track_linear_velocity"].params["std"] = TRACKING_STD
    cfg.rewards["forward_speed"] = RewardTermCfg(func=forward_speed_to_command, weight=FORWARD_SPEED_WEIGHT)
    cfg.rewards["course_progress"] = RewardTermCfg(func=course_progress, weight=PROGRESS_WEIGHT)
    cfg.rewards["reached_finish"] = RewardTermCfg(func=reached_finish, weight=FINISH_BONUS)
    cfg.terminations["in_water"] = TerminationTermCfg(func=in_water)
    cfg.terminations["at_finish"] = TerminationTermCfg(func=at_finish, time_out=True)
    cfg.curriculum["terrain_levels"] = CurriculumTermCfg(func=course_levels)
    return cfg


def _duck_level_rl_cfg() -> RslRlOnPolicyRunnerCfg:
    rl_cfg = deepcopy(MicroduckVelStandRlCfg)
    rl_cfg.experiment_name = "duck_level"
    rl_cfg.run_name = "duck_level"
    rl_cfg.max_iterations = 2_000
    # Velstand imitates a slow-walk teacher; the warm start already carries a walk.
    rl_cfg.algorithm.bc_cfg = None
    return rl_cfg


DuckLevelRlCfg = _duck_level_rl_cfg()
