"""Scores one course run from its course and sampled trunk path.

Plain Python with no imports, so the same code runs locally during training
and inside a Judgment function judge (Monty).

A path is a list of [t, x, y, z] samples of the duck's trunk.
"""

DECK_TOP_M = 0.03
DECK_HALF_WIDTH_M = 0.22
#: A trunk this close to the surface under it means the duck is down.
FALL_CLEARANCE_M = 0.07
#: A fall does not end the run by itself: the duck may roll, or get up and carry on. It has
#: crashed once it lies still for MAX_STILL_S, or is not back on its feet after MAX_DOWN_S.
MAX_STILL_S = 2.0
MAX_DOWN_S = 5.0
#: Lying still means the trunk stays within this of one spot. A duck struggling to get up
#: moves further than this about every second.
STILL_RADIUS_M = 0.03
#: Back on its feet means up for this long. A tumbling duck bobs up for a moment.
STAND_S = 0.5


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

    A splash ends the run. ``fell`` means down on the deck, which ends it only once the
    duck has ``crashed``.

    Over a gap there is no surface to fall onto: a trunk below the lip is in the water.
    """
    surface, gap = _surface(course, starts, x, y)
    if abs(y) > _deck_half_width(course, starts, x) + 0.03 or z < DECK_TOP_M or (gap and z < surface):
        return "splashed"
    if not gap and z < surface + FALL_CLEARANCE_M:
        return "fell"
    return None


def track_fall(fall, down, sample):
    """The fall the duck is in after ``sample``, or None while it is on its feet.

    ``down`` is the sample's ``verdict`` and ``fall`` the previous sample's answer: when the
    duck went down, when it last came up (None while it is down), and since when it has been
    still and where. The answer only changes at a sample that matters, so a path that holds
    those samples replays to the same fall. A trunk past the deck's edge (``splashed``)
    changes nothing: the duck may only be leaning.
    """
    if down == "splashed":
        return fall
    t, x, y, z = sample[0], sample[1], sample[2], sample[3]
    if fall is None:
        return None if down is None else (t, None, t, x, y, z)
    began, up, still, sx, sy, sz = fall
    if down is not None:
        up = None
    elif up is None:
        up = t
    elif t - up >= STAND_S:
        return None
    if (x - sx) ** 2 + (y - sy) ** 2 + (z - sz) ** 2 > STILL_RADIUS_M ** 2:
        still, sx, sy, sz = t, x, y, z
    return (began, up, still, sx, sy, sz)


def crashed(fall, t):
    """Whether a duck in this ``track_fall`` state at ``t`` is out of the race."""
    return fall is not None and fall[1] is None and (t - fall[0] > MAX_DOWN_S or t - fall[2] > MAX_STILL_S)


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

    ``outcome`` is one of: finished, splashed, fell, timed_out. ``path`` must hold every
    sample at which ``track_fall`` changed, or the duck's time on the deck is misjudged.
    """
    finish_x = course["finish_x"]
    starts = segment_starts(course)

    best_x = 0.0
    finish_time = None
    outcome = "timed_out"
    end_t = 0.0
    fall = None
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
        fall = track_fall(fall, down, sample)
        if down == "splashed" or crashed(fall, t):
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
