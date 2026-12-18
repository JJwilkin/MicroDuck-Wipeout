"""Exports the duck's visual meshes, decimated and grouped per body, for three.js."""
import json, sys
from pathlib import Path
import numpy as np, mujoco, fast_simplification
ROBOT = Path("/home/user/pollen-robotics/microduck_rl/src/mjlab_microduck/robot/microduck/robot_allcollisions_backlash.xml")
OUT = Path(sys.argv[1]); KEEP = float(sys.argv[2])
m = mujoco.MjModel.from_xml_path(str(ROBOT))
def rot(q, v):
    R = np.zeros(9); mujoco.mju_quat2Mat(R, np.asarray(q, float)); return v @ R.reshape(3, 3).T
bodies, blob, total = [], bytearray(), 0
for b in range(1, m.nbody):
    P, C, F, base = [], [], [], 0
    for g in range(m.ngeom):
        if m.geom_bodyid[g] != b or m.geom_type[g] != mujoco.mjtGeom.mjGEOM_MESH or m.geom_contype[g] or m.geom_conaffinity[g]:
            continue
        i = m.geom_dataid[g]
        v = m.mesh_vert[m.mesh_vertadr[i]: m.mesh_vertadr[i] + m.mesh_vertnum[i]].astype(np.float64)
        f = m.mesh_face[m.mesh_faceadr[i]: m.mesh_faceadr[i] + m.mesh_facenum[i]]
        if np.linalg.norm(v.max(0) - v.min(0)) < 0.012:
            continue  # screws and other tiny parts
        target = max(60, int(len(f) * KEEP))
        if len(f) > target:
            v = (v * 1000).astype(np.float32)
            for _ in range(3):
                if len(f) > target * 1.3:
                    v, f = fast_simplification.simplify(v, f, target_count=target, agg=7)
            v = np.asarray(v, float) / 1000
        v = rot(m.geom_quat[g], np.asarray(v, float)) + m.geom_pos[g]
        rgba = m.mat_rgba[m.geom_matid[g]] if m.geom_matid[g] >= 0 else m.geom_rgba[g]
        P.append(v); C.append(np.tile((rgba[:3] * 255).astype(np.uint8), (len(v), 1))); F.append(np.asarray(f) + base); base += len(v)
    if not P: continue
    P, C, F = np.concatenate(P).astype("<f4"), np.concatenate(C), np.concatenate(F).astype("<u4")
    pad = (-len(C) * 3) % 4
    bodies.append(dict(body=m.body(b).name, vertices=len(P), triangles=len(F)))
    blob += P.tobytes() + C.tobytes() + b"\0" * pad + F.tobytes(); total += len(F)
(OUT / "duckmesh.bin").write_bytes(blob)
(OUT / "duckmesh.json").write_text(json.dumps(bodies))
print(len(bodies), "bodies", total, "triangles", len(blob), "bytes")
print(sorted({tuple(np.round(m.mat_rgba[i][:3], 2)) for i in range(m.nmat)}))
