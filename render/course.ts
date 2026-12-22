import { pool } from './pool'
import * as T from 'three/webgpu'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Course, Segment, World } from './types'
import { rubble } from './rubble'
import { track, turn, type Pose } from './track'

function rise({ type, length, size = 0, rate = 0 }: Segment) {
  return type === 'slope' ? size * length : type === 'gap' ? size : type === 'bend' ? rate * length : 0
}

// A continuous camera rail bridges open water. No mesh is placed inside a gap.
// x is measured along the course, as in track.ts.
export function elevation(c: Course, x = c.finish_x) {
  let z = 0,
    start = c.deck.runup
  for (const segment of c.segments) {
    if (x <= start) break
    z += rise(segment) * Math.min(1, (x - start) / segment.length)
    start += segment.length
  }
  return z
}

export function course(root: T.Group, c: Course, world: World, islandGate?: string) {
  const { top_z: top, half_width: w, runup, runout } = c.deck
  let z = top
  const ice = world.snow ? world.skins.slick : '#359cf6'
  const s = world.skins,
    white = '#ffffff',
    random = rubble(c.seed)
  const line = track(c)
  // Parts are built as on a straight course, then each segment's group turns with the course.
  // Straight courses need no extra groups.
  let here = root,
    movingSupports = new T.Group()
  root.add(movingSupports)
  function place(pose: Pose, start: number) {
    if (!line.curved) return
    here = new T.Group()
    here.name = 'segment'
    here.rotation.z = pose.heading
    here.position.set(pose.x - start * Math.cos(pose.heading), pose.y - start * Math.sin(pose.heading), 0)
    movingSupports = new T.Group()
    here.add(movingSupports)
    root.add(here)
  }
  /** Where a moving body sits across the segment it belongs to. */
  const across = (body: T.Object3D, frame: T.Group) =>
    (body.position.y - frame.position.y) * Math.cos(frame.rotation.z) -
    (body.position.x - frame.position.x) * Math.sin(frame.rotation.z)
  // Bends a part built along x from `start` round an arc.
  let arc: { start: number; curve: number } | undefined
  function bendAlong(g: T.BufferGeometry, x: number, y: number, h: number) {
    const { start, curve } = arc!
    const p = g.translate(x, y, h).getAttribute('position')
    for (let i = 0; i < p.count; i++) {
      const angle = curve * (p.getX(i) - start),
        radius = 1 / curve - p.getY(i)
      p.setXY(i, start + radius * Math.sin(angle), 1 / curve - radius * Math.cos(angle))
    }
    g.computeVertexNormals()
  }
  const pieces = (l: number) => (arc ? Math.max(1, Math.ceil(l / 0.025)) : 1)
  const bodies = new Map<string, T.Group>(),
    supports: (() => void)[] = []
  const materials = new Map<string, T.MeshStandardMaterial>()
  function part(g: T.BufferGeometry, color: string, x: number, y: number, h: number, parent = here) {
    if (!materials.has(color))
      materials.set(
        color,
        new T.MeshStandardMaterial({ color, roughness: color === s.slick || color === ice ? 0.08 : 0.56 }),
      )
    const mesh = new T.Mesh(g, materials.get(color))
    if (arc) bendAlong(g, x, y, h)
    else mesh.position.set(x, y, h)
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
    parent = here,
    r = 0,
  ) {
    return part(
      r ? new RoundedBoxGeometry(l, d, b, 2, r) : new T.BoxGeometry(l, d, b, pieces(l)),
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
  function deck(x: number, l: number, width = w, color = s.flat, grade = 0, bank = 0, walls = 0) {
    const height = z - c.water_z + 0.02
    const level = (u: number, v: number) => grade * (u + l / 2) + bank * v
    const slab =
      arc || grade || bank
        ? new T.BoxGeometry(l, 2 * width, height, pieces(l))
        : new RoundedBoxGeometry(l, 2 * width, height, 2, 0.002)
    if (grade || bank) {
      // Keep the foot of the wedge submerged and shear just its walking face.
      const vertices = slab.getAttribute('position')
      for (let i = 0; i < vertices.count; i++) {
        const h = vertices.getZ(i)
        if (h > 0) vertices.setZ(i, h + level(vertices.getX(i), vertices.getY(i)))
      }
      slab.computeVertexNormals()
    }
    part(slab, color, x, 0, z - height / 2)
    function paint(
      u: number,
      v: number,
      length: number,
      depth: number,
      tint: string,
      angle = 0,
      lift = 0.00035,
    ) {
      const g = new T.BoxGeometry(length, depth, 0.0002, pieces(length)).rotateZ(angle)
      if (grade || bank) g.applyMatrix4(new T.Matrix4().makeShear(0, grade, 0, bank, 0, 0))
      return part(g, tint, u, v, z + level(u - x, v) + lift)
    }
    for (const d of [-1, 1]) {
      const y = d * (width - 0.01)
      paint(x, y, l, 0.015, world.pool ? s.start : s.deck)
      if (world.pool) {
        for (let j = Math.ceil((x - l / 2 + 0.004) * 10); j < (x + l / 2 - 0.004) * 10; j++)
          paint(j / 10, y, 0.008, 0.012, white, 0, 0.0006)
        box(x, d * (width + 0.004), c.water_z + 0.0006, l, 0.009, 0.001, world.pool.foam)
      }
      if (walls && arc) {
        const rail = new T.BoxGeometry(l, 0.012, walls, pieces(l))
        rail.applyMatrix4(new T.Matrix4().makeShear(0, grade, 0, 0, 0, 0))
        part(rail, s.deck, x, d * (width - 0.006), z + (grade * l) / 2 + walls / 2)
      } else if (walls) {
        const angle = Math.atan(grade)
        box(
          x - (Math.sin(angle) * walls) / 2,
          d * (width - 0.006),
          z + (grade * l) / 2 + (Math.cos(angle) * walls) / 2,
          l * Math.hypot(1, grade),
          0.012,
          walls,
          s.deck,
        ).rotation.y = -angle
      }
    }
    if (world.snow && color === world.snow.packed) {
      // Thin parallel grooming grooves distinguish compacted snow from rock.
      for (let v = 0.018; v < width - 0.016; v += 0.024)
        for (const sign of [-1, 1]) paint(x, v * sign, l, 0.003, '#bdd8ed')
    }
    if (color === s.slick && !world.snow) {
      for (let j = 1; j < 6; j++) paint(x - l / 2 + (l * j) / 6, 0, 0.006, width, white, 0.51)
    } else if (color === ice) {
      for (let j = 1; j < 6; j++) {
        const u = x - l / 2 + (l * j) / 6
        paint(u, 0, 0.023, width * 1.3, '#9cefff', 0.34)
        paint(u + 0.024, 0, 0.005, width * 1.3, white, 0.34)
      }
    } else if (grade) {
      for (let i = 1; i < 5; i++)
        for (const d of [-1, 1]) paint(x - l / 2 + (l * i) / 5, d * 0.036, 0.012, 0.082, white, d * 0.49)
    }
  }
  const water =
    islandGate || world.snow
      ? null
      : part(new T.PlaneGeometry(c.finish_x + 30, 30), world.water, c.finish_x / 2, 0, c.water_z)
  if (water) water.castShadow = false
  deck((runup - 0.2) / 2, runup + 0.2)
  function stripe(x: number) {
    const color = x ? s.finish : s.start
    box(x, 0, z + 0.0003, 0.016, 2 * w, 0.0004, color)
    if (world.pool || world.snow) return
    const y = w + 0.075
    box(x, y, z + 0.18, 0.036, 0.038, 0.46, s.deck, here, 0.006)
    box(x, y, z + 0.35, 0.044, 0.046, 0.11, color, here, 0.008)
  }
  stripe(0)
  let start = runup
  c.segments.forEach((segment, i) => {
    const { type, length: l, size = 0, count = 0, surface, walls, rate = 0 } = segment
    const x = start + l / 2,
      p = 's' + i + '_'
    place(line.starts[i], start)
    if (turn(segment)) arc = { start, curve: turn(segment) / l }
    const icy = surface !== undefined && surface.friction < 0.3
    const color = icy
      ? ice
      : type === 'slope'
        ? s.ramp
        : type === 'gap'
          ? s.finish
          : type === 'bend'
            ? s.flat
            : s[type]
    if (type !== 'turntable' && type !== 'gap') {
      const packed = world.snow && surface && surface.friction < 0.8 && !icy && type !== 'slick'
      const tint = packed
        ? world.snow!.packed
        : icy || type === 'slope' || type === 'slick' || type === 'beam'
          ? color
          : s.flat
      deck(
        x,
        l,
        type === 'beam' ? size : w,
        tint,
        type === 'slope' ? size : type === 'bend' ? rate : 0,
        type === 'slick' ? rate : 0,
        walls,
      )
    }
    arc = undefined
    switch (type) {
      case 'gap':
        for (const d of [-1, 1]) {
          const edge = x + (d * l) / 2,
            lip = z + (d > 0 ? size : 0)
          box(edge, 0, lip - 0.009, 0.0005, 2 * w, 0.018, s.sweeper)
          for (let j = 0; j < 12; j++)
            box(
              edge + d * 0.013,
              -w + ((j + 0.5) * w) / 6,
              lip + 0.0004,
              0.026,
              w / 6,
              0.0006,
              j % 2 ? s.finish : s.deck,
            )
        }
        break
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
            here,
            0.005,
          )
        break
      case 'turntable': {
        const disc = moving(p + type)
        part(cylinder(l / 2, top), color, 0, 0, 0, disc)
        for (let j = 0; j < 6; j++) {
          const a = (j * Math.PI) / 3
          box(
            l * 0.37 * Math.cos(a),
            l * 0.37 * Math.sin(a),
            top / 2 + 0.0002,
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
        part(cylinder(0.008, top + 0.21), s.deck, 0, 0, (top + 0.21) / 2, arm)
        for (const d of [-1, 1]) {
          const h = top + (d > 0 ? 0.17 : 0.04),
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
      case 'snowball':
        // Balls roll across from the left edge; a drift on each edge marks where they cross.
        for (let j = 0; j < count; j++) {
          const bx = start + (l * (j + 1)) / (count + 1)
          part(new T.SphereGeometry(size, 32, 24), color, 0, 0, 0, moving(p + 'snow' + j))
          for (const d of [-1, 1]) box(bx, d * (w - 0.015), z + 0.006, 2 * size + 0.04, 0.03, 0.012, color)
        }
        break
      case 'swing_ball':
      case 'pusher':
        for (let j = 0; j < count; j++) {
          const bx = start + (l * (j + 1)) / (count + 1)
          if (type === 'swing_ball') {
            const ball = moving(p + 'ball' + j)
            part(new T.SphereGeometry(0.07, 32, 24), color, 0, 0, 0, ball)
            part(new T.TorusGeometry(0.069, 0.0015, 8, 40), s.finish, 0, 0, 0, ball)
            const rope = part(cylinder(0.002, 0.24), s.deck, bx, 0, z + 0.25, movingSupports)
            const frame = here
            supports.push(() => {
              rope.position.y = across(ball, frame)
            })
            box(bx, 0, z + 0.37, 0.015, 2 * w + 0.2, 0.016, s.deck)
            box(bx, w + 0.1, z + 0.16, 0.014, 0.014, 0.44, s.deck)
          } else {
            const paddle = moving(p + 'paddle' + j),
              y = (j % 2 ? -1 : 1) * (w + 0.105)
            box(0, 0, 0, 0.1, 0.04, 0.14, color, paddle, 0.004)
            box(bx, y, z + 0.06, 0.08, 0.068, 0.17, s.deck, here, 0.005)
            const rod = box(bx, y, z + 0.07, 0.018, 1, 0.018, s.deck, movingSupports)
            const frame = here
            supports.push(() => {
              const face = across(paddle, frame)
              rod.position.y = (y + face) / 2
              rod.scale.y = Math.abs(y - face)
            })
          }
        }
    }
    start += l
    z += rise(segment)
  })
  place(line.finish, c.finish_x)
  deck(c.finish_x + runout / 2, runout)
  stripe(c.finish_x)
  const overlay = new T.Group()
  if ((world.pool || world.snow) && !islandGate) {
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
  return { bodies, supports, overlay, animate: pool(root, c, world, water, bodies, z - top, islandGate) }
}
