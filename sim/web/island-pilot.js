// Unranked island pilots. Match the inputs in duck_rl/perception.py and entry.py.
import { layout, surface } from './scoring.js'
import { DECK_TOP, snowballY } from './ducksim.js'
import { params } from '../python/policies/dodge-v2.json'

const clamp = (v, low, high) => Math.max(low, Math.min(high, v))
const types = [
  'flat',
  'steps',
  'ramp',
  'rubble',
  'slick',
  'bouncy',
  'beam',
  'sweeper',
  'swing_ball',
  'turntable',
  'pusher',
  'slope',
  'gap',
  'snowball',
]

function perception(course) {
  const segments = layout(course)
  const at = (x) => segments.find((s) => x >= s.x0 && x < s.x1)
  const half = (s) => (s?.type === 'beam' ? s.size : 0.22)
  const hazards = []
  for (const s of segments) {
    const radius = { sweeper: 0.39, swing_ball: 0.19, pusher: 0.17, snowball: s.size + 0.12 }[s.type]
    if (!radius) continue
    const count = s.type === 'sweeper' ? 1 : s.count
    for (let i = 0; i < count; i++) {
      const x = s.x0 + (s.length * (i + 1)) / (count + 1)
      hazards.push({
        s,
        i,
        x,
        lo: x - radius,
        hi: x + radius,
        side: i % 2 ? -1 : 1,
      })
    }
  }
  const ground = (p) => surface(course, segments, p.x, p.y).z
  function vector(p) {
    const { x, y, yaw, t, z } = p
    const v = new Float32Array(34)
    v.set([y, yaw, Math.min(2, course.finish_x - x), DECK_TOP])
    for (const [j, d] of [0.1, 0.25, 0.4].entries()) {
      const s = at(x + d)
      v.set([half(s), Math.max(0, types.indexOf(s?.type)) / 10], 4 + 2 * j)
      if (s?.type === 'turntable') v[31 + j] = s.rate
    }
    let offset = 10
    for (const h of hazards) {
      if (h.hi <= x || h.lo >= x + 0.9 || offset >= 28) continue
      v.set([1, h.x - x], offset)
      const { s, i, side } = h
      if (s.type === 'sweeper') {
        const a = s.size * t + s.rate
        v.set([-y, Math.cos(a), Math.sin(a), s.size], offset + 2)
      } else if (s.type === 'swing_ball') {
        const rate = 2 * Math.PI * s.rate,
          a = rate * t + i * Math.PI * 0.7
        v.set([s.size * Math.sin(a) - y, rate * s.size * Math.cos(a)], offset + 2)
      } else if (s.type === 'snowball') {
        v.set([snowballY(s, i, t) - y, -s.rate], offset + 2)
      } else {
        const cycle = (s.rate * t + i * 0.37) % 1,
          reach = paddle(s, cycle)
        v.set([side * (0.22 - reach) - y, reach, cycle, side], offset + 2)
      }
      offset += 6
    }
    v.set([x / course.finish_x, Math.max(0, 1 - t / course.time_limit_s), z - ground(p)], 28)
    return v
  }
  // Sliding friction of the walkable surface (plain deck is 1), as entry.friction_at.
  const friction = (x) => {
    const s = at(x)
    if (!s) return 1
    return s.type === 'slick' ? s.size : (s.surface?.friction ?? 1)
  }
  return { at, half, hazards, ground, vector, friction }
}
const paddle = (s, c) => s.size * (c < 0.15 ? c / 0.15 : (1 - c) / 0.85)

// Dodger v2's 10 Hz planner, using the same trained parameters as the house entry.
function dodger({ at, half, hazards }) {
  const p = params
  const lanes = [-p.wide_lane, -p.lane, 0, p.lane, p.wide_lane]
  let plan = { lane: 0 },
    steps = 0
  function hit({ s, i, x, side }, px, y, t) {
    const dx = px - x,
      r = 0.07 + p.margin
    if (s.type === 'sweeper') {
      const a = s.size * t + s.rate,
        c = Math.cos(a),
        b = Math.sin(a)
      const along = clamp(dx * c + y * b, -0.27, 0.27)
      return Math.hypot(dx - along * c, y - along * b) < r + 0.018
    }
    if (s.type === 'swing_ball')
      return Math.hypot(dx, y - s.size * Math.sin(2 * Math.PI * s.rate * t + i * Math.PI * 0.7)) < 0.07 + r
    if (s.type === 'snowball') return Math.hypot(dx, y - snowballY(s, i, t)) < s.size + r
    const phase = s.rate * t + i * 0.37,
      cycle = phase - Math.floor(phase)
    return Math.abs(dx) < 0.05 + r && Math.abs(y - side * (0.25 - paddle(s, cycle))) < 0.02 + r
  }
  function replan(pose, t) {
    const ahead = hazards.filter((h) => h.hi > pose.x - 0.35 && h.lo < pose.x + 1.25)
    const inside = hazards.some((h) => h.lo < pose.x && pose.x < h.hi)
    const slack = [-p.slack, 0, p.slack]
    let best = { cost: Infinity }
    for (let wait = 0; wait <= p.max_wait + 1e-9; wait += 0.2) {
      if (wait >= best.cost) break
      for (const vx of [p.forward, p.sprint])
        for (const lane of lanes) {
          let cost =
            wait +
            p.lane_cost * Math.abs(lane) +
            p.switch_cost * Math.abs(lane - plan.lane) +
            (vx === p.forward ? 0 : 0.3)
          if (cost >= best.cost) continue
          let { x, y } = pose,
            first = Infinity
          // Both trained commands fall in the upper two spans of the measured speed curve.
          const speed = (vx < 0.4 ? 0.15 + (vx - 0.3) * 0.6 : 0.21 + (vx - 0.4) * 0.5) * p.speed_scale
          for (let dt = 0; ahead.length && dt <= p.max_wait + 5 && cost < best.cost; dt += 0.1) {
            const target = half(at(x)) > 0.15 ? lane : 0
            if (dt >= wait) x += speed * 0.1
            else if (Math.abs(target - y) > 0.02) x += 0.003
            y += clamp(target - y, -0.005, 0.005)
            if (
              ahead.some(
                (h) => h.lo - 0.05 <= x && x <= h.hi + 0.05 && slack.some((s) => hit(h, x, y, t + dt + s)),
              )
            ) {
              cost += p.hit_cost
              first = Math.min(first, dt)
            }
            if (dt >= wait && ahead.every((h) => x > h.hi + 0.05)) break
          }
          if (cost < best.cost)
            best = {
              cost,
              lane,
              vx,
              until: t + wait,
              back: first < p.back_if_hit_within && !inside,
            }
        }
    }
    plan = best
  }
  return (sim) => {
    const pose = sim.pose(),
      { x, y, yaw } = pose,
      t = sim.data.time
    if (steps++ % 5 === 0) replan(pose, t)
    const beam = half(at(x + 0.05)) < 0.15
    const dy = (beam ? 0 : plan.lane) - y
    const turn = clamp(-p.k_yaw * yaw, -1, 1),
      vy = clamp(p.k_y * dy, -0.3, 0.3)
    if (plan.back) return [-0.3, vy, turn]
    if (t < plan.until - 1e-6) return [0, Math.abs(dy) < 0.03 ? 0 : Math.sign(dy) * 0.3, turn]
    const rough = ['steps', 'rubble'].includes(at(x + 0.1)?.type)
    return [beam ? p.beam_forward : rough ? p.rough_forward : plan.vx, vy, turn]
  }
}

function terrain(sim, ground) {
  const p = sim.worldPose(),
    c = Math.cos(p.yaw),
    s = Math.sin(p.yaw)
  const down = new Float64Array([0, 0, -1]),
    origin = new Float64Array([0, 0, 0.5])
  const groups = new Uint8Array([1, 1, 0, 0, 1, 1]),
    geom = new Int32Array(1),
    normal = new Float64Array(3)
  const heights = new Float32Array(81)
  for (let k = 0; k < 81; k++) {
    const dx = 0.08 + (Math.floor(k / 9) - 4) * 0.04,
      dy = ((k % 9) - 4) * 0.04
    origin[0] = p.x + dx * c - dy * s
    origin[1] = p.y + dx * s + dy * c
    const d = sim.mujoco.mj_ray(sim.model, sim.data, origin, down, groups, 1, -1, geom, normal)
    heights[k] = d < 0 ? -0.1 : clamp(0.5 - d - ground, -0.1, 0.1)
  }
  return heights
}

/**
 * Skills that keep the duck until it lands or two seconds pass, as in duck_rl.entry, with
 * the command each is fed meanwhile: the jump stands still, the leap reads its direction.
 */
const HELD_COMMANDS = { jump: [0, 0, 0], leap: [0.3, 0, 0] }

export function pilot(sim, kind, speed, network) {
  if (kind === 'straight')
    return () => {
      const p = sim.pose()
      return [0.25, 0, clamp(-3 * p.y - 1.5 * p.yaw, -1, 1)]
    }
  if (kind === 'trail')
    return () => {
      const p = sim.pose()
      sim.use('trail')
      return [speed, 0, clamp(-2 * p.yaw - 3 * p.y, -0.8, 0.8)]
    }
  const view = perception(sim.course)
  if (kind === 'dodger') return dodger(view)
  const { senses, memory, run } = network
  let state = new Float32Array(memory),
    held = null,
    airborne = 0
  return async () => {
    const inputs = {}
    if (senses.includes('body')) inputs.body = sim.observe().slice(0, 61)
    if (senses.includes('course')) inputs.course = view.vector(sim.pose())
    if (senses.includes('terrain')) inputs.terrain = terrain(sim, view.ground(sim.pose()))
    if (senses.includes('surface')) {
      const { x } = sim.pose()
      inputs.surface = new Float32Array([0.1, 0.25, 0.4].map((d) => view.friction(x + d)))
    }
    if (memory) inputs.memory = state
    const out = await run(inputs)
    if (memory) state = out.memory_next
    // Positive lowers the blades, as in entry.py.
    if (sim.blades) sim.blades.set(out.blades[0] > 0)
    if (out.joints) {
      const action = out.joints.map((v) => clamp(v, -10, 10))
      sim.skills.walk.policy = { run: () => action }
      return [0, 0, 0]
    }
    if (held !== null) {
      if (!sim.grounded()) airborne++
      else if (airborne >= 3) held = null
      else airborne = 0
      if (held !== null && sim.t - held.from >= 2) held = null
    }
    // Ducks made before the leap skill score only walk, trail and jump.
    const skill = ['walk', 'trail', 'jump', 'leap'][out.skill.indexOf(Math.max(...out.skill))]
    if (held === null && HELD_COMMANDS[skill]) {
      held = { skill, from: sim.t }
      airborne = 0
    }
    // Blades down, the walkers hand over to the skill trained on wheels (as in entry.py).
    const skating = sim.blades?.down && (skill === 'walk' || skill === 'trail')
    sim.use(held !== null ? held.skill : skating ? 'skate' : skill)
    const [vx, vy, wz] = out.command
    return held !== null ? HELD_COMMANDS[held.skill] : [clamp(vx, -0.5, 0.8), clamp(vy, -0.3, 0.3), clamp(wz, -1.5, 1.5)]
  }
}
