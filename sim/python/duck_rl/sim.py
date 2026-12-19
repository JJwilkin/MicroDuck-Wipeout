"""Headless Microduck simulation on top of Pollen's CPU MuJoCo runtime.

Reuses ``scripts/infer_policy.py`` from pollen-robotics/microduck_rl (BAM
actuators, command delay, observation contract) so our ducks walk exactly as
Pollen's policies were trained to, without the interactive viewer.
"""

from __future__ import annotations

import contextlib
import importlib.util
import io
import math
import os
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Optional

import mujoco
import numpy as np

POLLEN_RL_DIR = Path(
    os.environ.get("MICRODUCK_RL_DIR", "/home/user/pollen-robotics/microduck_rl")
)
POLICY_DIR = Path(__file__).resolve().parent.parent / "policies"
CONTROL_HZ = 50
#: velstand was trained on the backlash model (Mjlab-VelStand-Rough-Backlash).
BACKLASH_SCENE = "src/mjlab_microduck/robot/microduck/scene_backlash.xml"
PHYSICS_STEPS_PER_CONTROL = 4


def _load_pollen_runtime():
    """Import Pollen's infer_policy.py as a module, with its src/ on the path."""
    sys.path.insert(0, str(POLLEN_RL_DIR / "src"))
    spec = importlib.util.spec_from_file_location(
        "pollen_infer_policy", POLLEN_RL_DIR / "scripts" / "infer_policy.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


_runtime = None


@contextlib.contextmanager
def quiet_runtime():
    """Build Pollen runtime objects without their prints and with one-thread ONNX sessions.

    Pollen's runtime opens each policy with onnxruntime's defaults: a thread pool as wide as
    the machine, per session. These networks are tiny, so the pools only cost time, and a
    process that builds many simulators (training, the race server) never gets their memory
    back. Inside this block a session opened without options gets one thread.
    """
    import onnxruntime as ort

    original = ort.InferenceSession

    class OneThread(original):
        def __init__(self, path, sess_options=None, **kwargs):
            if sess_options is None:
                sess_options = ort.SessionOptions()
                sess_options.intra_op_num_threads = 1
                sess_options.inter_op_num_threads = 1
            super().__init__(path, sess_options, **kwargs)

    ort.InferenceSession = OneThread
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            yield
    finally:
        ort.InferenceSession = original


def runtime():
    global _runtime
    if _runtime is None:
        _runtime = _load_pollen_runtime()
    return _runtime


@dataclass
class Pose:
    t: float
    x: float
    y: float
    yaw: float
    z: float


@dataclass
class Rollout:
    """What one episode produced, sampled at the control rate."""

    poses: list[Pose] = field(default_factory=list)
    commands: list[tuple[float, float, float]] = field(default_factory=list)
    fell: bool = False

    def as_arrays(self) -> dict[str, np.ndarray]:
        return {
            "t": np.array([p.t for p in self.poses]),
            "x": np.array([p.x for p in self.poses]),
            "y": np.array([p.y for p in self.poses]),
            "yaw": np.array([p.yaw for p in self.poses]),
            "z": np.array([p.z for p in self.poses]),
        }


Controller = Callable[["DuckSim"], tuple[float, float, float]]
Residual = Callable[["DuckSim", np.ndarray], np.ndarray]


class DuckSim:
    """One Microduck on a flat floor, driven by Pollen's velstand policy.

    ``step(command)`` advances one 50 Hz control step with a body-frame
    velocity command (forward m/s, lateral m/s, yaw rate rad/s). An optional
    residual adds a correction to the policy's joint action before it is sent.
    """

    FALL_HEIGHT_M = 0.07
    #: The skate blades (``duck_rl.skates.Blades``) when the duck wears skates.
    blades = None
    #: ``duck_rl.track.Track`` of a course that curves; ``pose()`` then reads along it.
    track = None

    def __init__(
        self,
        walking_onnx: Path = POLICY_DIR / "velstand.onnx",
        scene_xml: Optional[str] = None,
        seed: int = 0,
        vin: float = 7.4,
        ground_z: float = 0.0,
    ):
        self.ground_z = ground_z
        #: Called with (data, t) before each physics step, to move obstacles.
        self.on_physics_step: Optional[Callable[[mujoco.MjData, float], None]] = None
        rt = runtime()
        cwd = os.getcwd()
        os.chdir(POLLEN_RL_DIR)
        try:
            with quiet_runtime():
                bam_model = rt.load_bam_model(rt.BAM_KP_FW, vin, 0.0)
                self.model, self.data, self.bam_ctrl, _ = rt.load_mujoco_with_bam(
                    scene_xml or BACKLASH_SCENE,
                    bam_model,
                    0.005,
                    0.1,
                    rt.BAM_VIN_MIN,
                )
                self.policy = rt.PolicyInference(
                    self.model,
                    self.data,
                    bam_ctrl=self.bam_ctrl,
                    walking_onnx_path=str(walking_onnx),
                    new_cmd_obs=True,
                    use_projected_gravity=True,
                )
        finally:
            os.chdir(cwd)
        self._read_joints_through_backlash()
        self._aim_head_camera()
        self.rng = np.random.default_rng(seed)
        self._seed = seed
        joint = mujoco.mj_name2id(
            self.model, mujoco.mjtObj.mjOBJ_JOINT, "trunk_base_freejoint"
        )
        self.qpos_adr = self.model.jnt_qposadr[joint]
        self.reset()

    def _aim_head_camera(self) -> None:
        """Point ``head_camera`` out of the face, as the real camera looks.

        Pollen's export gives the camera a frame turned 180 degrees from its site, so it
        renders the back of the duck's own head. The ``head_camera`` site carries the
        lens frame (x out of the face, z up); a MuJoCo camera looks down its -z with y up.
        """
        cam = mujoco.mj_name2id(self.model, mujoco.mjtObj.mjOBJ_CAMERA, "head_camera")
        site = mujoco.mj_name2id(self.model, mujoco.mjtObj.mjOBJ_SITE, "head_camera")
        if cam < 0 or site < 0:
            return
        lens_in_site = np.array([[0.0, 0.0, -1.0], [-1.0, 0.0, 0.0], [0.0, 1.0, 0.0]])
        turn = np.zeros(4)
        mujoco.mju_mat2Quat(turn, lens_in_site.ravel())
        mujoco.mju_mulQuat(self.model.cam_quat[cam], self.model.site_quat[site], turn)

    def _read_joints_through_backlash(self) -> None:
        """Observe servo + backlash angle, as the real encoder and training do.

        Pollen's CPU runtime reads only the servo joint. On the backlash model
        the velstand policy was trained on, the encoder sits after the gear
        play, so each observed joint is ``qpos[servo] + qpos[backlash]``.
        """
        policy = self.policy
        qpos_extra, qvel_extra = [], []
        for name in policy.policy_joint_names:
            joint = mujoco.mj_name2id(
                self.model, mujoco.mjtObj.mjOBJ_JOINT, f"passive_{name}_backlash"
            )
            if joint < 0:
                return
            qpos_extra.append(int(self.model.jnt_qposadr[joint]))
            qvel_extra.append(int(self.model.jnt_dofadr[joint]))
        data = self.data

        def joint_pos_relative():
            pos = data.qpos[policy.joint_qpos_indices] + data.qpos[qpos_extra]
            return pos.astype(np.float32) - policy.default_pose

        def joint_vel():
            vel = data.qvel[policy.joint_qvel_indices] + data.qvel[qvel_extra]
            return vel.astype(np.float32)

        policy.get_joint_pos_relative = joint_pos_relative
        policy.get_joint_vel = joint_vel

    def reset(self, x: float = 0.0, y: float = 0.0, yaw: float = 0.0) -> None:
        rt = runtime()
        mujoco.mj_resetData(self.model, self.data)
        if self.on_physics_step is not None:
            self.on_physics_step(self.data, 0.0)
        adr = self.qpos_adr
        self.data.qpos[adr : adr + 3] = [x, y, self.ground_z + 0.125]
        self.data.qpos[adr + 3 : adr + 7] = [
            math.cos(yaw / 2),
            0.0,
            0.0,
            math.sin(yaw / 2),
        ]
        for i, qpos_idx in enumerate(self.policy.joint_qpos_indices):
            self.data.qpos[qpos_idx] = self.policy.default_pose[i]
        self.policy.last_action = np.zeros_like(self.policy.last_action)
        self.bam_ctrl.reset(self.data.qpos)
        self.policy.bam_delay = rt.BamCommandDelay(
            rt.BAM_DELAY_MIN_LAG, rt.BAM_DELAY_MAX_LAG, seed=self._seed
        )
        self.policy.bam_delay.reset(self.policy.full_targets(self.policy.default_pose))
        self.policy.set_position_targets(self.policy.default_pose)
        mujoco.mj_forward(self.model, self.data)
        self.t = 0.0
        self.set_command(0.0, 0.0, 0.0)

    def set_command(self, vx: float, vy: float, wz: float) -> None:
        """Velocity command in course coordinates.

        On a curved ``track`` a yaw rate of 0 means following the centreline, so the turn of
        the course under the duck is added: ``vx`` metres a second along a bend of curvature
        ``k`` turns the duck at ``vx * k`` on top of ``wz``.
        """
        if self.track is not None:
            wz += vx * self.track.curvature(self.pose().x)
        with contextlib.redirect_stdout(io.StringIO()):
            self.policy.set_vel_cmd(vx, vy, wz)

    def world_pose(self) -> Pose:
        """Trunk pose in world coordinates."""
        adr = self.qpos_adr
        x, y, z = self.data.qpos[adr : adr + 3]
        w, qx, qy, qz = self.data.qpos[adr + 3 : adr + 7]
        yaw = math.atan2(2 * (w * qz + qx * qy), 1 - 2 * (qy * qy + qz * qz))
        return Pose(self.t, float(x), float(y), yaw, float(z))

    def pose(self) -> Pose:
        """Trunk pose in course coordinates: x along the centreline, y to its left, yaw
        relative to it. Without a curved ``track`` this is the world pose."""
        pose = self.world_pose()
        if self.track is None:
            return pose
        x, y, yaw = self.track.to_course(pose.x, pose.y, pose.z, pose.yaw)
        return Pose(pose.t, x, y, yaw, pose.z)

    def fallen(self) -> bool:
        return self.data.qpos[self.qpos_adr + 2] < self.ground_z + self.FALL_HEIGHT_M

    def step(self, residual: Optional[Residual] = None) -> None:
        action = self.policy.infer()
        if residual is not None:
            action = action + residual(self, action)
            self.policy.last_action = action.copy()
        self.policy.apply_action(action)
        for _ in range(PHYSICS_STEPS_PER_CONTROL):
            if self.on_physics_step is not None:
                self.on_physics_step(self.data, self.data.time)
            self.policy.bam_delay.apply(self.bam_ctrl)
            self.bam_ctrl.update()
            mujoco.mj_step(self.model, self.data)
        self.t += 1.0 / CONTROL_HZ

    def run(
        self,
        controller: Controller,
        duration_s: float,
        residual: Optional[Residual] = None,
        stop_on_fall: bool = True,
    ) -> Rollout:
        """Run ``controller`` (which returns a command each step) for a duration."""
        rollout = Rollout()
        for _ in range(int(duration_s * CONTROL_HZ)):
            command = controller(self)
            self.set_command(*command)
            rollout.commands.append(tuple(float(c) for c in command))
            self.step(residual)
            rollout.poses.append(self.pose())
            if self.fallen():
                rollout.fell = True
                if stop_on_fall:
                    break
        return rollout
