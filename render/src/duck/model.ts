// Loads the Microduck meshes once and builds, per rigid body, one merged geometry per material
// slot. Every duck on screen shares these geometries; only materials differ per variant.

import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'
import mounts from './mounts.json'
import { slotFor, type Slot } from './variants'

interface Mount {
  mesh: string
  pos: number[]
  quat: number[]
}

export interface BodyPart {
  slot: Slot
  geometry: THREE.BufferGeometry
}

/** Body name to its drawable parts, in the body's own frame (contract axes, metres). */
export type DuckModel = Map<string, BodyPart[]>

const CREASE_ANGLE = Math.PI / 5

const cache = new Map<string, Promise<DuckModel>>()

export function loadDuckModel(url: string): Promise<DuckModel> {
  let model = cache.get(url)
  if (!model) {
    model = build(url)
    cache.set(url, model)
  }
  return model
}

async function build(url: string): Promise<DuckModel> {
  const loader = new GLTFLoader()
  loader.setMeshoptDecoder(MeshoptDecoder)
  const gltf = await loader.loadAsync(url)
  gltf.scene.updateMatrixWorld(true)

  // The file stores quantised positions; each node's matrix restores metres.
  const meshes = new Map<string, THREE.BufferGeometry>()
  gltf.scene.traverse((node) => {
    const mesh = node as THREE.Mesh
    if (!mesh.isMesh) return
    const geometry = mesh.geometry.clone()
    const position = geometry.getAttribute('position')
    const metres = new Float32Array(position.count * 3)
    const v = new THREE.Vector3()
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).toArray(metres, i * 3)
    }
    const plain = new THREE.BufferGeometry()
    plain.setAttribute('position', new THREE.BufferAttribute(metres, 3))
    plain.setIndex(geometry.getIndex())
    // GLTFLoader strips dots from node names; the original is kept in userData.
    meshes.set(String(mesh.userData.name ?? mesh.name), plain)
  })

  const model: DuckModel = new Map()
  const place = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const p = new THREE.Vector3()
  const one = new THREE.Vector3(1, 1, 1)
  for (const [body, geoms] of Object.entries(mounts.bodies as Record<string, Mount[]>)) {
    const bySlot = new Map<Slot, THREE.BufferGeometry[]>()
    for (const geom of geoms) {
      const source = meshes.get(geom.mesh)
      if (!source) throw new Error(`microduck model has no mesh "${geom.mesh}" (body ${body})`)
      q.set(geom.quat[1], geom.quat[2], geom.quat[3], geom.quat[0])
      place.compose(p.fromArray(geom.pos), q, one)
      // Creasing hashes on a 0.01-unit grid, so it runs in millimetres.
      const mm = source.clone().applyMatrix4(place).scale(1000, 1000, 1000)
      const creased = toCreasedNormals(mm, CREASE_ANGLE).scale(0.001, 0.001, 0.001)
      const slot = slotFor(geom.mesh)
      bySlot.set(slot, [...(bySlot.get(slot) ?? []), creased])
    }
    model.set(body, [...bySlot].map(([slot, list]) => ({ slot, geometry: mergeGeometries(list) })))
  }
  return model
}
