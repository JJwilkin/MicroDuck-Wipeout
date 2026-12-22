"""Race a submitted pack against the original training checkpoint, offline."""

import gzip
import json
import os
import shutil
import tempfile
import unittest
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from duck_rl.entry import load_duck, race
from duck_rl.skills import POLICIES, equip, pack, restore, slots

PILOT = Path(__file__).resolve().parents[1] / "starter/examples/course-pilot"


class MotorTests(unittest.TestCase):
    def test_ranked_replay_matches_training_checkpoint(self):
        with patch.dict(os.environ, SEASON_SECRET="test"):
            import arena
        checkpoint = POLICIES / "dash-run2-r500.onnx"
        course = arena.SHOWCASE[0]
        expected = race(load_duck(PILOT), course, kind="season", skill_files={"trail": checkpoint})
        expected["course"]["title"] = "Showcase 1"
        expected["ducks"][0]["build"]["skills"]["trail"] = "Dash"

        def download(repo, revision, local_dir, allow_patterns):
            self.assertEqual(
                (repo, revision, allow_patterns),
                ("test/racer", "a" * 40, ["manifest.json", "*.onnx", "*.skill.json", "README.md"]),
            )
            shutil.copytree(PILOT, local_dir)
            skill = local_dir / "trail.skill.json"
            skill.write_text(json.dumps(pack("trail", checkpoint, "Dash")))
            equip(local_dir, [skill])

        with (
            tempfile.TemporaryDirectory() as tmp,
            ThreadPoolExecutor(1) as pool,
            patch("huggingface_hub.snapshot_download", download),
            patch.multiple(
                arena,
                DIR=Path(tmp),
                SHOWCASE=[course],
                HIDDEN=arena.HIDDEN[:1],
                RESULTS_REPO=None,
                queue=deque(),
                state={"version": 1, "ducks": {}, "runs": {}, "hidden": {}, "entries": {}, "events": []},
            ),
        ):
            arena.enter("test/racer", "a" * 40, "test", {})
            arena.race_duck(pool, arena.queue.popleft())
            (duck,) = arena.board()["ducks"]
            self.assertEqual((duck["status"], duck["skills"]), ("scored", {"trail": "Dash"}))
            with gzip.open(Path(tmp) / "replays/test__racer/0.json.gz") as f:
                self.assertEqual(json.load(f), expected)

    def test_incompatible_builds(self):
        for drives, skills in [("joints", ["trail"]), ("skills", ["skate"])]:
            with self.assertRaises(ValueError):
                slots(dict(version=2, drives=drives, skills=skills))
        with self.assertRaises(ValueError):
            restore(dict(version=1, slot="walk", name="Tiny", weights="AAAAAA=="), "walk")
