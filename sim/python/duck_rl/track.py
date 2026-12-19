"""The centreline of a course, for courses that curve.

A course is laid along its centreline: ``x`` is the distance along it and ``y`` the offset
to its left. Straight segments keep their heading; a ``bend`` turns by ``size`` degrees
(positive to the left) over its ``length``. The start is the world origin, heading +x, so a
course with no bends has the same coordinates in both frames.

``Track.to_course`` maps a world point to course ``(x, y)`` and heading, which is what
scoring, pilots and senses read. The geometry builders use ``Track.start`` to place each
segment.
"""

from __future__ import annotations

import math

from duck_rl.scoring import segment_bases, segment_starts, DECK_TOP_M

#: Bends are cut into pieces of at most this turn, so an angle never wraps.
_MAX_PIECE_TURN = math.pi / 2


def turn_of(seg: dict) -> float:
    """Signed turn of a segment in radians (positive to the left)."""
    return math.radians(seg.get("size", 0.0)) if seg["type"] == "bend" else 0.0


class Track:
    def __init__(self, course: dict):
        self.course = course
        self.starts = segment_starts(course)
        self.bases, self.finish_base = segment_bases(course)
        #: (x0, length, X, Y, heading, curvature) of each straight run or bend piece.
        self.pieces: list[tuple[float, float, float, float, float, float]] = []
        #: World pose (X, Y, heading) at the start of each segment, then at the finish.
        self.poses: list[tuple[float, float, float]] = []
        X, Y, h = (self.starts[0] if self.starts else course["finish_x"]), 0.0, 0.0
        for seg, x0 in zip(course["segments"], self.starts):
            self.poses.append((X, Y, h))
            turn = turn_of(seg)
            n = max(1, math.ceil(abs(turn) / _MAX_PIECE_TURN))
            step = seg["length"] / n
            k = turn / seg["length"]
            for i in range(n):
                self.pieces.append((x0 + i * step, step, X, Y, h, k))
                X, Y, h = _advance(X, Y, h, k, step)
        self.poses.append((X, Y, h))
        self.curved = any(turn_of(s) for s in course["segments"])

    def start(self, i: int) -> tuple[float, float, float]:
        """World pose of segment ``i``'s start; ``len(segments)`` is the finish."""
        return self.poses[i]

    def at(self, x: float, y: float = 0.0) -> tuple[float, float, float]:
        """World (X, Y, heading) of course point ``(x, y)``."""
        x0, length, X, Y, h, k = self._piece(x)
        X, Y, h = _advance(X, Y, h, k, x - x0)
        return X - y * math.sin(h), Y + y * math.cos(h), h

    def curvature(self, x: float) -> float:
        """Turn per metre (rad/m, positive to the left) of the centreline at ``x``."""
        return self._piece(x)[5]

    def _piece(self, x: float):
        if not self.pieces or x < self.pieces[0][0]:
            first = self.pieces[0] if self.pieces else (self.course["finish_x"], 0, *self.poses[-1], 0.0)
            x0 = first[0]
            # The run-up is straight, ending at the first segment's start.
            return (x0, 0.0, first[2], first[3], first[4], 0.0)
        for piece in self.pieces:
            if x < piece[0] + piece[1]:
                return piece
        X, Y, h = self.poses[-1]
        return (self.course["finish_x"], 0.0, X, Y, h, 0.0)

    def _ground(self, x: float) -> float:
        for seg, x0, base in zip(self.course["segments"], self.starts, self.bases):
            if x0 <= x < x0 + seg["length"]:
                rise = seg["size"] if seg["type"] == "slope" else seg.get("rate", 0.0) if seg["type"] == "bend" else 0.0
                return DECK_TOP_M + base + rise * (x - x0)
        return DECK_TOP_M + (self.finish_base if x >= self.course["finish_x"] else 0.0)

    def to_course(self, X: float, Y: float, Z: float, yaw: float) -> tuple[float, float, float]:
        """Course ``(x, y)`` and heading relative to the centreline of a world point.

        The piece whose centreline is nearest wins, counting height too, so a course that
        passes over itself still maps a duck to the level it stands on.
        """
        if not self.curved:
            return X, Y, yaw
        X0, Y0, h0 = self.poses[0]
        X1, Y1, h1 = self.poses[-1]
        # Open-ended straight runs before the first and after the last segment.
        ends = [(-math.inf, X0, Y0, h0, self.starts[0] if self.starts else 0.0),
                (self.course["finish_x"], X1, Y1, h1, self.course["finish_x"])]
        best = None
        for x0, length, PX, PY, h, k in self.pieces:
            x, y = _project(X, Y, PX, PY, h, k)
            u = min(max(x, 0.0), length)
            x = x0 + x
            err = (x - (x0 + u)) ** 2 + y * y + (Z - self._ground(x0 + u)) ** 2
            if best is None or err < best[0]:
                best = (err, x, y, h + k * u)
        for lo, PX, PY, h, xs in ends:
            dx, dy = X - PX, Y - PY
            along = dx * math.cos(h) + dy * math.sin(h)
            across = -dx * math.sin(h) + dy * math.cos(h)
            x = xs + along
            inside = along <= 0 if lo == -math.inf else along >= 0
            if not inside:
                continue
            err = across * across + (Z - self._ground(x)) ** 2
            if err < best[0]:
                best = (err, x, across, h)
        _, x, y, h = best
        return x, y, _wrap(yaw - h)


def _advance(X: float, Y: float, h: float, k: float, s: float) -> tuple[float, float, float]:
    """Pose after ``s`` metres along a path of curvature ``k`` from ``(X, Y, h)``."""
    if abs(k) < 1e-9:
        return X + s * math.cos(h), Y + s * math.sin(h), h
    h1 = h + k * s
    return X + (math.sin(h1) - math.sin(h)) / k, Y - (math.cos(h1) - math.cos(h)) / k, h1


def _project(X: float, Y: float, PX: float, PY: float, h: float, k: float) -> tuple[float, float]:
    """Distance along and offset left of a piece starting at ``(PX, PY, h)``."""
    dx, dy = X - PX, Y - PY
    if abs(k) < 1e-9:
        return dx * math.cos(h) + dy * math.sin(h), -dx * math.sin(h) + dy * math.cos(h)
    r = 1.0 / k
    # Centre of the turn, to the left for a left turn.
    cx, cy = PX - r * math.sin(h), PY + r * math.cos(h)
    a0 = math.atan2(PY - cy, PX - cx)
    a = math.atan2(Y - cy, X - cx)
    swept = _wrap(a - a0)
    return swept * r, r - math.copysign(math.hypot(X - cx, Y - cy), r)


def _wrap(a: float) -> float:
    return (a + math.pi) % (2 * math.pi) - math.pi
