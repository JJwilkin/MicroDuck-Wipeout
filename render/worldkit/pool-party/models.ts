// Models of the pool party world, written as code so they can be rebuilt, reviewed and kept
// exactly on the contract's collision sizes. `pnpm build:world --world pool-party` exports
// each to worlds/pool-party/models/<name>.glb.
//
// Everything here is modelled in contract axes (z up, x down the course, metres) with the
// origin where the renderer places the model; the export turns it to glTF's y-up.
// Obstacle skins sit a hair outside their collision shape so the shape never pokes through.
// A material whose name matches one in world.json is replaced by that definition at load.

import * as THREE from 'three/webgpu'

/** How far a skin's surface sits outside its collision shape, metres. */
const SKIN = 0.0008

const palette: Record<string, [string, number]> = {
  vinyl_coral: ['#ff493d', 0.42],
  vinyl_yellow: ['#ffbe1d', 0.42],
  vinyl_white: ['#fbfaf5', 0.45],
  vinyl_navy: ['#125189', 0.45],
  vinyl_teal: ['#2ac7cf', 0.42],
  foam_coral: ['#ff5a4a', 0.85],
  foam_navy: ['#1b4f80', 0.85],
  rubber_dark: ['#22303c', 0.7],
  chrome: ['#d5dde3', 0.18],
  canvas_white: ['#f7f4ec', 0.9],
  wood: ['#b98d5e', 0.75],
  hedge: ['#3f9a4a', 0.95],
  tint: ['#ffffff', 0.5],
}

const made = new Map<string, THREE.MeshStandardMaterial>()
function material(name: string): THREE.MeshStandardMaterial {
  let found = made.get(name)
  if (!found) {
    const [color, roughness] = palette[name]
    found = new THREE.MeshStandardMaterial({ color, roughness, metalness: name === 'chrome' ? 1 : 0, name })
    made.set(name, found)
  }
  return found
}

function mesh(geometry: THREE.BufferGeometry, name: string): THREE.Mesh {
  return new THREE.Mesh(geometry, material(name))
}

/** A cylinder along z from z0 to z1. */
function post(radius: number, z0: number, z1: number, name: string, radiusTop = radius, segments = 28): THREE.Mesh {
  return mesh(new THREE.CylinderGeometry(radiusTop, radius, z1 - z0, segments).rotateX(Math.PI / 2).translate(0, 0, (z0 + z1) / 2), name)
}

/** A ring around the x axis at `x`: a tape band or a welded seam on a padded arm. */
function bandX(x: number, radius: number, width: number, name: string): THREE.Mesh {
  return mesh(new THREE.CylinderGeometry(radius, radius, width, 32, 1, true).rotateZ(Math.PI / 2).translate(x, 0, 0), name)
}

/** An inflatable tube: a capsule along z with seam rings. */
function inflatable(radius: number, z0: number, z1: number, name: string): THREE.Group {
  const group = new THREE.Group()
  group.add(mesh(new THREE.CapsuleGeometry(radius, z1 - z0 - 2 * radius, 10, 28).rotateX(Math.PI / 2).translate(0, 0, (z0 + z1) / 2), name))
  return group
}

function at<T extends THREE.Object3D>(object: T, x: number, y: number, z: number): T {
  object.position.set(x, y, z)
  return object
}

/** Text on a canvas, for banners. */
function banner(text: string, background: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 192
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = background
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const cell = 32
  for (const side of [0, 1]) {
    for (let row = 0; row < 3; row++) {
      for (let column = 0; column < 4; column++) {
        if ((row + column) % 2) continue
        ctx.fillStyle = '#ffbe1d'
        ctx.fillRect((side ? canvas.width - 40 - 4 * cell : 40) + column * cell, 48 + row * cell, cell, cell)
      }
    }
  }
  ctx.fillStyle = '#ffffff'
  ctx.font = '900 128px "Arial Black", "Helvetica Neue", Arial, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 8)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

/** A gate over the deck: two inflatable legs standing in the water and a banner beam. */
function gate(text: string, legHeight: number): THREE.Group {
  const group = new THREE.Group()
  const legY = 0.34
  for (const side of [1, -1]) {
    const leg = new THREE.Group()
    // A float collar at the waterline, then stacked sections like the concept's arch.
    leg.add(mesh(new THREE.TorusGeometry(0.06, 0.022, 14, 36).translate(0, 0, 0.012), 'vinyl_white'))
    leg.add(inflatable(0.045, -0.04, legHeight * 0.42, 'vinyl_teal'))
    leg.add(inflatable(0.042, legHeight * 0.36, legHeight + 0.03, 'vinyl_navy'))
    for (const z of [0.66, 0.72, 0.78]) leg.add(mesh(new THREE.TorusGeometry(0.043, 0.006, 8, 32).translate(0, 0, legHeight * z), 'vinyl_yellow'))
    group.add(at(leg, 0, side * legY, 0))
  }
  const beamZ = legHeight + 0.045
  group.add(mesh(new THREE.CapsuleGeometry(0.05, 2 * legY, 10, 24).translate(0, 0, beamZ), 'vinyl_navy'))
  // Banner faces on both sides of the beam.
  const face = new THREE.MeshStandardMaterial({ map: banner(text, '#125189'), roughness: 0.6, name: `banner_${text.toLowerCase()}` })
  for (const side of [1, -1]) {
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.105), face)
    // side 1 faces a viewer coming down the course (looking along +x): the text runs toward
    // their right, which is -y, and the panel's normal points back at them.
    panel.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(
      new THREE.Vector3(0, -side, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(-side, 0, 0),
    ))
    panel.position.set(side * -0.052, 0, beamZ)
    group.add(panel)
  }
  return group
}

export const models: Record<string, () => THREE.Object3D> = {
  // Swing ball. Collision: sphere of radius 0.07 at the body origin.
  'ball': () => {
    const group = new THREE.Group()
    const r = 0.07 + SKIN
    group.add(mesh(new THREE.SphereGeometry(r, 48, 32, 0, Math.PI * 2, 0, Math.PI * 0.42).rotateX(Math.PI / 2), 'vinyl_coral'))
    group.add(mesh(new THREE.SphereGeometry(r, 48, 8, 0, Math.PI * 2, Math.PI * 0.42, Math.PI * 0.16).rotateX(Math.PI / 2), 'vinyl_yellow'))
    group.add(mesh(new THREE.SphereGeometry(r, 48, 32, 0, Math.PI * 2, Math.PI * 0.58, Math.PI * 0.42).rotateX(Math.PI / 2), 'vinyl_coral'))
    // Welded seams along the band's edges, and a harness ring where the rope ties on.
    for (const polar of [0.42, 0.58]) {
      const z = Math.cos(Math.PI * polar) * r
      const ring = Math.sin(Math.PI * polar) * r
      group.add(mesh(new THREE.TorusGeometry(ring, 0.0012, 6, 64).translate(0, 0, z), 'vinyl_white'))
    }
    group.add(post(0.012, r - 0.002, r + 0.006, 'rubber_dark'))
    group.add(mesh(new THREE.TorusGeometry(0.008, 0.002, 8, 20).rotateX(Math.PI / 2).translate(0, 0, r + 0.012), 'chrome'))
    return group
  },

  // Sweeper high arm. Collision: capsule of radius 0.018 from the origin to +0.27 on x.
  'sweeper-high': () => {
    const group = new THREE.Group()
    const r = 0.018 + SKIN
    group.add(mesh(new THREE.CapsuleGeometry(r, 0.27, 12, 28).rotateZ(-Math.PI / 2).translate(0.135, 0, 0), 'vinyl_coral'))
    for (const x of [0.208, 0.226]) group.add(bandX(x, r + 0.0005, 0.008, 'vinyl_white'))
    group.add(bandX(0.06, r + 0.0005, 0.016, 'vinyl_yellow'))
    for (const x of [0.11, 0.165]) group.add(bandX(x, r + 0.0003, 0.0012, 'vinyl_white'))
    // A recessed valve on the tip's upper side.
    group.add(at(post(0.0035, 0, 0.002, 'rubber_dark'), 0.25, 0, r - 0.0008))
    return group
  },

  // Sweeper low arm. Collision: capsule of radius 0.012 from the origin to -0.27 on x.
  'sweeper-low': () => {
    const group = new THREE.Group()
    const r = 0.012 + SKIN
    group.add(mesh(new THREE.CapsuleGeometry(r, 0.27, 12, 24).rotateZ(-Math.PI / 2).translate(-0.135, 0, 0), 'vinyl_yellow'))
    for (const x of [-0.215, -0.23]) group.add(bandX(x, r + 0.0005, 0.007, 'vinyl_white'))
    group.add(bandX(-0.05, r + 0.0005, 0.014, 'vinyl_coral'))
    return group
  },

  // Pusher paddle. Collision: box 0.10 x 0.04 x 0.14 centred on the body origin.
  'paddle': () => {
    const group = new THREE.Group()
    const [sx, sy, sz] = [0.1 + 2 * SKIN, 0.04 + 2 * SKIN, 0.14 + 2 * SKIN]
    group.add(mesh(new THREE.BoxGeometry(sx, sy, sz), 'foam_coral'))
    // Warning bars on both striking faces, flush with the pad.
    for (const side of [1, -1]) {
      for (const z of [-0.036, -0.012, 0.012, 0.036]) {
        const bar = mesh(new THREE.BoxGeometry(0.066, 0.0012, 0.011), 'vinyl_yellow')
        group.add(at(bar, 0, side * (sy / 2), z))
      }
    }
    // A stitched edge binding round the pad.
    for (const z of [-sz / 2, sz / 2]) group.add(at(mesh(new THREE.BoxGeometry(sx + 0.001, sy + 0.001, 0.004), 'vinyl_white'), 0, 0, z - Math.sign(z) * 0.002))
    return group
  },

  // Tall enough that the chase camera, about 0.5 m up, looks under the banner.
  'finish-arch': () => gate('FINISH', 0.66),
  'start-gantry': () => gate('START', 0.62),

  // A lifebuoy lying on the water, about duck-sized. The origin is at the waterline.
  'lifebuoy': () => {
    const group = new THREE.Group()
    group.add(mesh(new THREE.TorusGeometry(0.085, 0.03, 18, 48).translate(0, 0, 0.012), 'tint'))
    for (let k = 0; k < 4; k++) {
      const wrap = mesh(new THREE.TorusGeometry(0.085, 0.0312, 18, 8, 0.36).rotateZ((k * Math.PI) / 2 - 0.18).translate(0, 0, 0.012), 'vinyl_white')
      group.add(wrap)
    }
    return group
  },

  // A beach ball, big as a house at this scale. The origin is at the waterline.
  'beach-ball': () => {
    const group = new THREE.Group()
    const names = ['vinyl_coral', 'vinyl_white', 'vinyl_yellow', 'vinyl_white', 'vinyl_teal', 'vinyl_white']
    names.forEach((name, k) => {
      group.add(mesh(new THREE.SphereGeometry(0.16, 12, 28, (k * Math.PI) / 3, Math.PI / 3).rotateX(Math.PI / 2 + 0.35), name))
    })
    group.children.forEach((child) => (child.position.z = 0.135))
    return group
  },

  // A striped parasol on the terrace. The origin is at its foot.
  'parasol': () => {
    const group = new THREE.Group()
    group.add(post(0.012, 0, 0.92, 'canvas_white', 0.01, 12))
    group.add(post(0.07, 0, 0.03, 'vinyl_navy', 0.06))
    const gores = 12
    for (let k = 0; k < gores; k++) {
      const canopy = new THREE.ConeGeometry(0.46, 0.17, 3, 1, true, (k * 2 * Math.PI) / gores, (2 * Math.PI) / gores).rotateX(Math.PI / 2).translate(0, 0, 0.86)
      const gore = mesh(canopy, k % 2 ? 'canvas_white' : 'tint')
      ;(gore.material as THREE.Material).side = THREE.DoubleSide
      group.add(gore)
    }
    group.add(at(mesh(new THREE.SphereGeometry(0.014, 12, 8), 'vinyl_navy'), 0, 0, 0.955))
    return group
  },

  // A pennant flag on a pole, for the pool edge. The origin is at its foot.
  'flag': () => {
    const group = new THREE.Group()
    group.add(post(0.006, 0, 0.5, 'vinyl_navy', 0.006, 10))
    const cloth = new THREE.PlaneGeometry(0.16, 0.1, 8, 1)
    const points = cloth.getAttribute('position')
    // A fixed, gentle wave in the cloth so it does not read as a board.
    for (let i = 0; i < points.count; i++) points.setZ(i, Math.sin((points.getX(i) + 0.08) * 34) * 0.006 * ((points.getX(i) + 0.08) / 0.16))
    cloth.computeVertexNormals()
    const flag = mesh(cloth.rotateX(Math.PI / 2).translate(0.086, 0, 0.44), 'tint')
    ;(flag.material as THREE.Material).side = THREE.DoubleSide
    group.add(flag)
    return group
  },

  // A lane rope section: a string of floats, 0.6 m long, lying along x at the waterline.
  'lane-rope': () => {
    const group = new THREE.Group()
    for (let k = 0; k < 10; k++) {
      const float = mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.05, 16).rotateZ(Math.PI / 2).translate(-0.27 + k * 0.06, 0, 0.006), k % 3 === 0 ? 'vinyl_coral' : 'vinyl_white')
      group.add(float)
    }
    return group
  },

  // A small grandstand on the terrace: three tiers of benches. The origin is at the front foot.
  'grandstand': () => {
    const group = new THREE.Group()
    for (let tier = 0; tier < 3; tier++) {
      group.add(at(mesh(new THREE.BoxGeometry(1.1, 0.16, 0.1 + tier * 0.1), 'vinyl_navy'), 0, 0.08 + tier * 0.16, (0.1 + tier * 0.1) / 2))
      group.add(at(mesh(new THREE.BoxGeometry(1.06, 0.1, 0.014), 'wood'), 0, 0.07 + tier * 0.16, 0.107 + tier * 0.1))
    }
    for (const x of [-0.56, 0.56]) group.add(at(mesh(new THREE.BoxGeometry(0.02, 0.5, 0.36), 'vinyl_teal'), x, 0.24, 0.18))
    return group
  },

  // A clipped hedge section, 1.2 m long, to close the terrace off from the horizon.
  'hedge': () => {
    const group = new THREE.Group()
    const body = new THREE.CapsuleGeometry(0.2, 1.0, 6, 14).rotateZ(Math.PI / 2).scale(1, 1, 1.35).translate(0, 0, 0.2)
    group.add(mesh(body, 'hedge'))
    group.add(at(mesh(new THREE.BoxGeometry(1.3, 0.3, 0.06), 'canvas_white'), 0, 0, 0.03))
    return group
  },

  // A pool ladder: two chrome rails bending over the coping. The origin is on the pool edge.
  'ladder': () => {
    const group = new THREE.Group()
    for (const x of [-0.06, 0.06]) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(x, -0.04, -0.2), new THREE.Vector3(x, -0.04, 0.1), new THREE.Vector3(x, 0, 0.16),
        new THREE.Vector3(x, 0.07, 0.16), new THREE.Vector3(x, 0.11, 0.1), new THREE.Vector3(x, 0.11, 0.02),
      ])
      group.add(mesh(new THREE.TubeGeometry(curve, 40, 0.007, 10), 'chrome'))
    }
    for (const z of [-0.15, -0.09, -0.03]) group.add(at(mesh(new THREE.BoxGeometry(0.12, 0.03, 0.006), 'chrome'), 0, -0.04, z))
    return group
  },
}
