import * as T from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import variants from './palette.json'
import type { Duck } from './types'

export async function loadDuck() {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const { scene } = await loader.loadAsync(import.meta.env.BASE_URL + 'duck/microduck.glb')
  return (duck: Duck) => {
    const palette = variants[duck.color as keyof typeof variants] ?? variants.yellow
    const mat = new T.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.5,
      transparent: duck.ghost,
      opacity: duck.ghost ? 0.32 : 1,
      depthWrite: !duck.ghost,
    })
    return duck.bodies.map((name) => {
      const mesh = scene.getObjectByName(name) as T.Mesh
      if (!mesh?.isMesh) throw Error('No mount for ' + name)
      const g = mesh.geometry.clone()
      g.computeVertexNormals()
      const slots = g.getAttribute('_slot')
      const colors = new T.BufferAttribute(new Float32Array(slots.count * 3), 3)
      for (let i = 0; i < slots.count; i++) {
        const [r, g, b] = palette[slots.getX(i)]
        colors.setXYZ(i, r, g, b)
      }
      g.setAttribute('color', colors)
      const body = new T.Mesh(g, mat)
      body.name = name
      body.castShadow = !duck.ghost
      body.receiveShadow = !duck.ghost
      return body
    })
  }
}
