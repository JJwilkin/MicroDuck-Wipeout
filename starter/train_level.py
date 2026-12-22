"""Train a pilot with reinforcement learning (PPO) on the courses you choose, on your CPU.

    python starter/wipeout.py train --courses island --name my-duck

The pilot reads the senses you pick (course, terrain, body; not the camera) and drives the
equipped skills. It sets the walking speed and turn, and chooses between walk, trail and jump.
Training runs the real race (``duck_rl.level_env``) in every CPU core. Every few
iterations the current pilot is saved as a duck folder and raced on each course, and the
results go into the run's folder (``contracts/training-run.md``), which is what
``wipeout runs`` and the Training page show.

It is plain NumPy: no deep-learning library to install. A network with two hidden layers
sits on top of a linear layer that starts out holding the centre line, so the first
checkpoint already walks.
"""
from __future__ import annotations

import argparse
import contextlib
import io
import json
import os
import shutil

# One process per core already; NumPy's own threads would only fight them. Set before NumPy loads,
# and over what Hugging Face presets in a job (every core).
for _threads in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[_threads] = "1"
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "sim" / "python"))
import make_examples  # noqa: E402
import remix  # noqa: E402

SENSE_LEN = {"body": 61, "course": 34, "terrain": 81, "surface": 3}
#: The skill slots a pilot picks from; with skates it picks each one with the blades up or down.
N_SKILLS = 3
COMMAND_LOW = np.array([-0.5, -0.3, -1.5], np.float32)
COMMAND_HIGH = np.array([0.8, 0.3, 1.5], np.float32)
#: Rewards are points; this brings an episode's return to single digits for the value network.
REWARD_SCALE = 0.05
DEFAULTS = dict(senses="course", gear="", iterations=150, steps=2048, eval_every=10, eval_seeds=3,
                hidden=64, repeat=5, lr=3e-4, gamma=0.995, lam=0.95, clip=0.2, epochs=6,
                minibatch=512, entropy=0.003, seed=0)


def add_arguments(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--courses", default="island",
                        help="sets (island, peak, cup, drills, practice), practice course names and "
                             ".json course files, joined by commas (default island)")
    parser.add_argument("--name", default="my-duck", help="the duck's name; also names the run")
    parser.add_argument("--out", help="folder for the best duck (default: the name, as a folder)")
    parser.add_argument("--senses", help="course, terrain, body, surface, joined by commas (default course)")
    parser.add_argument("--skill", type=Path, action="append", default=[], metavar="FILE.skill.json",
                        help="train and export the pilot with a pinned motor skill (repeat for other slots)")
    parser.add_argument("--gear", help="skates: the duck wears skates and learns when to lower the blades "
                                       "(add surface to --senses so it can feel the ice ahead)")
    parser.add_argument("--iterations", type=int, help="training iterations in total (default 150); with --resume, a new total")
    parser.add_argument("--steps", type=int, help="decisions collected per iteration (default 2048)")
    parser.add_argument("--eval-every", type=int, help="iterations between checkpoints (default 10)")
    parser.add_argument("--eval-seeds", type=int, help="races per course at each checkpoint (default 3)")
    parser.add_argument("--workers", type=int, default=None, help="CPU processes (default: all cores)")
    parser.add_argument("--runs", default="runs", help="folder that holds training runs")
    parser.add_argument("--hub", help="mirror the run to this Hugging Face dataset, <user>/<name>")
    parser.add_argument("--start-from", help="begin a new run with the pilot another run ended on: that run's "
                        "folder. It must have the same senses and gear")
    parser.add_argument("--from-duck", metavar="DUCK", help="remix: begin with the pilot of a published duck "
                        "(owner/name) or a duck folder, keeping its senses, gear and motor skills")
    parser.add_argument("--resume", help="continue this run id (from the --runs folder, or from --hub)")
    parser.add_argument("--on", choices=["here", "hf"], default="here",
                        help="where to train: this machine, or a Hugging Face Job (needs --hub)")
    parser.add_argument("--flavor", default="cpu-upgrade", help="Hugging Face Jobs hardware for --on hf")
    parser.add_argument("--timeout", default="2h", help="time limit for --on hf")


# ---- the network ----------------------------------------------------------------------------

def init_params(n_obs: int, hidden: int, course_at: int | None, rng: np.random.Generator,
                skates: bool = False) -> dict:
    """A pilot that holds the centre line with the trail walker, and a value network.

    With ``skates`` the skill head has six options: walk, trail, jump with the blades up, then
    the same three with the blades down. It starts with the blades up.
    """
    def layer(n_in: int, n_out: int, gain: float) -> np.ndarray:
        return (rng.normal(size=(n_in, n_out)) * gain / np.sqrt(n_in)).astype(np.float64)

    skip = np.zeros((n_obs, 3))
    if course_at is not None:
        skip[course_at, 2] = -3.0       # sideways offset: steer back to the centre
        skip[course_at + 1, 2] = -1.5   # heading: straighten up
    return {
        "mean": np.zeros(n_obs), "std": np.ones(n_obs),
        "W1": layer(n_obs, hidden, 1.0), "b1": np.zeros(hidden),
        "W2": layer(hidden, hidden, 1.0), "b2": np.zeros(hidden),
        "Ws": skip, "Wc": np.zeros((hidden, 3)), "bc": np.array([0.3, 0.0, 0.0]),
        "Wk": np.zeros((hidden, N_SKILLS * (2 if skates else 1))),
        "bk": np.array([0.0, 2.0, -3.0] + ([-2.0, 0.0, -5.0] if skates else [])),  # walk, trail, jump
        "log_std": np.log(np.array([0.08, 0.04, 0.25])),
        "V1": layer(n_obs, hidden, 1.0), "c1": np.zeros(hidden),
        "V2": layer(hidden, hidden, 1.0), "c2": np.zeros(hidden),
        "V3": layer(hidden, 1, 0.1), "c3": np.zeros(1),
    }


#: Copying a duck from another trainer: rounds of play and study, and decisions played in each.
IMITATION_ROUNDS, IMITATION_STEPS = 4, 8192
#: A remixed duck comes without a value network. It learns alone for this many iterations, because
#: a pilot trained on its first guesses would forget what it knew.
VALUE_FIRST = 5

#: Everything the optimiser moves; ``mean`` and ``std`` are running statistics instead.
LEARNED = ("W1", "b1", "W2", "b2", "Ws", "Wc", "bc", "Wk", "bk", "log_std",
           "V1", "c1", "V2", "c2", "V3", "c3")


def normalise(p: dict, obs: np.ndarray) -> np.ndarray:
    return np.clip((obs - p["mean"]) / p["std"], -5.0, 5.0)


def forward(p: dict, obs: np.ndarray) -> dict:
    """Command mean, skill scores and value for a batch of observations, with the hidden layers."""
    x = normalise(p, obs)
    h1 = np.tanh(x @ p["W1"] + p["b1"])
    h2 = np.tanh(h1 @ p["W2"] + p["b2"])
    g1 = np.tanh(x @ p["V1"] + p["c1"])
    g2 = np.tanh(g1 @ p["V2"] + p["c2"])
    return {"x": x, "h1": h1, "h2": h2, "g1": g1, "g2": g2,
            "mean": obs @ p["Ws"] + h2 @ p["Wc"] + p["bc"],
            "logits": h2 @ p["Wk"] + p["bk"],
            "value": (g2 @ p["V3"] + p["c3"])[:, 0]}


def log_softmax(logits: np.ndarray) -> np.ndarray:
    shifted = logits - logits.max(axis=1, keepdims=True)
    return shifted - np.log(np.exp(shifted).sum(axis=1, keepdims=True))


def log_prob(p: dict, out: dict, command: np.ndarray, skill: np.ndarray) -> np.ndarray:
    var = np.exp(2 * p["log_std"])
    gauss = -0.5 * ((command - out["mean"]) ** 2 / var + 2 * p["log_std"] + np.log(2 * np.pi)).sum(axis=1)
    return gauss + log_softmax(out["logits"])[np.arange(len(skill)), skill]


def loss_and_grads(p: dict, batch: dict, clip: float, entropy: float) -> tuple[float, dict]:
    """The PPO loss on a minibatch and its gradient for every learned parameter."""
    obs, command, skill = batch["obs"], batch["command"], batch["skill"]
    n = len(obs)
    out = forward(p, obs)
    var = np.exp(2 * p["log_std"])
    logp_all = log_softmax(out["logits"])
    probs = np.exp(logp_all)
    ratio = np.exp(log_prob(p, out, command, skill) - batch["logp"])
    adv = batch["adv"]
    unclipped, clipped = ratio * adv, np.clip(ratio, 1 - clip, 1 + clip) * adv
    cat_entropy = -(probs * logp_all).sum(axis=1)
    value_error = out["value"] - batch["ret"]
    loss = (-np.minimum(unclipped, clipped).mean() + 0.5 * (value_error ** 2).mean()
            - entropy * (p["log_std"].sum() + cat_entropy.mean()))

    d_logp = np.where(unclipped <= clipped, -adv * ratio, 0.0) / n
    diff = command - out["mean"]
    d_mean = d_logp[:, None] * diff / var
    onehot = np.zeros_like(probs)
    onehot[np.arange(n), skill] = 1.0
    d_logits = (d_logp[:, None] * (onehot - probs)
                + entropy / n * probs * (logp_all + cat_entropy[:, None]))
    grads = policy_grads(p, obs, out, d_mean, d_logits)
    grads["log_std"] = (d_logp[:, None] * (diff ** 2 / var - 1.0)).sum(axis=0) - entropy
    d_value = (value_error / n)[:, None]
    grads["V3"], grads["c3"] = out["g2"].T @ d_value, d_value.sum(axis=0)
    d_y2 = (d_value @ p["V3"].T) * (1 - out["g2"] ** 2)
    grads["V2"], grads["c2"] = out["g1"].T @ d_y2, d_y2.sum(axis=0)
    d_y1 = (d_y2 @ p["V2"].T) * (1 - out["g1"] ** 2)
    grads["V1"], grads["c1"] = out["x"].T @ d_y1, d_y1.sum(axis=0)
    return float(loss), grads


def policy_grads(p: dict, obs: np.ndarray, out: dict, d_mean: np.ndarray, d_logits: np.ndarray) -> dict:
    """Gradients of the pilot's weights from those of its command and skill scores."""
    grads = {
        "Ws": obs.T @ d_mean, "Wc": out["h2"].T @ d_mean, "bc": d_mean.sum(axis=0),
        "Wk": out["h2"].T @ d_logits, "bk": d_logits.sum(axis=0),
    }
    d_z2 = (d_mean @ p["Wc"].T + d_logits @ p["Wk"].T) * (1 - out["h2"] ** 2)
    grads["W2"], grads["b2"] = out["h1"].T @ d_z2, d_z2.sum(axis=0)
    d_z1 = (d_z2 @ p["W2"].T) * (1 - out["h1"] ** 2)
    grads["W1"], grads["b1"] = out["x"].T @ d_z1, d_z1.sum(axis=0)
    return grads


class Adam:
    def __init__(self, params: dict, lr: float):
        self.lr, self.t = lr, 0
        self.m = {k: np.zeros_like(params[k]) for k in LEARNED}
        self.v = {k: np.zeros_like(params[k]) for k in LEARNED}

    def step(self, params: dict, grads: dict, max_norm: float = 0.5) -> None:
        norm = np.sqrt(sum((g ** 2).sum() for g in grads.values()))
        scale = min(1.0, max_norm / (norm + 1e-8))
        self.t += 1
        for k in grads:
            g = grads[k] * scale
            self.m[k] = 0.9 * self.m[k] + 0.1 * g
            self.v[k] = 0.999 * self.v[k] + 0.001 * g * g
            m_hat, v_hat = self.m[k] / (1 - 0.9 ** self.t), self.v[k] / (1 - 0.999 ** self.t)
            params[k] -= self.lr * m_hat / (np.sqrt(v_hat) + 1e-8)
        params["log_std"] = np.clip(params["log_std"], np.log(0.01), np.log(0.6))


# ---- collecting experience ------------------------------------------------------------------

_env = None
_obs = None
_senses: list[str] = []
_rng = None
_teacher = None


def _start_worker(courses: list[dict], senses: list[str], repeat: int, seed: int,
                  gear: tuple[str, ...] = (), skill_paths=()) -> None:
    global _env, _senses, _rng
    from duck_rl.level_env import LevelEnv
    from duck_rl.skills import read

    _senses = senses
    _rng = np.random.default_rng([seed, os.getpid()])
    _env = LevelEnv(courses, senses=senses, drives="skills", repeat=repeat,
                    seed=int(_rng.integers(2**31)), gear=gear)
    for path in skill_paths:
        data, _ = read(path)
        _env.seat.folder = path.parent
        _env.seat.skills[data["slot"]] = data["name"]


def _flat(obs: dict) -> np.ndarray:
    return np.concatenate([obs[s] for s in _senses]).astype(np.float64)


def collect(job: tuple[dict, int]) -> dict:
    """Play ``steps`` decisions with a sampled policy in this process's environment."""
    global _obs
    params, steps = job
    if _obs is None:
        _obs = _flat(_env.reset())
    std = np.exp(params["log_std"])
    data = {k: [] for k in ("obs", "command", "skill", "logp", "value", "reward", "done")}
    episodes = []
    for _ in range(steps):
        out = forward(params, _obs[None])
        command = out["mean"][0] + std * _rng.normal(size=3)
        probs = np.exp(log_softmax(out["logits"]))[0]
        skill = int(_rng.choice(len(probs), p=probs))
        logp = log_prob(params, out, command[None], np.array([skill]))[0]
        scores = np.zeros(N_SKILLS, np.float32)
        scores[skill % N_SKILLS] = 1.0
        action = {"command": command, "skill": scores}
        if len(probs) > N_SKILLS:
            action["blades"] = np.array([1.0 if skill >= N_SKILLS else -1.0], np.float32)
        obs, reward, done, info = _env.step(action)
        for key, value in zip(data, (_obs, command, skill, logp, out["value"][0],
                                     reward * REWARD_SCALE, done)):
            data[key].append(value)
        if done:
            episodes.append((info["course"], info["result"]["points"], info["result"]["outcome"]))
            obs = _env.reset()
        _obs = _flat(obs)
    batch = {k: np.array(v) for k, v in data.items()}
    batch["last_value"] = forward(params, _obs[None])["value"][0]
    batch["episodes"] = episodes
    return batch


def demonstrate(job: tuple[str, dict | None, int]) -> dict:
    """Play ``steps`` decisions, noting what the duck in ``folder`` would do at each one.

    ``params`` drives when given, so that the copy also learns to recover from its own mistakes.
    """
    global _obs, _teacher
    folder, params, steps = job
    if _teacher is None:
        _teacher = remix.load(Path(folder))
    if _obs is None:
        _obs = _flat(_env.reset())
    held, _env.repeat = _env.repeat, 1  # study every control step, as in a race: a skill can change on any
    ends = np.cumsum([SENSE_LEN[s] for s in _senses])[:-1]
    data = {"obs": [], "command": [], "skill": []}
    for _ in range(steps):
        answer = _teacher.run(dict(zip(_senses, np.split(_obs, ends))))
        command = np.clip(answer["command"], COMMAND_LOW, COMMAND_HIGH)
        down = "blades" in answer and answer["blades"][0] > 0
        skill = int(np.argmax(answer["skill"])) + N_SKILLS * int(down)
        for key, value in zip(data, (_obs, command, skill)):
            data[key].append(value)
        if params is not None:
            out = forward(params, _obs[None])
            command, skill = out["mean"][0], int(np.argmax(out["logits"][0]))
        scores = np.zeros(N_SKILLS, np.float32)
        scores[skill % N_SKILLS] = 1.0
        action = {"command": command, "skill": scores}
        if "blades" in answer:
            action["blades"] = np.array([1.0 if skill >= N_SKILLS else -1.0], np.float32)
        obs, _, done, _ = _env.step(action)
        _obs = _flat(_env.reset() if done else obs)
    _env.repeat = held
    return {k: np.array(v) for k, v in data.items()}


def imitate(pool, folder: Path, params: dict, workers: int, rng: np.random.Generator) -> dict:
    """Teach ``params`` to answer like the duck in ``folder``, whatever its network looks like."""
    seen: dict = {}
    optimiser = Adam(params, 2e-3)
    for lesson in range(IMITATION_ROUNDS):
        driver = params if lesson else None
        batches = list(pool.map(demonstrate, [(str(folder), driver, IMITATION_STEPS // workers)] * workers))
        for k in ("obs", "command", "skill"):
            seen[k] = np.concatenate(([seen[k]] if lesson else []) + [b[k] for b in batches])
        if not lesson:
            params["mean"], params["std"] = seen["obs"].mean(axis=0), seen["obs"].std(axis=0) + 1e-3
        n = len(seen["obs"])
        for epoch in range(30):
            optimiser.lr = 2e-3 * 0.9 ** epoch
            order = rng.permutation(n)
            for start in range(0, n, 256):
                pick = order[start:start + 256]
                obs = seen["obs"][pick]
                out = forward(params, obs)
                d_mean = (out["mean"] - seen["command"][pick]) / np.exp(2 * params["log_std"])
                d_logits = np.exp(log_softmax(out["logits"]))
                d_logits[np.arange(len(pick)), seen["skill"][pick]] -= 1.0
                optimiser.step(params, policy_grads(params, obs, out, d_mean / len(pick), d_logits / len(pick)))
        out = forward(params, seen["obs"])
        same = (out["logits"].argmax(axis=1) == seen["skill"]).mean()
        off = np.abs(np.clip(out["mean"], COMMAND_LOW, COMMAND_HIGH) - seen["command"]).mean(axis=0)
        print(f"copying the duck, lesson {lesson + 1}/{IMITATION_ROUNDS}: same skill {same:.0%} of the time, "
              f"command off by {off[0]:.3f} m/s forward, {off[1]:.3f} sideways, {off[2]:.2f} rad/s", flush=True)
    return params


def advantages(batch: dict, gamma: float, lam: float) -> tuple[np.ndarray, np.ndarray]:
    """Generalised advantage estimates and returns for one worker's stretch of experience."""
    n = len(batch["reward"])
    adv = np.zeros(n)
    running, next_value = 0.0, batch["last_value"]
    for t in reversed(range(n)):
        alive = 1.0 - batch["done"][t]
        delta = batch["reward"][t] + gamma * next_value * alive - batch["value"][t]
        running = delta + gamma * lam * alive * running
        adv[t], next_value = running, batch["value"][t]
    return adv, adv + batch["value"]


# ---- saving a duck --------------------------------------------------------------------------

def export(params: dict, senses: list[str], folder: Path, name: str, source: str = "") -> None:
    """Write the pilot as a duck folder: ``duck.onnx`` and ``manifest.json``."""
    from onnx import TensorProto, helper, numpy_helper

    def const(key: str, value: np.ndarray):
        return numpy_helper.from_array(np.asarray(value, np.float32), key)

    inputs = [helper.make_tensor_value_info(s, TensorProto.FLOAT, [1, SENSE_LEN[s]]) for s in senses]
    nodes = [helper.make_node("Concat", senses, ["obs"], axis=1)] if len(senses) > 1 else [
        helper.make_node("Identity", senses, ["obs"])]
    nodes += [
        helper.make_node("Sub", ["obs", "mean"], ["centred"]),
        helper.make_node("Div", ["centred", "std"], ["scaled"]),
        helper.make_node("Clip", ["scaled", "x_lo", "x_hi"], ["x"]),
        helper.make_node("Gemm", ["x", "W1", "b1"], ["z1"], transB=1),
        helper.make_node("Tanh", ["z1"], ["h1"]),
        helper.make_node("Gemm", ["h1", "W2", "b2"], ["z2"], transB=1),
        helper.make_node("Tanh", ["z2"], ["h2"]),
        helper.make_node("Gemm", ["h2", "Wc", "bc"], ["learned"], transB=1),
        helper.make_node("MatMul", ["obs", "Ws"], ["steer"]),
        helper.make_node("Add", ["learned", "steer"], ["raw"]),
        helper.make_node("Max", ["raw", "lo"], ["floored"]),
        helper.make_node("Min", ["floored", "hi"], ["command"]),
    ]
    outputs = [helper.make_tensor_value_info("command", TensorProto.FLOAT, [1, 3]),
               helper.make_tensor_value_info("skill", TensorProto.FLOAT, [1, N_SKILLS])]
    skates = len(params["bk"]) > N_SKILLS
    if skates:
        # The best of the six options decides both: its skill, and whether it is a blades-down one.
        nodes += [
            helper.make_node("Gemm", ["h2", "Wk", "bk"], ["options"], transB=1),
            helper.make_node("Split", ["options"], ["up", "down"], axis=1, num_outputs=2),
            helper.make_node("Max", ["up", "down"], ["skill"]),
            helper.make_node("ReduceMax", ["up", "skill_axis"], ["best_up"], keepdims=1),
            helper.make_node("ReduceMax", ["down", "skill_axis"], ["best_down"], keepdims=1),
            helper.make_node("Sub", ["best_down", "best_up"], ["blades"]),
        ]
        outputs.append(helper.make_tensor_value_info("blades", TensorProto.FLOAT, [1, 1]))
    else:
        nodes.append(helper.make_node("Gemm", ["h2", "Wk", "bk"], ["skill"], transB=1))
    init = [const(k, params[k]) for k in ("mean", "std", "b1", "b2", "bc", "bk", "Ws")]
    init += [const(k, params[k].T) for k in ("W1", "W2", "Wc", "Wk")]
    init += [const("x_lo", -5.0), const("x_hi", 5.0), const("lo", COMMAND_LOW), const("hi", COMMAND_HIGH)]
    if skates:
        init.append(numpy_helper.from_array(np.array([1], np.int64), "skill_axis"))
    graph = helper.make_graph(nodes, "level_pilot", inputs, outputs, init)
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 18)],
                              producer_name="microduck-wipeout")
    model.ir_version = 9
    with contextlib.redirect_stdout(io.StringIO()):
        make_examples.write(Path(folder).resolve(), model, make_examples.manifest(
            name, "A pilot trained with PPO on MicroDuck Wipeout courses; chooses when to use each motor skill."
            + (f" Remixed from {source}." if source else ""),
            {"senses": senses, "drives": "skills", **({"gear": ["skates"]} if skates else {})}))


# ---- the run --------------------------------------------------------------------------------

def open_run(args: argparse.Namespace):
    """The run to train: a reopened one for ``--resume``, otherwise a new one."""
    from duck_rl.skills import read, slots
    from duck_rl.training_run import TrainingRun, pull, resolve_courses

    if args.resume:
        if args.skill:
            raise SystemExit("Resume uses the original motor skills. Use --start-from to change them.")
        folder = Path(args.runs) / args.resume
        if not folder.exists() and args.hub:
            pull(args.hub, args.resume, args.runs)
        run = TrainingRun(folder)
        run.meta.update(status="running", pid=os.getpid())
        run.meta["config"] = DEFAULTS | run.meta["config"]  # a run started on the site lists only its changes
        if args.iterations:  # train on past the run's first target
            run.meta["config"]["iterations"] = args.iterations
        return run
    if args.from_duck:
        if args.senses or args.gear or args.skill or args.start_from:
            raise SystemExit("--from-duck keeps the duck's own senses, gear and motor skills; leave those out.")
        with tempfile.TemporaryDirectory() as tmp:
            folder, source = remix.fetch(args.from_duck, Path(tmp))
            duck = remix.load(folder)
        if args.on == "hf" and folder == Path(args.from_duck):
            raise SystemExit("A job cannot read a duck from this machine. Publish it, then use owner/name.")
        args.senses, args.gear = ",".join(duck.senses), ",".join(duck.gear)
    config = {k: getattr(args, k.replace("-", "_"), None) or v for k, v in DEFAULTS.items()}
    if args.from_duck:
        config |= {"from_duck": source} | ({"skills": list(duck.skills)} if duck.skills else {})
    senses = [s.strip() for s in config["senses"].split(",")]
    unknown = set(senses) - set(SENSE_LEN)
    if unknown:
        raise SystemExit(f"This trainer reads course, terrain, body and surface; not {', '.join(sorted(unknown))}.")
    if config["gear"] not in ("", "skates"):
        raise SystemExit("--gear takes skates.")
    if args.start_from:
        if not (Path(args.start_from) / "state.npz").exists():
            raise SystemExit(f"{args.start_from} is not a training run folder with a saved pilot.")
        config["start_from"] = str(args.start_from)
    packs = [read(path)[0] for path in args.skill]
    if packs:
        config["skills"] = slots(dict(version=2, drives="skills", gear=[config["gear"]],
                                       skills=[p["slot"] for p in packs]))
    run = TrainingRun.create(args.name, "ppo-pilot", resolve_courses(args.courses), senses, "skills",
                             config, root=args.runs, hub=args.hub)
    for pack in packs:
        (run.folder / (pack["slot"] + ".skill.json")).write_text(json.dumps(pack))
    return run


def train(args: argparse.Namespace) -> int:
    os.environ.setdefault("MUJOCO_GL", "egl")
    run = open_run(args)
    if args.on == "hf":
        return launch_job(run, args)
    if args.resume:
        run._save()  # show a queued run as running before its first checkpoint
    cfg, senses, name = run.meta["config"], run.meta["senses"], run.meta["name"]
    n_obs = sum(SENSE_LEN[s] for s in senses)
    course_at = sum(SENSE_LEN[s] for s in senses[:senses.index("course")]) if "course" in senses else None
    rng = np.random.default_rng(cfg["seed"])
    gear = tuple(g for g in cfg.get("gear", "").split(",") if g)
    from duck_rl.skills import slots, equip
    from duck_rl.training_run import cores
    names = slots(dict(version=2, drives="skills", gear=gear, skills=cfg["skills"])) if "skills" in cfg else []
    skill_paths = [run.folder / (s + ".skill.json") for s in names]
    params = init_params(n_obs, cfg["hidden"], course_at, rng, skates="skates" in gear)
    done_iterations, decisions, to_copy = 0, 0, None
    state_file = run.folder / "state.npz"
    if cfg.get("from_duck") and not state_file.exists():
        folder, _ = remix.fetch(cfg["from_duck"], Path(tempfile.mkdtemp()))
        duck = remix.load(folder)
        if (duck.senses, tuple(duck.gear), list(duck.skills)) != (senses, gear, names):
            raise SystemExit(f"This run does not list the senses, gear and skills of {cfg['from_duck']}.")
        for path in skill_paths:
            shutil.copy(folder / path.name, path)
        pilot = remix.read_pilot(duck, params, forward)
        params, to_copy = pilot or params, None if pilot else folder
    optimiser = Adam(params, cfg["lr"])
    if state_file.exists():
        state = np.load(state_file)
        params = {k: state[k] for k in params}
        optimiser.m = {k: state["m_" + k] for k in LEARNED}
        optimiser.v = {k: state["v_" + k] for k in LEARNED}
        optimiser.t, done_iterations, decisions = int(state["t"]), int(state["iteration"]), int(state["decisions"])
    elif cfg.get("start_from"):
        state = np.load(Path(cfg["start_from"]) / "state.npz")
        if any(state[k].shape != v.shape for k, v in params.items()):
            raise SystemExit(f"{cfg['start_from']} was trained with other senses or gear than this run.")
        params = {k: state[k] for k in params}
    workers = args.workers or cores()
    per_worker = max(cfg["steps"] // workers, 16)
    print(f"Run {run.meta['id']}: {len(run.courses)} courses, senses {', '.join(senses)}, "
          f"{workers} processes. Folder {run.folder}", flush=True)

    def checkpoint(pool, train_stats: dict) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            export(params, senses, Path(tmp) / "duck", name, Path(cfg.get("from_duck", "")).name
                   if cfg.get("from_duck", "").startswith("/") else cfg.get("from_duck", ""))
            if skill_paths:
                equip(Path(tmp) / "duck", skill_paths)
            row = run.record(Path(tmp) / "duck", decisions, train_stats, seeds=cfg["eval_seeds"], pool=pool)
        np.savez(state_file, **params, **{"m_" + k: v for k, v in optimiser.m.items()},
                 **{"v_" + k: v for k, v in optimiser.v.items()}, t=optimiser.t,
                 iteration=done_iterations, decisions=decisions)
        cleared = ", ".join(f"{run.meta['levels'][i]['title']} {v['finished']}/{v['runs']}"
                            for i, v in enumerate(row["levels"].values()))
        print(f"checkpoint {row['checkpoint']}: mean {row['mean_points']:.1f} points, "
              f"{row['finished']}/{len(row['levels'])} courses cleared every time. {cleared}", flush=True)

    status = "done"
    pool = ProcessPoolExecutor(workers, initializer=_start_worker,
                               initargs=(run.courses, senses, cfg["repeat"], cfg["seed"], gear, skill_paths))
    try:
        if to_copy:
            params = imitate(pool, to_copy, params, workers, rng)
        if not run.rows():
            checkpoint(pool, {})
        stats, saved_at = {}, done_iterations
        for iteration in range(done_iterations, cfg["iterations"]):
            if run.stop_requested():
                status = "stopped"
                if done_iterations > saved_at:  # keep what was learned since the last checkpoint
                    checkpoint(pool, stats)
                break
            batches = list(pool.map(collect, [(params, per_worker)] * workers))
            for b in batches:
                b["adv"], b["ret"] = advantages(b, cfg["gamma"], cfg["lam"])
            data = {k: np.concatenate([b[k] for b in batches])
                    for k in ("obs", "command", "skill", "logp", "adv", "ret")}
            # A new pilot ignores the scaled input at first, so setting the scale is safe. Others rely on it.
            if iteration == 0 and not (cfg.get("from_duck") or cfg.get("start_from")):
                params["mean"], params["std"] = data["obs"].mean(axis=0), data["obs"].std(axis=0) + 1e-3
            data["adv"] = (data["adv"] - data["adv"].mean()) / (data["adv"].std() + 1e-8)
            n = len(data["obs"])
            value_only = bool(cfg.get("from_duck")) and iteration < VALUE_FIRST
            for _ in range(cfg["epochs"]):
                order = rng.permutation(n)
                for start in range(0, n, cfg["minibatch"]):
                    pick = order[start:start + cfg["minibatch"]]
                    _, grads = loss_and_grads(params, {k: v[pick] for k, v in data.items()},
                                              cfg["clip"], cfg["entropy"])
                    if value_only:
                        grads = {k: g for k, g in grads.items() if k[0] in "Vc"}
                    optimiser.step(params, grads)
            if not value_only:
                mean, var = data["obs"].mean(axis=0), data["obs"].var(axis=0)
                params["mean"] = 0.95 * params["mean"] + 0.05 * mean
                params["std"] = np.sqrt(0.95 * params["std"] ** 2 + 0.05 * var) + 1e-3
            decisions += n
            done_iterations = iteration + 1
            episodes = [e for b in batches for e in b["episodes"]]
            stats = {
                "iteration": done_iterations, "episodes": len(episodes),
                "mean_points": round(float(np.mean([e[1] for e in episodes])), 2) if episodes else None,
                "finished": sum(e[2] == "finished" for e in episodes),
                "command_noise": [round(float(s), 3) for s in np.exp(params["log_std"])],
            }
            print(f"iteration {done_iterations}/{cfg['iterations']}: {len(episodes)} practice runs ended"
                  + (f", mean {stats['mean_points']} points, {stats['finished']} finished" if episodes else ""),
                  flush=True)
            if done_iterations % cfg["eval_every"] == 0 or done_iterations == cfg["iterations"]:
                checkpoint(pool, stats)
                saved_at = done_iterations
    except BaseException:
        run.finish("failed")
        raise
    finally:
        pool.shutdown(cancel_futures=True)
    run.finish(status)
    out = Path(args.out or run.meta["name"].lower().replace(" ", "-"))
    if (run.folder / "best").exists():
        shutil.copytree(run.folder / "best", out, dirs_exist_ok=True)
        best = run.meta["best"]
        print(f"Run {status}. Best checkpoint {best['checkpoint']} ({best['mean_points']:.1f} mean points) "
              f"is in {out}/. Check it with: python starter/wipeout.py check {out}")
    return 0


def launch_job(run, args: argparse.Namespace) -> int:
    """Hand the run to a Hugging Face Job, which resumes it from the dataset."""
    from huggingface_hub import HfApi, get_token

    if not args.hub:
        raise SystemExit("--on hf needs --hub <user>/<dataset>: the job writes its progress there.")
    repo = os.environ.get("WIPEOUT_REPO", "https://github.com/JJwilkin/MicroDuck-Wipeout")
    ref = os.environ.get("WIPEOUT_REF", "main")
    script = (
        f"git clone --depth 1 -b {ref} {repo} wipeout && cd wipeout && bash starter/setup.sh && "
        "source .venv/bin/activate && export MICRODUCK_RL_DIR=$PWD/.pollen/microduck_rl && "
        f"python starter/wipeout.py train --resume {run.meta['id']} --hub {args.hub}")
    api = HfApi()
    api.create_repo(args.hub, repo_type="dataset", exist_ok=True)
    run.meta["status"] = "queued"
    run._save()
    job = api.run_job(image="ghcr.io/astral-sh/uv:python3.12-bookworm", command=["bash", "-c", script],
                      flavor=args.flavor, timeout=args.timeout, secrets={"HF_TOKEN": get_token()})
    run.meta["job"] = {"id": job.id, "url": job.url, "flavor": args.flavor}
    run._save()
    print(f"Run {run.meta['id']} is training on Hugging Face ({args.flavor}): {job.url}\n"
          f"Follow it with: python starter/wipeout.py runs --hub {args.hub}\n"
          f"Stop it with:   python starter/wipeout.py stop {run.meta['id']} --hub {args.hub}")
    return 0


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    add_arguments(cli)
    sys.exit(train(cli.parse_args()))
