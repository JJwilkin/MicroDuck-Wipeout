import { $ } from './shared'
import { appendFrame, createRenderer } from '../render/renderer'
import type { Replay, World, Frame } from '../render/types'
import world from '../worlds/pool-party/world.json'
import rival from '../astra/fixtures/training/island-skater/drill-sweeper-d3-c11.replay.json'
import controls from '../sim/web/index.html?raw'

const run = $<HTMLButtonElement>('run')
const message = $('status'),
  hint = $('hint')
const target = rival.results[0].finish_time_s
$('target').textContent = 'Ghost · ' + target.toFixed(2) + ' s'
const panel = $('driver')
const canvas = document.querySelector('canvas')!

async function init() {
  // Use the island driver, including its touch controls, jump and skate handoff.
  const hud = panel.attachShadow({ mode: 'open' })
  const page = new DOMParser().parseFromString(controls, 'text/html')
  const layout = document.createElement('style')
  layout.textContent = `
    .game > :not(.pad){display:none!important}
    .game:has(#intro[hidden]):has(#result[hidden]) .pad{display:flex;position:absolute;bottom:15px}
    .pad button{cursor:pointer}
    @media(max-height:390px){
      .game .pad{bottom:5px!important}
      #stick{width:75px}
      .pad #jump{width:61px;height:61px}
      .pad #skate{width:52px;height:52px}
    }
  `
  hud.append(page.querySelector('style')!, layout, page.querySelector('.game')!)
  const path = new URL('/play/app.js', location.href).href
  const [app, { game }] = await Promise.all([
    createRenderer(canvas, { world: world as World, forceWebGL: true }),
    import(/* @vite-ignore */ path),
  ])
  game.manual = true
  game.show(rival.course.name, [])
  const course = game.frame.course
  if (
    course.name !== rival.course.name ||
    JSON.stringify(course.segments) !== JSON.stringify(rival.course.segments) ||
    game.frame.hz !== rival.hz
  )
    throw Error('Replay does not match the live course')
  const ghost = { ...rival.ducks[0], ghost: true, color: 'purple' }
  const poses = rival.frames.ducks[0]
  let live: Replay
  function camera() {
    const aspect = canvas.clientWidth / canvas.clientHeight
    const distance = Math.max(1.54, 2.06 / aspect)
    app.orbit.target.set(0.62, 0.15 - distance * 0.058, 0)
    app.camera.position.set(-0.23, 0.5, 0.84).multiplyScalar(distance).add(app.orbit.target)
    app.orbit.update()
    app.seek(app.time)
  }
  function load() {
    const source: Replay = game.frame
    live = {
      ...source,
      ducks: [source.ducks[0], ghost],
      events: [...source.events],
      frames: {
        t: [0],
        ducks: [[source.frames.ducks[0][0]], [poses[0]]],
        obstacles: [source.frames.obstacles[0]],
      },
    }
    app.load([live])
    app.setCamera('orbit')
    camera()
  }
  load()
  new ResizeObserver(camera).observe(canvas)
  let last = 0
  function tick(now: number) {
    game.advance((now - last) / 1000)
    last = now
    const source: Replay = game.frame
    const { frames } = source
    // Both simulations sample at 50 Hz. Only the human drives live physics and scoring.
    for (let i = live.frames.t.length; i < frames.t.length; i++) {
      const frame: Frame = {
        t: frames.t[i],
        ducks: [frames.ducks[0][i], poses[Math.min(i, poses.length - 1)]],
        obstacles: frames.obstacles[i],
      }
      if (i === frames.t.length - 1) {
        frame.events = source.events.slice(live.events.length)
        app.pushFrame(frame)
      } else appendFrame(live, frame)
    }
    const score = game.run.score
    $('time').textContent = (score?.duration_s ?? app.time).toFixed(2) + ' s'
    $('mode').textContent = game.sim.blades.down
      ? 'Skating'
      : game.run.jump
        ? 'Jumping'
        : game.run.cmd[0] >= 0.8
          ? 'Sprinting'
          : 'Your time'
    if (game.phase === 'run') return requestAnimationFrame(tick)
    panel.hidden = true
    document.body.classList.remove('racing')
    $('mode').textContent = 'Your time'
    message.textContent = score.finished
      ? score.finish_time_s < target
        ? 'You win!'
        : score.finish_time_s === target
          ? 'Dead heat!'
          : 'Ghost wins'
      : score.outcome === 'timed_out'
        ? 'Time’s up!'
        : 'Wipeout!'
    hint.textContent = score.finished
      ? 'Your finish · ' + score.finish_time_s.toFixed(2) + ' s'
      : Math.round(score.progress * 100) + '% across · Try waiting for the red bar to pass.'
    run.textContent = 'Race again'
  }
  message.textContent = 'Beat the duck'
  hint.textContent = matchMedia('(pointer:coarse)').matches
    ? 'Drag to steer. Push fully forward to sprint.'
    : 'WASD to steer · Shift to sprint · Space to jump · B for skates'
  run.disabled = false
  $('reset').onclick = () => {
    $('reset').blur()
    game.show(rival.course.name, [])
    game.start()
    load()
    last = performance.now()
  }
  run.onclick = () => {
    run.blur()
    panel.hidden = false
    game.start()
    load()
    document.body.classList.add('racing')
    last = performance.now()
    requestAnimationFrame(tick)
  }
}
init().catch((e) => {
  console.error(e)
  message.textContent = 'Race unavailable'
  hint.textContent = 'Reload to try again or open the full game below.'
})
