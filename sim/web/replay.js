// Records a run of the browser sim as a Replay (contracts/replay.schema.json): the world pose of
// every duck body and moving obstacle at the control rate, plus the events a renderer reacts to.
// A port of duck_rl/replay.py, so browser runs and server runs are the same kind of file.
import { CONTROL_HZ, DECK_TOP } from './ducksim.js'
import { crashed, layout, pathSample, trackFall, verdict } from './scoring.js'

const HALF = 0.22, RUNUP = 0.35, RUNOUT = 0.3, WATER_Z = 0
const HIT_COOLDOWN_S = 0.4, MIN_JUMP_FLIGHT_S = 0.06
const round = (v, digits) => +v.toFixed(digits)

/** The course as a CourseSpec (contracts/course-spec.schema.json). */
export function courseSpec(course) {
  return {
    version: 1, name: course.name, ...(course.title ? { title: course.title } : {}), ...(course.kind ? { kind: course.kind } : {}), ...(course.world ? { world: course.world } : {}),
    difficulty: course.difficulty, seed: course.seed,
    deck: { top_z: DECK_TOP, half_width: HALF, runup: RUNUP, runout: RUNOUT }, water_z: WATER_Z,
    segments: course.segments, finish_x: course.finish_x, time_limit_s: course.time_limit_s,
  }
}

/** Rotates vector v by quaternion [w, x, y, z]; `inverse` rotates by its conjugate. */
function rotate(q, v, inverse) {
  const w = q[0], s = inverse ? -1 : 1, x = s * q[1], y = s * q[2], z = s * q[3]
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0])
  return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx]
}

export class ReplayRecorder {
  /** Starts a recording of `sim`, which must have just been reset. */
  constructor(sim, { seed = 0 } = {}) {
    this.sim = sim
    this.seed = seed
    const { mujoco, model } = sim
    const name = (b) => mujoco.mj_id2name(model, mujoco.mjtObj.mjOBJ_BODY.value, b)
    const root = model.body_rootid[sim.trunk]
    const bodies = Array.from({ length: model.nbody - 1 }, (_, i) => i + 1)
    this.duck = bodies.filter((b) => model.body_rootid[b] === root)
    // Every moving course part: mocap obstacles and hinged turntables.
    this.obstacles = bodies.filter((b) => model.body_rootid[b] !== root)
    this.duckNames = this.duck.map(name)
    this.obstacleNames = this.obstacles.map(name)
    // A turntable carries the duck; standing on it is not a hit.
    this.strikers = new Set(this.obstacles.filter((b) => !name(b).endsWith('_turntable')))
    this.velocity = model.jnt_dofadr[model.body_jntadr[sim.trunk]]
    this.segments = layout(sim.course)
    this.t = [0]
    this.ducks = [this.poses(this.duck)]
    this.obstacleFrames = [this.poses(this.obstacles)]
    this.skill = ['walk']
    this.command = [[0, 0, 0]]
    this.events = [{ t: 0, type: 'start', duck: 0 }]
    this.entered = 0
    this.touching = new Set()
    this.lastHit = new Map()
    this.previous = this.strikerFrames()
    this.airborne = false
    this.takeoff = null
    this.splashed = false
    this.decided = false
    /** The fall the duck is in (scoring.js trackFall), or null. */
    this.fall = null
    this.bladesDown = false
  }

  poses(bodies) {
    const { xpos, xquat } = this.sim.data, out = []
    for (const b of bodies) {
      for (let k = 0; k < 3; k++) out.push(round(xpos[3 * b + k], 4))
      for (let k = 0; k < 4; k++) out.push(round(xquat[4 * b + k], 4))
    }
    return out
  }

  strikerFrames() {
    const { xpos, xquat } = this.sim.data, frames = new Map()
    for (const b of this.strikers) {
      frames.set(b, { pos: Array.from(xpos.subarray(3 * b, 3 * b + 3)), quat: Array.from(xquat.subarray(4 * b, 4 * b + 4)) })
    }
    return frames
  }

  /** Reads the contacts once: whether the duck touches anything, and new obstacle strikes. */
  contacts(t, trunkVelocity) {
    const { sim } = this, { model, data } = sim
    const contacts = data.contact, touching = new Set()
    let grounded = false
    for (let i = 0; i < data.ncon; i++) {
      const c = contacts.get(i)
      const duck1 = sim.robotGeom[c.geom1], duck2 = sim.robotGeom[c.geom2]
      if (duck1 !== duck2) {
        grounded = true
        const obstacle = model.geom_bodyid[duck1 ? c.geom2 : c.geom1]
        if (this.strikers.has(obstacle)) {
          touching.add(obstacle)
          if (!this.touching.has(obstacle) && t - (this.lastHit.get(obstacle) ?? -1e9) >= HIT_COOLDOWN_S) {
            // Speed of the obstacle's surface at the contact point, from its last pose.
            const at = Array.from(c.pos), now = { pos: data.xpos.subarray(3 * obstacle, 3 * obstacle + 3), quat: data.xquat.subarray(4 * obstacle, 4 * obstacle + 4) }
            const before = this.previous.get(obstacle)
            const local = rotate(now.quat, at.map((v, k) => v - now.pos[k]), true)
            const was = rotate(before.quat, local).map((v, k) => v + before.pos[k])
            const closing = Math.hypot(...at.map((v, k) => (v - was[k]) * CONTROL_HZ - trunkVelocity[k]))
            this.lastHit.set(obstacle, t)
            this.events.push({
              t, type: 'hit', duck: 0, body: this.obstacleNames[this.obstacles.indexOf(obstacle)],
              pos: at.map((v) => round(v, 4)), speed: round(closing, 3),
            })
          }
        }
      }
      c.delete?.()
    }
    contacts.delete?.()
    this.touching = touching
    this.previous = this.strikerFrames()
    return grounded
  }

  /**
   * Records the frame after one control step. `command` is what the pilot asked for this step.
   * Pass `decided` once the run is over and only the ending is being filmed.
   */
  step(command, decided = false) {
    const { sim } = this, { data } = sim, pose = sim.pose()
    // Event positions are in the world, where the renderer draws them; decisions read the course.
    const world = sim.worldPose()
    const t = round(pose.t, 3), where = [round(world.x, 4), round(world.y, 4), round(world.z, 4)]
    const trunkVelocity = Array.from(data.qvel.subarray(this.velocity, this.velocity + 3))
    if (sim.blades && sim.blades.down !== this.bladesDown) {
      // Set before this step ran, so it happened at the previous frame's time.
      this.bladesDown = sim.blades.down
      this.events.push({ t: this.t[this.t.length - 1], type: 'blades', duck: 0, down: this.bladesDown })
    }
    this.t.push(t)
    this.ducks.push(this.poses(this.duck))
    this.obstacleFrames.push(this.poses(this.obstacles))
    this.skill.push(sim.skill.name)
    this.command.push(command.map((v) => round(v, 3)))
    const grounded = this.contacts(t, trunkVelocity)
    if (!grounded && !this.airborne) {
      this.airborne = true
      this.takeoff = { t, pos: where }
    } else if (grounded && this.airborne) {
      this.airborne = false
      if (t - this.takeoff.t >= MIN_JUMP_FLIGHT_S && pose.z >= DECK_TOP) {
        this.events.push({ t: this.takeoff.t, type: 'jump', duck: 0, pos: this.takeoff.pos })
        this.events.push({ t, type: 'land', duck: 0, pos: where, speed: round(Math.abs(trunkVelocity[2]), 3) })
      }
    }
    while (this.entered < this.segments.length && pose.x >= this.segments[this.entered].x0) {
      this.events.push({ t, type: 'segment', duck: 0, segment: this.entered++ })
    }
    if (!this.splashed && pose.z < WATER_Z + 0.03) {
      this.splashed = true
      this.events.push({ t, type: 'splash', duck: 0, pos: [where[0], where[1], WATER_Z], speed: round(Math.hypot(...trunkVelocity), 3) })
    }
    if (decided || this.decided) return
    const course = sim.course
    // A crash on the deck is a fall; dropping past its edge or into a gap is only a splash.
    const sample = pathSample(pose), down = verdict(course, this.segments, ...sample.slice(1, 4))
    this.fall = trackFall(this.fall, down, sample)
    const inPlay = down !== 'splashed' || verdict(course, this.segments, pose.x, 0, pose.z) === null
    if (pose.x >= course.finish_x) this.events.push({ t, type: 'finish', duck: 0, pos: where })
    else if (crashed(this.fall, sample[0])) this.events.push({ t, type: 'fall', duck: 0, pos: where })
    else if (inPlay && Math.abs(pose.y) <= 0.4 && this.t.length - 1 >= course.time_limit_s * CONTROL_HZ) {
      this.events.push({ t, type: 'timeout', duck: 0 })
    } else return
    this.decided = true
  }

  /** The finished recording. `duck` describes who ran: `{ id, label, color, build }`. */
  replay(duck, results) {
    return {
      version: 1, sim: 'mujoco-wasm-4.2.0', seed: this.seed, verified: false, hz: CONTROL_HZ,
      course: courseSpec(this.sim.course),
      ducks: [{
        ghost: false, ...duck,
        ...(this.sim.blades ? { build: { ...duck.build, body: 'skates' } } : {}),
        bodies: this.duckNames,
      }],
      obstacles: this.obstacleNames,
      frames: { t: this.t, ducks: [this.ducks], obstacles: this.obstacleFrames, skill: [this.skill], command: [this.command] },
      events: [...this.events].sort((a, b) => a.t - b.t),
      results: [results],
    }
  }
}
