import * as T from 'three/webgpu'
import {
  positionWorld,
  uniform,
  mix,
  reflector,
  vec2,
  vec3,
  color,
  screenUV,
  abs,
  fract,
  smoothstep,
  sin,
  cos,
  cameraPosition,
  refract,
} from 'three/tsl'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { track } from './track'
import type { Course, World } from './types'

export function poolWater(water: T.Mesh, world: World, reflections = true) {
  const theme = world.pool!
  const time = uniform(0)
  const p = positionWorld.xz
  const wave = vec2(
    sin(p.x.mul(37).add(time).add(p.y.mul(25))),
    cos(p.y.mul(51).sub(time.mul(1.2)).add(p.x.mul(23))),
  )
  const normal = vec3(wave.x.mul(0.055), 1, wave.y.mul(0.055)).normalize()
  const ray = refract(positionWorld.sub(cameraPosition).normalize(), normal, 0.75)
  const floor = p.sub(ray.xz.mul(0.24).div(ray.y))
  const tiles = abs(fract(floor.mul(8)).sub(0.5))
  const grout = smoothstep(0.465, 0.49, tiles.x.max(tiles.y))
  const light = sin(floor.x.mul(32).add(wave.y)).add(cos(floor.y.mul(34).add(wave.x)))
  const caustic = smoothstep(0.7, 1, abs(light).oneMinus())
  const detail = smoothstep(1.8, 9, cameraPosition.sub(positionWorld).length()).oneMinus()
  const base = mix(
    color(world.water),
    color(theme.foam),
    caustic.mul(0.18).add(grout.mul(0.1)).mul(detail.mul(0.8).add(0.2)).add(0.045),
  )
  const material = new T.MeshStandardNodeMaterial({ roughness: 0.36 })
  if (reflections) {
    const mirror = reflector({ resolutionScale: 0.35, bounces: false })
    water.add(mirror.target)
    mirror.uvNode = screenUV.flipX().add(wave.mul(0.007))
    material.colorNode = mix(base, mirror.rgb, 0.22)
    material.addEventListener('dispose', () => mirror.dispose())
  } else material.colorNode = base
  water.material = material
  return time
}

export function pool(
  root: T.Group,
  c: Course,
  world: World,
  water: T.Mesh | null,
  bodies: Map<string, T.Group>,
  finishRise: number,
  islandGate?: string,
) {
  const { skins: s } = world
  const theme = world.pool ?? world.snow
  if (!theme) return
  const time = water && poolWater(water, world)
  const tau = 2 * Math.PI,
    z = c.water_z,
    w = c.deck.half_width
  const batches = new Map<string, T.BufferGeometry[]>()
  function put(g: T.BufferGeometry, tint: string, x: number, y: number, h: number) {
    if (!batches.has(tint)) batches.set(tint, [])
    batches.get(tint)!.push(g.translate(x, y, h))
  }
  const block = (x: number, y: number, h: number, l: number, d: number, b: number, tint: string) =>
    put(new T.BoxGeometry(l, d, b), tint, x, y, h)
  const white = '#fffaf2'
  // The pool's straight side walls would cut through a course that turns.
  if (water && !track(c).curved) {
    for (const sign of [-1, 1]) {
      block(c.finish_x / 2, sign * 1.35, z, c.finish_x + 5, 0.25, 0.14, white)
      for (let i = -4; i < c.finish_x * 2 + 5; i++) {
        const x = i * 0.5,
          y = sign * 1.32,
          tint = i % 3 ? s.finish : s.sweeper
        block(x, y, 0.24, 0.012, 0.012, 0.4, s.deck)
        block(x + 0.09, y, 0.39, 0.18, 0.008, 0.11, tint)
        if (i % 2) continue
        block(x, sign * 1.6, 0.33, 0.018, 0.018, 0.64, white)
        for (let j = 0; j < 12; j++)
          put(
            new T.ConeGeometry(0.34, 0.16, 3, 1, true, (j * tau) / 12, tau / 12).rotateX(Math.PI / 2),
            j % 2 ? white : tint,
            x,
            sign * 1.6,
            0.66,
          )
        const ry = sign * (0.93 + 0.065 * Math.sin(i * 4))
        put(new T.TorusGeometry(0.113, 0.036, 12, 48), tint, x, ry, z + 0.014)
        for (let j = 0; j < 4; j++)
          put(new T.TorusGeometry(0.113, 0.037, 12, 6, 0.36).rotateZ((j * tau) / 4), white, x, ry, z + 0.014)
      }
    }
  }
  function flush(group: T.Group) {
    for (const [tint, geos] of batches) {
      const m = new T.Mesh(
        mergeGeometries(geos),
        new T.MeshStandardMaterial({ color: tint, side: T.DoubleSide, roughness: 0.4 }),
      )
      group.add(m)
    }

    batches.clear()
  }
  flush(root)
  const gates = [-0.165, c.finish_x].map((x) => {
    const gate = new T.Group()
    gate.name = x > 0 ? 'finish' : 'start'
    root.add(gate)
    const finish = x > 0
    if (finish) {
      const { x: X, y: Y, heading } = track(c).finish
      gate.rotation.z = heading
      gate.position.set(X - x * Math.cos(heading), Y - x * Math.sin(heading), finishRise)
    }
    for (const d of [-1, 1]) {
      const y = d * (w + 0.085)
      block(x, y, 0.22, 0.059, 0.061, 0.46, s.deck)
      block(x, y, 0.11, 0.069, 0.072, 0.22, s.start)
      for (let j = 0; j < 3; j++) block(x, y, 0.31 + j * 0.032, 0.064, 0.066, 0.013, s.finish)
    }
    block(x, 0, 0.46, 0.07, w * 2 + 0.234, 0.088, s.deck)
    const board = document.createElement('canvas')
    board.width = 768
    board.height = 112
    const ctx = board.getContext('2d')!
    ctx.fillStyle = s.deck
    ctx.fillRect(0, 0, 768, 112)
    ctx.fillStyle = white
    ctx.font = '900 90px Helvetica Neue,Arial'
    ctx.textAlign = 'center'
    ctx.fillText(finish ? 'FINISH' : (islandGate ?? 'START'), 384, 89, 414)
    ctx.fillStyle = s.finish
    for (const u of [14, 600]) for (let j = 0; j < 4; j++) ctx.fillRect(u + j * 38, 18 + (j % 2) * 38, 38, 38)
    const map = new T.CanvasTexture(board)
    map.colorSpace = T.SRGBColorSpace
    const mat = new T.MeshBasicMaterial({ map })
    mat.addEventListener('dispose', () => map.dispose())
    for (const d of [-1, 1]) {
      const face = new T.Mesh(new T.PlaneGeometry(0.56, 0.082), mat)
      face.rotation.set(Math.PI / 2, 0, (d * Math.PI) / 2, 'ZXY')
      face.position.set(x + d * 0.0355, 0, 0.46)
      gate.add(face)
    }
    flush(gate)
    if (islandGate && !finish) {
      for (const mesh of gate.children) if (mesh instanceof T.Mesh) mesh.material.transparent = true
    }
    return { x, gate }
  })
  const rings = (world.pool ? [...bodies.values()] : []).map((body) => {
    const ring = new T.Mesh(
      new T.RingGeometry(0.08, 0.083, 48),
      new T.MeshBasicMaterial({ color: world.pool!.foam, transparent: true, depthWrite: false }),
    )
    root.add(ring)
    return { body, ring }
  })
  return (t: number, focus: number, mode: string, startOpacity = 1) => {
    for (const { x, gate } of gates) {
      if (islandGate) {
        if (x < 0) {
          gate.visible = startOpacity > 0
          for (const mesh of gate.children) if (mesh instanceof T.Mesh) mesh.material.opacity = startOpacity
        } else gate.visible = focus < x // Hide the finish arch when looking back through it at the duck.
      } else gate.visible = mode === 'chase' ? x > focus + 0.1 : Math.abs(focus - x) > 0.32
    }

    if (time) time.value = t
    rings.forEach(({ body, ring }, i) => {
      const phase = (t * 1.5 + i * 0.31) % 1
      ring.position.set(body.position.x, body.position.y, z + 0.0005)
      ring.scale.setScalar(1 + phase * 4)
      ring.material.opacity = (1 - phase) * 0.65
    })
  }
}
