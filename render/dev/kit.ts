// Page driven by `pnpm build:world`: turns a world kit's code-defined models and textures
// into files. Models are exported as binary glTF (y up); textures as WebP.

import * as THREE from 'three/webgpu'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'

interface Kit {
  models: Record<string, () => THREE.Object3D>
  textures: Record<string, { size: number; paint(ctx: CanvasRenderingContext2D, size: number): void }>
}

const kits = import.meta.glob<Kit>('../worldkit/*/index.ts')

function base64(bytes: ArrayBuffer): string {
  let binary = ''
  const view = new Uint8Array(bytes)
  for (let i = 0; i < view.length; i += 0x8000) binary += String.fromCharCode(...view.subarray(i, i + 0x8000))
  return btoa(binary)
}

const api = {
  async build(world: string): Promise<{ models: Record<string, string>; textures: Record<string, string> }> {
    const load = kits[`../worldkit/${world}/index.ts`]
    if (!load) throw new Error(`no kit for world "${world}" in render/worldkit/`)
    const kit = await load()
    const out = { models: {} as Record<string, string>, textures: {} as Record<string, string> }
    for (const [name, make] of Object.entries(kit.models)) {
      // Kits model in contract axes (z up); glTF is y up.
      const root = new THREE.Group()
      root.name = name
      root.rotation.x = -Math.PI / 2
      root.add(make())
      root.updateMatrixWorld(true)
      const glb = await new GLTFExporter().parseAsync(root, { binary: true }) as ArrayBuffer
      out.models[name] = base64(glb)
    }
    for (const [name, source] of Object.entries(kit.textures)) {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = source.size
      source.paint(canvas.getContext('2d')!, source.size)
      out.textures[name] = canvas.toDataURL('image/webp', 0.9).split(',')[1]
    }
    return out
  },
}

declare global {
  interface Window { kit: typeof api }
}
window.kit = api
