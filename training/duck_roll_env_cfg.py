"""Roll across a gap: a somersault from one deck, over open water, onto the next.

Built on Pollen's forward-roll task (``microduck_roulade_env_cfg``), which already teaches a clean
roll over the top of the head on flat ground, and warm-started from its checkpoint. That roll
crosses gaps of about 10 cm as it is: the duck tips forward, plants its head on the far deck and
its legs swing over. This task makes the gap wider.

The duck starts on a raised deck, as wide as the game's, with a gap ahead and water below. Each
episode is one row of ``roll_gaps.json`` (see ``gap_set.py``): the gap's width and step, the far
deck's length, and how the duck arrives. What changes from the flat roll:

- Pollen's rewards for landing and standing up count only once the duck is across, so rolling
  short, or standing up on the near deck, earns nothing.
- ``reach`` pays the foremost of head and trunk, once, for each metre past the edge. A try that
  falls short still beats a shorter one.
- ``crossed`` pays once for standing on the far deck, both feet down, for STAND_S after a roll,
  more for a wider gap.
- Turning in the air over the gap counts as rolling. On flat ground Pollen's task counts only
  supported turning; here a wide gap may need a dive.
- Touching the water, dropping below the decks or running off the far deck ends the episode, at a
  small cost. Not starting to roll by STALL_S costs more: in the leap tasks a duck that could
  wait at the edge for less than a miss cost learned to wait.
- The gaps widen with success. Rows up to the current widest are drawn, half of them from the
  widest FRONTIER_M.

The policy is blind, like the other skills: it learns one roll that is long enough for all the
gaps it meets. The critic, which is only used in training, reads the gap through its unused head
command inputs, so checkpoints stay the same shape as Pollen's.
"""

from __future__ import annotations

import dataclasses
import json
import math
from collections.abc import Callable
from copy import deepcopy
from pathlib import Path

import mujoco
import torch
from mjlab.entity import EntityCfg
from mjlab.envs import ManagerBasedRlEnv, ManagerBasedRlEnvCfg
from mjlab.managers import CurriculumTermCfg, EventTermCfg, ObservationTermCfg, RewardTermCfg, TerminationTermCfg
from mjlab.sensor import ContactMatch, ContactSensorCfg
from mjlab.utils.lab_api.math import quat_apply, quat_from_euler_xyz, quat_mul

from mjlab_microduck.tasks import mdp as microduck_mdp
from mjlab_microduck.tasks.microduck_roulade_env_cfg import MicroduckRouladeRlCfg, make_microduck_roulade_env_cfg

GAP_SET = Path(__file__).with_name("roll_gaps.json")
RUN_STATES = Path(__file__).with_name("dash_run_states.pt")

#: Height of the far deck above the water.
DECK_TOP_M = 0.10
DECK_HALF_M = (0.6, 0.22, 0.045)
#: The toes of a standing duck reach this far ahead of its trunk.
TOE_REACH_M = 0.035
#: Sideways offset of the duck from the middle of the deck.
SIDE_OFFSET_M = 0.04
#: Recorded run states lower than this are mid-stumble.
MIN_RUN_HEIGHT_M = 0.10
#: Share of episodes that start part-way through the roll, already on the far deck.
MIDROLL_FRACTION = 0.2
MIDROLL_PAST_GAP_M = (0.03, 0.18)

#: The first run started at 8 cm and needed 60%: training noise held it near 57%, so it never widened.
GAP_START_M = 0.14
GAP_LIMIT_M = 0.24
FRONTIER_M = 0.04
CURRICULUM_STEP_M = 0.01
CURRICULUM_UP = 0.4
CURRICULUM_DOWN = 0.2

STAND_CLEARANCE_M = 0.09
UPRIGHT_COS = 0.9
STAND_S = 0.5
#: Turned this far, the duck has rolled across rather than stepped across.
ROLLED_RAD = math.radians(260.0)
CROSS_BASE = 10.0
CROSS_PER_M = 150.0
REACH_PER_M = 40.0
#: Reach is paid this far beyond the gap's far edge.
REACH_MARGIN_M = 0.05
STALL_S = 2.0
STALL_ROTATION_RAD = math.radians(60.0)
STALL_COST = 10.0
WATER_COST = 4.0
HEAD_BODY = "bottom_head_shell"
#: Scale of the critic's gap inputs, which Pollen's critic has always seen as zero.
CRITIC_GAP_SCALE = 0.1

#: Pollen's rewards for the end of the roll, paid here only on the far deck.
LANDING_REWARDS = (
    "roulade_landing_composite", "roulade_landing_sharp", "roulade_upright_after_roll",
    "roulade_height_after_roll", "roulade_stand_tax", "roulade_rise_velocity",
)
DECK_SENSORS = ("feet_ground_contact", "head_ground_contact", "robot_ground_contact")

#: Benches set this to the only rows to draw, one per environment.
FIXED_ROWS: list[dict] | None = None


def _deck_spec() -> mujoco.MjSpec:
    spec = mujoco.MjSpec()
    body = spec.worldbody.add_body(name="deck", mocap=True)
    body.add_geom(name="deck", type=mujoco.mjtGeom.mjGEOM_BOX, size=DECK_HALF_M, rgba=(0.95, 0.8, 0.25, 1.0))
    return spec


def _state(env: ManagerBasedRlEnv) -> dict[str, torch.Tensor]:
    if not hasattr(env, "_roll"):
        rows = FIXED_ROWS or json.loads(GAP_SET.read_text())["train"]
        n, device = env.num_envs, env.device

        def column(key: str) -> torch.Tensor:
            return torch.tensor([float(row[key]) for row in rows], device=device)

        env._roll = {
            "rows": {key: column(key) for key in ("gap_m", "step_m", "far_deck_m", "toe_m", "heading_deg")}
            | {"walk": torch.tensor([row["approach"] == "walk" for row in rows], device=device)},
            "row": torch.zeros(n, dtype=torch.long, device=device),
            "edge": torch.zeros(n, 2, device=device),
            "direction": torch.zeros(n, 2, device=device),
            "whole_roll": torch.zeros(n, dtype=torch.bool, device=device),
            "reach": torch.zeros(n, device=device),
            "reach_paid": torch.zeros(n, device=device),
            "standing": torch.zeros(n, device=device),
            "success": torch.zeros(n, dtype=torch.bool, device=device),
            "paid": torch.zeros(n, dtype=torch.bool, device=device),
            "gap_max": torch.tensor(GAP_START_M, device=device),
            "tries": torch.tensor(0.0, device=device),
            "crossings": torch.tensor(0.0, device=device),
            "last_step": torch.tensor(-1),
        }
    return env._roll


def _row(env: ManagerBasedRlEnv, key: str) -> torch.Tensor:
    state = _state(env)
    return state["rows"][key][state["row"]]


def _found(env: ManagerBasedRlEnv, name: str) -> torch.Tensor:
    """Contact per tracked part, shape (num_envs, parts)."""
    return env.scene.sensors[name].data.found.view(env.num_envs, -1) > 0


def _along(env: ManagerBasedRlEnv, xy: torch.Tensor) -> torch.Tensor:
    """Distance past the near deck's edge, along the crossing."""
    state = _state(env)
    return (torch.nan_to_num(xy, nan=0.0) - state["edge"]).mul(state["direction"]).sum(-1)


def _trunk_along(env: ManagerBasedRlEnv) -> torch.Tensor:
    return _along(env, env.scene["robot"].data.root_link_pos_w[:, :2])


def _on_any_deck(env: ManagerBasedRlEnv, name: str) -> torch.Tensor | None:
    """Replaces Pollen's contact lookup, which reads one sensor: here each deck has its own.

    The whole-body lookup decides whether turning counts as rolling, so it is also true over the gap.
    """
    contact = _pollen_contact(env, name)
    if contact is None or f"{name}__near" not in env.scene.sensors:
        return contact
    contact = contact | _found(env, f"{name}__near").any(dim=-1)
    if name == "robot_ground_contact":
        along = _trunk_along(env)
        contact = contact | ((along > -TOE_REACH_M) & (along < _row(env, "gap_m") + TOE_REACH_M))
    return contact


if microduck_mdp._sensor_any_contact.__name__ != _on_any_deck.__name__:
    _pollen_contact = microduck_mdp._sensor_any_contact
    microduck_mdp._sensor_any_contact = _on_any_deck


def raise_deck(env: ManagerBasedRlEnv, env_ids: torch.Tensor | None) -> None:
    """Pollen's roll measures every height from the environment's origin: put it on the far deck."""
    env.scene.terrain.env_origins[:, 2] = DECK_TOP_M


def _draw_rows(env: ManagerBasedRlEnv, env_ids: torch.Tensor) -> torch.Tensor:
    if FIXED_ROWS:
        return env_ids % len(FIXED_ROWS)
    state = _state(env)
    gap = state["rows"]["gap_m"]
    allowed = gap <= state["gap_max"] + 1e-6
    frontier = allowed & (gap > state["gap_max"] - FRONTIER_M)
    weight = allowed / allowed.sum() + frontier / frontier.sum()
    return torch.multinomial(weight, len(env_ids), replacement=True)


def _start_mid_run(env: ManagerBasedRlEnv, env_ids: torch.Tensor, yaw: torch.Tensor) -> None:
    """Swap a standing start for a recorded moment of a run at 0.55 to 0.7 m/s."""
    if not hasattr(env, "_run_states"):
        bank = torch.load(RUN_STATES, map_location=env.device, weights_only=False)
        keep = bank["height"] >= MIN_RUN_HEIGHT_M
        env._run_states = {k: v[keep] if torch.is_tensor(v) else v for k, v in bank.items()}
    bank, robot = env._run_states, env.scene["robot"]
    pick = torch.randint(len(bank["height"]), (len(env_ids),), device=env.device)
    joints = [bank["joint_names"].index(name) for name in robot.joint_names]
    robot.write_joint_state_to_sim(bank["joint_pos"][pick][:, joints], bank["joint_vel"][pick][:, joints],
                                   env_ids=env_ids)
    zeros = torch.zeros_like(yaw)
    quat = quat_mul(quat_from_euler_xyz(zeros, zeros, yaw), bank["tilt_quat"][pick])
    pose = env.sim.data.qpos[env_ids][:, robot.indexing.free_joint_q_adr].clone()
    pose[:, 2] = env.scene.terrain.env_origins[env_ids, 2] + bank["height"][pick]
    pose[:, 3:7] = quat
    robot.write_root_link_pose_to_sim(pose, env_ids=env_ids)
    velocity = [quat_apply(quat, bank[key][pick]) for key in ("lin_vel_b", "ang_vel_b")]
    robot.write_root_link_velocity_to_sim(torch.cat(velocity, dim=-1), env_ids=env_ids)


def place_gap(env: ManagerBasedRlEnv, env_ids: torch.Tensor) -> None:
    """Draw a gap and lay the two decks around the duck. Runs after Pollen's standing or mid-roll spawn."""
    if env_ids is None or len(env_ids) == 0:
        return
    env_ids = env_ids.to(env.device, dtype=torch.long)
    state, robot, n = _state(env), env.scene["robot"], len(env_ids)
    state["row"][env_ids] = _draw_rows(env, env_ids)
    gap, step, toe, heading_deg, walk = (
        state["rows"][key][state["row"][env_ids]] for key in ("gap_m", "step_m", "toe_m", "heading_deg", "walk"))
    whole_roll = env._roulade_max[env_ids] == 0.0

    root = env.sim.data.qpos[env_ids][:, robot.indexing.free_joint_q_adr]
    # The heading of the body's left side: unlike the nose, it does not flip half-way through a roll.
    left = quat_apply(root[:, 3:7], torch.tensor([0.0, 1.0, 0.0], device=env.device).expand(n, 3))
    yaw = torch.atan2(-left[:, 0], left[:, 1])
    running = walk & whole_roll
    if running.any():
        _start_mid_run(env, env_ids[running], yaw[running])
    # A whole roll starts on the near deck, which is a step away from the height it was spawned at.
    env.sim.data.qpos[env_ids, robot.indexing.free_joint_q_adr[2]] -= step * whole_roll

    course_yaw = yaw - torch.deg2rad(heading_deg)
    direction = torch.stack([torch.cos(course_yaw), torch.sin(course_yaw)], dim=-1)
    side = torch.stack([-direction[:, 1], direction[:, 0]], dim=-1)
    low, high = MIDROLL_PAST_GAP_M
    past_gap = gap + low + torch.rand(n, device=env.device) * (high - low)
    along = torch.where(whole_roll, -toe - TOE_REACH_M, past_gap)
    offset = (torch.rand(n, device=env.device) * 2 - 1) * SIDE_OFFSET_M
    edge = root[:, :2] - direction * along.unsqueeze(-1) + side * offset.unsqueeze(-1)

    zeros = torch.zeros_like(gap)
    quat = quat_from_euler_xyz(zeros, zeros, course_yaw)

    def pose(centre: torch.Tensor, top: torch.Tensor) -> torch.Tensor:
        xy = edge + direction * centre.unsqueeze(-1)
        return torch.cat([xy, (top - DECK_HALF_M[2]).unsqueeze(-1), quat], dim=-1)

    far_top = torch.full_like(gap, DECK_TOP_M)
    env.scene["near"].write_mocap_pose_to_sim(pose(zeros - DECK_HALF_M[0], far_top - step), env_ids=env_ids)
    env.scene["far"].write_mocap_pose_to_sim(pose(gap + DECK_HALF_M[0], far_top), env_ids=env_ids)

    state["edge"][env_ids] = edge
    state["direction"][env_ids] = direction
    state["whole_roll"][env_ids] = whole_roll
    # A roll that starts across has no reach left to earn.
    start_reach = torch.where(whole_roll, zeros, gap + REACH_MARGIN_M)
    state["reach"][env_ids] = start_reach
    state["reach_paid"][env_ids] = start_reach
    state["standing"][env_ids] = 0.0
    state["success"][env_ids] = False
    state["paid"][env_ids] = False


def _update(env: ManagerBasedRlEnv) -> dict[str, torch.Tensor]:
    """Track reach and standing on the far deck, once per control step."""
    state = _state(env)
    step = int(env.common_step_counter)
    if int(state["last_step"]) == step:
        return state
    data = env.scene["robot"].data
    if not hasattr(env, "_roll_head_id"):
        env._roll_head_id = env.scene["robot"].find_bodies(HEAD_BODY)[0][0]
    head = _along(env, data.body_link_pos_w[:, env._roll_head_id, :2])
    furthest = torch.maximum(head, _trunk_along(env)).clamp(min=0.0)
    state["reach"] = torch.maximum(state["reach"], torch.minimum(furthest, _row(env, "gap_m") + REACH_MARGIN_M))
    height = torch.nan_to_num(data.root_link_pos_w[:, 2], nan=0.0) - DECK_TOP_M
    upright = torch.nan_to_num(-data.projected_gravity_b[:, 2], nan=0.0)
    standing = (_across(env) & (env._roulade_max > ROLLED_RAD) & _found(env, "feet_ground_contact").all(dim=-1)
                & (height > STAND_CLEARANCE_M) & (upright > UPRIGHT_COS))
    state["standing"] = torch.where(standing, state["standing"] + 1, torch.zeros_like(state["standing"]))
    state["success"] = state["success"] | (state["standing"] >= STAND_S / env.step_dt)
    state["last_step"] = torch.tensor(step)
    return state


def _across(env: ManagerBasedRlEnv) -> torch.Tensor:
    """The trunk is past the gap and nothing touches the near deck."""
    return (_trunk_along(env) > _row(env, "gap_m")) & ~_found(env, "robot_ground_contact__near").any(dim=-1)


def once_across(env: ManagerBasedRlEnv, term: Callable[..., torch.Tensor], **params) -> torch.Tensor:
    """One of Pollen's landing rewards, zero until the duck is across the gap."""
    return term(env, **params) * _across(env)


def reach(env: ManagerBasedRlEnv) -> torch.Tensor:
    """New distance past the near edge, in metres, unscaled by the control step."""
    state = _update(env)
    gained = state["reach"] - state["reach_paid"]
    state["reach_paid"] = state["reach"].clone()
    return gained / env.step_dt


def crossed(env: ManagerBasedRlEnv) -> torch.Tensor:
    """Once, when a duck that took the gap from the near deck stands on the far one."""
    state = _update(env)
    due = state["success"] & state["whole_roll"] & ~state["paid"]
    state["paid"] = state["paid"] | due
    return due * (CROSS_BASE + CROSS_PER_M * _row(env, "gap_m")) / env.step_dt


def in_water(env: ManagerBasedRlEnv) -> torch.Tensor:
    """Touched the water, dropped below the lower deck, or ran off the end of the far deck."""
    height = env.scene["robot"].data.root_link_pos_w[:, 2] - DECK_TOP_M
    below = height < torch.clamp(-_row(env, "step_m"), max=0.0)
    beyond = _trunk_along(env) > _row(env, "gap_m") + _row(env, "far_deck_m")
    return _found(env, "water_contact").any(dim=-1) | below | beyond


def stalled(env: ManagerBasedRlEnv) -> torch.Tensor:
    """Has hardly begun to roll by STALL_S."""
    late = env.episode_length_buf * env.step_dt >= STALL_S
    return late & (env._roulade_max < STALL_ROTATION_RAD) & _state(env)["whole_roll"]


def ending_cost(env: ManagerBasedRlEnv) -> torch.Tensor:
    """The cost of how the episode ended, on that step, unscaled by the control step."""
    manager = env.termination_manager
    stall = manager.get_term("stalled")
    water = manager.get_term("in_water") & ~stall
    return (STALL_COST * stall + WATER_COST * water) / env.step_dt


def gap_inputs(env: ManagerBasedRlEnv) -> torch.Tensor:
    """For the critic: the gap's width and step, and how far the duck is past its edge."""
    along = _trunk_along(env).clamp(-0.5, 1.0)
    values = torch.stack([_row(env, "gap_m"), _row(env, "step_m"), along, torch.zeros_like(along)], dim=-1)
    return values * CRITIC_GAP_SCALE


def widen_gaps(env: ManagerBasedRlEnv, env_ids: torch.Tensor) -> dict[str, torch.Tensor]:
    """Move the widest gap on success. Runs on reset, before the finished episodes' state is cleared."""
    state = _state(env)
    if isinstance(env_ids, torch.Tensor) and len(env_ids) > 0:
        gap = state["rows"]["gap_m"][state["row"][env_ids]]
        counts = state["whole_roll"][env_ids] & (gap > state["gap_max"] - CURRICULUM_STEP_M * 1.5)
        counts &= env.episode_length_buf[env_ids] > 10
        state["tries"] += counts.sum()
        state["crossings"] += (counts & state["success"][env_ids]).sum()
        if state["tries"] >= env.num_envs / 4:
            rate = state["crossings"] / state["tries"]
            state["success_rate"] = rate
            change = CURRICULUM_STEP_M * ((rate > CURRICULUM_UP).float() - (rate < CURRICULUM_DOWN).float())
            state["gap_max"] = torch.clamp(state["gap_max"] + change, GAP_START_M, GAP_LIMIT_M)
            state["tries"] = torch.zeros_like(state["tries"])
            state["crossings"] = torch.zeros_like(state["crossings"])
    return {"gap_max_m": state["gap_max"],
            "widest_success": state.get("success_rate", torch.zeros((), device=env.device))}


def make_duck_roll_env_cfg(play: bool = False) -> ManagerBasedRlEnvCfg:
    cfg = make_microduck_roulade_env_cfg(play=play)
    deck = EntityCfg(spec_fn=_deck_spec)
    cfg.scene.entities = {**cfg.scene.entities, "near": deck, "far": deepcopy(deck)}
    # Pollen's sensors watch the ground: point them at the far deck, with a twin for the near one.
    sensors = []
    for sensor in cfg.scene.sensors:
        if sensor.name not in DECK_SENSORS:
            sensors.append(sensor)
            continue
        for name, entity in ((sensor.name, "far"), (f"{sensor.name}__near", "near")):
            sensors.append(dataclasses.replace(
                sensor, name=name, secondary=ContactMatch(mode="body", pattern="deck", entity=entity)))
    sensors.append(ContactSensorCfg(
        name="water_contact",
        primary=ContactMatch(mode="subtree", pattern="trunk_base", entity="robot"),
        secondary=ContactMatch(mode="body", pattern="terrain"),
        fields=("found",), reduce="none", num_slots=1))
    cfg.scene.sensors = tuple(sensors)
    cfg.sim.nconmax = max(cfg.sim.nconmax or 0, 80)

    for name in LANDING_REWARDS:
        term = cfg.rewards[name]
        term.params = {"term": term.func, **term.params}
        term.func = once_across
    cfg.rewards["reach"] = RewardTermCfg(func=reach, weight=REACH_PER_M)
    cfg.rewards["crossed"] = RewardTermCfg(func=crossed, weight=1.0)
    cfg.rewards["ending"] = RewardTermCfg(func=ending_cost, weight=-1.0)

    cfg.terminations["in_water"] = TerminationTermCfg(func=in_water)
    cfg.terminations["stalled"] = TerminationTermCfg(func=stalled)

    cfg.observations["critic"].terms["head_command"] = ObservationTermCfg(func=gap_inputs)

    cfg.events = {"raise_deck": EventTermCfg(func=raise_deck, mode="startup"), **cfg.events}
    spawn = cfg.events["set_roulade_state"].params
    spawn["midroll_prob"] = 0.0 if play else MIDROLL_FRACTION
    spawn["standing_prob"] = 1.0 - spawn["midroll_prob"]
    # After every other reset event: it reads the pose they leave.
    cfg.events["place_gap"] = EventTermCfg(func=place_gap, mode="reset")
    cfg.curriculum.pop("roulade_spawn_mix")
    cfg.curriculum["widen_gaps"] = CurriculumTermCfg(func=widen_gaps, params={})
    return cfg


def _duck_roll_rl_cfg():
    rl_cfg = deepcopy(MicroduckRouladeRlCfg)
    rl_cfg.experiment_name = "duck_roll"
    rl_cfg.run_name = "duck_roll"
    rl_cfg.max_iterations = 1_500
    rl_cfg.save_interval = 100
    # Pollen's 0.01 grew the action noise without limit in the leap and level runs.
    rl_cfg.algorithm.entropy_coef = 0.005
    return rl_cfg


DuckRollRlCfg = _duck_roll_rl_cfg()
