# Lab motor skills

These are weight-only exports of the project's existing training checkpoints. Leap is an
experimental jump. It has yet to clear the long gap. Regenerate from the repository root
in a fresh output directory with the starter environment active.

```sh
python starter/wipeout.py pack-skill trail sim/python/policies/dash-run2-r500.onnx --name Dash --out dash.skill.json
python starter/wipeout.py pack-skill jump sim/python/policies/leap-run1-r1750.onnx --name Leap --out leap.skill.json
```
