"""Writes src/duck/mounts.json: where each mesh of microduck.glb sits on each rigid body.

Source of truth is Pollen's MJCF (Apache-2.0), the model the replays are recorded with:
  python3 tools/gen_duck_mounts.py <microduck_rl>/src/mjlab_microduck/robot/microduck/robot_allcollisions_backlash.xml

Only visual geoms are read. Their pos and quat are in the body's own frame, which is the
frame a Replay poses, so the renderer needs no kinematics.
"""
import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

root = ET.parse(sys.argv[1]).getroot()
materials = {
    m.get("name"): [round(float(c), 4) for c in m.get("rgba").split()[:3]]
    for m in root.iter("material")
}
mounts = {}


def walk(body):
    geoms = []
    for geom in body.findall("geom"):
        if geom.get("class") != "visual" or geom.get("type") != "mesh":
            continue
        geoms.append({
            "mesh": geom.get("mesh") + ".stl",
            "pos": [float(v) for v in geom.get("pos", "0 0 0").split()],
            "quat": [float(v) for v in geom.get("quat", "1 0 0 0").split()],
            "rgb": materials.get(geom.get("material")),
        })
    if geoms:
        mounts[body.get("name")] = geoms
    for child in body.findall("body"):
        walk(child)


for top in root.find("worldbody").findall("body"):
    walk(top)

out = Path(__file__).resolve().parent.parent / "src" / "duck" / "mounts.json"
out.write_text(json.dumps({"source": "pollen-robotics/microduck_rl robot_allcollisions_backlash.xml", "bodies": mounts}, indent=1) + "\n")
print({name: len(g) for name, g in mounts.items()})
