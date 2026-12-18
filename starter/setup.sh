#!/usr/bin/env bash
# Sets up a Python 3.12 environment for training and racing ducks, in .venv at the repo root.
# Needs git and uv (https://docs.astral.sh/uv/). On Linux, the camera sense also needs EGL
# (sudo apt install libegl1).
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .pollen
[ -d .pollen/microduck_rl ] || git clone --depth 1 https://github.com/pollen-robotics/microduck_rl .pollen/microduck_rl
uv venv -p 3.12 .venv
uv pip install --python .venv/bin/python mujoco onnxruntime onnx numpy scipy colorama jsonschema referencing huggingface_hub
uv pip install --python .venv/bin/python --no-deps "better-actuator-models @ git+https://github.com/Rhoban/bam.git@xl330m288t-mg-rl"
echo "Ready. Run: source .venv/bin/activate && export MICRODUCK_RL_DIR=$PWD/.pollen/microduck_rl"
