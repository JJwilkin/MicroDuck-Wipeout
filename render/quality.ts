import * as T from 'three/webgpu'
import { pass, vec3 } from 'three/tsl'
import { ao } from 'three/addons/tsl/display/GTAONode.js'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'

export type Quality = 'low' | 'medium' | 'high'
export function quality(renderer: T.WebGPURenderer, scene: T.Scene, camera: T.PerspectiveCamera) {
  renderer.toneMapping = T.NeutralToneMapping
  renderer.toneMappingExposure = 1.08
  const scenePass = pass(scene, camera)
  const image = scenePass.getTextureNode()
  // GTAO reconstructs normals from depth when no normal buffer is supplied.
  const occlusion = ao(scenePass.getTextureNode('depth'), null!, camera)
  occlusion.resolutionScale = 0.5
  occlusion.samples.value = 8
  occlusion.radius.value = 0.044
  occlusion.thickness.value = 0.027
  const glow = bloom(image, 0.11, 0.32, 0.88)
  // A scrub or offline export can request several poses in one animation frame.
  for (const node of [scenePass, glow, occlusion]) node.updateBeforeType = T.NodeUpdateType.RENDER
  const pipeline = new T.RenderPipeline(renderer)
  pipeline.outputNode = image.rgb
    .mul(vec3(1.03, 1.01, 0.985))
    .mul(occlusion.getTextureNode().r.mul(0.44).add(0.56))
    .add(glow.rgb)
  let tier: Quality = 'high',
    elapsed = 0,
    count = 0,
    ratio = 1
  const max = { low: 0.7, medium: 0.88, high: 1 }
  function select(next: Quality) {
    tier = next
    elapsed = count = 0
    renderer.shadowMap.enabled = tier !== 'low'
    renderer.setPixelRatio((ratio = max[tier]))
  }
  function measure(dt: number) {
    if (dt <= 0 || dt > 200) return
    elapsed += dt
    if (++count < 45) return
    const fps = (count * 1000) / elapsed,
      goal = tier === 'low' ? 30 : 60
    const next = T.MathUtils.clamp(
      ratio + (fps < goal * 0.9 ? -0.1 : fps > goal * 0.98 ? 0.05 : 0),
      0.5,
      max[tier],
    )
    if (next !== ratio) renderer.setPixelRatio((ratio = next))
    elapsed = count = 0
  }
  return {
    select,
    measure,
    render() {
      if (tier === 'high') pipeline.render()
      else renderer.render(scene, camera)
    },
    dispose() {
      glow.dispose()
      occlusion.dispose()
      scenePass.dispose()
      pipeline.dispose()
    },
  }
}
