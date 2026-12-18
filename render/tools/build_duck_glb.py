"""Packs the Microduck's visual STL meshes into one GLB, one named mesh per STL file.

  python3 tools/build_duck_glb.py <microduck_rl>/src/mjlab_microduck/robot/microduck/assets /tmp/duck-raw.glb
  pnpm exec gltf-transform weld /tmp/duck-raw.glb /tmp/duck-weld.glb
  pnpm exec gltf-transform simplify /tmp/duck-weld.glb /tmp/duck-simple.glb --ratio 0.3 --error 0.0004
  pnpm exec gltf-transform meshopt /tmp/duck-simple.glb public/microduck.glb --level medium

Only the meshes named in src/duck/mounts.json are packed. Vertices stay in each STL's own
frame; mounts.json places them on bodies. Normals are left out and rebuilt at load time.
"""
import json
import struct
import sys
from pathlib import Path

import numpy as np

assets, out = Path(sys.argv[1]), Path(sys.argv[2])
mounts = json.loads((Path(__file__).resolve().parent.parent / "src/duck/mounts.json").read_text())
names = sorted({g["mesh"] for geoms in mounts["bodies"].values() for g in geoms})

blob = bytearray()
gltf = {"asset": {"version": "2.0", "generator": "microduck-wipeout build_duck_glb.py"},
        "scene": 0, "scenes": [{"nodes": list(range(len(names)))}],
        "nodes": [], "meshes": [], "accessors": [], "bufferViews": []}
for i, name in enumerate(names):
    raw = (assets / name).read_bytes()
    count = struct.unpack("<I", raw[80:84])[0]
    facets = np.frombuffer(raw, dtype=np.dtype([("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")]),
                           count=count, offset=84)
    corners = facets["v"].reshape(-1, 3)
    verts, index = np.unique(corners, axis=0, return_inverse=True)
    verts, index = verts.astype("<f4"), index.astype("<u4").ravel()
    for data, target in ((verts.tobytes(), 34962), (index.tobytes(), 34963)):
        gltf["bufferViews"].append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(data), "target": target})
        blob += data + b"\0" * (-len(data) % 4)
    gltf["accessors"] += [
        {"bufferView": 2 * i, "componentType": 5126, "count": len(verts), "type": "VEC3",
         "min": verts.min(0).tolist(), "max": verts.max(0).tolist()},
        {"bufferView": 2 * i + 1, "componentType": 5125, "count": len(index), "type": "SCALAR"},
    ]
    gltf["meshes"].append({"name": name, "primitives": [{"attributes": {"POSITION": 2 * i}, "indices": 2 * i + 1}]})
    gltf["nodes"].append({"name": name, "mesh": i})
gltf["buffers"] = [{"byteLength": len(blob)}]
text = json.dumps(gltf, separators=(",", ":")).encode()
text += b" " * (-len(text) % 4)
out.write_bytes(struct.pack("<III", 0x46546C67, 2, 28 + len(text) + len(blob))
                + struct.pack("<II", len(text), 0x4E4F534A) + text
                + struct.pack("<II", len(blob), 0x004E4942) + bytes(blob))
print(len(names), "meshes", out.stat().st_size, "bytes")
