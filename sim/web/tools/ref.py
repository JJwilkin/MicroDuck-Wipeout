import json, sys, os
from pathlib import Path
import numpy as np, mujoco
sys.path.insert(0, "/mnt/project-files/duck-rl")
from duck_rl import sim as duck_sim
from duck_rl.course import Course, MovingObstacles, build_scene_xml, DECK_TOP_M
from duck_rl.run import make_sim
OUT = Path("/tmp/exp/out")
courses = {c["name"]: c for c in json.load(open("/mnt/project-files/duck-game/courses.json"))}
def slim_sim(course):
    scenes = json.load(open(OUT / "scenes.json"))
    p = OUT / "_s.xml"; p.write_text(scenes[course.name])
    sim = duck_sim.DuckSim(scene_xml=str(p), seed=0, ground_z=DECK_TOP_M)
    obstacles = MovingObstacles(course, sim.model)
    sim.on_physics_step = obstacles.update
    sim.reset()
    return sim
def roll(sim, steps, cmd):
    log = []
    for i in range(steps):
        sim.set_command(*cmd)
        obs = sim.policy.get_observations().copy()
        sim.step()
        adr = sim.qpos_adr
        log.append(dict(obs=obs.tolist(), action=sim.policy.last_action.tolist(), base=sim.data.qpos[adr:adr+7].tolist(), ctrl=sim.data.ctrl.tolist()))
    return log
name = sys.argv[1]; course = Course.from_dict({k: v for k, v in courses[name].items() if k not in ("kind", "bot", "finish_x")})
cmd = (0.35, 0.0, 0.3)
import contextlib, io
with contextlib.redirect_stdout(io.StringIO()):
    full = roll(make_sim(course), 300, cmd)
    slim = roll(slim_sim(course), 300, cmd)
for i in (0, 10, 50, 100, 200, 299):
    print(i, np.abs(np.array(full[i]["base"]) - np.array(slim[i]["base"])).max(), np.round(slim[i]["base"][:3], 4))
lags = np.random.default_rng(0).integers(3, 7, size=4 * 300).tolist()
json.dump(dict(course=name, cmd=cmd, lags=lags, steps=slim), open(OUT / "ref.json", "w"))
