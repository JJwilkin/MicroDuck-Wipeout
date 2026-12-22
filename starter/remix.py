"""Start training from a duck somebody already made: fetch it, and read a pilot out of its network.

A published duck carries a network, not a trainer's state. A pilot this trainer exported is read
back exactly. ``train_level`` teaches a copy to imitate any other pilot before training goes on.
"""
from __future__ import annotations

import re
from pathlib import Path

import numpy as np

#: The senses a pilot here can read. It has no camera and no memory.
SENSES = ("course", "terrain", "body", "surface")


def fetch(source: str, into: Path) -> tuple[Path, str]:
    """The duck's folder, and the source pinned to a commit.

    ``source`` is a local duck folder, or a public model as ``owner/name`` or ``owner/name@commit``.
    """
    if (Path(source) / "manifest.json").exists():
        return Path(source), str(Path(source).resolve())
    match = re.fullmatch(r"([\w-]+/[\w-][\w.-]*)(?:@(\w+))?", source)
    if not match:
        raise SystemExit(f"{source!r} is not a duck folder or a Hugging Face model (owner/name).")
    from huggingface_hub import HfApi, snapshot_download

    repo, commit = match.groups()
    commit = commit or HfApi().model_info(repo).sha
    folder = snapshot_download(repo, revision=commit, local_dir=str(into),
                               allow_patterns=["manifest.json", "*.onnx", "*.skill.json"])
    return Path(folder), f"{repo}@{commit}"


def load(folder: Path):
    """The checked duck. Stops with the reason when a pilot cannot be trained on top of it."""
    from duck_rl.entry import DuckError, check_duck

    try:
        duck, _ = check_duck(folder)
    except DuckError as error:
        raise SystemExit(f"That duck does not pass its checks: {error}") from error
    if duck.drives != "skills":
        raise SystemExit(f"{duck.name} moves its own joints. Only ducks that pick skills can be trained here.")
    if set(duck.senses) - set(SENSES) or duck.memory:
        raise SystemExit(f"{duck.name} uses a camera or a memory, which this trainer cannot train.")
    if len(duck.run({s: np.zeros(n) for s, (n,) in duck.input_shapes().items()})["skill"]) != 3:
        raise SystemExit(f"{duck.name} also picks the leap skill, which this trainer does not have yet.")
    return duck


def read_pilot(duck, params: dict, forward) -> dict | None:
    """``params`` with the duck's policy in place, or None when another trainer made its network.

    The graph's name proves nothing, so the parameters must reproduce the duck's own outputs.
    """
    import onnx
    from onnx import numpy_helper

    model = onnx.load(duck.folder / _file(duck.folder))
    tensors = {t.name: numpy_helper.to_array(t).astype(np.float64) for t in model.graph.initializer}
    flat, turned = ("mean", "std", "b1", "b2", "bc", "bk", "Ws"), ("W1", "W2", "Wc", "Wk")
    if not {*flat, *turned} <= set(tensors):
        return None
    pilot = params | {k: tensors[k] for k in flat} | {k: tensors[k].T for k in turned}
    rng = np.random.default_rng(0)
    try:
        for _ in range(20):
            senses = {s: rng.normal(size=n) * 0.3 for s, (n,) in duck.input_shapes().items()}
            obs = np.concatenate([senses[s] for s in duck.senses])
            ours, theirs = forward(pilot, obs[None]), duck.run(senses)
            low, high = np.array([-0.5, -0.3, -1.5]), np.array([0.8, 0.3, 1.5])
            options = ours["logits"][0].reshape(-1, 3)
            if not (np.allclose(np.clip(ours["mean"][0], low, high), theirs["command"], atol=1e-3)
                    and np.allclose(options.max(axis=0), theirs["skill"], atol=1e-3)):
                return None
    except ValueError:  # the shapes do not fit together the way this trainer's do
        return None
    return pilot


def _file(folder: Path) -> str:
    import json

    return json.loads((folder / "manifest.json").read_text())["wipeout"].get("file", "duck.onnx")
