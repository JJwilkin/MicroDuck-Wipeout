import type { Replay } from './types'

// Replay inserts change presentation time only. Seeking uses recorded seconds.
export function director(run: Replay) {
  const cues = run.events.filter((e) => !run.ducks[e.duck ?? 0]?.ghost)
  const end = run.frames.t.at(-1)!
  let extra = 0
  const inserts = cues
    .filter((e) => e.type === 'fall' || e.type === 'splash')
    .map((e) => {
      const stop = Math.min(end, e.t + 0.08),
        length = Math.min(3, stop)
      const start = stop + extra
      extra += length * 2
      return { start, stop, length }
    })
  function shot(t: number) {
    const cue = cues.find(
      (e) => ['hit', 'jump', 'splash', 'finish'].includes(e.type) && e.t >= t - 0.35 && e.t <= t + 0.6,
    )
    if (cue)
      return {
        view: cue.type === 'finish' ? 'finish' : cue.type === 'hit' ? 'obstacle' : 'side',
        duck: cue.duck ?? 0,
      }
    return { view: ['chase', 'side', 'overhead'][Math.floor(t / 4) % 3], duck: 0 }
  }
  return {
    duration: end + extra,
    shot,
    at(clock: number) {
      let t = clock
      for (const { start, stop, length } of inserts) {
        if (clock < start) break
        if (clock < start + length * 2) return { t: stop - length + (clock - start) / 2, review: true }
        t -= length * 2
      }
      return { t: Math.min(end, t), review: false }
    },
    clock(t: number) {
      return t + inserts.reduce((n, e) => n + (t >= e.stop ? e.length * 2 : 0), 0)
    },
  }
}
