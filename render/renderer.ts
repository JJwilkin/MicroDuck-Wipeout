import { effects } from './effects'
import * as T from 'three/webgpu'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { course } from './course'
import { loadDuck } from './duck'
import type { Replay, World, Event, Frame } from './types'
export const cameras = ['chase', 'side', 'overhead', 'orbit'] as const
export type Camera = (typeof cameras)[number]
const up = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), -Math.PI / 2)

function bracket(times: number[], t: number) {
  let lo = 0,
    hi = times.length - 1
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1
    if (times[m] <= t) lo = m
    else hi = m
  }
  return { lo, hi, u: hi === lo ? 0 : T.MathUtils.clamp((t - times[lo]) / (times[hi] - times[lo]), 0, 1) }
}
const pos = new T.Vector3(),
  rot = new T.Quaternion()
function pose(objects: T.Object3D[], samples: number[][], { lo, hi, u }: ReturnType<typeof bracket>) {
  const a = samples[lo],
    b = samples[hi]
  objects.forEach((obj, j) => {
    const k = j * 7
    obj.position.fromArray(a, k).lerp(pos.fromArray(b, k), u)
    obj.quaternion
      .set(a[k + 4], a[k + 5], a[k + 6], a[k + 3])
      .normalize()
      .slerp(rot.set(b[k + 4], b[k + 5], b[k + 6], b[k + 3]).normalize(), u)
  })
}
// A centered camera rail is deterministic when seeking or changing speed.
// Only the camera samples a wider window. Body poses always use the current frame.
function trackingPoint(run: Replay, t: number) {
  const { frames, course } = run
  const k = 7 * Math.max(0, run.ducks[0].bodies.indexOf('trunk_base'))
  let x = 0,
    y = 0
  for (let j = -10; j <= 10; j++) {
    const { lo, hi, u } = bracket(frames.t, t + j * 0.04)
    const a = frames.ducks[0][lo],
      b = frames.ducks[0][hi]
    x += T.MathUtils.lerp(a[k], b[k], u)
    y += T.MathUtils.lerp(a[k + 1], b[k + 1], u)
  }
  return new T.Vector3(x / 21, course.deck.top_z + 0.12, -y / 21)
}
function clear(root: T.Group) {
  const materials = new Set<T.Material>()
  root.traverse((o) => {
    if (o instanceof T.InstancedMesh) o.dispose()
    if (o instanceof T.Mesh || o instanceof T.LineSegments || o instanceof T.Sprite) {
      o.geometry.dispose()
      materials.add(o.material)
    }
  })
  materials.forEach((m) => m.dispose())
  root.clear()
}
export async function createRenderer(
  canvas: HTMLCanvasElement,
  { world, forceWebGL = false }: { world: World; forceWebGL?: boolean },
) {
  const renderer = new T.WebGPURenderer({ canvas, antialias: true, forceWebGL })
  const [makeDuck] = await Promise.all([loadDuck(), renderer.init()])
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap

  const scene = new T.Scene(),
    root = new T.Group(),
    camera = new T.PerspectiveCamera(44, 1, 0.008, 50)
  root.quaternion.copy(up)
  const sun = new T.DirectionalLight(0xfff7ea, world.lighting.sun)
  sun.castShadow = true
  sun.shadow.mapSize.set(1024, 1024)
  sun.shadow.radius = 2.4
  sun.shadow.normalBias = 0.0007
  sun.shadow.bias = -0.00024
  Object.assign(sun.shadow.camera, { left: -1.2, right: 1.2, top: 1.2, bottom: -1.2, near: 0.1, far: 10 })
  scene.background = new T.Color(world.sky)
  scene.add(root, sun, sun.target, new T.HemisphereLight(0xf8fbff, 0xffe3ca, world.lighting.fill))
  const orbit = new OrbitControls(camera, canvas)
  orbit.enabled = false
  orbit.minDistance = 0.13
  orbit.maxPolarAngle = Math.PI * 0.48
  orbit.addEventListener('change', () => {
    if (orbit.enabled) renderer.render(scene, camera)
  })
  const listeners = new Map<string, Set<(event: Event) => void>>()
  let fx: ReturnType<typeof effects>,
    intensity = 1,
    shake = false
  let built: ReturnType<typeof course>
  let runs: Replay[] = [],
    ducks: T.Mesh[][] = [],
    obstacles: T.Group[] = [],
    supports: (() => void)[] = []
  let time = 0,
    duration = 0,
    speed = 1,
    frame = 0,
    last = 0,
    mode: Camera = 'chase'
  function draw(t: number) {
    if (!runs.length) return
    time = T.MathUtils.clamp(t, 0, duration)
    let index = 0
    for (const [i, { frames: f }] of runs.entries()) {
      const at = bracket(f.t, time)
      for (const row of f.ducks) pose(ducks[index++], row, at)
      if (!i) pose(obstacles, f.obstacles, at)
    }
    supports.forEach((fn) => fn())
    const target = trackingPoint(runs[0], time)
    const { x, z } = target
    built.animate?.(time, x, mode)
    const bump = fx(runs, time, intensity)
    sun.target.position.copy(target)
    sun.position.set(x - 1.5, 3, 2)
    if (mode !== 'orbit') {
      camera.up.set(0, 1, 0)
      if (mode === 'chase') {
        camera.position.set(x - 0.59, target.y + 0.295, 0.31 + z)
        target.x += 0.122
      }
      if (mode === 'side') camera.position.set(x - 0.08, target.y + 0.37, 0.8 + z)
      if (mode === 'overhead') {
        camera.position.set(x, 1.18, z)
        camera.up.set(1, 0, 0)
      }
      camera.lookAt(target)
      if (shake) camera.position.y += bump
    }
    renderer.render(scene, camera)
  }
  function resize() {
    const w = canvas.clientWidth || canvas.width,
      h = canvas.clientHeight || canvas.height
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    renderer.setSize(w, h, false)
    draw(time)
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()
  function pause() {
    cancelAnimationFrame(frame)
    frame = 0
  }
  function emit(from: number, to: number) {
    let offset = 0
    for (const run of runs) {
      for (const e of run.events)
        if (e.t > from && e.t <= to) {
          const value = e.duck === undefined ? e : { ...e, duck: e.duck + offset }
          listeners.get(e.type)?.forEach((fn) => fn(value))
        }
      offset += run.ducks.length
    }
  }
  function tick(now: number) {
    const prev = time
    draw(time + (Math.max(0, now - last) * speed) / 1000)
    last = now
    emit(prev, time)
    frame = time < duration ? requestAnimationFrame(tick) : 0
  }
  function play() {
    if (frame || !runs.length) return
    if (time >= duration) draw(0)
    if (time === 0) emit(-Infinity, 0)
    last = performance.now()
    frame = requestAnimationFrame(tick)
  }
  function load(replays: Replay[]) {
    if (!replays.length) throw Error('Select a replay')
    const first = replays[0]
    for (const r of replays) {
      if (
        r.version !== 1 ||
        r.course.version !== 1 ||
        !r.ducks.length ||
        !r.frames.t.length ||
        JSON.stringify(r.course) !== JSON.stringify(first.course)
      )
        throw Error('Expected populated version 1 replays on the same course')
    }
    pause()
    clear(root)
    runs = replays
    duration = Math.max(...runs.map((r) => r.frames.t.at(-1)!))
    fx = effects(root, world)
    built = course(root, first.course, world)
    obstacles = first.obstacles.map((name) => {
      const o = built.bodies.get(name)
      if (!o) throw Error('Unknown obstacle ' + name)
      return o
    })
    supports = built.supports
    ducks = runs.flatMap((r) => r.ducks.map(makeDuck))
    for (const bodies of ducks) root.add(...bodies)
    draw(0)
    if (mode === 'orbit') setCamera(mode)
  }
  function setCamera(name: Camera) {
    mode = name
    orbit.enabled = name === 'orbit'
    if (orbit.enabled && ducks.length) {
      orbit.target.copy(ducks[0][0].position).applyQuaternion(up)
      camera.up.set(0, 1, 0)
      camera.position.copy(orbit.target).add(new T.Vector3(0.5, 0.18, 0.32))
      orbit.update()
    }
    draw(time)
  }
  function pushFrame(f: Frame) {
    if (runs.length !== 1 || f.t <= duration || !Number.isFinite(f.t))
      throw Error('Append in time order to one replay')
    const r = runs[0],
      a = r.frames
    if (
      f.ducks.length !== r.ducks.length ||
      f.ducks.some((p, i) => p.length !== 7 * r.ducks[i].bodies.length || !p.every(Number.isFinite)) ||
      f.obstacles.length !== 7 * r.obstacles.length ||
      !f.obstacles.every(Number.isFinite)
    )
      throw Error('Incomplete live poses')
    a.t.push(f.t)
    a.obstacles.push(f.obstacles)
    f.ducks.forEach((row, i) => {
      a.ducks[i].push(row)
      a.skill?.[i].push(f.skill?.[i] ?? '')
    })
    r.events.push(...(f.events ?? []))
    const prev = duration
    duration = f.t
    draw(duration)
    emit(prev, time)
  }
  return {
    load,
    play,
    pause,
    setCamera,
    pushFrame,
    seek(t: number) {
      draw(t)
      last = performance.now()
    },
    setEffects(level: number, shakeOnHit = false) {
      intensity = T.MathUtils.clamp(level, 0, 1)
      shake = shakeOnHit
      draw(time)
    },
    showEdges(visible: boolean) {
      built.overlay.visible = visible
      draw(time)
    },
    setSpeed(x: number) {
      if (!Number.isFinite(x) || x <= 0) throw Error('Expected positive speed')
      speed = x
    },
    on(type: Event['type'], handler: (event: Event) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(handler)
      return () => listeners.get(type)?.delete(handler)
    },
    dispose() {
      pause()
      observer.disconnect()
      orbit.dispose()
      clear(root)
      sun.shadow.dispose()
      renderer.dispose()
      listeners.clear()
      runs = []
    },
    get time() {
      return time
    },
    get duration() {
      return duration
    },
    get playing() {
      return !!frame
    },
    get bodies() {
      return ducks
    },
    camera,
    orbit,
  }
}
