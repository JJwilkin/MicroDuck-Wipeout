// Local exhibition runs only. No scores, saved runs or network submissions.
// Send v1 Replay headers once per attempt and only new samples after that.
import { equipped } from './skills.js'
import { pilot } from './island-pilot.js'
import loadMujoco from './mujoco.js'
import { DuckSim, installRobot, CONTROL_HZ } from './ducksim.js'
import { ReplayRecorder } from './replay.js'

const json = async (url) => (await fetch(url)).json()
const period = 1000 / CONTROL_HZ

function lane(sim, index, model, network) {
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
    postMessage({ index, run })
    end = Infinity
    sent = recorder.events.length
  }
  reset()
  return async () => {
    if (sim.t >= end) return reset()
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
    postMessage({ index, frame })
  }
}

self.onmessage = async ({ data: { names, model } }) => {
  let paused = false
  self.onmessage = ({ data }) => {
    paused = data === 'pause'
  }
  try {
    const [engine, duck, courses, scenes, network] = await Promise.all([
      loadMujoco(),
      json(new URL('./duck.json', import.meta.url)),
      json(new URL('./courses.json', import.meta.url)),
      json(new URL('./scenes.json', import.meta.url)),
      model.kind === 'network'
        ? import('../../render/island/onnx.js').then((m) => m.loadNetwork(model))
        : null,
    ])
    installRobot(engine, duck)
    const policies = equipped(duck.policies, model.motors)
    const steps = names.map((name, index) => {
      const course = courses.find((c) => c.name === name)
      const skates = Boolean(network?.gear.includes('skates'))
      const sim = new DuckSim(engine, duck, policies, course, scenes[name], { skates })
      return lane(sim, index, model, network)
    })
    let next = performance.now()
    async function tick() {
      if (paused) {
        next = performance.now()
        setTimeout(tick, 200)
        return
      }
      try {
        for (const step of steps) await step()
      } catch (error) {
        postMessage({ error: String(error) })
        return
      }
      next = Math.max(next + period, performance.now() - period)
      setTimeout(tick, Math.max(0, next - performance.now()))
    }
    tick()
  } catch (error) {
    postMessage({ error: String(error) })
  }
}
