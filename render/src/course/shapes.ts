// three.js geometry for contract shapes, built in contract axes (z up).

import * as THREE from 'three/webgpu'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type { Box, Shape } from './layout'

/** A box mesh at the box's pose. With an array, materials go [sides, top]. */
export function boxMesh(box: Box, material: THREE.Material | [THREE.Material, THREE.Material], bevel = 0): THREE.Mesh {
  const [sx, sy, sz] = box.size
  const radius = Math.min(bevel, sx / 2, sy / 2, sz / 2)
  const geometry = radius > 0 ? new RoundedBoxGeometry(sx, sy, sz, 2, radius) : new THREE.BoxGeometry(sx, sy, sz)
  // Box faces come in the order +x, -x, +y, -y, +z, -z; +z is the walking surface.
  const materials = Array.isArray(material)
    ? [material[0], material[0], material[0], material[0], material[1], material[0]]
    : material
  const mesh = new THREE.Mesh(geometry, materials)
  mesh.position.set(...box.pos)
  if (box.pitch) mesh.rotation.y = box.pitch
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

/** A cylinder whose axis is z. */
export function cylinderGeometry(radius: number, height: number, segments = 48, radiusTop = radius): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(radiusTop, radius, height, segments).rotateX(Math.PI / 2)
}

/** A capsule between two points on the x axis of its frame. */
export function capsuleAlongX(fromX: number, toX: number, radius: number): THREE.BufferGeometry {
  const length = Math.abs(toX - fromX)
  return new THREE.CapsuleGeometry(radius, length, 12, 24).rotateZ(-Math.PI / 2).translate((fromX + toX) / 2, 0, 0)
}

export function shapeGeometry(shape: Shape): THREE.BufferGeometry {
  if (shape.shape === 'box') {
    const geometry = new THREE.BoxGeometry(...shape.size)
    if (shape.pitch) geometry.rotateY(shape.pitch)
    return geometry.translate(...shape.pos)
  }
  if (shape.shape === 'cylinder') return cylinderGeometry(shape.radius, shape.height).translate(...shape.pos)
  if (shape.shape === 'sphere') return new THREE.SphereGeometry(shape.radius, 32, 20).rotateX(Math.PI / 2).translate(...shape.pos)
  return capsuleAlongX(shape.from[0], shape.to[0], shape.radius).translate(0, shape.from[1], shape.from[2])
}

export function shadowed<T extends THREE.Object3D>(object: T): T {
  object.traverse((node) => {
    node.castShadow = true
    node.receiveShadow = true
  })
  return object
}

/** A flat rectangle lying just above a surface at height z, for painted marks. */
export function decalRect(x0: number, x1: number, y0: number, y1: number, z: number): THREE.BufferGeometry {
  return new THREE.PlaneGeometry(x1 - x0, y1 - y0).translate((x0 + x1) / 2, (y0 + y1) / 2, z)
}

/** A flat chevron pointing along +x, centred on (x, y). */
export function decalChevron(x: number, y: number, z: number, width: number, depth: number, stroke: number): THREE.BufferGeometry {
  const shape = new THREE.Shape()
  const w = width / 2
  shape.moveTo(-depth / 2, -w)
  shape.lineTo(depth / 2, 0)
  shape.lineTo(-depth / 2, w)
  shape.lineTo(-depth / 2 - stroke, w)
  shape.lineTo(depth / 2 - stroke, 0)
  shape.lineTo(-depth / 2 - stroke, -w)
  shape.closePath()
  return new THREE.ShapeGeometry(shape).translate(x, y, z)
}
