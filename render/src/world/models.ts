// Loads the .glb models a world pack names. Models use glTF axes (y up); `instance` returns
// a copy wrapped for the z-up course frame. A model material whose name matches one of the
// world's materials is replaced by it, so packs keep one definition of each surface.

import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import type { MaterialLibrary } from './materials'
import type { WorldPack } from './types'

function modelPaths(world: WorldPack): string[] {
  const paths = new Set<string>()
  const visit = (value: unknown): void => {
    if (!value || typeof value !== 'object') return
    for (const [key, child] of Object.entries(value)) {
      if (key === 'model' && typeof child === 'string') paths.add(child)
      else visit(child)
    }
  }
  visit(world)
  return [...paths]
}

export class ModelLibrary {
  private readonly scenes = new Map<string, THREE.Object3D>()

  constructor(private readonly world: WorldPack, private readonly baseUrl: string, private readonly materials: MaterialLibrary) {}

  async load(): Promise<void> {
    const loader = new GLTFLoader()
    loader.setMeshoptDecoder(MeshoptDecoder)
    await Promise.all(modelPaths(this.world).map(async (path) => {
      const gltf = await loader.loadAsync(this.baseUrl + path)
      gltf.scene.traverse((node) => {
        const mesh = node as THREE.Mesh
        if (!mesh.isMesh) return
        mesh.castShadow = true
        mesh.receiveShadow = true
        const own = mesh.material as THREE.Material
        if (this.materials.has(own.name)) mesh.material = this.materials.get(own.name, 'local')
      })
      this.scenes.set(path, gltf.scene)
    }))
  }

  /** A copy of the model, oriented for a z-up parent. `tint` recolours the material named "tint". */
  instance(path: string, tint?: string): THREE.Group {
    const source = this.scenes.get(path)
    if (!source) throw new Error(`model "${path}" was not loaded`)
    const copy = source.clone(true)
    if (tint) {
      copy.traverse((node) => {
        const mesh = node as THREE.Mesh
        if (!mesh.isMesh || (mesh.material as THREE.Material).name !== 'tint') return
        const tinted = (mesh.material as THREE.MeshStandardMaterial).clone()
        tinted.color = new THREE.Color(tint)
        mesh.material = tinted
      })
    }
    const wrapper = new THREE.Group()
    wrapper.rotation.x = Math.PI / 2
    wrapper.add(copy)
    const outer = new THREE.Group()
    outer.add(wrapper)
    return outer
  }
}
