"""The gaps a rolling duck is trained and tested on, as data.

Each row is one try at one gap: how wide it is, how much higher or lower the far deck is, how
long the far deck is, and how the duck arrives (standing or walking, how far its toes are from
the edge, at what angle). ``roll_gaps.json`` holds two splits:

- ``train``: what ``duck_roll_env_cfg.py`` spawns from.
- ``test``: widths, arrivals and steps the trainer never sees. ``roll_bench.py`` scores a skill on
  these in the game's simulator.

Every width gets the same number of rows, so a score per width is a fair curve. Regenerate with
``python training/gap_set.py``; the same seed always writes the same file.
"""

from __future__ import annotations

import json
import random
from pathlib import Path

GAP_SET = Path(__file__).with_name("roll_gaps.json")
#: Whole centimetres are for training; the test widths sit half a centimetre between them.
TRAIN_WIDTHS_CM = range(4, 25)
TEST_WIDTHS_CM = [cm + 0.5 for cm in range(4, 24)]
TRAIN_ROWS_PER_WIDTH = 24
TEST_ROWS_PER_WIDTH = 8
#: Largest height difference between the decks (m). Half the rows are level.
STEP_M = 0.03
#: Toes to the edge when the roll starts (m); negative is over the edge.
TOE_M = (-0.01, 0.05)
HEADING_DEG = 8.0
FAR_DECK_M = (0.5, 1.0)


def gap_row(split: str, width_cm: float, index: int, rng: random.Random) -> dict:
    return {
        "id": f"{split}-{width_cm:04.1f}cm-{index:02d}",
        "gap_m": round(width_cm / 100, 4),
        "step_m": round(rng.uniform(-STEP_M, STEP_M), 3) if index % 2 else 0.0,
        "far_deck_m": round(rng.uniform(*FAR_DECK_M), 2),
        "approach": "walk" if index % 4 >= 2 else "stand",
        "toe_m": round(rng.uniform(*TOE_M), 3),
        "heading_deg": round(rng.uniform(-HEADING_DEG, HEADING_DEG), 1),
    }


def make_gap_set(seed: int = 0) -> dict:
    splits = {
        "train": (TRAIN_WIDTHS_CM, TRAIN_ROWS_PER_WIDTH),
        "test": (TEST_WIDTHS_CM, TEST_ROWS_PER_WIDTH),
    }
    gaps: dict = {"version": 1, "seed": seed}
    for split, (widths, count) in splits.items():
        rng = random.Random(f"{split}-{seed}")
        gaps[split] = [gap_row(split, width, i, rng) for width in widths for i in range(count)]
    return gaps


def main() -> None:
    gaps = make_gap_set()
    rows = [f'  "{split}": [\n' + ",\n".join(f"    {json.dumps(row)}" for row in gaps[split]) + "\n  ]"
            for split in ("train", "test")]
    GAP_SET.write_text(f'{{\n  "version": {gaps["version"]},\n  "seed": {gaps["seed"]},\n'
                       + ",\n".join(rows) + "\n}\n")
    print(f"{GAP_SET.name}: {len(gaps['train'])} training gaps, {len(gaps['test'])} test gaps")


if __name__ == "__main__":
    main()
