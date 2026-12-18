// Page driven by the headless tools. It exposes a small API on `window.capture`: load a
// replay, then ask for frames at exact replay times. No clock runs here; every frame is
// drawn by seek + frame(), so output does not depend on how fast the machine is.

import * as THREE from 'three/webgpu'
import { createRenderer, type CameraName, type DuckRenderer, type Replay } from '../src/index'

const params = new URLSearchParams(location.search)
const width = Number(params.get('width') ?? 1280)
const height = Number(params.get('height') ?? 720)
const canvas = document.getElementById('view') as HTMLCanvasElement
canvas.width = width
canvas.height = height
canvas.style.width = `${width}px`
canvas.style.height = `${height}px`

let renderer: DuckRenderer | undefined

const api = {
  async load(world: string, fixtures: string[], quality: 'high' | 'low' = 'high'): Promise<{ duration: number; backend: string; events: Replay['events'] }> {
    renderer = createRenderer(canvas, { world: `/worlds/${world}`, quality, maxPixelRatio: 1, backend: params.get('backend') === 'webgl2' ? 'webgl2' : 'auto' })
    const replays = await Promise.all(fixtures.map(async (name) => (await fetch(`/fixtures/${name}.replay.json`)).json() as Promise<Replay>))
    await renderer.load(replays)
    renderer.pause()
    return { duration: renderer.duration, backend: renderer.backend, events: replays[0].events }
  },
  async frame(t: number, camera: CameraName, overlay = false, type = 'image/jpeg'): Promise<string> {
    if (!renderer) throw new Error('load() first')
    renderer.setCamera(camera)
    renderer.setOverlay(overlay)
    renderer.seek(t)
    await renderer.frame()
    // Read in the same task as the draw, before the browser presents and clears the buffer.
    return canvas.toDataURL(type, 0.92)
  },
  /**
   * Draws sampled frames and measures how far each drawn duck body is from its recorded
   * pose. The expected pose is computed here from the replay numbers, not by the renderer.
   */
  async poseErrors(world: string, fixture: string, samples: number): Promise<{ metres: number; radians: number; bodies: number }> {
    const replay = await (await fetch(`/fixtures/${fixture}.replay.json`)).json() as Replay
    await api.load(world, [fixture], 'low')
    const worst = { metres: 0, radians: 0, bodies: 0 }
    const toYUp = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2)
    const position = new THREE.Vector3()
    const quaternion = new THREE.Quaternion()
    const scale = new THREE.Vector3()
    const frames = replay.frames.t.length
    for (let s = 0; s < samples; s++) {
      const f = Math.min(frames - 1, Math.floor((s * frames) / samples))
      renderer!.seek(replay.frames.t[f])
      await renderer!.frame()
      replay.ducks.forEach((duck, d) => duck.bodies.forEach((_, b) => {
        const row = replay.frames.ducks[d][f]
        const expectedPosition = new THREE.Vector3(row[b * 7], row[b * 7 + 2], -row[b * 7 + 1])
        const expectedRotation = toYUp.clone().multiply(new THREE.Quaternion(row[b * 7 + 4], row[b * 7 + 5], row[b * 7 + 6], row[b * 7 + 3]).normalize())
        renderer!.duckBody(0, d, b).matrixWorld.decompose(position, quaternion, scale)
        worst.metres = Math.max(worst.metres, position.distanceTo(expectedPosition))
        worst.radians = Math.max(worst.radians, quaternion.angleTo(expectedRotation))
        worst.bodies++
      }))
    }
    return worst
  },
  renderer: () => renderer,
}

declare global {
  interface Window { capture: typeof api }
}
window.capture = api
