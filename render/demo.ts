import { mix, soundtrack } from './sound'
import { createRenderer, cameras, type Camera } from './renderer'
import type { Replay, World } from './types'
const fixtures = import.meta.glob<Replay>('../astra/fixtures/*.replay.json', { import: 'default' })
const packs = import.meta.glob<World>('../worlds/*/world.json', { import: 'default' })
const params = new URLSearchParams(location.search)
const world = await packs['../worlds/' + (params.get('world') ?? 'pool-party') + '/world.json']()
const audio = soundtrack(world)
const canvas = document.querySelector('canvas')!
const app = await createRenderer(canvas, { world, forceWebGL: params.has('gl') })
const select = document.querySelector<HTMLSelectElement>('#fixture')!,
  camera = document.querySelector<HTMLSelectElement>('#camera')!
const play = document.querySelector<HTMLButtonElement>('footer button')!,
  seek = document.querySelector('input')!,
  time = document.querySelector('output')!
for (const path in fixtures) select.add(new Option(path.split('/').pop()!.split('.')[0], path))
for (const name of cameras) camera.add(new Option(name))
async function open(path: string) {
  const replay = await fixtures[path]()
  select.value = path
  app.load([replay])
  await audio.load(replay)
  seek.max = String(app.duration)
  return replay
}
select.onchange = async () => {
  await open(select.value)
  app.play()
}
camera.onchange = () => app.setCamera(camera.value as Camera)
play.onclick = () => {
  if (camera.value === 'photo') {
    app.setCamera('chase')
    camera.value = 'chase'
  }
  if (app.playing) app.pause()
  else app.play()
}
canvas.onkeydown = (e) => {
  if (e.key === ' ') {
    e.preventDefault()
    play.click()
  }
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault()
    app.seek(app.time + (e.key === 'ArrowRight' ? 1 : -1))
  }
}
seek.oninput = () => app.seek(+seek.value)
document.querySelector<HTMLSelectElement>('#speed')!.onchange = (e) =>
  app.setSpeed(+(e.target as HTMLSelectElement).value)
function update() {
  audio.sync(app.time, app.playing, app.playbackRate)
  play.textContent = app.playing ? 'Pause' : app.time >= app.duration ? 'Replay' : 'Play'
  seek.value = String(app.time)
  time.value = (app.reviewing ? 'Replay · ' : '') + app.time.toFixed(2) + ' s'
  requestAnimationFrame(update)
}
if (params.has('capture'))
  Object.assign(window, {
    studio: { app, open, mix: (r: Replay) => mix(r, world), paths: Object.keys(fixtures), canvas },
  })
else {
  const fixture = [...select.options].find((o) => o.text === params.get('fixture'))
  await open(fixture?.value ?? select.value)
  const view = cameras.find((c) => c === params.get('camera'))
  if (view) {
    camera.value = view
    app.setCamera(view)
  }
  const t = Number(params.get('t'))
  if (Number.isFinite(t)) app.seek(t)
  const tools = document.querySelector<HTMLElement>('#tools')!
  const settings = document.querySelector<HTMLButtonElement>('#settings')!
  settings.onclick = () =>
    settings.setAttribute('aria-expanded', String(settings.getAttribute('aria-expanded') !== 'true'))
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && settings.getAttribute('aria-expanded') === 'true') {
      settings.setAttribute('aria-expanded', 'false')
      settings.focus()
    }
  })
  canvas.addEventListener('pointerdown', () => settings.setAttribute('aria-expanded', 'false'))
  const mute = document.createElement('button')
  const level = document.createElement('input')
  level.type = 'range'
  level.min = '0'
  level.max = '1'
  level.step = '.01'
  level.value = '.6'
  level.style.flex = '0 0 82px'
  level.style.width = '82px'
  level.setAttribute('aria-label', 'Volume')
  let muted = true
  mute.textContent = 'Sound off'
  function sound() {
    audio.volume(muted ? 0 : +level.value)
    mute.textContent = muted ? 'Sound off' : 'Sound on'
    mute.setAttribute('aria-pressed', String(!muted))
  }
  mute.onclick = async () => {
    await audio.enable()
    muted = !muted
    sound()
  }
  level.oninput = async () => {
    await audio.enable()
    muted = false
    sound()
  }
  tools.append(mute, level)
  const quality = document.createElement('select')
  quality.setAttribute('aria-label', 'Graphics quality')
  for (const tier of ['auto', 'high', 'medium', 'low']) quality.add(new Option(tier, tier))
  tools.append(quality)
  const preset = params.get('quality')
  if (preset && ['low', 'medium', 'high'].includes(preset)) quality.value = preset
  let automatic: 'low' | 'medium' | 'high' = 'high'
  function applyQuality() {
    app.setQuality(quality.value === 'auto' ? automatic : (quality.value as typeof automatic))
  }
  quality.onchange = applyQuality
  if (quality.value === 'auto')
    app.benchmark().then((tier) => {
      automatic = tier
      quality.options[0].text = 'auto · ' + tier
      if (quality.value === 'auto') applyQuality()
    })
  else applyQuality()
  const save = document.createElement('button')
  save.textContent = 'Save PNG'
  save.onclick = () => {
    if (camera.value !== 'photo') {
      camera.value = 'photo'
      app.setCamera('photo')
    }
    app.savePhoto()
  }
  tools.append(save)
  const fx = document.createElement('select')
  fx.setAttribute('aria-label', 'Effects')
  for (const [label, level] of [
    ['Effects', '1'],
    ['Subtle', '0.45'],
    ['Off', '0'],
    ['Effects + shake', 'shake'],
  ])
    fx.add(new Option(label, level))
  fx.onchange = () => app.setEffects(fx.value === 'shake' ? 1 : +fx.value, fx.value === 'shake')
  tools.append(fx)
  if (world.pool || world.snow) {
    const button = document.createElement('button')
    button.textContent = 'Edges'
    button.setAttribute('aria-pressed', 'false')
    button.onclick = () => {
      const show = button.getAttribute('aria-pressed') !== 'true'
      button.setAttribute('aria-pressed', String(show))
      app.showEdges(show)
    }
    tools.append(button)
  }
  update()
}
