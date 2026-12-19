import * as T from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// A non-racing diorama of the approved art board, in the island's Z-up coordinates.
export function snowPeak(root: T.Group) {
  const mountain = new T.Group()
  mountain.position.set(7.6, 6.6, 0)
  root.add(mountain)
  const snow = 0xfffcf6,
    rock = 0x575d79,
    pine = 0x12606a,
    navy = 0x133653,
    red = 0xff4027,
    gold = 0xffbd35,
    ice = 0x44c9f5,
    glass = 0xc2eaff
  const windows = new T.MeshStandardMaterial({ color: glass })
  // A single soft halo texture serves the lamps along all three ledges.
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
  for (let j = -3; j <= 5; j++) {
    const x = j * 3.1,
      y = 11.8 + 1.3 * Math.cos(j * 5),
      h = 5.65 + 1.2 * Math.sin(j * 4)
    post(x, y, h * 0.32, 3.4, h * 0.72, 0x81a2be, 1.16, 7)
    post(x, y, h * 0.84, 1.195, h * 0.33, 0xe3f6ff, 0.048, 7)
  }
  // Three terraced trails, with open gaps, ice, pennants and snowballs.
  for (let j = 0; j < 3; j++) {
    const y = j - 0.95,
      z = 0.82 + j * 0.65
    for (let i = 0; i < 9; i++) {
      const x = (i - 4) * 0.5
      bluff(x, y + 0.21, z - 0.31, 0.52)
      if ((i + j) % 3 === 0) fir(x, y + 0.56, z - 0.24, 0.54)
      const frozen = (i + j) % 4 === 1
      box(x, y, z - 0.07, i === 5 ? 0.34 : 0.495, i === 2 ? 0.15 : 0.45, 0.14, frozen ? ice : snow)
      if (frozen) for (const d of [-1, 1]) box(x + 0.08 * d, y, z + 0.002, 0.024, 0.29, 0.004, snow)
      if (i === 3 || i === 7)
        for (let k = -1; k <= 1; k++)
          put(new T.SphereGeometry(0.084, 9, 6), snow, x + 0.13 * k, y + 0.071 * k, z + 0.075)
      if (i % 3 === 0) {
        post(x, y - 0.25, z + 0.14, 0.014, 0.31, navy)
        post(x, y - 0.25, z + 0.33, 0.048, 0.09, glass)
        post(x, y - 0.25, z + 0.4, 0.075, 0.061, navy, 0)
        const light = new T.Sprite(lamps)
        light.position.set(x, y - 0.25, z + 0.33)
        light.scale.setScalar(0.62)
        mountain.add(light)
      } else if (i % 3 === 1) {
        post(x, y + 0.22, z + 0.14, 0.012, 0.28, navy)
        box(x + 0.087, y + 0.22, z + 0.25, 0.17, 0.009, 0.09, red)
      }
    }
    if (j < 2)
      put(new T.BoxGeometry(0.4, 1.23, 0.12).rotateX(0.575), snow, j ? -2.09 : 2.09, y + 0.5, z + 0.26)
  }
  for (let i = -4; i <= 4; i++) {
    const h = 2.4 + 0.45 * Math.cos(i * 2.3)
    bluff(i * 0.65, 1.95, h, 0.87)
    fir(i * 0.65, 1.92, h + 0.06, 0.8 + 0.22 * Math.sin(i * 3.4))
  }
  for (const d of [-1, 1]) {
    bluff(d * 2.72, 0, 1.68, 1.18)
    bluff(d * 2.92, 1.13, 2.02, 0.97)
    fir(d * 2.9, 1.16, 2.08, 1.1)
    fir(d * 3.28, 0.85, 2.04, 0.65)
  }
  for (let i = -5; i <= 5; i++) {
    bluff(i * 0.57, -1.83, 0.35, 0.64)
    if (i % 4 === 0) cabin(i * 0.57, -1.85, 0.42)
    else fir(i * 0.57, -1.89, 0.42, 0.48 + 0.15 * Math.cos(i * 4))
  }
  for (const x of [-3.16, -2.48]) cabin(x, -0.1, 1.75)
  // The red thermos is the upper gondola station.
  post(2.72, 0, 2.27, 0.35, 1.09, red, 0.35, 24)
  post(2.72, 0, 2.84, 0.37, 0.21, navy, 0.37, 24)
  post(2.72, 0, 2.99, 0.34, 0.1, snow, 0.34, 24)
  post(2.72, 0, 2.52, 0.353, 0.09, snow, 0.353, 24)
  put(new T.TorusGeometry(0.24, 0.042, 6, 20).rotateX(Math.PI / 2), navy, 3.07, 0, 2.38)
  box(2.72, -0.34, 2, 0.26, 0.06, 0.51, navy)
  box(2.72, -0.38, 2.09, 0.17, 0.03, 0.19, glass)
  const base = new T.Vector3(-4.55, -3.57, 1.55),
    stop = new T.Vector3(2.72, -0.46, 2.68)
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
  const cars = [car, car.clone(), car.clone()]
  mountain.add(...cars)
  return {
    mountain,
    windows,
    lamps,
    update(t: number) {
      cars.forEach((c, i) => c.position.lerpVectors(base, stop, (i + 0.5 + 0.46 * Math.sin(t / 5)) / 3))
    },
  }
}
