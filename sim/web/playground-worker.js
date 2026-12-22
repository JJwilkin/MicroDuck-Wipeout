// Runs the duck on a course built in the playground, in real physics, and streams the run.
// Messages in:
//   { type: 'duck', model }                                  the duck that races as pilot 'duck' (a LiveDuck), or null
//   { type: 'run', course, pilot: 'auto' | 'duck' | 'drive', speed }  start a run (course is a CourseSpec)
//   { type: 'preview', course }                              the duck standing at the start, no run
//   { type: 'test', id, course, pilot, speed }               a run as fast as possible, not drawn
//   { type: 'drive', vx, vy, wz, sprint, jump }               the driver's keys, in drive mode
//   { type: 'stop' }                                          end the run
// Messages out:
//   { ready: true }                  physics loaded
//   { run }                          the Replay header of a new run or preview (first frame only)
//   { frame }                        one new 50 Hz frame: t, ducks, obstacles, skill, events
//   { result, replay }               the scored run once it ends, and its full Replay
//   { tested: { id, result } }       a test run's score
//   { duck: name } or { duckError }  the chosen duck is ready, or could not load
//   { error }
import loadMujoco from './mujoco.js'
import { DuckSim, installRobot, CONTROL_HZ } from './ducksim.js'
import { ReplayRecorder } from './replay.js'
import { pathSample, scoreRun } from './scoring.js'
import { sceneXml, completeCourse } from './scene.js'
import { pilot as duckPilot } from './island-pilot.js'
import { equipped } from './skills.js'
import { loadNetwork } from '../../render/island/onnx.js'

const STEP = 1 / CONTROL_HZ, SAMPLE_EVERY = 5, LINGER_S = 1.4
let engine, duck
// racer: the chosen duck's model, network, skill policies and gear.
let active = null, racer = null, keys = { vx: 0, vy: 0, wz: 0, sprint: false, jump: false }

async function chooseDuck(model) {
  if (active) {
    active.sim.dispose()
    active = null
  }
  await racer?.network?.release?.()
  racer = null
  if (!model) return
  const network = model.kind === 'network' ? await loadNetwork(model) : null
  racer = {
    model,
    network,
    policies: equipped(duck.policies, model.motors),
    skates: Boolean(network?.gear.includes('skates')),
  }
}

async function load() {
  ;[engine, duck] = await Promise.all([loadMujoco(), fetch(new URL('./duck.json', import.meta.url)).then((r) => r.json())])
  installRobot(engine, duck)
  postMessage({ ready: true })
  return true
}

/**
 * The autopilot: the trail walker follows the centre line at a set speed and jumps when its
 * trunk reaches a gap's take-off edge. A simple, honest baseline to see whether a course is
 * passable at all, not a trained pilot.
 */
function autopilot(sim, speed, gaps) {
  const p = sim.pose()
  const turn = Math.max(-0.8, Math.min(0.8, -2 * p.yaw - 3 * p.y))
  const jump = gaps.some((x0) => p.x > x0 - 0.09 && p.x < x0 - 0.02)
  return { vx: speed, vy: 0, wz: turn, sprint: speed > 0.5, jump }
}

async function start({ type, course: spec, pilot, speed = 0.5 }) {
  if (pilot === 'duck' && !racer) throw Error('No duck chosen.')
  if (type !== 'test') {
    active?.sim.dispose()
    active = null
  }
  const course = completeCourse(spec)
  const ducky = pilot === 'duck' ? racer : null
  const sim = new DuckSim(engine, duck, ducky?.policies ?? duck.policies, course, sceneXml(course), {
    skates: ducky?.skates ?? false,
  })
  const seed = crypto.getRandomValues(new Uint32Array(1))[0]
  sim.reset(0, 0, 0, seed)
  const recorder = new ReplayRecorder(sim, { seed })
  const label = ducky?.model.name ?? { drive: 'You', auto: 'Autopilot' }[pilot] ?? 'Duck'
  const header = recorder.replay({ id: 'playground', label, color: ducky?.model.color ?? 'yellow' })
  delete header.results
  if (type !== 'test') postMessage({ run: header })
  if (type === 'preview') return sim.dispose()
  let x = 0.35
  const gaps = []
  for (const s of course.segments) {
    if (s.type === 'gap') gaps.push(x)
    x += s.length
  }
  const run = {
    sim, recorder, course, pilot, speed, gaps, steps: 0, path: [], sealed: false, label,
    linger: 0, jump: null, jumpHeld: false, sent: recorder.events.length, cmd: [0, 0, 0], quiet: type === 'test',
    drive: ducky && duckPilot(sim, ducky.model.kind, speed, ducky.network),
  }
  if (type !== 'test') return (active = run)
  // A test runs to its verdict in one go; the streamed run, if any, waits.
  try {
    while (!run.sealed) await step(run)
  } finally {
    sim.dispose()
  }
  return run.score
}

/** One 50 Hz step, with the same skill handover as the keyboard game (app.js drive). */
async function step(run) {
  const { sim, recorder, course } = run
  if (!run.sealed && run.drive) {
    run.cmd = await run.drive(sim)
    sim.setCommand(...run.cmd)
  } else if (!run.sealed) {
    let { vx, vy, wz, sprint, jump } = run.pilot === 'drive' ? keys : autopilot(sim, run.speed, run.gaps)
    if (jump && !run.jumpHeld && !run.jump && sim.grounded()) run.jump = { started: sim.t, flightMs: 0, flown: false }
    run.jumpHeld = jump
    if (sprint) [vx, vy] = [Math.max(vx, 0.8), 0]
    if (run.jump) [vx, vy, wz] = [0, 0, 0]
    sim.use(run.jump ? 'jump' : Math.abs(vx) >= 0.2 ? 'trail' : 'walk')
    run.cmd = [vx, vy, wz]
    sim.setCommand(vx, vy, wz)
  }
  sim.step()
  const before = recorder.fall
  recorder.step(run.sealed ? [0, 0, 0] : run.cmd, run.sealed)
  const pose = sim.pose()
  if (run.jump) {
    const j = run.jump
    if (!sim.grounded()) j.flightMs += 1000 * STEP
    else {
      if (j.flightMs >= 60) j.flown = true
      j.flightMs = 0
      if (j.flown || pose.t - j.started >= 2) run.jump = null
    }
  }
  if (!run.quiet) postMessage({
    frame: {
      t: recorder.t.at(-1), ducks: [recorder.ducks.at(-1)], obstacles: recorder.obstacleFrames.at(-1),
      skill: [recorder.skill.at(-1)], events: recorder.events.slice(run.sent),
    },
  })
  run.sent = recorder.events.length
  if (run.sealed) {
    if ((run.linger -= STEP) <= 0) {
      postMessage({ result: run.score, replay: recorder.replay({ id: 'playground', label: run.label }, run.score) })
      sim.dispose()
      active = null
    }
    return
  }
  if (run.steps % SAMPLE_EVERY === 0 || recorder.decided || recorder.splashed || recorder.fall !== before)
    run.path.push(pathSample(pose))
  run.steps++
  if (recorder.decided || recorder.splashed || Math.abs(pose.y) > 0.4 || run.steps >= course.time_limit_s * CONTROL_HZ) {
    run.path.push(pathSample(pose))
    run.sealed = true
    run.score = scoreRun(course, run.path)
    run.linger = LINGER_S
    run.jump = null
    sim.use('walk')
    sim.setCommand(0, 0, 0)
  }
}

// Steps and messages take turns, so a network is never released or swapped while a step awaits it.
let turn = Promise.resolve()
const inTurn = (work) => (turn = turn.then(work).catch((error) => postMessage({ error: String(error) })))

let next = 0
function tick() {
  inTurn(async () => {
    if (!active) return (next = performance.now())
    next = Math.max(next + 1000 / CONTROL_HZ, performance.now() - 1000 / CONTROL_HZ)
    try {
      await step(active)
    } catch (error) {
      active = null
      throw error
    }
  }).then(() => setTimeout(tick, Math.max(0, next - performance.now())))
}

async function handle(data) {
  if (!(await loading)) return
  if (data.type === 'run' || data.type === 'preview') await start(data)
  else if (data.type === 'test') {
    let result, error
    try {
      result = await start(data)
    } catch (e) {
      error = String(e)
    }
    postMessage({ tested: { id: data.id, result, error } })
  } else if (data.type === 'duck') {
    try {
      await chooseDuck(data.model)
      postMessage({ duck: data.model?.name ?? null })
    } catch (e) {
      postMessage({ duckError: e instanceof Error ? e.message : String(e) })
    }
  } else if (data.type === 'stop' && active) {
    active.sim.dispose()
    active = null
  }
}
// The driver's keys apply at once; everything else waits its turn.
self.onmessage = ({ data }) => {
  if (data.type === 'drive') keys = data
  else inTurn(() => handle(data))
}
const loading = load().catch((error) => postMessage({ error: String(error) }))
tick()
