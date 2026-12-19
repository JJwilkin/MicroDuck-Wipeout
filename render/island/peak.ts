import * as T from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// Each start is a rigid placement (x, y, heading, height) in mountain coordinates.
// All grades and elevations inside the lane belong to the simulator.
export const trails = [
  ['peak-base-camp', 'Base Camp', -5.85, -3.6, 0, 1.5],
  ['peak-mogul-meadow', 'Mogul Meadow', -2.05, -3.6, 0, 1.72],
  ['peak-snow-stairs', 'Snow Stairs', 2.36, -3.6, 0, 1.94],
  ['peak-ice-shelf', 'Ice Shelf', 4.26, -1.25, Math.PI, 3.57],
  ['peak-ridge-walk', 'Ridge Walk', 0.18, -1.25, Math.PI, 3.8],
  ['peak-frozen-chute', 'Frozen Chute', -4.02, 1.1, 0, 5.51],
  ['peak-crevasse', 'Crevasse Crossing', -0.18, 1.1, 0, 5.78],
  ['peak-summit-run', 'Summit Run', 2.96, 3.45, Math.PI, 7.4],
] as const
export const peakX = 12,
  peakY = 29

export function snowPeak(root: T.Group) {
  const mountain = new T.Group()
  const detail = new T.Group()
  mountain.add(detail)
  root.add(mountain)
  const snow = 0xfffcf6,
    rock = 0x575d79,
    pine = 0x12606a,
    navy = 0x133653,
    red = 0xff4027,
    gold = 0xffbd35,
    glass = 0xc2eaff
  const windows = new T.MeshStandardMaterial({ color: glass })
  windows.addEventListener('dispose', () => lamps.map?.dispose())
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const ctx = canvas.getContext('2d')!
  const glow = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  glow.addColorStop(0, '#ffbd53')
  glow.addColorStop(1, '#ff7c1200')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, 64, 64)
  const lamps = new T.SpriteMaterial({
    map: new T.CanvasTexture(canvas),
    blending: T.AdditiveBlending,
    opacity: 0.6,
    depthWrite: false,
    visible: false,
  })
  const parts = new Map<number, T.BufferGeometry[]>()
  function put(g: T.BufferGeometry, color: number, x: number, y: number, z: number) {
    if (!parts.has(color)) parts.set(color, [])
    parts.get(color)!.push(g.translate(x, y, z))
  }
  function box(x: number, y: number, z: number, w: number, d: number, h: number, c: number, tilt = 0) {
    put(new T.BoxGeometry(w, d, h).rotateY(tilt), c, x, y, z)
  }
  function post(x: number, y: number, z: number, r: number, h: number, c: number, top = r, n = 9) {
    put(new T.CylinderGeometry(top, r, h, n).rotateX(Math.PI / 2), c, x, y, z)
  }
  function batch(group: T.Group) {
    for (const [tint, pieces] of parts) {
      const mesh = new T.Mesh(
        mergeGeometries(pieces),
        tint === glass ? windows : new T.MeshStandardMaterial({ color: tint }),
      )
      mesh.castShadow = mesh.receiveShadow = true
      group.add(mesh)
    }
    parts.clear()
  }
  function fir(x: number, y: number, z: number, s: number) {
    post(x, y, z + 0.12 * s, 0.047 * s, 0.24 * s, rock)
    for (let j = 0; j < 3; j++) {
      const r = (0.33 - j * 0.066) * s,
        h = z + (0.34 + j * 0.21) * s
      post(x, y, h, r, 0.48 * s, pine, 0)
      post(x, y, h + 0.053 * s, r * 0.9, 0.47 * s, snow, 0)
    }
  }
  function cabin(x: number, y: number, z: number) {
    box(x, y, z + 0.18, 0.56, 0.5, 0.36, 0xac4732)
    for (const d of [-1, 1]) {
      box(x + 0.16 * d, y, z + 0.45, 0.46, 0.64, 0.055, navy, d * 0.68)
      box(x + 0.16 * d, y, z + 0.5, 0.47, 0.67, 0.065, snow, d * 0.68)
      box(x + 0.16 * d, y - 0.253, z + 0.21, 0.1, 0.014, 0.13, glass)
      box(x + 0.281 * d, y, z + 0.21, 0.014, 0.21, 0.11, glass)
    }
    box(x, y - 0.26, z + 0.12, 0.12, 0.02, 0.24, navy)
    box(x + 0.16, y + 0.12, z + 0.58, 0.072, 0.086, 0.25, rock)
  }
  function bluff(x: number, y: number, z: number, r: number) {
    post(x, y, (z - 0.28) / 2, r, z + 0.28, rock, r * 0.78, 7)
    post(x, y, z, r * 0.82, 0.15, snow, r * 0.76, 7)
  }
  // A scalloped, snow-capped escarpment behind each row leaves a sheer drop
  // under the open edge. Keep the near face clear of both camera and course.
  for (let j = 0; j < 4; j++) {
    const y = -2.15 + 2.35 * j
    for (let i = -7 + j; i <= 7 - j; i++) {
      const h = 1.32 + j * 1.96 + 0.13 * Math.cos(2.7 * i + j)
      bluff(i * 0.97, y, h, 1.02)
      if ((i + j) % 3 === 0) fir(i * 0.97, y, h + 0.08, 1.08 + 0.3 * Math.cos(i * 7))
    }
  }
  for (let i = -7; i <= 7; i++) {
    bluff(i, -5.04, 0.28 + 0.12 * Math.cos(i * 3), 1.14)
    const h = 8.1 + 3.7 * Math.cos(i * 1.47) ** 2 - 0.34 * Math.abs(i)
    const x = 1.22 * i,
      y = 7.5 + 0.91 * Math.sin(i * 3.7)
    post(x, y, h * 0.34, 2.65, h * 0.72, i % 2 ? 0x546589 : 0x637ca3, 0.98, 7)
    post(x, y, h * 0.85, 1.07, h * 0.32, 0xe3f6ff, 0.04, 7)
  }
  for (const d of [-1, 1]) {
    for (let j = 0; j < 4; j++) {
      const x = d * (7.65 - j * 0.85)
      bluff(x, -3.4 + j * 2.35, 1.48 + j * 1.96, 1.24)
    }
  }
  // Snowfields far below the open edges catch the powder, well below the collision deck.
  for (let j = 0; j < 4; j++) {
    const y = -3.6 + j * 2.35
    for (let i = -7 + j; i <= 7 - j; i++) {
      const z = j === 0 ? 0.05 : -0.74 + j * 1.96
      put(new T.SphereGeometry(1, 10, 6).scale(1.18, 1.2, 0.21), 0xd8eefe, i, y, z)
    }
  }
  // Outlying spurs soften the straight race terraces in the skyline.
  for (const d of [-1, 1]) {
    for (let j = 0; j < 5; j++) {
      const x = d * (8.9 + 0.39 * Math.sin(j * 3)),
        y = -2.35 + j * 1.65
      const h = 1.1 + j * 1.41 + 0.54 * Math.sin(j * 17 + d)
      bluff(x, y, h, 1.52)
      fir(x, y, h + 0.07, 0.92 + 0.25 * Math.cos(j))
      fir(x + 0.68 * d, y - 0.24, h + 0.07, 0.65)
    }
  }
  // The thermos station and silhouette render even from across the bay.
  const stationX = 5.1
  post(stationX, 3.65, 8.42, 0.59, 1.98, red, 0.59, 24)
  post(stationX, 3.65, 9.51, 0.63, 0.32, navy, 0.63, 24)
  post(stationX, 3.65, 9.68, 0.57, 0.14, snow, 0.57, 24)
  post(stationX, 3.65, 8.77, 0.596, 0.13, gold, 0.596, 24)
  put(new T.TorusGeometry(0.4, 0.066, 6, 20).rotateX(Math.PI / 2), navy, 5.69, 3.65, 8.51)
  box(stationX, 3.07, 7.95, 0.46, 0.09, 0.96, navy)
  box(stationX, 3.01, 8.13, 0.31, 0.04, 0.33, glass)
  // Keep a few big trees and chalets in the distant silhouette.
  for (let j = 0; j < 4; j++)
    for (const d of [-1, 1]) {
      const x = d * (7.65 - j * 0.85),
        y = -3.4 + j * 2.35,
        z = 1.55 + j * 1.96
      if (j === 0 || (j === 3 && d < 0)) cabin(x, y, z)
      if (j < 3 || d < 0) fir(x + d * 0.52, y + 0.14, z, 1.16 + 0.2 * j)
    }
  batch(mountain)

  function dress() {
    // The village is built once on arrival, never in the island's distant view.
    if (detail.children.length) return
    for (let j = 0; j < 4; j++) {
      for (let i = -7 + j; i <= 7 - j; i++) {
        const h = 1.4 + j * 1.96 + 0.13 * Math.cos(2.7 * i + j)
        const x = i * 0.97,
          y = -2.15 + j * 2.35
        if ((i + j) % 3 === 0) continue
        if ((i + 2 * j) % 5 === 0) cabin(x, y, h)
        else fir(x, y, h, 0.59 + 0.57 * Math.sin(i * 15 + j) ** 2)
      }
    }
    for (let i = -7; i <= 7; i++) {
      const h = 0.35 + 0.12 * Math.cos(i * 3)
      if (i % 3) fir(i, -5.18, h, 0.68 + 0.21 * Math.cos(i * 5))
      else cabin(i, -5.04, h)
    }
    // Lamp brackets and snow bridges under the trails stop short of the open edge.
    for (const [, , x, y, rotation, z] of trails) {
      const dir = Math.cos(rotation)
      const count = y > 3 ? 7 : 4
      for (let j = 0; j < count; j++) {
        const a = x + dir * (j * 0.9 + 0.22)
        box(a, y + 0.47, z - 0.105, 0.095, 1.06, 0.17, navy)
        post(a, y + 0.48, z + 0.19, 0.016, 0.61, navy)
        post(a, y + 0.48, z + 0.51, 0.05, 0.11, glass)
        post(a, y + 0.48, z + 0.61, 0.087, 0.09, navy, 0)
        const light = new T.Sprite(lamps)
        light.position.set(a, y + 0.48, z + 0.51)
        light.scale.setScalar(0.72)
        detail.add(light)
      }
    }
    for (let j = -6; j <= 6; j++) {
      const x = j * 4,
        h = 6 + 3 * Math.sin(j * 4) ** 2
      post(x, 16, h * 0.32, 4.2, h * 0.72, 0x81a2be, 1.46, 7)
      post(x, 16, h * 0.84, 1.52, h * 0.33, 0xe3f6ff, 0.048, 7)
      // Keep the sea crossing clear, including the camera path from Pool Party.
      if (j < -1) continue
      for (const d of [-1, 1]) {
        const px = d * (14 + 1.8 * Math.cos(j * 9))
        post(px, x, h * 0.32, 3.5, h * 0.72, 0x81a2be, 1.3, 7)
        post(px, x, h * 0.84, 1.35, h * 0.33, 0xe3f6ff, 0.048, 7)
        if (j % 2)
          for (let k = -1; k <= 1; k++)
            put(
              new T.SphereGeometry(1, 10, 7).scale(1.6, 0.96, k ? 0.57 : 0.96),
              snow,
              px - 2 * d,
              x + k,
              h * 0.67,
            )
      }
    }
    batch(detail)
    detail.add(flakes)
  }
  const flakes = new T.InstancedMesh(
    new T.OctahedronGeometry(0.012),
    new T.MeshBasicMaterial({ color: 0xffffff }),
    1250,
  )
  const matrix = new T.Matrix4()
  for (let i = 0; i < flakes.count; i++)
    flakes.setMatrixAt(
      i,
      matrix.makeTranslation(9 * Math.sin(i * 71.9), 7 * Math.cos(i * 39.5), (i * 0.783) % 14),
    )
  const base = new T.Vector3(3.5 - peakX, 3.3 - peakY, 1.55),
    stop = new T.Vector3(stationX, 2.94, 9.2)
  const cable = stop.clone().sub(base)
  post(base.x, base.y, 0.8, 0.061, 1.57, navy)
  box(base.x, base.y, 1.57, 0.44, 0.18, 0.12, red)
  put(
    new T.CylinderGeometry(0.014, 0.014, cable.length(), 6).applyQuaternion(
      new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), cable.clone().normalize()),
    ),
    navy,
    ...base.clone().lerp(stop, 0.5).toArray(),
  )
  batch(mountain)
  const car = new T.Group()
  box(0, 0, -0.32, 0.42, 0.32, 0.28, red)
  box(0, 0, -0.29, 0.43, 0.33, 0.14, navy)
  box(0, 0, -0.17, 0.47, 0.35, 0.055, red)
  box(0, 0, -0.39, 0.43, 0.33, 0.02, gold)
  for (const d of [-1, 1]) {
    box(0.101 * d, 0, -0.29, 0.166, 0.34, 0.114, 0x97e3ff)
    box(0.216 * d, 0, -0.29, 0.014, 0.245, 0.114, 0x97e3ff)
  }
  post(0, 0, -0.065, 0.016, 0.15, navy)
  batch(car)
  const cars = [car, car.clone(), car.clone(), car.clone(), car.clone()]
  mountain.add(...cars)
  return {
    mountain,
    detail,
    dress,
    windows,
    lamps,
    update(t: number) {
      cars.forEach((c, i) => c.position.lerpVectors(base, stop, ((i + t / 5) % cars.length) / cars.length))
      if (detail.visible && detail.children.length) {
        flakes.position.x = 0.32 * Math.sin(t)
        for (let i = 0; i < flakes.count; i++) {
          flakes.instanceMatrix.array[16 * i + 14] = 14 - ((i * 0.783 + t * 0.44) % 14)
        }
        flakes.instanceMatrix.needsUpdate = true
      }
    },
  }
}
