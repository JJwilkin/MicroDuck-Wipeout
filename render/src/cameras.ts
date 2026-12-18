// Cameras. Each is a pure function of replay time and recorded positions, so a seek lands on
// the same shot every time. The follow target is a moving average of recorded trunk
// positions: it steadies the camera without touching any pose that is drawn.

import * as THREE from 'three/webgpu'
import type { CourseSpec, Replay } from './contracts'
import { deckExtent } from './course/layout'
import { sampleAt } from './timeline'

export type CameraName = 'chase' | 'side' | 'overhead' | 'orbit' | 'wide'
export const CAMERA_NAMES: CameraName[] = ['chase', 'side', 'overhead', 'orbit', 'wide']

const SMOOTH_WINDOW_S = 0.9

/** Smoothed position of the ducks a camera should keep in frame. */
export class FocusTrack {
  private readonly times: number[]
  private readonly prefix: Float64Array
  private readonly spread: Float32Array

  constructor(replay: Replay) {
    this.times = replay.frames.t
    const frames = this.times.length
    this.prefix = new Float64Array((frames + 1) * 3)
    this.spread = new Float32Array(frames)
    const leads = replay.ducks.map((duck, d) => ({ duck, d })).filter(({ duck }) => !duck.ghost)
    const followed = leads.length ? leads : replay.ducks.map((duck, d) => ({ duck, d }))
    for (let f = 0; f < frames; f++) {
      let x = 0
      let y = 0
      let z = 0
      let minX = Infinity
      let maxX = -Infinity
      for (const { d } of followed) {
        const row = replay.frames.ducks[d][f]
        x += row[0]
        y += row[1]
        z += row[2]
        minX = Math.min(minX, row[0])
        maxX = Math.max(maxX, row[0])
      }
      const n = followed.length
      this.prefix[(f + 1) * 3] = this.prefix[f * 3] + x / n
      this.prefix[(f + 1) * 3 + 1] = this.prefix[f * 3 + 1] + y / n
      this.prefix[(f + 1) * 3 + 2] = this.prefix[f * 3 + 2] + z / n
      this.spread[f] = maxX - minX
    }
  }

  /** Mean recorded position over a window centred on `t`; `spread` is the field's length in x. */
  at(t: number, out: THREE.Vector3): number {
    const frames = this.times.length
    if (frames === 0) {
      out.set(0, 0, 0.15)
      return 0
    }
    const lo = sampleAt(this.times, t - SMOOTH_WINDOW_S / 2).i
    const hi = Math.min(sampleAt(this.times, t + SMOOTH_WINDOW_S / 2).i + 1, frames)
    const n = Math.max(hi - lo, 1)
    out.set(
      (this.prefix[hi * 3] - this.prefix[lo * 3]) / n,
      (this.prefix[hi * 3 + 1] - this.prefix[lo * 3 + 1]) / n,
      (this.prefix[hi * 3 + 2] - this.prefix[lo * 3 + 2]) / n,
    )
    return this.spread[sampleAt(this.times, t).i]
  }
}

export interface OrbitState {
  azimuth: number
  elevation: number
  distance: number
}

/** Contract coordinates (z up) to three.js world (y up). */
export function toWorld(x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
  return out.set(x, z, -y)
}

const focus = new THREE.Vector3()
const eye = new THREE.Vector3()
const look = new THREE.Vector3()

export interface Shot {
  /** Centre and half-size, in contract x and y, of the ground the shadows must cover. */
  shadow: { x: number; y: number; radius: number }
}

/** Places `camera` for the named shot at replay time `t`. */
export function placeCamera(
  camera: THREE.PerspectiveCamera, name: CameraName, t: number, track: FocusTrack, course: CourseSpec, orbit: OrbitState,
): Shot {
  const spread = track.at(t, focus)
  const top = course.deck.top_z
  // A duck in the water must not pull the camera under the surface.
  const fz = Math.max(focus.z, top + 0.1)
  const fx = focus.x
  // The deck is narrow, so the lateral target stays near the centre line.
  const fy = THREE.MathUtils.clamp(focus.y, -0.3, 0.3) * 0.5
  camera.up.set(0, 1, 0)
  let shadowRadius = 1.1
  let shadowX = fx + 0.35

  if (name === 'chase') {
    const back = 0.62 + spread * 0.6
    camera.fov = 42
    toWorld(fx - back, fy * 0.6 - 0.1, fz + 0.3 + spread * 0.25, eye)
    toWorld(fx + 0.35, fy, fz - 0.04, look)
  } else if (name === 'side') {
    camera.fov = 34
    toWorld(fx + 0.12, -(1.25 + spread * 0.5), fz + 0.32, eye)
    toWorld(fx + 0.06, 0, fz - 0.03, look)
    shadowX = fx
  } else if (name === 'overhead') {
    camera.fov = 36
    toWorld(fx + 0.1, 0, fz + 1.7 + spread * 0.8, eye)
    toWorld(fx + 0.1, 0, 0, look)
    // Looking straight down: put the course's +x to the right of the screen.
    camera.up.set(0, 0, -1)
    shadowX = fx
    shadowRadius = 1.3 + spread
  } else if (name === 'wide') {
    // Far enough back that the whole deck fits the frame's width, whatever the course length.
    const extent = deckExtent(course)
    const length = extent.x1 - extent.x0
    const centre = (extent.x0 + extent.x1) / 2
    camera.fov = 32
    const halfWidthAngle = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect)
    const distance = (length / 2 + 0.25) / Math.tan(halfWidthAngle)
    toWorld(centre - distance * 0.28, -distance * 0.86, distance * 0.42, eye)
    toWorld(centre, 0, 0.02, look)
    shadowX = centre
    shadowRadius = length / 2 + 0.6
  } else {
    camera.fov = 40
    const horizontal = Math.cos(orbit.elevation) * orbit.distance
    toWorld(
      fx - Math.cos(orbit.azimuth) * horizontal,
      fy - Math.sin(orbit.azimuth) * horizontal,
      fz + Math.sin(orbit.elevation) * orbit.distance,
      eye,
    )
    toWorld(fx, fy, fz - 0.02, look)
    shadowX = fx
    shadowRadius = Math.max(1.1, orbit.distance)
  }
  camera.position.copy(eye)
  camera.lookAt(look)
  camera.updateProjectionMatrix()
  return { shadow: { x: shadowX, y: 0, radius: shadowRadius } }
}

/** Drag to turn, wheel to zoom. Returns a function that removes the listeners. */
export function attachOrbitControls(canvas: HTMLCanvasElement, orbit: OrbitState, changed: () => void): () => void {
  let dragging = false
  let lastX = 0
  let lastY = 0
  const down = (event: PointerEvent): void => {
    dragging = true
    lastX = event.clientX
    lastY = event.clientY
    canvas.setPointerCapture(event.pointerId)
  }
  const move = (event: PointerEvent): void => {
    if (!dragging) return
    orbit.azimuth -= (event.clientX - lastX) * 0.008
    orbit.elevation = THREE.MathUtils.clamp(orbit.elevation + (event.clientY - lastY) * 0.006, 0.05, 1.5)
    lastX = event.clientX
    lastY = event.clientY
    changed()
  }
  const up = (): void => {
    dragging = false
  }
  const wheel = (event: WheelEvent): void => {
    event.preventDefault()
    orbit.distance = THREE.MathUtils.clamp(orbit.distance * Math.exp(event.deltaY * 0.001), 0.25, 8)
    changed()
  }
  canvas.addEventListener('pointerdown', down)
  canvas.addEventListener('pointermove', move)
  canvas.addEventListener('pointerup', up)
  canvas.addEventListener('pointercancel', up)
  canvas.addEventListener('wheel', wheel, { passive: false })
  return () => {
    canvas.removeEventListener('pointerdown', down)
    canvas.removeEventListener('pointermove', move)
    canvas.removeEventListener('pointerup', up)
    canvas.removeEventListener('pointercancel', up)
    canvas.removeEventListener('wheel', wheel)
  }
}
