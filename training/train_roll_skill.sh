#!/usr/bin/env bash
# Train the gap roll with Pollen's GPU trainer (mjlab, PPO).
#   training/train_roll_skill.sh [extra `train` arguments]
#
#   WHERE=hf (default)  a Hugging Face Job on your account, which Hugging Face bills.
#                       Needs HF_TOKEN with Jobs permission. FLAVOR picks the GPU (default
#                       a10g-large) and TIMEOUT caps the bill (default 2h).
#   WHERE=here          this machine (a CUDA GPU, or very slowly on a CPU).
#
# WARM_CKPT is the checkpoint (.pt) to start from; without it the run starts from Pollen's
# forward roll. ITERS (default 1500) and ENVS (default 4096) size the run. Score a checkpoint
# with training/score_roll_checkpoint.sh.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
POLLEN="${MICRODUCK_TRAIN_DIR:-$HOME/pollen-robotics/microduck_rl}"
"$HERE/setup_roll_task.sh"
cd "$POLLEN"
TASKS=src/mjlab_microduck/tasks
mkdir -p checkpoints
WARM=checkpoints/warm_roll.pt
if [ -n "${WARM_CKPT:-}" ]; then
  cp "$WARM_CKPT" "$WARM"
else
  curl -fsSL -o "$WARM" https://huggingface.co/pollen-robotics/microduck-training/resolve/main/bundles/microduck_roulade/blrqbcit_750/model_750.pt
fi
UV_HTTP_TIMEOUT=600 uv sync -q
RUN="duck-roll-$(date +%Y%m%d-%H%M)"
ARGS=(Mjlab-DuckRoll-Backlash-MicroDuck --env.scene.num-envs "${ENVS:-4096}"
      --agent.max_iterations "${ITERS:-1500}" --agent.logger tensorboard
      --init-checkpoint "$WARM" "$@")
if [ "${WHERE:-hf}" = hf ]; then
  # The job runs this checkout's committed files, so the task and its data are staged first.
  git add "$TASKS/duck_roll_env_cfg.py" "$TASKS/__init__.py"
  git add -f "$TASKS/roll_gaps.json" "$TASKS/dash_run_states.pt" "$WARM"
  MICRODUCK_WARM_START=1 uv run train "${ARGS[@]}" --hf-jobs --no-wandb --flavor "${FLAVOR:-a10g-large}" \
    --timeout "${TIMEOUT:-2h}" --detach --run-name "$RUN"
  echo "Run $RUN started."
else
  command -v nvidia-smi >/dev/null || ARGS+=(--gpu-ids None)
  MICRODUCK_WARM_START=1 WANDB_MODE=disabled uv run train "${ARGS[@]}"
fi
