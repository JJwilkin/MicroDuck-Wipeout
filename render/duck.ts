import * as T from 'three/webgpu'
import { attribute, positionLocal, sin, smoothstep, fwidth } from 'three/tsl'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import variants from './palette.json'
import type { Duck } from './types'

export async function duckModel() {
  const response = await fetch(import.meta.env.BASE_URL + 'duck/microduck.glb')
  if (!response.ok) throw Error('Could not load the duck model')
  return response.arrayBuffer()
}

export async function loadDuck(lowDetail = false, model?: ArrayBuffer) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const { scene } = await loader.parseAsync(model ?? (await duckModel()), '')
  if (lowDetail) {
    // Reduce the shared stock mesh once, before cloning it for the eight lanes.
    // @ts-expect-error Three ships the simplifier without types.
    const { MeshoptSimplifier } = await import('three/addons/libs/meshopt_simplifier.module.js')
    await MeshoptSimplifier.ready
    scene.traverse((part) => {
      if (!(part instanceof T.Mesh)) return
      const g = part.geometry
      const [indices] = MeshoptSimplifier.simplify(
        g.index.array,
        g.attributes.position.array,
        3,
        3 * Math.floor(g.index.count / 36),
        0.015,
        ['Permissive'],
      )
      g.setIndex(new T.BufferAttribute(indices, 1))
    })
  }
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
    // Stand-ins until the skates art lands (task SK): a plain steel blade on each holder, lower
    // edge 3 mm above the holder origin; the wheels are physics only and stay hidden.
    const steel = new T.MeshStandardNodeMaterial({ color: 0xc4ccd6, metalness: 0.9, roughness: 0.3 })
    const blade = new T.BoxGeometry(0.055, 0.002, 0.018).translate(0.008, 0, 0.012)
    return duck.bodies.map((name) => {
      if (/^skate_[lr]$/.test(name) || /^skate_[lr]_w\d$/.test(name)) {
        const part = new T.Mesh(blade, steel)
        part.name = name
        part.visible = !name.includes('_w')
        part.castShadow = !duck.ghost
        return part
      }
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
