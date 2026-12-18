// Local exhibition runs only. No scores, saved runs or network submissions.
// Send v1 Replay headers once per attempt and only new samples after that.
import loadMujoco from './mujoco.js'
import { DuckSim, installRobot, CONTROL_HZ } from './ducksim.js'
import { ReplayRecorder } from './replay.js'

const json = async (url) => (await fetch(url)).json()
const period = 1000 / CONTROL_HZ

function lane(sim, index) {
  let recorder, end, sent, speed
  function reset() {
    const seed = crypto.getRandomValues(new Uint32Array(1))[0]
    sim.reset(0, 0, 0, seed)
    speed = [0.35, 0.5, 0.65, 0.8][seed % 4]
    recorder = new ReplayRecorder(sim, { seed })
    const run = recorder.replay({ id: 'local-' + seed, label: 'Trail' })
    delete run.results
    delete run.frames.skill
    delete run.frames.command
    postMessage({ index, run })
    end = Infinity
    sent = recorder.events.length
  }
  reset()
  return () => {
    if (sim.t >= end) return reset()
    const p = sim.pose()
    // Follow the centreline using the same trail policy as the keyboard game.
    const turn = Math.max(-0.8, Math.min(0.8, -2 * p.yaw - 3 * p.y))
    const done = Number.isFinite(end)
    const command = done ? [0, 0, 0] : [speed, 0, turn]
    sim.use(done ? 'walk' : 'trail')
    sim.setCommand(...command)
    sim.step()
    recorder.step(command, done)
    if (!done && (recorder.decided || recorder.splashed || sim.t >= sim.course.time_limit_s))
      end = sim.t + 1.4
    const frame = {
      t: recorder.t.at(-1),
      ducks: [recorder.ducks.at(-1)],
      obstacles: recorder.obstacleFrames.at(-1),
      events: recorder.events.slice(sent),
    }
    sent = recorder.events.length
    postMessage({ index, frame })
  }
}

self.onmessage = async ({ data: names }) => {
  let paused = false
  self.onmessage = ({ data }) => {
    paused = data === 'pause'
  }
  try {
    const [engine, duck, courses, scenes] = await Promise.all([
      loadMujoco(),
      json(new URL('./duck.json', import.meta.url)),
      json(new URL('./courses.json', import.meta.url)),
      json(new URL('./scenes.json', import.meta.url)),
    ])
    installRobot(engine, duck)
    const steps = names.map((name, index) => {
      const course = courses.find((c) => c.name === name)
      return lane(new DuckSim(engine, duck, duck.policies, course, scenes[name]), index)
    })
    let next = performance.now()
    function tick() {
      if (paused) {
        next = performance.now()
        setTimeout(tick, 200)
        return
      }
      for (const step of steps) step()
      next = Math.max(next + period, performance.now() - period)
      setTimeout(tick, Math.max(0, next - performance.now()))
    }
    tick()
  } catch (error) {
    postMessage({ error: String(error) })
  }
}
