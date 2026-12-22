// Local exhibition runs only. No scores, saved runs or network submissions.
// Send v1 Replay headers once per attempt and only new samples after that.
import { equipped } from './skills.js'
import { pilot } from './island-pilot.js'
import loadMujoco from './mujoco.js'
import { DuckSim, installRobot, CONTROL_HZ } from './ducksim.js'
import { ReplayRecorder } from './replay.js'
import { sceneXml } from './scene.js'
import { loadNetwork } from '../../render/island/onnx.js'

const json = async (url) => (await fetch(url)).json()
const period = 1000 / CONTROL_HZ

function lane(sim, index, model, network, send) {
  let recorder, end, sent, drive
  function reset() {
    const seed = crypto.getRandomValues(new Uint32Array(1))[0]
    sim.reset(0, 0, 0, seed)
    drive = pilot(sim, model.kind, [0.35, 0.5, 0.65, 0.8][seed % 4], network)
    recorder = new ReplayRecorder(sim, { seed })
    const run = recorder.replay({
      id: 'local-' + seed,
      label: model.name,
      color: model.color,
    })
    delete run.results
    delete run.frames.command
    send({ index, run })
    end = Infinity
    sent = recorder.events.length
  }
  reset()
  return async (restart) => {
    if (restart || sim.t >= end) return reset()
    const done = Number.isFinite(end)
    if (done) sim.use('walk')
    const command = done ? [0, 0, 0] : await drive(sim)
    sim.setCommand(...command)
    sim.step()
    recorder.step(command, done)
    if (!done && (recorder.decided || recorder.splashed || sim.t >= sim.course.time_limit_s))
      end = sim.t + 1.4
    const frame = {
      t: recorder.t.at(-1),
      skill: [model.manifest?.wipeout.drives === 'joints' ? 'joints' : sim.skill.name],
      ducks: [recorder.ducks.at(-1)],
      obstacles: recorder.obstacleFrames.at(-1),
      events: recorder.events.slice(sent),
    }
    sent = recorder.events.length
    send({ index, frame })
  }
}

// Keep MuJoCo and the robot in one worker. Switch between ticks so no inference
// can still be using a session or a scene when it is released.
let pending,
  restart,
  paused = false
self.onmessage = ({ data }) => {
  if (typeof data === 'string') {
    paused = data === 'pause'
    return
  }
  if (data.restart !== undefined) {
    restart = data.restart
    return
  }
  restart = undefined
  pending = data
  paused = false
}

async function run() {
  const [engine, duck, courses, scenes] = await Promise.all([
    loadMujoco(),
    json(new URL('./duck.json', import.meta.url)),
    json(new URL('./courses.json', import.meta.url)),
    json(new URL('./scenes.json', import.meta.url)),
  ])
  installRobot(engine, duck)
  let network,
    sims = [],
    steps = [],
    next = performance.now()
  for (;;) {
    if (pending) {
      // Each lane is the name of an exported course, or the CourseSpec of a random layout.
      const { lanes, model, race } = pending
      pending = undefined
      const send = (message) => postMessage({ ...message, race })
      for (const sim of sims) sim.dispose()
      await network?.release?.()
      network = model.kind === 'network' ? await loadNetwork(model) : null
      const policies = equipped(duck.policies, model.motors)
      const skates = Boolean(network?.gear.includes('skates'))
      sims = lanes.map((lane) => {
        const exported = typeof lane === 'string'
        const course = exported ? courses.find((c) => c.name === lane) : lane
        return new DuckSim(engine, duck, policies, course, exported ? scenes[lane] : sceneXml(course), { skates })
      })
      steps = sims.map((sim, index) => lane(sim, index, model, network, send))
      next = performance.now()
    }
    if (paused || !steps.length) {
      next = performance.now()
      await new Promise((resolve) => setTimeout(resolve, 100))
      continue
    }
    const start = restart
    restart = undefined
    for (const [i, step] of steps.entries()) await step(i === start)
    next = Math.max(next + period, performance.now() - period)
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, next - performance.now())))
  }
}

run().catch((error) => postMessage({ error: String(error) }))
