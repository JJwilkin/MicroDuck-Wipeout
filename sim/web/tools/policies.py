"""Adds the skill policies to duck.json: each ONNX MLP as base64 float32 weights.

    python tools/policies.py duck.json walk=policies/velstand.onnx jump=... sprint=...
"""
import base64, json, sys
from pathlib import Path
import numpy as np, onnx
from onnx import numpy_helper

#: Pollen's DEFAULT_POSE_BY_NAME (scripts/infer_policy.py).
HOME = dict(left_hip_yaw=0.0, left_hip_roll=-0.0873, left_hip_pitch=-0.4579, left_knee=-0.0049, left_ankle=0.4530,
            neck_pitch=0.3491, head_pitch=0.3491, head_yaw=0.0, head_roll=0.0, mouth=0.0,
            right_hip_yaw=0.0, right_hip_roll=0.0873, right_hip_pitch=0.4579, right_knee=0.0049, right_ankle=-0.4530)
ORDER = ["obs_normalizer._mean", "onnx::Div_24", "mlp.0.weight", "mlp.0.bias", "mlp.2.weight", "mlp.2.bias",
         "mlp.4.weight", "mlp.4.bias", "mlp.6.weight", "mlp.6.bias"]

path = Path(sys.argv[1])
duck = json.loads(path.read_text())
duck.pop("policy", None)
duck["policies"] = {}
for spec in sys.argv[2:]:
    name, file = spec.split("=")
    model = onnx.load(file)
    assert [n.op_type for n in model.graph.node] == ["Sub", "Div", "Gemm", "Elu", "Gemm", "Elu", "Gemm", "Elu", "Gemm"]
    init = {i.name: numpy_helper.to_array(i).astype(np.float32) for i in model.graph.initializer}
    meta = {p.key: p.value for p in model.metadata_props}
    joints = meta["joint_names"].split(",")
    duck["policies"][name] = dict(
        source=Path(file).name, layout=[[k, list(init[k].shape)] for k in ORDER], joint_names=joints,
        default_pose=[HOME[j] for j in joints],
        weights=base64.b64encode(b"".join(init[k].tobytes() for k in ORDER)).decode())
path.write_text(json.dumps(duck))
print({k: (v["source"], v["layout"][0][1]) for k, v in duck["policies"].items()}, path.stat().st_size)
