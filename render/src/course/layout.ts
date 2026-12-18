// Where everything on a course sits, from the CourseSpec numbers alone. No three.js here:
// these are plain shapes in contract coordinates (metres, z up, x down the course), so the
// same list feeds the default geometry, the world skins and the collision overlay.

import type { CourseSpec, Segment } from '../contracts'
import { PyRandom } from './pyrandom'

/** The deck starts this far behind x = 0 (contracts/README.md). */
export const DECK_START_X = -0.2

export const SWEEPER = { reach: 0.27, highZ: 0.17, highRadius: 0.018, lowZ: 0.04, lowRadius: 0.012, postRadius: 0.015, postTop: 0.2 }
export const BALL = { radius: 0.07, centreZ: 0.13 }
export const PADDLE = { size: [0.1, 0.04, 0.14] as const, centreZ: 0.07, restGap: 0.03 }
export const BOUNCY = { thickness: 0.012, gap: 0.01 }
export const RUBBLE_CELL = 0.05
export const RAMP_SLAB = 0.01

export interface Box {
  shape: 'box'
  /** Centre. */
  pos: [number, number, number]
  /** Full extents along x, y, z before rotation. */
  size: [number, number, number]
  /** Rotation about the y axis, radians (MuJoCo euler "0 pitch 0"). */
  pitch?: number
}
export interface Cylinder {
  shape: 'cylinder'
  pos: [number, number, number]
  radius: number
  height: number
}
export interface Capsule {
  shape: 'capsule'
  from: [number, number, number]
  to: [number, number, number]
  radius: number
}
export interface Sphere {
  shape: 'sphere'
  pos: [number, number, number]
  radius: number
}
export type Shape = Box | Cylinder | Capsule | Sphere

export interface SegmentLayout {
  index: number
  segment: Segment
  x0: number
  x1: number
}

export function segmentLayouts(course: CourseSpec): SegmentLayout[] {
  let x = course.deck.runup
  return course.segments.map((segment, index) => {
    const layout = { index, segment, x0: x, x1: x + segment.length }
    x += segment.length
    return layout
  })
}

/** Part of a segment's static collision geometry, tagged so skins can dress each part. */
export interface StaticPart {
  role: 'deck' | 'step' | 'ramp_slope' | 'ramp_top' | 'rubble' | 'pad' | 'beam'
  box: Box
  /** Step level, pad index, or rubble cell index. */
  k?: number
}

function deckBox(course: CourseSpec, x0: number, length: number, halfWidth = course.deck.half_width): Box {
  const top = course.deck.top_z
  return { shape: 'box', pos: [x0 + length / 2, 0, top / 2], size: [length, 2 * halfWidth, top] }
}

/**
 * Static collision boxes per segment, mirroring the platform's course builder. The rubble
 * heights come from one generator seeded with `course.seed` and shared by every rubble
 * segment in order, as the builder draws them.
 */
export function staticParts(course: CourseSpec): StaticPart[][] {
  const { top_z: top, half_width: half } = course.deck
  const random = new PyRandom(course.seed)
  return segmentLayouts(course).map(({ segment, x0 }) => {
    const { type, length } = segment
    const size = segment.size ?? 0
    const count = segment.count ?? 0
    const parts: StaticPart[] = []
    if (type === 'beam') {
      parts.push({ role: 'beam', box: deckBox(course, x0, length, size) })
      return parts
    }
    if (type === 'turntable') return parts
    parts.push({ role: 'deck', box: deckBox(course, x0, length) })
    if (type === 'steps') {
      const depth = length / (2 * count + 1)
      for (let k = 0; k < count; k++) {
        const h = size * (k + 1)
        parts.push({
          role: 'step', k,
          box: { shape: 'box', pos: [x0 + length / 2, 0, top + h / 2], size: [length - depth * (2 * k + 1), 2 * half, h] },
        })
      }
    } else if (type === 'ramp') {
      const run = length / 3
      const angle = Math.atan(size)
      const rise = run * size
      const slopeLength = run / Math.cos(angle)
      const z = top + rise / 2 - RAMP_SLAB / 2
      parts.push({ role: 'ramp_slope', k: 0, box: { shape: 'box', pos: [x0 + run / 2, 0, z], size: [slopeLength, 2 * half, RAMP_SLAB], pitch: -angle } })
      parts.push({ role: 'ramp_slope', k: 1, box: { shape: 'box', pos: [x0 + 2.5 * run, 0, z], size: [slopeLength, 2 * half, RAMP_SLAB], pitch: angle } })
      parts.push({ role: 'ramp_top', box: { shape: 'box', pos: [x0 + 1.5 * run, 0, top + rise / 2], size: [run, 2 * half, rise] } })
    } else if (type === 'rubble') {
      const rows = Math.floor(length / RUBBLE_CELL + 1e-9)
      const columns = Math.floor((2 * half) / RUBBLE_CELL + 1e-9)
      for (let a = 0; a < rows; a++) {
        for (let b = 0; b < columns; b++) {
          const h = random.uniform(0.2, 1.0) * size
          parts.push({
            role: 'rubble', k: a * columns + b,
            box: {
              shape: 'box',
              pos: [x0 + RUBBLE_CELL * (a + 0.5), -half + RUBBLE_CELL * (b + 0.5), top + h / 2],
              size: [RUBBLE_CELL, RUBBLE_CELL, h],
            },
          })
        }
      }
    } else if (type === 'bouncy') {
      const pad = length / count
      for (let k = 0; k < count; k++) {
        parts.push({
          role: 'pad', k,
          box: { shape: 'box', pos: [x0 + pad * (k + 0.5), 0, top + BOUNCY.thickness / 2], size: [pad - 2 * BOUNCY.gap, 2 * half, BOUNCY.thickness] },
        })
      }
    }
    return parts
  })
}

/** The run-up and run-out deck boxes. */
export function endDecks(course: CourseSpec): { start: Box; finish: Box } {
  return {
    start: deckBox(course, DECK_START_X, course.deck.runup - DECK_START_X),
    finish: deckBox(course, course.finish_x, course.deck.runout),
  }
}

export interface MovingBody {
  name: string
  segment: number
  kind: 'sweeper' | 'turntable' | 'ball' | 'paddle'
  k: number
  /** Collision shapes in the body's own frame. */
  shapes: Shape[]
  /** Where the body rests (and, for a sweeper or turntable, stays). */
  home: [number, number, number]
  /** +1 when a paddle rests on the +y side, -1 on the -y side. */
  side?: 1 | -1
}

/** Moving obstacle bodies by the names a Replay uses, with their collision shapes. */
export function movingBodies(course: CourseSpec): MovingBody[] {
  const { top_z: top, half_width: half } = course.deck
  const bodies: MovingBody[] = []
  for (const { index, segment, x0 } of segmentLayouts(course)) {
    const { type, length } = segment
    const count = segment.count ?? 0
    if (type === 'sweeper') {
      bodies.push({
        name: `s${index}_sweeper`, segment: index, kind: 'sweeper', k: 0, home: [x0 + length / 2, 0, 0],
        shapes: [
          { shape: 'capsule', from: [0, 0, top + SWEEPER.highZ], to: [SWEEPER.reach, 0, top + SWEEPER.highZ], radius: SWEEPER.highRadius },
          { shape: 'capsule', from: [0, 0, top + SWEEPER.lowZ], to: [-SWEEPER.reach, 0, top + SWEEPER.lowZ], radius: SWEEPER.lowRadius },
        ],
      })
    } else if (type === 'turntable') {
      bodies.push({
        name: `s${index}_turntable`, segment: index, kind: 'turntable', k: 0, home: [x0 + length / 2, 0, top / 2],
        shapes: [{ shape: 'cylinder', pos: [0, 0, 0], radius: length / 2, height: top }],
      })
    } else if (type === 'swing_ball') {
      for (let k = 0; k < count; k++) {
        bodies.push({
          name: `s${index}_ball${k}`, segment: index, kind: 'ball', k,
          home: [x0 + (length * (k + 1)) / (count + 1), 0, top + BALL.centreZ],
          shapes: [{ shape: 'sphere', pos: [0, 0, 0], radius: BALL.radius }],
        })
      }
    } else if (type === 'pusher') {
      for (let k = 0; k < count; k++) {
        const side = k % 2 === 0 ? 1 : -1
        bodies.push({
          name: `s${index}_paddle${k}`, segment: index, kind: 'paddle', k, side,
          home: [x0 + (length * (k + 1)) / (count + 1), side * (half + PADDLE.restGap), top + PADDLE.centreZ],
          shapes: [{ shape: 'box', pos: [0, 0, 0], size: [...PADDLE.size] }],
        })
      }
    }
  }
  return bodies
}

/** Full deck extent along x, including run-up and run-out. */
export function deckExtent(course: CourseSpec): { x0: number; x1: number } {
  return { x0: DECK_START_X, x1: course.finish_x + course.deck.runout }
}
