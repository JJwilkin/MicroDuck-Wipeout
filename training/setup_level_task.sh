#!/usr/bin/env bash
# Put the level task into a checkout of Pollen's microduck_rl, with the courses to train on.
#   training/setup_level_task.sh [courses]
# `courses` is what `wipeout.py train --courses` takes: sets (island, cup, drills, practice),
# practice course names and .json course files, joined by commas. Default: ice-slide,drill-steps-d3.
# The checkout is $MICRODUCK_TRAIN_DIR (default ~/pollen-robotics/microduck_rl), cloned if missing
# and pinned to the commit the stock skills were trained on.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(dirname "$HERE")"
COURSES="${1:-ice-slide,drill-steps-d3}"
POLLEN="${MICRODUCK_TRAIN_DIR:-$HOME/pollen-robotics/microduck_rl}"
POLLEN_COMMIT=5cb94acc14fdaeca0e0e2b20e076b18761db0aaf
if [ ! -d "$POLLEN" ]; then
  git clone https://github.com/pollen-robotics/microduck_rl "$POLLEN"
  git -C "$POLLEN" checkout -q "$POLLEN_COMMIT"
fi
TASKS="$POLLEN/src/mjlab_microduck/tasks"
mkdir -p "$TASKS/duck_level/duck_rl"
cp "$HERE/duck_level_env_cfg.py" "$TASKS/"
cp "$ROOT/sim/python/duck_rl/course.py" "$ROOT/sim/python/duck_rl/scoring.py" "$TASKS/duck_level/duck_rl/"
PYTHON="$ROOT/.venv/bin/python"; [ -x "$PYTHON" ] || PYTHON=python3
(cd "$ROOT" && PYTHONPATH=sim/python "$PYTHON" -c '
import json, sys
from duck_rl.training_run import resolve_courses
courses = resolve_courses(sys.argv[1])
json.dump(courses, open(sys.argv[2], "w"))
print("courses:", ", ".join(c.get("title", c["name"]) for c in courses))
' "$COURSES" "$TASKS/duck_level/courses.json")
if ! grep -q DuckLevel "$TASKS/__init__.py"; then
  cat >> "$TASKS/__init__.py" <<'PY'

# Duck level (MicroDuck Wipeout): a walking skill trained on the game's own courses.
from .duck_level_env_cfg import DuckLevelRlCfg, make_duck_level_env_cfg

register_mjlab_task(
    task_id="Mjlab-DuckLevel-Backlash-MicroDuck",
    env_cfg=make_backlash_variant(make_duck_level_env_cfg(), _BL_ALLCOLLISIONS),
    play_env_cfg=make_backlash_variant(make_duck_level_env_cfg(play=True), _BL_ALLCOLLISIONS),
    rl_cfg=DuckLevelRlCfg,
    runner_cls=MicroduckOnPolicyRunner,
)
PY
fi
echo "Level task ready in $POLLEN"
