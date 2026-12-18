// Builds everything on a course that is not a duck: deck, segments, gates and the moving
// obstacles with their supports. Collision-bearing geometry is drawn at CourseSpec sizes
// and, for moving bodies, at recorded poses; supports are decoration that follows them.

import * as THREE from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { CourseSpec } from '../contracts'
import { applyPose } from '../timeline'
import type { MaterialLibrary } from '../world/materials'
import type { ModelLibrary } from '../world/models'
import type { ModelRef, WorldPack } from '../world/types'
import {
  BALL, PADDLE, SWEEPER, deckExtent, endDecks, movingBodies, segmentLayouts, staticParts,
  type Box, type MovingBody, type Shape,
} from './layout'
import { boxMesh, capsuleAlongX, cylinderGeometry, decalChevron, decalRect, shadowed, shapeGeometry } from './shapes'

const PAINT_LIFT = 0.0005
const EDGE_STRIPE = { inset: 0.006, width: 0.014 }
const POOL_FLOOR_BELOW_WATER = 0.3

export interface Footprint {
  rects: { x0: number; x1: number; y0: number; y1: number }[]
  discs: { x: number; y: number; r: number }[]
}

export interface ObstacleView {
  body: MovingBody
  /** The group posed from the replay. Holds the skin of the collision shapes. */
  group: THREE.Group
  /** Moves supports to match the posed group. */
  follow?: () => void
}

export interface CourseView {
  root: THREE.Group
  obstacles: Map<string, ObstacleView>
  overlay: THREE.Group
  footprint: Footprint
  /** Poses every obstacle from a frame row, in `names` order. */
  pose(names: string[], row: ArrayLike<number>, next: ArrayLike<number> | undefined, a: number): void
}

const isModel = (ref: unknown): ref is ModelRef => typeof ref === 'object' && ref !== null && 'model' in ref

class Paint {
  private readonly layers = new Map<string, THREE.BufferGeometry[]>()
  add(material: string | undefined, geometry: THREE.BufferGeometry): void {
    if (!material) return
    this.layers.set(material, [...(this.layers.get(material) ?? []), geometry.toNonIndexed()])
  }
  build(materials: MaterialLibrary): THREE.Group {
    const group = new THREE.Group()
    for (const [name, geometries] of this.layers) {
      const material = materials.get(name).clone()
      material.polygonOffset = true
      material.polygonOffsetFactor = -2
      material.polygonOffsetUnits = -2
      material.side = THREE.DoubleSide
      const mesh = new THREE.Mesh(mergeGeometries(geometries), material)
      mesh.receiveShadow = true
      group.add(mesh)
    }
    return group
  }
}

export function buildCourse(course: CourseSpec, world: WorldPack, materials: MaterialLibrary, models: ModelLibrary): CourseView {
  const root = new THREE.Group()
  root.name = `course:${course.name}`
  const { top_z: top, half_width: half } = course.deck
  const deck = world.deck
  const skins = world.segments
  const bevel = deck.bevel_m ?? 0.002
  const paint = new Paint()
  const footprint: Footprint = { rects: [], discs: [] }
  const deckSide = materials.get(deck.side)
  const deckTop = materials.get(deck.top)
  const layouts = segmentLayouts(course)
  const parts = staticParts(course)
  const floorZ = course.water_z - (world.water.depth_m ?? POOL_FLOOR_BELOW_WATER)

  const walkway = (box: Box, topMaterial: THREE.Material, sideMaterial: THREE.Material = deckSide): void => {
    root.add(boxMesh(box, [sideMaterial, topMaterial], bevel))
    const [x, y] = box.pos
    footprint.rects.push({ x0: x - box.size[0] / 2, x1: x + box.size[0] / 2, y0: y - box.size[1] / 2, y1: y + box.size[1] / 2 })
  }
  const edgeStripes = (x0: number, x1: number, halfWidth: number, z: number): void => {
    for (const side of [1, -1]) {
      const outer = side * (halfWidth - EDGE_STRIPE.inset)
      const inner = side * (halfWidth - EDGE_STRIPE.inset - EDGE_STRIPE.width)
      paint.add(deck.edge, decalRect(x0 + 0.004, x1 - 0.004, Math.min(inner, outer), Math.max(inner, outer), z + PAINT_LIFT))
    }
  }
  const chevrons = (x0: number, x1: number, z: number, width = 0.07): void => {
    const count = Math.max(1, Math.round((x1 - x0) / 0.3))
    for (let k = 0; k < count; k++) {
      paint.add(deck.marks, decalChevron(x0 + ((k + 0.5) * (x1 - x0)) / count, 0, z + PAINT_LIFT, width, width * 0.45, 0.012))
    }
  }

  const ends = endDecks(course)
  for (const box of [ends.start, ends.finish]) {
    walkway(box, deckTop)
    edgeStripes(box.pos[0] - box.size[0] / 2, box.pos[0] + box.size[0] / 2, half, top)
  }

  for (const layout of layouts) {
    const { segment, x0, x1, index } = layout
    const size = segment.size ?? 0
    for (const part of parts[index]) {
      const { box, k = 0 } = part
      if (part.role === 'deck') {
        const flatTop = segment.type === 'slick' ? materials.get(skins.slick.top)
          : materials.has(skins.flat?.top) && segment.type === 'flat' ? materials.get(skins.flat.top) : deckTop
        walkway(box, flatTop)
      } else if (part.role === 'beam') {
        walkway(box, materials.has(skins.beam.top) ? materials.get(skins.beam.top) : deckTop,
          materials.has(skins.beam.side) ? materials.get(skins.beam.side) : deckSide)
      } else if (part.role === 'step') {
        root.add(boxMesh(box, materials.cycle(skins.steps.treads, k), bevel))
        const stepTop = box.pos[2] + box.size[2] / 2
        for (const end of [-1, 1]) {
          const edge = box.pos[0] + (end * box.size[0]) / 2
          paint.add(skins.steps.nosing, decalRect(Math.min(edge, edge - end * 0.008), Math.max(edge, edge - end * 0.008), -half + 0.004, half - 0.004, stepTop + PAINT_LIFT))
        }
      } else if (part.role === 'ramp_slope') {
        root.add(boxMesh(box, materials.get(skins.ramp.slope), bevel))
        if (skins.ramp.grip) {
          const stripes = Math.floor(box.size[0] / 0.03)
          const lines: THREE.BufferGeometry[] = []
          for (let s = 1; s < stripes; s++) {
            const along = -box.size[0] / 2 + (s * box.size[0]) / stripes
            lines.push(decalRect(along - 0.003, along + 0.003, -half + 0.03, half - 0.03, box.size[2] / 2 + PAINT_LIFT))
          }
          const grip = mergeGeometries(lines).rotateY(box.pitch ?? 0).translate(...box.pos)
          paint.add(skins.ramp.grip, grip)
        }
      } else if (part.role === 'ramp_top') {
        root.add(boxMesh(box, materials.get(skins.ramp.top), bevel))
      } else if (part.role === 'rubble') {
        const columns = Math.floor((2 * half) / 0.05 + 1e-9)
        root.add(boxMesh(box, materials.cycle(skins.rubble.blocks, Math.floor(k / columns) + (k % columns)), Math.min(bevel, 0.0015)))
      } else if (part.role === 'pad') {
        root.add(boxMesh(box, materials.cycle(skins.bouncy.pads, k), 0.004))
        if (skins.bouncy.rings) {
          const padTop = box.pos[2] + box.size[2] / 2 + PAINT_LIFT
          for (const y of [-half * 0.55, 0, half * 0.55]) {
            paint.add(skins.bouncy.rings, new THREE.RingGeometry(0.028, 0.034, 40).translate(box.pos[0], y, padTop))
          }
        }
      }
    }

    if (segment.type === 'ramp') {
      // Fill under the slope slabs so the ramp reads as one solid wedge. The fill stays
      // strictly below the slabs' walking surfaces.
      const run = segment.length / 3
      const rise = run * size
      const fill = new THREE.Shape()
      fill.moveTo(0, 0)
      fill.lineTo(run, rise - 0.004)
      fill.lineTo(2 * run, rise - 0.004)
      fill.lineTo(3 * run, 0)
      fill.closePath()
      const wedge = new THREE.ExtrudeGeometry(fill, { depth: 2 * half - 0.004, bevelEnabled: false })
        .rotateX(Math.PI / 2).translate(x0, half - 0.002, top)
      root.add(shadowed(new THREE.Mesh(wedge, materials.get(skins.ramp.top))))
    }

    if (segment.type === 'beam') {
      edgeStripes(x0, x1, size, top)
      chevrons(x0, x1, top, Math.min(0.05, size * 0.9))
    } else if (segment.type === 'flat') {
      edgeStripes(x0, x1, half, top)
      if (segment.length >= 0.25) chevrons(x0, x1, top)
    } else if (segment.type === 'slick') {
      edgeStripes(x0, x1, half, top)
      if (skins.slick.streaks) {
        // Short streaks at fixed pseudo-random spots: a wet, skiddy read from a distance.
        for (let s = 0; s < 14; s++) {
          const u = (s * 0.618034) % 1
          const v = (s * 0.754878) % 1
          const sx = x0 + 0.04 + u * (segment.length - 0.14)
          const sy = -half + 0.05 + v * (2 * half - 0.1)
          paint.add(skins.slick.streaks, decalRect(sx, sx + 0.03 + 0.05 * ((s * 0.37) % 1), sy, sy + 0.004, top + PAINT_LIFT))
        }
      }
    } else if (segment.type !== 'turntable' && segment.type !== 'bouncy' && segment.type !== 'rubble' && segment.type !== 'steps' && segment.type !== 'ramp') {
      edgeStripes(x0, x1, half, top)
    }
  }

  // Start and finish.
  const gate = (x: number, def: typeof world.start, checker: boolean): void => {
    if (checker) {
      const cell = 0.02
      for (let row = 0; row < 2; row++) {
        for (let c = 0; c < Math.round((2 * half) / cell); c++) {
          if ((row + c) % 2 === 0) paint.add(def.line, decalRect(x + (row - 1) * cell, x + row * cell, -half + c * cell, -half + (c + 1) * cell, top + PAINT_LIFT * 2))
        }
      }
    } else {
      paint.add(def.line, decalRect(x - 0.008, x + 0.008, -half + 0.004, half - 0.004, top + PAINT_LIFT * 2))
    }
    if (def.model) {
      const arch = models.instance(def.model)
      arch.position.set(x, 0, course.water_z)
      root.add(arch)
    }
  }
  gate(0, world.start, false)
  gate(course.finish_x, world.finish, true)

  // Distance marks every half metre on plain deck.
  for (const layout of layouts) {
    if (layout.segment.type !== 'flat') continue
    for (let m = Math.ceil(layout.x0 / 0.5) * 0.5; m < layout.x1 - 0.02; m += 0.5) {
      if (m <= layout.x0 + 0.02) continue
      for (const side of [1, -1]) paint.add(deck.marks, decalRect(m - 0.003, m + 0.003, side * (half - 0.06), side * (half - 0.026), top + PAINT_LIFT))
    }
  }

  // Moving obstacles.
  const obstacles = new Map<string, ObstacleView>()
  const overlay = new THREE.Group()
  overlay.name = 'collision-overlay'
  overlay.visible = false
  const wire = new THREE.MeshBasicNodeMaterial({ color: 0xff00ff, wireframe: true, depthTest: false, transparent: true, opacity: 0.6 })
  const wireShape = (shape: Shape): THREE.Mesh => {
    const mesh = new THREE.Mesh(shapeGeometry(shape), wire)
    mesh.renderOrder = 100
    return mesh
  }
  for (const list of parts) for (const part of list) overlay.add(wireShape(part.box))
  overlay.add(wireShape(ends.start), wireShape(ends.finish))

  const skinOf = (ref: string | ModelRef, fallback: () => THREE.Object3D): THREE.Object3D =>
    isModel(ref) ? models.instance(ref.model) : fallback()

  for (const body of movingBodies(course)) {
    const group = new THREE.Group()
    group.name = body.name
    group.position.set(...body.home)
    const view: ObstacleView = { body, group }
    const [hx, hy, hz] = body.home
    const segment = course.segments[body.segment]

    if (body.kind === 'sweeper') {
      const skin = skins.sweeper
      const highZ = top + SWEEPER.highZ
      const lowZ = top + SWEEPER.lowZ
      // An arm model has its origin at the arm's root on the post axis; the built-in arm is
      // the collision capsule itself.
      const arm = (ref: string | ModelRef, z: number, toX: number, radius: number): THREE.Object3D => {
        if (isModel(ref)) {
          const model = models.instance(ref.model)
          model.position.z = z
          return model
        }
        return new THREE.Mesh(capsuleAlongX(0, toX, radius).translate(0, 0, z), materials.get(ref, 'local'))
      }
      group.add(shadowed(arm(skin.high, highZ, SWEEPER.reach, SWEEPER.highRadius)))
      group.add(shadowed(arm(skin.low, lowZ, -SWEEPER.reach, SWEEPER.lowRadius)))
      if (skin.bands) {
        const band = materials.get(skin.bands, 'local')
        for (const [x, z, r] of [[SWEEPER.reach - 0.035, highZ, SWEEPER.highRadius], [SWEEPER.reach - 0.06, highZ, SWEEPER.highRadius], [0.05, highZ, SWEEPER.highRadius], [-(SWEEPER.reach - 0.03), lowZ, SWEEPER.lowRadius], [-(SWEEPER.reach - 0.05), lowZ, SWEEPER.lowRadius]]) {
          const ring = new THREE.Mesh(new THREE.CylinderGeometry(r + 0.0008, r + 0.0008, 0.009, 24, 1, true).rotateZ(Math.PI / 2).translate(x, 0, z), band)
          group.add(shadowed(ring))
        }
      }
      // The hubs turn with the arms; the post stands still.
      const cap = materials.get(skin.cap ?? skin.post, 'local')
      group.add(shadowed(new THREE.Mesh(cylinderGeometry(0.03, 0.03, 32).translate(0, 0, highZ + 0.012), cap)))
      group.add(shadowed(new THREE.Mesh(cylinderGeometry(0.024, 0.026, 32).translate(0, 0, lowZ), cap)))
      const post = new THREE.Mesh(cylinderGeometry(SWEEPER.postRadius, SWEEPER.postTop, 24).translate(hx, hy, top + SWEEPER.postTop / 2), materials.get(skin.post))
      root.add(shadowed(post))
    } else if (body.kind === 'turntable') {
      const skin = skins.turntable
      const radius = segment.length / 2
      const disc = new THREE.Mesh(cylinderGeometry(radius, top, 96), [materials.get(skin.side, 'local'), materials.get(skin.top, 'local'), materials.get(skin.side, 'local')])
      group.add(shadowed(disc))
      const marks = new Paint()
      const spin = Math.sign(segment.size ?? 1) || 1
      const lift = top / 2 + PAINT_LIFT
      if (skin.marks) {
        marks.add(skin.marks, new THREE.RingGeometry(radius * 0.93, radius * 0.97, 96).translate(0, 0, lift))
        marks.add(skin.marks, new THREE.RingGeometry(radius * 0.36, radius * 0.39, 64).translate(0, 0, lift))
        // Arrows that point the way the disc turns.
        for (let k = 0; k < 6; k++) {
          const angle = (k * Math.PI) / 3
          const arrow = decalChevron(0, 0, lift, 0.05, 0.024, 0.012).rotateZ((spin * Math.PI) / 2).translate(radius * 0.66, 0, 0).rotateZ(angle)
          marks.add(skin.marks, arrow)
        }
      }
      if (skin.hub) marks.add(skin.hub, new THREE.CircleGeometry(radius * 0.16, 40).translate(0, 0, lift))
      const painted = marks.build(materials)
      group.add(painted)
      footprint.discs.push({ x: hx, y: hy, r: radius })
    } else if (body.kind === 'ball') {
      const skin = skins.swing_ball
      group.add(shadowed(skinOf(skin.ball, () => new THREE.Mesh(new THREE.SphereGeometry(BALL.radius, 48, 32).rotateX(Math.PI / 2), materials.get(skin.ball as string, 'local')))))
      // A straight track over the ball's line of travel: two posts in the water, a rail,
      // and a trolley with a rope that stays directly above the ball.
      const amplitude = Math.abs(segment.size ?? 0)
      const postY = Math.max(half + 0.07, amplitude + BALL.radius + 0.05)
      const railZ = hz + BALL.radius + 0.2
      const frame = materials.get(skin.frame)
      for (const side of [1, -1]) {
        const height = railZ + 0.02 - floorZ
        root.add(shadowed(new THREE.Mesh(cylinderGeometry(0.014, height, 20).translate(hx, side * postY, floorZ + height / 2), frame)))
      }
      root.add(shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.04, 2 * postY + 0.06, 0.03).translate(hx, 0, railZ + 0.015), materials.get(skin.beam ?? skin.frame))))
      const trolley = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.035, 0.018).translate(0, 0, railZ - 0.009), frame)
      const ropeLength = railZ - 0.018 - (hz + BALL.radius)
      const rope = new THREE.Mesh(cylinderGeometry(0.003, ropeLength, 8).translate(0, 0, hz + BALL.radius + ropeLength / 2), materials.get(skin.rope))
      const carriage = new THREE.Group()
      carriage.add(shadowed(trolley), shadowed(rope))
      root.add(carriage)
      view.follow = () => carriage.position.set(group.position.x, group.position.y, 0)
    } else {
      const skin = skins.pusher
      const side = body.side ?? 1
      group.add(shadowed(skinOf(skin.paddle, () => new THREE.Mesh(new THREE.BoxGeometry(...PADDLE.size), materials.get(skin.paddle as string, 'local')))))
      // A housing on a pile outside the deck and a rod that reaches to the paddle's back.
      const reach = Math.abs(segment.size ?? 0)
      const housingY = hy + side * (PADDLE.size[1] / 2 + 0.1)
      const housing = materials.get(skin.housing)
      root.add(shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.08, 0.1).translate(hx, housingY + side * 0.04, hz), housing)))
      const pileHeight = hz - 0.05 - floorZ
      root.add(shadowed(new THREE.Mesh(cylinderGeometry(0.018, pileHeight, 16).translate(hx, housingY + side * 0.04, floorZ + pileHeight / 2), housing)))
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 16), materials.get(skin.rod))
      rod.castShadow = true
      root.add(rod)
      view.follow = () => {
        const back = group.position.y + (side * PADDLE.size[1]) / 2
        const length = Math.max(Math.abs(housingY - back), 0.001)
        rod.scale.set(1, length, 1)
        rod.position.set(group.position.x, (housingY + back) / 2, group.position.z)
      }
      void reach
    }

    const shapes = new THREE.Group()
    for (const shape of body.shapes) shapes.add(wireShape(shape))
    group.add(shapes)
    shapes.visible = false
    shapes.name = 'collision-overlay'
    root.add(group)
    view.follow?.()
    obstacles.set(body.name, view)
  }

  root.add(paint.build(materials))
  root.add(overlay)

  const extent = deckExtent(course)
  root.userData.extent = extent

  return {
    root, obstacles, overlay, footprint,
    pose(names, row, next, a) {
      for (let n = 0; n < names.length; n++) {
        const view = obstacles.get(names[n])
        if (!view) continue
        applyPose(view.group, row, next, a, n)
        view.follow?.()
      }
    },
  }
}

/** Shows or hides the wireframes of every collision shape. */
export function setOverlay(view: CourseView, visible: boolean): void {
  view.overlay.visible = visible
  for (const obstacle of view.obstacles.values()) {
    const shapes = obstacle.group.getObjectByName('collision-overlay')
    if (shapes) shapes.visible = visible
  }
}
