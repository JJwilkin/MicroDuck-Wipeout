import unittest
from unittest.mock import patch

import map_races


class MapRaceTests(unittest.TestCase):
    def test_partial_runs_count_on_courses_only_and_misses_have_no_finish_time(self):
        worlds = {"pool-party": ("Pool Party", {"pier": "Spin Pier", "steps": "Coral Steps"})}
        ducks = [{"id": name, "status": "scored"} for name in ("a", "b", "c")]
        finish = {"points": 120, "outcome": "finished", "time_s": 4}
        miss = {"points": 30, "outcome": "fell", "time_s": None}
        runs = {"a": {"pier": finish, "steps": miss}, "b": {"pier": finish},
                "c": {"pier": miss, "steps": miss}}
        with patch.object(map_races, "WORLDS", worlds):
            self.assertEqual(map_races.standings(ducks, runs), [{
                "id": "pool-party", "name": "Pool Party",
                "rankings": [
                    {"id": "a", "rank": 1, "points": 75, "finished": 1, "avg_finish_s": 4},
                    {"id": "c", "rank": 2, "points": 30, "finished": 0, "avg_finish_s": None},
                ],
                "courses": [
                    {"id": "pier", "title": "Spin Pier", "rankings": [
                        dict(finish, id="a", rank=1), dict(finish, id="b", rank=1), dict(miss, id="c", rank=3),
                    ]},
                    {"id": "steps", "title": "Coral Steps", "rankings": [
                        dict(miss, id="a", rank=1), dict(miss, id="c", rank=1),
                    ]},
                ],
            }])
