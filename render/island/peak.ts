import * as T from 'three/webgpu'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'

import type { Course } from '../types'
import { elevation } from '../course'
import { track } from '../track'

// Rigid placements in mountain coordinates. The sign is the rock side
// in local course y, independent of which compass direction a lane faces. The number after it is the
// original course's length, which its ledges follow in every layout.
const deg = Math.PI / 180
export const trails = [
  ['peak-base-camp', 'Base Camp', -8.19, 5.22, -106 * deg, 1.5, 1, 2.85],
  ['peak-mogul-meadow', 'Mogul Meadow', -9.42, 1.83, -80 * deg, 2.46, 1, 3.45],
  ['peak-snow-stairs', 'Snow Stairs', -8.44, -2.86, -30 * deg, 3.46, 1, 3.15],
  ['peak-ice-shelf', 'Ice Shelf', -4.67, -4.31, 29 * deg, 4.42, 1, 2.95],
  ['peak-ridge-walk', 'Ridge Walk', -1.68, -1.9, 12 * deg, 5.22, 1, 3.25],
  ['peak-frozen-chute', 'Frozen Chute', 2.11, -0.5, 72 * deg, 6.04, -1, 2.85],
  ['peak-crevasse', 'Crevasse Crossing', 3.98, 2.96, deg, 6.86, -1, 2.97],
  ['peak-summit-run', 'Summit Run', 8.04, 2.24, -85 * deg, 7.74, -1, 6.01],
] as const
/** Where a course sits on the mountain. Layouts of a course are named after it: `peak-ridge-walk-v12`. */
export const trailOf = ({ name }: Course) =>
  trails.find(([id]) => name === id || name.startsWith(id + '-v')) ?? trails[0]
export const peakX = 12,
  peakY = 29

export function snowPeak(root: T.Group) {
  const mountain = new T.Group()
  const detail = new T.Group()
  const nearCable = new T.Group()
  // Lamps, flags and cables that follow the courses, replaced when their layouts change.
  const trim = new T.Group()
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
  // Two independent summits. Leave the saddle open below Ridge Walk.
  function summit(x: number, y: number, h: number, r: number) {
    post(x, y, h * 0.35, r, h * 0.73, 0x61789a, r * 0.35, 8)
    // Fold alternating snow ridges into the rock. All faces share their
    // lower ring with the same peak, including the side seen from the bay.
    const cap = new T.CylinderGeometry(0, r * 0.54, h * 0.41, 16, 1, true).rotateX(Math.PI / 2)
    const vertices = cap.attributes.position
    for (let i = 0; i < vertices.count; i++) {
      if (vertices.getZ(i) > 0) vertices.setX(i, -r * 0.08)
      else {
        const ridge = i % 2 ? -1 : 1
        vertices.setXYZ(
          i,
          vertices.getX(i) * (1 + 0.1 * ridge),
          vertices.getY(i) * (1 + 0.1 * ridge),
          vertices.getZ(i) + 0.057 * h * ridge,
        )
      }
    }
    cap.computeVertexNormals()
    put(cap, 0xe3f6ff, x, y, h * 0.81)
  }
  for (const [x, y, h, r] of [
    [-4.86, 0.42, 8.45, 3.44],
    [-6.3, -0.58, 6.6, 2.18],
    [-3.48, 1.08, 6.86, 2.32],
    [5.51, -0.47, 11.65, 3.76],
    [4.1, -1.6, 9.27, 2.61],
    [6.92, 0.33, 9.59, 2.23],
  ])
    summit(x, y, h, r)
  for (const x of [-4.87, 5.42]) {
    put(new T.SphereGeometry(1, 32, 10).scale(5.44, 6.32, 0.53), snow, x, 0, -0.17)
    for (let j = 0; j < 19; j++) {
      const a = (j * 2 * Math.PI) / 19
      const px = x + 4.8 * Math.sin(a),
        py = 5.66 * Math.cos(a)
      if (Math.abs(px) < 1.66) continue
      const z = 0.35 + 0.17 * Math.sin(3 * a) ** 2
      bluff(px, py, z, 1.13)
      if (j % 4 === 1) cabin(px, py, z + 0.08)
      else fir(px, py, z + 0.08, x < 0 && j === 16 ? 0.46 : 0.72 + 0.4 * Math.cos(j) ** 2)
    }
  }
  // Mid-height terraces step back from the exposed side of the trails.
  for (const [x, y, z] of [
    [-5.48, 2.06, 2.81],
    [-6.78, -4.78, 1.54],
    [-4.48, -4.56, 1.98],
    [-2.72, -3.68, 2.1],
    [-8.57, -1.12, 1.25],
    [-6.52, 0.05, 3.31],
    [-5.25, -2.25, 4.28],
    [-3.17, -1.86, 4.47],
    [-2.62, 0.1, 4.9],
    [-3.5, 2.58, 3.64],
    [-5.25, -1.14, 5.32],
    [3.94, -0.43, 5.87],
    [4.86, 1.43, 6.52],
    [6.62, 1.33, 6.72],
    [6.76, -1.58, 7.56],
    [4.57, -3.19, 5.23],
    [3.02, -2.69, 3.04],
    [5.66, -4.31, 2.93],
    [6.4, -5.35, 4.06],
    [7.72, -5.26, 2.95],
    [4.87, -4.86, 2.45],
    [7.3, -3.38, 4.74],
    [6.49, 3.82, 3.91],
    [4.31, 3.55, 2.54],
    [8.9, 1.26, 3.67],
    [9.03, -1.47, 3.12],
  ]) {
    bluff(x, y, z, 1.15)
    if (Math.sin(4 * x + y) > 0) cabin(x, y, z + 0.08)
    else fir(x, y, z + 0.08, 1.17)
    fir(x + 0.52, y + 0.18, z + 0.08, 0.65)
  }
  const stationX = 7.1,
    stationY = -4.62
  bluff(stationX, stationY, 7.72, 1.22)
  post(stationX, stationY, 8.78, 0.59, 1.98, red, 0.59, 24)
  post(stationX, stationY, 9.87, 0.63, 0.32, navy, 0.63, 24)
  post(stationX, stationY, 10.04, 0.57, 0.14, snow, 0.57, 24)
  post(stationX, stationY, 9.13, 0.596, 0.13, gold, 0.596, 24)
  put(new T.TorusGeometry(0.4, 0.066, 6, 20).rotateX(Math.PI / 2), navy, stationX + 0.59, stationY, 8.87)
  box(stationX, stationY - 0.58, 8.31, 0.46, 0.09, 0.96, navy)
  box(stationX, stationY - 0.64, 8.49, 0.31, 0.04, 0.33, glass)
  batch(mountain)

  function dress(courses: Course[]) {
    if (!detail.children.length) scenery(courses)
    trim.traverse((o) => {
      if (o instanceof T.Mesh) {
        o.geometry.dispose()
        o.material.dispose()
      }
    })
    trim.clear()
    nearCable.clear()
    trim.add(nearCable)
    function cableBetween(a: T.Vector3, b: T.Vector3, r: number, c: number) {
      const delta = b.clone().sub(a)
      const g = new T.CylinderGeometry(r, r, delta.length(), 6)
      g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), delta.normalize()))
      put(g, c, ...a.clone().lerp(b, 0.5).toArray())
    }
    let last: ((next: T.Vector3) => T.Vector3) | undefined
    for (const course of courses) {
      const [, , x, y, rotation, z, side] = trailOf(course)
      const length = course.finish_x,
        line = track(course)
      function point(u: number, v: number, h: number) {
        const p = line.at(u, v)
        return new T.Vector3(
          x + p.x * Math.cos(rotation) - p.y * Math.sin(rotation),
          y + p.x * Math.sin(rotation) + p.y * Math.cos(rotation),
          z + h,
        )
      }
      const start = point(-0.27, side * 0.24, 0.04)
      if (last) {
        const previous = last(start)
        cableBetween(previous, start, 0.013, navy)
        for (let j = 1; j < 6; j++) {
          const p = previous.clone().lerp(start, j / 6)
          put(new T.SphereGeometry(0.056, 8, 6), j % 2 ? gold : red, p.x, p.y, p.z)
        }
      }
      // The flags leave from the finish corner nearest the next start, so they never cross the deck.
      last = (next) => {
        const [near, far] = [side, -side].map((d) =>
          point(length + course.deck.runout + 0.06, d * 0.24, elevation(course)),
        )
        return line.curved && far.distanceTo(next) < near.distanceTo(next) ? far : near
      }
      if (trailOf(course)[0] === 'peak-ridge-walk') {
        // Sling the cables outside the collision deck. Keep the centre open
        // so the two narrow ridges and their drops read from either side.
        batch(trim)
        for (const d of [-1, 1]) {
          let last: T.Vector3 | undefined
          for (let i = 0; i <= 24; i++) {
            const t = i / 24,
              u = -0.12 + (length + 0.29) * t
            const p = point(u, d * 0.39, elevation(course, u) + 0.025 + 1.03 * (2 * t - 1) ** 2)
            if (last) cableBetween(last, p, 0.017, navy)
            last = p
            if (i === 0 || i === 24) {
              post(p.x, p.y, p.z - 0.53, 0.051, 1.42, red)
              post(p.x, p.y, p.z + 0.12, 0.069, 0.084, gold)
              post(p.x, p.y, p.z + 0.19, 0.073, 0.068, snow)
              if (d > 0) cableBetween(point(u, -0.46, -0.089), point(u, 0.46, -0.089), 0.06, navy)
            } else if (i % 2 === 0) cableBetween(point(u, d * 0.39, -0.13), p, 0.008, navy)
          }
          if (d < 0) batch(nearCable)
          const ends = line.curved ? Array.from({ length: 41 }, (_, i) => i / 40) : [0, 1]
          for (let i = 1; i < ends.length; i++) {
            const [a, b] = [ends[i - 1], ends[i]].map((t) =>
              point(
                -0.12 + (length + 0.29) * t,
                d * 0.39,
                line.curved ? elevation(course, length * t) - 0.13 : -0.13,
              ),
            )
            cableBetween(a, b, 0.036, red)
          }
        }
        continue
      }
      const count = Math.ceil(length / 0.83)
      for (let j = 0; j <= count; j++) {
        const u = (length * j) / count
        // Leave out a lamp that a bend would bring closer to another stretch of the deck.
        const foot = line.at(u, side * 0.46)
        if (Math.abs(line.locate(foot.x, foot.y).y) < 0.4) continue
        const lamp = point(u, side * 0.46, 0)
        put(
          new T.BoxGeometry(0.085, 1.07, 0.14).rotateZ(rotation + line.at(u).heading),
          navy,
          lamp.x,
          lamp.y,
          z - 0.075,
        )
        post(lamp.x, lamp.y, z + 0.16, 0.016, 0.67, navy)
        post(lamp.x, lamp.y, z + 0.51, 0.05, 0.11, glass)
        post(lamp.x, lamp.y, z + 0.61, 0.087, 0.09, navy, 0)
        const light = new T.Sprite(lamps)
        light.position.set(lamp.x, lamp.y, z + 0.51)
        light.scale.setScalar(0.72)
        trim.add(light)
      }
    }
    batch(trim)
  }
  // Ledges on the rock side, and the peaks round the bay. They stay put when the courses change,
  // so they follow the original courses, which are straight.
  function scenery(courses: Course[]) {
    for (const course of courses) {
      const [id, , x, y, rotation, z, side, length] = trailOf(course)
      if (id === 'peak-ridge-walk') continue
      const count = Math.ceil(length / 0.83)
      for (let j = 0; j <= count; j++) {
        const along = (length * j) / count,
          u = Math.max(0.62, along),
          v = side * 1.42
        const px = x + u * Math.cos(rotation) - v * Math.sin(rotation),
          py = y + u * Math.sin(rotation) + v * Math.cos(rotation),
          h = z - 0.34 + 0.1 * Math.sin(4 * along)
        bluff(px, py, h, j === 0 ? 0.78 : 1.04)
        if (j % 3 === 1) fir(px, py, h + 0.08, 0.86)
      }
    }
    for (let j = -6; j <= 6; j++) {
      const x = j * 4,
        h = 6 + 3 * Math.sin(j * 4) ** 2
      post(x, 25, h * 0.32, 4.2, h * 0.72, 0x81a2be, 1.46, 7)
      post(x, 25, h * 0.84, 1.52, h * 0.33, 0xe3f6ff, 0.048, 7)
      // Keep the sea crossing clear, including the camera path from Pool Party.
      if (j < -1) continue
      for (const d of [-1, 1]) {
        const px = d * (20 + 1.8 * Math.cos(j * 9))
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
    detail.add(flakes, trim)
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
  // Use the same sagging line for the wire, wheel contact and camera ride.
  const base = new T.Vector3(5 - peakX, 3.3 - peakY, 1.55)
  const stop = new T.Vector3(stationX, stationY - 0.62, 9.56)
  const middle = base.clone().lerp(stop, 0.5)
  middle.z -= 1.5
  const cable = new T.QuadraticBezierCurve3(base, middle, stop)
  put(new T.TubeGeometry(cable, 48, 0.009, 8), navy, 0, 0, 0)
  post(base.x, base.y, 0.8, 0.061, 1.57, navy)
  box(base.x, base.y, 1.57, 0.44, 0.18, 0.12, red)
  batch(mountain)

  const car = new T.Group()
  const bogie = new T.Group()
  const seat = new T.Group()
  car.rotation.z = Math.atan2(stop.y - base.y, stop.x - base.x)
  seat.position.z = -0.516
  mountain.add(car)
  car.add(bogie, seat)
  // The rollers follow the incline while the cabin hangs vertically.
  for (const d of [-1, 1]) {
    for (const [radius, depth, color] of [
      [0.037, 0.05, navy],
      [0.026, 0.054, snow],
    ])
      put(new T.CylinderGeometry(radius, radius, depth, 20), color, d * 0.078, 0, 0.044)
    box(0, 0.033 * d, 0.01, 0.18, 0.012, 0.021, navy)
    for (const x of [-0.078, 0.078]) {
      box(x, 0.033 * d, 0.026, 0.021, 0.012, 0.04, navy)
      put(new T.CylinderGeometry(0.012, 0.012, 0.013, 12), gold, x, 0.036 * d, 0.044)
    }
  }
  box(0, 0, -0.012, 0.048, 0.078, 0.03, navy)
  batch(bogie)
  post(0, 0, -0.076, 0.018, 0.13, navy)
  post(0, 0, -0.12, 0.04, 0.036, gold)
  function shell(z: number, w: number, depth: number, h: number, r: number, tint: number) {
    put(mergeVertices(new RoundedBoxGeometry(w, depth, h, 2, r)), tint, 0, 0, z)
  }
  shell(-0.153, 0.54, 0.416, 0.065, 0.031, red)
  shell(-0.184, 0.512, 0.39, 0.025, 0.012, navy)
  batch(car)
  // Let daylight reach the duck inside the glazed cabin.
  for (const roof of car.children) roof.castShadow = false
  shell(-0.53, 0.5, 0.384, 0.028, 0.013, gold)
  shell(-0.57, 0.52, 0.398, 0.076, 0.028, red)
  shell(-0.611, 0.454, 0.352, 0.028, 0.014, navy)
  for (const d of [-1, 1]) {
    for (const side of [-1, 1]) post(d * 0.225, side * 0.17, -0.356, 0.016, 0.34, navy)
    // A twin-peak insignia on both doors.
    box(0, d * 0.2, -0.57, 0.137, 0.009, 0.062, navy)
    for (const x of [-0.019, 0.016])
      put(new T.CylinderGeometry(0.027, 0.027, 0.008, 3), snow, x, d * 0.206, -0.576)
    for (const x of [-0.19, 0.19]) box(x, d * 0.199, -0.57, 0.036, 0.006, 0.014, gold)
  }
  batch(car)
  const panes = new T.Mesh(
    new T.BoxGeometry(0.456, 0.348, 0.336),
    new T.MeshStandardMaterial({
      color: 0x83dfff,
      transparent: true,
      opacity: 0.13,
      roughness: 0.18,
      depthWrite: false,
    }),
  )
  panes.position.z = -0.355
  car.add(panes)
  function ride(progress: number) {
    // Stop short of the towers by half a cabin length plus clearance.
    const t = T.MathUtils.lerp(0.018, 0.982, progress)
    cable.getPoint(t, car.position)
    const tangent = cable.getTangent(t)
    bogie.rotation.y = -Math.asin(tangent.z)
  }
  ride(1)
  return {
    mountain,
    seat,
    ride,
    detail,
    nearCable,
    dress,
    windows,
    lamps,
    update(t: number) {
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
