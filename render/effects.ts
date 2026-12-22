import * as T from 'three/webgpu'
import { elevation } from './course'
import { slidingFoot } from './snow'
import { track } from './track'
import type { Replay, World } from './types'

export function effects(root: T.Group, world: World) {
  const theme = world.snow ??
    world.pool ?? { splash: '#5cdfff', hit: '#ffc935', land: '#fff6cd', finish: '#ff5438' }
  const sprites = new T.InstancedMesh(new T.SphereGeometry(1, 8, 6), new T.MeshBasicMaterial(), 512)
  sprites.frustumCulled = false
  root.add(sprites)
  const transform = new T.Object3D(),
    tint = new T.Color()
  function dot(x: number, y: number, z: number, r: number, h: number, color: string) {
    if (sprites.count >= sprites.instanceMatrix.count || r <= 0) return
    transform.position.set(x, y, z)
    transform.scale.set(r, r, h)
    transform.updateMatrix()
    sprites.setMatrixAt(sprites.count, transform.matrix)
    sprites.setColorAt(sprites.count++, tint.set(color))
  }
  const label = document.createElement('canvas')
  label.width = 256
  label.height = 100
  const ctx = label.getContext('2d')!
  ctx.font = 'italic 900 71px Arial'
  ctx.lineWidth = 14
  ctx.strokeStyle = '#122f53'
  ctx.fillStyle = theme.hit
  ctx.strokeText('BOP!', 20, 77)
  ctx.fillText('BOP!', 20, 77)
  const map = new T.CanvasTexture(label)
  map.colorSpace = T.SRGBColorSpace
  const sticker = new T.Sprite(new T.SpriteMaterial({ map, depthTest: false }))
  sticker.renderOrder = 20
  root.add(sticker)
  sticker.material.addEventListener('dispose', () => map.dispose())
  const rings = [0, 1].map(() => {
    const m = new T.Mesh(
      new T.RingGeometry(0.965, 1, 64),
      new T.MeshBasicMaterial({ color: 'white', transparent: true, depthWrite: false }),
    )
    root.add(m)
    return m
  })
  const white = '#ffffff'
  return (runs: Replay[], time: number, intensity: number, startOpacity = 1) => {
    sprites.count = 0
    sticker.visible = false
    rings.forEach((r) => (r.visible = false))
    let shake = 0
    if (!intensity) return shake
    for (const run of runs) {
      if (world.snow) {
        let frame = run.frames.t.length - 1
        while (frame > 0 && run.frames.t[frame] > time) frame--
        for (let d = 0; d < run.ducks.length; d++) {
          for (let i = 0; i < 8; i++) {
            const foot = slidingFoot(run, d, frame - i)
            if (!foot) continue
            const { x, y, z } = foot
            for (const sign of [-1, 1])
              dot(
                x - i * 0.004,
                y + sign * (0.01 + i * 0.006),
                z + 0.005 * i,
                0.003 * intensity,
                0.006,
                white,
              )
          }
        }
      }
      for (const e of run.events) {
        const t = time - e.t
        if (t < 0 || t >= 0.85 || run.ducks[e.duck ?? 0]?.ghost) continue
        const [x, y, z] = e.pos ?? [0, 0, run.course.deck.top_z]
        const level = world.snow ? elevation(run.course, track(run.course).locate(x, y).x) : 0
        const power = Math.min(1.6, 0.65 + (e.speed ?? 0) * 0.45) * intensity
        const fade = 1 - t / 0.85
        if (e.type === 'start' || e.type === 'finish') {
          const finish = e.type === 'finish'
          if (!finish && !startOpacity) continue
          for (let j = 0; j < 3; j++)
            for (const sign of [-1, 1]) {
              const post = track(run.course).at(
                finish ? run.course.finish_x : -0.16,
                sign * (run.course.deck.half_width + 0.047),
              )
              dot(
                post.x,
                post.y,
                level + 0.33 + j * 0.036,
                0.015,
                0.015,
                finish ? theme.finish : j <= t * 5 ? '#5ae970' : '#e75134',
              )
            }
          if (finish) {
            const line = track(run.course)
            const centre = line.at(line.locate(x, y).x)
            for (let i = 0; i < 54; i++) {
              const h = level + 0.44 + t * (0.28 + Math.sin(i * 5) * 0.35) - t * t
              if (h > z)
                dot(
                  centre.x + Math.sin(i * 27) * t * 0.43,
                  centre.y + Math.cos(i * 13) * (0.15 + t * 0.47),
                  h,
                  0.007 * fade * intensity,
                  0.012 * fade,
                  [theme.finish, theme.hit, white, theme.splash][i % 4],
                )
            }
          }
        }
        if (e.type === 'splash' && world.snow) {
          // No extra duck poses after the recording ends. The plume is scenery.
          for (let i = 0; i < 36; i++) {
            const radius = (0.26 + t * 0.86) * (1 + (i % 7)) * 0.18
            const height = 0.025 + Math.sin(i * 23) ** 2 * (0.38 + t * 0.54)
            dot(
              x + radius * Math.cos(i * 13),
              y + radius * Math.sin(i * 13),
              z - 1.51 + height,
              fade * power * (0.032 + (i % 4) * 0.014),
              fade * power * 0.071,
              i % 2 ? white : theme.splash,
            )
          }
        } else if (e.type === 'splash') {
          rings.forEach((r, i) => {
            const age = t - 0.1 * i
            r.visible = age >= 0
            r.position.set(x, y, z + 0.001)
            r.scale.setScalar((0.045 + age * 0.5) * power)
            r.material.opacity = fade
          })
          for (let i = 0; i < 60; i++) {
            const a = i * 2.4,
              d = 0.018 + t * power * (0.11 + (i % 7) * 0.08)
            const h = 0.015 + t * power * (0.9 + 0.96 * Math.sin(i * 67) ** 2) - 3.8 * t * t
            if (h > 0)
              dot(
                x + d * Math.cos(a),
                y + d * Math.sin(a),
                z + h,
                0.009 * fade * power,
                0.022 * fade * power,
                i % 3 ? theme.splash : white,
              )
          }
          if (t < 0.24)
            dot(x, y, z + 0.04, 0.06 * power * (1 - t / 0.24), (0.065 + t * 0.26) * power, theme.splash)
        }
        if (e.type === 'hit' && t < 0.28) {
          sticker.visible = true
          sticker.position.set(x + 0.07, y, z + 0.11 + t * 0.17)
          sticker.scale.set(0.129, 0.05, 1).multiplyScalar(power * (1 - (t / 0.28) ** 3))
          shake = Math.sin(100 * t) * 0.007 * power * (1 - t / 0.28)
          for (let i = 0; i < 16; i++) {
            const a = (i * Math.PI) / 8,
              r = (0.036 + t * 0.3) * power
            dot(
              x + r * Math.cos(a),
              y + r * Math.sin(2 * a),
              z + r * Math.sin(a),
              0.008 * (1 - t / 0.28),
              0.014 * (1 - t / 0.28),
              i % 2 ? white : theme.hit,
            )
          }
        }
        if ((e.type === 'land' || (world.snow && e.type === 'fall')) && t < 0.3)
          for (let i = 0; i < 14; i++) {
            const a = i * 2.4,
              r = 0.047 + t * 0.32
            dot(
              x + r * Math.cos(a),
              y + r * Math.sin(a),
              level + run.course.deck.top_z + 0.012 + t * 0.07,
              0.014 * power * (1 - t / 0.3),
              0.01,
              theme.land,
            )
          }
        if (e.type === 'fall' && !world.snow)
          for (let i = 0; i < 5; i++) {
            const a = i * 1.257 + t * 7
            dot(
              x + 0.072 * Math.cos(a),
              y + 0.072 * Math.sin(a),
              z + 0.123 + 0.01 * Math.sin(3 * a),
              0.011 * fade * intensity,
              0.016 * fade,
              theme.hit,
            )
          }
      }
    }
    sprites.instanceMatrix.needsUpdate = true
    if (sprites.instanceColor) sprites.instanceColor.needsUpdate = true
    return shake
  }
}
