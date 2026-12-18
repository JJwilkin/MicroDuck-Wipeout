import * as T from 'three/webgpu'
import type { Replay } from './types'

// Independent recordings can include different amounts of pre-roll.
export function alignStart(run: Replay): Replay {
  const start = run.events.find((e) => e.type === 'start')?.t
  if (!start) return run
  return {
    ...run,
    frames: { ...run.frames, t: run.frames.t.map((t) => t - start) },
    events: run.events.map((e) => ({ ...e, t: e.t - start })),
  }
}

export function race(ctx: CanvasRenderingContext2D, camera: T.Camera, runs: Replay[], bodies: T.Mesh[][]) {
  if (bodies.length < 2) return
  const ducks = runs.flatMap((r) => r.ducks)
  const { width: w, height: h } = ctx.canvas
  const colors: Record<string, string> = {
    yellow: '#ffca32',
    blue: '#7ddfff',
    purple: '#d1a6ff',
    gray: '#d5e4ec',
  }
  const columns = Math.min(ducks.length, Math.max(1, Math.floor(w / 111)))
  const width = Math.min(164, (w - 16) / columns)
  const rows = Math.ceil(ducks.length / columns)
  const gap = Math.min(6, Math.max(1, Math.floor((h * 0.14) / ducks.length)))
  const base = h - 12 - gap * ducks.length
  ctx.save()
  ctx.fillStyle = '#102337ed'
  ctx.fillRect(8, base - 5, w - 16, gap * ducks.length + 11)
  ctx.font = 'bold 12px system-ui'
  ducks.forEach((d, i) => {
    const trunk = bodies[i].find((m) => m.name === 'trunk_base') ?? bodies[i][0]
    const v = trunk.getWorldPosition(new T.Vector3())
    const distance = v.distanceTo(camera.position)
    v.y += 0.14
    v.project(camera)
    const tint = colors[d.color ?? 'yellow'] ?? 'white'
    const left = (w - columns * width) / 2 + (i % columns) * width,
      top = 8 + Math.floor(i / columns) * 25
    const x = ((v.x + 1) * w) / 2,
      y = ((1 - v.y) * h) / 2
    const lineY = base + i * gap
    const progress = T.MathUtils.clamp(trunk.position.x / runs[0].course.finish_x, 0, 1)
    ctx.globalAlpha = 1
    ctx.fillStyle = tint
    ctx.fillRect(15, lineY, (w - 30) * progress, Math.max(1, gap - 2))
    ctx.fillRect(14 + (w - 30) * progress, lineY - 1, 3, gap)
    if (top + 24 > base) return
    ctx.globalAlpha = T.MathUtils.clamp(1.6 - distance * 0.52, 0.45, 1)
    if (v.z < 1 && x > 0 && x < w && y > rows * 25 + 8) {
      ctx.strokeStyle = tint
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(left + width / 2, top + 21)
      ctx.lineTo(x, y)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(x, y, 3, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.fillStyle = '#102337'
    ctx.beginPath()
    ctx.roundRect(left, top, width - 4, 22, 6)
    ctx.fill()
    ctx.fillStyle = tint
    ctx.fillText((d.ghost ? '◇ ' : '') + (i + 1) + ' ' + (d.label ?? d.id), left + 6, top + 15, width - 15)
  })
  ctx.restore()
}

// Keep the recorded sample order and shared obstacle timeline when isolating a lane.
export function lane(race: Replay, i: number): Replay {
  const f = race.frames
  return {
    ...race,
    ducks: [race.ducks[i]],
    results: [race.results![i]],
    frames: {
      ...f,
      ducks: [f.ducks[i]],
      skill: f.skill && [f.skill[i]],
      command: f.command && [f.command[i]],
    },
    events: race.events
      .filter((e) => e.duck === undefined || e.duck === i)
      .map((e) => (e.duck === undefined ? e : { ...e, duck: 0 })),
  }
}
