"""The hidden set stays hidden, and a new season races every duck again."""

import json
import os
import shutil
import tempfile
import unittest
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from duck_rl.scoring import segment_bases
from duck_rl.test_set import MIXED, SKILLS

with patch.dict(os.environ, SEASON_SECRET="test"):
    import arena
from season import draw_season

PILOT = Path(__file__).resolve().parents[1] / "starter/examples/course-pilot"
DUCK = "test/racer"


def fresh_state() -> dict:
    return {"version": 1, "season": arena.SEASON.fingerprint, "ducks": {}, "runs": {}, "hidden": {},
            "entries": {}, "events": []}


class SeasonTests(unittest.TestCase):
    def setUp(self):
        self.dir = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(arena, DIR=self.dir, RESULTS_REPO=None, queue=deque(), state=fresh_state()))

    def test_every_skill_is_raced_the_same_number_of_times(self):
        races = [r.skill for r in draw_season("a").hidden]
        self.assertEqual({races.count(skill) for skill in SKILLS}, {9})
        self.assertEqual(set(races), {*SKILLS, MIXED})

    def test_a_secret_always_draws_the_same_season_and_another_secret_a_new_one(self):
        self.assertEqual(draw_season("a"), draw_season("a"))
        old, new = draw_season("a"), draw_season("b")
        layouts = [{json.dumps(r.course.to_dict()["segments"]) for r in s.hidden if r.skill == MIXED}
                   for s in (old, new)]
        self.assertFalse(layouts[0] & layouts[1])

    def test_no_course_dips_below_the_deck_it_starts_on(self):
        for secret in map(str, range(100)):
            season = draw_season(secret)
            for course in season.showcase + [r.course for r in season.hidden]:
                heights, finish = segment_bases(course.to_dict())
                self.assertGreaterEqual(min(*heights, finish), 0, course)

    def test_no_endpoint_describes_a_hidden_course_or_race(self):
        hidden = arena.HIDDEN[:3]
        with ThreadPoolExecutor(1) as pool, patch.multiple(arena, SHOWCASE=arena.SHOWCASE[:1], HIDDEN=hidden), \
                patch("huggingface_hub.snapshot_download", lambda *_, local_dir, **__: shutil.copytree(PILOT, local_dir)):
            arena.enter(DUCK, "a" * 40, "test", {})
            arena.race_duck(pool, arena.queue.popleft())
            web = TestClient(arena.app)  # not entered as a context, so the worker thread stays off
            pages = {p: web.get(p).json() for p in ("/api/board", "/api/overall", "/api/live", f"/api/duck/{DUCK}")}
            replays = [web.get(f"/api/replay/{DUCK}/{n}").status_code for n in range(4)]

        duck = pages["/api/board"]["ducks"][0]
        self.assertEqual((duck["status"], duck["progress"]), ("scored", {"done": 3, "total": 3}))
        self.assertEqual(sum(s["runs"] for s in duck["skill_results"]), 3)
        self.assertEqual(replays, [200, 404, 404, 404])
        self.assertEqual([r["title"] for r in pages[f"/api/duck/{DUCK}"]["runs"]], ["Showcase 1"])
        served = json.dumps(pages)
        for race in hidden:
            self.assertNotIn(f'"{race.course.name}"', served)
        written = [p.relative_to(self.dir).as_posix() for p in self.dir.rglob("*.json.gz")]
        self.assertEqual(written, ["replays/test__racer/0.json.gz"])

    def test_a_new_season_clears_results_and_requeues_every_duck(self):
        arena.enter(DUCK, "a" * 40, "test", {})
        old = arena.state | {"season": "last season", "runs": {DUCK: [{"n": 0}]}}
        old["ducks"][DUCK] |= {"status": "scored", "rank": 1, "points": 99.0}
        (self.dir / "state.json").write_text(json.dumps(old))
        replay = self.dir / "replays/test__racer/0.json.gz"
        replay.parent.mkdir(parents=True)
        replay.write_bytes(b"")
        arena.queue.clear()

        arena.load()

        duck = arena.state["ducks"][DUCK]
        self.assertEqual((duck["status"], duck["rank"], duck["points"]), ("found", None, None))
        self.assertEqual(list(arena.queue), [DUCK])
        self.assertEqual(TestClient(arena.app).get(f"/api/replay/{DUCK}/0").status_code, 404)
        (archive,) = (self.dir / "seasons").iterdir()
        self.assertEqual(json.loads(archive.read_text()), old)

    def test_new_commits_count_towards_the_daily_entries(self):
        for n in range(arena.MAX_PER_AUTHOR_PER_DAY):
            arena.enter(DUCK, f"{n:040d}"[::-1], "test", {})
        with self.assertRaises(ValueError):
            arena.enter(DUCK, "f" * 40, "test", {})


if __name__ == "__main__":
    unittest.main()
