"""Build the example ducks in starter/examples/. Each one is a complete, valid duck folder.

    python starter/make_examples.py

- blind-walker: drives its joints from the body sense alone. It is Pollen's velstand
  walker with a forward command of 0.25 m/s built into the network, so it walks straight
  and hopes for the best.
- course-pilot: drives the stock skills from the course sense with one linear layer. It
  holds the centre line at walking pace. `starter/train_pilot.py` tunes these weights.
- skater: wears skates. Reads the course and surface senses; on ice (friction under 0.3
  just ahead) it lowers its blades and walks slowly, elsewhere it raises them and uses the
  trail walker. It shows the gear wiring; the stock walker cannot keep its balance once the
  blades roll downhill, so it falls on steep ice until a trained skating skill drives it.
- camera-template: shows the wiring for the camera sense plus a memory. It walks like
  blind-walker and ignores what it sees; replace the network with one you trained.
"""
import json
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

ROOT = Path(__file__).resolve().parent.parent
VELSTAND = ROOT / "sim" / "python" / "policies" / "velstand.onnx"
OUT = Path(__file__).resolve().parent / "examples"
COURSE_LEN = 34
#: Index of the forward-velocity command inside the 61-number body sense.
CMD_VX = 48


def manifest(name: str, description: str, wipeout: dict) -> dict:
    """Pollen's manifest format (schema 2) plus the wipeout block."""
    return {
        "schema_version": 2,
        "model_api": 1,
        "obs_len": 61,
        "action_len": 14,
        "robot": {"model": "microduck", "hw_rev": 1, "servos": "xl330", "control_hz": 50},
        "name": name,
        "description": description,
        "policies": [{"file": wipeout.get("file", "duck.onnx"), "kind": "perpetual", "slot": "wipeout"}],
        "wipeout": {"version": 1, **wipeout},
    }


def write(folder: str | Path, model: onnx.ModelProto, meta: dict) -> None:
    path = OUT / folder  # an absolute folder replaces OUT
    path.mkdir(parents=True, exist_ok=True)
    onnx.checker.check_model(model)
    onnx.save(model, path / "duck.onnx")
    (path / "manifest.json").write_text(json.dumps(meta, indent=2) + "\n")
    print(f"wrote {path}")


def walker_graph(extra_inputs: list, extra_nodes: list, extra_init: list, extra_outputs: list,
                 name: str) -> onnx.ModelProto:
    """Velstand with input `body` and output `joints`, plus a 0.25 m/s forward command."""
    base = onnx.load(VELSTAND)
    graph = base.graph
    command = np.zeros((1, 61), dtype=np.float32)
    command[0, CMD_VX] = 0.25
    nodes = [helper.make_node("Add", ["body", "forward_command"], ["obs"])]
    nodes += list(graph.node)
    nodes += [helper.make_node("Identity", ["actions"], ["joints"])] + extra_nodes
    inputs = [helper.make_tensor_value_info("body", TensorProto.FLOAT, [1, 61])] + extra_inputs
    outputs = [helper.make_tensor_value_info("joints", TensorProto.FLOAT, [1, 14])] + extra_outputs
    init = list(graph.initializer) + [numpy_helper.from_array(command, "forward_command")] + extra_init
    g = helper.make_graph(nodes, name, inputs, outputs, init)
    model = helper.make_model(g, opset_imports=base.opset_import, producer_name="microduck-wipeout")
    model.ir_version = base.ir_version
    return model


def blind_walker() -> None:
    write("blind-walker", walker_graph([], [], [], [], "blind_walker"), manifest(
        "Blind Walker", "Pollen's velstand walker with a built-in forward command. Body sense only.",
        {"senses": ["body"], "drives": "joints"}))


def course_pilot_model(weights: np.ndarray, bias: np.ndarray, skill_weights: np.ndarray,
                       skill_bias: np.ndarray) -> onnx.ModelProto:
    """One linear layer from the course sense to a command and skill scores."""
    g = helper.make_graph(
        [
            helper.make_node("MatMul", ["course", "W"], ["cw"]),
            helper.make_node("Add", ["cw", "b"], ["raw"]),
            helper.make_node("Max", ["raw", "lo"], ["above"]),
            helper.make_node("Min", ["above", "hi"], ["command"]),
            helper.make_node("MatMul", ["course", "Ws"], ["sw"]),
            helper.make_node("Add", ["sw", "bs"], ["skill"]),
        ],
        "course_pilot",
        [helper.make_tensor_value_info("course", TensorProto.FLOAT, [1, COURSE_LEN])],
        [helper.make_tensor_value_info("command", TensorProto.FLOAT, [1, 3]),
         helper.make_tensor_value_info("skill", TensorProto.FLOAT, [1, 3])],
        [numpy_helper.from_array(weights.astype(np.float32), "W"),
         numpy_helper.from_array(bias.astype(np.float32), "b"),
         numpy_helper.from_array(np.array([-0.5, -0.3, -1.5], np.float32), "lo"),
         numpy_helper.from_array(np.array([0.8, 0.3, 1.5], np.float32), "hi"),
         numpy_helper.from_array(skill_weights.astype(np.float32), "Ws"),
         numpy_helper.from_array(skill_bias.astype(np.float32), "bs")],
    )
    model = helper.make_model(g, opset_imports=[helper.make_opsetid("", 18)], producer_name="microduck-wipeout")
    model.ir_version = 9
    return model


def course_pilot_start() -> list[np.ndarray]:
    """Hold the centre line at walking pace with the trail walker."""
    weights = np.zeros((COURSE_LEN, 3), dtype=np.float32)
    weights[0, 2] = -3.0   # course[0] is the sideways offset y: steer back to the centre
    weights[1, 2] = -1.5   # course[1] is the heading: straighten up
    bias = np.array([0.3, 0.0, 0.0], dtype=np.float32)        # walk forward at 0.3
    skill_weights = np.zeros((COURSE_LEN, 3), dtype=np.float32)
    skill_bias = np.array([0.0, 1.0, 0.0], dtype=np.float32)  # walk, trail, jump: pick trail
    return [weights, bias, skill_weights, skill_bias]


def course_pilot(folder: str = "course-pilot", params: list[np.ndarray] | None = None,
                 name: str = "Course Pilot") -> None:
    write(folder, course_pilot_model(*(params or course_pilot_start())), manifest(
        name, "One linear layer from the course sense to a command; drives the stock trail walker.",
        {"senses": ["course"], "drives": "skills"}))


def skater() -> None:
    """Blades down and a slow walk on ice, blades up and the trail walker elsewhere."""
    steer = np.zeros((COURSE_LEN, 3), dtype=np.float32)
    steer[0, 2], steer[1, 2] = -3.0, -1.5  # back to the centre line, straighten up
    f = lambda value, name: numpy_helper.from_array(np.asarray(value, np.float32), name)
    g = helper.make_graph(
        [
            # ice is 1 when the surface 0.10 m ahead is slicker than 0.3, else 0: shape [1, 1]
            helper.make_node("Slice", ["surface", "zero", "one", "one"], ["near"]),
            helper.make_node("Less", ["near", "icy"], ["is_ice"]),
            helper.make_node("Cast", ["is_ice"], ["ice"], to=TensorProto.FLOAT),
            helper.make_node("MatMul", ["course", "steer"], ["cs"]),
            helper.make_node("MatMul", ["ice", "slow"], ["slowed"]),
            helper.make_node("Add", ["cs", "slowed"], ["cs_slowed"]),
            helper.make_node("Add", ["cs_slowed", "pace"], ["raw"]),
            helper.make_node("Max", ["raw", "lo"], ["above"]),
            helper.make_node("Min", ["above", "hi"], ["command"]),
            helper.make_node("MatMul", ["ice", "pick"], ["picked"]),
            helper.make_node("Add", ["picked", "trail"], ["skill"]),
            helper.make_node("Mul", ["ice", "two"], ["twice"]),
            helper.make_node("Sub", ["twice", "one_f"], ["blades"]),
        ],
        "skater",
        [helper.make_tensor_value_info("course", TensorProto.FLOAT, [1, COURSE_LEN]),
         helper.make_tensor_value_info("surface", TensorProto.FLOAT, [1, 3])],
        [helper.make_tensor_value_info("command", TensorProto.FLOAT, [1, 3]),
         helper.make_tensor_value_info("skill", TensorProto.FLOAT, [1, 3]),
         helper.make_tensor_value_info("blades", TensorProto.FLOAT, [1, 1])],
        [numpy_helper.from_array(np.array([0], np.int64), "zero"),
         numpy_helper.from_array(np.array([1], np.int64), "one"),
         f(0.3, "icy"), f(steer, "steer"),
         f([[-0.25, 0.0, 0.0]], "slow"), f([0.4, 0.0, 0.0], "pace"),  # 0.4 m/s, 0.15 on ice
         f([-0.5, -0.3, -1.5], "lo"), f([0.8, 0.3, 1.5], "hi"),
         f([[1.0, -1.0, 0.0]], "pick"), f([0.0, 1.0, 0.0], "trail"),  # walk on ice, else trail
         f(2.0, "two"), f(1.0, "one_f")],
    )
    model = helper.make_model(g, opset_imports=[helper.make_opsetid("", 18)], producer_name="microduck-wipeout")
    model.ir_version = 9
    write("skater", model, manifest(
        "Skater", "Lowers its skate blades and walks slowly on ice; trail walker elsewhere.",
        {"senses": ["course", "surface"], "drives": "skills", "gear": ["skates"]}))


def camera_template() -> None:
    memory = 16
    extra_inputs = [helper.make_tensor_value_info("camera", TensorProto.FLOAT, [1, 3, 64, 64]),
                    helper.make_tensor_value_info("memory", TensorProto.FLOAT, [1, memory])]
    # memory' = 0.9 * memory + 0.1 * mean brightness: a placeholder for a real recurrent state.
    nodes = [
        helper.make_node("ReduceMean", ["camera"], ["brightness"], keepdims=0),
        helper.make_node("Mul", ["memory", "decay"], ["kept"]),
        helper.make_node("Mul", ["brightness", "gain"], ["seen"]),
        helper.make_node("Add", ["kept", "seen"], ["memory_next"]),
    ]
    init = [numpy_helper.from_array(np.array(0.9, np.float32), "decay"),
            numpy_helper.from_array(np.array(0.1, np.float32), "gain")]
    outputs = [helper.make_tensor_value_info("memory_next", TensorProto.FLOAT, [1, memory])]
    model = walker_graph(extra_inputs, nodes, init, outputs, "camera_template")
    write("camera-template", model, manifest(
        "Camera Template", "Wiring example for the camera sense and memory. Walks blind; train your own network.",
        {"senses": ["body", "camera"], "drives": "joints", "camera": "rgb", "memory": memory}))


if __name__ == "__main__":
    blind_walker()
    course_pilot()
    skater()
    camera_template()
