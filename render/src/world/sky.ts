// Sky: a gradient dome with a sun and soft clouds, also baked into the environment map that
// lights shaded surfaces. One TSL function serves the backdrop, the bake and the water's
// fallback reflection, so they always agree.

import * as THREE from 'three/webgpu'
import { color, mix, mx_noise_float, normalize, positionWorldDirection, pow, smoothstep, vec2, vec3 } from 'three/tsl'
import type { SkyDef } from './types'

type Vec3Node = THREE.Node<'vec3'>

/** Unit vector toward the sun in three.js world axes (y up). Contract +x is world +x. */
export function sunDirection(sky: SkyDef): THREE.Vector3 {
  const azimuth = THREE.MathUtils.degToRad(sky.sun.azimuth_deg)
  const elevation = THREE.MathUtils.degToRad(sky.sun.elevation_deg)
  return new THREE.Vector3(Math.cos(elevation) * Math.cos(azimuth), Math.sin(elevation), -Math.cos(elevation) * Math.sin(azimuth))
}

/** Sky radiance along a world direction. `withSun` adds the disc and its glow. */
export function skyColor(sky: SkyDef, direction: Vec3Node, withSun: boolean): Vec3Node {
  const dir = normalize(direction)
  const up = dir.y
  const gradient = mix(color(sky.horizon), color(sky.zenith), pow(smoothstep(0.0, 1.0, up.max(0)), 0.55))
  let result: Vec3Node = mix(color(sky.ground), gradient, smoothstep(-0.08, 0.02, up))
  if (sky.clouds) {
    // Clouds on a flat layer far overhead, thinning toward the horizon.
    const plane = vec2(dir.x, dir.z).div(up.max(0.05).add(0.25))
    const puff = mx_noise_float(plane.mul(1.3)).mul(0.6).add(mx_noise_float(plane.mul(3.1).add(7.3)).mul(0.3)).add(0.5)
    const cover = smoothstep(0.55, 0.8, puff).mul(smoothstep(0.03, 0.3, up)).mul(sky.clouds)
    result = mix(result, vec3(1.0, 1.0, 1.0), cover)
  }
  if (withSun) {
    const toSun = dir.dot(vec3(...sunDirection(sky).toArray())).max(0)
    const glow = pow(toSun, 220).mul(0.5).add(pow(toSun, 2400).mul(6))
    result = result.add(color(sky.sun.color).mul(glow))
  }
  return result
}

export interface SkyView {
  light: THREE.DirectionalLight
  dispose(): void
}

/** Sets the scene's backdrop, environment light and sun. The renderer must be initialised. */
export function buildSky(renderer: THREE.WebGPURenderer, scene: THREE.Scene, sky: SkyDef): SkyView {
  scene.backgroundNode = skyColor(sky, positionWorldDirection, true)

  const bakeScene = new THREE.Scene()
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(10, 48, 24),
    new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide }),
  )
  ;(dome.material as THREE.MeshBasicNodeMaterial).colorNode = skyColor(sky, positionWorldDirection, false)
  bakeScene.add(dome)
  const pmrem = new THREE.PMREMGenerator(renderer)
  const environment = pmrem.fromScene(bakeScene, 0.02)
  scene.environment = environment.texture
  scene.environmentIntensity = sky.ambient
  dome.geometry.dispose()

  const light = new THREE.DirectionalLight(new THREE.Color(sky.sun.color), sky.sun.intensity)
  light.castShadow = true
  scene.add(light, light.target)

  if (sky.haze) scene.fog = new THREE.FogExp2(new THREE.Color(sky.haze.color), 1 / sky.haze.distance_m)

  return {
    light,
    dispose() {
      environment.dispose()
      pmrem.dispose()
      scene.remove(light, light.target)
    },
  }
}
