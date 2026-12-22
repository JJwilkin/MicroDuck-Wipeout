"""When a fall ends a run. Run: PYTHONPATH=sim/python python -m unittest discover sim/python"""

import unittest

from duck_rl.scoring import score_run

COURSE = {"segments": [{"type": "flat", "length": 3.0}], "finish_x": 3.35, "time_limit_s": 30}
UP, DOWN = 0.12, 0.06


def run(*legs):
    """Score a run made of ``(seconds, speed, trunk height)`` legs, sampled 10 times a second."""
    path, t, x = [], 0.0, 0.0
    for seconds, speed, z in legs:
        for _ in range(round(seconds * 10)):
            t, x = t + 0.1, x + speed * 0.1
            path.append([round(t, 2), round(x, 4), 0.0, z])
    return score_run(COURSE, path)


class FallTests(unittest.TestCase):
    def test_a_duck_that_gets_up_can_still_finish(self):
        self.assertEqual(run((2, 0.5, UP), (1.5, 0, DOWN), (6, 0.5, UP))["outcome"], "finished")

    def test_a_duck_can_roll_over_the_finish(self):
        self.assertEqual(run((4, 0.5, UP), (4, 0.5, DOWN))["outcome"], "finished")

    def test_lying_still_for_two_seconds_ends_the_run(self):
        result = run((2, 0.5, UP), (10, 0, DOWN))
        self.assertEqual(result["outcome"], "fell")
        self.assertAlmostEqual(result["duration_s"], 4.2, delta=0.11)

    def test_not_getting_up_for_five_seconds_ends_the_run_despite_bobbing_up(self):
        result = run((2, 0.1, UP), *[(1, 0.1, DOWN), (0.2, 0.1, UP)] * 8)
        self.assertEqual(result["outcome"], "fell")
        self.assertAlmostEqual(result["duration_s"], 7.2, delta=0.3)


if __name__ == "__main__":
    unittest.main()
