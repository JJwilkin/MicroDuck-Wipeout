"""Folds the exported binaries into JSON, since the page can only be served text and wasm.

Run after export.py and visual.py, with the folder they wrote to.
"""
import base64, json, sys
from pathlib import Path

out = Path(sys.argv[1])
duck = json.loads((out / "duck.json").read_text())
duck["robot_xml"] = (out / "robot.xml").read_text()
duck["hulls"] = {p.name: base64.b64encode(p.read_bytes()).decode() for p in sorted((out / "hull").glob("*.stl"))}
duck["policy"]["weights"] = base64.b64encode((out / "policy.bin").read_bytes()).decode()
(out / "duck.json").write_text(json.dumps(duck))
bodies = json.loads((out / "duckmesh.json").read_text())
data = base64.b64encode((out / "duckmesh.bin").read_bytes()).decode()
(out / "duckmesh.json").write_text(json.dumps(dict(bodies=bodies, data=data)))
