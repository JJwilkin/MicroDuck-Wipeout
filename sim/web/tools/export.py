"""Exports the Microduck for the browser: a slim MJCF (collision hulls only), BAM
parameters, the walking policy weights, course scenes and reference rollouts."""
import contextlib, io, json, os, struct, sys
from pathlib import Path
import numpy as np, mujoco, onnx
from onnx import numpy_helper
from scipy.spatial import ConvexHull

sys.path.insert(0, "/mnt/project-files/duck-rl")
from duck_rl import sim as duck_sim
from duck_rl.course import Course, build_scene_xml
OUT = Path(sys.argv[1]); (OUT / "hull").mkdir(parents=True, exist_ok=True)
rt = duck_sim.runtime()
ROBOT_DIR = duck_sim.POLLEN_RL_DIR / "src/mjlab_microduck/robot/microduck"
os.chdir(duck_sim.POLLEN_RL_DIR)

# --- BAM edits, as rt.load_mujoco_with_bam does, but keeping the spec ---
from mjlab_microduck import bam_servos
bam_model = rt.load_bam_model(rt.BAM_KP_FW, 7.4, 0.0)
spec = mujoco.MjSpec.from_file(str(ROBOT_DIR / "robot_allcollisions_backlash.xml"))
targets = [(a, a.target) for a in spec.actuators if not a.target.startswith("passive_")]
joint_names = [j for _, j in targets]
carrier, joint_models, motor_names = bam_servos.resolve_joint_models(
    joint_names, rt.BAM_MOTOR_NAME, rt.BAM_MODEL, rt.BAM_PER_JOINT_MOTORS, default_model=bam_model)
vin = bam_model.actuator.vin
force_limit = max(vin * m.kt.value / m.R.value for m in joint_models)
carrier.actuator.kp = bam_model.actuator.kp; carrier.actuator.vin = vin
carrier.actuator.max_current = bam_model.actuator.max_current
bam_servos.vectorize_parameters(carrier, joint_models)
armature = np.broadcast_to(carrier.actuator.get_extra_inertia(), (len(targets),))
names = []
for k, (act, tgt) in enumerate(targets):
    act.set_to_motor(); act.forcelimited = True; act.forcerange = (-force_limit, force_limit)
    act.ctrllimited = False; act.gear = [1.0, 0, 0, 0, 0, 0]; names.append(act.name)
    j = next(j for j in spec.joints if j.name == tgt)
    j.damping = np.zeros((3, 1)); j.frictionloss = 0.0
    j.solref_friction = rt.BAM_STIFF_SOLREF_FRICTION; j.solimp_friction = rt.BAM_STIFF_SOLIMP_FRICTION
    j.armature = float(armature[k])
spec.option.timestep = 0.005
m0 = spec.compile()

# --- collision hulls in each mesh file's own coordinates ---
def read_stl(path):
    raw = np.fromfile(path, dtype=np.uint8)
    n = struct.unpack("<I", raw[80:84].tobytes())[0]
    rec = np.frombuffer(raw[84:84 + 50 * n].tobytes(), dtype=np.dtype([("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")]))
    return rec["v"].reshape(-1, 3).astype(float)
def write_stl(path, tris):
    with open(path, "wb") as f:
        f.write(b"\0" * 80); f.write(struct.pack("<I", len(tris)))
        for t in tris:
            f.write(struct.pack("<12fH", 0, 0, 0, *t.reshape(-1), 0))
def rotate(q, v):
    v = np.asarray(v, dtype=np.float64); out = np.zeros_like(v)
    for i in range(len(v)): mujoco.mju_rotVecQuat(out[i], v[i], np.asarray(q, dtype=np.float64))
    return out
used = set()
worst = 0
for g in list(spec.geoms):
    if g.type == mujoco.mjtGeom.mjGEOM_MESH and g.contype == 0 and g.conaffinity == 0:
        spec.delete(g)
    elif g.type == mujoco.mjtGeom.mjGEOM_MESH:
        used.add(g.meshname)
for mesh in list(spec.meshes):
    if mesh.name not in used:
        spec.delete(mesh); continue
    i = mujoco.mj_name2id(m0, mujoco.mjtObj.mjOBJ_MESH, mesh.name)
    verts = m0.mesh_vert[m0.mesh_vertadr[i]: m0.mesh_vertadr[i] + m0.mesh_vertnum[i]]
    adr = m0.mesh_graphadr[i]; nv = m0.mesh_graph[adr]
    ids = m0.mesh_graph[adr + 2 + nv: adr + 2 + 2 * nv]
    original = rotate(m0.mesh_quat[i], verts[ids]) + m0.mesh_pos[i]
    source = read_stl(ROBOT_DIR / "assets" / mesh.file)
    worst = max(worst, max(np.abs(source - p).sum(1).min() for p in original))
    hull = ConvexHull(original)
    write_stl(OUT / "hull" / (mesh.name + ".stl"), original[hull.simplices])
    mesh.file = mesh.name + ".stl"
print("hull vertices vs source STL, worst distance:", worst, "meshes:", len(used))
spec.meshdir = "hull"
for mat in list(spec.materials): pass
spec.modelfiledir = str(OUT)
slim = spec.compile()
(OUT / "robot.xml").write_text(spec.to_xml())
print("slim: nq", slim.nq, "ngeom", slim.ngeom, "nmesh", slim.nmesh, "full ngeom", m0.ngeom)

# --- BAM parameters ---
act = carrier.actuator
params = {k: np.broadcast_to(np.asarray(p.value, float), (len(names),)).tolist()
          for k, p in carrier.get_parameters().items()}
bam = dict(actuators=names, joints=joint_names, params=params, kp=act.kp, vin=act.vin,
           error_gain=act.error_gain, max_pwm=act.max_pwm, vin_drop_gain=0.1, vin_min=rt.BAM_VIN_MIN,
           flags=dict(load_dependent=carrier.load_dependent, directional=carrier.directional,
                      stribeck=carrier.stribeck, quadratic=carrier.quadratic),
           actuator_class=type(act).__name__, delay=[rt.BAM_DELAY_MIN_LAG, rt.BAM_DELAY_MAX_LAG])

# --- policy ---
model = onnx.load("/mnt/project-files/duck-rl/policies/velstand.onnx")
init = {i.name: numpy_helper.to_array(i).astype(np.float32) for i in model.graph.initializer}
meta = {p.key: p.value for p in model.metadata_props}
order = ["obs_normalizer._mean", "onnx::Div_24", "mlp.0.weight", "mlp.0.bias", "mlp.2.weight", "mlp.2.bias",
         "mlp.4.weight", "mlp.4.bias", "mlp.6.weight", "mlp.6.bias"]
elu = [n for n in model.graph.node if n.op_type == "Elu"][0]
print("elu attrs", [(a.name, a.f) for a in elu.attribute], "gemm", [(a.name, a.f, a.i) for a in model.graph.node[2].attribute])
(OUT / "policy.bin").write_bytes(b"".join(init[k].tobytes() for k in order))
policy = dict(layout=[[k, list(init[k].shape)] for k in order], joint_names=meta["joint_names"].split(","),
              default_pose=[float(rt.DEFAULT_POSE_BY_NAME[n]) for n in meta["joint_names"].split(",")])
(OUT / "duck.json").write_text(json.dumps(dict(bam=bam, policy=policy)))

# --- course scenes ---
courses = json.loads(Path("/mnt/project-files/duck-game/courses.json").read_text())
scenes = {}
tmp = OUT / "_scene.xml"
for c in courses:
    build_scene_xml(Course.from_dict(c), Path("robot.xml"), tmp)
    scenes[c["name"]] = tmp.read_text()
tmp.unlink()
(OUT / "scenes.json").write_text(json.dumps(scenes))
print("scenes bytes", (OUT / "scenes.json").stat().st_size)
