import * as T from 'three/webgpu'
import { attribute, positionLocal, sin, smoothstep, fwidth } from 'three/tsl'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import variants from './palette.json'
import type { Duck } from './types'

export async function loadDuck() {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const { scene } = await loader.loadAsync(import.meta.env.BASE_URL + 'duck/microduck.glb')
  return (duck: Duck) => {
    const palette =
      duck.color && Object.hasOwn(variants, duck.color)
        ? variants[duck.color as keyof typeof variants]
        : variants.yellow
    const mat = new T.MeshStandardNodeMaterial({
      vertexColors: true,

      transparent: duck.ghost,
      opacity: duck.ghost ? 0.32 : 1,
      depthWrite: !duck.ghost,
    })
    // Keep the print grain in body space and fade it below pixel resolution.
    const finish = attribute('finish', 'vec3')
    const layers = positionLocal.z.mul(4200)
    const grain = sin(layers)
      .mul(0.07)
      .mul(smoothstep(0.1, 3, fwidth(layers)).oneMinus())
    mat.roughnessNode = finish.x.add(grain.mul(finish.z))
    mat.metalnessNode = finish.y
    return duck.bodies.map((name) => {
      const mesh = scene.getObjectByName(name) as T.Mesh
      if (!mesh?.isMesh) throw Error('No mount for ' + name)
      const g = mesh.geometry.clone()
      g.computeVertexNormals()
      const slots = g.getAttribute('_slot')
      const colors = new T.BufferAttribute(new Float32Array(slots.count * 3), 3)
      const surface = new T.BufferAttribute(new Float32Array(slots.count * 3), 3)
      for (let i = 0; i < slots.count; i++) {
        const [r, g, b, roughness, metalness] = palette[slots.getX(i)]
        surface.setXYZ(i, roughness, metalness, metalness === 0 && roughness > 0.1 ? 1 : 0)
        colors.setXYZ(i, r, g, b)
      }
      g.setAttribute('color', colors)
      g.setAttribute('finish', surface)
      const body = new T.Mesh(g, mat)
      body.name = name
      body.castShadow = !duck.ghost
      body.receiveShadow = !duck.ghost
      return body
    })
  }
}
