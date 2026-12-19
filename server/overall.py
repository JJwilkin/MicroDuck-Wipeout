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


def overall(ducks: list[dict], runs: dict, limits: list[float]) -> dict:
    """Compute from complete sets only, so every duck faces exactly the same courses."""
    ranked = []
    by_course = [[] for _ in limits]
    for duck in ducks:
        if duck["status"] != "scored":
            continue
        rows = sorted(runs.get(duck["id"], []), key=lambda r: r["n"])
        if not rows or [r["n"] for r in rows] != list(range(len(limits))):
            continue
        score = 0.0
        results = []
        for row, limit, course in zip(rows, limits, by_course):
            course.append(row)
            outcome = row["outcome"]
            earned = 0.0
            if outcome == "finished":
                earned += 70 + 20 * max(0, 1 - row["time_s"] / limit)
            if outcome not in ("fell", "splashed"):
                earned += 10
            score += earned
            results.append({"outcome": outcome, "time_s": row["time_s"], "score": round(earned, 2)})
        ranked.append({"id": duck["id"], "score": round(score / len(rows), 2),
                       **stats(rows), "results": results})

    ranked.sort(key=lambda d: (-d["score"], d["id"]))
    for i, duck in enumerate(ranked):
        duck["rank"] = ranked[i - 1]["rank"] if i and duck["score"] == ranked[i - 1]["score"] else i + 1
    courses = [{"title": rows[0].get("title") or "Hidden course", **stats(rows)}
               for rows in by_course if rows]
    return {"rankings": ranked, "courses": courses}
