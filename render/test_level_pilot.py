"""Run with .venv/bin/python -m pytest render/test_level_pilot.py."""

import json
import subprocess
from pathlib import Path

import numpy as np
import onnxruntime as ort

from starter import train_level


def check_pilot(path, samples=8):
    session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    rng = np.random.default_rng(4)
    inputs = [
        {x.name: rng.normal(size=x.shape).astype(np.float32) for x in session.get_inputs()}
        for _ in range(samples)
    ]
    expected = [session.run(None, sample) for sample in inputs]
    names = [x.name for x in session.get_outputs()]
    program = """
      import { readFileSync } from 'node:fs'
      import { levelWeights, runLevel } from './island/level-pilot.js'
      const {senses, gear, inputs} = JSON.parse(readFileSync(0))
      const model = {wipeout: {drives:'skills', senses, gear}}
      const file = Uint8Array.from(readFileSync(process.argv[1]))
      const params = await levelWeights(model, file.buffer)
      const runs = inputs.map(input => {
        const values = Object.fromEntries(Object.entries(input).map(([k, v]) => [k, Float32Array.from(v)]))
        const out = runLevel(params, values)
        return Object.fromEntries(Object.entries(out).map(([k,v]) => [k, Array.from(v)]))
      })
      // A different graph of the same size must use the general runtime.
      file[0] ^= 1
      console.log(JSON.stringify([runs, await levelWeights(model, file.buffer)]))
    """
    payload = dict(
        senses=list(inputs[0]),
        gear=["skates"] if len(names) == 3 else [],
        inputs=[{k: v[0].tolist() for k, v in sample.items()} for sample in inputs],
    )
    runs, other = json.loads(
        subprocess.check_output(
            ["node", "--input-type=module", "-e", program, str(path.resolve())],
            cwd=Path(__file__).parent,
            input=json.dumps(payload),
            text=True,
        )
    )
    assert other is None
    assert [list(run) for run in runs] == [names] * samples
    actual = np.array([np.concatenate(list(run.values())) for run in runs])
    reference = np.array([np.concatenate(run, axis=1)[0] for run in expected])
    np.testing.assert_allclose(actual, reference, atol=1e-5, rtol=1e-5)
    return np.abs(actual - reference).max()


def test_trained_pilots(tmp_path):
    rng = np.random.default_rng(2)
    for skates in (False, True):
        senses = ["course", "surface"] if skates else ["course"]
        params = train_level.init_params(37 if skates else 34, 64, 0, rng, skates)
        for key in ("Wk", "Wc", "Ws", "mean", "b1", "b2", "bk"):
            params[key] = rng.normal(scale=0.1, size=params[key].shape)
        train_level.export(params, senses, tmp_path, "Test pilot")
        check_pilot(tmp_path / "duck.onnx")
