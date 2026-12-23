#!/usr/bin/env bash
# Export a roll checkpoint to ONNX and score it on the test gaps, in the game's simulator.
#   training/score_roll_checkpoint.sh model_500.pt out-folder
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(dirname "$HERE")"
CKPT="$(realpath "$1")"
mkdir -p "$2"
OUT="$(realpath "$2")"
export MICRODUCK_RL_DIR="${MICRODUCK_TRAIN_DIR:-$HOME/pollen-robotics/microduck_rl}"
(cd "$MICRODUCK_RL_DIR" && .venv/bin/python scripts/export.py Mjlab-DuckRoll-Backlash-MicroDuck \
  --checkpoint-file "$CKPT" --onnx-file "$OUT/roll.onnx" --device cpu)
"$ROOT/.venv/bin/python" "$HERE/roll_bench.py" "roll=$OUT/roll.onnx" --out "$OUT/bench.jsonl"
