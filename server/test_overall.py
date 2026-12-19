import unittest

from overall import controls_used, overall


class OverallTests(unittest.TestCase):
    def test_same_courses_finish_times_and_tied_ranks(self):
        ducks = [{"id": name, "status": "scored"} for name in ("slow", "b", "a", "incomplete")]
        finish = {"outcome": "finished", "time_s": 5}
        fall = {"outcome": "fell", "time_s": 1}
        timeout = {"outcome": "timed_out", "time_s": 10}
        splash = {"outcome": "splashed", "time_s": 3}
        pair = [dict(fall, n=1), dict(finish, n=0)]
        runs = {"a": pair, "b": pair, "slow": [dict(timeout, n=0), dict(splash, n=1)], "incomplete": pair[:1]}
        tied = {"rank": 1, "score": 45, "attempts": 2, "completion_pct": 50,
                "avg_finish_s": 5, "total_finish_s": 5, "falls": 1, "falls_per_run": 0.5,
                "results": [dict(finish, score=90), dict(fall, score=0)]}
        self.assertEqual(overall(ducks, runs, [10, 20]), {
            "rankings": [
                dict(tied, id="a"), dict(tied, id="b"),
                {"id": "slow", "rank": 3, "score": 5, "attempts": 2, "completion_pct": 0,
                 "avg_finish_s": None, "total_finish_s": None, "falls": 0, "falls_per_run": 0,
                 "results": [dict(timeout, score=10), dict(splash, score=0)]},
            ],
            "courses": [
                {"title": "Hidden course", "attempts": 3, "completion_pct": 66.7,
                 "avg_finish_s": 5, "total_finish_s": 10, "falls": 0, "falls_per_run": 0},
                {"title": "Hidden course", "attempts": 3, "completion_pct": 0,
                 "avg_finish_s": None, "total_finish_s": None, "falls": 2, "falls_per_run": 0.667},
            ],
        })

    def test_reset_and_post_finish_walking_do_not_count(self):
        replay = {"frames": {"t": [0, 1, 2, 3], "skill": [["walk", "trail", "jump", "walk"]]},
                  "results": [{"duration_s": 2}], "events": [{"type": "blades", "down": True, "t": 1}]}
        self.assertEqual(controls_used(replay), {"jump", "trail", "skates"})
