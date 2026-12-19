"""A suggested layout of the Snow Peak cup round its mountain, and MuJoCo mock-up renders.

Usage, from the repository root, with MICRODUCK_RL_DIR set and ``MUJOCO_GL=egl``:

    PYTHONPATH=sim/python python tools/peak_mockup.py [out_dir]

Places each course of ``peak_round_courses`` on a cone so its centre line follows a contour
that shrinks as the trail winds up, writes the placements to
``astra/context/peak-round-layout.json`` and renders four views of a rough mountain with the
courses on it into ``out_dir`` (default ``/tmp/peak-mockup``). The layout is a suggestion for
the world; only the course shapes are fixed.
"""
import json, math, re, sys
from pathlib import Path
import numpy as np, mujoco
from PIL import Image, ImageDraw, ImageFont
from duck_rl.course import peak_round_courses, course_xml, DECK_TOP_M
from duck_rl.track import Track
from duck_rl.scoring import segment_bases

R_BASE, H = 4.6, 4.2           # mountain base radius and height (m)
def cone(r): return max(0.0, H * (1 - r / R_BASE))
courses = peak_round_courses()
R0, PER_TURN = 4.1, 1.45      # trail radius at the start, and how much it shrinks per lap

def world(c, place, x, y=0.0):
    X0, Y0, th, Z0 = place
    px, py, h = Track(c.to_dict()).at(x, y)
    return (X0 + px*math.cos(th) - py*math.sin(th), Y0 + px*math.sin(th) + py*math.cos(th), th + h)

placements = []
bearing = -math.pi/2           # south
swept = 0.0
for c in courses:
    r = max(0.9, R0 - PER_TURN * swept / (2 * math.pi))
    d = c.to_dict(); t = Track(d); bases, fin = segment_bases(d)
    xs = np.linspace(-0.2, c.deck_length, 40)
    best = None
    for dr in np.arange(-0.4, 0.41, 0.1):
      for dh in np.radians(np.arange(-60, 61, 4)):
        X0, Y0 = (r+dr)*math.cos(bearing), (r+dr)*math.sin(bearing)
        th = bearing + math.pi/2 + dh
        pts = [world(c, (X0, Y0, th, 0), x) for x in xs]
        rs = [math.hypot(p[0], p[1]) for p in pts]
        # follow a radius that shrinks as the trail goes round
        bs = np.unwrap([math.atan2(p[1], p[0]) for p in pts])
        target = [r - PER_TURN * (b - bs[0]) / (2*math.pi) for b in bs]
        err = np.mean([(a - b)**2 for a, b in zip(rs, target)]) + (0.0 if bs[-1] > bs[0] else 1.0)
        if best is None or err < best[0]: best = (err, th, r+dr)
    th, r = best[1], best[2]
    Z0 = cone(r) - DECK_TOP_M - fin/2
    placements.append((r*math.cos(bearing), r*math.sin(bearing), th, Z0))
    ex, ey, _ = world(c, placements[-1], c.deck_length)
    nb = math.atan2(ey, ex) + math.radians(14)
    swept += (nb - bearing) % (2*math.pi)
    bearing = nb
    print(c.name, "r", r, "start bearing", round(math.degrees(math.atan2(placements[-1][1], placements[-1][0]))), "Z", round(Z0,2), "fit", round(best[0]**.5,2))

ROOT = Path(__file__).resolve().parent.parent
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/peak-mockup")
OUT.mkdir(parents=True, exist_ok=True)
(ROOT / "astra/context/peak-round-layout.json").write_text(json.dumps({
    "note": "Suggested placement of each course's start (world x, y in metres, heading in radians, "
            "base height z of the course origin) on a mountain of base radius "
            f"{R_BASE} m and height {H} m centred on the origin. Free to change.",
    "courses": [{"name": c.name, "x": round(p[0], 3), "y": round(p[1], 3),
                 "heading": round(p[2], 4), "z": round(p[3], 3)}
                for c, p in zip(courses, placements)]}, indent=1) + "\n")

# heightfield: the cone with a bench cut for every course
N, SPAN = 520, 11.0
g = np.linspace(-SPAN/2, SPAN/2, N); GX, GY = np.meshgrid(g, g)
Hgt = np.maximum(0, H*(1 - np.hypot(GX, GY)/R_BASE))
for c, place in zip(courses, placements):
    d = c.to_dict(); t = Track(d)
    for x in np.arange(-0.2, c.deck_length, 0.04):
        X, Y, _ = world(c, place, x)
        zt = place[3] + t._ground(x) - 0.004
        dist = np.hypot(GX - X, GY - Y)
        near = dist < 0.9
        shoulder = zt + np.clip(dist - 0.26, 0, None) * 0.9
        Hgt[near] = np.minimum(Hgt[near], shoulder[near])
        Hgt[dist < 0.26] = np.maximum(np.minimum(Hgt[dist < 0.26], zt), zt - 0.05)
Hgt = np.clip(Hgt, 0, None)
top = Hgt.max(); elev = (Hgt / top)

parts = []
for n, (c, (X0, Y0, th, Z0)) in enumerate(zip(courses, placements)):
    geoms, bodies = course_xml(c)
    xml = "".join(geoms + bodies)
    xml = re.sub(r'name="', f'name="c{n}_', xml)
    parts.append(f'<frame pos="{X0:.4f} {Y0:.4f} {Z0:.4f}" euler="0 0 {th:.5f}">{xml}</frame>')
scene = f"""<mujoco><compiler angle="radian"/><visual><global offwidth="1600" offheight="1000"/><quality shadowsize="8192"/>
<headlight ambient="0.45 0.45 0.5" diffuse="0.5 0.5 0.5"/><map zfar="60"/></visual>
<asset><texture type="skybox" builtin="gradient" rgb1="0.55 0.75 0.95" rgb2="0.85 0.92 1" width="512" height="3072"/>
<hfield name="peak" nrow="{N}" ncol="{N}" size="{SPAN/2} {SPAN/2} {top:.3f} 0.05" elevation="{' '.join(f'{v:.4f}' for v in elev.ravel())}"/></asset>
<worldbody><light pos="4 -6 12" dir="-0.3 0.5 -1" directional="true" castshadow="true" diffuse="0.6 0.6 0.6"/>
<geom type="plane" size="30 30 0.1" rgba="0.2 0.45 0.7 1" pos="0 0 0.02"/>
<geom type="hfield" hfield="peak" rgba="0.93 0.95 1 1"/>
{''.join(parts)}</worldbody></mujoco>"""
m = mujoco.MjModel.from_xml_string(scene); d = mujoco.MjData(m); mujoco.mj_forward(m, d)
r = mujoco.Renderer(m, 1000, 1600)
font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 30)
for name, az, el, dist, look in (("orbit-south", -90, -22, 13.5, 1.4), ("orbit-east", 10, -26, 13.5, 1.4),
                                 ("orbit-north", 120, -30, 13.5, 1.4), ("top", -90, -89, 14, 0)):
    cam = mujoco.MjvCamera(); cam.type = mujoco.mjtCamera.mjCAMERA_FREE
    cam.lookat[:] = [0, 0, look]; cam.distance = dist; cam.azimuth = az; cam.elevation = el
    r.update_scene(d, cam); img = Image.fromarray(r.render())
    ImageDraw.Draw(img).text((24, 18), "Snow Peak mock-up: the eight curved courses on one mountain (sim geometry, not final art)", fill=(20, 40, 70), font=font)
    img.save(OUT / f"{name}.jpg", quality=88)
print("done")
