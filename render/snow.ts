import type { Replay } from './types'
import { elevation } from './course'
import { track } from './track'

// Both spray and skid audio follow recorded ankle motion near the ice.
// Ignore feet lifted for a step and never change the simulated poses.
export function slidingFoot(run: Replay, duck: number, f: number) {
  if (f < 1 || run.ducks[duck].ghost) return
  const row = run.frames.ducks[duck][f],
    last = run.frames.ducks[duck][f - 1]
  const dt = run.frames.t[f] - run.frames.t[f - 1]
  for (const name of ['ankle_left', 'ankle_right']) {
    const k = run.ducks[duck].bodies.indexOf(name) * 7
    if (k < 0 || Math.hypot(row[k] - last[k], row[k + 1] - last[k + 1]) < 0.11 * dt) continue
    const { x, y } = track(run.course).locate(row[k], row[k + 1])
    let start = run.course.deck.runup
    for (const s of run.course.segments) {
      if (x >= start && x < start + s.length && (s.type === 'slick' || (s.surface?.friction ?? 1) < 0.3)) {
        const z =
          run.course.deck.top_z + elevation(run.course, x) + (s.type === 'slick' ? (s.rate ?? 0) * y : 0)
        if (row[k + 2] - z < 0.032 && row[k + 2] >= z && Math.abs(y) <= run.course.deck.half_width)
          return { x: row[k], y: row[k + 1], z }
      }
      start += s.length
    }
  }
}
