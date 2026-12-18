"""Named pilots, so a test run's candidate says which one drove the duck."""

from __future__ import annotations

import json
from pathlib import Path

from duck_rl.dodge import DodgeParams, dodge_pilot
from duck_rl.run import Pilot, centerline_pilot

#: Trained settings live next to the walking policies.
TRAINED_DIR = Path(__file__).resolve().parent.parent / "policies"


def _trained_dodger(name: str) -> Pilot:
    data = json.loads((TRAINED_DIR / f"{name}.json").read_text())
    return dodge_pilot(DodgeParams(**data["params"]))


PILOTS = {
    # Walks down the middle and never looks at the obstacles.
    "centerline-v0": lambda: centerline_pilot(forward=0.25),
    # Sees the obstacles, waits for gaps and picks lanes, with hand-set knobs.
    "dodge-v1": lambda: dodge_pilot(),
    # dodge-v1 with its knobs tuned by CMA-ES on the 30 drills.
    "dodge-v2": lambda: _trained_dodger("dodge-v2"),
}


def load_pilot(name: str) -> Pilot:
    if name not in PILOTS:
        raise KeyError(f"Unknown pilot {name!r}; known: {', '.join(sorted(PILOTS))}")
    return PILOTS[name]()
