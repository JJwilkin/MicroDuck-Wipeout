"""Portable motor skills. Only weights cross the boundary, never a supplied graph or joint map."""

from __future__ import annotations

import base64
import json
import re
from pathlib import Path

import numpy as np
import onnx
from onnx import numpy_helper

POLICIES = Path(__file__).resolve().parents[1] / "policies"
STOCK = {
    "walk": POLICIES / "velstand.onnx",
    "trail": POLICIES / "trail-run1-r250.onnx",
    "jump": POLICIES / "jump-run1-r250.onnx",
    "skate": POLICIES / "skate-run1-r499.onnx",
    "leap": POLICIES / "leap-hill.onnx",
}
# Inference order in sim/web/duck.json.
ORDER = ["obs_normalizer._mean", "onnx::Div_24"] + [
    f"mlp.{layer}.{part}" for layer in (0, 2, 4, 6) for part in ("weight", "bias")
]


def slots(block):
    if type(block.get("version")) is not int:
        raise ValueError("Invalid duck version.")
    names = block.get("skills", [])
    if block.get("version") == 1 and "skills" not in block:
        return []
    if (
        block.get("version") != 2
        or block.get("drives") != "skills"
        or not isinstance(names, list)
        or not names
        or not all(isinstance(s, str) and s in STOCK for s in names)
        or len(set(names)) != len(names)
    ):
        raise ValueError(
            "Use version 1 without skills or version 2 with a skills pilot and unique motor slots."
        )
    if "skate" in names and "skates" not in block.get("gear", []):
        raise ValueError("A skate skill requires skates and a pilot with a blades output.")
    return names


def pack(slot, source, name):
    template = onnx.load(STOCK[slot])
    model = onnx.load(source, load_external_data=False)
    meta = {p.key: p.value for p in model.metadata_props}
    defaults = {p.key: p.value for p in template.metadata_props}
    tensors = {i.name: i for i in model.graph.initializer}
    if (
        model.graph.node != template.graph.node
        or meta.get("joint_names") != defaults["joint_names"]
        or set(tensors) != set(ORDER)
        or any(
            tensors[t.name].dims != t.dims
            or tensors[t.name].data_type != t.data_type
            or tensors[t.name].external_data
            for t in template.graph.initializer
        )
    ):
        raise ValueError(f"This export does not match the {slot} network and joint order.")
    raw = b"".join(numpy_helper.to_array(tensors[k]).astype("<f4").tobytes() for k in ORDER)
    data = dict(version=1, slot=slot, name=name, weights=base64.b64encode(raw).decode())
    restore(data, slot)
    return data


def restore(data, slot):
    """Use the same fixed MLP, joint order and observation layout as the browser."""
    if (
        not isinstance(data, dict)
        or set(data) != {"version", "slot", "name", "weights"}
        or type(data.get("version")) is not int
        or data["version"] != 1
        or data.get("slot") != slot
        or slot not in STOCK
        or not isinstance(data.get("name"), str)
        or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,47}", data["name"])
        or not isinstance(data.get("weights"), str)
        or len(data["weights"]) > 1500000
    ):
        raise ValueError(f"Invalid {slot} skill. Use wipeout.py pack-skill.")
    decoded = base64.b64decode(data["weights"], validate=True)
    if base64.b64encode(decoded).decode() != data["weights"]:
        raise ValueError(f"Invalid {slot} encoding.")
    raw = np.frombuffer(decoded, dtype="<f4")
    model = onnx.load(STOCK[slot])
    tensors = {i.name: i for i in model.graph.initializer}
    if (
        raw.size != sum(np.prod(t.dims) for t in tensors.values())
        or not np.isfinite(raw).all()
        or np.abs(raw).max() > 1000
    ):
        raise ValueError(f"Invalid {slot} weights.")
    offset = 0
    for key in ORDER:
        tensor = tensors[key]
        end = offset + int(np.prod(tensor.dims))
        arr = raw[offset:end].reshape(tensor.dims)
        if key == ORDER[1] and (arr < 1e-6).any():
            raise ValueError(f"Invalid {slot} normalization.")
        tensor.CopyFrom(numpy_helper.from_array(arr, key))
        offset = end
    return model


def read(path, slot=None):
    if not path.is_file() or path.is_symlink() or path.stat().st_size > 1500000:
        raise ValueError(f"Missing or oversized {path.name}.")
    data = json.loads(path.read_text())
    if not isinstance(data, dict) or not isinstance(data.get("slot"), str) or data["slot"] not in STOCK:
        raise ValueError("Unknown motor skill.")
    model = restore(data, slot or data["slot"])
    return data, model


def equip(folder, paths):
    """Install validated files into a new duck or a training checkpoint."""
    card = folder / "manifest.json"
    manifest = json.loads(card.read_text())
    block = manifest["wipeout"]
    names = slots(block)
    packs = [read(path)[0] for path in paths]
    added = [p["slot"] for p in packs]
    block.update(version=2, skills=[k for k in names if k not in added] + added)
    slots(block)
    for p in packs:
        (folder / (p["slot"] + ".skill.json")).write_text(json.dumps(p))
    card.write_text(json.dumps(manifest, indent=2) + "\n")
