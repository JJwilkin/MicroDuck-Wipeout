// Turns a world pack's material definitions into node materials. Textures are projected in
// metres from position, so procedural course geometry needs no UVs.

import * as THREE from 'three/webgpu'
import { bumpMap, color, float, normalLocal, normalWorld, positionLocal, positionWorld, texture, triplanarTexture } from 'three/tsl'
import type { MaterialDef, WorldPack } from './types'

export type Projection = 'world' | 'local'

export class MaterialLibrary {
  private readonly cache = new Map<string, THREE.MeshPhysicalNodeMaterial>()
  private readonly textures = new Map<string, THREE.Texture>()

  constructor(private readonly world: WorldPack, private readonly baseUrl: string) {}

  /** `projection` picks the frame textures stick to: the course, or a moving body. */
  get(name: string, projection: Projection = 'world'): THREE.MeshPhysicalNodeMaterial {
    const key = `${name}|${projection}`
    const cached = this.cache.get(key)
    if (cached) return cached
    const def = this.world.materials[name]
    if (!def) throw new Error(`world "${this.world.name}" has no material "${name}"`)
    const material = this.build(def, projection)
    material.name = name
    this.cache.set(key, material)
    return material
  }

  /** The material at position `k` of a cycle. */
  cycle(ref: string | string[], k: number, projection: Projection = 'world'): THREE.MeshPhysicalNodeMaterial {
    return this.get(Array.isArray(ref) ? ref[k % ref.length] : ref, projection)
  }

  has(name: string | undefined): name is string {
    return name !== undefined && name in this.world.materials
  }

  private build(def: MaterialDef, projection: Projection): THREE.MeshPhysicalNodeMaterial {
    const material = new THREE.MeshPhysicalNodeMaterial({
      color: new THREE.Color(def.color),
      roughness: def.roughness ?? 0.6,
      metalness: def.metalness ?? 0,
      clearcoat: def.clearcoat ?? 0,
      clearcoatRoughness: 0.12,
    })
    if (def.sheen) {
      material.sheen = def.sheen
      material.sheenRoughness = 0.45
      material.sheenColor = new THREE.Color(def.sheen_color ?? def.color)
    }
    if (def.emissive) material.emissive = new THREE.Color(def.emissive)
    if (def.opacity !== undefined && def.opacity < 1) {
      material.transparent = true
      material.opacity = def.opacity
    }
    const scale = float(1 / (def.tile_m ?? 0.1))
    const position = projection === 'world' ? positionWorld : positionLocal
    const normal = projection === 'world' ? normalWorld : normalLocal
    if (def.map) {
      const map = texture(this.texture(def.map, true))
      material.colorNode = triplanarTexture(map, null, null, scale, position, normal).mul(color(def.color))
    }
    if (def.bump_map) {
      const height = texture(this.texture(def.bump_map, false))
      material.normalNode = bumpMap(triplanarTexture(height, null, null, scale, position, normal).r, float(def.bump_scale ?? 1))
    }
    return material
  }

  private texture(path: string, color: boolean): THREE.Texture {
    const key = `${path}|${color}`
    let loaded = this.textures.get(key)
    if (!loaded) {
      loaded = new THREE.TextureLoader().load(this.baseUrl + path)
      loaded.wrapS = loaded.wrapT = THREE.RepeatWrapping
      loaded.anisotropy = 8
      loaded.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace
      this.textures.set(key, loaded)
    }
    return loaded
  }

  dispose(): void {
    for (const material of this.cache.values()) material.dispose()
    for (const loaded of this.textures.values()) loaded.dispose()
  }
}
