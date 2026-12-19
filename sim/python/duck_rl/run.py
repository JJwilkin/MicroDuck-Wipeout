"""Run a duck through a course and score it."""

from __future__ import annotations

import math
import os
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Optional

import numpy as np

from duck_rl import sim as duck_sim
from duck_rl.course import DECK_TOP_M, Course, MovingObstacles, build_scene_xml
from duck_rl.scoring import score_run, segment_starts, verdict
from duck_rl.track import Track

ROBOT_DIR = duck_sim.POLLEN_RL_DIR / "src/mjlab_microduck/robot/microduck"
#: All collision geoms (head and body too), so sweepers and balls can hit the duck.
ROBOT_XML = "robot_allcollisions_backlash.xml"
PATH_SAMPLE_HZ = 10


Pilot = Callable[[duck_sim.DuckSim, Course], tuple[float, float, float]]


def centerline_pilot(forward: float = 0.25, k_y: float = 3.0, k_yaw: float = 1.5) -> Pilot:
    """Walk straight down the middle of the deck, steering back onto y = 0."""

    def pilot(sim: duck_sim.DuckSim, course: Course) -> tuple[float, float, float]:
        pose = sim.pose()
        turn = -k_y * pose.y - k_yaw * pose.yaw
        return forward, 0.0, float(np.clip(turn, -1.0, 1.0))

    return pilot


@dataclass
class CourseRun:
    course: dict
    path: list[list[float]]
    score: dict


def make_sim(course: Course, seed: int = 0, skates: bool = False) -> duck_sim.DuckSim:
    """A duck on ``course``; with ``skates`` it wears skates, blades raised (``sim.blades``)."""
    robot = ROBOT_XML
    if skates:
        from duck_rl.skates import skates_robot_xml
        robot = skates_robot_xml(ROBOT_DIR, ROBOT_XML, f"_robot_skates_{os.getpid()}.xml")
    # The scene must sit beside the robot's meshes. Each process writes its own files, so
    # processes racing at once do not read each other's half-written scene or robot.
    scene = build_scene_xml(
        course, Path(robot),
        ROBOT_DIR / f"_course_{course.name}{'_skates' if skates else ''}_{os.getpid()}.xml",
        skates=skates,
    )
    try:
        sim = duck_sim.DuckSim(scene_xml=str(scene), seed=seed, ground_z=DECK_TOP_M)
    finally:
        scene.unlink(missing_ok=True)
        if skates:
            (ROBOT_DIR / robot).unlink(missing_ok=True)
    if skates:
        from duck_rl.skates import Blades
        sim.blades = Blades(sim.model)
    track = Track(course.to_dict())
    if track.curved:
        sim.track = track
    obstacles = MovingObstacles(course, sim.model)
    sim.on_physics_step = obstacles.update
    sim.reset()
    return sim


def run_course(
    course: Course,
    pilot: Optional[Pilot] = None,
    seed: int = 0,
    sim: Optional[duck_sim.DuckSim] = None,
    residual: Optional[duck_sim.Residual] = None,
    recorder=None,
) -> CourseRun:
    """Run until the duck finishes, falls or runs out of time.

    ``recorder`` (a ``render.ChaseRecorder``) captures a frame every ``recorder.capture_every`` control steps.
    """
    pilot = pilot or centerline_pilot()
    sim = sim or make_sim(course, seed)
    course_dict = course.to_dict()
    starts = segment_starts(course_dict)
    path: list[list[float]] = []
    every = duck_sim.CONTROL_HZ // PATH_SAMPLE_HZ
    steps = int(course.time_limit_s * duck_sim.CONTROL_HZ)
    for i in range(steps):
        sim.set_command(*pilot(sim, course))
        sim.step(residual)
        pose = sim.pose()
        if recorder is not None and i % recorder.capture_every == 0:
            recorder.capture(sim.data, (pose.x, pose.y, pose.z))
        if i % every == 0:
            path.append([round(pose.t, 2), round(pose.x, 4), round(pose.y, 4),
                         round(pose.z, 4), round(pose.yaw, 3)])
        down = verdict(course_dict, starts, pose.x, 0.0, pose.z) is not None
        if pose.x >= course.finish_x or down or abs(pose.y) > 0.4:
            if recorder is not None:
                # Keep filming a second so the fall or the splash is in the clip.
                for _ in range(duck_sim.CONTROL_HZ):
                    sim.step(residual)
                    if _ % recorder.capture_every == 0:
                        p = sim.pose()
                        recorder.capture(sim.data, (p.x, p.y, p.z))
            path.append([round(pose.t, 2), round(pose.x, 4), round(pose.y, 4),
                         round(pose.z, 4), round(pose.yaw, 3)])
            break
    return CourseRun(course_dict, path, score_run(course_dict, path))
