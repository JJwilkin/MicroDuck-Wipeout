// The centre line of a course, from the formula in contracts/README.md ("Bends"). Course x runs
// along it and course y is the offset to its left. Straight courses have the same coordinates in
// both frames.
import type { Course, Segment } from './types'

export type Pose = { x: number; y: number; heading: number }
type Piece = Pose & { from: number; length: number; curve: number }

/** Signed turn of a segment in radians, positive to the left. */
export const turn = (s: Segment) => (s.type === 'bend' ? ((s.size ?? 0) * Math.PI) / 180 : 0)

function advance({ x, y, heading, curve }: Omit<Piece, 'from' | 'length'>, s: number): Pose {
  if (Math.abs(curve) < 1e-9) return { x: x + s * Math.cos(heading), y: y + s * Math.sin(heading), heading }
  const end = heading + curve * s
  return {
    x: x + (Math.sin(end) - Math.sin(heading)) / curve,
    y: y - (Math.cos(end) - Math.cos(heading)) / curve,
    heading: end,
  }
}

function build(c: Course) {
  const pieces: Piece[] = [{ from: 0, length: c.deck.runup, x: 0, y: 0, heading: 0, curve: 0 }]
  let from = c.deck.runup,
    pose: Pose = { x: from, y: 0, heading: 0 }
  const starts: Pose[] = []
  for (const s of c.segments) {
    starts.push(pose)
    const piece = { ...pose, from, length: s.length, curve: turn(s) / s.length }
    pieces.push(piece)
    pose = advance(piece, s.length)
    from += s.length
  }
  const finish = pose
  pieces.push({ ...finish, from: c.finish_x, length: Infinity, curve: 0 })
  return {
    /** Start pose of each segment, and the finish line's. */
    starts,
    finish,
    curved: c.segments.some((s) => turn(s) !== 0),
    /** World pose of course point (x, y). */
    at(x: number, y = 0): Pose {
      const piece = pieces.filter((p) => x >= p.from).at(-1) ?? pieces[0]
      const p = advance(piece, x - piece.from)
      return { x: p.x - y * Math.sin(p.heading), y: p.y + y * Math.cos(p.heading), heading: p.heading }
    },
    /** Course {x, y} of the world point, on whichever piece passes closest to it. */
    locate(X: number, Y: number) {
      let best = { x: X, y: Y },
        gap = Infinity
      for (const [i, p] of pieces.entries()) {
        const dx = X - p.x,
          dy = Y - p.y
        let along = dx * Math.cos(p.heading) + dy * Math.sin(p.heading),
          y = dy * Math.cos(p.heading) - dx * Math.sin(p.heading)
        if (Math.abs(p.curve) > 1e-9) {
          const r = 1 / p.curve
          // Angle swept round the bend's centre, measured from the middle of the bend.
          const half = (p.length * p.curve) / 2
          const swept = Math.atan2(Math.sign(r) * along, Math.sign(r) * (r - y))
          along = (half + Math.atan2(Math.sin(swept - half), Math.cos(swept - half))) * r
          y =
            r -
            Math.sign(r) * Math.hypot(X - p.x + r * Math.sin(p.heading), Y - p.y - r * Math.cos(p.heading))
        }
        const s = Math.min(Math.max(along, i ? 0 : -Infinity), p.length)
        const distance = Math.hypot(along - s, y)
        if (distance < gap - 1e-9) {
          gap = distance
          best = { x: p.from + s, y }
        }
      }
      return best
    },
  }
}

const tracks = new WeakMap<Course, ReturnType<typeof build>>()
export function track(course: Course) {
  let line = tracks.get(course)
  if (!line) tracks.set(course, (line = build(course)))
  return line
}
