"""Record a course run as a Replay (see ``contracts/replay.schema.json``).

A replay holds the world pose of every duck body and moving obstacle at the
control rate, plus the events a renderer reacts to. It is what the renderer,
the spectate page and the leaderboard all read.
"""

from __future__ import annotations

from pathlib import Path
from typing import Optional

import mujoco
import numpy as np

from duck_rl import sim as duck_sim
from duck_rl.course import (DECK_HALF_WIDTH_M, DECK_TOP_M, FINISH_RUNOUT_M,
                            START_RUNUP_M, Course)
from duck_rl.jump import attach_policy, hand_over
from duck_rl.run import (PATH_SAMPLE_HZ, Pilot, centerline_pilot, left_course, make_sim,
                         path_sample)
from duck_rl.scoring import crashed, score_run, track_fall, verdict

WATER_Z_M = 0.0
#: Keep recording this long after the run is decided, so the ending is on film.
TAIL_S = 2.0
#: The sim has no water: a duck that leaves the deck falls through the surface.
#: Recording stops once the trunk is this far under it.
SUNK_Z_M = -0.12
#: A new hit by the same obstacle is not reported sooner than this.
HIT_COOLDOWN_S = 0.4
#: Shorter flights are a running gait's normal float, not a jump.
MIN_JUMP_FLIGHT_S = 0.06


class Flight:
    """Whether the duck is off the ground, for pilots that hand a jump back on landing."""

    def __init__(self) -> None:
        self.airborne = False
        self.takeoff_t = 0.0
        self.takeoff_pos: list[float] = []
        #: Time of the last landing that ended a real jump.
        self.landed_t = -1.0


def course_spec(course: Course, kind: Optional[str] = None, title: Optional[str] = None) -> dict:
    """The course as a CourseSpec (``contracts/course-spec.schema.json``)."""
    data = course.to_dict()
    spec = {
        "version": 1,
        "name": data["name"],
        "difficulty": data["difficulty"],
        "seed": data["seed"],
        "deck": {"top_z": DECK_TOP_M, "half_width": DECK_HALF_WIDTH_M,
                 "runup": START_RUNUP_M, "runout": FINISH_RUNOUT_M},
        "water_z": WATER_Z_M,
        "segments": data["segments"],
        "finish_x": data["finish_x"],
        "time_limit_s": data["time_limit_s"],
    }
    if kind:
        spec["kind"] = kind
    if title:
        spec["title"] = title
    if "world" in data:
        spec["world"] = data["world"]
    return spec


def _poses(data: mujoco.MjData, bodies: list[int]) -> list[float]:
    out: list[float] = []
    for b in bodies:
        out.extend(round(float(v), 4) for v in data.xpos[b])
        out.extend(round(float(v), 4) for v in data.xquat[b])
    return out


class _HitDetector:
    """Reports the moment a moving obstacle first touches the duck."""

    def __init__(self, sim: duck_sim.DuckSim, duck_root: int, obstacles: list[int]):
        self.sim = sim
        model = sim.model
        self.is_duck = model.body_rootid == duck_root
        #: A turntable carries the duck; standing on it is not a hit.
        self.strikers = {b for b in obstacles if not model.body(b).name.endswith("_turntable")}
        self.last_hit: dict[int, float] = {}
        self.touching: set[int] = set()
        self.previous = self._obstacle_frames()

    def _obstacle_frames(self) -> dict[int, tuple[np.ndarray, np.ndarray]]:
        data = self.sim.data
        return {b: (data.xpos[b].copy(), data.xmat[b].reshape(3, 3).copy()) for b in self.strikers}

    def step(self, t: float, trunk_velocity: np.ndarray) -> list[dict]:
        model, data = self.sim.model, self.sim.data
        events, touching = [], set()
        for i in range(data.ncon):
            contact = data.contact[i]
            b1, b2 = int(model.geom_bodyid[contact.geom1]), int(model.geom_bodyid[contact.geom2])
            if b2 in self.strikers and self.is_duck[b1]:
                obstacle = b2
            elif b1 in self.strikers and self.is_duck[b2]:
                obstacle = b1
            else:
                continue
            touching.add(obstacle)
            if obstacle in self.touching or t - self.last_hit.get(obstacle, -1e9) < HIT_COOLDOWN_S:
                continue
            # Speed of the obstacle's surface at the contact point, from its last pose.
            pos, mat = data.xpos[obstacle], data.xmat[obstacle].reshape(3, 3)
            old_pos, old_mat = self.previous[obstacle]
            local = mat.T @ (contact.pos - pos)
            surface_velocity = (contact.pos - (old_mat @ local + old_pos)) * duck_sim.CONTROL_HZ
            self.last_hit[obstacle] = t
            events.append({
                "t": round(t, 3), "type": "hit", "duck": 0, "body": model.body(obstacle).name,
                "pos": [round(float(v), 4) for v in contact.pos],
                "speed": round(float(np.linalg.norm(surface_velocity - trunk_velocity)), 3),
            })
        self.touching = touching
        self.previous = self._obstacle_frames()
        return events


def record_replay(
    course: Course,
    pilot: Optional[Pilot] = None,
    seed: int = 0,
    duck_id: str = "duck",
    label: Optional[str] = None,
    pilot_name: str = "centerline-v0",
    color: str = "yellow",
    kind: Optional[str] = None,
    title: Optional[str] = None,
    skills: Optional[dict[str, Path]] = None,
    skates: bool = False,
) -> dict:
    """Run ``pilot`` through ``course`` and return the run as a Replay dict.

    The run is decided exactly as ``run_course`` decides it; recording then
    continues for up to ``TAIL_S`` so a fall or a splash is captured.

    ``skills`` maps extra skill names to ONNX policies, or to a function that makes a
    policy for the sim (``duck_rl.entry`` uses one for ducks that drive their own joints). A pilot picks one by
    returning ``(vx, vy, wz, skill)``; ``"walk"`` is the sim's own walker. The
    pilot can read ``sim.flight`` (a ``Flight``) to know when a jump has landed.

    With ``skates`` the duck wears skates (body ``skates``); the pilot lowers and raises the
    blades with ``sim.blades.set(down)``, and each change is a ``blades`` event.
    """
    pilot = pilot or centerline_pilot()
    sim = make_sim(course, seed, skates=skates)
    blades_down = False
    model, data = sim.model, sim.data
    trunk = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, "trunk_base")
    root = int(model.body_rootid[trunk])
    duck_bodies = [b for b in range(1, model.nbody) if model.body_rootid[b] == root]
    # Every moving course part: mocap obstacles and hinged turntables.
    obstacles = [b for b in range(1, model.nbody) if model.body_rootid[b] != root]
    velocity_adr = int(model.jnt_dofadr[model.body_jntadr[trunk]])
    hits = _HitDetector(sim, root, obstacles)
    policies = {"walk": sim.policy}
    for skill_name, onnx in (skills or {}).items():
        policies[skill_name] = onnx(sim) if callable(onnx) else attach_policy(sim, onnx)
    is_duck = model.body_rootid == root
    flight = sim.flight = Flight()
    skill = "walk"
    skill_frames = ["walk"]
    command_frames = [[0.0, 0.0, 0.0]]
    starts = course.segment_starts()
    spec = course_spec(course, kind, title)

    times = [0.0]
    duck_frames = [_poses(data, duck_bodies)]
    obstacle_frames = [_poses(data, obstacles)]
    events: list[dict] = [{"t": 0.0, "type": "start", "duck": 0}]
    path: list[list[float]] = []
    entered = 0
    decided_at: Optional[float] = None
    fall = None
    splashed = False
    every = duck_sim.CONTROL_HZ // PATH_SAMPLE_HZ
    limit = int(course.time_limit_s * duck_sim.CONTROL_HZ)
    step = 0
    while True:
        if decided_at is None:
            command = pilot(sim, course)
            skill = command[3] if len(command) > 3 else "walk"
        else:
            skill, command = "walk", (0.0, 0.0, 0.0)
        sim.set_command(*command[:3])
        if sim.blades is not None and sim.blades.down != blades_down:
            blades_down = sim.blades.down
            events.append({"t": round(sim.t, 3), "type": "blades", "duck": 0, "down": blades_down})
        command_frames.append([round(float(v), 3) for v in command[:3]])
        hand_over(sim, policies[skill])
        sim.step()
        pose = sim.pose()
        t = round(pose.t, 3)
        times.append(t)
        skill_frames.append(skill)
        duck_frames.append(_poses(data, duck_bodies))
        obstacle_frames.append(_poses(data, obstacles))
        # Event positions are in the world, where the renderer draws them.
        world = sim.world_pose()
        where = [round(world.x, 4), round(world.y, 4), round(world.z, 4)]
        events.extend(hits.step(pose.t, data.qvel[velocity_adr:velocity_adr + 3].copy()))
        grounded = any(
            is_duck[model.geom_bodyid[c.geom1]] != is_duck[model.geom_bodyid[c.geom2]]
            for c in data.contact[: data.ncon])
        if not grounded and not flight.airborne:
            flight.airborne, flight.takeoff_t, flight.takeoff_pos = True, t, where
        elif grounded and flight.airborne:
            flight.airborne = False
            if t - flight.takeoff_t >= MIN_JUMP_FLIGHT_S and pose.z >= DECK_TOP_M:
                flight.landed_t = t
                events.append({"t": flight.takeoff_t, "type": "jump", "duck": 0,
                               "pos": flight.takeoff_pos})
                events.append({"t": t, "type": "land", "duck": 0, "pos": where,
                               "speed": round(abs(float(data.qvel[velocity_adr + 2])), 3)})
        while entered < len(starts) and pose.x >= starts[entered]:
            events.append({"t": t, "type": "segment", "duck": 0, "segment": entered})
            entered += 1
        if not splashed and pose.z < WATER_Z_M + 0.03:
            splashed = True
            speed = float(np.linalg.norm(data.qvel[velocity_adr:velocity_adr + 3]))
            events.append({"t": t, "type": "splash", "duck": 0,
                           "pos": [where[0], where[1], WATER_Z_M], "speed": round(speed, 3)})
        if decided_at is None:
            sample = path_sample(pose)
            # A crash on the deck is a fall; dropping past its edge or into a gap is only a splash.
            down = verdict(spec, starts, *sample[1:4])
            before, fall = fall, track_fall(fall, down, sample)
            if step % every == 0 or fall != before:
                path.append(sample)
            fell = crashed(fall, sample[0])
            if pose.x >= course.finish_x:
                events.append({"t": t, "type": "finish", "duck": 0, "pos": where})
            elif fell:
                events.append({"t": t, "type": "fall", "duck": 0, "pos": where})
            if pose.x >= course.finish_x or fell or left_course(spec, starts, pose, down):
                path.append(sample)
                decided_at = pose.t
            elif step + 1 >= limit:
                events.append({"t": t, "type": "timeout", "duck": 0})
                decided_at = pose.t
        step += 1
        if decided_at is not None and (pose.t - decided_at >= TAIL_S or pose.z < SUNK_Z_M):
            break

    events.sort(key=lambda e: e["t"])
    return {
        "version": 1,
        "sim": f"mujoco-py-{mujoco.__version__}",
        "seed": seed,
        "verified": False,
        "hz": duck_sim.CONTROL_HZ,
        "course": spec,
        "ducks": [{
            "id": duck_id, "label": label or duck_id, "color": color, "ghost": False,
            "build": {"body": "skates" if skates else "stock", "pilot": pilot_name,
                      "skills": {"walk": "velstand"} | {k: (k if callable(v) else Path(v).stem) for k, v in (skills or {}).items()}},
            "bodies": [model.body(b).name for b in duck_bodies],
        }],
        "obstacles": [model.body(b).name for b in obstacles],
        "frames": {"t": times, "ducks": [duck_frames], "obstacles": obstacle_frames,
                   "skill": [skill_frames], "command": [command_frames]},
        "events": events,
        "results": [score_run(course.to_dict(), path)],
    }


def merge_replays(replays: list[dict], ghosts: tuple[int, ...] = ()) -> dict:
    """Several runs of the same course as one multi-duck replay.

    The ducks ran in separate simulations, so they pass through each other.
    Obstacle motion depends only on time, so it is taken from the longest run.
    A duck whose run ended early holds its last pose.
    """
    longest = max(replays, key=lambda r: len(r["frames"]["t"]))
    count = len(longest["frames"]["t"])
    merged = {k: longest[k] for k in ("version", "sim", "seed", "verified", "hz", "course", "obstacles")}
    merged["ducks"], merged["results"], merged["events"] = [], [], []
    frames = {"t": longest["frames"]["t"], "ducks": [], "obstacles": longest["frames"]["obstacles"],
              "skill": [], "command": []}
    for index, replay in enumerate(replays):
        if replay["course"] != longest["course"]:
            raise ValueError("merge_replays needs runs of the same course")
        duck = dict(replay["ducks"][0], ghost=index in ghosts)
        merged["ducks"].append(duck)
        merged["results"].append(replay["results"][0])
        poses, skill = replay["frames"]["ducks"][0], replay["frames"]["skill"][0]
        command = replay["frames"]["command"][0]
        pad = count - len(poses)
        frames["ducks"].append(poses + [poses[-1]] * pad)
        frames["skill"].append(skill + [skill[-1]] * pad)
        frames["command"].append(command + [[0.0, 0.0, 0.0]] * pad)
        merged["events"].extend(dict(e, duck=index) for e in replay["events"])
    merged["frames"] = frames
    merged["events"].sort(key=lambda e: e["t"])
    return merged


def scripted_pilot(speed: float, walker: str = "walk", jump_at: tuple[float, ...] = (),
                   jump_skill: str = "jump", max_jump_s: float = 2.0) -> Pilot:
    """Hold the centre line at ``speed`` with ``walker`` and jump at the given times.

    The jump skill only holds the duck for one jump, so the walker takes over
    again as soon as the jump has landed, or after ``max_jump_s``.
    """
    pending = sorted(jump_at)
    jump_started: list[float] = []

    def pilot(sim: duck_sim.DuckSim, course: Course):
        pose = sim.pose()
        if jump_started:
            if sim.flight.landed_t > jump_started[0] or pose.t - jump_started[0] >= max_jump_s:
                jump_started.clear()
            else:
                return 0.0, 0.0, 0.0, jump_skill
        if pending and pose.t >= pending[0]:
            pending.pop(0)
            jump_started.append(pose.t)
            return 0.0, 0.0, 0.0, jump_skill
        turn = float(np.clip(-3.0 * pose.y - 1.5 * pose.yaw, -1.0, 1.0))
        return speed, 0.0, turn, walker

    return pilot


def skate_pilot(speed: float, walker: str = "trail", blades_at: tuple[float, ...] = (),
                glide_speed: float = 0.15) -> Pilot:
    """Walk the centre line with blades up; past each x in ``blades_at`` lower them and glide.

    Gliding is the stock walker asked for a slow ``glide_speed``: on blades its small steps
    keep it balanced while the wheels roll. Needs a duck with skates (``skates=True``).
    """

    def pilot(sim: duck_sim.DuckSim, course: Course):
        pose = sim.pose()
        down = any(pose.x >= x for x in blades_at)
        if sim.blades.down != down:
            sim.blades.set(down)
        turn = float(np.clip(-3.0 * pose.y - 2.0 * pose.yaw, -0.8, 0.8))
        return (glide_speed, 0.0, turn, "walk") if down else (speed, 0.0, turn, walker)

    return pilot
