#!/usr/bin/env bash
# Train a skating skill: the level trainer on the all-ice skate courses with blades down.
#   WARM_CKPT=model.pt training/train_skate_skill.sh [extra `train` arguments]
# Same switches as train_level_skill.sh (WHERE, FLAVOR, TIMEOUT, ITERS, ENVS, WARM_CKPT).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
POLLEN="${MICRODUCK_TRAIN_DIR:-$HOME/pollen-robotics/microduck_rl}"
"$HERE/setup_skate_task.sh"
cd "$POLLEN"
TASKS=src/mjlab_microduck/tasks
mkdir -p checkpoints
WARM=checkpoints/warm_skate.pt
if [ -n "${WARM_CKPT:-}" ]; then
  cp "$WARM_CKPT" "$WARM"
elif [ ! -s "$WARM" ]; then
  curl -sSL -o "$WARM" https://huggingface.co/pollen-robotics/microduck-training/resolve/main/bundles/velstand/8l6w5drh_3998/model_3998.pt
fi
# TRAIN: the trainer command; set it to an existing environment's `train` to skip `uv sync`.
if [ -z "${TRAIN:-}" ]; then
  UV_HTTP_TIMEOUT=600 uv sync -q
  TRAIN="uv run train"
fi
RUN="duck-skate-$(date +%Y%m%d-%H%M)"
ARGS=(Mjlab-DuckSkate-Backlash-MicroDuck --env.scene.num-envs "${ENVS:-4096}"
      --agent.max_iterations "${ITERS:-500}" --agent.save-interval 50 --agent.logger tensorboard
      --init-checkpoint "$WARM" "$@")
if [ "${WHERE:-hf}" = hf ]; then
  # The job runs this checkout's committed files, so the task and courses are staged first.
  git add "$TASKS/duck_level_env_cfg.py" "$TASKS/duck_skate_env_cfg.py" "$TASKS/__init__.py"
  git add -f "$TASKS/duck_level" "$WARM"
  MICRODUCK_WARM_START=1 $TRAIN "${ARGS[@]}" --hf-jobs --no-wandb --flavor "${FLAVOR:-a10g-large}" \
    --timeout "${TIMEOUT:-50m}" --detach --run-name "$RUN"
  echo "Run $RUN started. Follow it: python training/track_skate_skill.py <hf-user>/$RUN"
else
  command -v nvidia-smi >/dev/null || ARGS+=(--gpu-ids None)
  MICRODUCK_WARM_START=1 $TRAIN "${ARGS[@]}"
fi
