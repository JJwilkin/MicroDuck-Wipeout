"""Pictures of a course run: a chase-camera clip and a top-down course map.

Set ``MUJOCO_GL=egl`` for headless rendering.
"""

from __future__ import annotations

import math
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.patches as patches
import matplotlib.pyplot as plt
import mujoco
import numpy as np
from PIL import Image

from duck_rl.course import DECK_HALF_WIDTH_M, START_RUNUP_M, Course

OUTCOME_COLOURS = {
    "finished": "#1a9850",
    "fell": "#d73027",
    "splashed": "#2166ac",
    "timed_out": "#fdae61",
}
SEGMENT_COLOURS = {
    "steps": "#d6604d", "ramp": "#d6604d", "rubble": "#8c8c8c",
    "slick": "#9ecae1", "bouncy": "#f781bf", "beam": "#a6761d",
    "sweeper": "#e41a1c", "swing_ball": "#ff7f00", "turntable": "#4daf4a",
    "pusher": "#2b5fd9", "snowball": "#dfe9f5", "slope": "#d6604d", "gap": "#2166ac",
}


class ChaseRecorder:
    """Records frames from a camera that follows the duck from behind and above."""

    def __init__(self, model: mujoco.MjModel, width: int = 480, height: int = 270,
                 fps: int = 10):
        self.renderer = mujoco.Renderer(model, height, width)
        self.camera = mujoco.MjvCamera()
        self.camera.type = mujoco.mjtCamera.mjCAMERA_FREE
        self.camera.distance = 0.9
        self.camera.azimuth = 215
        self.camera.elevation = -25
        self.fps = fps
        self.frames: list[np.ndarray] = []
        #: Sim time before which captures are skipped, to film only a run's end.
        self.start_time = 0.0
        #: Control steps (50 Hz) between frames; raise it for a sped-up clip.
        self.capture_every = max(1, 50 // fps)

    def capture(self, data: mujoco.MjData, duck_xyz) -> None:
        if data.time < self.start_time:
            return
        self.camera.lookat[:] = [duck_xyz[0] + 0.1, duck_xyz[1] * 0.5, 0.08]
        self.renderer.update_scene(data, self.camera)
        self.frames.append(self.renderer.render().copy())

    def save_gif(self, path: Path, scale: float = 0.67) -> Path:
        size = (int(self.frames[0].shape[1] * scale), int(self.frames[0].shape[0] * scale))
        images = [Image.fromarray(f).resize(size) for f in self.frames]
        images[0].save(path, save_all=True, append_images=images[1:],
                       duration=int(1000 / self.fps), loop=0)
        return path

    def save_still(self, path: Path, index: int = -1) -> Path:
        Image.fromarray(self.frames[index]).save(path)
        return path


def course_map(course: Course, path: list[list[float]], score: dict, out: Path) -> Path:
    """Top-down map of the deck and obstacles with the duck's path over it."""
    fig, ax = plt.subplots(figsize=(8, 2.6), dpi=100)
    ax.set_facecolor("#3d7fc2")
    length = course.finish_x + 0.3
    ax.add_patch(patches.Rectangle((-0.2, -DECK_HALF_WIDTH_M), length + 0.2,
                                   2 * DECK_HALF_WIDTH_M, color="#f2cc40", zorder=1))
    x = START_RUNUP_M
    for seg in course.segments:
        colour = SEGMENT_COLOURS.get(seg.type)
        if colour:
            half = seg.size if seg.type == "beam" else DECK_HALF_WIDTH_M
            if seg.type == "beam":
                ax.add_patch(patches.Rectangle((x, -DECK_HALF_WIDTH_M), seg.length,
                                               2 * DECK_HALF_WIDTH_M, color="#3d7fc2", zorder=2))
            if seg.type == "turntable":
                ax.add_patch(patches.Rectangle((x, -DECK_HALF_WIDTH_M), seg.length,
                                               2 * DECK_HALF_WIDTH_M, color="#3d7fc2", zorder=2))
                ax.add_patch(patches.Circle((x + seg.length / 2, 0), seg.length / 2,
                                            color=colour, zorder=3))
            else:
                ax.add_patch(patches.Rectangle((x, -half), seg.length, 2 * half,
                                               color=colour, alpha=0.85, zorder=3))
            ax.text(x + seg.length / 2, DECK_HALF_WIDTH_M + 0.03, seg.type.replace("_", " "),
                    ha="center", va="bottom", fontsize=8, color="white")
        x += seg.length
    ax.plot([course.finish_x] * 2, [-DECK_HALF_WIDTH_M, DECK_HALF_WIDTH_M],
            color="white", lw=3, zorder=4)
    if path:
        xs = [p[1] for p in path]
        ys = [p[2] for p in path]
        colour = OUTCOME_COLOURS.get(score["outcome"], "black")
        ax.plot(xs, ys, color="black", lw=2.5, zorder=5)
        ax.scatter([xs[-1]], [ys[-1]], s=80, color=colour, edgecolor="white", zorder=6)
    ax.set_xlim(-0.2, length)
    ax.set_ylim(-DECK_HALF_WIDTH_M - 0.12, DECK_HALF_WIDTH_M + 0.12)
    ax.set_aspect("equal")
    ax.set_xticks([])
    ax.set_yticks([])
    title = f"{course.name}: {score['outcome'].replace('_', ' ')}"
    if score.get("finish_time_s") is not None:
        title += f" in {score['finish_time_s']:.1f} s"
    else:
        title += f", {score['progress'] * 100:.0f}% of the course"
    ax.set_title(title, fontsize=10)
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)
    return out
