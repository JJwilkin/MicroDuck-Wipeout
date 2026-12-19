"""Scores one course run from its course and sampled trunk path.

Plain Python with no imports, so the same code runs locally during training
and inside a Judgment function judge (Monty).

A path is a list of [t, x, y, z] samples of the duck's trunk.
"""

DECK_TOP_M = 0.03
DECK_HALF_WIDTH_M = 0.22
#: A trunk this close to the surface under it means the duck is down.
FALL_CLEARANCE_M = 0.07


def segment_bases(course):
    """Height of each segment's start above the deck top, and the finish's.

    A ``slope`` climbs ``size * length`` (``size`` is its signed grade), a ``bend`` climbs
    ``rate * length`` while it turns, and a ``gap`` lands
    ``size`` higher than it took off; every later segment starts at that new height.
    """
    bases, z = [], 0.0
    for seg in course["segments"]:
        bases.append(z)
        if seg["type"] == "slope":
            z += seg["size"] * seg["length"]
        elif seg["type"] == "bend":
            z += seg.get("rate", 0.0) * seg["length"]
        elif seg["type"] == "gap":
            z += seg["size"]
    return bases, z


def _surface(course, starts, x, y=0.0):
    """Height of the walkable surface at ``(x, y)``, and whether there is only water under it.

    Over a gap the height is its lower lip. A banked ``slick`` sheet (``rate`` is its
    sideways grade) is level with the deck on the centre line.
    """
    bases, finish_z = segment_bases(course)
    for seg, start, base in zip(course["segments"], starts, bases):
        if start <= x < start + seg["length"]:
            if seg["type"] == "slope":
                return DECK_TOP_M + base + seg["size"] * (x - start), False
            if seg["type"] == "bend":
                return DECK_TOP_M + base + seg.get("rate", 0.0) * (x - start), False
            if seg["type"] == "gap":
                return DECK_TOP_M + base + min(seg["size"], 0.0), True
            if seg["type"] == "slick":
                return DECK_TOP_M + base + seg.get("rate", 0.0) * y, False
            return DECK_TOP_M + base, False
    return DECK_TOP_M + (finish_z if x >= course["finish_x"] else 0.0), False


def surface_under(course, x, y=0.0):
    """Height of the walkable surface at ``(x, y)``; over a gap, its lower lip."""
    return _surface(course, segment_starts(course), x, y)[0]


def verdict(course, starts, x, y, z):
    """``splashed``, ``fell`` or None for a trunk at ``(x, y, z)``.

    Over a gap there is no surface to fall onto: a trunk below the lip is in the water.
    """
    surface, gap = _surface(course, starts, x, y)
    if abs(y) > _deck_half_width(course, starts, x) + 0.03 or z < DECK_TOP_M or (gap and z < surface):
        return "splashed"
    if not gap and z < surface + FALL_CLEARANCE_M:
        return "fell"
    return None


def segment_starts(course):
    """Start x of each segment."""
    starts = []
    x = 0.35
    for seg in course["segments"]:
        starts.append(x)
        x += seg["length"]
    return starts


def _deck_half_width(course, starts, x):
    """Half-width of the walkable deck at ``x``."""
    for seg, start in zip(course["segments"], starts):
        if start <= x < start + seg["length"]:
            if seg["type"] == "beam":
                return seg["size"]
            if seg["type"] == "turntable":
                return seg["length"] / 2
    return DECK_HALF_WIDTH_M


def score_run(course, path):
    """Outcome and metrics for a run.

    ``outcome`` is one of: finished, splashed, fell, timed_out.
    """
    finish_x = course["finish_x"]
    starts = segment_starts(course)

    best_x = 0.0
    finish_time = None
    outcome = "timed_out"
    end_t = 0.0
    for sample in path:
        t, px, py, pz = sample[0], sample[1], sample[2], sample[3]
        end_t = t
        if px > best_x:
            best_x = px
        if px >= finish_x:
            finish_time = t
            outcome = "finished"
            break
        down = verdict(course, starts, px, py, pz)
        if down is not None:
            outcome = down
            break

    progress = min(best_x, finish_x) / finish_x if finish_x > 0 else 0.0
    obstacles = [s for s in course["segments"] if s["type"] != "flat"]
    cleared = 0
    for seg, start in zip(course["segments"], starts):
        if seg["type"] != "flat" and best_x >= start + seg["length"]:
            cleared += 1
    stuck_on = None
    if outcome != "finished":
        for seg, start in zip(course["segments"], starts):
            if start <= best_x < start + seg["length"] + 0.15 and seg["type"] != "flat":
                stuck_on = seg["type"]

    # Higher is better: finishing dominates, then speed, then distance.
    if finish_time is not None:
        points = 100.0 + max(0.0, course["time_limit_s"] - finish_time)
    else:
        points = 100.0 * progress
    return {
        "outcome": outcome,
        "finished": finish_time is not None,
        "finish_time_s": finish_time,
        "progress": round(progress, 4),
        "obstacles_cleared": cleared,
        "obstacles_total": len(obstacles),
        "stuck_on": stuck_on,
        "points": round(points, 2),
        "duration_s": round(end_t, 2),
    }
