// Scores one course run from its course and sampled trunk path.
// A port of duck_rl/scoring.py, so the game and the Judgment judge agree.
const DECK_TOP = 0.03, HALF = 0.22, RUNUP = 0.35

export function layout(course) {
  let x = RUNUP
  return course.segments.map((s) => {
    const seg = { ...s, x0: x, x1: x + s.length }
    x += s.length
    return seg
  })
}

/** Port of duck_rl/scoring.py score_run, so the game and the judge agree. */
export function scoreRun(course, path) {
  const segs = layout(course), finishX = course.finish_x
  const halfWidth = (x) => {
    for (const s of segs)
      if (x >= s.x0 && x < s.x1) {
        if (s.type === 'beam') return s.size
        if (s.type === 'turntable') return s.length / 2
      }
    return HALF
  }
  let bestX = 0, finishTime = null, outcome = 'timed_out', endT = 0
  for (const [t, px, py, pz] of path) {
    endT = t
    if (px > bestX) bestX = px
    if (px >= finishX) { finishTime = t; outcome = 'finished'; break }
    if (Math.abs(py) > halfWidth(px) + 0.03 || pz < DECK_TOP) { outcome = 'splashed'; break }
    if (pz < DECK_TOP + 0.07) { outcome = 'fell'; break }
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
