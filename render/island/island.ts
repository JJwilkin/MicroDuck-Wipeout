import { freeCamera } from './free'
import { lane } from '../race'
import * as T from 'three/webgpu'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { appendFrame, bracket, clear, pose, trackingPoint } from '../renderer'
import { course } from '../course'
import { track } from '../track'
import { effects } from '../effects'
import { duckModel, loadDuck } from '../duck'
import { soundtrack } from '../sound'
import type { Replay, Frame } from '../types'
import world from '../../worlds/pool-party/world.json'
import winter from '../../worlds/snow-peak/world.json'
import { snowPeak, peakX, peakY, trails } from './peak'
import { floats, resort } from './resort'
import { layoutCourse, parseLayout, randomLayout, waiting } from './layouts'
export { runtimeUrl } from './runtime'

const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E
const canvas = $<HTMLCanvasElement>('ocean'),
  seek = $<HTMLInputElement>('seek'),
  view = $<HTMLSelectElement>('view')
const board = $<HTMLDialogElement>('board')
const picker = document.querySelector<HTMLDialogElement>('#picker')
const workspace = document.querySelector<HTMLDialogElement>('#workspace')
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const config = [
  ['turntable-ride', 'Spin Pier', -4.06, -1.87, 0.12],
  ['steps-trip', 'Coral Steps', -1.6, -1.7, -0.08],
  ['sweeper-splash', 'The Sweeper', 0.82, -1.88, 0.12],
  ['ball-knockoff', 'Pendulum Point', 3.56, -1.68, Math.PI / 2],
  ['clean-finish', 'Spring Run', 2.38, 0.02, Math.PI],
  ['pusher-splash', 'Paddle Alley', -2.74, 0, Math.PI - 0.08],
  ['gap-splash', 'Hilltop Leap', -3.85, 1.76, 0],
  ['ice-slide-finish', 'Glacier Slide', 0.08, 1.76, 0],
] as const
const paths = import.meta.glob<Replay>('../../astra/fixtures/*.replay.json', { import: 'default' })
const mobile = matchMedia('(pointer: coarse) and (max-width: 1024px)').matches
const renderer = new T.WebGPURenderer({ canvas, antialias: true, forceWebGL: location.search.includes('gl') })
const params = new URLSearchParams(location.search)
// Every visit gets a new layout of each level. `?layout=4821` opens that one and `?layout=classic`
// the original courses, which the recorded demos, the race challenge and practice links also use.
let layout =
  document.body.dataset.challenge || params.has('drive') || params.get('layout') === 'classic'
    ? undefined
    : (parseLayout(params.get('layout')) ?? randomLayout())
const loadTrails = () =>
  Promise.all(trails.map(([file]) => paths['../../astra/fixtures/' + file + '.replay.json']()))
const initialSnow =
  params.has('drive') && params.get('drive')
    ? trails.some(([id]) => id === params.get('drive'))
    : params.get('world') === 'snow-peak'
const [poolRuns, initialRuns, model] = await Promise.all([
  Promise.all(config.map(([file]) => paths['../../astra/fixtures/' + file + '.replay.json']())),
  initialSnow ? loadTrails() : undefined,
  duckModel(),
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
const makeDuck = await loadDuck(mobile || !!software, model)
// Only immutable fixtures cross into the reel, never a live lane or a visitor's upload.
export const islandMedia = {
  model,
  recordings: new Map(
    config.map(([file], i) => ['replays/highlights/' + file + '.replay.json', poolRuns[i]]),
  ),
}
renderer.setPixelRatio(software ? 0.5 : Math.min(devicePixelRatio, mobile ? 1.2 : 1.5))
renderer.shadowMap.enabled = !software
renderer.shadowMap.type = T.PCFShadowMap
renderer.toneMapping = T.NeutralToneMapping
renderer.toneMappingExposure = 1.08
// Clip foreground posts as the chase camera passes under a gate.
const scene = new T.Scene(),
  camera = new T.PerspectiveCamera(44, 1, 0.38, 100)
const root = new T.Group()
root.rotation.x = -Math.PI / 2
const haze = new T.Fog('#a9e4fc', 16, 54)
scene.background = haze.color
scene.fog = haze
const sun = new T.DirectionalLight('#fff3dd', world.lighting.sun)
sun.position.set(-4, 8, 4)
sun.castShadow = true
sun.shadow.mapSize.setScalar(mobile ? 1024 : 2048)
Object.assign(sun.shadow.camera, { left: -9, right: 9, bottom: -9, top: 9, near: 0.2, far: 25 })
sun.shadow.normalBias = 0.002
sun.shadow.bias = -0.00018
const fill = new T.HemisphereLight(0xfffcf8, 0xffe9ce, world.lighting.fill)
scene.add(root, sun, sun.target, fill)
const orbit = new OrbitControls(camera, canvas)
orbit.minPolarAngle = 0.08
orbit.maxPolarAngle = 1.39
orbit.minDistance = 2.25
let mapMaxDistance = 18
orbit.enablePan = false
orbit.zoomSpeed = 0.7
orbit.rotateSpeed = 0.48
const axis = new T.Vector3(0, 1, 0)
const audio = soundtrack(world)
const pilot = (r: Replay) =>
  ({ 'dodge-v1': 'Dodger v1', 'dodge-v2': 'Dodger v2', 'centerline-v0': 'Straight Line' })[
    r.ducks[0].label ?? ''
  ] ?? (r.course.world === 'snow-peak' ? 'Trail' : 'Pilot')
const number = (i: number) => String(i + 1).padStart(2, '0')
// Merge only immutable deck pieces. Moving supports keep the transforms driven by Replay.
function batch(group: T.Group) {
  for (const child of group.children) if (child instanceof T.Group && child.name === 'segment') batch(child)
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
// Skates add a blade holder and three wheels under each foot; the rest of the duck must match.
const stockBodies = (duck: Replay['ducks'][number]) =>
  JSON.stringify(duck.bodies.filter((name) => !/^skate_[lr](_w\d)?$/.test(name)))
const duckLook = (duck: Replay['ducks'][number]) => duck.color + ' ' + duck.bodies.length

function buildLane(run: Replay, i: number, title: string) {
  const snow = run.course.world === 'snow-peak'
  const [, , x, y, rotation, height = 0] = snow ? trails[i] : config[i]
  const pack = snow ? winter : world
  const group = new T.Group()
  group.position.set(x + (snow ? peakX : 0), y + (snow ? peakY : 0), height)
  group.rotation.z = rotation
  root.add(group)
  const built = course(group, run.course, pack, title)
  batch(group)
  const obstacles = run.obstacles.map((key) => built.bodies.get(key)!)
  const ducks = makeDuck(run.ducks[0])
  const runner = new T.Group()
  runner.add(...ducks)
  group.add(runner)
  return { group, obstacles, ducks, runner, look: duckLook(run.ducks[0]), built, fx: effects(group, pack) }
}

function drawLane(
  lane: ReturnType<typeof buildLane>,
  run: Replay,
  time: number,
  opacity: number,
  cameraX = 0,
) {
  const f = run.frames,
    at = bracket(f.t, time)
  pose(lane.obstacles, f.obstacles, at)
  lane.built.supports.forEach((fn) => fn())
  // Live and recorded ducks share a lane. Restore the right skin and skates in either direction.
  if (lane.look !== duckLook(run.ducks[0])) {
    clear(lane.runner)
    lane.ducks = makeDuck(run.ducks[0])
    lane.runner.add(...lane.ducks)
    lane.look = duckLook(run.ducks[0])
  }
  pose(lane.ducks, f.ducks[0], at)
  lane.built.animate?.(time, cameraX, 'island', opacity)
  lane.fx([run], time, 1, opacity)
}

type Entry = { run: Replay; label: string }
/** A world's lanes in the current layout. `before` keeps the pins and the runs people opened. */
function makeTracks(runs: Replay[], before?: { pin: HTMLButtonElement; entries: Entry[] }[]) {
  return runs.map((original, i) => {
    const [, name, , , rotation] = original.course.world === 'snow-peak' ? trails[i] : config[i]
    const entries: Entry[] =
      before?.[i].entries ??
      original.ducks.flatMap((d, j) => {
        if (d.ghost) return []
        const run = lane(original, j)
        return [{ run, label: pilot(run) }]
      })
    const { run: recorded, label } = entries[0]
    const laid = layout ? layoutCourse(recorded.course, layout, name) : recorded.course
    const run = laid === recorded.course ? recorded : waiting(recorded, laid)
    const line = track(laid)
    const laneView = buildLane(run, i, number(i) + ' · ' + name.toUpperCase())
    const { x, y, z } = laneView.group.position
    /** Map coordinates of the point `distance` metres along the course. */
    function point(distance: number) {
      const p = line.at(distance)
      return new T.Vector3(
        x + p.x * Math.cos(rotation) - p.y * Math.sin(rotation),
        y + p.x * Math.sin(rotation) + p.y * Math.cos(rotation),
        z,
      )
    }
    const pin = before?.[i].pin ?? document.createElement('button')
    pin.className = 'pin'
    pin.textContent = String(i + 1)
    pin.setAttribute('aria-label', 'Course ' + (i + 1) + ' · ' + name)
    pin.onclick = () => (i === index ? watch(i) : choose(i))

    const anchor = point(-0.16)
    const location = new T.Vector3(anchor.x, z + 0.54, -anchor.y)
    const offset = new T.Vector3(x, z, -y)
    const end = run.frames.t.at(-1)!
    return {
      entries,
      surface: laneView.group.children
        .flatMap((c) => (c.name === 'segment' ? c.children : c))
        .filter((c) => c instanceof T.Mesh && !(c instanceof T.InstancedMesh)),
      ...laneView,
      run,
      name,
      point,
      location,
      offset,
      rotation,
      line,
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
}
let poolTracks = makeTracks(poolRuns)
let snowRuns = initialRuns
let snowTracks = snowRuns && makeTracks(snowRuns)
export async function prepareTrails() {
  if (!snowTracks) {
    const loaded = await loadTrails()
    if (!snowTracks) {
      snowRuns = loaded
      snowTracks = makeTracks(loaded)
      snowTracks.forEach((t) => (t.group.visible = false))
    }
  }
}
let snow = false,
  tracks = poolTracks
const worldLabel = () => (snow ? 'World 02' : 'World 01')
const courseKey = ({
  version,
  world,
  deck,
  segments,
  water_z,
  finish_x,
  time_limit_s,
  seed,
}: Replay['course']) =>
  JSON.stringify([
    version,
    world ?? 'pool-party',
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

export type LiveDuck = {
  kind: 'trail' | 'straight' | 'dodger' | 'network'
  name: string
  color: string
  repo?: string
  manifest?: unknown
  weights?: ArrayBuffer
  level?: Float32Array[]
  runtime?: Blob
  motors?: Record<string, { slot: string; version: number; name: string; weights: string }>
}
export const trail: LiveDuck = { kind: 'trail', name: 'Trail', color: 'yellow' }
export let liveDuck = trail
export const liveEvents = new EventTarget()
let currentMotor = ''
let demo = false
let races: Worker | undefined
let raceId = 0
let startup: number | undefined
const covered = () => document.hidden || board.open || workspace?.open || picker?.open
function syncRaces() {
  // Let every lane send its first frame before pausing, so model validation can finish.
  if (startup !== undefined) return
  races?.postMessage(covered() || (mobile && mode === 'drive') ? 'pause' : 'resume')
}
document.addEventListener('visibilitychange', syncRaces)
for (const modal of [board, workspace, picker]) modal?.addEventListener('toggle', syncRaces)

const isOutcome = (e: { type: string }) => ['finish', 'splash', 'fall', 'timeout'].includes(e.type)
export function localRaces(model = liveDuck) {
  liveDuck = model
  currentMotor = ''
  clearTimeout(startup)
  const race = ++raceId
  demo = false
  for (const t of tracks) {
    t.feed = undefined
    t.time = t.heat = 0
  }
  $('world').textContent = worldLabel() + ' · Starting races'
  const worker = (races ??= new Worker(new URL('../../sim/web/island-worker.js', import.meta.url), {
    type: 'module',
  }))
  liveEvents.dispatchEvent(new Event('loading'))
  const fallback = (reason: string) => {
    if (worker !== races) return
    clearTimeout(startup)
    startup = undefined
    console.warn('Local races unavailable', reason)
    worker.terminate()
    races = undefined
    liveEvents.dispatchEvent(new CustomEvent('failed', { detail: reason }))
    demo = true
    for (const t of tracks) t.feed = undefined
    // The recorded demos ran on the original courses.
    if (layout) relay(undefined, false)
    $('world').textContent = worldLabel() + ' · Recorded demo'
    $('detail').textContent = 'Recorded demo · ' + active.label
  }
  worker.onerror = (e) => fallback(e.message)
  worker.onmessage = ({
    data,
  }: {
    data: { race: number; index: number; run?: Replay; frame?: Frame; error?: string }
  }) => {
    if (worker !== races) return
    if (data.error) return fallback(data.error)
    if (data.race !== race) return
    const { index: i, run, frame } = data,
      t = tracks[i]
    if (run) {
      const original = tracks[i].run
      if (
        courseKey(run.course) !== courseKey(original.course) ||
        stockBodies(run.ducks[0]) !== stockBodies(original.ducks[0]) ||
        JSON.stringify(run.obstacles) !== JSON.stringify(original.obstacles)
      )
        return fallback('Incompatible course ' + run.course.name)
      if (t === active && mode === 'follow' && !reduced.matches) {
        resetFocus.copy(orbit.target)
        resetBearing = turnedTo
        resetAt = performance.now()
      }
      t.feed = run
      t.heat++
      t.time = 0
      t.received = performance.now()
    } else if (frame && t.feed) {
      try {
        appendFrame(t.feed, frame)
        if (i === tracks.length - 1 && t.heat === 1 && t.feed.frames.t.length === 2) {
          clearTimeout(startup)
          startup = undefined
          syncRaces()
          liveEvents.dispatchEvent(new Event('ready'))
        }
        if (frame.events?.length) {
          const event = frame.events.find(isOutcome)
          if (event && event === t.feed.events.find(isOutcome))
            liveEvents.dispatchEvent(new CustomEvent('outcome', { detail: { course: t.name, event } }))
        }
      } catch (error) {
        return fallback(String(error))
      }
      t.received = performance.now()
    }
  }
  startup = window.setTimeout(() => fallback('The model took too long to start.'), 30000)
  worker.postMessage({
    lanes: tracks.map((t) => (t.run === t.entries[0].run ? t.run.course.name : t.run.course)),
    model,
    race,
  })
}
/** Floating bridges from each pool course's exit to the next start gate. */
function bridges() {
  const routes = poolTracks.slice(1).map((next, i) => {
    const { run, line, point } = poolTracks[i]
    const exit = run.course.finish_x + 0.39
    const via = [
      [],
      [],
      line.curved ? [] : [[2.96, -1.77]],
      line.curved ? [] : [[3.51, 0.04]],
      [],
      [
        [-4.85, 0.43],
        [-4.81, 1.65],
      ],
      [],
    ][i]
    return [
      point(exit),
      ...(line.curved ? [point(exit + 0.2)] : []),
      ...via.map(([x, y]) => new T.Vector3(x, y, 0)),
      next.point(-0.31),
    ]
  })
  return floats(routes)
}
let crossing = bridges()
root.add(crossing)
const water = resort(root, !software && !mobile)
const peak = snowPeak(root)
peak.mountain.position.set(peakX, peakY, 0)
// Keep the passenger in the stock duck's recorded start pose throughout the crossing.
const boarding = poolRuns[0]
const passenger = makeDuck(boarding.ducks[0])
pose(passenger, boarding.frames.ducks[0], bracket(boarding.frames.t, 0))
const rider = new T.Group()
rider.position.z = -boarding.course.deck.top_z
rider.rotation.z = Math.PI + 0.5
rider.add(...passenger)
peak.seat.add(rider)
const summit = new T.Vector3(peakX, 4.16, -peakY)
const origin = new T.Vector3()
const tint = new T.Color()
let hazeRange = 65
function atmosphere(approach: number, night: boolean) {
  hazeRange = T.MathUtils.lerp(65, 29, approach)
  haze.color.set(0xa9e4fc).lerp(tint.set(night ? 0x232f61 : winter.sky), approach)
  sun.color.set(0xfff3dd).lerp(tint.set(0x9aaaff), night ? approach : 0)
  sun.intensity = T.MathUtils.lerp(world.lighting.sun, night ? 1.35 : winter.lighting.sun, approach)
  fill.color.set(0xfffcf8).lerp(tint.set(0xb2a6ee), night ? approach : 0)
  fill.groundColor.set(0xffe9ce).lerp(tint.set(0x443366), night ? approach : 0)
  fill.intensity = T.MathUtils.lerp(world.lighting.fill, night ? 1.32 : winter.lighting.fill, approach)
  peak.lamps.visible = night && approach > 0
  peak.windows.emissive.set(0xff9118)
  peak.windows.emissiveIntensity = night ? 2 * approach : 0
}
function lighting(night: boolean) {
  $('day').setAttribute('aria-pressed', String(!night))
  $('night').setAttribute('aria-pressed', String(night))
  atmosphere(snow ? 1 : 0, night)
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
let layoutLink = ''
let resetAt = -Infinity
const resetFocus = new T.Vector3()
const free = matchMedia('(pointer: coarse)').matches
  ? undefined
  : freeCamera(camera, canvas, () => mode === 'free' && !document.querySelector('dialog[open]'))
$('roam').hidden = $('lock').hidden = !free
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
  view.value = 'Chase'
  if (mode === 'map') {
    rememberMap()
    // Start the selected duck at the gate without interrupting the other courses.
    if (!races) localRaces()
    else if (startup === undefined) races.postMessage({ restart: i })
  }
  const transfer = mode === 'follow' || mode === 'free'
  choose(i)
  tour = false
  fly('follow', transfer)
}
// Open on the selected lane without flying from the map or restarting its race.
export function followLive() {
  if (mode === 'follow') return
  if (mode === 'map') rememberMap()
  tour = false
  flight = undefined
  view.value = 'Chase'
  play(false)
  setMode('follow')
}
function toggleCamera() {
  if (!free) return
  if (mode === 'free') watch()
  else roam()
}
$('lock').onclick = $('roam').onclick = toggleCamera
$('nextDuck').onclick = () => watch(index + 1)
$('previousDuck').onclick = () => watch(index - 1)
const selected = [0, 0]
const mapEye = new T.Vector3(),
  mapCenter = new T.Vector3()
const focus = new T.Vector3(),
  destination = new T.Vector3(),
  shift = new T.Vector3()
function compactCard() {
  return document.body.dataset.challenge && canvas.clientHeight <= 600
}
function mapFocus() {
  if (snow) {
    const center = summit.clone()
    // Keep the courses on the near side above the course card.
    center.z += compactCard() ? 1.6 : 1.3
    return center
  }
  if (compactCard()) return new T.Vector3(0, -1, 0)
  // The site can reserve more room for the course card and dock on short screens.
  const height =
    Number(getComputedStyle(canvas).getPropertyValue('--pool-focus')) || (camera.aspect < 0.95 ? 3.85 : 2.56)
  return new T.Vector3(0, height, 0)
}
function overview() {
  const portrait = camera.aspect < 0.95
  const card = compactCard()
  const direction = snow
    ? new T.Vector3(-0.3, 1.38, 1)
    : new T.Vector3(portrait ? -0.32 : -0.07, card ? 0.73 : portrait ? 0.31 : 0.205, 1)
  const distance = snow
    ? Math.max(24.3, 28.4 / camera.aspect) * (card ? 1.22 : 1)
    : Math.max(12.4, 14 / camera.aspect)
  mapMaxDistance = Math.max(24, distance * 1.5)
  orbit.maxDistance = mapMaxDistance
  mapCenter.copy(mapFocus())
  destination.copy(mapCenter)
  mapEye.copy(direction.normalize().multiplyScalar(distance)).add(mapCenter)
}
function reset() {
  overview()
  camera.position.copy(mapEye)
  orbit.target.copy(mapCenter)
  orbit.update()
}
function resize() {
  const w = canvas.clientWidth,
    h = canvas.clientHeight
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  if (mode === 'map') reset()
  if (mode === 'flight' && flight?.travel) overview()
}
new ResizeObserver(resize).observe(canvas)
resize()
const projected = new T.Vector3()
function pins() {
  const w = canvas.clientWidth,
    h = canvas.clientHeight
  for (const t of tracks) {
    projected.copy(t.location).project(camera)
    const x = (projected.x * 0.5 + 0.5) * w,
      y = (0.5 - projected.y * 0.5) * h
    t.pin.hidden = projected.z > 1 || projected.z < -1
    t.pin.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px) translate(-50%,-100%)'
  }
}
function choose(i: number) {
  index = (i + tracks.length) % tracks.length
  active = tracks[index]
  const r = active.run
  const count = r.course.segments.filter((s) => s.type !== 'flat' && s.type !== 'bend').length
  const turns = r.course.segments.filter((s) => s.type === 'bend').length
  $('name').textContent = active.name
  $('number').textContent = 'Course ' + number(index) + ' / ' + number(tracks.length - 1)
  $('detail').textContent =
    count +
    (count === 1 ? ' obstacle' : ' obstacles') +
    (turns ? ' · ' + turns + (turns === 1 ? ' turn' : ' turns') : '') +
    ' · ' +
    Math.round(r.course.time_limit_s * 10) / 10 +
    ' s limit'
  $('current').textContent = number(index) + ' · ' + active.name
  $('pilot').textContent = 'Replay · ' + active.label
  $('watching').textContent = number(index) + ' · ' + active.name
  seek.max = String(active.end)
  tracks.forEach((t, j) => t.pin.setAttribute('aria-current', String(index === j)))
  params.set('course', String(index + 1))
  history.replaceState(null, '', '?' + params + location.hash)
  describeLayout()
  if (mode === 'map') {
    const target = active.point(r.course.finish_x / 2)
    const center = mapFocus()
    destination
      .set(target.x, target.z, -target.y)
      .lerp(center, T.MathUtils.smoothstep(orbit.getDistance(), 3, snow ? 16 : 10))
  }
}
// Gameplay is hosted by the site. Only the read-only Replay crosses into this scene.
export let gates: { id: string; name: string }[] = []
/** The CourseSpec at each gate. */
export let layouts: Replay['course'][] = []
export const selectedGate = () => index
let driver: (() => Replay) | undefined
let player: ReturnType<typeof buildLane> | undefined
let currentRun: Replay | undefined
let ghost: { replay: Replay; bodies: T.Object3D[] } | undefined
function removePlayer() {
  if (!player) return
  root.remove(player.group)
  clear(player.group)
  active.group.visible = true
  player = undefined
  ghost = undefined
  currentRun = undefined
}
function changeLane(run: Replay) {
  removePlayer()
  if ((run.course.world === 'snow-peak') !== snow) {
    activate(!snow, 0)
    overview()
  }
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
export function drive(read: () => Replay, rival?: Replay) {
  if (mode === 'map') rememberMap()
  tour = false
  driver = read
  const run = read()
  if (rival && courseKey(run.course) !== courseKey(rival.course)) throw Error('Ghost course mismatch')
  changeLane(run)
  if (rival) {
    const bodies = makeDuck({ ...rival.ducks[0], color: 'purple', ghost: true })
    player!.group.add(...bodies)
    ghost = { replay: rival, bodies }
  }
}
export function leaveCourse() {
  driver = undefined
  params.delete('drive')
  choose(index)
  home()
}
function setMode(next: string) {
  free?.release()
  mode = document.body.dataset.mode = next
  syncRaces()
  if (next === 'map') removePlayer()
  const panel = document.getElementById('driver')
  if (panel) panel.hidden = next !== 'drive'
  $('lock').textContent = mode === 'free' ? 'Follow duck' : 'Free camera'
  camera.near = mode === 'free' ? 0.018 : 0.38
  camera.updateProjectionMatrix()
  const watching = mode === 'follow'
  orbit.enabled = mode === 'map' || watching
  orbit.minDistance = watching ? 0.78 : snow ? 3.5 : 2.25
  orbit.maxDistance = watching ? 2.4 : mapMaxDistance
  orbit.maxPolarAngle = watching || snow ? 1.46 : 1.39
  orbit.rotateSpeed = watching ? 0.85 : 0.48
  if (watching) {
    follow()
    resetAt = -Infinity
    turnedTo = bearing
    camera.position.copy(eye)
    orbit.target.copy(look)
    orbit.update()
  }
  $('skipTrip').hidden = !flight?.travel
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
// Which way the course runs where the followed duck is, and the bearing the camera has turned to.
let bearing = 0,
  turnedTo = 0,
  resetBearing = 0
function follow() {
  const spectator = mode === 'follow' || flight?.to === 'follow'
  const chase = currentRun ?? (spectator ? (active.feed ?? active.run) : undefined)
  if (chase) {
    // A trailing window smooths the camera only. The latest sample drives every mesh.
    const time = currentRun ? chase.frames.t.at(-1)! : active.time
    const local = trackingPoint(chase, time - 0.32, 0)
    const phone = camera.aspect < 0.9
    const rise = local.y - chase.course.deck.top_z - 0.12
    // Aim along the course where the duck is, even when the duck sways or turns.
    const line = track(chase.course),
      centre = line.at(local.along),
      behind = line.at(local.along - 0.92)
    // Look from the stretch the duck has just walked, so a tight bend can't swing the camera
    // out past the edge of the deck.
    bearing = line.curved ? Math.atan2(centre.y - behind.y, centre.x - behind.x) : local.heading
    // Turn the short way, whole circles included: a course can wind past 180 degrees.
    bearing += 2 * Math.PI * Math.round((turnedTo - bearing) / (2 * Math.PI))
    const middle = -local.side * 0.65
    eye.set(phone ? -1.16 : -0.92, rise + (phone ? 0.75 : 0.57), middle)
    if (spectator) look.set(0.075, rise + 0.17, -local.side)
    else look.set(phone ? 0.19 : 0.36, rise + (phone ? 0.12 : 0.165), middle)
    for (const p of [eye, look]) {
      p.applyAxisAngle(axis, bearing)
      p.x += centre.x
      p.z -= centre.y
    }
    for (const p of [eye, look]) p.applyAxisAngle(axis, active.rotation).add(active.offset)
    return
  }
  const local = trackingPoint(active.run, elapsed, 0)
  progress = local.x
  const side = snow ? trails[index][6] : 1
  const offset =
    view.value === 'Side'
      ? [-0.15, 0.39, 0.91 * side]
      : view.value === 'Aerial'
        ? [-0.45, 1.48, 0.04]
        : [-0.79, 0.255, 0.16 * side]
  eye.set(offset[0], offset[1], offset[2]).add(local)
  look.copy(local)
  if (view.value === 'Chase') {
    look.x += 0.15
    look.y += 0.054
  }
  for (const p of [eye, look]) p.applyAxisAngle(axis, active.rotation).add(active.offset)
}
type Destination = 'map' | 'follow' | 'run' | 'drive'
let flight:
  | {
      from: T.Vector3
      target: T.Vector3
      start: number
      duration: number
      to: Destination
      travel?: 'day' | 'night'
      lift: number
    }
  | undefined
function fly(to: Destination, transfer = false, travel?: 'day' | 'night') {
  const target = orbit.enabled ? orbit.target.clone() : focus.clone()
  const from = camera.position.clone().sub(target)
  // Crossing from Summit Run back to Base Camp clears both ridgelines.
  let lift = transfer ? 2.2 : 0.46
  if (snow) lift = transfer ? Math.max(3.6, target.distanceTo(active.offset) * 0.65) : 7
  flight = {
    from,
    target,
    start: performance.now(),
    travel,
    duration: reduced.matches
      ? 0
      : travel
        ? 4600
        : to === 'follow'
          ? 650
          : to === 'drive'
            ? 1350
            : transfer
              ? 2300
              : 1600,
    to,
    lift,
  }
  setMode('flight')
  play(false)
}
function move(now: number) {
  if (!flight) return
  const { from, target, start, duration, to, lift } = flight
  const back = to === 'map'
  const u = duration ? T.MathUtils.clamp((now - start) / duration, 0, 1) : 1
  const k = u * u * u * (10 + u * (-15 + u * 6))
  if (!back) follow()
  focus.lerpVectors(target, back ? mapCenter : look, k)
  const a = new T.Spherical().setFromVector3(from)
  const b = new T.Spherical().setFromVector3((back ? mapEye : eye).clone().sub(back ? mapCenter : look))
  const yaw = (angle: number) => T.MathUtils.euclideanModulo(angle + Math.PI, 2 * Math.PI) - Math.PI
  let radius = T.MathUtils.lerp(a.radius, b.radius, k)
  let pitch = T.MathUtils.lerp(a.phi, b.phi, k)
  let heading = a.theta + yaw(b.theta - a.theta) * k
  if (flight.travel) {
    // Follow the actual cabin. Ease in and out in log distance so the last metre
    // of the zoom is as gentle as the first, with time to see the passenger.
    const progress = T.MathUtils.smoothstep(u, 0, 1)
    const approach = snow ? progress : 1 - progress
    peak.ride(approach)
    atmosphere(approach, flight.travel === 'night')
    const close = T.MathUtils.smootherstep(Math.min(u, 1 - u), 0, 0.46)
    peak.seat.getWorldPosition(look)
    look.y += 0.245
    const distance = Math.max(1.47, 1.06 / camera.aspect)
    const zoom = (distance / radius) ** close
    // Scale the remaining offset with the zoom to keep the car in frame.
    focus.lerp(look, 1 - (1 - close) * zoom)
    radius *= zoom
    pitch = T.MathUtils.lerp(pitch, 1.46, close)
    const end = u < 0.5 ? a : b
    heading = end.theta + (yaw(0.94 - end.theta) + 0.66 * (approach - 0.5)) * close
    sun.target.position.copy(summit).multiplyScalar(approach)
    sun.position.set(-4, 8, 4).add(sun.target.position)
    peak.detail.visible = approach > 0.18
    poolTracks.forEach((t) => (t.group.visible = approach < 0.85))
    snowTracks?.forEach((t) => (t.group.visible = approach > 0.18))
  }
  camera.position.setFromSphericalCoords(radius, pitch, heading).add(focus)
  if (!flight.travel) camera.position.y += lift * Math.sin(k * Math.PI)
  camera.lookAt(focus)
  if (u === 1) {
    flight = undefined
    if (back) {
      orbit.target.copy(mapCenter)
      destination.copy(mapCenter)
      setMode(to)
      orbit.update()
    } else {
      setMode(to)
      play(to === 'run')
    }
  }
}
function start(i = index) {
  if (layout) relay(undefined)
  const transfer = mode !== 'map'
  if (!transfer) rememberMap()
  choose(i)
  elapsed = 0
  audio.load(active.run)
  fly('run', transfer)
}
function activate(toSnow: boolean, course: number) {
  snow = toSnow
  tracks = snow ? snowTracks! : poolTracks
  if (snow) params.set('world', 'snow-peak')
  else params.delete('world')
  peak.ride(snow ? 1 : 0)
  peak.detail.visible = snow
  sun.target.position.copy(snow ? summit : origin)
  sun.position.set(-4, 8, 4).add(sun.target.position)
  const title = snow ? 'Snow Peak' : 'Pool Party Island'
  document.body.dataset.world = snow ? 'snow-peak' : 'pool-party'
  document.title = title + ' · MicroDuck Wipeout'
  $('islandHome').setAttribute('aria-label', 'Reset ' + title + ' view')
  canvas.setAttribute('aria-label', title + '. Drag to orbit or use arrow keys to select a track.')
  $('worldName').textContent = title
  $('otherWorld').textContent = snow ? 'World 01' : 'World 02'
  $('otherName').textContent = snow ? 'Pool Party' : 'Snow Peak'
  $('fileNotice').textContent = ''
  lighting(false)
  showTracks(tracks[course] ? course : 0)
  localRaces()
}
/** Puts this world's lanes, pins, bridges and lamps on screen. */
function showTracks(course: number) {
  if (snow) peak.dress(tracks.map((t) => t.run.course))
  poolTracks.forEach((t) => (t.group.visible = !snow))
  snowTracks?.forEach((t) => (t.group.visible = snow))
  gates = tracks.map((t) => ({ id: t.run.course.name, name: t.name }))
  layouts = tracks.map((t) => t.run.course)
  $('pins').replaceChildren(...tracks.map((t) => t.pin))
  choose(course)
  renderBoard()
}
/** Rebuilds both worlds in another layout, or in the original courses. */
function relay(next: number | undefined, race = true) {
  layout = next
  for (const { group } of [...poolTracks, ...(snowTracks ?? [])]) {
    root.remove(group)
    clear(group)
  }
  poolTracks = makeTracks(poolRuns, poolTracks)
  if (snowRuns) snowTracks = makeTracks(snowRuns, snowTracks)
  root.remove(crossing)
  clear(crossing)
  crossing = bridges()
  root.add(crossing)
  tracks = snow ? snowTracks! : poolTracks
  showTracks(index)
  if (race) localRaces()
}
/** Changes the layout and forgets the one a link opened, so the next visit gets a new one. */
export function setLayout(next?: number) {
  params.delete('layout')
  if (next !== layout) relay(next)
}
function describeLayout() {
  const name = layout ? 'Layout ' + layout : 'Original layout'
  $('layoutName').textContent = name
  $('number').textContent += ' · ' + name
  const share = new URLSearchParams({
    layout: layout ? String(layout) : 'classic',
    course: String(index + 1),
  })
  if (snow) share.set('world', 'snow-peak')
  layoutLink = location.origin + location.pathname + '?' + share
  // The Playground opens a course from its address (site/playground.ts).
  const { title, seed, segments } = active.run.course
  const bytes = new TextEncoder().encode(JSON.stringify({ title: title ?? active.name, seed, segments }))
  const course = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
  $<HTMLAnchorElement>('remixLayout').href = '../playground.html#course=' + encodeURIComponent(course)
  $('originalLayout').hidden = !layout
}
$('shuffle').onclick = () => setLayout(randomLayout())
$('newLayout').onclick = () => {
  $('layoutMenu').hidePopover()
  setLayout(randomLayout())
}
$('originalLayout').onclick = () => {
  $('layoutMenu').hidePopover()
  setLayout()
  params.set('layout', 'classic')
  choose(index)
}
$('copyLayout').onclick = async () => {
  const button = $('copyLayout'),
    label = button.textContent
  try {
    await navigator.clipboard.writeText(layoutLink)
    button.textContent = 'Link copied'
    setTimeout(() => (button.textContent = label), 1700)
  } catch {
    window.prompt('Copy this link', layoutLink)
  }
}
async function travel() {
  if (mode !== 'map' || board.open || travelButton.disabled) return
  travelButton.disabled = true
  selected[Number(snow)] = index
  try {
    if (!snowTracks) {
      $('otherName').textContent = 'Loading…'
      await prepareTrails()
    }
    if (mode !== 'map' || board.open) return
    const departure = peak.lamps.visible ? 'night' : 'day'
    activate(!snow, selected[Number(!snow)])
    overview()
    fly('map', false, departure)
  } catch (error) {
    console.error(error)
    $('detail').textContent = 'Could not load Snow Peak. Try again.'
  } finally {
    travelButton.disabled = false
    $('otherName').textContent = snow ? 'Pool Party' : 'Snow Peak'
  }
}
function home() {
  tour = false
  if (flight?.travel) return $('skipTrip').click()
  fly('map')
}
$('skipTrip').onclick = () => {
  if (flight?.travel) flight.duration = 0
}
let finishedAt = 0
function finish(now: number) {
  setMode('result')
  play(false)
  active.pin.classList.add('visited')
  const r = active.run.results![0]
  $('resultName').textContent = active.name + ' · ' + active.label
  $('verdict').textContent = r.finished
    ? 'Finish!'
    : r.outcome === 'splashed'
      ? snow
        ? 'Drop!'
        : 'Splash!'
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
  $('continue').textContent =
    index === tracks.length - 1 ? (snow ? 'Mountain map' : 'Island map') : 'Next course →'
  finishedAt = now
}
function next() {
  if (index === tracks.length - 1) home()
  else start(index + 1)
}
export function openBoard() {
  if (mode === 'flight') return
  play(false)
  free?.release()
  tour = false
  $('count').textContent =
    tracks.filter((t) => t.pin.classList.contains('visited')).length + ' of ' + tracks.length + ' runs viewed'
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
        r.finished
          ? r.finish_time_s + ' s'
          : snow && r.outcome === 'splashed'
            ? 'drop'
            : String(r.outcome).replaceAll('_', ' '),
        r.points + ' pts',
      ]) {
        const el = document.createElement(text.endsWith('pts') ? 'b' : 'span')
        el.textContent = text
        row.append(el)
      }
      row.setAttribute('aria-label', [t.name, label, r.outcome, r.points + ' points'].join(', '))
      row.onclick = () => {
        if (layout) relay(undefined)
        const lane = tracks[i]
        if (lane.run !== run) {
          lane.run = run
          lane.label = label
          lane.end = run.frames.t.at(-1)!
        }
        board.close()
        start(i)
      }
      $('table').append(row)
    }),
  )
}
const runFile = $<HTMLInputElement>('runFile')
$('openRun').onclick = () => runFile.click()
runFile.onchange = async () => {
  const file = runFile.files?.[0]
  if (!file) return
  try {
    if (file.size > 16 * 1024 * 1024) throw Error('Choose a replay under 16 MB.')
    const run: Replay = JSON.parse(await file.text())
    const i = tracks.findIndex((t) => t.entries[0].run.course.name === run.course.name)
    if (i < 0)
      throw Error(
        snow
          ? 'This course is outside the eight mountain tracks.'
          : 'This course is outside the eight island tracks.',
      )
    const original = tracks[i].entries[0].run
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
      stockBodies(run.ducks[0]) !== stockBodies(original.ducks[0]) ||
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
const travelButton = $<HTMLButtonElement>('visitPeak')
travelButton.onclick = travel
travelButton.disabled = false
document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return
  if (player) {
    if (e.key === 'Escape' && mode === 'drive') leaveCourse()
    return
  }
  if (board.open || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
  if (e.code === 'KeyF' && !e.repeat && !e.metaKey && !e.ctrlKey && ['map', 'free', 'follow'].includes(mode))
    return toggleCamera()
  if (e.key === 'Escape' && flight?.travel) return $('skipTrip').click()
  if (e.key === 'Escape' && mode === 'map' && snow) return void travel()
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
  const i = tracks.findIndex((t) => ray.intersectObjects(t.surface, false).length > 0)
  if (i < 0 && mode === 'map' && !snow && ray.intersectObject(peak.mountain).length) return void travel()
  if (i >= 0) mode === 'free' ? watch(i) : choose(i)
})
const featured = poolRuns.findIndex((r) => r.course.name === document.body.dataset.challenge)
// choose() writes the current course to the URL. Only follow on explicit race links.
const courseLink = params.get('course')
activate(initialSnow, courseLink ? Number(courseLink) - 1 : featured)
reset()
if (picker && (courseLink || featured >= 0) && !params.has('drive') && !params.has('map') && !location.hash)
  followLive()
audio.load(active.run)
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
  if (covered()) {
    submitted = nextDraw = slowFrames = 0
    return
  }
  const dt = Math.min(0.1, interval / 1000)
  if (!reduced.matches || mode !== 'map') clock += dt
  water.value = clock
  for (const [i, t] of tracks.entries()) {
    if (t.feed) {
      const latest = t.feed.frames.t.at(-1)!
      t.time = Math.max(0, Math.min(latest - 0.04, Math.max(latest - 0.12, t.time + dt)))
    } else if (demo) t.time = (clock + i * 0.91) % t.end
    else if (mode === 'follow' && t === active) t.time = clock % t.end
  }
  if (tracks.every((t) => t.feed)) {
    const title = tracks.every((t) => now - t.received < 1500)
      ? worldLabel() + ' · Live local races'
      : worldLabel() + ' · Waiting for frames'
    if ($('world').textContent !== title) $('world').textContent = title
  }
  const liveFrames = mode === 'follow' || mode === 'free' ? active.feed?.frames : undefined
  const motor = liveFrames?.skill?.[0][bracket(liveFrames.t, active.time).lo] ?? ''
  if (motor !== currentMotor) {
    currentMotor = motor
    liveEvents.dispatchEvent(new CustomEvent('motor', { detail: motor }))
  }
  if (mode === 'follow' || mode === 'free') {
    const event = active.feed?.events.find((e) => e.t <= active.time && isOutcome(e))
    const label = event
      ? (
          { finish: 'Finish', fall: 'Fall', splash: snow ? 'Drop' : 'Splash', timeout: 'Time up' } as Record<
            string,
            string
          >
        )[event.type]
      : 'Heat ' + active.heat
    const title = active.feed
      ? now - active.received < 1500
        ? 'Live · ' + label + ' · ' + (event?.t ?? active.time).toFixed(1) + ' s'
        : 'Waiting for frames'
      : demo
        ? 'Recorded demo'
        : 'Replay · Loading live race'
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
  } else if (mode === 'follow') {
    follow()
    // Translate the entire orbit, preserving the viewer's angle and zoom across heats.
    const k = T.MathUtils.smoothstep(now - resetAt, 0, 880)
    focus.lerpVectors(resetFocus, look, k)
    focus.y += Math.sin(k * Math.PI) * 0.18
    camera.position.add(shift.subVectors(focus, orbit.target))
    orbit.target.copy(focus)
    // Turn with the course, so the viewer's angle to the deck stays the same through a bend.
    const facing = T.MathUtils.lerp(resetBearing, bearing, k)
    camera.position
      .sub(focus)
      .applyAxisAngle(axis, facing - turnedTo)
      .add(focus)
    camera.lookAt(focus)
    turnedTo = facing
  } else if (mode === 'free') {
    free?.update(dt, snow ? summit : origin)
    camera.getWorldDirection(focus).add(camera.position)
  } else {
    if (playing) elapsed = Math.min(active.end, elapsed + dt)
    if (mode !== 'flight') {
      follow()
      focus.copy(look)
      camera.position.copy(eye)
      camera.lookAt(focus)
    }
    if (mode === 'run' && elapsed >= active.end) finish(now)
    if (mode === 'result' && tour && now - finishedAt > 2200) next()
    if (mode === 'run' || mode === 'result') {
      seek.value = String(elapsed)
      $('timer').textContent = elapsed.toFixed(2) + ' s'
    }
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
      // A phone with hardware acceleration already waited for the GPU fence.
      if (!mobile || software) {
        submitted = 0
        nextDraw = now + Math.min(cost, 250)
        return
      }
    } else slowFrames = 0
  }
  submitted = now
  peak.update(clock)
  haze.near = Math.max(13, camera.position.distanceTo(flight ? focus : snow ? summit : origin) + 3)
  haze.far = haze.near + hazeRange
  peak.nearCable.visible = !(
    snow &&
    active.run.course.name === 'peak-ridge-walk' &&
    view.value === 'Side' &&
    mode !== 'map' &&
    mode !== 'free'
  )
  const replay = mode === 'run' || mode === 'result' || flight?.to === 'run'
  for (const t of tracks) {
    const selected = t === active
    const showingReplay = selected && replay
    const time = showingReplay ? elapsed : t.time
    const shown = showingReplay ? t.run : (t.feed ?? t.run)
    if (selected && player && currentRun) {
      const opacity = T.MathUtils.smoothstep(camera.position.y - t.offset.y, 1.35, 2.1)
      const time = currentRun.frames.t.at(-1)!
      drawLane(player, currentRun, time, opacity)
      if (ghost) {
        const frames = ghost.replay.frames
        pose(ghost.bodies, frames.ducks[0], bracket(frames.t, time))
      }
      continue
    }
    // Fade the start arch before the chase camera crosses it. Restore it from above.
    if (selected && (mode === 'follow' || flight?.to === 'follow')) t.gateOpacity = 0
    else if (selected && replay && view.value === 'Chase')
      t.gateOpacity = 1 - T.MathUtils.smoothstep(progress, 0.1, 0.23)
    else if (!flight) t.gateOpacity = 1
    const opacity = Math.max(t.gateOpacity, T.MathUtils.smoothstep(camera.position.y - t.offset.y, 1.35, 2.1))
    let cameraX = 0
    if (selected && mode === 'follow') {
      // How far along the course the camera is, measured from the finish arch it may pass.
      const arch = t.line.finish
      projected.copy(camera.position).sub(t.offset).applyAxisAngle(axis, -t.rotation)
      cameraX =
        t.run.course.finish_x +
        (projected.x - arch.x) * Math.cos(arch.heading) +
        (-projected.z - arch.y) * Math.sin(arch.heading)
    }
    drawLane(t, shown, time, opacity, cameraX)
  }
  renderer.render(scene, camera)
  if (gl) fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
}
tick(last)
$('loading').hidden = true
$<HTMLButtonElement>('go').disabled = false
