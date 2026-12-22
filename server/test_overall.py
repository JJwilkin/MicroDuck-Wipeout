import unittest

from overall import controls_used, overall


class OverallTests(unittest.TestCase):
    def test_ranks_come_from_hidden_races_and_course_results_from_the_showcase(self):
        ducks = [{"id": name, "status": "scored"} for name in ("slow", "b", "a", "incomplete")]
        finish = {"outcome": "finished", "time_s": 5}
        fall = {"outcome": "fell", "time_s": 1}
        timeout = {"outcome": "timed_out", "time_s": 10}
        splash = {"outcome": "splashed", "time_s": 3}
        pair = [dict(fall, n=1), dict(finish, n=0)]
        hidden = {"a": pair, "b": pair, "slow": [dict(timeout, n=0), dict(splash, n=1)], "incomplete": pair[:1]}
        shown = {name: [dict(finish, n=0, title="Showcase 1")] for name in ("a", "b", "incomplete")}
        shown["slow"] = [dict(splash, n=0, title="Showcase 1")]
        tied = {"rank": 1, "score": 45, "attempts": 2, "completion_pct": 50,
                "avg_finish_s": 5, "total_finish_s": 5, "falls": 1, "falls_per_run": 0.5,
                "results": [finish]}
        self.assertEqual(overall(ducks, hidden, [10, 20], shown, 1), {
            "rankings": [
                dict(tied, id="a"), dict(tied, id="b"),
                {"id": "slow", "rank": 3, "score": 5, "attempts": 2, "completion_pct": 0,
                 "avg_finish_s": None, "total_finish_s": None, "falls": 0, "falls_per_run": 0,
                 "results": [splash]},
            ],
            "courses": [
                {"title": "Showcase 1", "attempts": 3, "completion_pct": 66.7,
                 "avg_finish_s": 5, "total_finish_s": 10, "falls": 0, "falls_per_run": 0},
            ],
        })

    def test_reset_and_post_finish_walking_do_not_count(self):
        replay = {"frames": {"t": [0, 1, 2, 3], "skill": [["walk", "trail", "jump", "walk"]]},
                  "results": [{"duration_s": 2}], "events": [{"type": "blades", "down": True, "t": 1}]}
        self.assertEqual(controls_used(replay), {"jump", "trail", "skates"})
