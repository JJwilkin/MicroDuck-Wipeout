// Time lookup and pose interpolation over recorded frames. Pure math on the Replay arrays:
// lerp for position, slerp for rotation, nothing predicted past the last frame.

import type { Object3D } from 'three/webgpu'
import { Quaternion } from 'three/webgpu'

export interface Sample {
  /** Index of the frame at or before the time. */
  i: number
  /** Blend toward frame `i + 1`, 0 to 1. */
  a: number
}

/** Finds the frames around `t`, clamped to the recording. `hint` speeds up forward play. */
export function sampleAt(times: ArrayLike<number>, t: number, hint = 0): Sample {
  const last = times.length - 1
  if (last < 0) return { i: 0, a: 0 }
  if (t <= times[0]) return { i: 0, a: 0 }
  if (t >= times[last]) return { i: last, a: 0 }
  let i = Math.min(Math.max(hint, 0), last - 1)
  if (times[i] > t || times[i + 1] <= t) {
    let lo = 0
    let hi = last
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (times[mid] <= t) lo = mid
      else hi = mid
    }
    i = lo
  }
  const span = times[i + 1] - times[i]
  return { i, a: span > 0 ? (t - times[i]) / span : 0 }
}

const qa = new Quaternion()
const qb = new Quaternion()

/**
 * Places `target` at body `body` of a flat pose row (7 numbers per body: x, y, z, qw, qx,
 * qy, qz), blended toward the next row. Recorded quaternions are rounded, so they are
 * renormalised: an Object3D given a non-unit quaternion would draw a slightly scaled body. Contract coordinates are used unchanged; the caller
 * parents `target` under the z-up course group.
 */
export function applyPose(target: Object3D, row: ArrayLike<number>, next: ArrayLike<number> | undefined, a: number, body: number): void {
  const o = body * 7
  if (!next || a === 0) {
    target.position.set(row[o], row[o + 1], row[o + 2])
    target.quaternion.set(row[o + 4], row[o + 5], row[o + 6], row[o + 3]).normalize()
    return
  }
  target.position.set(
    row[o] + (next[o] - row[o]) * a,
    row[o + 1] + (next[o + 1] - row[o + 1]) * a,
    row[o + 2] + (next[o + 2] - row[o + 2]) * a,
  )
  qa.set(row[o + 4], row[o + 5], row[o + 6], row[o + 3]).normalize()
  qb.set(next[o + 4], next[o + 5], next[o + 6], next[o + 3]).normalize()
  target.quaternion.slerpQuaternions(qa, qb, a).normalize()
}
