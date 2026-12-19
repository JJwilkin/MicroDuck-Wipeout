"""A step-by-step training environment for any course: reset, act, get a reward.

The environment *is* the race. Each episode runs ``entry.race`` in a background thread, with
the environment sitting where the duck's network would be: every time the race asks the
duck what to do, ``step`` returns that question as the observation and answers it with your
action. So a duck trained here meets the same senses, skills, servo model and scoring when
it races, and each finished episode hands back the real Replay.

    env = LevelEnv([course_dict], senses=("course",), drives="skills")
    obs = env.reset()
    obs, reward, done, info = env.step({"command": [0.3, 0, 0], "skill": [0, 1, 0]})

An episode's rewards add up to the run's points (``scoring.score_run``): 100 for the whole
distance, paid as the duck advances, plus the seconds left on the clock at the finish.
"""

from __future__ import annotations

import gc
import queue
import threading
from pathlib import Path
from typing import Optional, Sequence

import numpy as np

from duck_rl.course import Course
from duck_rl.entry import Duck, race


class _Closed(Exception):
    """Raised inside the race thread to abandon an episode."""


class _Seat(Duck):
    """A duck whose network is whoever is calling ``LevelEnv.step``."""

    def bind(self, env: "LevelEnv") -> None:
        self.env = env

    def run(self, inputs: dict[str, np.ndarray]) -> dict[str, np.ndarray]:
        env = self.env
        env._asked.put(("ask", inputs, env._watch[0].sim.pose().x))
        answer = env._answers.get()
        if answer is None:
            raise _Closed
        return answer


class LevelEnv:
    """One duck on one course at a time, drawn from ``courses`` (CourseSpec dicts).

    ``senses``, ``drives``, ``camera``, ``memory`` and ``gear`` mean what they mean in a duck's manifest
    (``contracts/duck-file.md``); observations and actions are the duck's ONNX inputs and
    outputs, as dicts of arrays without the batch axis. ``repeat`` holds each action for
    that many 20 ms control steps. ``skill_files`` swaps the ONNX behind a stock skill.
    """

    def __init__(self, courses: Sequence[dict], senses: Sequence[str] = ("course",),
                 drives: str = "skills", camera: Optional[str] = None, memory: int = 0,
                 repeat: int = 1, seed: int = 0, skill_files: Optional[dict] = None,
                 gear: Sequence[str] = ()):
        self.courses = list(courses)
        self.repeat = repeat
        self.skill_files = skill_files
        self.rng = np.random.default_rng(seed)
        self.seat = _Seat(Path("."), "trainee", "", list(senses), drives,
                          (camera or "rgb") if "camera" in senses else None, memory, None,
                          list(gear))
        self.seat.bind(self)
        self.observation_shapes = self.seat.input_shapes()
        self.action_shapes = self.seat.outputs
        self._thread: Optional[threading.Thread] = None
        self._asked: queue.Queue = queue.Queue()
        self._answers: queue.Queue = queue.Queue()
        self._watch: list = []

    def reset(self, course: Optional[int] = None, seed: Optional[int] = None) -> dict[str, np.ndarray]:
        """Start a run on ``courses[course]`` (random when omitted) and return the first observation."""
        self.close()
        gc.collect()  # the last run's simulator is held in reference cycles
        index = int(self.rng.integers(len(self.courses))) if course is None else course
        spec = self.courses[index]
        self.course = spec
        seed = int(self.rng.integers(2**31)) if seed is None else seed
        self._asked, self._answers, self._watch = queue.Queue(), queue.Queue(), []
        self._best_x, self._paid = 0.0, 0.0
        asked, watch = self._asked, self._watch

        def run() -> None:
            try:
                replay = race(self.seat, Course.from_dict(spec), seed, kind=spec.get("kind"),
                              title=spec.get("title"), senses_out=watch,
                              skill_files=self.skill_files)
                asked.put(("done", replay))
            except _Closed:
                pass
            except BaseException as error:  # hand any simulator failure to the caller of step
                asked.put(("error", error))

        self._thread = threading.Thread(target=run, daemon=True)
        self._thread.start()
        message = self._next()
        if message[0] == "done":
            raise RuntimeError(f"{spec['name']} ended before the duck was asked anything")
        return message[1]

    def step(self, action: dict) -> tuple[Optional[dict], float, bool, dict]:
        """Answer the race with ``action``. Returns ``(obs, reward, done, info)``.

        When ``done``, ``obs`` is None and ``info`` has ``result`` (the scorer's verdict)
        and ``replay``.
        """
        answer = {k: np.asarray(v, dtype=np.float32) for k, v in action.items()}
        reward = 0.0
        finish_x = self.course["finish_x"]
        for _ in range(self.repeat):
            self._answers.put(answer)
            message = self._next()
            if message[0] == "done":
                result = message[1]["results"][0]
                reward += result["points"] - self._paid
                self._thread = None
                return None, reward, True, {"result": result, "replay": message[1],
                                            "course": self.course["name"]}
            x = min(message[2], finish_x)
            if x > self._best_x:
                gain = 100.0 * (x - self._best_x) / finish_x
                self._best_x, self._paid, reward = x, self._paid + gain, reward + gain
        return message[1], reward, False, {}

    def _next(self):
        message = self._asked.get()
        if message[0] == "error":
            self._thread = None
            raise message[1]
        return message

    def close(self) -> None:
        """Abandon the run in progress, if any."""
        if self._thread is not None:
            self._answers.put(None)
            self._thread.join()
            self._thread = None
