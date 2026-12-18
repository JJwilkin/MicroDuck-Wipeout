// The water surface and pool. Purely visual: the simulation has no water, and nothing here
// feeds back into a pose. Every input is replay time or a recorded position, so seeking to a
// time always draws the same water.

import * as THREE from 'three/webgpu'
import {
  Fn, Loop, cameraFar, cameraNear, cameraPosition, color, cos, dot, exp, float, fwidth, length, linearDepth, max,
  mix, mx_noise_float, mx_worley_noise_float, normalize, perspectiveDepthToViewZ, positionView,
  positionWorld, pow, reflect, reflector, screenUV, sin, smoothstep, texture, uniform, uniformArray,
  vec2, vec3, vec4, viewportDepthTexture, viewportSharedTexture,
} from 'three/tsl'
import type { CourseSpec } from '../contracts'
import { deckExtent } from '../course/layout'
import type { Footprint } from '../course/build'
import type { MaterialLibrary } from './materials'
import { skyColor, sunDirection } from './sky'
import type { SkyDef, WaterDef } from './types'

type Vec3Node = THREE.Node<'vec3'>

export const MAX_RIPPLES = 16
const RIPPLE_SPEED = 0.22
const RIPPLE_LIFE = 2.2

/** A ring spreading from a point on the surface. */
export interface Ripple {
  x: number
  y: number
  /** Replay time the ring started. */
  t0: number
  strength: number
}

export interface WaterView {
  group: THREE.Group
  /** `ripples` are in contract coordinates. */
  update(t: number, ripples: Ripple[]): void
  dispose(): void
}

interface WaterOptions {
  course: CourseSpec
  water: WaterDef
  sky: SkyDef
  footprint: Footprint
  materials: MaterialLibrary
  /** High quality adds the planar reflection and refraction. */
  high: boolean
}

/** Paints the deck's outline into a soft mask the shader uses to put foam at its edges. */
function footprintMask(course: CourseSpec, footprint: Footprint, margin: number): { mask: THREE.CanvasTexture; bounds: THREE.Vector4 } {
  const extent = deckExtent(course)
  const x0 = extent.x0 - margin
  const width = extent.x1 - extent.x0 + 2 * margin
  const y0 = -(course.deck.half_width + margin + 0.1)
  const depth = -2 * y0
  const pxPerMetre = Math.min(400, 4096 / width)
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(width * pxPerMetre)
  canvas.height = Math.ceil(depth * pxPerMetre)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  // Two passes: a wide soft halo for the foam band, then the hard footprint on top.
  for (const [blur, shade] of [[0.035 * pxPerMetre, '#fff'], [0, '#fff']] as const) {
    ctx.filter = blur ? `blur(${blur}px)` : 'none'
    ctx.fillStyle = shade
    for (const r of footprint.rects) ctx.fillRect((r.x0 - x0) * pxPerMetre, (r.y0 - y0) * pxPerMetre, (r.x1 - r.x0) * pxPerMetre, (r.y1 - r.y0) * pxPerMetre)
    for (const d of footprint.discs) {
      ctx.beginPath()
      ctx.arc((d.x - x0) * pxPerMetre, (d.y - y0) * pxPerMetre, d.r * pxPerMetre, 0, 2 * Math.PI)
      ctx.fill()
    }
  }
  const mask = new THREE.CanvasTexture(canvas)
  mask.colorSpace = THREE.NoColorSpace
  mask.flipY = false
  return { mask, bounds: new THREE.Vector4(x0, y0, width, depth) }
}

/** Bright wandering lines of focused light on the pool floor. */
const caustics = Fn(([p, t]: [THREE.Node<'vec2'>, THREE.Node<'float'>]) => {
  const flow = vec2(t.mul(0.021), t.mul(0.013))
  const warp = vec2(mx_noise_float(vec3(p.mul(5.0), t.mul(0.25))), mx_noise_float(vec3(p.mul(5.0).add(11.0), t.mul(0.25)))).mul(0.035)
  const a = mx_worley_noise_float(vec3(p.add(warp).add(flow).mul(11.0), t.mul(0.18)))
  const b = mx_worley_noise_float(vec3(p.sub(warp).sub(flow).mul(17.0).add(3.7), t.mul(0.23)))
  return pow(a.min(b).mul(1.9).clamp(0, 1), 2.6)
})

export function buildWater(options: WaterOptions): WaterView {
  const { course, water, sky, footprint, materials, high } = options
  const group = new THREE.Group()
  group.name = 'water'
  const extent = deckExtent(course)
  const depth = water.depth_m ?? 0.3
  const floorZ = course.water_z - depth
  const uTime = uniform(0)
  const rippleData = Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4(0, 0, -1000, 0))
  const uRipples = uniformArray(rippleData, 'vec4')

  const centreX = (extent.x0 + extent.x1) / 2
  const pool = water.pool
  const halfLength = pool ? (extent.x1 - extent.x0) / 2 + pool.margin_x_m : 60
  const halfWidth = pool ? pool.half_width_m : 60

  // Pool floor and walls, lit by caustics.
  if (water.floor) {
    const floorMaterial = materials.get(water.floor).clone()
    if (water.caustics) {
      const p = vec2(positionWorld.x, positionWorld.z)
      const light = caustics(p, uTime).mul(water.caustics * 1.6)
      const base = (floorMaterial.colorNode ?? color(floorMaterial.color)) as Vec3Node
      floorMaterial.colorNode = base.mul(light.add(0.85))
    }
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(2 * halfLength, 2 * halfWidth).translate(centreX, 0, floorZ), floorMaterial)
    floor.receiveShadow = true
    group.add(floor)
    if (pool) {
      const wall = materials.get(pool.wall ?? water.floor)
      const coping = materials.get(pool.coping)
      const lip = 0.02
      const copingWidth = 0.09
      const wallHeight = depth + lip
      const outerX = halfLength + copingWidth
      const outerY = halfWidth + copingWidth
      for (const side of [1, -1]) {
        const long = new THREE.Mesh(new THREE.BoxGeometry(2 * halfLength, 0.02, wallHeight).translate(centreX, side * (halfWidth + 0.01), floorZ + wallHeight / 2), wall)
        const short = new THREE.Mesh(new THREE.BoxGeometry(0.02, 2 * halfWidth, wallHeight).translate(centreX + side * (halfLength + 0.01), 0, floorZ + wallHeight / 2), wall)
        const copingLong = new THREE.Mesh(new THREE.BoxGeometry(2 * outerX, copingWidth, 0.025).translate(centreX, side * (halfWidth + copingWidth / 2), course.water_z + lip), coping)
        const copingShort = new THREE.Mesh(new THREE.BoxGeometry(copingWidth, 2 * halfWidth, 0.025).translate(centreX + side * (halfLength + copingWidth / 2), 0, course.water_z + lip), coping)
        for (const mesh of [long, short, copingLong, copingShort]) {
          mesh.receiveShadow = true
          mesh.castShadow = true
          group.add(mesh)
        }
      }
      // The ground around the pool: a frame of four slabs so nothing covers the water.
      const ground = materials.get(pool.surround)
      const far = 40
      const groundZ = course.water_z + lip + 0.008
      const slabs: [number, number, number, number][] = [
        [centreX, outerY + far / 2, 2 * (outerX + far), far],
        [centreX, -(outerY + far / 2), 2 * (outerX + far), far],
        [centreX + outerX + far / 2, 0, far, 2 * outerY],
        [centreX - outerX - far / 2, 0, far, 2 * outerY],
      ]
      for (const [x, y, sx, sy] of slabs) {
        const slab = new THREE.Mesh(new THREE.PlaneGeometry(sx, sy).translate(x, y, groundZ), ground)
        slab.receiveShadow = true
        group.add(slab)
      }
    }
  }

  // The surface.
  const { mask, bounds } = footprintMask(course, footprint, 0.3)
  const uBounds = uniform(bounds)
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true })
  material.fog = true
  const waveHeight = water.wave_m ?? 0.002

  let reflection: ReturnType<typeof reflector> | undefined
  if (high && water.reflection) {
    reflection = reflector({ resolutionScale: 0.5 })
  }

  const surface = Fn(() => {
    // p is (course x, -course y): the horizontal world plane.
    const p = vec2(positionWorld.x, positionWorld.z)

    // Slope of the surface: a few crossing swells plus fine chop, all tied to replay time.
    const slope = vec2(0, 0).toVar()
    // Waves narrower than a couple of pixels are dropped, or the horizon shimmers.
    const pixel = length(fwidth(p))
    const swells: [number, number, number, number][] = [
      [0.9, 0.44, 0.19, 1.0], [-0.5, 0.87, 0.11, 0.7], [0.2, -0.98, 0.067, 0.45], [-0.94, -0.34, 0.041, 0.3],
    ]
    for (const [dx, dy, wavelength, weight] of swells) {
      const k = (2 * Math.PI) / wavelength
      const speed = Math.sqrt(9.81 / k) * 0.35
      const phase = p.dot(vec2(dx, dy)).mul(k).add(uTime.mul(speed * k))
      const resolved = smoothstep(wavelength * 0.45, wavelength * 0.12, pixel)
      slope.addAssign(vec2(dx, dy).mul(cos(phase).mul(waveHeight * k * weight)).mul(resolved))
    }
    const chop = vec2(
      mx_noise_float(vec3(p.mul(38.0), uTime.mul(0.9))),
      mx_noise_float(vec3(p.mul(38.0).add(19.0), uTime.mul(0.9))),
    )
    slope.addAssign(chop.mul(waveHeight * 22).mul(smoothstep(0.012, 0.003, pixel)))

    // Rings from moving obstacles and splashes.
    const crest = float(0).toVar()
    Loop(MAX_RIPPLES, ({ i }) => {
      // The array's element type is not carried by its typings.
      const ripple = uRipples.element(i) as unknown as THREE.Node<'vec4'>
      const age = uTime.sub(ripple.z)
      const offset = p.sub(vec2(ripple.x, ripple.y.negate()))
      const distance = length(offset).max(1e-4)
      const front = age.mul(RIPPLE_SPEED)
      const envelope = exp(distance.sub(front).div(0.035).pow2().negate())
        .mul(smoothstep(0.0, 0.08, age)).mul(smoothstep(RIPPLE_LIFE, RIPPLE_LIFE * 0.4, age)).mul(ripple.w)
      const wave = cos(distance.sub(front).mul(150.0))
      slope.addAssign(offset.div(distance).mul(wave).mul(envelope).mul(0.35))
      crest.addAssign(envelope.mul(wave.mul(0.5).add(0.5)))
    })

    const normal = normalize(vec3(slope.x.negate(), 1.0, slope.y.negate()))
    const view = normalize(cameraPosition.sub(positionWorld))
    const facing = dot(normal, view).clamp(0, 1)
    const fresnel = float(0.02).add(pow(float(1).sub(facing), 5).mul(0.98))

    // What is under the surface.
    let below: Vec3Node
    if (high && water.floor) {
      const bend = vec2(slope.x, slope.y.negate()).mul(0.6)
      const bentUV = screenUV.add(bend.mul(0.05))
      const own = linearDepth()
      const bentIsBehind = linearDepth(viewportDepthTexture(bentUV)).greaterThan(own)
      const uvUsed = bentIsBehind.select(bentUV, screenUV)
      const seen = viewportSharedTexture(uvUsed).rgb
      const sceneZ = perspectiveDepthToViewZ(viewportDepthTexture(uvUsed), cameraNear, cameraFar)
      const path = positionView.z.sub(sceneZ).max(0)
      const murk = float(1).sub(exp(path.mul(-2.2 / depth)))
      below = mix(seen.mul(mix(vec3(1, 1, 1), color(water.shallow), 0.55)), color(water.deep), murk.mul(0.75))
    } else {
      below = mix(color(water.shallow), color(water.deep), facing.oneMinus().mul(0.6).add(0.2))
    }

    // What is mirrored in it.
    const mirrored = reflect(view.negate(), normal)
    let above: Vec3Node = skyColor(sky, vec3(mirrored.x, mirrored.y.abs(), mirrored.z), false)
    if (reflection) {
      const sample = reflection.sample(reflection.uvNode!.add(vec2(slope.x, slope.y).mul(0.04)))
      above = mix(above, sample.rgb, sample.a.clamp(0, 1))
    }
    const sun = vec3(...sunDirection(sky).toArray())
    // A broad, soft sun path; a needle-sharp one sparkles into noise at broadcast distances.
    const glint = pow(max(dot(mirrored, sun), 0), 70).mul(sky.sun.intensity * 0.12).mul(smoothstep(0.02, 0.004, pixel))

    // Foam hugging the deck, breaking up with the chop, plus a trace on ring crests.
    const maskUV = p.mul(vec2(1, -1)).sub(uBounds.xy).div(uBounds.zw)
    const near = texture(mask, maskUV).r
    const lap = sin(uTime.mul(1.7).add(p.x.mul(23.0)).add(p.y.mul(17.0))).mul(0.06)
    const breakup = mx_noise_float(vec3(p.mul(55.0), uTime.mul(0.6))).mul(0.22)
    const foamAmount = smoothstep(0.16, 0.34, near.add(lap).add(breakup)).mul(0.85).mul(water.foam ?? 0)
      .add(smoothstep(0.35, 0.9, crest).mul(0.55))
      .clamp(0, 1)

    const lit = mix(below, above, fresnel).add(color(sky.sun.color).mul(glint))
    return vec4(mix(lit, color(water.foam_color ?? '#ffffff'), foamAmount), 1)
  })

  material.colorNode = surface()

  const plane = new THREE.Mesh(new THREE.PlaneGeometry(2 * halfLength, 2 * halfWidth).translate(centreX, 0, course.water_z), material)
  plane.renderOrder = 5
  plane.name = 'water-surface'
  group.add(plane)
  if (reflection) {
    // The mirror plane is the target's local +z, which is up inside the z-up course group.
    reflection.target.position.set(0, 0, course.water_z)
    group.add(reflection.target)
  }

  return {
    group,
    update(t, ripples) {
      uTime.value = t
      for (let i = 0; i < MAX_RIPPLES; i++) {
        const ripple = ripples[i]
        if (ripple) rippleData[i].set(ripple.x, ripple.y, ripple.t0, ripple.strength)
        else rippleData[i].set(0, 0, -1000, 0)
      }
    },
    dispose() {
      mask.dispose()
      material.dispose()
    },
  }
}

export { RIPPLE_LIFE }
