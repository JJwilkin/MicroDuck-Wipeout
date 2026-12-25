#!/usr/bin/env bash
# Put the gap-rolling task into a checkout of Pollen's microduck_rl.
# The checkout is $MICRODUCK_TRAIN_DIR (default ~/pollen-robotics/microduck_rl), cloned if missing
# and pinned to the commit the stock skills were trained on.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
POLLEN="${MICRODUCK_TRAIN_DIR:-$HOME/pollen-robotics/microduck_rl}"
POLLEN_COMMIT=5cb94acc14fdaeca0e0e2b20e076b18761db0aaf
if [ ! -d "$POLLEN" ]; then
  git clone https://github.com/pollen-robotics/microduck_rl "$POLLEN"
  git -C "$POLLEN" checkout -q "$POLLEN_COMMIT"
fi
TASKS="$POLLEN/src/mjlab_microduck/tasks"
cp "$HERE/duck_roll_env_cfg.py" "$HERE/roll_gaps.json" "$HERE/dash_run_states.pt" "$TASKS/"
if ! grep -q DuckRoll "$TASKS/__init__.py"; then
  cat >> "$TASKS/__init__.py" <<'PY'

# Duck roll (MicroDuck Wipeout): Pollen's forward roll, taught to cross open gaps.
from .duck_roll_env_cfg import DuckRollRlCfg, make_duck_roll_env_cfg

register_mjlab_task(
    task_id="Mjlab-DuckRoll-Backlash-MicroDuck",
    env_cfg=make_backlash_variant(make_duck_roll_env_cfg(), _BL_ALLCOLLISIONS),
    play_env_cfg=make_backlash_variant(make_duck_roll_env_cfg(play=True), _BL_ALLCOLLISIONS),
    rl_cfg=DuckRollRlCfg,
    runner_cls=MicroduckOnPolicyRunner,
)
PY
fi
echo "Roll task ready in $POLLEN"
