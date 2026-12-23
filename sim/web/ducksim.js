// The Microduck in MuJoCo, driven by Pollen's velstand walking policy.
// A JavaScript port of duck_rl/sim.py, duck_rl/jump.py's skill handover and the parts of Pollen's
// scripts/infer_policy.py and Rhoban's BAM actuator model that it uses, so
// the browser duck walks the way the Python one does: 200 Hz physics, BAM
// servo model with battery sag and command delay, 50 Hz policy.
import { Blades, skatesRobotXml, skatesScene } from './skates.js'
import { Track } from './track.js'

export const DECK_TOP = 0.03
export const CONTROL_HZ = 50
const PHYSICS_PER_CONTROL = 4

export function unpack64(text) {
  const raw = atob(text), bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

/** Writes the robot model and its collision hulls where scenes can include them. */
export function installRobot(mujoco, duck) {
  for (const dir of ['/duck', '/duck/hull']) try { mujoco.FS.mkdir(dir) } catch {}
  mujoco.FS.writeFile('/duck/robot.xml', duck.robot_xml)
  for (const [name, data] of Object.entries(duck.hulls)) mujoco.FS.writeFile('/duck/hull/' + name, unpack64(data))
}

/** The walking policy: a small MLP with ELU, read from the exported ONNX weights (base64 float32). */
export class Policy {
  constructor(layout, weights) {
    const all = new Float32Array(unpack64(weights).buffer)
    let at = 0
    const take = ([, shape]) => {
      const size = shape.reduce((a, b) => a * b, 1)
      return all.subarray(at, (at += size))
    }
    this.mean = take(layout[0])
    this.std = take(layout[1])
    this.layers = []
    for (let i = 2; i < layout.length; i += 2)
      this.layers.push({ w: take(layout[i]), b: take(layout[i + 1]), rows: layout[i][1][0], cols: layout[i][1][1] })
  }

  run(obs) {
    let x = new Float32Array(obs.length)
    for (let i = 0; i < x.length; i++) x[i] = (obs[i] - this.mean[i]) / this.std[i]
    this.layers.forEach(({ w, b, rows, cols }, n) => {
      const y = new Float32Array(rows)
      for (let r = 0; r < rows; r++) {
        let sum = b[r]
        const row = r * cols
        for (let c = 0; c < cols; c++) sum += w[row + c] * x[c]
        y[r] = n < this.layers.length - 1 && sum < 0 ? Math.expm1(sum) : sum
      }
      x = y
    })
    return x
  }
}

/** Length of one snowball's crossing, from off the left edge to off the right edge (course.py). */
export const snowballTrack = (seg) => 2 * (0.22 + 0.12 + seg.size)
/** Where snowball `k` is across the deck at time `t` (+ left), as course.snowball_y. */
export function snowballY(seg, k, t) {
  const span = snowballTrack(seg), d = (((seg.rate * t + k * 0.43 * span) % span) + span) % span
  return span / 2 - d
}

/** Moves a course's sweepers, balls, paddles, snowballs and turntables, as duck_rl MovingObstacles does. */
class MovingObstacles {
  constructor(mujoco, model, course) {
    this.parts = []
    // Turntables are real hinged bodies, so that friction carries the duck round.
    this.spinners = []
    const body = (name) => mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY.value, name)
    const track = new Track(course)
    course.segments.forEach((seg, i) => {
      // Sideways moves follow the segment's own y axis, which a bend may have turned.
      const heading = track.start(i)[2], across = [-Math.sin(heading), Math.cos(heading)]
      const suffix = { sweeper: () => 'sweeper', turntable: () => 'turntable', pusher: (k) => 'paddle' + k, swing_ball: (k) => 'ball' + k, snowball: (k) => 'snow' + k }[seg.type]
      if (!suffix) return
      if (seg.type === 'turntable') {
        const joint = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_JOINT.value, `s${i}_turntable_spin`)
        this.spinners.push({ seg, qpos: model.jnt_qposadr[joint], dof: model.jnt_dofadr[joint] })
        return
      }
      for (let k = 0; ; k++) {
        const id = body(`s${i}_${suffix(k)}`)
        if (id < 0) break
        this.parts.push({ seg, k, heading, across, mocap: model.body_mocapid[id], home: Array.from(model.body_pos.subarray(3 * id, 3 * id + 3)) })
        if (seg.type === 'sweeper') break
      }
    })
  }

  update(data, t) {
    const pos = data.mocap_pos, quat = data.mocap_quat
    for (const { seg, qpos, dof } of this.spinners) {
      data.qpos[qpos] = seg.size * t + seg.rate
      data.qvel[dof] = seg.size
    }
    for (const { seg, k, heading, across, mocap, home } of this.parts) {
      if (seg.type === 'sweeper') {
        const angle = seg.size * t + seg.rate + heading
        quat.set([Math.cos(angle / 2), 0, 0, Math.sin(angle / 2)], 4 * mocap)
      } else if (seg.type === 'pusher') {
        const cycle = (seg.rate * t + k * 0.37) % 1
        const reach = seg.size * (cycle < 0.15 ? cycle / 0.15 : (1 - cycle) / 0.85)
        const side = k % 2 === 0 ? 1 : -1
        pos.set([home[0] - side * reach * across[0], home[1] - side * reach * across[1], home[2]], 3 * mocap)
      } else if (seg.type === 'snowball') {
        // Rolls without slipping: it turns about the course's forward axis as it crosses.
        const span = snowballTrack(seg), y = snowballY(seg, k, t)
        pos.set([home[0] + y * across[0], home[1] + y * across[1], home[2]], 3 * mocap)
        const spin = (span / 2 - y) / seg.size / 2
        quat.set([Math.cos(spin), Math.sin(spin) * Math.cos(heading), Math.sin(spin) * Math.sin(heading), 0], 4 * mocap)
      } else {
        const y = seg.size * Math.sin(2 * Math.PI * seg.rate * t + k * Math.PI * 0.7)
        pos.set([home[0] + y * across[0], home[1] + y * across[1], home[2]], 3 * mocap)
      }
    }
  }
}

export class DuckSim {
  /**
   * @param mujoco The loaded MuJoCo module, after installRobot.
   * @param duck The exported duck.json (BAM parameters and policy layout).
   * @param policies The skills by name, as `{ layout, weights, joint_names, default_pose }` from
   *     duck.json. `walk` drives the duck unless `use` hands it to another.
   * @param course The course data.
   * @param sceneXml The course's MuJoCo scene, which includes robot.xml.
   * @param options `skates`: the duck wears skates (see skates.js), blades raised; `this.blades`
   *     lowers and raises them.
   */
  constructor(mujoco, duck, policies, course, sceneXml, { skates = false } = {}) {
    this.mujoco = mujoco
    this.course = course
    const track = new Track(course)
    /** The course's centreline when it curves; `pose()` and `setCommand` then read along it. */
    this.track = track.curved ? track : null
    if (skates) {
      mujoco.FS.writeFile('/duck/robot_skates.xml', (duck.skatesXml ??= skatesRobotXml(duck.robot_xml)))
      sceneXml = skatesScene(sceneXml)
    }
    mujoco.FS.writeFile('/duck/scene.xml', sceneXml)
    const model = (this.model = mujoco.MjModel.from_xml_path('/duck/scene.xml'))
    const data = (this.data = new mujoco.MjData(model))
    /** The skate blades when the duck wears skates, else null. */
    this.blades = skates ? new Blades(mujoco, model) : null
    const id = (type, name) => mujoco.mj_name2id(model, mujoco.mjtObj[type].value, name)
    const jointAdr = (name) => {
      const j = id('mjOBJ_JOINT', name)
      return { qpos: model.jnt_qposadr[j], dof: model.jnt_dofadr[j], joint: j }
    }

    const bam = (this.bam = duck.bam)
    this.servos = bam.actuators.map((name, i) => {
      const actuator = id('mjOBJ_ACTUATOR', name)
      const joint = model.actuator_trnid[2 * actuator]
      const p = Object.fromEntries(Object.entries(bam.params).map(([k, v]) => [k, v[i]]))
      return { name, actuator, joint, qpos: model.jnt_qposadr[joint], dof: model.jnt_dofadr[joint], p, last: 0 }
    })
    this.skills = {}
    for (const [name, p] of Object.entries(policies)) {
      const joints = p.joint_names.map((joint, i) => ({
        ...jointAdr(joint), play: jointAdr(`passive_${joint}_backlash`),
        home: Math.fround(p.default_pose[i]), servo: bam.actuators.indexOf(joint),
      }))
      // Newer policies also list the mouth, which the robot keeps shut itself.
      this.skills[name] = {
        name, policy: p.policy ?? (p.policy = new Policy(p.layout, p.weights)), joints,
        mouth: p.joint_names.indexOf('mouth'), lastAction: new Float32Array(joints.length),
      }
    }
    this.skill = this.skills.walk
    const root = model.body_rootid[id('mjOBJ_BODY', 'trunk_base')]
    const robot = (g) => model.body_rootid[model.geom_bodyid[g]] === root
    this.robotGeom = Uint8Array.from({ length: model.ngeom }, (_, g) => (robot(g) ? 1 : 0))
    this.base = model.jnt_qposadr[id('mjOBJ_JOINT', 'trunk_base_freejoint')]
    this.trunk = id('mjOBJ_BODY', 'trunk_base')
    this.gyro = model.sensor_adr[id('mjOBJ_SENSOR', 'imu_ang_vel')]
    this.frictionDof = mujoco.mjtConstraint.mjCNSTR_FRICTION_DOF.value
    this.obstacles = new MovingObstacles(mujoco, model, course)
    this.target = new Float64Array(this.servos.length)
    this.command = new Float32Array(13)
    this.seed = 0
    /** Returns the command delay, in physics steps, for the next physics step. */
    this.drawLag = () => bam.delay[0] + Math.floor(this.random() * (bam.delay[1] - bam.delay[0] + 1))
    this.reset()
  }

  dispose() {
    this.data.delete()
    this.model.delete()
  }

  fullTargets(jointTargets) {
    const full = new Float64Array(this.servos.length)
    this.skill.joints.forEach((j, i) => (full[j.servo] = jointTargets[i]))
    return full
  }

  /** Hands the duck to another skill from the next step, starting from its own neutral history. */
  use(name) {
    if (this.skill.name === name) return
    this.skill = this.skills[name]
    this.skill.lastAction.fill(0)
  }

  /** Whether any part of the duck touches the course. */
  grounded() {
    const contacts = this.data.contact
    let touching = false
    for (let i = 0; i < this.data.ncon && !touching; i++) {
      const c = contacts.get(i)
      touching = this.robotGeom[c.geom1] !== this.robotGeom[c.geom2]
      c.delete?.()
    }
    contacts.delete?.()
    return touching
  }

  /**
   * Puts the duck back at the start. The servo-lag noise restarts from `seed`, so the same seed
   * and the same commands give the same run on the same machine and build.
   */
  reset(x = 0, y = 0, yaw = 0, seed = this.seed) {
    const { mujoco, model, data } = this
    this.seed = seed >>> 0
    // mulberry32: small, fast and well distributed, which is all a lag draw needs.
    let state = this.seed
    this.random = () => {
      state = (state + 0x6d2b79f5) | 0
      let r = Math.imul(state ^ (state >>> 15), 1 | state)
      r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296
    }
    mujoco.mj_resetData(model, data)
    this.blades?.set(false)
    this.obstacles.update(data, 0)
    const qpos = data.qpos
    qpos.set([x, y, DECK_TOP + 0.125, Math.cos(yaw / 2), 0, 0, Math.sin(yaw / 2)], this.base)
    this.skill = this.skills.walk
    for (const j of this.skill.joints) qpos[j.qpos] = j.home
    for (const skill of Object.values(this.skills)) skill.lastAction.fill(0)
    for (const s of this.servos) s.last = 0
    this.pending = this.fullTargets(this.skill.joints.map((j) => j.home))
    this.history = Array.from({ length: this.bam.delay[1] + 1 }, () => this.pending)
    this.target.set(this.servos.map((s) => qpos[s.qpos]))
    mujoco.mj_forward(model, data)
    this.t = 0
    this.command.fill(0)
  }

  /**
   * Velocity command in course coordinates. On a curved course a yaw rate of 0 follows the
   * centreline: the turn of the course under the duck, `vx` times its curvature, is added.
   */
  setCommand(vx, vy, wz) {
    if (this.track) wz += vx * this.track.curvature(this.pose().x)
    this.command[0] = vx
    this.command[1] = vy
    this.command[2] = wz
  }

  observe() {
    const { data } = this, { joints, mouth, lastAction } = this.skill, n = joints.length
    const obs = new Float32Array(6 + 3 * n + 13 + (mouth >= 0 ? 1 : 0))
    obs.set(data.sensordata.subarray(this.gyro, this.gyro + 3), 0)
    // Gravity in the trunk frame: world (0, 0, -1) rotated by the inverse of the trunk quaternion.
    const [w, qx, qy, qz] = data.xquat.subarray(4 * this.trunk, 4 * this.trunk + 4)
    const tx = -2 * qy, ty = 2 * qx
    obs[3] = -w * tx + qy * 0 - qz * ty
    obs[4] = -w * ty + qz * tx - qx * 0
    obs[5] = -1 + qx * ty - qy * tx
    const qpos = data.qpos, qvel = data.qvel
    joints.forEach((j, i) => {
      // The encoder sits after the gear play, so read servo angle plus backlash.
      obs[6 + i] = Math.fround(qpos[j.qpos] + qpos[j.play.qpos]) - j.home
      obs[6 + n + i] = qvel[j.dof] + qvel[j.play.dof]
    })
    obs.set(lastAction, 6 + 2 * n)
    obs.set(this.command, 6 + 3 * n)
    return obs
  }

  /** One physics step of the BAM servo model: torques, then this step's friction budget. */
  servoUpdate() {
    const { data, model, bam } = this
    const qpos = data.qpos, qvel = data.qvel, ctrl = data.ctrl
    let load = 0
    for (const s of this.servos) load += Math.abs(s.last)
    const vin = Math.max(bam.vin - bam.vin_drop_gain * load, bam.vin_min)
    for (const [i, s] of this.servos.entries()) {
      const q = qpos[s.qpos], dq = qvel[s.dof], { kt, R } = s.p
      let duty = (this.target[i] - q) * bam.kp * bam.error_gain
      const backEmf = kt * dq, span = Math.sqrt(backEmf * backEmf + 4 * vin * R * s.p.current_limit)
      duty = Math.min(Math.max(duty, (backEmf - span) / (2 * vin)), (backEmf + span) / (2 * vin))
      duty = Math.min(Math.max(duty, -bam.max_pwm), bam.max_pwm)
      s.last = (kt * vin * duty) / R - (kt * kt * dq) / R
      ctrl[s.actuator] = s.last
    }
    const nefc = data.nefc
    const efcId = nefc ? data.efc_id : [], efcType = nefc ? data.efc_type : [], efcForce = nefc ? data.efc_force : []
    const bias = data.qfrc_bias, constraint = data.qfrc_constraint, actuator = data.qfrc_actuator
    const loss = model.dof_frictionloss, damping = model.dof_damping
    for (const s of this.servos) {
      // BAM matches friction rows by joint index, so this does too.
      let friction = 0
      for (let k = 0; k < nefc; k++) if (efcId[k] === s.joint && efcType[k] === this.frictionDof) friction += efcForce[k]
      const ext = -bias[s.dof] + constraint[s.dof] - friction, mot = actuator[s.dof], p = s.p
      const gearbox = Math.abs(ext * p.load_friction_external - mot * p.load_friction_motor)
      const gearboxSlow = Math.abs(ext * p.load_friction_external_stribeck - mot * p.load_friction_motor_stribeck)
      const slow = Math.exp(-(Math.abs(qvel[s.dof] / p.dtheta_stribeck) ** p.alpha))
      let value = p.friction_base + gearbox + slow * p.friction_stribeck + gearboxSlow * slow
      if (Math.sign(ext) !== Math.sign(mot)) {
        if (Math.abs(ext) < Math.abs(mot)) value += slow * p.load_friction_external_quad * ext * ext
        else if (Math.abs(ext) > Math.abs(mot)) value += slow * p.load_friction_motor_quad * mot * mot
      }
      loss[s.dof] = value
      damping[s.dof] = p.friction_viscous
    }
  }

  /** One 50 Hz control step. */
  step() {
    const { mujoco, model, data } = this
    const { policy, joints, mouth, lastAction } = this.skill
    const action = policy.run(this.observe())
    if (mouth >= 0) action[mouth] = 0
    lastAction.set(action)
    this.pending = this.fullTargets(joints.map((j, i) => j.home + action[i]))
    for (let n = 0; n < PHYSICS_PER_CONTROL; n++) {
      this.obstacles.update(data, data.time)
      this.history = [...this.history.slice(1), this.pending]
      this.target.set(this.history[this.history.length - 1 - this.drawLag()])
      this.servoUpdate()
      mujoco.mj_step(model, data)
    }
    this.t += 1 / CONTROL_HZ
  }

  /** Trunk pose in world coordinates. */
  worldPose() {
    const q = this.data.qpos, b = this.base
    const w = q[b + 3], x = q[b + 4], y = q[b + 5], z = q[b + 6]
    return { t: this.t, x: q[b], y: q[b + 1], z: q[b + 2], yaw: Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)) }
  }

  /**
   * Trunk pose in course coordinates: x along the centreline, y to its left, yaw relative to it.
   * Without bends this is the world pose.
   */
  pose() {
    const pose = this.worldPose()
    return this.track ? { ...pose, ...this.track.toCourse(pose.x, pose.y, pose.z, pose.yaw) } : pose
  }
}
