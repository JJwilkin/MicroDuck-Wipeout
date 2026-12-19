// The centreline of a course that curves. A port of duck_rl/track.py.
//
// Course x is the distance along the centreline and y the offset to its left. A `bend` turns by
// `size` degrees (positive to the left) over its `length`; the start is the world origin facing
// +x, so a course with no bends has the same coordinates in both frames.
import { layout } from './scoring.js'

const DECK_TOP = 0.03
const MAX_PIECE_TURN = Math.PI / 2

/** Signed turn of a segment in radians (positive to the left). */
export const turnOf = (seg) => (seg.type === 'bend' ? (seg.size ?? 0) * (Math.PI / 180) : 0)

function advance(X, Y, h, k, s) {
  if (Math.abs(k) < 1e-9) return [X + s * Math.cos(h), Y + s * Math.sin(h), h]
  const h1 = h + k * s
  return [X + (Math.sin(h1) - Math.sin(h)) / k, Y - (Math.cos(h1) - Math.cos(h)) / k, h1]
}

/** Python's `%` on floats, so angles wrap the same way. */
const wrap = (a) => {
  const t = 2 * Math.PI, r = (a + Math.PI) % t
  return (r < 0 ? r + t : r) - Math.PI
}

function project(X, Y, PX, PY, h, k) {
  const dx = X - PX, dy = Y - PY
  if (Math.abs(k) < 1e-9) return [dx * Math.cos(h) + dy * Math.sin(h), -dx * Math.sin(h) + dy * Math.cos(h)]
  const r = 1 / k, cx = PX - r * Math.sin(h), cy = PY + r * Math.cos(h)
  const swept = wrap(Math.atan2(Y - cy, X - cx) - Math.atan2(PY - cy, PX - cx))
  return [swept * r, r - Math.sign(r) * Math.hypot(X - cx, Y - cy)]
}

export class Track {
  constructor(course) {
    this.course = course
    this.segs = layout(course)
    /** [x0, length, X, Y, heading, curvature] of each straight run or bend piece. */
    this.pieces = []
    /** World [X, Y, heading] at the start of each segment, then at the finish. */
    this.poses = []
    let X = this.segs.length ? this.segs[0].x0 : course.finish_x, Y = 0, h = 0
    for (const seg of this.segs) {
      this.poses.push([X, Y, h])
      const turn = turnOf(seg), n = Math.max(1, Math.ceil(Math.abs(turn) / MAX_PIECE_TURN))
      const step = seg.length / n, k = turn / seg.length
      for (let i = 0; i < n; i++) {
        this.pieces.push([seg.x0 + i * step, step, X, Y, h, k]);
        [X, Y, h] = advance(X, Y, h, k, step)
      }
    }
    this.poses.push([X, Y, h])
    this.curved = this.segs.some((s) => turnOf(s) !== 0)
  }

  /** World [X, Y, heading] of segment `i`'s start; `segments.length` is the finish. */
  start(i) {
    return this.poses[i]
  }

  /** World [X, Y, heading] of course point (x, y). */
  at(x, y = 0) {
    const [x0, , PX, PY, ph, k] = this.piece(x)
    const [X, Y, h] = advance(PX, PY, ph, k, x - x0)
    return [X - y * Math.sin(h), Y + y * Math.cos(h), h]
  }

  /** Turn per metre (rad/m, positive to the left) of the centreline at `x`. */
  curvature(x) {
    return this.piece(x)[5]
  }

  piece(x) {
    if (!this.pieces.length || x < this.pieces[0][0]) {
      const first = this.pieces[0] ?? [this.course.finish_x, 0, ...this.poses.at(-1), 0]
      return [first[0], 0, first[2], first[3], first[4], 0]
    }
    for (const p of this.pieces) if (x < p[0] + p[1]) return p
    const [X, Y, h] = this.poses.at(-1)
    return [this.course.finish_x, 0, X, Y, h, 0]
  }

  ground(x) {
    for (const s of this.segs)
      if (x >= s.x0 && x < s.x1) {
        const rise = s.type === 'slope' ? s.size : s.type === 'bend' ? s.rate ?? 0 : 0
        return DECK_TOP + s.base + rise * (x - s.x0)
      }
    const last = this.segs.at(-1)
    const finish = last ? last.base + (last.type === 'slope' ? last.size * last.length
      : last.type === 'bend' ? (last.rate ?? 0) * last.length : last.type === 'gap' ? last.size : 0) : 0
    return DECK_TOP + (x >= this.course.finish_x ? finish : 0)
  }

  /**
   * Course {x, y, yaw} of a world point: x along the centreline, y to its left, yaw relative to
   * it. The nearest piece wins, counting height, so a course over itself maps to the right level.
   */
  toCourse(X, Y, Z, yaw) {
    if (!this.curved) return { x: X, y: Y, yaw }
    let best = null
    for (const [x0, length, PX, PY, h, k] of this.pieces) {
      const [along, y] = project(X, Y, PX, PY, h, k)
      const u = Math.min(Math.max(along, 0), length), x = x0 + along
      const err = (x - (x0 + u)) ** 2 + y * y + (Z - this.ground(x0 + u)) ** 2
      if (!best || err < best[0]) best = [err, x, y, h + k * u]
    }
    const [X0, Y0, h0] = this.poses[0], [X1, Y1, h1] = this.poses.at(-1)
    const ends = [[true, X0, Y0, h0, this.segs.length ? this.segs[0].x0 : 0],
      [false, X1, Y1, h1, this.course.finish_x]]
    for (const [before, PX, PY, h, xs] of ends) {
      const dx = X - PX, dy = Y - PY
      const along = dx * Math.cos(h) + dy * Math.sin(h), across = -dx * Math.sin(h) + dy * Math.cos(h)
      if (before ? along > 0 : along < 0) continue
      const x = xs + along, err = across * across + (Z - this.ground(x)) ** 2
      if (err < best[0]) best = [err, x, across, h]
    }
    return { x: best[1], y: best[2], yaw: wrap(yaw - best[3]) }
  }
}
