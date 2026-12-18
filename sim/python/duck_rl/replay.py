"""Record a course run as a Replay (see ``contracts/replay.schema.json``).

A replay holds the world pose of every duck body and moving obstacle at the
control rate, plus the events a renderer reacts to. It is what the renderer,
the spectate page and the leaderboard all read.
"""

from __future__ import annotations

from typing import Optional

import mujoco
import numpy as np

from duck_rl import sim as duck_sim
from duck_rl.course import (DECK_HALF_WIDTH_M, DECK_TOP_M, FINISH_RUNOUT_M,
                            START_RUNUP_M, Course)
from duck_rl.run import PATH_SAMPLE_HZ, Pilot, centerline_pilot, make_sim
from duck_rl.scoring import FALL_CLEARANCE_M, _deck_half_width, score_run

WATER_Z_M = 0.0
#: Keep recording this long after the run is decided, so the ending is on film.
TAIL_S = 2.0
#: The sim has no water: a duck that leaves the deck falls through the surface.
#: Recording stops once the trunk is this far under it.
SUNK_Z_M = -0.12
#: A new hit by the same obstacle is not reported sooner than this.
HIT_COOLDOWN_S = 0.4


def course_spec(course: Course, kind: Optional[str] = None) -> dict:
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
) -> dict:
    """Run ``pilot`` through ``course`` and return the run as a Replay dict.

    The run is decided exactly as ``run_course`` decides it; recording then
    continues for up to ``TAIL_S`` so a fall or a splash is captured.
    """
    pilot = pilot or centerline_pilot()
    sim = make_sim(course, seed)
    model, data = sim.model, sim.data
    trunk = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, "trunk_base")
    root = int(model.body_rootid[trunk])
    duck_bodies = [b for b in range(1, model.nbody) if model.body_rootid[b] == root]
    obstacles = [b for b in range(1, model.nbody) if model.body_mocapid[b] >= 0]
    velocity_adr = int(model.jnt_dofadr[model.body_jntadr[trunk]])
    hits = _HitDetector(sim, root, obstacles)
    starts = course.segment_starts()
    spec = course_spec(course, kind)

    times = [0.0]
    duck_frames = [_poses(data, duck_bodies)]
    obstacle_frames = [_poses(data, obstacles)]
    events: list[dict] = [{"t": 0.0, "type": "start", "duck": 0}]
    path: list[list[float]] = []
    entered = 0
    decided_at: Optional[float] = None
    splashed = False
    every = duck_sim.CONTROL_HZ // PATH_SAMPLE_HZ
    limit = int(course.time_limit_s * duck_sim.CONTROL_HZ)
    step = 0
    while True:
        if decided_at is None:
            sim.set_command(*pilot(sim, course))
        else:
            sim.set_command(0.0, 0.0, 0.0)
        sim.step()
        pose = sim.pose()
        t = round(pose.t, 3)
        times.append(t)
        duck_frames.append(_poses(data, duck_bodies))
        obstacle_frames.append(_poses(data, obstacles))
        where = [round(pose.x, 4), round(pose.y, 4), round(pose.z, 4)]
        events.extend(hits.step(pose.t, data.qvel[velocity_adr:velocity_adr + 3].copy()))
        while entered < len(starts) and pose.x >= starts[entered]:
            events.append({"t": t, "type": "segment", "duck": 0, "segment": entered})
            entered += 1
        if not splashed and pose.z < WATER_Z_M + 0.03:
            splashed = True
            speed = float(np.linalg.norm(data.qvel[velocity_adr:velocity_adr + 3]))
            events.append({"t": t, "type": "splash", "duck": 0,
                           "pos": [where[0], where[1], WATER_Z_M], "speed": round(speed, 3)})
        if decided_at is None:
            sample = [round(pose.t, 2), where[0], where[1], where[2], round(pose.yaw, 3)]
            if step % every == 0:
                path.append(sample)
            over_deck = abs(pose.y) <= 0.4
            # Down on the deck is a fall; dropping past its edge is only a splash.
            on_surface = (abs(pose.y) <= _deck_half_width(spec, starts, pose.x) + 0.03
                          and pose.z >= DECK_TOP_M)
            if pose.x >= course.finish_x:
                events.append({"t": t, "type": "finish", "duck": 0, "pos": where})
            elif pose.z < DECK_TOP_M + FALL_CLEARANCE_M and on_surface:
                events.append({"t": t, "type": "fall", "duck": 0, "pos": where})
            if pose.x >= course.finish_x or pose.z < DECK_TOP_M + FALL_CLEARANCE_M or not over_deck:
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
            "build": {"body": "stock", "skills": {"walk": "velstand"}, "pilot": pilot_name},
            "bodies": [model.body(b).name for b in duck_bodies],
        }],
        "obstacles": [model.body(b).name for b in obstacles],
        "frames": {"t": times, "ducks": [duck_frames], "obstacles": obstacle_frames,
                   "skill": [["walk"] * len(times)]},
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
              "skill": []}
    for index, replay in enumerate(replays):
        if replay["course"] != longest["course"]:
            raise ValueError("merge_replays needs runs of the same course")
        duck = dict(replay["ducks"][0], ghost=index in ghosts)
        merged["ducks"].append(duck)
        merged["results"].append(replay["results"][0])
        poses, skill = replay["frames"]["ducks"][0], replay["frames"]["skill"][0]
        pad = count - len(poses)
        frames["ducks"].append(poses + [poses[-1]] * pad)
        frames["skill"].append(skill + [skill[-1]] * pad)
        merged["events"].extend(dict(e, duck=index) for e in replay["events"])
    merged["frames"] = frames
    merged["events"].sort(key=lambda e: e["t"])
    return merged
