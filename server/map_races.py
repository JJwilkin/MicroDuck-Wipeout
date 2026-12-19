"""Public island trials, scored independently from the secret season."""
from statistics import mean

from duck_rl.course import drill_courses, generate_course, hill_courses, snow_peak_courses

# Keep the IDs and order of the island gates. The season generator never uses these seeds.
WORLDS = {
    "pool-party": ("Pool Party", {
        "drill-turntable-d1": "Spin Pier", "drill-steps-d1": "Coral Steps",
        "drill-sweeper-d3": "The Sweeper", "drill-swing_ball-d2": "Pendulum Point",
        "course-d1-s100": "Spring Run", "drill-pusher-d3": "Paddle Alley",
        "hill-gap": "Hilltop Leap", "ice-slide": "Glacier Slide",
    }),
    "snow-peak": ("Snow Peak", {
        "peak-base-camp": "Base Camp", "peak-mogul-meadow": "Mogul Meadow",
        "peak-snow-stairs": "Snow Stairs", "peak-ice-shelf": "Ice Shelf",
        "peak-ridge-walk": "Ridge Walk", "peak-frozen-chute": "Frozen Chute",
        "peak-crevasse": "Crevasse Crossing", "peak-summit-run": "Summit Run",
    }),
}
_specs = {c.name: c for c in [*drill_courses(), generate_course(1, 100), *hill_courses(), *snow_peak_courses()]}
TRACKS = {key: _specs[key] for _, courses in WORLDS.values() for key in courses}


def ranked(rows):
    rows.sort(key=lambda r: (-r["points"], r["id"]))
    for i, row in enumerate(rows):
        prev = rows[i - 1]
        row["rank"] = prev["rank"] if i and prev["points"] == row["points"] else i + 1
    return rows


def standings(ducks, results):
    runs = {d["id"]: results[d["id"]] for d in ducks if d["status"] == "scored" and d["id"] in results}
    boards = []
    for world, (name, courses) in WORLDS.items():
        totals = []
        for duck, record in runs.items():
            if not courses.keys() <= record.keys():
                continue
            rows = [record[key] for key in courses]
            times = [r["time_s"] for r in rows if r["outcome"] == "finished"]
            totals.append({"id": duck, "points": round(mean(r["points"] for r in rows), 2),
                           "finished": len(times), "avg_finish_s": round(mean(times), 2) if times else None})
        tracks = [{"id": key, "title": title,
                   "rankings": ranked([{"id": duck, **record[key]} for duck, record in runs.items() if key in record])}
                  for key, title in courses.items()]
        boards.append({"id": world, "name": name, "rankings": ranked(totals), "courses": tracks})
    return boards
