"""Score a walking checkpoint on the level task's courses, as raced (hardest row), on CPU.

Run from Pollen's microduck_rl checkout after `training/setup_level_task.sh`:

    uv run python -I <this file> <model.pt> [--envs-per-course 8] [--row 5] [--out bench.json]

Prints, per course: how many ducks reached the finish, how many ended in the water, and the
mean share of the course covered. Uses the policy's mean action.
"""

from __future__ import annotations

import argparse
import json

import torch
from mjlab.envs import ManagerBasedRlEnv
from mjlab.rl import RslRlVecEnvWrapper
from mjlab.tasks.registry import load_env_cfg

from mjlab_microduck.tasks import duck_level_env_cfg as level

TASK = "Mjlab-DuckLevel-Backlash-MicroDuck"


def load_actor(path: str):
    weights = torch.load(path, map_location="cpu", weights_only=False)["actor_state_dict"]
    layers = [(weights[f"mlp.{i}.weight"], weights[f"mlp.{i}.bias"]) for i in (0, 2, 4, 6)]
    mean, std = weights["obs_normalizer._mean"], weights["obs_normalizer._std"]

    def act(obs: torch.Tensor) -> torch.Tensor:
        x = (obs - mean) / (std + 1e-2)
        for i, (w, b) in enumerate(layers):
            x = x @ w.T + b
            if i < len(layers) - 1:
                x = torch.nn.functional.elu(x)
        return x

    return act


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkpoint")
    parser.add_argument("--envs-per-course", type=int, default=8)
    parser.add_argument("--row", type=int, default=level.ROWS - 1, help="terrain row, 0 easiest")
    parser.add_argument("--out")
    args = parser.parse_args()
    courses = level.COURSES
    count = args.envs_per_course * len(courses)
    cfg = load_env_cfg(TASK)
    cfg.scene.num_envs = count
    cfg.curriculum.pop("terrain_levels")
    env = RslRlVecEnvWrapper(ManagerBasedRlEnv(cfg=cfg, device="cpu"))
    base = env.unwrapped
    terrain = base.scene.terrain
    everyone = torch.arange(count)
    terrain.terrain_levels[:] = args.row
    terrain.update_env_origins(everyone, torch.zeros(count, dtype=torch.bool), torch.zeros(count, dtype=torch.bool))
    base.reset()
    act = load_actor(args.checkpoint)
    obs = env.get_observations()["actor"]
    open_runs = torch.ones(count, dtype=torch.bool)
    rows: list[dict] = [{} for _ in range(count)]
    course_of = terrain.terrain_types.tolist()
    with torch.no_grad():
        for _ in range(int(cfg.episode_length_s / base.step_dt) + 1):
            before = level._state(base)["best_x"].clone()
            obs_td, _, done, _ = env.step(act(obs))
            obs = obs_td["actor"]
            manager = base.termination_manager
            for i in (done & open_runs).nonzero().flatten().tolist():
                ended_by = [n for n in manager.active_terms if bool(manager.get_term(n)[i])]
                finish_x = courses[course_of[i]]["finish_x"]
                rows[i] = {"course": courses[course_of[i]]["name"], "ended_by": ended_by,
                           "covered": round(min(float(before[i]) / finish_x, 1.0), 3)}
                open_runs[i] = False
            if not open_runs.any():
                break
    summary = {}
    for index, course in enumerate(courses):
        mine = [r for i, r in enumerate(rows) if course_of[i] == index and r]
        summary[course["name"]] = {
            "runs": len(mine),
            "finished": sum("at_finish" in r["ended_by"] for r in mine),
            "water": sum("in_water" in r["ended_by"] for r in mine),
            "covered": round(sum(r["covered"] for r in mine) / max(len(mine), 1), 3),
        }
        print(f"{course.get('title', course['name'])[:24]:24} finished {summary[course['name']]['finished']}/{len(mine)}"
              f"  water {summary[course['name']]['water']}  covered {summary[course['name']]['covered']:.0%}")
    if args.out:
        with open(args.out, "w") as out:
            json.dump({"row": args.row, "courses": summary, "runs": rows}, out, indent=1)


if __name__ == "__main__":
    main()
