import { pool } from './pool'
import * as T from 'three/webgpu'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Course, World } from './types'
import { rubble } from './rubble'

export function course(root: T.Group, c: Course, world: World, islandGate?: string) {
  const { top_z: z, half_width: w, runup, runout } = c.deck
  const s = world.skins,
    white = '#ffffff',
    random = rubble(c.seed)
  const movingSupports = new T.Group()
  root.add(movingSupports)
  const bodies = new Map<string, T.Group>(),
    supports: (() => void)[] = []
  const materials = new Map<string, T.MeshStandardMaterial>()
  function part(g: T.BufferGeometry, color: string, x: number, y: number, h: number, parent = root) {
    if (!materials.has(color))
      materials.set(color, new T.MeshStandardMaterial({ color, roughness: color === s.slick ? 0.08 : 0.56 }))
    const mesh = new T.Mesh(g, materials.get(color))
    mesh.position.set(x, y, h)
    mesh.castShadow = mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }
  function box(
    x: number,
    y: number,
    h: number,
    l: number,
    d: number,
    b: number,
    color: string,
    parent = root,
    r = 0,
  ) {
    return part(
      r ? new RoundedBoxGeometry(l, d, b, 2, r) : new T.BoxGeometry(l, d, b),
      color,
      x,
      y,
      h,
      parent,
    )
  }
  function moving(name: string) {
    const body = new T.Group()
    body.name = name
    bodies.set(name, body)
    root.add(body)
    return body
  }
  const cylinder = (r: number, h: number) => new T.CylinderGeometry(r, r, h, 40).rotateX(Math.PI / 2)
  const deck = (x: number, l: number, width = w, color = s.flat) => {
    const height = z - c.water_z + 0.02
    box(x, 0, z - height / 2, l, 2 * width, height, color, root, 0.002)
    for (const d of [-1, 1]) {
      box(x, d * (width - 0.01), z + 0.0001, l, 0.015, 0.0002, world.pool ? s.start : s.deck)
      if (world.pool) {
        for (let j = Math.ceil((x - l / 2) * 10); j < (x + l / 2) * 10; j++)
          box(j / 10, d * (width - 0.01), z + 0.00035, 0.008, 0.012, 0.0002, white)
        box(x, d * (width + 0.004), c.water_z + 0.0006, l, 0.009, 0.001, world.pool.foam)
      }
    }
  }
  const water = islandGate
    ? null
    : part(new T.PlaneGeometry(c.finish_x + 30, 30), world.water, c.finish_x / 2, 0, c.water_z)
  if (water) water.castShadow = false
  deck((runup - 0.2) / 2, runup + 0.2)
  deck(c.finish_x + runout / 2, runout)
  for (const x of [0, c.finish_x]) {
    const color = x ? s.finish : s.start
    box(x, 0, z + 0.0003, 0.016, 2 * w, 0.0004, color)
    if (world.pool) continue
    const y = w + 0.075
    box(x, y, z + 0.18, 0.036, 0.038, 0.46, s.deck, root, 0.006)
    box(x, y, z + 0.35, 0.044, 0.046, 0.11, color, root, 0.008)
  }
  let start = runup
  c.segments.forEach(({ type, length: l, size = 0, count = 0 }, i) => {
    const x = start + l / 2,
      p = 's' + i + '_',
      color = s[type]
    if (type !== 'turntable')
      deck(x, l, type === 'beam' ? size : w, ['slick', 'beam'].includes(type) ? color : s.flat)
    switch (type) {
      case 'steps':
        for (let j = 0; j < count; j++) {
          const len = l - (l * (2 * j + 1)) / (2 * count + 1)
          box(x, 0, z + size * (j + 0.5), len, 2 * w, size, color)
          for (const d of [-1, 1])
            box(x + d * (len / 2 - 0.006), 0, z + size * (j + 1) + 0.0001, 0.012, 2 * w, 0.0002, white)
        }
        break
      case 'ramp': {
        const run = l / 3,
          h = size * run
        box(x, 0, z + h / 2, run, 2 * w, h, color)
        for (const sign of [-1, 1]) {
          const angle = sign * Math.atan(size)
          box(x + sign * run, 0, z + (h - 0.01) / 2, Math.hypot(run, h), 2 * w, 0.01, color).rotation.y =
            angle
          for (let j = 1; j <= 5; j++) {
            const u = j / 6
            box(
              x + sign * run * (0.5 + u),
              0,
              z + h * (1 - u) + 0.0004,
              0.009,
              2 * w - 0.025,
              0.0004,
              white,
            ).rotation.y = angle
          }
        }
        break
      }
      case 'rubble': {
        const cells = []
        for (let j = 0; j < Math.floor(l / 0.05); j++)
          for (let k = 0; k < Math.floor((2 * w) / 0.05); k++) {
            const h = size * random()
            cells.push(new T.BoxGeometry(0.05, 0.05, h).translate(0.05 * (j + 0.5), 0.05 * (k + 0.5), h / 2))
          }
        if (cells.length) part(mergeGeometries(cells), color, start, -w, z)
        break
      }
      case 'slick':
        for (let j = 1; j < 6; j++)
          box(start + (l * j) / 6, 0, z + 0.00015, 0.006, w, 0.0003, white).rotation.z = 0.51
        break
      case 'bouncy':
        for (let j = 0; j < count; j++)
          box(
            start + (l * (j + 0.5)) / count,
            0,
            z + 0.006,
            l / count - 0.02,
            2 * w,
            0.012,
            color,
            root,
            0.005,
          )
        break
      case 'turntable': {
        const disc = moving(p + type)
        part(cylinder(l / 2, z), color, 0, 0, 0, disc)
        for (let j = 0; j < 6; j++) {
          const a = (j * Math.PI) / 3
          box(
            l * 0.37 * Math.cos(a),
            l * 0.37 * Math.sin(a),
            z / 2 + 0.0002,
            l * 0.13,
            0.012,
            0.0004,
            j ? white : s.finish,
            disc,
          ).rotation.z = a + 0.53 * Math.sign(size)
        }
        break
      }
      case 'sweeper': {
        const arm = moving(p + type)
        part(cylinder(0.008, z + 0.21), s.deck, 0, 0, (z + 0.21) / 2, arm)
        for (const d of [-1, 1]) {
          const h = z + (d > 0 ? 0.17 : 0.04),
            r = d > 0 ? 0.018 : 0.012
          part(
            new T.CapsuleGeometry(r, 0.27, 8, 24).rotateZ(Math.PI / 2),
            d > 0 ? color : s.finish,
            0.135 * d,
            0,
            h,
            arm,
          )
          for (const u of [0.224, 0.247])
            part(cylinder(r + 0.0003, 0.011).rotateY(Math.PI / 2), white, u * d, 0, h, arm)
        }
        break
      }
      case 'swing_ball':
      case 'pusher':
        for (let j = 0; j < count; j++) {
          const bx = start + (l * (j + 1)) / (count + 1)
          if (type === 'swing_ball') {
            const ball = moving(p + 'ball' + j)
            part(new T.SphereGeometry(0.07, 32, 24), color, 0, 0, 0, ball)
            part(new T.TorusGeometry(0.069, 0.0015, 8, 40), s.finish, 0, 0, 0, ball)
            const rope = part(cylinder(0.002, 0.24), s.deck, bx, 0, z + 0.25, movingSupports)
            supports.push(() => {
              rope.position.y = ball.position.y
            })
            box(bx, 0, z + 0.37, 0.015, 2 * w + 0.2, 0.016, s.deck)
            box(bx, w + 0.1, z + 0.16, 0.014, 0.014, 0.44, s.deck)
          } else {
            const paddle = moving(p + 'paddle' + j),
              y = (j % 2 ? -1 : 1) * (w + 0.105)
            box(0, 0, 0, 0.1, 0.04, 0.14, color, paddle, 0.004)
            box(bx, y, z + 0.06, 0.08, 0.068, 0.17, s.deck, root, 0.005)
            const rod = box(bx, y, z + 0.07, 0.018, 1, 0.018, s.deck, movingSupports)
            supports.push(() => {
              rod.position.y = (y + paddle.position.y) / 2
              rod.scale.y = Math.abs(y - paddle.position.y)
            })
          }
        }
    }
    start += l
  })
  const overlay = new T.Group()
  if (world.pool && !islandGate) {
    const lines = new T.LineBasicMaterial({
      color: 0x152038,
      depthTest: false,
      transparent: true,
      opacity: 0.55,
    })
    root.traverse((o) => {
      if (!(o instanceof T.Mesh) || o === water || o.geometry.type === 'TorusGeometry') return
      const edges = new T.LineSegments(new T.EdgesGeometry(o.geometry, 12), lines)
      edges.renderOrder = 10
      overlay.add(edges)
      supports.push(() => {
        if (overlay.visible) {
          o.updateWorldMatrix(true, false)
          edges.matrixAutoUpdate = false
          edges.matrix.copy(root.matrixWorld).invert().multiply(o.matrixWorld)
          edges.matrixWorldNeedsUpdate = true
        }
      })
    })
    overlay.visible = false
    root.add(overlay)
  }
  return { bodies, supports, overlay, animate: pool(root, c, world, water, bodies, islandGate) }
}
