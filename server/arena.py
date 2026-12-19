"""The race server: finds ducks on Hugging Face, races them on the season's hidden courses and
serves the duck board (``contracts/ducks-board.md``) and every run's replay.

Ducks arrive two ways: a visitor pastes a Hugging Face link (``POST /api/enter``), or the
server finds repos tagged ``microduck-wipeout`` (checked every few minutes). Each duck races
once per commit. One duck races at a time, on ``ARENA_WORKERS`` processes.

Environment:
    SEASON_SECRET   seeds the hidden courses (required)
    RESULTS_REPO    HF dataset that keeps state.json and replays across restarts (optional)
    HF_TOKEN        write access to RESULTS_REPO
    ARENA_DIR       working folder (default /tmp/arena)
    ARENA_WORKERS   processes racing courses (default 2)
    ARENA_COURSES   race only the first N season courses (for tests)
    MICRODUCK_RL_DIR  Pollen's microduck_rl checkout (the sim needs its runtime)

Run: uvicorn arena:app --app-dir server  (with sim/python on PYTHONPATH)
"""
from __future__ import annotations

import os

os.environ.setdefault("MUJOCO_GL", "egl")

import gzip
import json
import re
import threading
import time
import traceback
from collections import deque
from concurrent.futures import ProcessPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel

import map_races
from overall import controls_used, overall
from season import season_courses

TAG = "microduck-wipeout"
DIR = Path(os.environ.get("ARENA_DIR", "/tmp/arena"))
RESULTS_REPO = os.environ.get("RESULTS_REPO")
WORKERS = int(os.environ.get("ARENA_WORKERS", "2"))
POLL_S = 300
MAX_REPO_MB = 50
MAX_PER_AUTHOR_PER_DAY = 5
REPO_ID = re.compile(r"^[A-Za-z0-9][\w.-]{0,95}/[A-Za-z0-9][\w.-]{0,95}$")
HOUSE = {
    "house/dodger-v2": ("Dodger v2", "dodge-v2", "Our reference duck: a scripted pilot on the stock "
                        "skills that times moving obstacles; tuned by CMA-ES.", ["body", "course"]),
    "house/straight-line": ("Straight Line", "centerline-v0", "Walks the middle of the deck and "
                            "never waits.", ["body", "course"]),
}

COURSES = season_courses(os.environ["SEASON_SECRET"])[: int(os.environ.get("ARENA_COURSES", "1000"))]
lock = threading.RLock()
queue: deque[str] = deque()
map_queue: deque[str] = deque()
state: dict = {"version": 1, "ducks": {}, "runs": {}, "events": []}
MAX_EVENTS = 200


def now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def event(kind: str, duck: dict, **extra) -> None:
    """Add to the live feed (``GET /api/live``); call with ``lock`` held."""
    state["events"].append({"t": now(), "type": kind, "duck": duck["id"], "name": duck["name"],
                            "author": duck["author"], "house": duck["house"], **extra})
    del state["events"][:-MAX_EVENTS]


def key(duck_id: str) -> str:
    return duck_id.replace("/", "__")


# ---------- persistence ----------
def api():
    from huggingface_hub import HfApi

    return HfApi()


def restore_controls(duck: dict) -> None:
    """Recover pre-upgrade gear and actions from archived runs without reracing."""
    used = set()
    for row in state["runs"].get(duck["id"], []):
        path = DIR / "replays" / key(duck["id"]) / f"{row['n']}.json.gz"
        try:
            with gzip.open(path, "rt") as file:
                replay = json.load(file)
            duck["gear"] = ["skates"] if replay["ducks"][0]["build"]["body"] == "skates" else []
            used.update(controls_used(replay))
        except (OSError, EOFError, ValueError, KeyError, IndexError, TypeError):
            return  # No complete record. Leave usage unknown.
    if used:
        duck["used"] = sorted(used)


def load() -> None:
    global state
    if RESULTS_REPO:
        try:
            from huggingface_hub import snapshot_download

            snapshot_download(RESULTS_REPO, repo_type="dataset", local_dir=DIR)
        except Exception:
            traceback.print_exc()
    path = DIR / "state.json"
    if path.exists():
        state = json.loads(path.read_text())
        state.setdefault("events", [])
    results = state.setdefault("map_runs", {})
    for duck in state["ducks"].values():
        if duck["status"] == "scored" and map_races.TRACKS.keys() - results.get(duck["id"], {}).keys():
            map_queue.append(duck["id"])
        if duck["status"] == "scored" and "used" not in duck:
            restore_controls(duck)
        if duck["status"] in ("found", "checking", "racing"):
            duck.update(status="found", progress={"done": 0, "total": len(COURSES)})
            queue.append(duck["id"])


def save(duck_id: Optional[str] = None) -> None:
    DIR.mkdir(parents=True, exist_ok=True)
    with lock:
        text = json.dumps(state)
    (DIR / "state.json").write_text(text)
    if not RESULTS_REPO:
        return
    patterns = ["state.json"] + ([f"replays/{key(duck_id)}/**"] if duck_id else [])
    try:
        api().upload_folder(folder_path=str(DIR), repo_id=RESULTS_REPO, repo_type="dataset",
                            allow_patterns=patterns, commit_message=f"Results: {duck_id or 'state'}")
    except Exception:
        traceback.print_exc()


# ---------- entering ----------
def parse_repo(text: str) -> str:
    text = text.strip().removeprefix("https://").removeprefix("http://")
    text = text.removeprefix("huggingface.co/").removeprefix("hf.co/")
    text = "/".join(text.split("/")[:2]).split("?")[0].split("#")[0]
    if not REPO_ID.match(text):
        raise ValueError("That is not a Hugging Face model link like https://huggingface.co/you/your-duck.")
    return text


def enter(duck_id: str, sha: str, author: str, card: dict) -> dict:
    """Queue ``duck_id`` at commit ``sha`` unless that commit already raced or is queued."""
    with lock:
        old = state["ducks"].get(duck_id)
        if old and old["commit"] == sha[:7] and old["status"] != "rejected":
            return old
        today = now()[:10]
        entered_today = sum(1 for d in state["ducks"].values()
                            if d["author"] == author and (d.get("entered_at") or "").startswith(today))
        if entered_today >= MAX_PER_AUTHOR_PER_DAY and not old:
            raise ValueError(f"{author} has entered {MAX_PER_AUTHOR_PER_DAY} ducks today; try tomorrow.")
        duck = {
            "id": duck_id, "house": False, "author": author, "name": card.get("name") or duck_id.split("/")[1],
            "about": card.get("about", ""), "commit": sha[:7], "sha": sha, "senses": [], "drives": None,
            "status": "found", "progress": {"done": 0, "total": len(COURSES)}, "rejected_reason": None,
            "rank": None, "points": None, "finished": None, "fell": None, "splashed": None, "timed_out": None,
            "weak_spots": [], "best_run": None, "worst_run": None, "raced_at": None, "entered_at": now(),
        }
        state.setdefault("map_runs", {}).pop(duck_id, None)
        state["ducks"][duck_id] = duck
        event("entered", duck)
        if duck_id not in queue:
            queue.append(duck_id)
        return duck


def enter_from_hub(duck_id: str) -> dict:
    info = api().model_info(duck_id, files_metadata=True)
    size = sum((s.size or 0) for s in info.siblings or [])
    if size > MAX_REPO_MB * 1e6:
        raise ValueError(f"The repo is over {MAX_REPO_MB} MB; a duck needs only manifest.json and its ONNX file.")
    names = {s.rfilename for s in info.siblings or []}
    if "manifest.json" not in names:
        raise ValueError("No manifest.json at the top of that repo. See starter/README.md for the duck format.")
    return enter(info.id, info.sha, info.author or info.id.split("/")[0], {})


def poll_hub() -> None:
    for model in api().list_models(filter=TAG, limit=500):
        try:
            with lock:
                known = state["ducks"].get(model.id)
            if known and known.get("sha") == model.sha:
                continue
            enter_from_hub(model.id)
        except Exception as e:
            print(f"skip {model.id}: {e}")


# ---------- racing ----------
def race_one(job: tuple[str, dict, int, Optional[str], Optional[str]]) -> dict:
    """Race one course. Only season runs need a replay file."""
    folder, course_dict, n, out, house_pilot = job
    from duck_rl.course import Course

    course = Course.from_dict(course_dict)
    if house_pilot:
        from duck_rl.pilots import load_pilot
        from duck_rl.replay import record_replay

        replay = record_replay(course, load_pilot(house_pilot), 0, duck_id=folder, label=folder,
                               pilot_name=house_pilot, kind="season")
    else:
        from duck_rl.entry import load_duck, race

        replay = race(load_duck(folder), course, 0, kind="season")
    r = replay["results"][0]
    if out is None:
        return {"outcome": r["outcome"], "points": r["points"], "time_s": r["finish_time_s"]}
    replay["course"]["title"] = f"Season course {n + 1}"
    Path(out).parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(out, "wt") as f:
        json.dump(replay, f, separators=(",", ":"))
    return {"n": n, "used": controls_used(replay), "course": course.name, "title": f"Season course {n + 1}", "outcome": r["outcome"],
            "points": round(r["points"], 1), "stuck_on": r.get("stuck_on"),
            "types": sorted({s.type for s in course.segments if s.type != "flat"}),
            "time_s": round(r.get("finish_time_s") or r["duration_s"], 2)}


def summarize(duck: dict, runs: list[dict]) -> None:
    runs.sort(key=lambda r: r["n"])
    count = lambda o: sum(r["outcome"] == o for r in runs)  # noqa: E731
    weak: dict[str, list[int]] = {}
    for r in runs:
        for obstacle in r.get("types", []):
            weak.setdefault(obstacle, [0, 0])[0] += 1
        if r["outcome"] != "finished" and r.get("stuck_on") in weak:
            weak[r["stuck_on"]][1] += 1
    best = max(runs, key=lambda r: r["points"])
    worst = min(runs, key=lambda r: r["points"])
    link = lambda r: {k: r[k] for k in ("course", "title", "outcome", "points")} | {  # noqa: E731
        "replay": f"api/replay/{duck['id']}/{r['n']}"}
    duck.update(
        points=round(sum(r["points"] for r in runs) / len(runs), 1), finished=count("finished"),
        fell=count("fell"), splashed=count("splashed"), timed_out=count("timed_out"),
        weak_spots=[{"obstacle": k, "runs": v[0], "failed": v[1]}
                    for k, v in sorted(weak.items(), key=lambda kv: -kv[1][1] / kv[1][0]) if v[1]],
        best_run=link(best), worst_run=link(worst), raced_at=now(), status="scored")


def rerank() -> None:
    scored = sorted((d for d in state["ducks"].values() if d["status"] == "scored"), key=lambda d: -d["points"])
    for i, d in enumerate(scored):
        d["rank"] = i + 1


def download(duck: dict) -> Path:
    from huggingface_hub import snapshot_download

    target = DIR / "ducks" / key(duck["id"]) / duck["sha"]
    snapshot_download(duck["id"], revision=duck["sha"], local_dir=target,
                      allow_patterns=["manifest.json", "*.onnx", "README.md"])
    return target


def race_map(pool: ProcessPoolExecutor, duck_id: str) -> None:
    """Backfill old entries and race new commits after season scoring, without touching their season runs."""
    with lock:
        duck = state["ducks"][duck_id]
        if duck["status"] != "scored":
            return
        rows = state["map_runs"].setdefault(duck_id, {})
    pilot = HOUSE[duck_id][1] if duck_id in HOUSE else None
    folder = duck_id if pilot else str(download(duck))
    jobs = {pool.submit(race_one, (folder, c.to_dict(), i, None, pilot)): name
            for i, (name, c) in enumerate(map_races.TRACKS.items()) if name not in rows}
    for job in as_completed(jobs):
        try:
            result = job.result()
        except Exception:
            traceback.print_exc()
            continue
        with lock:
            # enter() drops the old record when a newer commit is submitted.
            if state["ducks"][duck_id] is not duck:
                return
            rows[jobs[job]] = result
    save()


def race_duck(pool: ProcessPoolExecutor, duck_id: str) -> None:
    with lock:
        duck = state["ducks"][duck_id]
        duck.update(status="checking", rejected_reason=None)
    house_pilot = HOUSE[duck_id][1] if duck_id in HOUSE else None
    folder = duck_id
    if not house_pilot:
        from duck_rl.entry import DuckError, check_duck

        try:
            target = download(duck)
            checked, _ = check_duck(target)
        except DuckError as e:
            with lock:
                duck.update(status="rejected", rejected_reason=str(e))
                event("rejected", duck, reason=duck["rejected_reason"])
            save()
            return
        except Exception as e:
            with lock:
                duck.update(status="rejected", rejected_reason=f"Could not download the duck: {e}")
                event("rejected", duck, reason=duck["rejected_reason"])
            save()
            return
        folder = str(target)
        with lock:
            duck.update(name=checked.name, about=checked.about[:200], senses=checked.senses,
                        drives=checked.drives, gear=checked.gear, camera=checked.camera)
    with lock:
        duck.update(status="racing", used=[], gear=duck.get("gear", []), progress={"done": 0, "total": len(COURSES)})
        event("racing", duck, courses=len(COURSES))
        state["runs"][duck_id] = []
    out = DIR / "replays" / key(duck_id)
    jobs = [(folder, c.to_dict(), n, str(out / f"{n}.json.gz"), house_pilot) for n, c in enumerate(COURSES)]
    futures = [pool.submit(race_one, job) for job in jobs]
    for future in as_completed(futures):
        try:
            row = future.result()
        except Exception as e:
            traceback.print_exc()
            for f in futures:
                f.cancel()
            with lock:
                duck.update(status="rejected", rejected_reason=f"The duck crashed the race: {e}")
                event("rejected", duck, reason=duck["rejected_reason"])
            save()
            return
        with lock:
            duck["used"] = sorted(set(duck["used"]) | row.pop("used"))
            state["runs"][duck_id].append(row)
            duck["progress"]["done"] += 1
            event("run", duck, n=row["n"], title=row["title"], outcome=row["outcome"], points=row["points"],
                  replay=f"api/replay/{duck_id}/{row['n']}")
    with lock:
        summarize(duck, state["runs"][duck_id])
        rerank()
        map_queue.append(duck_id)
        event("scored", duck, rank=duck["rank"], points=duck["points"], finished=duck["finished"])
    save(duck_id)


def worker() -> None:
    last_poll = 0.0
    with ProcessPoolExecutor(max_workers=WORKERS) as pool:
        while True:
            if time.time() - last_poll > POLL_S:
                last_poll = time.time()
                try:
                    poll_hub()
                except Exception:
                    traceback.print_exc()
            with lock:
                pending, run = (queue, race_duck) if queue else (map_queue, race_map)
                duck_id = pending.popleft() if pending else None
            if duck_id is None:
                time.sleep(2)
                continue
            try:
                run(pool, duck_id)
            except Exception:
                traceback.print_exc()


def seed_house() -> None:
    for duck_id, (name, _, about, senses) in HOUSE.items():
        if duck_id in state["ducks"]:
            continue
        state["ducks"][duck_id] = {
            "id": duck_id, "house": True, "author": "jjwilkin", "name": name, "about": about,
            "commit": "-", "sha": "-", "senses": senses, "drives": "skills", "status": "found",
            "progress": {"done": 0, "total": len(COURSES)}, "rejected_reason": None, "rank": None,
            "points": None, "finished": None, "fell": None, "splashed": None, "timed_out": None,
            "weak_spots": [], "best_run": None, "worst_run": None, "raced_at": None, "entered_at": None,
        }
        queue.append(duck_id)


# ---------- web ----------
app = FastAPI(title="MicroDuck Wipeout race server")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET", "POST"], allow_headers=["*"])


@app.on_event("startup")
def start() -> None:
    DIR.mkdir(parents=True, exist_ok=True)
    load()
    seed_house()
    threading.Thread(target=worker, daemon=True).start()


def public(duck: dict) -> dict:
    return {k: v for k, v in duck.items() if k not in ("sha", "entered_at")}


@app.get("/api/board")
def board() -> dict:
    with lock:
        ducks = sorted(state["ducks"].values(),
                       key=lambda d: (d["status"] != "scored", d["rank"] or 0, d.get("entered_at") or ""))
        return {"version": 1, "updated": now(),
                "season": {"name": "Season 1", "courses": len(COURSES), "ends": None,
                           "baseline": "house/dodger-v2"},
                "queue": list(queue), "ducks": [public(d) for d in ducks]}


@app.get("/api/overall")
def overall_board() -> dict:
    with lock:
        snapshot = board()
        snapshot["overall"] = overall(snapshot["ducks"], state["runs"], [c.time_limit_s for c in COURSES])
        snapshot["worlds"] = map_races.standings(snapshot["ducks"], state.get("map_runs", {}))
        return snapshot


@app.get("/api/duck/{owner}/{name}")
def duck_detail(owner: str, name: str) -> dict:
    duck_id = f"{owner}/{name}"
    with lock:
        duck = state["ducks"].get(duck_id)
        if not duck:
            raise HTTPException(404, "No duck with that id has entered yet.")
        runs = sorted(state["runs"].get(duck_id, []), key=lambda r: r["n"])
        place = list(queue).index(duck_id) + 1 if duck_id in queue else None
        return {"duck": public(duck), "queue_position": place,
                "runs": [r | {"replay": f"api/replay/{duck_id}/{r['n']}"} for r in runs]}


@app.get("/api/live")
def live() -> dict:
    """The live tracker: submission counts, the duck racing now, the best so far, recent events."""
    with lock:
        ducks = list(state["ducks"].values())
        entries = [d for d in ducks if not d["house"]]
        today = now()[:10]
        racing = next((d for d in ducks if d["status"] in ("checking", "racing")), None)
        now_racing = None
        if racing:
            runs = sorted(state["runs"].get(racing["id"], []), key=lambda r: r["n"])
            now_racing = {"duck": public(racing),
                          "runs": [r | {"replay": f"api/replay/{racing['id']}/{r['n']}"} for r in runs]}
        top = sorted((d for d in ducks if d["status"] == "scored"), key=lambda d: d["rank"])[:5]
        return {
            "version": 1, "updated": now(),
            "counts": {
                "ducks": len(entries),
                "builders": len({d["author"] for d in entries}),
                "entered_today": sum((d.get("entered_at") or "").startswith(today) for d in entries),
                "races": sum(len(state["runs"].get(d["id"], [])) for d in ducks),
                "queued": len(queue),
            },
            "now_racing": now_racing,
            "top": [public(d) for d in top],
            "events": state["events"][-40:][::-1],
        }


class Entry(BaseModel):
    repo: str


@app.post("/api/enter")
def post_enter(entry: Entry) -> dict:
    try:
        duck_id = parse_repo(entry.repo)
        duck = enter_from_hub(duck_id)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    except Exception as e:  # hub errors: missing or private repo
        raise HTTPException(400, f"Could not read that repo on Hugging Face ({type(e).__name__}). "
                                 "Is it public?") from e
    return {"duck": public(duck)}


@app.get("/api/replay/{owner}/{name}/{n}")
def replay(owner: str, name: str, n: int):
    path = DIR / "replays" / key(f"{owner}/{name}") / f"{n}.json.gz"
    if not path.exists():
        raise HTTPException(404, "No replay yet.")
    return FileResponse(path, media_type="application/json", headers={"Content-Encoding": "gzip",
                                                                      "Cache-Control": "public, max-age=300"})


@app.get("/")
def root() -> JSONResponse:
    return JSONResponse({"service": "MicroDuck Wipeout race server", "board": "/api/board",
                         "site": "https://huggingface.co/spaces/jjwilkin/microduck-wipeout"})
