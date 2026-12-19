#!/usr/bin/env bash
# Put the skate task into a checkout of Pollen's microduck_rl: the level task with the skate
# courses (training/skate_courses.json), the game's skates and duck_skate_env_cfg.py.
#   training/setup_skate_task.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(dirname "$HERE")"
POLLEN="${MICRODUCK_TRAIN_DIR:-$HOME/pollen-robotics/microduck_rl}"
"$HERE/setup_level_task.sh" "$HERE/skate_courses.json"
TASKS="$POLLEN/src/mjlab_microduck/tasks"
cp "$HERE/duck_skate_env_cfg.py" "$TASKS/"
cp "$ROOT/sim/python/duck_rl/skates.py" "$TASKS/duck_level/duck_rl/"
if ! grep -q DuckSkate "$TASKS/__init__.py"; then
  cat >> "$TASKS/__init__.py" <<'PY'

# Duck skate (MicroDuck Wipeout): a skating skill, blades down, on ice courses.
from .duck_skate_env_cfg import SKATE_ROBOT_CFG, DuckSkateRlCfg, make_duck_skate_env_cfg

register_mjlab_task(
    task_id="Mjlab-DuckSkate-Backlash-MicroDuck",
    env_cfg=make_backlash_variant(make_duck_skate_env_cfg(), SKATE_ROBOT_CFG),
    play_env_cfg=make_backlash_variant(make_duck_skate_env_cfg(play=True), SKATE_ROBOT_CFG),
    rl_cfg=DuckSkateRlCfg,
    runner_cls=MicroduckOnPolicyRunner,
)
PY
fi
