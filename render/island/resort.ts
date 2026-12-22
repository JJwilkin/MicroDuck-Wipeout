import * as T from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { poolWater } from '../pool'
import world from '../../worlds/pool-party/world.json'

// The islands use course coordinates (metres, Z up). Only the lane decks come from CourseSpec.
const tau = Math.PI * 2
const cream = '#fff9e6',
  coral = '#fd503e',
  sun = '#ffbd26',
  teal = '#16bcbe',
  blue = '#115686'
const green = '#35b57d',
  lime = '#86d250',
  dark = '#18866d',
  sand = '#ffda94'
/** A dotted floating lane for each route between an exit and the next start gate. */
export function floats(routes: T.Vector3[][]) {
  const dots: T.BufferGeometry[][] = [[], []]
  for (const points of routes) {
    const arc = new T.CatmullRomCurve3(points)
    arc.getSpacedPoints(Math.ceil(arc.getLength() / 0.115)).forEach((v, i) => {
      dots[i % 2].push(new T.SphereGeometry(1, 20, 12).scale(0.041, 0.041, 0.036).translate(v.x, v.y, 0.013))
    })
  }
  const group = new T.Group()
  dots.forEach((geometries, i) => {
    const mesh = new T.Mesh(
      mergeGeometries(geometries),
      new T.MeshStandardMaterial({ color: i ? cream : sun, roughness: 0.65 }),
    )
    mesh.receiveShadow = mesh.castShadow = true
    group.add(mesh)
  })
  return group
}

export function resort(root: T.Group, reflections: boolean) {
  const water = new T.Mesh(new T.PlaneGeometry(200, 200))
  root.add(water)
  water.receiveShadow = true
  const time = poolWater(water, world, reflections)
  const batches = new Map<string, T.BufferGeometry[]>()
  function put(g: T.BufferGeometry, tint: string, x: number, y: number, z: number) {
    if (!batches.has(tint)) batches.set(tint, [])
    batches.get(tint)!.push(g.translate(x, y, z))
  }
  function box(x: number, y: number, z: number, w: number, d: number, h: number, tint: string, angle = 0) {
    put(new T.BoxGeometry(w, d, h).rotateZ(angle), tint, x, y, z)
  }
  function oval(x: number, y: number, z: number, w: number, d: number, h: number, tint: string) {
    put(new T.SphereGeometry(1, 20, 12).scale(w, d, h), tint, x, y, z)
  }
  function post(x: number, y: number, z: number, r: number, h: number, tint: string, top = r) {
    put(new T.CylinderGeometry(top, r, h, 24).rotateX(Math.PI / 2), tint, x, y, z)
  }
  function sign(text: string, x: number, y: number, z: number, w: number, h: number, bg: string) {
    const board = document.createElement('canvas')
    board.width = 1024
    board.height = 192
    const ctx = board.getContext('2d')!
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, 1024, 192)
    ctx.textAlign = 'center'
    ctx.fillStyle = cream
    ctx.font = 'italic 1000 128px Arial'
    ctx.fillText(text, 512, 143, 820)
    for (const u of [14, 934]) for (let k = 0; k < 4; k++) ctx.fillRect(u + (k % 2) * 38, 19 + k * 38, 38, 38)
    const map = new T.CanvasTexture(board)
    map.colorSpace = T.SRGBColorSpace
    const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map, side: T.DoubleSide }))
    m.position.set(x, y, z)
    m.rotation.x = Math.PI / 2
    root.add(m)
  }
  function palm(x: number, y: number, z: number, h: number) {
    const lean = Math.sin(x * 17 + y) * 0.17
    const cx = x + lean * h,
      cz = z + h
    put(
      new T.CylinderGeometry(0.034 * h, 0.067 * h, h * 1.04, 12).rotateX(Math.PI / 2).rotateY(lean),
      '#bf8052',
      x + (lean * h) / 2,
      y,
      z + h / 2,
    )
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4 + x
      const leaf = new T.PlaneGeometry(1, 1, 10, 2),
        p = leaf.attributes.position
      for (let j = 0; j < p.count; j++) {
        const u = p.getX(j) + 0.5,
          v = p.getY(j)
        p.setXYZ(
          j,
          h * u * (i < 6 ? 0.48 : 0.31),
          h * v * 0.196 * Math.sin(u * Math.PI) ** 0.65,
          h * (u * (i < 6 ? 0.5 : 0.78) - 0.64 * u * u - 0.11 * Math.abs(v)),
        )
      }
      leaf.computeVertexNormals()
      put(leaf.rotateZ(a), [green, lime, dark][i % 3], cx, y, cz)
    }
    for (const d of [-1, 1])
      oval(cx + d * 0.048 * h, y - 0.03 * h, cz - 0.047 * h, 0.059 * h, 0.06 * h, 0.07 * h, '#955735')
  }
  function island(x: number, y: number, r: number) {
    oval(x, y, -0.09 * r, 1.3 * r, r, 0.29 * r, sand)
    oval(x + 0.05 * r, y + 0.12 * r, 0.03 * r, 0.97 * r, 0.77 * r, 0.24 * r, green)
    palm(x - 0.23 * r, y, 0.22 * r, 1.24 * r)
    palm(x + 0.34 * r, y + 0.15 * r, 0.23 * r, 0.84 * r)
    for (let i = 0; i < 7; i++) {
      const a = i * 2.4
      oval(
        x + 0.73 * r * Math.sin(a),
        y + 0.58 * r * Math.cos(a),
        0.15 * r,
        0.2 * r,
        0.2 * r,
        (0.14 + (i % 3) * 0.06) * r,
        i % 2 ? lime : dark,
      )
    }
  }
  function ring(x: number, y: number, r: number, tint: string) {
    put(new T.TorusGeometry(r, 0.3 * r, 10, 36), tint, x, y, 0.14 * r)
    for (let j = 0; j < 4; j++)
      put(new T.TorusGeometry(r, 0.31 * r, 10, 5, 0.38).rotateZ((j * tau) / 4), cream, x, y, 0.14 * r)
  }
  function umbrella(x: number, y: number, tint: string) {
    post(x, y, 0.34, 0.018, 0.68, cream)
    for (let j = 0; j < 12; j++)
      put(
        new T.ConeGeometry(0.37, 0.16, 3, 1, true, (j * tau) / 12, tau / 12).rotateX(Math.PI / 2),
        j % 2 ? cream : tint,
        x,
        y,
        0.68,
      )
    oval(x, y, 0.765, 0.028, 0.028, 0.022, cream)
  }
  for (const [x, y, r] of [
    [-5.7, -1.7, 1.03],
    [5.36, -1.47, 1.05],
    [-3, 3.67, 1.06],
    [3.35, 3.94, 1.36],
    [0.7, -4.12, 0.89],
    [-3.8, -4.55, 1.22],
    [6.4, 1.98, 0.95],
    [-6.7, 2.65, 1.28],
  ]) {
    island(x, y, r)
  }
  // Horizon islands and cloud banks break up the skyline from every chase direction.
  for (let i = 0; i < 26; i++) {
    const a = (tau * i) / 26,
      x = Math.cos(a) * (12 + (i % 4)),
      y = Math.sin(a) * (12 + (i % 4))
    // Leave a clear orbit around Snow Peak on the far side of the bay.
    if (y > 0 && x > -6) continue
    const h = 1.4 + 1.2 * Math.sin(i * 3.5) ** 2
    oval(x, y, -0.2, 2.9, 2.4, h, i % 2 ? '#50c4a3' : '#68ccb3')
    if (i % 3 === 0 && y > -7)
      for (let j = -1; j <= 1; j++)
        oval(x + j * 0.94, y, 3.6 + (i % 4), 1.3, 0.64, j ? 0.46 : 0.83, '#ffffff')
  }
  // Pool deck with sunshades, flags, a small grandstand and a judge's tower.
  for (const d of [-1, 1]) {
    const y = d * 3.32
    box(0, y, 0.01, 10.2, 0.52, 0.18, cream)
    box(0, y - d * 0.28, 0.054, 10.18, 0.05, 0.092, teal)
    for (let i = 0; i < 17; i++) {
      const x = i * 0.6 - 4.8,
        tint = [coral, sun, teal][i % 3]
      if (i % 2 === 0 && (d < 0 || Math.abs(x) > 2.5)) umbrella(x, y, tint)
      else {
        post(x, y, 0.42, 0.013, 0.72, blue)
        box(x + 0.12, y, 0.705, 0.24, 0.01, 0.15, tint)
      }
      if (i % 3 === 0) ring(x + 0.2, y - d * 0.61, 0.11, tint)
    }
  }
  for (let j = 0; j < 6; j++) {
    const h = 0.2 + j * 0.14,
      y = 3.55 + j * 0.17
    box(0, y, h / 2, 4.45, 0.2, h, cream)
    for (let i = 0; i < 28; i++) {
      if (i % 7 === 0) continue
      box(i * 0.157 - 2.1, y, h + 0.026, 0.136, 0.125, 0.052, [teal, blue, sun, coral][(i + j * 3) % 4])
    }
  }
  for (const x of [-2.18, 2.18]) post(x, 4.42, 0.89, 0.038, 1.84, blue)
  box(0, 4.42, 1.74, 4.5, 0.1, 0.52, blue)
  sign('POOL PARTY', 0, 4.362, 1.74, 4.46, 0.51, blue)
  for (const x of [-1.64, -0.54, 0.54, 1.64])
    sign('MICRODUCK', x, 3.037, 0.197, 1.06, 0.18, x < 0 ? blue : coral)
  const lx = -5.18,
    ly = 1.46
  oval(lx, ly, -0.06, 0.79, 0.76, 0.28, sand)
  for (let i = 0; i < 5; i++)
    post(lx, ly, 0.28 + i * 0.25, 0.32 - 0.029 * i, 0.25, i % 2 ? cream : coral, 0.32 - 0.029 * (i + 1))
  post(lx, ly, 1.43, 0.3, 0.083, blue)
  post(lx, ly, 1.605, 0.16, 0.27, '#fff2a8')
  for (let j = 0; j < 6; j++)
    post(lx + 0.164 * Math.sin((j * tau) / 6), ly + 0.164 * Math.cos((j * tau) / 6), 1.605, 0.015, 0.27, blue)
  post(lx, ly, 1.83, 0.26, 0.2, coral, 0)
  post(lx, ly, 2.03, 0.012, 0.29, blue)
  box(lx + 0.14, ly, 2.11, 0.275, 0.014, 0.13, sun)
  for (const [x, y] of [
    [-1.54, -0.88],
    [1.55, 0.92],
    // Outside the turns of Pendulum Point's layouts.
    [4.52, 1.28],
    [-3.7, 0.85],
  ]) {
    ring(x, y, 0.123, coral)
    ring(x + 0.34, y + 0.12, 0.084, sun)
  }
  for (const [tint, geos] of batches) {
    const mesh = new T.Mesh(
      mergeGeometries(geos),
      new T.MeshStandardMaterial({ color: tint, roughness: 0.65, side: T.DoubleSide }),
    )
    mesh.receiveShadow = mesh.castShadow = true
    root.add(mesh)
  }
  return time
}
