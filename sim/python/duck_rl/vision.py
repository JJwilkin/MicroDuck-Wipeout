"""A camera duck taught by a pilot that sees the course exactly.

The teacher (``dodge-v2``) reads obstacle positions and timings straight from the
simulator. The student sees only what the real Microduck could: its 64 x 64 head camera
and its own body sense. Training is DAgger: race courses while recording what the
teacher would command at every camera frame, fit the student to those commands, then
let the student drive more of the next round so it also learns how to recover from the
spots its own mistakes lead to.

The student exports to a standard duck file (senses ``body`` + ``camera``, drives
``skills``), so it races on the leaderboard exactly like any other camera duck.

The camera refreshes every second control step. The student keeps two feature vectors
in its memory, the last frame's and the frame before it, and shifts them only when the
picture changes, so it always compares two consecutive frames and can tell how fast a
sweeper or ball is moving.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import numpy as np
import torch
from torch import nn

from duck_rl.course import Course
from duck_rl.entry import BODY_LEN, CAMERA_EVERY, CAMERA_PX, SKILL_FILES, SKILLS
from duck_rl.pilots import load_pilot
from duck_rl.replay import record_replay

TEACHER = "dodge-v2"
#: Command limits the race applies (entry.skills_pilot); the student predicts within them.
COMMAND_LOW = np.array([-0.5, -0.3, -1.5], dtype=np.float32)
COMMAND_HIGH = np.array([0.8, 0.3, 1.5], dtype=np.float32)


class CameraStudent(nn.Module):
    """Head camera + body sense -> walking command, with two frames of memory.

    ``width`` scales every layer; ``features`` is the size of one frame's summary, so
    the duck's memory holds ``2 * features`` numbers.
    """

    def __init__(self, width: int = 1, features: int = 64) -> None:
        super().__init__()
        self.config = {"width": width, "features": features}
        self.features = features
        c1, c2, c3 = 16 * width, 32 * width, 32 * width
        self.eye = nn.Sequential(
            nn.Conv2d(3, c1, 5, stride=2, padding=2), nn.ELU(),  # 32
            nn.Conv2d(c1, c2, 3, stride=2, padding=1), nn.ELU(),  # 16
            nn.Conv2d(c2, c3, 3, stride=2, padding=1), nn.ELU(),  # 8
            nn.Conv2d(c3, c3, 3, stride=2, padding=1), nn.ELU(),  # 4
            nn.Flatten(), nn.Linear(c3 * 16, features), nn.Tanh(),
        )
        self.head = nn.Sequential(
            nn.Linear(2 * features + BODY_LEN, 256 * width), nn.ELU(),
            nn.Linear(256 * width, 128 * width), nn.ELU(),
            nn.Linear(128 * width, 3),
        )
        self.register_buffer("low", torch.from_numpy(COMMAND_LOW))
        self.register_buffer("high", torch.from_numpy(COMMAND_HIGH))
        # The student always walks; jumping and trail skills are left for later.
        self.register_buffer("walk", torch.tensor([[1.0, 0.0, 0.0]]))

    def command(self, now: torch.Tensor, before: torch.Tensor, body: torch.Tensor) -> torch.Tensor:
        """Command from this frame's and the previous frame's features."""
        x = torch.cat([now, now - before, body], dim=-1)
        return self.low + (self.high - self.low) * torch.sigmoid(self.head(x))

    def forward(self, body: torch.Tensor, camera: torch.Tensor, memory: torch.Tensor):
        """The duck file's graph: inputs and outputs as contracts/duck-file.md names them."""
        now = self.eye(camera)
        last, before = memory[:, :self.features], memory[:, self.features:]
        changed = ((now - last).abs().sum(dim=-1, keepdim=True) > 1e-6)
        before = torch.where(changed, last, before)
        command = self.command(now, before, body)
        return command, self.walk.expand(body.shape[0], len(SKILLS)), torch.cat([now, before], dim=-1)


@dataclass
class Episode:
    """One race seen at camera rate: frames, body senses and the teacher's commands."""

    frames: np.ndarray  # [n, 64, 64, 3] uint8
    body: np.ndarray  # [n, 61]
    teacher: np.ndarray  # [n, 3]
    result: dict


class _Recorder:
    """A pilot that renders the head camera, asks the teacher, and lets the student drive
    with probability ``1 - beta`` per camera frame."""

    def __init__(self, student: Optional[CameraStudent], beta: float, rng: np.random.Generator):
        self.teacher = load_pilot(TEACHER)
        self.student, self.beta, self.rng = student, beta, rng
        self.renderer = None
        self.step = 0
        self.frames: list[np.ndarray] = []
        self.body: list[np.ndarray] = []
        self.labels: list[np.ndarray] = []
        self.feat_before: Optional[torch.Tensor] = None
        self.drive_teacher = True
        self.student_command = (0.0, 0.0, 0.0)

    def __call__(self, sim, course: Course):
        import mujoco

        if self.renderer is None:
            self.renderer = mujoco.Renderer(sim.model, CAMERA_PX, CAMERA_PX)
        teacher = np.clip(np.asarray(self.teacher(sim, course)[:3], dtype=np.float32), COMMAND_LOW, COMMAND_HIGH)
        if self.step % CAMERA_EVERY == 0:
            self.renderer.update_scene(sim.data, "head_camera")
            frame = self.renderer.render().copy()
            body = sim.policy.get_observations()[:BODY_LEN].astype(np.float32)
            self.frames.append(frame)
            self.body.append(body)
            self.labels.append(teacher)
            self.drive_teacher = self.student is None or self.rng.random() < self.beta
            if self.student is not None:
                with torch.no_grad():
                    now = self.student.eye(torch.from_numpy(frame.transpose(2, 0, 1)[None] / 255.0).float())
                    before = now if self.feat_before is None else self.feat_before
                    cmd = self.student.command(now, before, torch.from_numpy(body[None]))[0].numpy()
                    self.feat_before = now
                self.student_command = tuple(float(v) for v in cmd)
        self.step += 1
        return (*teacher, "walk") if self.drive_teacher else (*self.student_command, "walk")

    def close(self) -> None:
        if self.renderer is not None:
            self.renderer.close()


def collect(course: Course, seed: int, student: Optional[CameraStudent], beta: float) -> Episode:
    """Race ``course`` once, mixing teacher and student, and record every camera frame."""
    torch.set_num_threads(1)
    rec = _Recorder(student, beta, np.random.default_rng(seed))
    try:
        replay = record_replay(course, rec, seed, skills=dict(SKILL_FILES))
    finally:
        rec.close()
    return Episode(np.stack(rec.frames), np.stack(rec.body), np.stack(rec.labels), replay["results"][0])


@dataclass
class Dataset:
    """Every recorded frame once, with the index of the frame before it in its race."""

    frames: np.ndarray  # [n, 64, 64, 3] uint8
    before: np.ndarray  # [n] index into frames
    body: np.ndarray  # [n, 61]
    teacher: np.ndarray  # [n, 3]

    @classmethod
    def empty(cls) -> "Dataset":
        return cls(np.zeros((0, CAMERA_PX, CAMERA_PX, 3), np.uint8), np.zeros(0, np.int64),
                   np.zeros((0, BODY_LEN), np.float32), np.zeros((0, 3), np.float32))

    def add(self, episodes: list[Episode]) -> "Dataset":
        start, before = len(self.frames), [self.before]
        for e in episodes:
            idx = np.arange(start, start + len(e.frames))
            before.append(np.concatenate([idx[:1], idx[:-1]]))
            start += len(e.frames)
        return Dataset(np.concatenate([self.frames] + [e.frames for e in episodes]), np.concatenate(before),
                       np.concatenate([self.body] + [e.body for e in episodes]),
                       np.concatenate([self.teacher] + [e.teacher for e in episodes]))


def fit(student: CameraStudent, data: Dataset, epochs: int, batch: int = 256, lr: float = 1e-3,
        device: str = "cpu") -> float:
    """Fit the student to the teacher's commands on ``device``. Returns the last epoch's mean loss."""
    student.to(device)
    scale = torch.from_numpy(1.0 / (COMMAND_HIGH - COMMAND_LOW)).to(device)
    opt = torch.optim.Adam(student.parameters(), lr=lr)
    n = len(data.teacher)
    loss_sum = 0.0
    for _ in range(epochs):
        order = np.random.permutation(n)
        loss_sum = 0.0
        for i in range(0, n, batch):
            idx = order[i:i + batch]
            pixels = torch.from_numpy(data.frames[np.concatenate([idx, data.before[idx]])]).to(device)
            frames = pixels.permute(0, 3, 1, 2).float() / 255.0
            frames = frames + 0.03 * torch.randn_like(frames)  # camera noise
            feats = student.eye(frames)
            f_now, f_before = feats[:len(idx)], feats[len(idx):]
            pred = student.command(f_now, f_before, torch.from_numpy(data.body[idx]).to(device))
            loss = (((pred - torch.from_numpy(data.teacher[idx]).to(device)) * scale) ** 2).mean()
            opt.zero_grad()
            loss.backward()
            opt.step()
            loss_sum += float(loss.detach()) * len(idx)
    student.to("cpu")
    return loss_sum / n


def export(student: CameraStudent, folder: Path | str, name: str, description: str) -> Path:
    """Write ``student`` as a duck folder: duck.onnx + manifest.json."""
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    student.eval()
    args = (torch.zeros(1, BODY_LEN), torch.zeros(1, 3, CAMERA_PX, CAMERA_PX), torch.zeros(1, 2 * student.features))
    torch.onnx.export(student, args, str(folder / "duck.onnx"), input_names=["body", "camera", "memory"],
                      output_names=["command", "skill", "memory_next"], opset_version=17, dynamo=False)
    template = json.loads((Path(__file__).resolve().parents[3] / "starter/examples/camera-template/manifest.json").read_text())
    template.update(name=name, description=description)
    template["wipeout"] = {"version": 1, "senses": ["body", "camera"], "drives": "skills", "camera": "rgb",
                           "memory": 2 * student.features}
    (folder / "manifest.json").write_text(json.dumps(template, indent=2) + "\n")
    return folder
