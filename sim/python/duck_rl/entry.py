"""Run a submitted duck: a folder (or Hugging Face repo) with ``manifest.json`` and an ONNX file.

The duck file format is in ``contracts/duck-file.md``. In short, the manifest's ``wipeout``
block names the senses the duck reads and what it drives:

- ``drives: "joints"``: the network outputs 14 joint actions every 20 ms, in the same
  convention as Pollen's walking policies (target = default pose + action).
- ``drives: "skills"``: the network outputs a body velocity command and picks one of the
  equipped skills (``walk``, ``trail``, ``jump``, ``leap``). The motor models move the joints.

``gear: ["skates"]`` puts the duck on skates: it then also outputs ``blades`` to lower or
raise them, and can read the ``surface`` sense to see ice coming. With the blades down, ``walk``
and ``trail`` hand the joints to the ``skate`` skill, which was trained on wheels.

``check_duck`` validates a duck and ``race`` runs it through a course and returns a Replay.
"""

from __future__ import annotations

import json
import math
import os
import re
import tempfile
from contextlib import ExitStack
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Optional

import mujoco
import numpy as np
import onnxruntime as ort

from duck_rl import sim as duck_sim, skills as motor
from duck_rl.course import Course
from duck_rl.jump import attach_policy
from duck_rl.perception import Perception
from duck_rl.scoring import surface_under

POLICIES = Path(__file__).resolve().parent.parent / "policies"
#: The stock skills a ``skills`` duck can pick, in the order of its ``skill`` output. Ducks
#: made before ``leap`` existed score only the first three, and still race.
SKILLS = ("walk", "trail", "jump", "leap")
LEGACY_SKILL_COUNT = 3
SKILL_FILES = {k: v for k, v in motor.STOCK.items() if k != "walk"}
#: With the blades down these skills are driven by ``skate`` (the stock gaits fall on free wheels).
SKATE_FOR = ("walk", "trail")
#: A jump or a leap hands back to the walker once it lands, or after this long.
MAX_JUMP_S = 2.0
#: The leap policy reads its direction from the command; it was trained on 0.3 m/s ahead.
LEAP_COMMAND = (0.3, 0.0, 0.0)

BODY_LEN = 61
COURSE_LEN = 34
TERRAIN_SIDE = 9
TERRAIN_STEP_M = 0.04
TERRAIN_AHEAD_M = 0.08
CAMERA_PX = 64
CAMERA_EVERY = 2  # control steps between camera frames (25 Hz)
DEPTH_MAX_M = 2.0
MAX_FILE_MB = 25
MAX_MEMORY = 1024
#: How far ahead the ``surface`` sense reads the friction of the walkable surface.
SURFACE_AHEAD_M = (0.10, 0.25, 0.40)
SENSE_SHAPES = {
    "body": (BODY_LEN,),
    "course": (COURSE_LEN,),
    "terrain": (TERRAIN_SIDE * TERRAIN_SIDE,),
    "surface": (len(SURFACE_AHEAD_M),),
}
#: Gear a duck may wear, and the extra output each one needs.
GEAR_OUTPUTS = {"skates": {"blades": (1,)}}


def friction_at(course: dict, x: float) -> float:
    """Sliding friction of the walkable surface at course ``x`` (plain deck is 1)."""
    start = 0.35
    for seg in course["segments"]:
        if start <= x < start + seg["length"]:
            if seg["type"] == "slick":
                return float(seg["size"])
            return float(seg.get("surface", {}).get("friction", 1.0))
        start += seg["length"]
    return 1.0


class DuckError(ValueError):
    """The duck cannot race. The message says what to fix."""


@dataclass
class Duck:
    folder: Path
    name: str
    about: str
    senses: list[str]
    drives: str
    camera: Optional[str]
    memory: int
    session: ort.InferenceSession = field(repr=False)
    gear: list[str] = field(default_factory=list)
    skills: dict[str, str] = field(default_factory=dict)
    #: How many stock skills the ``skill`` output scores: all of SKILLS, or the legacy three.
    skill_count: int = len(SKILLS)

    @property
    def outputs(self) -> dict[str, tuple[int, ...]]:
        out = {"joints": (14,)} if self.drives == "joints" else {"command": (3,), "skill": (self.skill_count,)}
        for item in self.gear:
            out |= GEAR_OUTPUTS[item]
        if self.memory:
            out["memory_next"] = (self.memory,)
        return out

    def input_shapes(self) -> dict[str, tuple[int, ...]]:
        shapes = {s: SENSE_SHAPES[s] for s in self.senses if s != "camera"}
        if "camera" in self.senses:
            shapes["camera"] = (3 if self.camera == "rgb" else 1, CAMERA_PX, CAMERA_PX)
        if self.memory:
            shapes["memory"] = (self.memory,)
        return shapes

    def run(self, inputs: dict[str, np.ndarray]) -> dict[str, np.ndarray]:
        feed = {k: v[None].astype(np.float32) for k, v in inputs.items()}
        names = list(self.outputs)
        return {n: o[0] for n, o in zip(names, self.session.run(names, feed))}


def _shape_ok(declared, want: tuple[int, ...]) -> bool:
    if len(declared) != len(want) + 1:
        return False
    if isinstance(declared[0], int) and declared[0] != 1:
        return False
    return all(d == w for d, w in zip(declared[1:], want))


def load_duck(folder: Path | str) -> Duck:
    """Read and validate a duck folder. Raises ``DuckError`` with a fix-it message."""
    folder = Path(folder)
    manifest_path = folder / "manifest.json"
    if not manifest_path.exists():
        raise DuckError("No manifest.json at the top of the repo.")
    try:
        manifest = json.loads(manifest_path.read_text())
    except json.JSONDecodeError as e:
        raise DuckError(f"manifest.json is not valid JSON: {e}") from e
    block = manifest.get("wipeout") if isinstance(manifest, dict) else None
    if not isinstance(block, dict):
        raise DuckError('manifest.json has no "wipeout" block (see contracts/duck-file.md).')
    senses = block.get("senses")
    if (not isinstance(senses, list) or not senses or
            not all(s in ("body", "camera", "terrain", "course", "surface") for s in senses)):
        raise DuckError('"wipeout.senses" must list one or more of body, camera, terrain, course, surface.')
    if len(set(senses)) != len(senses):
        raise DuckError('"wipeout.senses" lists a sense twice.')
    drives = block.get("drives")
    if drives not in ("joints", "skills"):
        raise DuckError('"wipeout.drives" must be "joints" or "skills".')
    camera = block.get("camera", "rgb") if "camera" in senses else None
    if camera not in (None, "rgb", "depth"):
        raise DuckError('"wipeout.camera" must be "rgb" or "depth".')
    gear = block.get("gear", [])
    if not isinstance(gear, list) or not all(g in tuple(GEAR_OUTPUTS) for g in gear) or len(set(gear)) != len(gear):
        raise DuckError(f'"wipeout.gear" must list gear from {sorted(GEAR_OUTPUTS)}, each once.')
    memory = block.get("memory", 0)
    if not isinstance(memory, int) or not 0 <= memory <= MAX_MEMORY:
        raise DuckError(f'"wipeout.memory" must be a whole number from 0 to {MAX_MEMORY}.')
    try:
        skills = {slot: motor.read(folder / f"{slot}.skill.json", slot)[0]["name"] for slot in motor.slots(block)}
    except (ValueError, OSError) as e:
        raise DuckError(str(e)) from e
    filename = block.get("file", "duck.onnx")
    if not isinstance(filename, str) or not re.fullmatch(r"[a-zA-Z0-9_.-]+[.]onnx", filename):
        raise DuckError("Choose an ONNX file at the top level of the duck folder.")
    onnx_path = folder / filename
    if not onnx_path.is_file() or onnx_path.is_symlink():
        raise DuckError(f"{onnx_path.name} is missing.")
    if onnx_path.stat().st_size > MAX_FILE_MB * 1e6:
        raise DuckError(f"{onnx_path.name} is over {MAX_FILE_MB} MB.")
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    try:
        session = ort.InferenceSession(onnx_path.read_bytes(), options, providers=["CPUExecutionProvider"])
    except Exception as e:  # onnxruntime raises several types
        raise DuckError(f"onnxruntime cannot load {onnx_path.name}: {e}") from e
    duck = Duck(folder, manifest.get("name") or block.get("name") or folder.name,
                manifest.get("description", ""), senses, drives, camera, memory, session, gear, skills)

    got_in = {i.name: i.shape for i in session.get_inputs()}
    want_in = duck.input_shapes()
    if set(got_in) != set(want_in):
        raise DuckError(f"{onnx_path.name} inputs are {sorted(got_in)}; the manifest's senses "
                        f"need exactly {sorted(want_in)}.")
    for name, want in want_in.items():
        if not _shape_ok(got_in[name], want):
            raise DuckError(f"Input {name!r} has shape {got_in[name]}; it must be [1, {', '.join(map(str, want))}].")
    got_out = {o.name: o.shape for o in session.get_outputs()}
    if drives == "skills" and _shape_ok(got_out.get("skill", ()), (LEGACY_SKILL_COUNT,)):
        duck.skill_count = LEGACY_SKILL_COUNT
    for name, want in duck.outputs.items():
        if name not in got_out:
            raise DuckError(f"{onnx_path.name} has no output {name!r} (drives={drives}, gear={gear}).")
        if not _shape_ok(got_out[name], want):
            raise DuckError(f"Output {name!r} has shape {got_out[name]}; it must be [1, {', '.join(map(str, want))}]"
                            + (f" (or [1, {LEGACY_SKILL_COUNT}] without leap)." if name == "skill" else "."))
    return duck


def smoke_test(duck: Duck, steps: int = 50) -> float:
    """Feed zeros and noise; outputs must be finite and change. Returns mean ms per call."""
    import time

    rng = np.random.default_rng(0)
    shapes = duck.input_shapes()
    outs = []
    start = time.perf_counter()
    for i in range(steps):
        inputs = {k: (np.zeros(s) if i == 0 else rng.normal(size=s)).astype(np.float32)
                  for k, s in shapes.items()}
        try:
            result = duck.run(inputs)
        except Exception as e:  # onnxruntime raises several types
            raise DuckError(f"duck.onnx fails when run: {e}") from e
        for name, value in result.items():
            if not np.all(np.isfinite(value)):
                raise DuckError(f"Output {name!r} is not finite (NaN or inf) for some inputs.")
        outs.append(np.concatenate([v.ravel() for k, v in result.items() if k != "memory_next"]))
    ms = (time.perf_counter() - start) * 1000 / steps
    if np.allclose(np.std(outs, axis=0), 0):
        raise DuckError("The duck's outputs never change with its inputs.")
    return ms


def check_duck(folder: Path | str) -> tuple[Duck, float]:
    duck = load_duck(folder)
    ms = smoke_test(duck)
    if ms > 10:
        raise DuckError(f"One call takes {ms:.1f} ms on one CPU thread; the limit is 10 ms.")
    return duck, ms


class Senses:
    """Builds the inputs a duck asked for, from the simulator, each control step."""

    def __init__(self, duck: Duck, sim: duck_sim.DuckSim, course: Course):
        self.duck, self.sim, self.course = duck, sim, course
        self.course_dict = course.to_dict()
        self.perception = Perception(course)
        m = sim.model
        trunk = mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, "trunk_base")
        self.root = int(m.body_rootid[trunk])
        self.vel_adr = int(m.jnt_dofadr[m.body_jntadr[trunk]])
        # Robot geoms are in groups 2 and 3, the course in group 0: rays see only the course.
        self.ray_groups = np.array([1, 1, 0, 0, 1, 1], dtype=np.uint8)
        self.turntables = [(x0, x0 + s.length, s) for (x0, _, s) in self.perception.spans if s.type == "turntable"]
        self.renderer = None
        self.frame: Optional[np.ndarray] = None
        self.step = 0
        if "camera" in duck.senses:
            os.environ.setdefault("MUJOCO_GL", "egl")
            self.renderer = mujoco.Renderer(m, CAMERA_PX, CAMERA_PX)
            if duck.camera == "depth":
                self.renderer.enable_depth_rendering()
        self.memory = np.zeros(duck.memory, dtype=np.float32)

    def body(self, policy) -> np.ndarray:
        return policy.get_observations()[:BODY_LEN]

    def course_vector(self) -> np.ndarray:
        pose = self.sim.pose()
        c = self.course
        obs = self.perception.vector(pose.x, pose.y, pose.yaw, pose.t)
        spin = []
        for d in (0.1, 0.25, 0.4):
            rate = next((s.rate for x0, x1, s in self.turntables if x0 <= pose.x + d < x1), 0.0)
            spin.append(rate)
        obs += [pose.x / c.finish_x, max(c.time_limit_s - pose.t, 0.0) / c.time_limit_s,
                pose.z - surface_under(self.course_dict, pose.x, pose.y)] + spin
        return np.asarray(obs, dtype=np.float32)

    def terrain(self) -> np.ndarray:
        course = self.sim.pose()
        ground = surface_under(self.course_dict, course.x, course.y)
        # Rays are cast in the world, around where the duck stands and faces.
        pose = self.sim.world_pose()
        cy, sy = math.cos(pose.yaw), math.sin(pose.yaw)
        half = (TERRAIN_SIDE - 1) / 2
        heights = np.empty(TERRAIN_SIDE * TERRAIN_SIDE, dtype=np.float32)
        down = np.array([0.0, 0.0, -1.0])
        geom = np.zeros(1, dtype=np.int32)
        k = 0
        for i in range(TERRAIN_SIDE):
            for j in range(TERRAIN_SIDE):
                fx = TERRAIN_AHEAD_M + (i - half) * TERRAIN_STEP_M
                fy = (j - half) * TERRAIN_STEP_M
                x = pose.x + fx * cy - fy * sy
                y = pose.y + fx * sy + fy * cy
                dist = mujoco.mj_ray(self.sim.model, self.sim.data, np.array([x, y, 0.5]), down,
                                     self.ray_groups, 1, -1, geom)
                heights[k] = -0.1 if dist < 0 else max(0.5 - dist - ground, -0.1)
                k += 1
        return np.clip(heights, -0.1, 0.1)

    def surface(self) -> np.ndarray:
        """Friction of the walkable surface ahead along the course (1 is plain deck)."""
        x = self.sim.pose().x
        return np.array([friction_at(self.course_dict, x + d) for d in SURFACE_AHEAD_M],
                        dtype=np.float32)

    def camera(self) -> np.ndarray:
        if self.frame is None or self.step % CAMERA_EVERY == 0:
            self.renderer.update_scene(self.sim.data, "head_camera")
            img = self.renderer.render()
            if self.duck.camera == "depth":
                self.frame = np.clip(img, 0, DEPTH_MAX_M)[None].astype(np.float32)
            else:
                self.frame = (img.transpose(2, 0, 1) / 255.0).astype(np.float32)
        return self.frame

    def read(self, policy) -> dict[str, np.ndarray]:
        inputs: dict[str, np.ndarray] = {}
        for sense in self.duck.senses:
            if sense == "body":
                inputs["body"] = self.body(policy)
            elif sense == "course":
                inputs["course"] = self.course_vector()
            elif sense == "terrain":
                inputs["terrain"] = self.terrain()
            elif sense == "surface":
                inputs["surface"] = self.surface()
            else:
                inputs["camera"] = self.camera()
        if self.duck.memory:
            inputs["memory"] = self.memory
        self.step += 1
        return inputs

    def think(self, policy) -> dict[str, np.ndarray]:
        out = self.duck.run(self.read(policy))
        if self.duck.memory:
            self.memory = np.nan_to_num(out["memory_next"].astype(np.float32))
        if self.sim.blades is not None:
            # Positive lowers the blades; zero, negative or not a number raises them.
            self.sim.blades.set(bool(np.nan_to_num(out["blades"][0]) > 0))
        return out

    def close(self) -> None:
        if self.renderer is not None:
            self.renderer.close()


def joints_skill(duck: Duck, course: Course, senses_out: list) -> Callable[[duck_sim.DuckSim], object]:
    """A skill factory for ``record_replay``: the duck itself drives the 14 joints.

    It reuses Pollen's runtime for observations, servo model and command delay, with the
    walking command in the body observation held at zero, and replaces the network.
    """

    def make(sim: duck_sim.DuckSim):
        policy = attach_policy(sim, POLICIES / "velstand.onnx")
        senses = Senses(duck, sim, course)
        senses_out.append(senses)
        policy.set_vel_cmd(0.0, 0.0, 0.0)

        def infer():
            policy.command[:] = 0.0
            action = np.nan_to_num(senses.think(policy)["joints"].astype(np.float32))
            action = np.clip(action, -10.0, 10.0)
            policy.last_action = action.copy()
            return action

        policy.infer = infer
        policy.skill_name = "duck"
        return policy

    return make


def skills_pilot(duck: Duck, course: Course, senses_out: list):
    """A pilot for ``record_replay``: the duck picks a command and a stock skill each step.

    A jump or a leap keeps the duck until it lands or MAX_JUMP_S passes, because both
    policies fall over if left in charge. The jump stands still; the leap is fed
    LEAP_COMMAND, the direction it was trained to leap in.
    """
    state: dict = {"senses": None, "held": None, "from": None}
    held_command = {"jump": (0.0, 0.0, 0.0), "leap": LEAP_COMMAND}

    def pilot(sim: duck_sim.DuckSim, _course: Course):
        if state["senses"] is None:
            state["senses"] = Senses(duck, sim, course)
            senses_out.append(state["senses"])
        senses = state["senses"]
        out = senses.think(sim.policy)
        t = sim.pose().t
        if state["held"] is not None:
            if sim.flight.landed_t > state["from"] or t - state["from"] >= MAX_JUMP_S:
                state["held"] = None
            else:
                return (*held_command[state["held"]], state["held"])
        vx, vy, wz = np.clip(np.nan_to_num(out["command"]), [-0.5, -0.3, -1.5], [0.8, 0.3, 1.5])
        skill = SKILLS[int(np.argmax(np.nan_to_num(out["skill"])))]
        if skill in held_command:
            state["held"], state["from"] = skill, t
            return (*held_command[skill], skill)
        if skill in SKATE_FOR and sim.blades is not None and sim.blades.down:
            skill = "skate"
        return float(vx), float(vy), float(wz), skill

    return pilot


def race(duck: Duck, course: Course, seed: int = 0, duck_id: Optional[str] = None,
         kind: Optional[str] = None, title: Optional[str] = None, color: str = "yellow",
         senses_out: Optional[list] = None, skill_files: Optional[dict] = None) -> dict:
    """Run ``duck`` through ``course`` and return the Replay.

    ``senses_out`` receives the duck's ``Senses`` once the simulator exists, which is how
    ``level_env`` watches a run in progress. ``skill_files`` swaps the ONNX behind a stock
    skill (``{"trail": path}``), to try a skill checkpoint that is still in training.
    """
    from duck_rl.replay import record_replay

    senses: list[Senses] = [] if senses_out is None else senses_out
    if duck.drives == "joints":
        skills = {"duck": joints_skill(duck, course, senses)}

        def pilot(sim, _course):
            return 0.0, 0.0, 0.0, "duck"
    else:
        skills = SKILL_FILES | {k: Path(v) for k, v in (skill_files or {}).items()}
        pilot = skills_pilot(duck, course, senses)
    try:
        with ExitStack() as stack:
            if duck.skills:
                root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
                for slot in duck.skills:
                    if slot not in (skill_files or {}):
                        model = motor.read(duck.folder / f"{slot}.skill.json", slot)[1]
                        skills[slot] = root / f"{slot}.onnx"
                        skills[slot].write_bytes(model.SerializeToString())
            replay = record_replay(course, pilot, seed, duck_id=duck_id or duck.name, label=duck.name,
                                   pilot_name=f"entry:{duck.drives}", color=color, kind=kind,
                                   title=title, skills=skills, skates="skates" in duck.gear)
            for slot, name in duck.skills.items():
                if slot not in (skill_files or {}):
                    replay["ducks"][0]["build"]["skills"][slot] = name
    finally:
        for s in senses:
            s.close()
    replay["ducks"][0]["build"]["senses"] = duck.senses
    return replay
