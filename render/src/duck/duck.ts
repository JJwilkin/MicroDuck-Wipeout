// One duck on screen: a group per rigid body, placed each frame at its recorded pose.

import * as THREE from 'three/webgpu'
import { float, fwidth, normalLocal, positionLocal, sin, smoothstep, transformNormalToView, vec3 } from 'three/tsl'
import type { ReplayDuck } from '../contracts'
import { applyPose } from '../timeline'
import type { DuckModel } from './model'
import { variantFor, type PlasticSpec } from './variants'

const GHOST_OPACITY = 0.3
const LAYER_HEIGHT_M = 0.0004

const materials = new Map<string, THREE.Material>()

function plastic(spec: PlasticSpec, ghost: boolean): THREE.Material {
  const key = JSON.stringify(spec) + ghost
  const cached = materials.get(key)
  if (cached) return cached
  const material = new THREE.MeshPhysicalNodeMaterial({
    color: new THREE.Color(...spec.color),
    roughness: spec.roughness,
    metalness: spec.metalness,
    clearcoat: spec.clearcoat ?? 0,
    clearcoatRoughness: 0.08,
  })
  if (ghost) {
    material.transparent = true
    material.opacity = GHOST_OPACITY
    material.depthWrite = false
  } else if (spec.printed) {
    // FDM layer lines along the body's z. They fade out once a layer is narrower than a
    // pixel, so a broadcast camera sees matte plastic and a close-up sees the print.
    const phase = positionLocal.z.mul((2 * Math.PI) / LAYER_HEIGHT_M)
    const visible = smoothstep(2.0, 0.6, fwidth(phase))
    const line = sin(phase).mul(visible)
    material.roughnessNode = float(spec.roughness).add(line.mul(0.08))
    material.normalNode = transformNormalToView(normalLocal.add(vec3(0, 0, line.mul(0.12))).normalize())
  }
  materials.set(key, material)
  return material
}

export class Duck {
  readonly root = new THREE.Group()
  readonly ghost: boolean
  private readonly bodies: THREE.Group[] = []

  constructor(readonly spec: ReplayDuck, model: DuckModel) {
    this.ghost = spec.ghost === true
    const variant = variantFor(spec.color)
    this.root.name = `duck:${spec.id}`
    for (const name of spec.bodies) {
      const body = new THREE.Group()
      body.name = name
      // A body the model does not know (new gear) still gets a group, so indices stay
      // aligned with the replay; it simply draws nothing.
      for (const part of model.get(name) ?? []) {
        const mesh = new THREE.Mesh(part.geometry, plastic(variant[part.slot], this.ghost))
        mesh.castShadow = !this.ghost
        mesh.receiveShadow = !this.ghost
        if (this.ghost) mesh.renderOrder = 10
        body.add(mesh)
      }
      this.bodies.push(body)
      this.root.add(body)
    }
  }

  /** Places every body from a pose row, blended toward `next` by `a`. */
  pose(row: ArrayLike<number>, next: ArrayLike<number> | undefined, a: number): void {
    for (let b = 0; b < this.bodies.length; b++) applyPose(this.bodies[b], row, next, a, b)
  }

  body(index: number): THREE.Object3D {
    return this.bodies[index]
  }
}
