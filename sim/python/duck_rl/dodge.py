"""A pilot that looks ahead and times its run past moving obstacles.

Every few control steps it plans: for a set of "wait this long, then walk down
this lane at this speed" plans, it forecasts where the duck will be and asks
``Perception`` whether any sweeper, ball or paddle will be there at that
moment. It takes the plan that leaves soonest without a forecast hit, and
backs off when every plan gets hit. The numbers in ``DodgeParams`` are what
training tunes.
"""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass, fields

import numpy as np

from duck_rl import sim as duck_sim
from duck_rl.course import Course
from duck_rl.perception import Perception

#: Measured forward speed (m/s) for a forward command, on a flat deck.
_SPEED_FOR_COMMAND = ((0.25, 0.08), (0.3, 0.15), (0.4, 0.21), (0.5, 0.26))


def walking_speed(command: float) -> float:
    xs, ys = zip(*_SPEED_FOR_COMMAND)
    return float(np.interp(command, xs, ys))


@dataclass
class DodgeParams:
    """Knobs of the dodging pilot. Training searches over these."""

    forward: float = 0.4  # forward command when walking
    sprint: float = 0.5  # faster command the planner may pick to beat a gap
    beam_forward: float = 0.3  # forward command on the balance beam
    rough_forward: float = 0.4  # forward command on steps and rubble
    lane: float = 0.08  # how far off centre the near side lanes are (m)
    wide_lane: float = 0.15  # how far off centre the far side lanes are (m)
    hit_cost: float = 1.0  # seconds of waiting one forecast hit step is worth
    lane_cost: float = 5.0  # cost per metre off centre
    switch_cost: float = 5.0  # cost per metre of changing lane since the last plan
    back_if_hit_within: float = 0.4  # back off when every plan is hit this soon (s)
    margin: float = 0.01  # extra clearance kept from every moving part (m)
    slack: float = 0.15  # timing error the forecast allows for (s)
    speed_scale: float = 1.0  # trust in the measured speed table
    k_y: float = 3.0  # lane-keeping gain (lateral command per metre)
    k_yaw: float = 1.5  # heading gain
    max_wait: float = 6.0  # longest wait the planner considers (s)

    @classmethod
    def bounds(cls) -> dict[str, tuple[float, float]]:
        return {
            "forward": (0.3, 0.5), "sprint": (0.35, 0.6), "beam_forward": (0.25, 0.4), "rough_forward": (0.25, 0.5),
            "lane": (0.0, 0.12), "wide_lane": (0.1, 0.18), "hit_cost": (0.2, 5.0),
            "lane_cost": (0.0, 20.0), "switch_cost": (0.0, 20.0), "back_if_hit_within": (0.0, 1.0),
            "margin": (0.0, 0.06), "slack": (0.0, 0.6),
            "speed_scale": (0.7, 1.3), "k_y": (1.0, 5.0), "k_yaw": (0.5, 3.0),
            "max_wait": (2.0, 8.0),
        }

    def to_vector(self) -> np.ndarray:
        return np.array([getattr(self, f.name) for f in fields(self)])

    @classmethod
    def from_vector(cls, v) -> "DodgeParams":
        b = cls.bounds()
        return cls(**{f.name: float(np.clip(x, *b[f.name])) for f, x in zip(fields(cls), v)})

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass
class _Plan:
    wait: float
    lane: float
    command: float


class DodgePilot:
    """Callable pilot: ``pilot(sim, course) -> (vx, vy, wz)``."""

    REPLAN_EVERY = 5  # control steps (10 Hz)
    DT = 0.1  # forecast step (s)

    def __init__(self, params: DodgeParams | None = None):
        self.p = params or DodgeParams()
        self.perception: Perception | None = None
        self.course_name: str | None = None
        self.plan = _Plan(0.0, 0.0, self.p.forward)
        self.plan_t = 0.0
        self.backing = False
        self.steps = 0

    # Forecast -----------------------------------------------------------

    def _forecast_hits(self, x: float, y: float, t: float, plan: _Plan, horizon: float) -> tuple[int, float]:
        """Forecast hit count for ``plan`` and the time of the first hit (inf if none).

        The duck stands still while waiting (side-stepping to its lane if needed),
        then walks at the measured speed for the plan's command.
        """
        per = self.perception
        p = self.p
        hazards = per.hazards_ahead(x - 0.35, 1.6)
        if not hazards:
            return 0, math.inf
        v = walking_speed(plan.command) * p.speed_scale
        step = 0.05 * self.DT
        slacks = (-p.slack, 0.0, p.slack) if p.slack > 0 else (0.0,)
        hits, first = 0, math.inf
        tau = 0.0
        while tau <= horizon:
            walking = tau >= plan.wait
            target = plan.lane if per.deck_half_width(x) > 0.15 else 0.0
            if walking:
                x += v * self.DT
            elif abs(target - y) > 0.02:
                x += 0.03 * self.DT  # side-stepping creeps forward
            y += float(np.clip(target - y, -step, step))
            for h in hazards:
                z0, z1 = h.zone
                if z0 - 0.05 <= x <= z1 + 0.05 and any(
                        h.hits(x, y, t + tau + dt, p.margin) for dt in slacks):
                    hits += 1
                    first = min(first, tau)
                    break
            if walking and all(x > h.zone[1] + 0.05 for h in hazards):
                break
            tau += self.DT
        return hits, first

    def _replan(self, x: float, y: float, t: float) -> None:
        p = self.p
        lanes = sorted({0.0, p.lane, -p.lane, p.wide_lane, -p.wide_lane})
        horizon = p.max_wait + 5.0
        best = None
        wait = 0.0
        while wait <= p.max_wait + 1e-9:
            for command in (p.forward, p.sprint):
                for lane in lanes:
                    plan = _Plan(wait, lane, command)
                    hits, first = self._forecast_hits(x, y, t, plan, horizon)
                    cost = (wait + p.hit_cost * hits + p.lane_cost * abs(lane)
                            + p.switch_cost * abs(lane - self.plan.lane)
                            + (0.3 if command != p.forward else 0.0))
                    if best is None or cost < best[0]:
                        best = (cost, plan, first)
            wait += 0.2
        _, self.plan, first = best
        # A hit is coming whatever we do, and soon: step back out of reach,
        # unless already among the obstacles, where backing walks into the last one.
        inside = any(h.zone[0] < x < h.zone[1] for h in self.perception.hazards)
        self.backing = first < p.back_if_hit_within and not inside

    # Pilot --------------------------------------------------------------

    def __call__(self, sim: duck_sim.DuckSim, course: Course) -> tuple[float, float, float]:
        if self.course_name != course.name or self.perception is None:
            self.perception = Perception(course)
            self.course_name = course.name
            self.steps = 0
        pose = sim.pose()
        t = float(sim.data.time)
        if self.steps % self.REPLAN_EVERY == 0:
            self._replan(pose.x, pose.y, t)
            self.plan_t = t
        self.steps += 1
        p = self.p
        plan = self.plan
        on_beam = self.perception.deck_half_width(pose.x + 0.05) < 0.15
        lane = 0.0 if on_beam else plan.lane
        wz = float(np.clip(-p.k_yaw * pose.yaw, -1.0, 1.0))
        vy = float(np.clip(p.k_y * (lane - pose.y), -0.3, 0.3))
        if self.backing:
            return -0.3, vy, wz
        if t - self.plan_t < plan.wait - 1e-6:
            # Standing still needs a small command; side-step only to reach the lane.
            if abs(lane - pose.y) < 0.03:
                return 0.0, 0.0, wz
            return 0.0, math.copysign(0.3, lane - pose.y), wz
        ahead = self.perception.segment_at(pose.x + 0.1)
        if on_beam:
            vx = p.beam_forward
        elif ahead is not None and ahead.type in ("steps", "rubble"):
            vx = p.rough_forward
        else:
            vx = plan.command
        return vx, vy, wz


def dodge_pilot(params: DodgeParams | None = None) -> DodgePilot:
    return DodgePilot(params)
