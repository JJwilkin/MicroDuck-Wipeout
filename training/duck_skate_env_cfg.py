"""Microduck skate: a skating skill trained on ice with the blades down.

The level task (`duck_level_env_cfg`) with the duck on the game's skates
(`duck_rl/skates.py`): each foot gets the blade holder, latched down, and three
free 12 mm wheels. The courses (`skate_courses.py`) are all ice: flat ice to push
along, icy descents to ride down without falling, and a banked sheet. The policy keeps the velstand
walker's inputs and outputs, so its ONNX can stand in for a stock skill whenever a
pilot lowers the blades, and a warm start from any walking checkpoint loads unchanged.

Contacts differ from the game in one way. The game writes a contact pair for each
wheel and course geom, so a wheel rolls on ice and drags on rock. Every surface
here is ice, so the wheels carry the ice pair's values themselves (grip 0.8,
rolling drag 0.0001, condim 6) with a higher priority than any course geom. The
feet lose the priority mjlab's collision settings give them, so the ice friction
applies to them as it does in the game. Register the task with `SKATE_ROBOT_CFG`.
"""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass, replace

import mujoco
import numpy as np
import torch
from mjlab.envs import ManagerBasedRlEnv, ManagerBasedRlEnvCfg
from mjlab.entity import EntityCfg
from mjlab.utils.spec_config import CollisionCfg
from mjlab.managers import EventTermCfg

from mjlab_microduck.robot.microduck_constants import (
    MICRODUCK_ALLCOLLISIONS_BACKLASH_ROBOT_CFG,
    get_allcollisions_backlash_spec,
)
from mjlab_microduck.tasks import duck_level_env_cfg as level
from duck_rl.skates import (  # noqa: E402  (copied beside the course code by setup_skate_task.sh)
    RAISED_CLEARANCE_M,
    SIDES,
    TRAVEL_M,
    WHEEL_RADIUS_M,
    WHEEL_X_M,
)

#: The skate courses (`training/skate_courses.py`) start this high, after a 2 cm step behind
#: the spawn point, so descents can go down without the deck going below the water.
LIFT_M = 0.15
#: Where the duck starts, in course x: on the ice past the step.
SPAWN_X_M = 0.35 + 0.02 + 0.15
#: Forward speed asked for (m/s): slower than the level task's, as a first skate goes.
SPEED_RANGE = (0.15, 0.5)
#: Blades down put the wheels this far below the soles, so ducks spawn this much higher.
BLADE_DROP_M = TRAVEL_M - RAISED_CLEARANCE_M
#: Wheel contact on ice: grip across the blade, spin, rolling drag (game: skates._blade_contact).
WHEEL_FRICTION = (0.8, 0.005, 0.0001)
WHEEL_PRIORITY = 3
#: Collision bit only the course geoms accept, so the wheels touch the course and nothing on
#: the duck (they sit under the soles, overlap each other and brush the lower legs).
WHEEL_BIT = 2
#: The ``passive_`` prefix keeps the skate joints out of the walker's observations, actions,
#: pose reward and limit penalty, as for the backlash joints (`backlash._SERVO_JOINTS_ONLY`).
WHEEL_JOINTS = [f"passive_skate_{s}_w{k}" for s in SIDES.values() for k in range(len(WHEEL_X_M))]


@dataclass(kw_only=True)
class SkateTerrainCfg(level.CourseTerrainCfg):
    """A course of `SKATE_COURSES`, spawned on the raised ice with room for the blades."""

    def function(self, difficulty, spec, rng):
        out = super().function(difficulty, spec, rng)
        for part in out.geometries:
            part.geom.conaffinity |= WHEEL_BIT
        out.origin = out.origin + np.array([0.0, 0.0, LIFT_M + BLADE_DROP_M])
        return out


def add_skates(spec: mujoco.MjSpec) -> mujoco.MjSpec:
    """Fit the game's skates to the duck's feet, blades latched down (`skates._holder`)."""
    z = WHEEL_RADIUS_M + RAISED_CLEARANCE_M
    for side, s in SIDES.items():
        site = spec.site(f"{side}_foot")
        holder = site.parent.add_body(name=f"skate_{s}", pos=site.pos, quat=site.quat)
        # MuJoCo needs a range with some width; 10 um of play is as good as latched.
        holder.add_joint(name=f"passive_skate_{s}_slide", type=mujoco.mjtJoint.mjJNT_SLIDE,
                         axis=[0, 0, -1], limited=mujoco.mjtLimited.mjLIMITED_TRUE,
                         range=[TRAVEL_M - 1e-5, TRAVEL_M], solref_limit=[0.01, 1], damping=1.0,
                         frictionloss=0.0)
        holder.add_geom(type=mujoco.mjtGeom.mjGEOM_BOX, pos=[0.008, 0, z], size=[0.026, 0.0015, 0.006],
                        mass=0.008, contype=0, conaffinity=0, rgba=[0.75, 0.78, 0.82, 1])
        for k, x in enumerate(WHEEL_X_M):
            wheel = holder.add_body(name=f"skate_{s}_w{k}", pos=[x, 0, z])
            wheel.add_joint(name=f"passive_skate_{s}_w{k}", type=mujoco.mjtJoint.mjJNT_HINGE,
                            axis=[0, 1, 0], damping=2e-6, armature=1e-6, frictionloss=0.0)
            # Contact settings come from SKATE_ROBOT_CFG's collisions.
            wheel.add_geom(name=f"skate_{s}_w{k}_geom", type=mujoco.mjtGeom.mjGEOM_SPHERE,
                           size=[WHEEL_RADIUS_M, 0, 0], mass=0.004, group=3)
    return spec


def _skate_robot_cfg() -> EntityCfg:
    robot = deepcopy(MICRODUCK_ALLCOLLISIONS_BACKLASH_ROBOT_CFG)
    robot.spec_fn = lambda: add_skates(get_allcollisions_backlash_spec())
    # The feet keep mjlab's grip but not its priority, which would beat the ice's and give
    # the soles a grip of 1 on ice (equal priorities take the larger friction).
    grip, spin, drag = WHEEL_FRICTION
    wheels = CollisionCfg(geom_names_expr=(r"skate_.*_geom",), contype=WHEEL_BIT, conaffinity=0,
                          condim=6, priority=WHEEL_PRIORITY, friction=(grip, spin, drag),
                          disable_other_geoms=False)
    # Applied in order: the stock settings switch off every geom they do not name, then the
    # wheels are switched back on.
    robot.collisions = tuple(replace(c, priority={}) for c in robot.collisions) + (wheels,)
    return robot


#: The duck on skates, for `make_backlash_variant` in place of the stock all-collisions duck.
SKATE_ROBOT_CFG = _skate_robot_cfg()


def stop_wheels(env: ManagerBasedRlEnv, env_ids: torch.Tensor) -> None:
    """On reset: the wheels stand still (the robot's reset only touches its own joints)."""
    if env_ids is None or len(env_ids) == 0:
        return
    if not hasattr(env, "_wheel_dofs"):
        model = env.sim.mj_model
        env._wheel_dofs = torch.tensor(
            [model.jnt_dofadr[model.joint(f"robot/{name}").id] for name in WHEEL_JOINTS], device=env.device)
    qvel = env.sim.data.qvel
    qvel[env_ids.unsqueeze(1), env._wheel_dofs.unsqueeze(0)] = 0.0


def make_duck_skate_env_cfg(play: bool = False) -> ManagerBasedRlEnvCfg:
    # setup_skate_task.sh installs the skate courses as the level task's courses.
    level.SPAWN_X_M = SPAWN_X_M
    level.SPEED_RANGE = SPEED_RANGE
    cfg = level.make_duck_level_env_cfg(play=play)
    generator = cfg.scene.terrain.terrain_generator
    generator.sub_terrains = {c["name"]: SkateTerrainCfg(proportion=1.0 / len(level.COURSES), course=c)
                              for c in level.COURSES}
    cfg.events["stop_wheels"] = EventTermCfg(func=stop_wheels, mode="reset")
    return cfg


def _duck_skate_rl_cfg():
    rl_cfg = deepcopy(level.DuckLevelRlCfg)
    rl_cfg.experiment_name = "duck_skate"
    rl_cfg.run_name = "duck_skate"
    # Three level runs blew up past iteration ~550 with the action std running away; a smaller
    # entropy bonus is the leap task's fix for the same failure.
    rl_cfg.algorithm.entropy_coef = 0.005
    return rl_cfg


DuckSkateRlCfg = _duck_skate_rl_cfg()
