import type { Replay } from './types'

export function hud(
  ctx: CanvasRenderingContext2D,
  run: Replay,
  t: number,
  f: number,
  ended: boolean,
  review: boolean,
) {
  const { width: w, height: h } = ctx.canvas
  const { frames, ducks, course } = run,
    d = ducks[0]
  const offset = Math.max(0, d.bodies.indexOf('trunk_base')) * 7
  const current = frames.ducks[0][f],
    prev = frames.ducks[0][Math.max(0, f - 1)]
  const speed = f
    ? Math.hypot(current[offset] - prev[offset], current[offset + 1] - prev[offset + 1]) /
      (frames.t[f] - frames.t[f - 1])
    : null
  const identity = (d.label ?? d.id) + ' · ' + (d.build?.body ?? '—')
  const skill = frames.skill?.[0]?.[f] ?? '—'
  const timer = (review ? '↻ ' : '') + t.toFixed(2) + ' s'
  const velocity = speed === null ? '—' : speed.toFixed(2) + ' m/s'
  const progress = Math.max(0, Math.min(1, current[offset] / course.finish_x))
  const compact = w < 580,
    margin = compact ? 8 : 16
  const width = Math.min(w - 2 * margin, 544)
  const x = margin,
    y = ducks.length > 1 ? Math.ceil(ducks.length / Math.max(1, Math.floor(w / 111))) * 25 + 12 : margin
  const ink = '#103654f5',
    accent = '#ffdb5c'
  function panel(x: number, y: number, width: number, height: number) {
    ctx.fillStyle = ink
    ctx.beginPath()
    ctx.roundRect(x, y, width, height, 16)
    ctx.fill()
  }
  function text(label: string, x: number, y: number, size: number, limit: number, color = 'white') {
    ctx.fillStyle = color
    ctx.font = 'bold ' + size + 'px system-ui'
    ctx.fillText(label, x, y, limit)
  }
  if (ended && run.results?.length) {
    const rows = run.results.map((r, i) => {
      const name = ducks[i]?.label ?? ducks[i]?.id ?? '—'
      const outcome =
        course.world === 'snow-peak' && r.outcome === 'splashed'
          ? 'dropped'
          : String(r.outcome ?? '—').replaceAll('_', ' ')
      const seconds = r.finish_time_s ?? r.duration_s
      return [
        name + ' · ' + outcome,
        (seconds == null ? '—' : seconds + ' s') +
          '    ' +
          (r.points ?? '—') +
          ' pts    ' +
          (r.obstacles_cleared ?? '—') +
          '/' +
          (r.obstacles_total ?? '—') +
          ' cleared',
      ]
    })
    const rowHeight = compact ? 42 : 28,
      cardWidth = Math.min(528, w - 2 * margin),
      left = (w - cardWidth) / 2
    panel(left, margin, cardWidth, 43 + rows.length * rowHeight)
    ctx.save()
    ctx.fillStyle = accent
    ctx.beginPath()
    ctx.roundRect(left + 12, margin + 9, 107, 26, 10)
    ctx.fill()
    text('Run results', left + 23, margin + 27, 14, 90, ink)
    ctx.restore()
    rows.forEach(([name, value], i) => {
      const top = margin + 48 + rowHeight * i
      text(name, left + 15, top, 14, compact ? cardWidth - 30 : cardWidth * 0.44)
      text(
        value,
        left + (compact ? 15 : cardWidth * 0.5),
        top + (compact ? 17 : 0),
        13,
        compact ? cardWidth - 30 : cardWidth * 0.5 - 15,
        accent,
      )
    })
    return rows.flat().join(' · ')
  }
  if (y + 50 < h * 0.33) {
    panel(x, y, width, compact ? 59 : 46)
    text(identity, x + 12, y + 21, compact ? 13 : 15, width * (compact ? 0.6 : 0.37))
    text(timer, x + width - 98, y + 21, 16, 87, accent)
    text(
      skill.toUpperCase(),
      x + (compact ? 12 : width * 0.42),
      y + (compact ? 43 : 21),
      13,
      width * 0.16,
      accent,
    )
    text(velocity, x + (compact ? width - 98 : width * 0.61), y + (compact ? 43 : 21), 13, 86)
    const left = x + 12,
      length = width - 24,
      line = y + (compact ? 50 : 34)
    ctx.fillStyle = '#87b9cf'
    ctx.fillRect(left, line, length, 4)
    ctx.fillStyle = accent
    ctx.fillRect(left, line, length * progress, 4)
    let at = course.deck.runup
    for (const s of course.segments) {
      if (s.type !== 'flat') {
        ctx.fillStyle = 'white'
        ctx.fillRect(left + (length * at) / course.finish_x - 1, line - 2, 3, 8)
      }
      at += s.length
    }
  }
  return [identity, skill, timer, velocity, Math.round(100 * progress) + '% along course'].join(' · ')
}
