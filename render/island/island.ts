import { freeCamera } from './free'
import { lane } from '../race'
import * as T from 'three/webgpu'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { appendFrame, bracket, clear, pose, trackingPoint } from '../renderer'
import { course } from '../course'
import { effects } from '../effects'
import { loadDuck } from '../duck'
import { soundtrack } from '../sound'
import type { Replay, Frame } from '../types'
import world from '../../worlds/pool-party/world.json'
import { snowPeak } from './peak'
import { resort } from './resort'

const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E
const canvas = $<HTMLCanvasElement>('ocean'),
  seek = $<HTMLInputElement>('seek'),
  view = $<HTMLSelectElement>('view')
const board = $<HTMLDialogElement>('board')
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const config = [
  ['turntable-ride', 'Spin Pier', -3.83, -1.87, 0.12],
  ['steps-trip', 'Coral Steps', -1.6, -1.7, -0.08],
  ['sweeper-splash', 'The Sweeper', 0.82, -1.88, 0.12],
  ['ball-knockoff', 'Pendulum Point', 3.56, -1.68, Math.PI / 2],
  ['clean-finish', 'Spring Run', 2.38, 0.02, Math.PI],
  ['pusher-splash', 'Paddle Alley', -2.74, 0, Math.PI - 0.08],
  ['gap-splash', 'Hilltop Leap', -3.85, 1.76, 0],
  ['ice-slide-finish', 'Glacier Slide', 0.08, 1.76, 0],
] as const
const paths = import.meta.glob<Replay>('../../astra/fixtures/*.replay.json', { import: 'default' })
const renderer = new T.WebGPURenderer({ canvas, antialias: true, forceWebGL: location.search.includes('gl') })
const [runs] = await Promise.all([
  Promise.all(config.map(([file]) => paths['../../astra/fixtures/' + file + '.replay.json']())),
  renderer.init(),
])
// On software WebGL a queue of just a few frames can block input for seconds.
const context = renderer.getContext()
const gl = context instanceof WebGL2RenderingContext ? context : null
const info = gl?.getExtension('WEBGL_debug_renderer_info')
const software =
  gl &&
  info &&
  /SwiftShader|llvmpipe|Software Rasterizer/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))
const makeDuck = await loadDuck(!!software)
renderer.setPixelRatio(software ? 0.5 : Math.min(devicePixelRatio, 1.5))
renderer.shadowMap.enabled = !software
renderer.shadowMap.type = T.PCFShadowMap
renderer.toneMapping = T.NeutralToneMapping
renderer.toneMappingExposure = 1.08
// Clip foreground posts as the chase camera passes under a gate.
const scene = new T.Scene(),
  camera = new T.PerspectiveCamera(44, 1, 0.38, 60)
const root = new T.Group()
root.rotation.x = -Math.PI / 2
scene.background = new T.Color('#a9e4fc')
const haze = new T.Fog('#a9e4fc', 17, 28)
scene.fog = haze
const sun = new T.DirectionalLight('#fff3dd', world.lighting.sun)
sun.position.set(-4, 8, 4)
sun.castShadow = true
sun.shadow.mapSize.set(2048, 2048)
Object.assign(sun.shadow.camera, { left: -7, right: 7, bottom: -7, top: 7, near: 0.2, far: 21 })
sun.shadow.normalBias = 0.002
sun.shadow.bias = -0.00018
const fill = new T.HemisphereLight(0xfffcf8, 0xffe9ce, world.lighting.fill)
scene.add(root, sun, sun.target, fill)
const orbit = new OrbitControls(camera, canvas)
orbit.minPolarAngle = 0.08
orbit.maxPolarAngle = 1.39
orbit.minDistance = 2.25
orbit.maxDistance = 18
orbit.enablePan = false
orbit.zoomSpeed = 0.7
orbit.rotateSpeed = 0.48
const axis = new T.Vector3(0, 1, 0)
const audio = soundtrack(world)
const pilot = (r: Replay) =>
  ({ 'dodge-v1': 'Dodger v1', 'dodge-v2': 'Dodger v2', 'centerline-v0': 'Straight Line' })[
    r.ducks[0].label ?? ''
  ] ?? 'Pilot'
const number = (i: number) => String(i + 1).padStart(2, '0')
// Merge only immutable deck pieces. Moving supports keep the transforms driven by Replay.
function batch(group: T.Group) {
  const groups = new Map<T.Material, T.BufferGeometry[]>()
  for (const child of [...group.children]) {
    if (!(child instanceof T.Mesh) || !(child.material instanceof T.MeshStandardMaterial)) continue
    child.updateMatrix()
    const g = child.geometry.index ? child.geometry.toNonIndexed() : child.geometry
    if (!groups.has(child.material)) groups.set(child.material, [])
    groups.get(child.material)!.push(g.applyMatrix4(child.matrix))
    group.remove(child)
  }
  for (const [material, parts] of groups) {
    const mesh = new T.Mesh(mergeGeometries(parts), material)
    mesh.castShadow = mesh.receiveShadow = true
    group.add(mesh)
  }
}
function buildLane(run: Replay, i: number, title: string) {
  const [, , x, y, rotation] = config[i]
  const group = new T.Group()
  group.position.set(x, y, 0)
  group.rotation.z = rotation
  root.add(group)
  const built = course(group, run.course, world, title)
  batch(group)
  const obstacles = run.obstacles.map((key) => built.bodies.get(key)!)
  const ducks = makeDuck(run.ducks[0])
  const runner = new T.Group()
  runner.add(...ducks)
  group.add(runner)
  return { group, obstacles, ducks, runner, built, fx: effects(group, world) }
}

function drawLane(lane: ReturnType<typeof buildLane>, run: Replay, time: number, opacity: number) {
  const f = run.frames,
    at = bracket(f.t, time)
  pose(lane.obstacles, f.obstacles, at)
  lane.built.supports.forEach((fn) => fn())
  pose(lane.ducks, f.ducks[0], at)
  lane.built.animate?.(time, 0, 'island', opacity)
  lane.fx([run], time, 1)
}

const tracks = config.map(([, name, x, y, rotation], i) => {
  const entries = runs[i].ducks.flatMap((d, j) => {
    if (d.ghost) return []
    const run = lane(runs[i], j)
    return [{ run, label: pilot(run) }]
  })
  const { run, label } = entries[0]
  const laneView = buildLane(run, i, number(i) + ' · ' + name.toUpperCase())
  function point(distance: number) {
    return new T.Vector3(x + distance * Math.cos(rotation), y + distance * Math.sin(rotation), 0)
  }
  const pin = document.createElement('button')
  pin.className = 'pin'
  pin.textContent = String(i + 1)
  pin.setAttribute('aria-label', 'Course ' + (i + 1) + ' · ' + name)
  pin.onclick = () => (i === index ? watch(i) : choose(i))
  $('pins').append(pin)
  const anchor = point(-0.16)
  const location = new T.Vector3(anchor.x, 0.54, -anchor.y)
  const offset = new T.Vector3(x, 0, -y)
  const end = run.frames.t.at(-1)!
  return {
    entries,
    ...laneView,
    run,
    name,
    point,
    location,
    offset,
    rotation,
    pin,
    end,
    label,
    gateOpacity: 1,
    time: 0,
    heat: 0,
    received: 0,
    feed: undefined as Replay | undefined,
  }
})
const courseKey = ({ version, deck, segments, water_z, finish_x, time_limit_s, seed }: Replay['course']) =>
  JSON.stringify([
    version,
    deck.top_z,
    deck.half_width,
    deck.runup,
    deck.runout,
    water_z,
    finish_x,
    time_limit_s,
    seed,
    segments.map((s) => [
      s.type,
      s.length,
      s.size ?? 0,
      s.count ?? 0,
      s.rate ?? 0,
      s.surface?.friction ?? null,
      s.walls ?? 0,
    ]),
  ])

let demo = false
function localRaces() {
  const worker = new Worker(new URL('../../sim/web/island-worker.js', import.meta.url), { type: 'module' })
  const fallback = (reason: string) => {
    console.warn('Local races unavailable', reason)
    worker.terminate()
    demo = true
    for (const t of tracks) t.feed = undefined
    $('world').textContent = 'World 01 · Recorded demo'
    $('detail').textContent = 'Recorded demo · ' + active.label
  }
  worker.onerror = (e) => fallback(e.message)
  worker.onmessage = ({ data }: { data: { index: number; run?: Replay; frame?: Frame; error?: string } }) => {
    if (data.error) return fallback(data.error)
    const { index: i, run, frame } = data,
      t = tracks[i]
    if (run) {
      const original = runs[i]
      if (
        courseKey(run.course) !== courseKey(original.course) ||
        JSON.stringify(run.ducks[0].bodies) !== JSON.stringify(original.ducks[0].bodies) ||
        JSON.stringify(run.obstacles) !== JSON.stringify(original.obstacles)
      )
        return fallback('Incompatible course ' + run.course.name)
      if (t === active && (mode === 'follow' || flight?.to === 'follow') && !reduced.matches) {
        resetEye.copy(camera.position)
        resetFocus.copy(focus)
        resetAt = performance.now()
      }
      t.feed = run
      t.heat++
      t.time = 0
      t.received = performance.now()
    } else if (frame && t.feed) {
      try {
        appendFrame(t.feed, frame)
      } catch (error) {
        return fallback(String(error))
      }
      t.received = performance.now()
    }
  }
  worker.postMessage(runs.map((run) => run.course.name))
}
const route = tracks.slice(1).map((next, i) => {
  const a = tracks[i].point(tracks[i].run.course.finish_x + 0.39),
    b = next.point(-0.31)
  const via = [
    [],
    [],
    [[2.96, -1.77]],
    [[3.51, 0.04]],
    [],
    [
      [-4.85, 0.43],
      [-4.81, 1.65],
    ],
    [],
  ][i]
  return [a, ...via.map(([x, y]) => new T.Vector3(x, y, 0)), b]
})
const water = resort(root, route, !software)
const peak = snowPeak(root)
const summit = peak.mountain.localToWorld(new T.Vector3(0, 0, 1.24))
function lighting(night: boolean) {
  $('day').setAttribute('aria-pressed', String(!night))
  $('night').setAttribute('aria-pressed', String(night))
  scene.background = new T.Color(night ? 0x232f61 : 0xa9e4fc)
  haze.color.copy(scene.background)
  sun.color.set(night ? 0x9aaaff : 0xfff3dd)
  sun.intensity = night ? 1.35 : world.lighting.sun
  fill.color.set(night ? 0xb2a6ee : 0xfffcf8)
  fill.groundColor.set(night ? 0x443366 : 0xffe9ce)
  fill.intensity = night ? 1.32 : world.lighting.fill
  peak.lamps.visible = night
  peak.windows.emissive.set(night ? 0xff9118 : 0)
  peak.windows.emissiveIntensity = night ? 2 : 0
}
$('night').onclick = () => lighting(true)
$('day').onclick = () => lighting(false)
let index = 0,
  active = tracks[0],
  elapsed = 0,
  playing = false,
  muted = true,
  tour = false
let mode = 'map'
let resetAt = -Infinity
const resetEye = new T.Vector3(),
  resetFocus = new T.Vector3()
const free = freeCamera(camera, canvas, () => mode === 'free' && !board.open)
function rememberMap() {
  mapEye.copy(camera.position)
  mapCenter.copy(orbit.target)
}
function roam() {
  if (mode === 'map') rememberMap()
  camera.getWorldDirection(focus).add(camera.position)
  flight = undefined
  tour = false
  play(false)
  setMode('free')
  canvas.focus()
}
function watch(i = index) {
  resetAt = -Infinity
  view.value = 'Chase'
  if (mode === 'map') rememberMap()
  const transfer = mode === 'follow' || mode === 'free'
  choose(i)
  tour = false
  fly('follow', transfer)
}
function toggleCamera() {
  if (mode === 'free') watch()
  else roam()
}
$('lock').onclick = $('roam').onclick = toggleCamera
$('nextDuck').onclick = () => watch(index + 1)
$('previousDuck').onclick = () => watch(index - 1)
const seen = new Set<number>()
const params = new URLSearchParams(location.search)
const mapEye = new T.Vector3(),
  mapCenter = new T.Vector3()
const focus = new T.Vector3(),
  destination = new T.Vector3(),
  shift = new T.Vector3()
function reset() {
  const portrait = camera.aspect < 0.95
  const direction = portrait ? new T.Vector3(-0.87, 1.18, 0.08) : new T.Vector3(-0.32, 0.72, 1.27)
  const distance = portrait ? Math.max(14.1, 7.85 / camera.aspect) : Math.max(11.5, 15.6 / camera.aspect)
  orbit.maxDistance = Math.max(18, distance * 1.5)
  destination.set(portrait ? -0.55 : 0, portrait ? 0 : 0.82, 0)
  orbit.target.copy(destination)
  camera.position.copy(direction.normalize().multiplyScalar(distance)).add(destination)
  orbit.update()
  mapEye.copy(camera.position)
  mapCenter.copy(orbit.target)
}
function resize() {
  const w = canvas.clientWidth,
    h = canvas.clientHeight
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  if (mode === 'map') reset()
  if (mode === 'peak') {
    orbit.maxDistance = Math.max(orbit.maxDistance, peakDistance() * 1.3)
    camera.position.sub(summit).setLength(peakDistance()).add(summit)
    orbit.update()
  }
}
new ResizeObserver(resize).observe(canvas)
resize()
const projected = new T.Vector3()
function pins() {
  for (const t of tracks) {
    projected.copy(t.location).project(camera)
    const x = (projected.x * 0.5 + 0.5) * canvas.clientWidth,
      y = (0.5 - projected.y * 0.5) * canvas.clientHeight
    t.pin.hidden = projected.z > 1 || projected.z < -1
    t.pin.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px) translate(-50%,-100%)'
  }
}
function choose(i: number) {
  index = (i + tracks.length) % tracks.length
  active = tracks[index]
  const r = active.run
  const count = r.course.segments.filter((s) => s.type !== 'flat').length
  $('name').textContent = active.name
  $('number').textContent = 'Course ' + number(index) + ' / ' + number(tracks.length - 1)
  $('detail').textContent =
    count + (count === 1 ? ' obstacle' : ' obstacles') + ' · ' + r.course.time_limit_s + ' s limit'
  $('current').textContent = number(index) + ' · ' + active.name
  $('pilot').textContent = 'Replay · ' + active.label
  $('watching').textContent = number(index) + ' · ' + active.name
  seek.max = String(active.end)
  tracks.forEach((t, j) => t.pin.setAttribute('aria-current', String(index === j)))
  params.set('course', String(index + 1))
  history.replaceState(null, '', '?' + params + location.hash)
  if (mode === 'map') {
    const target = active.point(r.course.finish_x / 2)
    destination
      .set(target.x, 0, -target.y)
      .multiplyScalar(T.MathUtils.clamp(1 - orbit.getDistance() / 9, 0.025, 1))
    if (camera.aspect < 0.95) destination.x -= 0.55
    else destination.y = 0.82 * T.MathUtils.smoothstep(orbit.getDistance(), 5, 10)
  }
}
// Gameplay is hosted by the site. Only the read-only Replay crosses into this scene.
export const gates = tracks.map((t) => ({ id: t.run.course.name, name: t.name }))
export const selectedGate = () => index
let driver: (() => Replay) | undefined
let player: ReturnType<typeof buildLane> | undefined
let currentRun: Replay | undefined
function removePlayer() {
  if (!player) return
  root.remove(player.group)
  clear(player.group)
  active.group.visible = true
  player = undefined
  currentRun = undefined
}
function changeLane(run: Replay) {
  removePlayer()
  // The last straight has room for even the longest practice course.
  const gate = gates.findIndex((lane) => lane.id === run.course.name)
  if (params.has('drive')) params.set('drive', run.course.name)
  choose(gate < 0 ? tracks.length - 1 : gate)
  active.group.visible = false
  player = buildLane(run, index, gate < 0 ? 'PRACTICE' : number(index) + ' · ' + active.name.toUpperCase())
  currentRun = run
  view.value = 'Chase'
  fly('drive', mode !== 'map')
}
export function drive(read: () => Replay) {
  rememberMap()
  driver = read
  changeLane(read())
}
export function leaveCourse() {
  driver = undefined
  params.delete('drive')
  choose(index)
  home()
}
function setMode(next: string) {
  free.release()
  mode = document.body.dataset.mode = next
  if (next === 'map') removePlayer()
  const panel = document.getElementById('driver')
  if (panel) panel.hidden = next !== 'drive'
  $('lock').textContent = mode === 'free' ? 'Follow duck' : 'Free camera'
  camera.near = mode === 'free' ? 0.018 : 0.38
  camera.updateProjectionMatrix()
  orbit.enabled = mode === 'map' || mode === 'peak'
  orbit.minDistance = mode === 'peak' ? 4.9 : 2.25
  orbit.maxPolarAngle = mode === 'peak' ? 1.18 : 1.39
  $('back').textContent = mode === 'peak' ? '← Pool Party' : '← Map'
  $('result').hidden = mode !== 'result'
}
function play(on: boolean) {
  playing = on
  $('toggle').textContent = on ? 'Ⅱ' : '▶'
  $('toggle').setAttribute('aria-label', on ? 'Pause' : 'Play')
}
const eye = new T.Vector3(),
  look = new T.Vector3()
let progress = 0
function follow() {
  const spectator = mode === 'follow' || flight?.to === 'follow'
  if (player && currentRun) {
    // A trailing window smooths the camera only. The latest sample drives every mesh.
    const frames = currentRun.frames
    const local = trackingPoint(currentRun, frames.t.at(-1)! - 0.32, 0)
    progress = local.x
    const phone = camera.aspect < 0.9
    const rise = local.y - currentRun.course.deck.top_z - 0.12
    eye.set(
      local.x - (phone ? 1.16 : 0.92),
      rise + (phone ? 0.75 : 0.57),
      local.z * 0.7 + (phone ? 0.045 : 0.19),
    )
    look.set(local.x + (phone ? 0.19 : 0.36), rise + (phone ? 0.12 : 0.165), local.z * 0.5)
    for (const p of [eye, look]) p.applyAxisAngle(axis, active.rotation).add(active.offset)
    return
  }
  const local = spectator
    ? trackingPoint(active.feed ?? active.run, active.time, 0)
    : trackingPoint(active.run, elapsed, 0)
  progress = local.x
  const offset =
    view.value === 'Side'
      ? [-0.15, 0.39, 0.91]
      : view.value === 'Aerial'
        ? [-0.45, 1.48, 0.04]
        : [-0.79, 0.255, 0.16]
  eye.set(offset[0], offset[1], offset[2]).add(local)
  look.copy(local)
  if (view.value === 'Chase') {
    look.x += 0.15
    look.y += 0.054
  }
  for (const p of [eye, look]) p.applyAxisAngle(axis, active.rotation).add(active.offset)
}
type Destination = 'map' | 'follow' | 'run' | 'drive' | 'peak'
let flight:
  | {
      from: T.Vector3
      target: T.Vector3
      start: number
      duration: number
      to: Destination
      lift: number
    }
  | undefined
function fly(to: Destination, transfer = false) {
  const target = orbit.enabled ? orbit.target.clone() : focus.clone()
  const from = camera.position.clone().sub(target)
  flight = {
    from,
    target,
    start: performance.now(),
    duration: reduced.matches ? 0 : to === 'drive' ? 1350 : transfer ? 2300 : 1600,
    to,
    lift: transfer ? 2.2 : 0.46,
  }
  setMode('flight')
  play(false)
}
function peakDistance() {
  return Math.max(canvas.clientHeight < 540 ? 11 : 9.3, 10 / camera.aspect)
}
function move(now: number) {
  if (!flight) return
  const { from, target, start, duration, to, lift } = flight
  const back = to === 'map'
  const u = duration ? T.MathUtils.clamp((now - start) / duration, 0, 1) : 1
  const k = u * u * u * (10 + u * (-15 + u * 6))
  if (to === 'peak') {
    look.copy(summit)
    eye.set(-0.32, 0.42, 1).normalize().multiplyScalar(peakDistance()).add(look)
  } else if (!back) follow()
  focus.lerpVectors(target, back ? mapCenter : look, k)
  const a = new T.Spherical().setFromVector3(from)
  const b = new T.Spherical().setFromVector3((back ? mapEye : eye).clone().sub(back ? mapCenter : look))
  const yaw = T.MathUtils.euclideanModulo(b.theta - a.theta + Math.PI, 2 * Math.PI) - Math.PI
  camera.position
    .setFromSphericalCoords(
      T.MathUtils.lerp(a.radius, b.radius, k),
      T.MathUtils.lerp(a.phi, b.phi, k),
      a.theta + yaw * k,
    )
    .add(focus)
  camera.position.y += lift * Math.sin(k * Math.PI)
  camera.lookAt(focus)
  if (to === 'peak' || back) {
    // Move the shadow camera and mist with the trip so neither snaps on arrival.
    const approach = to === 'peak' ? k : 1 - k
    sun.target.position.copy(summit).multiplyScalar(approach)
    sun.position.set(-4, 8, 4).add(sun.target.position)
    haze.near = T.MathUtils.lerp(17, camera.position.distanceTo(summit) + 2, approach)
  }
  if (u === 1) {
    flight = undefined
    if (back || to === 'peak') {
      orbit.target.copy(back ? mapCenter : summit)
      setMode(to)
      orbit.update()
    } else {
      setMode(to)
      play(to === 'run')
    }
  }
}
function start(i = index) {
  const transfer = mode !== 'map'
  if (!transfer) rememberMap()
  choose(i)
  elapsed = 0
  audio.load(active.run)
  fly('run', transfer)
}
function visitPeak() {
  if (mode !== 'map') return
  rememberMap()
  params.set('world', 'snow-peak')
  history.replaceState(null, '', '?' + params)
  fly('peak', true)
}
function home() {
  if (params.get('world') === 'snow-peak') {
    params.delete('world')
    history.replaceState(null, '', '?' + params)
    lighting(false)
  }
  tour = false
  fly('map')
}
let finishedAt = 0
function finish(now: number) {
  setMode('result')
  play(false)
  seen.add(index)
  active.pin.classList.add('visited')
  const r = active.run.results![0]
  $('resultName').textContent = active.name + ' · ' + active.label
  $('verdict').textContent = r.finished
    ? 'Finish!'
    : r.outcome === 'splashed'
      ? 'Splash!'
      : r.outcome === 'timed_out'
        ? 'Time up'
        : 'Wipeout!'
  $('stats').textContent =
    (r.finish_time_s ?? r.duration_s) +
    ' s · ' +
    r.points +
    ' pts · ' +
    r.obstacles_cleared +
    '/' +
    r.obstacles_total +
    ' cleared'
  $('continue').textContent = index === tracks.length - 1 ? 'Island map' : 'Next course →'
  finishedAt = now
}
function next() {
  if (index === tracks.length - 1) home()
  else start(index + 1)
}
export function openBoard() {
  if (mode === 'flight') return
  play(false)
  free.release()
  tour = false
  $('count').textContent = seen.size + ' of ' + tracks.length + ' runs viewed'
  board.showModal()
}
function renderBoard() {
  $('table').replaceChildren()
  tracks.forEach((t, i) =>
    t.entries.forEach(({ run, label }, j) => {
      const row = document.createElement('button')
      const r = run.results![0]
      for (const text of [
        j ? '' : number(i) + ' ' + t.name,
        label,
        r.finished ? r.finish_time_s + ' s' : String(r.outcome).replaceAll('_', ' '),
        r.points + ' pts',
      ]) {
        const el = document.createElement(text.endsWith('pts') ? 'b' : 'span')
        el.textContent = text
        row.append(el)
      }
      row.setAttribute('aria-label', [t.name, label, r.outcome, r.points + ' points'].join(', '))
      row.onclick = () => {
        if (t.run !== run) {
          for (const m of t.ducks) {
            m.geometry.dispose()
            m.material.dispose()
          }
          t.runner.clear()
          t.ducks = makeDuck(run.ducks[0])
          t.runner.add(...t.ducks)
          t.run = run
          t.label = label
          t.end = run.frames.t.at(-1)!
        }
        board.close()
        start(i)
      }
      $('table').append(row)
    }),
  )
}
renderBoard()
const runFile = $<HTMLInputElement>('runFile')
$('openRun').onclick = () => runFile.click()
runFile.onchange = async () => {
  const file = runFile.files?.[0]
  if (!file) return
  try {
    if (file.size > 16 * 1024 * 1024) throw Error('Choose a replay under 16 MB.')
    const run: Replay = JSON.parse(await file.text())
    const i = runs.findIndex((r) => r.course.name === run.course.name)
    if (i < 0) throw Error('This course is outside the eight island tracks.')
    const original = runs[i]
    if (courseKey(original.course) !== courseKey(run.course))
      throw Error('The course geometry or rules differ from this track.')
    const f = run.frames,
      result = run.results?.[0]
    const poses = (rows: number[][], count: number) =>
      rows.length === f.t.length &&
      rows.every((row) => row.length === count * 7 && row.every(Number.isFinite))
    if (
      run.version !== 1 ||
      run.ducks.length !== 1 ||
      run.ducks[0].ghost ||
      JSON.stringify(run.ducks[0].bodies) !== JSON.stringify(original.ducks[0].bodies) ||
      JSON.stringify(run.obstacles) !== JSON.stringify(original.obstacles) ||
      !Array.isArray(f.t) ||
      f.t.length < 2 ||
      f.t[0] !== 0 ||
      f.t.at(-1)! > run.course.time_limit_s + 3 ||
      !f.t.every((v, j) => Number.isFinite(v) && (!j || v > f.t[j - 1])) ||
      !poses(f.ducks[0], run.ducks[0].bodies.length) ||
      !poses(f.obstacles, run.obstacles.length) ||
      !Array.isArray(run.events) ||
      !run.events.every(
        (e) =>
          Number.isFinite(e.t) &&
          e.t >= 0 &&
          e.t <= f.t.at(-1)! &&
          (e.speed === undefined || Number.isFinite(e.speed)) &&
          (!e.pos || (Array.isArray(e.pos) && e.pos.length === 3 && e.pos.every(Number.isFinite))),
      ) ||
      !result ||
      run.results?.length !== 1 ||
      result.finished !== (result.outcome === 'finished') ||
      (result.finished ? !Number.isFinite(result.finish_time_s) : result.finish_time_s !== null) ||
      !Number.isInteger(result.obstacles_cleared) ||
      !Number.isInteger(result.obstacles_total) ||
      !Number.isFinite(result.points) ||
      !Number.isFinite(result.duration_s) ||
      !['finished', 'fell', 'splashed', 'timed_out'].includes(String(result.outcome))
    )
      throw Error()
    if (run.ducks[0].color !== undefined && typeof run.ducks[0].color !== 'string') throw Error()
    const t = tracks[i]
    if (t.entries.at(-1)?.label === 'Local run') t.entries.pop()
    t.entries.push({ run, label: 'Local run' })
    renderBoard()
    $('fileNotice').textContent = 'Added your run to ' + t.name + ' for this session.'
  } catch (err) {
    $('fileNotice').textContent =
      (err instanceof Error && err.constructor === Error && err.message) ||
      'Choose a complete, scored MicroDuck replay for one stock duck.'
  }
  runFile.value = ''
}
$('scores').setAttribute('aria-label', 'Benchmark')
$('scores').onclick = openBoard
$('close').onclick = () => board.close()
$('tour').onclick = () => {
  board.close()
  tour = true
  start(0)
}
$('go').onclick = () => watch()
$('prev').onclick = () => choose(index - 1)
$('next').onclick = () => choose(index + 1)
$('toggle').onclick = () => play(!playing)
$('back').onclick = home
$('again').onclick = () => {
  elapsed = 0
  setMode('run')
  play(true)
}
$('continue').onclick = next
$('skip').onclick = next
$('sound').onclick = async () => {
  await audio.enable()
  muted = !muted
  audio.volume(muted ? 0 : 0.64)
  $('sound').setAttribute('aria-pressed', String(!muted))
  $('waves').setAttribute('d', muted ? 'M17 10l5 5m-5 0 5-5' : 'M16 9q3 3 0 6m3-9q6 6 0 12')
}
seek.oninput = () => {
  elapsed = +seek.value
}
$('home').onclick = $('islandHome').onclick = reset
$('visitPeak').onclick = visitPeak
$<HTMLButtonElement>('visitPeak').disabled = false
for (const key of ['plus', 'minus'])
  $(key).onclick = () => {
    camera.position
      .sub(orbit.target)
      .multiplyScalar(key === 'plus' ? 0.8 : 1.25)
      .add(orbit.target)
    orbit.update()
  }
document.addEventListener('keydown', (e) => {
  if (player) {
    if (e.key === 'Escape' && mode === 'drive') leaveCourse()
    return
  }
  if (board.open || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
  if (e.code === 'KeyF' && !e.repeat && !e.metaKey && !e.ctrlKey && ['map', 'free', 'follow'].includes(mode))
    return toggleCamera()
  if (e.key === 'Escape' && mode !== 'map') return home()
  if (mode === 'follow' || mode === 'free') {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') watch(index + (e.key === 'ArrowLeft' ? -1 : 1))
    return
  }
  if (e.target instanceof HTMLButtonElement && [' ', 'Enter'].includes(e.key)) return
  if (mode === 'map') {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') choose(index + (e.key === 'ArrowLeft' ? -1 : 1))
    if (e.key === 'Enter') watch()
  } else if (mode === 'run' && e.key === ' ') {
    e.preventDefault()
    play(!playing)
  } else if (mode === 'result' && e.key === 'Enter') next()
})
// A tap on the deck selects the same mission as its pin. Orbit drags never start a run.
const ray = new T.Raycaster(),
  down = new T.Vector2()
canvas.addEventListener('pointerdown', (e) => down.set(e.clientX, e.clientY))
canvas.addEventListener('pointerup', (e) => {
  if ((mode !== 'map' && mode !== 'free') || down.distanceTo(new T.Vector2(e.clientX, e.clientY)) > 6) return
  ray.setFromCamera(
    new T.Vector2((2 * e.clientX) / canvas.clientWidth - 1, 1 - (2 * e.clientY) / canvas.clientHeight),
    camera,
  )
  if (mode === 'map' && ray.intersectObject(peak.mountain).length) return visitPeak()
  const point = ray.ray.intersectPlane(new T.Plane(axis, -0.03), new T.Vector3())
  if (!point) return
  const i = tracks.findIndex((t) => {
    const p = point.clone().sub(t.offset).applyAxisAngle(axis, -t.rotation)
    return p.x > -0.27 && p.x < t.run.course.finish_x + 0.37 && Math.abs(p.z) < 0.34
  })
  if (i >= 0) mode === 'free' ? watch(i) : choose(i)
})
choose(tracks[Number(params.get('course')) - 1] ? Number(params.get('course')) - 1 : 0)
audio.load(active.run)
if (params.get('world') === 'snow-peak' && !params.has('drive') && location.hash !== '#ducks') visitPeak()
let fence: WebGLSync | null = null
let last = performance.now(),
  clock = 0,
  submitted = 0,
  nextDraw = 0,
  slowFrames = 0
function tick(now: number) {
  requestAnimationFrame(tick)
  const interval = now - last
  last = now
  if (board.open || document.hidden) {
    submitted = nextDraw = slowFrames = 0
    return
  }
  const dt = Math.min(0.1, interval / 1000)
  if (!reduced.matches || (mode !== 'map' && mode !== 'peak')) clock += dt
  water.value = clock
  for (const [i, t] of tracks.entries()) {
    if (t.feed) {
      const latest = t.feed.frames.t.at(-1)!
      t.time = Math.max(0, Math.min(latest - 0.04, Math.max(latest - 0.12, t.time + dt)))
    } else t.time = demo ? (clock + i * 0.91) % t.end : 0
  }
  if (mode === 'map' && tracks.every((t) => t.feed)) {
    const title = tracks.every((t) => now - t.received < 1500)
      ? 'World 01 · Live local races'
      : 'World 01 · Waiting for frames'
    if ($('world').textContent !== title) $('world').textContent = title
  }
  if (mode === 'follow' || mode === 'free') {
    const event = active.feed?.events.find(
      (e) => e.t <= active.time && ['finish', 'fall', 'splash', 'timeout'].includes(e.type),
    )
    const label = event
      ? ({ finish: 'Finish', fall: 'Fall', splash: 'Splash', timeout: 'Time up' } as Record<string, string>)[
          event.type
        ]
      : 'Heat ' + active.heat
    const title = active.feed
      ? now - active.received < 1500
        ? 'Live · ' + label + ' · ' + (event?.t ?? active.time).toFixed(1) + ' s'
        : 'Waiting for frames'
      : demo
        ? 'Recorded demo'
        : 'Starting races'
    if ($('source').textContent !== title) $('source').textContent = title
  }
  if (driver && mode === 'drive') {
    const run = driver()
    if (run.course.name !== currentRun?.course.name) changeLane(run)
    currentRun = run
  }
  if (mode === 'flight') move(now)
  if (mode === 'map') {
    shift.subVectors(destination, orbit.target).multiplyScalar(reduced.matches ? 1 : 1 - Math.exp(-dt * 5))
    orbit.target.add(shift)
    camera.position.add(shift)
    orbit.update()
    pins()
  } else if (mode === 'peak') {
    orbit.update()
  } else if (mode === 'free') {
    free.update(dt)
    camera.getWorldDirection(focus).add(camera.position)
  } else {
    if (playing) elapsed = Math.min(active.end, elapsed + dt)
    if (mode !== 'flight') {
      follow()
      // Ease back to the next start without taking the controls away between heats.
      const k = mode === 'follow' ? T.MathUtils.smoothstep(now - resetAt, 0, 880) : 1
      focus.lerpVectors(resetFocus, look, k)
      camera.position.lerpVectors(resetEye, eye, k)
      camera.position.y += Math.sin(k * Math.PI) * 0.54
      camera.lookAt(focus)
    }
    if (mode === 'run' && elapsed >= active.end) finish(now)
    if (mode === 'result' && tour && now - finishedAt > 2200) next()
    seek.value = String(elapsed)
    $('timer').textContent = elapsed.toFixed(2) + ' s'
  }
  audio.sync(elapsed, playing, 1)
  // Keep input, the driver and camera clocks running even when the GPU falls behind.
  if (now < nextDraw) return
  if (gl && fence) {
    if (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) return
    gl.deleteSync(fence)
    fence = null
  }
  // Measure until the next available frame, including time spent waiting on WebGL.
  if (submitted) {
    const cost = now - submitted
    if (cost > 34) {
      if (++slowFrames === 3 && renderer.shadowMap.enabled) {
        renderer.shadowMap.enabled = false
        renderer.setPixelRatio(0.7)
      }
      submitted = 0
      nextDraw = now + Math.min(cost, 250)
      return
    }
    slowFrames = 0
  }
  submitted = now
  peak.update(clock)
  if (mode === 'peak') haze.near = orbit.getDistance() + 2
  haze.far = haze.near + 11
  const replay = mode === 'run' || mode === 'result' || flight?.to === 'run'
  for (const t of tracks) {
    const selected = t === active
    const showingReplay = selected && replay
    const time = showingReplay ? elapsed : t.time
    const shown = showingReplay ? t.run : (t.feed ?? t.run)
    if (selected && player && currentRun) {
      const opacity = T.MathUtils.smoothstep(camera.position.y, 1.35, 2.1)
      drawLane(player, currentRun, currentRun.frames.t.at(-1)!, opacity)
      continue
    }
    // Fade the start arch before the chase camera crosses it. Restore it from above.
    if (selected && (replay || mode === 'follow' || flight?.to === 'follow') && view.value === 'Chase')
      t.gateOpacity = 1 - T.MathUtils.smoothstep(progress, 0.1, 0.23)
    else if (!flight) t.gateOpacity = 1
    const opacity = Math.max(t.gateOpacity, T.MathUtils.smoothstep(camera.position.y, 1.35, 2.1))
    drawLane(t, shown, time, opacity)
  }
  renderer.render(scene, camera)
  if (gl) fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
}
tick(last)
localRaces()
$('loading').hidden = true
$<HTMLButtonElement>('go').disabled = false
