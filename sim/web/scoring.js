// Scores one course run from its course and sampled trunk path.
// A port of duck_rl/scoring.py, so the game and the Judgment judge agree.
const DECK_TOP = 0.03, HALF = 0.22, RUNUP = 0.35, FALL_CLEARANCE = 0.07

/** Each segment with its start and end x and its base height above the deck top (`base`). */
export function layout(course) {
  let x = RUNUP, z = 0
  return course.segments.map((s) => {
    const seg = { ...s, x0: x, x1: x + s.length, base: z }
    x += s.length
    if (s.type === 'slope') z += s.size * s.length
    else if (s.type === 'bend') z += (s.rate ?? 0) * s.length
    else if (s.type === 'gap') z += s.size
    return seg
  })
}

function halfWidth(segs, x) {
  for (const s of segs)
    if (x >= s.x0 && x < s.x1) {
      if (s.type === 'beam') return s.size
      if (s.type === 'turntable') return s.length / 2
    }
  return HALF
}

/**
 * Height of the walkable surface at (x, y), and whether only water is under it (a gap's lower
 * lip). A banked slick sheet is level with the deck on the centre line.
 */
export function surface(course, segs, x, y) {
  for (const s of segs)
    if (x >= s.x0 && x < s.x1) {
      if (s.type === 'slope') return { z: DECK_TOP + s.base + s.size * (x - s.x0), gap: false }
      if (s.type === 'bend') return { z: DECK_TOP + s.base + (s.rate ?? 0) * (x - s.x0), gap: false }
      if (s.type === 'gap') return { z: DECK_TOP + s.base + Math.min(s.size, 0), gap: true }
      if (s.type === 'slick') return { z: DECK_TOP + s.base + (s.rate ?? 0) * y, gap: false }
      return { z: DECK_TOP + s.base, gap: false }
    }
  const last = segs.at(-1)
  const finishBase = last ? last.base + (last.type === 'slope' ? last.size * last.length
    : last.type === 'bend' ? (last.rate ?? 0) * last.length : last.type === 'gap' ? last.size : 0) : 0
  return { z: DECK_TOP + (x >= course.finish_x ? finishBase : 0), gap: false }
}

/** 'splashed', 'fell' or null for a trunk at (x, y, z). Port of duck_rl/scoring.py verdict. */
export function verdict(course, segs, x, y, z) {
  const { z: top, gap } = surface(course, segs, x, y)
  if (Math.abs(y) > halfWidth(segs, x) + 0.03 || z < DECK_TOP || (gap && z < top)) return 'splashed'
  if (!gap && z < top + FALL_CLEARANCE) return 'fell'
  return null
}

/** Port of duck_rl/scoring.py score_run, so the game and the judge agree. */
export function scoreRun(course, path) {
  const segs = layout(course), finishX = course.finish_x
  let bestX = 0, finishTime = null, outcome = 'timed_out', endT = 0
  for (const [t, px, py, pz] of path) {
    endT = t
    if (px > bestX) bestX = px
    if (px >= finishX) { finishTime = t; outcome = 'finished'; break }
    const down = verdict(course, segs, px, py, pz)
    if (down) { outcome = down; break }
  }
  const progress = Math.min(bestX, finishX) / finishX
  const obstacles = segs.filter((s) => s.type !== 'flat')
  const cleared = obstacles.filter((s) => bestX >= s.x1).length
  let stuckOn = null
  if (outcome !== 'finished')
    for (const s of obstacles) if (bestX >= s.x0 && bestX < s.x1 + 0.15) stuckOn = s.type
  const points = finishTime !== null
    ? 100 + Math.max(0, course.time_limit_s - finishTime) : 100 * progress
  return {
    outcome, finished: finishTime !== null, finish_time_s: finishTime,
    progress: +progress.toFixed(4), obstacles_cleared: cleared,
    obstacles_total: obstacles.length, stuck_on: stuckOn,
    points: +points.toFixed(2), duration_s: +endT.toFixed(2),
  }
}
