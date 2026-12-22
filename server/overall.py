"""Read-only season comparisons. Official points and ranks stay on the original board."""


def controls_used(replay: dict) -> set[str]:
    # Frame zero is the reset pose. After the result the simulator switches back to walk.
    frames = replay["frames"]
    end = replay["results"][0]["duration_s"]
    used = {skill for t, skill in zip(frames["t"][1:], frames["skill"][0][1:]) if t <= end}
    if any(e["type"] == "blades" and e["down"] and e["t"] <= end for e in replay["events"]):
        used.add("skates")
    return used


def stats(runs: list[dict]) -> dict:
    finishes = [r["time_s"] for r in runs if r["outcome"] == "finished"]
    falls = sum(r["outcome"] == "fell" for r in runs)
    return {
        "attempts": len(runs),
        "completion_pct": round(100 * len(finishes) / len(runs), 1),
        "avg_finish_s": round(sum(finishes) / len(finishes), 2) if finishes else None,
        "total_finish_s": round(sum(finishes), 2) if finishes else None,
        "falls": falls,
        "falls_per_run": round(falls / len(runs), 3),
    }


def _complete(rows: list[dict], count: int) -> list[dict]:
    """``rows`` in race order, or nothing when the duck has not run all ``count`` races."""
    rows = sorted(rows, key=lambda r: r["n"])
    return rows if [r["n"] for r in rows] == list(range(count)) else []


def overall(ducks: list[dict], hidden: dict, limits: list[float], showcase: dict, showcase_count: int) -> dict:
    """Rank from complete hidden sets only, so every duck faces exactly the same races.

    Hidden races are served as totals. The per-course results and statistics are the showcase's.
    """
    ranked = []
    by_course = [[] for _ in range(showcase_count)]
    for duck in ducks:
        if duck["status"] != "scored":
            continue
        rows = _complete(hidden.get(duck["id"], []), len(limits))
        shown = _complete(showcase.get(duck["id"], []), showcase_count)
        if not rows or not shown:
            continue
        score = 0.0
        for row, limit in zip(rows, limits):
            if row["outcome"] == "finished":
                score += 70 + 20 * max(0, 1 - row["time_s"] / limit)
            if row["outcome"] not in ("fell", "splashed"):
                score += 10
        for row, course in zip(shown, by_course):
            course.append(row)
        ranked.append({"id": duck["id"], "score": round(score / len(rows), 2), **stats(rows),
                       "results": [{"outcome": r["outcome"], "time_s": r["time_s"]} for r in shown]})

    ranked.sort(key=lambda d: (-d["score"], d["id"]))
    for i, duck in enumerate(ranked):
        duck["rank"] = ranked[i - 1]["rank"] if i and duck["score"] == ranked[i - 1]["score"] else i + 1
    courses = [{"title": rows[0]["title"], **stats(rows)} for rows in by_course if rows]
    return {"rankings": ranked, "courses": courses}
