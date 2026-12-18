// Set dressing: models a world places around the course. Decoration only. Pieces sit beside
// the deck, never on it; `check:world` rejects a pack that puts one over the walking surface.

import * as THREE from 'three/webgpu'
import type { CourseSpec } from '../contracts'
import { deckExtent } from '../course/layout'
import type { ModelLibrary } from './models'
import type { SetPiece } from './types'

export interface Placement {
  x: number
  y: number
  z: number
  yaw: number
  scale: number
  tint?: string
}

function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return s - Math.floor(s)
}

/** Every copy of a set piece on a course. Seeded by position in the list, so it is stable. */
export function placements(piece: SetPiece, pieceIndex: number, course: CourseSpec): Placement[] {
  const extent = deckExtent(course)
  const out: Placement[] = []
  if (piece.at) {
    const anchor = piece.at.anchor === 'start' ? 0 : piece.at.anchor === 'finish' ? course.finish_x : (extent.x0 + extent.x1) / 2
    out.push({
      x: anchor + piece.at.x, y: piece.at.y, z: course.water_z + (piece.at.z ?? 0),
      yaw: THREE.MathUtils.degToRad(piece.at.yaw_deg ?? 0), scale: piece.at.scale ?? 1, tint: piece.tints?.[0],
    })
  }
  if (piece.along) {
    const rule = piece.along
    const sides = rule.sides === 'left' ? [1] : rule.sides === 'right' ? [-1] : [1, -1]
    let n = 0
    for (const side of sides) {
      for (let x = extent.x0 + (rule.offset_m ?? 0) + (side < 0 ? rule.every_m / 2 : 0); x <= extent.x1 + 0.3; x += rule.every_m) {
        const seed = pieceIndex * 1000 + n
        const jitter = rule.jitter ?? {}
        out.push({
          x: x + (hash(seed) - 0.5) * 2 * (jitter.x ?? 0),
          y: side * (rule.y + (hash(seed + 0.3) - 0.5) * 2 * (jitter.y ?? 0)),
          z: course.water_z + (rule.z ?? 0),
          yaw: THREE.MathUtils.degToRad((rule.yaw_deg ?? 0) * side + (hash(seed + 0.6) - 0.5) * 2 * (jitter.yaw_deg ?? 0)),
          scale: (rule.scale ?? 1) * (1 + (hash(seed + 0.9) - 0.5) * 2 * (jitter.scale ?? 0)),
          tint: piece.tints?.[n % piece.tints.length],
        })
        n++
      }
    }
  }
  return out
}

export interface SetView {
  group: THREE.Group
  update(t: number): void
}

export function buildSet(pieces: SetPiece[] | undefined, course: CourseSpec, models: ModelLibrary): SetView {
  const group = new THREE.Group()
  group.name = 'set'
  const floating: { object: THREE.Object3D; z: number; phase: number }[] = []
  ;(pieces ?? []).forEach((piece, index) => {
    for (const place of placements(piece, index, course)) {
      const object = models.instance(piece.model, place.tint)
      object.position.set(place.x, place.y, place.z)
      object.rotation.z = place.yaw
      object.scale.setScalar(place.scale)
      group.add(object)
      if (piece.floats) floating.push({ object, z: place.z, phase: hash(place.x * 3.1 + place.y) * 6.28 })
    }
  })
  return {
    group,
    update(t) {
      for (const float of floating) {
        float.object.position.z = float.z + Math.sin(t * 1.4 + float.phase) * 0.003
        float.object.rotation.x = Math.sin(t * 1.1 + float.phase) * 0.03
        float.object.rotation.y = Math.cos(t * 0.9 + float.phase) * 0.03
      }
    },
  }
}
