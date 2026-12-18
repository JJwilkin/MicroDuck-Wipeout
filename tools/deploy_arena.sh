#!/usr/bin/env bash
# Uploads the race server to its Docker Space (free CPU tier). Needs HF_TOKEN with write access.
# Secrets the Space needs (set once in its settings): SEASON_SECRET, HF_TOKEN; variable RESULTS_REPO.
set -euo pipefail
cd "$(dirname "$0")/.."
SPACE=${ARENA_SPACE:-jjwilkin/microduck-wipeout-arena}
OUT=$(mktemp -d)
mkdir -p "$OUT/sim"
cp server/Dockerfile "$OUT/Dockerfile"
cp server/SPACE.md "$OUT/README.md"
cp -r server "$OUT/server"
rm -f "$OUT/server/Dockerfile" "$OUT/server/SPACE.md"
cp -r sim/python "$OUT/sim/python"
find "$OUT" -name __pycache__ -prune -exec rm -rf {} +
HF_HUB_DISABLE_XET=1 python - "$OUT" "$SPACE" <<'PY'
import sys
from huggingface_hub import HfApi
folder, space = sys.argv[1], sys.argv[2]
api = HfApi()
api.create_repo(space, repo_type="space", space_sdk="docker", exist_ok=True)
api.upload_folder(folder_path=folder, repo_id=space, repo_type="space", commit_message="Deploy race server",
                  delete_patterns=["server/**", "sim/**"])
print(f"https://huggingface.co/spaces/{space}")
PY
