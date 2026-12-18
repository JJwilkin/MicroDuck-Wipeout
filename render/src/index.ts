// The renderer: draws a CourseSpec and one or more Replays in a world. It is a pure function
// of replay + world + camera + time. It never simulates: poses come from recorded frames,
// interpolated between neighbours, and scores come from Replay.results.

import * as THREE from 'three/webgpu'
import { CAMERA_NAMES, FocusTrack, attachOrbitControls, placeCamera, toWorld, type CameraName, type OrbitState } from './cameras'
import type { CourseSpec, LiveFrame, Replay, ReplayEvent, ReplayEventType } from './contracts'
import { buildCourse, setOverlay, type CourseView } from './course/build'
import { Duck } from './duck/duck'
import { loadDuckModel, type DuckModel } from './duck/model'
import { Effects } from './effects'
import { sampleAt } from './timeline'
import { MaterialLibrary } from './world/materials'
import { ModelLibrary } from './world/models'
import { buildSet, type SetView } from './world/set'
import { buildSky, sunDirection, type SkyView } from './world/sky'
import type { WorldPack } from './world/types'
import { MAX_RIPPLES, RIPPLE_LIFE, buildWater, type Ripple, type WaterView } from './world/water'

export type { CameraName } from './cameras'
export type { CourseSpec, LiveFrame, Replay, ReplayEvent } from './contracts'
export type { WorldPack } from './world/types'
export { CAMERA_NAMES }

export type Quality = 'high' | 'low'

export interface RendererOptions {
  /** URL of a world pack folder (the one holding world.json). */
  world: string
  /** URL of the Microduck model. Defaults to the copy served beside the page. */
  duckModel?: string
  quality?: Quality
  /** "webgl2" skips WebGPU even where it is available. Defaults to WebGPU with a WebGL2 fallback. */
  backend?: 'auto' | 'webgl2'
  /** Cap on device pixel ratio. Defaults to 2 on high and 1 on low. */
  maxPixelRatio?: number
}

export interface RendererEvents {
  /** Every replay event, re-emitted as playback passes it. */
  event: ReplayEvent
  time: number
  end: undefined
  loaded: { duration: number; course: CourseSpec }
}
export type RendererEventName = keyof RendererEvents | ReplayEventType

export interface DuckRenderer {
  /** Loads replays that share one course. Ducks from every replay are drawn together. */
  load(replays: Replay[]): Promise<void>
  play(): void
  pause(): void
  seek(t: number): void
  setSpeed(x: number): void
  setCamera(name: CameraName): void
  /** Appends a frame during live play. Call `load` first with a replay that has no frames yet. */
  pushFrame(frame: LiveFrame): void
  /** Resolves right after the next frame is drawn. Headless capture awaits this after `seek`. */
  frame(): Promise<void>
  setOverlay(visible: boolean): void
  on<K extends RendererEventName>(name: K, handler: (payload: K extends keyof RendererEvents ? RendererEvents[K] : ReplayEvent) => void): () => void
  readonly time: number
  readonly duration: number
  readonly playing: boolean
  /** "webgpu" or "webgl2", known once `load` has resolved. */
  readonly backend: string
  /** Drawn objects, for tests and tools. */
  readonly scene: THREE.Scene
  readonly camera: THREE.PerspectiveCamera
  duckBody(replay: number, duck: number, body: number): THREE.Object3D
  dispose(): void
}

interface Loaded {
  replays: Replay[]
  course: CourseSpec
  courseView: CourseView
  ducks: { replay: number; index: number; view: Duck }[]
  water: WaterView
  set: SetView
  effects: Effects
  track: FocusTrack
  duration: number
  root: THREE.Group
  cursors: number[]
}

const OBSTACLE_RIPPLE_PERIOD = 0.4

export function createRenderer(canvas: HTMLCanvasElement, options: RendererOptions): DuckRenderer {
  const quality: Quality = options.quality ?? 'high'
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, forceWebGL: options.backend === 'webgl2' })
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.02, 120)
  const baseUrl = options.world.endsWith('/') ? options.world : `${options.world}/`
  const handlers = new Map<string, Set<(payload: never) => void>>()
  const orbit: OrbitState = { azimuth: -2.2, elevation: 0.45, distance: 1.1 }

  let world: WorldPack | undefined
  let materials: MaterialLibrary | undefined
  let models: ModelLibrary | undefined
  let duckModel: DuckModel | undefined
  let sky: SkyView | undefined
  let loaded: Loaded | undefined
  let ready: Promise<void> | undefined
  let time = 0
  let speed = 1
  let playing = false
  let live = false
  let cameraName: CameraName = 'chase'
  let lastTick: number | undefined
  let looping = false
  let dirty = true
  let drawn: (() => void)[] = []
  let eventCursor = 0
  let disposed = false

  const emit = (name: string, payload: unknown): void => {
    for (const handler of handlers.get(name) ?? []) (handler as (p: unknown) => void)(payload)
  }

  const prepare = (): Promise<void> => {
    ready ??= (async () => {
      const [pack] = await Promise.all([
        fetch(`${baseUrl}world.json`).then((response) => {
          if (!response.ok) throw new Error(`world pack not found at ${baseUrl}world.json (${response.status})`)
          return response.json() as Promise<WorldPack>
        }),
        renderer.init(),
      ])
      world = pack
      renderer.toneMapping = THREE.NeutralToneMapping
      renderer.toneMappingExposure = pack.exposure ?? 1
      renderer.shadowMap.enabled = true
      renderer.shadowMap.type = THREE.PCFShadowMap
      materials = new MaterialLibrary(pack, baseUrl)
      models = new ModelLibrary(pack, baseUrl, materials)
      const [model] = await Promise.all([loadDuckModel(options.duckModel ?? `${import.meta.env.BASE_URL}microduck.glb`), models.load()])
      duckModel = model
      sky = buildSky(renderer, scene, pack.sky)
      const mapSize = quality === 'high' ? 4096 : 2048
      sky.light.shadow.mapSize.set(mapSize, mapSize)
      sky.light.shadow.bias = -0.0002
      sky.light.shadow.normalBias = 0.0015
      sky.light.shadow.radius = 3
    })()
    return ready
  }

  const resize = (): void => {
    const width = canvas.clientWidth || canvas.width
    const height = canvas.clientHeight || canvas.height
    const ratio = Math.min(window.devicePixelRatio || 1, options.maxPixelRatio ?? (quality === 'high' ? 2 : 1))
    renderer.setPixelRatio(ratio)
    renderer.setSize(width, height, false)
    camera.aspect = width / Math.max(height, 1)
    camera.updateProjectionMatrix()
  }

  /** Rings where recorded obstacle bodies cross open water, on a fixed clock so a seek repeats them. */
  const obstacleRipples = (state: Loaded, t: number, out: Ripple[]): void => {
    const replay = state.replays[0]
    const times = replay.frames.t
    if (times.length < 2) return
    const half = state.course.deck.half_width
    const latest = Math.floor(t / OBSTACLE_RIPPLE_PERIOD)
    for (let step = latest; step > latest - 4 && step >= 0; step--) {
      const t0 = step * OBSTACLE_RIPPLE_PERIOD
      if (t - t0 > RIPPLE_LIFE || t0 > times[times.length - 1]) continue
      const { i } = sampleAt(times, t0)
      const row = replay.frames.obstacles[i]
      const before = replay.frames.obstacles[Math.max(i - 1, 0)]
      replay.obstacles.forEach((name, n) => {
        const body = state.courseView.obstacles.get(name)?.body
        if (!body || body.kind === 'turntable' || out.length >= MAX_RIPPLES) return
        let x = row[n * 7]
        let y = row[n * 7 + 1]
        let moved = Math.hypot(x - before[n * 7], y - before[n * 7 + 1]) * replay.hz
        if (body.kind === 'sweeper') {
          // The low arm's tip sweeps out over the water on both sides of the deck.
          const w = row[n * 7 + 3]
          const z = row[n * 7 + 6]
          const yaw = 2 * Math.atan2(z, w)
          x -= Math.cos(yaw) * 0.25
          y -= Math.sin(yaw) * 0.25
          moved = 0.25 * Math.abs(state.course.segments[body.segment].size ?? 0)
        }
        if (Math.abs(y) < half + 0.02 || moved < 0.02) return
        out.push({ x, y, t0, strength: THREE.MathUtils.clamp(moved * 0.5, 0.08, 0.45) })
      })
    }
  }

  const ripples: Ripple[] = []
  const focus = new THREE.Vector3()

  const draw = (): void => {
    const state = loaded
    if (!state || !sky || !world) return
    state.replays.forEach((replay, r) => {
      const times = replay.frames.t
      if (times.length === 0) return
      const sample = sampleAt(times, time, state.cursors[r])
      state.cursors[r] = sample.i
      const next = sample.a > 0 ? sample.i + 1 : -1
      for (const duck of state.ducks) {
        if (duck.replay !== r) continue
        const rows = replay.frames.ducks[duck.index]
        duck.view.pose(rows[sample.i], next >= 0 ? rows[next] : undefined, sample.a)
      }
      if (r === 0) {
        state.courseView.pose(replay.obstacles, replay.frames.obstacles[sample.i], next >= 0 ? replay.frames.obstacles[next] : undefined, sample.a)
      }
    })

    ripples.length = 0
    ripples.push(...state.effects.ripples(time, RIPPLE_LIFE))
    obstacleRipples(state, time, ripples)
    state.water.update(time, ripples)
    state.effects.update(time, state.course.water_z)
    state.set.update(time)

    const shot = placeCamera(camera, cameraName, time, state.track, state.course, orbit)
    const light = sky.light
    const radius = shot.shadow.radius
    toWorld(shot.shadow.x, shot.shadow.y, 0, focus)
    // Snap the shadow frustum to whole texels so shadow edges do not shimmer as it follows.
    const texel = (2 * radius) / light.shadow.mapSize.x
    focus.x = Math.round(focus.x / texel) * texel
    focus.z = Math.round(focus.z / texel) * texel
    light.target.position.copy(focus)
    light.position.copy(focus).addScaledVector(sunDirection(world.sky), 6)
    // The shadow pass reads these matrices before the scene's own update reaches them.
    light.updateMatrixWorld()
    light.target.updateMatrixWorld()
    const shadowCamera = light.shadow.camera
    if (shadowCamera.right !== radius) {
      shadowCamera.left = -radius
      shadowCamera.right = radius
      shadowCamera.top = radius
      shadowCamera.bottom = -radius
      shadowCamera.near = 0.5
      shadowCamera.far = 12
      shadowCamera.updateProjectionMatrix()
    }
    renderer.render(scene, camera)
  }

  const emitEventsUpTo = (state: Loaded, t: number): void => {
    const events = state.replays[0].events
    while (eventCursor < events.length && events[eventCursor].t <= t) {
      const event = events[eventCursor++]
      emit('event', event)
      emit(event.type, event)
    }
  }

  // Drawing happens only inside the renderer's own animation loop: that loop is what
  // advances per-frame work such as the shadow map and the water's reflection.
  const tick = (now: number): void => {
    if (disposed) return
    const state = loaded
    if (!state) return
    const elapsed = lastTick === undefined ? 0 : Math.min((now - lastTick) / 1000, 0.25)
    lastTick = now
    if (playing) {
      const replay = state.replays[0]
      const end = live ? (replay.frames.t[replay.frames.t.length - 1] ?? 0) : state.duration
      time = Math.min(time + elapsed * speed, end)
      // Live play trails the newest frame by one recorded step, so there is always a frame
      // to interpolate toward; if it falls behind it catches up at once.
      if (live && end - time > 0.25) time = Math.max(end - 1 / replay.hz, 0)
      emitEventsUpTo(state, time)
      emit('time', time)
      if (!live && time >= end) {
        playing = false
        emit('end', undefined)
      }
      dirty = true
    }
    if (!dirty) return
    dirty = false
    draw()
    const waiting = drawn
    drawn = []
    for (const resolve of waiting) resolve()
  }

  const unload = (): void => {
    if (!loaded) return
    scene.remove(loaded.root)
    loaded.water.dispose()
    loaded.effects.dispose()
    loaded.root.traverse((node) => {
      const mesh = node as THREE.Mesh
      // Duck geometry is shared across loads; everything else was built for this course.
      if (mesh.isMesh && !node.parent?.parent?.name.startsWith('duck:')) mesh.geometry.dispose()
    })
    loaded = undefined
  }

  const detachOrbit = attachOrbitControls(canvas, orbit, () => {
    dirty = true
  })
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => {
    resize()
    dirty = true
  })
  observer?.observe(canvas)

  return {
    async load(replays) {
      if (replays.length === 0) throw new Error('load() needs at least one replay')
      await prepare()
      if (disposed || !world || !materials || !models || !duckModel) return
      unload()
      const course = replays[0].course
      for (const replay of replays) {
        if (replay.version !== 1) throw new Error(`replay version ${String(replay.version)} is not supported (expected 1)`)
        if (JSON.stringify(replay.course.segments) !== JSON.stringify(course.segments)) {
          throw new Error('replays loaded together must share one course')
        }
      }
      const root = new THREE.Group()
      root.name = 'course-frame'
      // Contract axes are z up; three.js is y up. Everything below uses contract coordinates.
      root.rotation.x = -Math.PI / 2
      const courseView = buildCourse(course, world, materials, models)
      root.add(courseView.root)
      const ducks: Loaded['ducks'] = []
      replays.forEach((replay, r) => replay.ducks.forEach((spec, index) => {
        const view = new Duck(spec, duckModel!)
        root.add(view.root)
        ducks.push({ replay: r, index, view })
      }))
      const water = buildWater({ course, water: world.water, sky: world.sky, footprint: courseView.footprint, materials, high: quality === 'high' })
      root.add(water.group)
      const set = buildSet(world.set, course, models)
      root.add(set.group)
      const effects = new Effects(replays[0], course, world.effects)
      root.add(effects.group)
      scene.add(root)
      const duration = Math.max(...replays.map((replay) => replay.frames.t[replay.frames.t.length - 1] ?? 0))
      loaded = { replays, course, courseView, ducks, water, set, effects, track: new FocusTrack(replays[0]), duration, root, cursors: replays.map(() => 0) }
      time = 0
      eventCursor = 0
      live = false
      resize()
      dirty = true
      if (!looping) {
        looping = true
        await renderer.setAnimationLoop(tick)
      }
      emit('loaded', { duration, course })
    },
    play() {
      if (loaded && !live && time >= loaded.duration) {
        time = 0
        eventCursor = 0
      }
      playing = true
      lastTick = undefined
    },
    pause() {
      playing = false
    },
    seek(t) {
      if (!loaded) return
      time = THREE.MathUtils.clamp(t, 0, loaded.duration)
      const events = loaded.replays[0].events
      eventCursor = events.findIndex((event) => event.t > time)
      if (eventCursor < 0) eventCursor = events.length
      emit('time', time)
      dirty = true
    },
    setSpeed(x) {
      speed = Math.max(x, 0)
    },
    setCamera(name) {
      if (!CAMERA_NAMES.includes(name)) throw new Error(`unknown camera "${name}"; use one of ${CAMERA_NAMES.join(', ')}`)
      cameraName = name
      dirty = true
    },
    pushFrame(frame) {
      if (!loaded) throw new Error('pushFrame() needs a replay: call load() first')
      const replay = loaded.replays[0]
      replay.frames.t.push(frame.t)
      frame.ducks.forEach((row, d) => (replay.frames.ducks[d] ??= []).push(row))
      replay.frames.obstacles.push(frame.obstacles)
      if (frame.skill && replay.frames.skill) frame.skill.forEach((name, d) => (replay.frames.skill![d] ??= []).push(name))
      for (const event of frame.events ?? []) {
        loaded.effects.addEvent(event, replay.events.length, loaded.course)
        replay.events.push(event)
      }
      loaded.duration = Math.max(loaded.duration, frame.t)
      loaded.track = new FocusTrack(replay)
      live = true
      dirty = true
    },
    frame() {
      dirty = true
      return new Promise((resolve) => drawn.push(resolve))
    },
    setOverlay(visible) {
      if (loaded) setOverlay(loaded.courseView, visible)
      dirty = true
    },
    on(name, handler) {
      const set = handlers.get(name) ?? new Set()
      set.add(handler as (payload: never) => void)
      handlers.set(name, set)
      return () => set.delete(handler as (payload: never) => void)
    },
    get time() {
      return time
    },
    get duration() {
      return loaded?.duration ?? 0
    },
    get playing() {
      return playing
    },
    get backend() {
      return (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2'
    },
    scene,
    camera,
    duckBody(replay, duck, body) {
      const found = loaded?.ducks.find((entry) => entry.replay === replay && entry.index === duck)
      if (!found) throw new Error(`no duck ${duck} in replay ${replay}`)
      return found.view.body(body)
    },
    dispose() {
      disposed = true
      void renderer.setAnimationLoop(null)
      detachOrbit()
      observer?.disconnect()
      unload()
      sky?.dispose()
      materials?.dispose()
      renderer.dispose()
    },
  }
}
