import winter from '../worlds/snow-peak/world.json'
import { snowPeak, trailOf } from './island/peak'
import { hud } from './hud'
import { quality, type Quality } from './quality'
import { alignStart, race } from './race'
import { director } from './director'
import { pass, uniform } from 'three/tsl'
import { dof } from 'three/addons/tsl/display/DepthOfFieldNode.js'
import { effects } from './effects'
import * as T from 'three/webgpu'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { track } from './track'
import { course, elevation } from './course'
import { loadDuck } from './duck'
import type { Replay, World, Event, Frame } from './types'
export const cameras = ['chase', 'side', 'overhead', 'obstacle', 'finish', 'auto', 'orbit', 'photo'] as const
export type Camera = (typeof cameras)[number]
const up = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), -Math.PI / 2)

export function appendFrame(r: Replay, f: Frame) {
  if (!Number.isFinite(f.t) || f.t <= (r.frames.t.at(-1) ?? -1))
    throw Error('Append in time order to one replay')
  const a = r.frames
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
}

export function bracket(times: number[], t: number) {
  let lo = 0,
    hi = times.length - 1
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1
    if (times[m] <= t) lo = m
    else hi = m
  }
  return { lo, hi, u: hi === lo ? 0 : T.MathUtils.clamp((t - times[lo]) / (times[hi] - times[lo]), 0, 1) }
}
const vertical = new T.Vector3(0, 1, 0)
const pos = new T.Vector3(),
  rot = new T.Quaternion()
export function pose(objects: T.Object3D[], samples: number[][], { lo, hi, u }: ReturnType<typeof bracket>) {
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
// `along` and `side` are course coordinates, and `heading` is the way the course runs there,
// averaged over half a metre so the camera swings gently through a bend.
export function trackingPoint(run: Replay, t: number, duck: number) {
  const { frames, course } = run
  const k = 7 * Math.max(0, run.ducks[duck].bodies.indexOf('trunk_base'))
  let x = 0,
    y = 0
  for (let j = -10; j <= 10; j++) {
    const { lo, hi, u } = bracket(frames.t, t + j * 0.04)
    const a = frames.ducks[duck][lo],
      b = frames.ducks[duck][hi]
    x += T.MathUtils.lerp(a[k], b[k], u)
    y += T.MathUtils.lerp(a[k + 1], b[k + 1], u)
  }
  const line = track(course)
  const { x: along, y: side } = line.locate(x / 21, y / 21)
  const heading = [-0.2, -0.1, 0, 0.1, 0.2].reduce((sum, d) => sum + line.at(along + d).heading / 5, 0)
  const point = new T.Vector3(x / 21, course.deck.top_z + elevation(course, along) + 0.12, -y / 21)
  return Object.assign(point, { along, side, heading })
}
export function clear(root: T.Group) {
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
  {
    world,
    forceWebGL = false,
    showHud = true,
    model,
  }: { world: World; forceWebGL?: boolean; showHud?: boolean; model?: ArrayBuffer },
) {
  const summary = document.createElement('span')
  summary.style.cssText = 'position:absolute;clip-path:inset(50%);height:1px;width:1px;overflow:hidden'
  summary.setAttribute('role', 'status')
  canvas.after(summary)
  const overlay = document.createElement('canvas')
  overlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;width:100%;height:100%'
  overlay.setAttribute('aria-hidden', 'true')
  if (showHud) canvas.after(overlay)
  const context = overlay.getContext('2d')!
  const renderer = new T.WebGPURenderer({ canvas, antialias: true, forceWebGL })
  // GLTFLoader checks instanceof ArrayBuffer, so clone into the iframe's realm.
  const [makeDuck] = await Promise.all([loadDuck(false, model && structuredClone(model)), renderer.init()])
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
  const fill = new T.HemisphereLight(0xf8fbff, 0xffe3ca, world.lighting.fill)
  scene.add(root, sun, sun.target, fill)
  let mountain: ReturnType<typeof snowPeak> | undefined
  let valleySide = 1
  const orbit = new OrbitControls(camera, canvas)
  orbit.enabled = false
  orbit.minDistance = 0.13
  orbit.maxPolarAngle = Math.PI * 0.48
  let cuts: ReturnType<typeof director>,
    clock = 0,
    review = false
  const display = quality(renderer, scene, camera)
  let photo: T.RenderPipeline | undefined
  const focus = uniform(0.5)
  function render() {
    if (mode === 'photo') {
      if (!photo) {
        const scenePass = pass(scene, camera)
        scenePass.updateBeforeType = T.NodeUpdateType.RENDER
        photo = new T.RenderPipeline(renderer)
        photo.outputNode = dof(scenePass.getTextureNode(), scenePass.getViewZNode(), focus, 0.11, 2)
      }
      focus.value = orbit.getDistance()
      photo.render()
    } else display.render()
    if (!showHud) return
    context.clearRect(0, 0, overlay.width, overlay.height)
    if (mode !== 'photo' && runs.length) {
      const ended = time >= duration
      if (!ended) race(context, camera, runs, ducks)
      const { lo, hi, u } = bracket(runs[0].frames.t, time)
      const description = hud(context, runs[0], time, u === 1 ? hi : lo, ended, review)
      canvas.setAttribute('aria-label', description)
      const result = ended ? description : ''
      if (summary.textContent !== result) summary.textContent = result
    }
  }
  orbit.addEventListener('change', () => {
    if (orbit.enabled) render()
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
    const shot = mode === 'auto' ? cuts.shot(time) : { view: mode, duck: 0 }
    let view = review ? 'overhead' : shot.view
    const target = trackingPoint(runs[0], time, shot.duck)
    let distance = 0.8
    if (mode === 'auto' && ducks.length > 1 && view !== 'finish') {
      const xs = runs.flatMap((r) => r.ducks.map((_, i) => trackingPoint(r, time, i).x))
      const min = Math.min(...xs),
        max = Math.max(...xs)
      target.x = (min + max) / 2
      distance = Math.max(distance, ((max - min + 0.32) * 1.4) / camera.aspect)
      view = 'side'
    }
    const { x, z, along, heading } = target
    // Aim as on a straight course, then turn the shot with the course.
    const pivot = target.clone()
    const swing = (p: T.Vector3) => p.sub(pivot).applyAxisAngle(vertical, heading).add(pivot)
    built.animate?.(time, along, view)
    if (mountain) {
      mountain.nearCable.visible = view !== 'side'
      mountain.update(time)
    }
    const bump = fx(runs, time, intensity)
    sun.target.position.copy(target)
    sun.position.set(x - 1.5, 3, 2)
    if (!orbit.enabled) {
      camera.up.set(0, 1, 0)
      if (view === 'chase') {
        camera.position.set(x - 0.59, target.y + 0.295, 0.31 + z)
        target.x += 0.122
        swing(target)
        swing(camera.position)
      }
      if (view === 'side') {
        // Pull wide enough to see the snowfield beneath a recorded drop.
        const drop = mountain && runs[0].events.find((e) => e.type === 'splash')
        const widen = drop ? T.MathUtils.smoothstep(time, drop.t - 0.95, drop.t) : 0
        camera.position.set(
          x - 0.08,
          target.y + 0.4625 * distance + 1.78 * widen,
          (distance + 0.49 * widen) * valleySide + z,
        )
        swing(camera.position)
        target.y -= widen * 0.54
      }
      if (view === 'finish') {
        const spot = track(runs[0].course).at(runs[0].course.finish_x + 0.39, -0.48)
        camera.position.set(spot.x, 0.49 + elevation(runs[0].course), -spot.y)
      }
      if (view === 'obstacle') {
        const nearest = obstacles.reduce<T.Group | undefined>(
          (best, o) => (!best || Math.abs(o.position.x - x) < Math.abs(best.position.x - x) ? o : best),
          undefined,
        )
        camera.position.set(nearest?.position.x ?? x + 0.15, 0.59, -0.5)
      }
      if (view === 'overhead') {
        camera.position.set(x, 1.18, z)
        camera.up.set(1, 0, 0).applyAxisAngle(vertical, heading)
      }
      camera.lookAt(target)
      if (shake) camera.position.y += bump
    }
    render()
  }
  function resize() {
    const w = canvas.clientWidth || canvas.width,
      h = canvas.clientHeight || canvas.height
    overlay.width = w
    overlay.height = h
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
    display.measure(now - last)
    const prev = time
    const dt = (Math.max(0, now - last) * speed) / 1000
    const wasReview = review
    if (mode === 'auto') {
      const shot = cuts.at((clock += dt))
      review = shot.review
      if (review && !wasReview) emit(prev, cuts.at(clock - dt).t + dt)
      draw(shot.t)
    } else draw(time + dt)
    last = now
    if (!review && !wasReview) emit(prev, time)
    frame = time < duration || review ? requestAnimationFrame(tick) : 0
  }
  function play() {
    if (frame || !runs.length) return
    if (mode === 'photo') setCamera('chase')
    if (time >= duration) {
      clock = 0
      review = false
      draw(0)
    }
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
    runs = replays.length > 1 ? replays.map(alignStart) : replays
    cuts = director(runs[0])
    clock = 0
    review = false
    duration = Math.max(...runs.map((r) => r.frames.t.at(-1)!))
    const pack: World = first.course.world === 'snow-peak' ? winter : world
    scene.background = new T.Color(pack.sky)
    sun.intensity = pack.lighting.sun
    fill.intensity = pack.lighting.fill
    fx = effects(root, pack)
    built = course(root, first.course, pack)
    valleySide = 1
    mountain = pack.snow ? snowPeak(root) : undefined
    scene.fog = mountain ? new T.Fog(pack.sky, 5, 23) : null
    if (mountain) {
      mountain.dress([first.course])
      const [, , x, y, rotation, z, side] = trailOf(first.course)
      valleySide = side
      mountain.mountain.rotation.z = -rotation
      mountain.mountain.position.set(-x, -y, -z).applyAxisAngle(new T.Vector3(0, 0, 1), -rotation)
    }
    obstacles = first.obstacles.map((name) => {
      const o = built.bodies.get(name)
      if (!o) throw Error('Unknown obstacle ' + name)
      return o
    })
    supports = built.supports
    ducks = runs.flatMap((r) => r.ducks.map(makeDuck))
    for (const bodies of ducks) root.add(...bodies)
    draw(0)
    if (orbit.enabled) setCamera(mode)
  }
  function setCamera(name: Camera) {
    mode = name
    review = false
    if (cuts) clock = cuts.clock(time)
    if (name === 'photo') pause()
    orbit.enabled = name === 'orbit' || name === 'photo'
    if (orbit.enabled && ducks.length) {
      orbit.target.copy(ducks[0][0].position).applyQuaternion(up)
      camera.up.set(0, 1, 0)
      camera.position.copy(orbit.target).add(new T.Vector3(0.5, 0.18, 0.32))
      orbit.update()
    }
    draw(time)
  }
  function pushFrame(f: Frame) {
    if (runs.length !== 1) throw Error('Append in time order to one replay')
    appendFrame(runs[0], f)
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
    get directedDuration() {
      return cuts.duration
    },
    get reviewing() {
      return review
    },
    seekDirected(t: number) {
      clock = t
      const shot = cuts.at(t)
      review = shot.review
      draw(shot.t)
    },
    snapshot() {
      const output = document.createElement('canvas')
      output.width = overlay.width
      output.height = overlay.height
      const ctx = output.getContext('2d')!
      ctx.drawImage(canvas, 0, 0, output.width, output.height)
      ctx.drawImage(overlay, 0, 0)
      return output
    },
    savePhoto() {
      pause()
      render()
      const link = document.createElement('a')
      link.download = 'microduck.png'
      link.href = canvas.toDataURL('image/png')
      link.click()
    },
    seek(t: number) {
      review = false
      clock = cuts.clock(t)
      draw(t)
      last = performance.now()
    },
    setQuality(tier: Quality) {
      display.select(tier)
      draw(time)
    },
    async benchmark() {
      await new Promise(requestAnimationFrame)
      const start = performance.now()
      for (let j = 0; j < 18; j++) {
        await new Promise(requestAnimationFrame)
        if (!runs.length) break
        render()
      }
      const fps = 18000 / (performance.now() - start)
      return fps >= 53 ? ('high' as const) : fps >= 35 ? ('medium' as const) : ('low' as const)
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
      summary.remove()
      overlay.remove()
      observer.disconnect()
      orbit.dispose()
      clear(root)
      sun.shadow.dispose()
      display.dispose()
      photo?.dispose()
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
    get playbackRate() {
      return speed * (review ? 0.5 : 1)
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
