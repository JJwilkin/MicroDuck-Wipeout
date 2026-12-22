"""A training run on disk: which courses, every checkpoint's result on each, and its replays.

The layout is in ``contracts/training-run.md``. Any trainer can keep one: create the run,
call ``record`` with a duck folder whenever there is a checkpoint worth looking at, and
``finish`` at the end. ``record`` races the checkpoint on every course of the run with the
server's simulator and scorer, so the numbers mean the same as on the leaderboard.

Runs live in a folder (``runs/`` by default), one sub-folder each, with an ``index.json``
beside them. With ``hub`` set, the same files are mirrored to a Hugging Face dataset, which
is where the Training page and ``wipeout runs --hub`` read them from.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import socket
import time
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

ROOT = Path(__file__).resolve().parents[3]
PRACTICE = ROOT / "sim" / "web" / "courses.json"
BASELINE = ROOT / "starter" / "baseline-dodge-v2.json"
RUNS = Path("runs")
#: The eight courses of the island map, with the names the island gives them.
ISLAND = {
    "drill-turntable-d1": "Spin Pier", "drill-steps-d1": "Coral Steps",
    "drill-sweeper-d3": "The Sweeper", "drill-swing_ball-d2": "Pendulum Point",
    "course-d1-s100": "Spring Run", "drill-pusher-d3": "Paddle Alley",
    "hill-gap": "Hilltop Leap", "ice-slide": "Glacier Slide",
}
#: The eight courses of Snow Peak, the mountain world, with the names the mountain gives them.
PEAK = {
    "peak-base-camp": "Base Camp", "peak-mogul-meadow": "Mogul Meadow",
    "peak-snow-stairs": "Snow Stairs", "peak-ice-shelf": "Ice Shelf",
    "peak-ridge-walk": "Ridge Walk", "peak-frozen-chute": "Frozen Chute",
    "peak-crevasse": "Crevasse Crossing", "peak-summit-run": "Summit Run",
}
CUP = ["course-d1-s100", "course-d1-s103", "course-d1-s124", "course-d1-s106", "course-d1-s118",
       "course-d1-s115", "course-d1-s121", "course-d2-s101", "course-d2-s122", "course-d1-s109",
       "course-d2-s113", "course-d2-s107"]


def cores() -> int:
    """How many races to run at once: the cores this machine, or this Hugging Face job, really has.

    Inside a job Python counts the whole host (64 for an 8-core job), and that many races run out of
    memory. Hugging Face puts the job's share in CPU_CORES.
    """
    return max(1, int(float(os.environ.get("CPU_CORES") or os.cpu_count() or 1)))


def now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def resolve_courses(which: str) -> list[dict]:
    """CourseSpec dicts for a comma-separated mix of sets, practice course names and files.

    Sets are ``island``, ``peak``, ``cup``, ``drills`` and ``practice``, and ``test``: new
    courses like the season's hidden ones (``test:7`` draws others). A part ending in ``.json`` is
    a file holding one CourseSpec or a list of them, such as a course saved by the playground.
    """
    practice = {c["name"]: c for c in json.loads(PRACTICE.read_text())}
    found: dict[str, dict] = {}
    for part in filter(None, (p.strip() for p in which.split(","))):
        if part.endswith(".json"):
            loaded = json.loads(Path(part).read_text())
            specs = loaded if isinstance(loaded, list) else [loaded]
        elif part == "island":
            specs = [practice[name] | {"title": title} for name, title in ISLAND.items()]
        elif part == "peak":
            specs = [practice[name] | {"title": title} for name, title in PEAK.items()]
        elif part == "cup":
            specs = [practice[name] for name in CUP]
        elif part == "drills":
            specs = [c for name, c in practice.items() if name.startswith("drill-")]
        elif part == "test" or part.startswith("test:"):
            from duck_rl.replay import course_spec
            from duck_rl.test_set import test_set

            specs = [course_spec(c, "season") for _, c in test_set(part.removeprefix("test").lstrip(":") or "0")]
        elif part == "practice":
            specs = list(practice.values())
        elif part in practice:
            specs = [practice[part]]
        else:
            raise ValueError(f"{part!r} is not a course set, a practice course or a .json file")
        for spec in specs:
            found.setdefault(spec["name"], spec)
    if not found:
        raise ValueError("no courses given")
    return list(found.values())


def _race(job: tuple) -> dict:
    folder, spec, seed, skill_files = job
    from duck_rl.course import Course
    from duck_rl.entry import load_duck, race

    return race(load_duck(folder), Course.from_dict(spec), seed, kind=spec.get("kind"),
                title=spec.get("title"), skill_files=skill_files)


class TrainingRun:
    """One run's folder. ``create`` starts one, ``TrainingRun(folder)`` reopens it."""

    def __init__(self, folder: Path | str):
        self.folder = Path(folder)
        self.meta: dict = json.loads((self.folder / "run.json").read_text())
        self.courses: list[dict] = json.loads((self.folder / "courses.json").read_text())
        self._began = time.time() - (self.rows()[-1]["elapsed_s"] if self.rows() else 0.0)

    @classmethod
    def create(cls, name: str, method: str, courses: list[dict], senses: list[str], drives: str,
               config: Optional[dict] = None, root: Path | str = RUNS,
               hub: Optional[str] = None) -> "TrainingRun":
        slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "duck"
        run_id = f"{slug}-{datetime.now(timezone.utc):%Y%m%d-%H%M%S}"
        folder = Path(root) / run_id
        folder.mkdir(parents=True)
        baseline = json.loads(BASELINE.read_text()) if BASELINE.exists() else {}
        meta = {
            "version": 1, "id": run_id, "name": name, "method": method,
            "senses": senses, "drives": drives, "status": "running",
            "started_at": now(), "updated_at": now(),
            "host": socket.gethostname(), "pid": os.getpid(), "hub": hub, "job": None,
            "levels": [{
                "id": c["name"], "title": c.get("title", c["name"]),
                "obstacles": [s["type"] for s in c["segments"] if s["type"] != "flat"],
                "time_limit_s": c["time_limit_s"],
                "reference_points": baseline.get(c["name"], {}).get("points"),
            } for c in courses],
            "config": config or {}, "checkpoints": 0, "best": None,
        }
        (folder / "courses.json").write_text(json.dumps(courses))
        (folder / "run.json").write_text(json.dumps(meta, indent=1))
        (folder / "progress.jsonl").write_text("")
        run = cls(folder)
        run._save()
        return run

    def rows(self) -> list[dict]:
        text = (self.folder / "progress.jsonl").read_text()
        return [json.loads(line) for line in text.splitlines() if line.strip()]

    def stop_requested(self) -> bool:
        return (self.folder / "stop").exists()

    def record(self, duck: Path | str, steps: int, train: Optional[dict] = None,
               seeds: int = 3, skill_files: Optional[dict] = None,
               pool: Optional[ProcessPoolExecutor] = None) -> dict:
        """Keep ``duck`` as the next checkpoint and race it ``seeds`` times on every course.

        Returns the row appended to ``progress.jsonl``. A replay is kept for a course when its
        outcome changes or its points beat every earlier checkpoint's; otherwise the row points
        at the replay already kept.
        """
        rows = self.rows()
        number = len(rows)
        tag = f"c{number:04d}"
        kept = self.folder / "checkpoints" / tag
        if Path(duck).resolve() != kept.resolve():
            shutil.copytree(duck, kept, dirs_exist_ok=True)
        skills = {k: str(Path(v).resolve()) for k, v in (skill_files or {}).items()} or None
        jobs = [(str(kept), spec, seed, skills) for spec in self.courses for seed in range(seeds)]
        own_pool = pool or ProcessPoolExecutor()
        try:
            replays = list(own_pool.map(_race, jobs))
        finally:
            if pool is None:
                own_pool.shutdown()
        levels: dict[str, dict] = {}
        for i, spec in enumerate(self.courses):
            mine = replays[i * seeds:(i + 1) * seeds]
            results = [r["results"][0] for r in mine]
            finished = sum(r["outcome"] == "finished" for r in results)
            failed = [r for r in results if r["outcome"] != "finished"]
            times = [r["finish_time_s"] for r in results if r["finish_time_s"] is not None]
            level = {
                "points": round(sum(r["points"] for r in results) / seeds, 2),
                "finished": finished, "runs": seeds,
                "outcome": results[0]["outcome"],
                "progress": round(sum(r["progress"] for r in results) / seeds, 4),
                "finish_time_s": round(min(times), 2) if times else None,
                "stuck_on": failed[0]["stuck_on"] if failed else None,
            }
            before = [row["levels"][spec["name"]] for row in rows if spec["name"] in row["levels"]]
            new_best = not before or level["points"] > max(b["points"] for b in before) + 1.0
            if new_best or before[-1]["outcome"] != level["outcome"]:
                path = Path("replays") / tag / f"{spec['name']}.replay.json"
                (self.folder / path).parent.mkdir(parents=True, exist_ok=True)
                (self.folder / path).write_text(json.dumps(mine[0], separators=(",", ":")))
                level["replay"] = path.as_posix()
            else:
                level["replay"] = before[-1]["replay"]
            levels[spec["name"]] = level
        row = {
            "checkpoint": number, "steps": int(steps), "at": now(),
            "elapsed_s": round(time.time() - self._began, 1),
            "mean_points": round(sum(v["points"] for v in levels.values()) / len(levels), 2),
            "finished": sum(v["finished"] == v["runs"] for v in levels.values()),
            "train": train or {}, "levels": levels,
        }
        with (self.folder / "progress.jsonl").open("a") as out:
            out.write(json.dumps(row, separators=(",", ":")) + "\n")
        self.meta["checkpoints"] = number + 1
        best = self.meta["best"]
        if best is None or row["mean_points"] > best["mean_points"]:
            self.meta["best"] = {k: row[k] for k in ("checkpoint", "mean_points", "finished")}
            shutil.copytree(kept, self.folder / "best", dirs_exist_ok=True)
        self._save()
        return row

    def finish(self, status: str = "done") -> None:
        """Mark the run ``done``, ``stopped`` or ``failed``."""
        self.meta["status"] = status
        (self.folder / "stop").unlink(missing_ok=True)
        self._save()

    def _save(self) -> None:
        self.meta["updated_at"] = now()
        (self.folder / "run.json").write_text(json.dumps(self.meta, indent=1))
        write_index(self.folder.parent)
        if self.meta.get("hub"):
            push(self.folder, self.meta["hub"])


def summary(meta: dict) -> dict:
    """The part of ``run.json`` that ``index.json`` lists."""
    keys = ("id", "name", "method", "senses", "drives", "status", "started_at", "updated_at",
            "checkpoints", "best", "job")
    return {k: meta.get(k) for k in keys} | {"levels": len(meta["levels"])}


def write_index(root: Path) -> list[dict]:
    """Rewrite ``index.json`` from the runs in ``root``, newest first."""
    metas = [json.loads(p.read_text()) for p in root.glob("*/run.json")]
    runs = sorted((summary(m) for m in metas), key=lambda r: r["started_at"], reverse=True)
    (root / "index.json").write_text(json.dumps({"version": 1, "runs": runs}, indent=1))
    return runs


def alive(meta: dict) -> bool:
    """Whether a local run marked ``running`` still has its process on this machine."""
    if meta.get("host") != socket.gethostname():
        return True
    try:
        os.kill(meta["pid"], 0)
    except (OSError, TypeError):
        return False
    return True


def push(folder: Path, repo: str) -> None:
    """Mirror one run folder to the dataset ``repo`` and merge it into the dataset's index."""
    from huggingface_hub import HfApi, hf_hub_download
    from huggingface_hub.errors import EntryNotFoundError

    api = HfApi()
    api.upload_folder(folder_path=str(folder), path_in_repo=folder.name, repo_id=repo,
                      repo_type="dataset", commit_message=f"Training run {folder.name}",
                      ignore_patterns=["stop"])
    try:
        listed = json.loads(Path(hf_hub_download(repo, "index.json", repo_type="dataset",
                                                 force_download=True)).read_text())["runs"]
    except EntryNotFoundError:
        listed = []
    mine = summary(json.loads((folder / "run.json").read_text()))
    runs = sorted([r for r in listed if r["id"] != mine["id"]] + [mine],
                  key=lambda r: r["started_at"], reverse=True)
    api.upload_file(path_or_fileobj=json.dumps({"version": 1, "runs": runs}, indent=1).encode(),
                    path_in_repo="index.json", repo_id=repo, repo_type="dataset",
                    commit_message=f"Index {folder.name}")


def pull(repo: str, run_id: str, root: Path | str = RUNS) -> Path:
    """Download one run from the dataset ``repo`` into ``root`` and return its folder."""
    from huggingface_hub import snapshot_download

    snapshot_download(repo, repo_type="dataset", allow_patterns=[f"{run_id}/*"], local_dir=str(root))
    return Path(root) / run_id
