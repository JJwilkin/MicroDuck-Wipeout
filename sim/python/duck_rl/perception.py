"""What the pilot can see: the course ahead, straight from the simulator.

This is privileged perception: exact obstacle positions and the motion of each
moving part, instead of a camera. Moving obstacles follow fixed patterns
(a sweeper turns at a set rate, balls swing, paddles punch on a cycle), so
``Hazard.hits`` can also say whether one will be at a spot at a future time,
the way a person watching a sweeper can time a run past it.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from duck_rl.course import (
    DECK_HALF_WIDTH_M,
    DECK_TOP_M,
    Course,
    Segment,
    snowball_y,
    sweeper_arm_length,
)

#: Rough footprint of the duck seen from above, for collision checks.
DUCK_RADIUS_M = 0.07


def pusher_reach(seg: Segment, k: int, t: float) -> float:
    """How far paddle ``k`` sticks into the deck at time ``t``."""
    cycle = (seg.rate * t + k * 0.37) % 1.0
    return seg.size * (cycle / 0.15 if cycle < 0.15 else (1 - cycle) / 0.85)


def ball_y(seg: Segment, k: int, t: float) -> float:
    return seg.size * math.sin(2 * math.pi * seg.rate * t + k * math.pi * 0.7)


def sweeper_angle(seg: Segment, t: float) -> float:
    return seg.size * t + seg.rate


@dataclass
class Hazard:
    """One moving part that can knock the duck over."""

    kind: str
    seg: Segment
    k: int
    x: float
    side: int = 0

    @property
    def zone(self) -> tuple[float, float]:
        """The stretch of deck (x from, x to) where this part can reach the duck."""
        if self.kind == "sweeper":
            reach = sweeper_arm_length() + DUCK_RADIUS_M
        elif self.kind == "swing_ball":
            reach = 0.07 + DUCK_RADIUS_M
        elif self.kind == "snowball":
            reach = self.seg.size + DUCK_RADIUS_M
        else:
            reach = 0.05 + DUCK_RADIUS_M
        return self.x - reach - 0.05, self.x + reach + 0.05

    def hits(self, x: float, y: float, t: float, margin: float = 0.0) -> bool:
        """Whether this part comes within ``margin`` of a duck standing at (x, y) at time ``t``."""
        r = DUCK_RADIUS_M + margin
        if self.kind == "sweeper":
            angle = sweeper_angle(self.seg, t)
            length = sweeper_arm_length()
            for direction in (angle, angle + math.pi):
                ax, ay = math.cos(direction), math.sin(direction)
                along = max(0.0, min(length, (x - self.x) * ax + y * ay))
                if math.hypot(x - self.x - along * ax, y - along * ay) < r + 0.018:
                    return True
            return False
        if self.kind == "swing_ball":
            return math.hypot(x - self.x, y - ball_y(self.seg, self.k, t)) < 0.07 + r
        if self.kind == "snowball":
            return math.hypot(x - self.x, y - snowball_y(self.seg, self.k, t)) < self.seg.size + r
        paddle_y = self.side * (DECK_HALF_WIDTH_M + 0.03 - pusher_reach(self.seg, self.k, t))
        return abs(x - self.x) < 0.05 + r and abs(y - paddle_y) < 0.02 + r

    def features(self, duck_x: float, duck_y: float, t: float) -> list[float]:
        """Numbers a learned pilot reads: distance, offset and where the part is in its cycle."""
        dx = self.x - duck_x
        if self.kind == "sweeper":
            angle = sweeper_angle(self.seg, t)
            return [dx, 0.0 - duck_y, math.cos(angle), math.sin(angle), self.seg.size]
        if self.kind == "swing_ball":
            y = ball_y(self.seg, self.k, t)
            vy = 2 * math.pi * self.seg.rate * self.seg.size * math.cos(
                2 * math.pi * self.seg.rate * t + self.k * math.pi * 0.7)
            return [dx, y - duck_y, vy, 0.0, 0.0]
        if self.kind == "snowball":
            return [dx, snowball_y(self.seg, self.k, t) - duck_y, -self.seg.rate, 0.0, 0.0]
        reach = pusher_reach(self.seg, self.k, t)
        cycle = (self.seg.rate * t + self.k * 0.37) % 1.0
        return [dx, self.side * (DECK_HALF_WIDTH_M - reach) - duck_y, reach, cycle, float(self.side)]


class Perception:
    """The course as the pilot sees it."""

    def __init__(self, course: Course):
        self.course = course
        self.hazards: list[Hazard] = []
        self.spans: list[tuple[float, float, Segment]] = []
        for seg, x0 in zip(course.segments, course.segment_starts()):
            self.spans.append((x0, x0 + seg.length, seg))
            if seg.type == "sweeper":
                self.hazards.append(Hazard("sweeper", seg, 0, x0 + seg.length / 2))
            elif seg.type == "swing_ball":
                for k in range(seg.count):
                    self.hazards.append(Hazard(
                        "swing_ball", seg, k, x0 + seg.length * (k + 1) / (seg.count + 1)))
            elif seg.type == "snowball":
                for k in range(seg.count):
                    self.hazards.append(Hazard(
                        "snowball", seg, k, x0 + seg.length * (k + 1) / (seg.count + 1)))
            elif seg.type == "pusher":
                for k in range(seg.count):
                    self.hazards.append(Hazard(
                        "pusher", seg, k, x0 + seg.length * (k + 1) / (seg.count + 1),
                        side=1 if k % 2 == 0 else -1))

    def segment_at(self, x: float) -> Segment | None:
        for x0, x1, seg in self.spans:
            if x0 <= x < x1:
                return seg
        return None

    def deck_half_width(self, x: float) -> float:
        seg = self.segment_at(x)
        if seg is not None and seg.type == "beam":
            return seg.size
        return DECK_HALF_WIDTH_M

    def hazards_ahead(self, x: float, distance: float = 0.9) -> list[Hazard]:
        """Moving parts whose zone ends ahead of ``x`` and starts within ``distance``."""
        return [h for h in self.hazards if h.zone[1] > x and h.zone[0] < x + distance]

    def ground_ahead(self, x: float) -> list[float]:
        """Deck half-width and obstacle type code at 0.1, 0.25 and 0.4 m ahead."""
        codes = {"flat": 0, "steps": 1, "ramp": 2, "rubble": 3, "slick": 4, "bouncy": 5,
                 "beam": 6, "sweeper": 7, "swing_ball": 8, "turntable": 9, "pusher": 10,
                 "slope": 11, "gap": 12, "snowball": 13}
        out: list[float] = []
        for d in (0.1, 0.25, 0.4):
            seg = self.segment_at(x + d)
            out += [self.deck_half_width(x + d), codes.get(seg.type, 0) / 10 if seg else 0.0]
        return out

    def vector(self, x: float, y: float, yaw: float, t: float, n_hazards: int = 3) -> list[float]:
        """A fixed-length observation for a learned pilot."""
        obs = [y, yaw, min(self.course.finish_x - x, 2.0), DECK_TOP_M] + self.ground_ahead(x)
        ahead = self.hazards_ahead(x)[:n_hazards]
        for h in ahead:
            obs += [1.0] + h.features(x, y, t)
        obs += [0.0] * 6 * (n_hazards - len(ahead))
        return obs
