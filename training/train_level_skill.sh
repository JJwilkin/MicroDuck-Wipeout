#!/usr/bin/env bash
# Train a walking skill on the game's courses with Pollen's GPU trainer (mjlab, PPO).
#   WARM_CKPT=model.pt training/train_level_skill.sh [courses] [extra `train` arguments]
#
#   WHERE=hf (default)  a Hugging Face Job on your account, which Hugging Face bills.
#                       Needs HF_TOKEN with Jobs permission. FLAVOR picks the GPU (default a10g-large).
#   WHERE=here          this machine (a CUDA GPU, or very slowly on a CPU).
#
# WARM_CKPT is the checkpoint (.pt) of a walking run to start from; without it the run starts
# from Pollen's velstand walker. ITERS (default 2000) and ENVS (default 4096) size the run.
# Checkpoints land in a Hugging Face model repo named after the run; follow them on the
# levels with training/track_level_skill.py.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
COURSES="${1:-ice-slide,drill-steps-d3}"; shift || true
POLLEN="${MICRODUCK_TRAIN_DIR:-$HOME/pollen-robotics/microduck_rl}"
"$HERE/setup_level_task.sh" "$COURSES"
cd "$POLLEN"
TASKS=src/mjlab_microduck/tasks
mkdir -p checkpoints
WARM=checkpoints/warm_level.pt
if [ -n "${WARM_CKPT:-}" ]; then
  cp "$WARM_CKPT" "$WARM"
elif [ ! -s "$WARM" ]; then
  curl -sSL -o "$WARM" https://huggingface.co/pollen-robotics/microduck-training/resolve/main/bundles/velstand/8l6w5drh_3998/model_3998.pt
fi
UV_HTTP_TIMEOUT=600 uv sync -q
RUN="duck-level-$(date +%Y%m%d-%H%M)"
ARGS=(Mjlab-DuckLevel-Backlash-MicroDuck --env.scene.num-envs "${ENVS:-4096}"
      --agent.max_iterations "${ITERS:-2000}" --agent.logger tensorboard
      --init-checkpoint "$WARM" "$@")
if [ "${WHERE:-hf}" = hf ]; then
  # The job runs this checkout's committed files, so the task and courses are staged first.
  git add "$TASKS/duck_level_env_cfg.py" "$TASKS/__init__.py"
  git add -f "$TASKS/duck_level" "$WARM"
  MICRODUCK_WARM_START=1 uv run train "${ARGS[@]}" --hf-jobs --no-wandb --flavor "${FLAVOR:-a10g-large}" \
    --timeout "${TIMEOUT:-4h}" --detach --run-name "$RUN"
  echo "Run $RUN started. Follow it: python training/track_level_skill.py <hf-user>/$RUN --courses $COURSES"
else
  command -v nvidia-smi >/dev/null || ARGS+=(--gpu-ids None)
  MICRODUCK_WARM_START=1 uv run train "${ARGS[@]}"
fi
