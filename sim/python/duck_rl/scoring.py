"""Scores one course run from its course and sampled trunk path.

Plain Python with no imports, so the same code runs locally during training
and inside a Judgment function judge (Monty).

A path is a list of [t, x, y, z] samples of the duck's trunk.
"""

DECK_TOP_M = 0.03
DECK_HALF_WIDTH_M = 0.22
#: A trunk this close to the surface under it means the duck is down.
FALL_CLEARANCE_M = 0.07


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
    starts = []
    x = 0.35
    for seg in course["segments"]:
        starts.append(x)
        x += seg["length"]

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
        off_deck = abs(py) > _deck_half_width(course, starts, px) + 0.03
        if off_deck or pz < DECK_TOP_M:
            outcome = "splashed"
            break
        if pz < DECK_TOP_M + FALL_CLEARANCE_M:
            outcome = "fell"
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
