#!/usr/bin/env bash
# Builds the static Hugging Face Space into dist/site:
#   /            Watch page (site/ + Astra's renderer)
#   /play/       the browser game (sim/web)
#   /training-sample/   the sample training run the Training page opens on (astra/fixtures/site/training)
#   /data/, /replays/  leaderboard and replays from tools/make_site_data.py (site/content/)
set -euo pipefail
cd "$(dirname "$0")/.."
(cd render && pnpm install --frozen-lockfile)
(cd site && ../render/node_modules/.bin/vite build)
mkdir -p dist/site/play
cp sim/web/*.js sim/web/*.json sim/web/*.wasm sim/web/index.html dist/site/play/
[ -f site/content/data/leaderboard.json ] || PYTHONPATH=sim/python python tools/make_site_data.py
cp -r site/content/* dist/site/
[ -f dist/site/data/ducks.json ] || cp astra/fixtures/site/ducks.json dist/site/data/ducks.json
cp -r astra/fixtures/site/training dist/site/training-sample
cp space/README.md dist/site/README.md
echo "built dist/site ($(du -sh dist/site | cut -f1))"
