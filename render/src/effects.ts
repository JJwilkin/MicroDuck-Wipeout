// Effects drawn from replay events. Every particle's position is a closed-form function of
// (replay time - event time), with its launch drawn from a generator seeded by the event's
// index, so effects are exact under seek, pause and reverse and never feed back into physics.

import * as THREE from 'three/webgpu'
import type { CourseSpec, Replay, ReplayEvent } from './contracts'
import type { Ripple } from './world/water'
import type { EffectsDef } from './world/types'

const GRAVITY = 9.81
const MAX_SPHERES = 900
const MAX_FLAKES = 400

interface Particle {
  t0: number
  life: number
  origin: [number, number, number]
  velocity: [number, number, number]
  size: number
  color: THREE.Color
  /** 1 falls freely, 0 floats; in between is drag-limited confetti. */
  gravity: number
  spin: number
  /** Droplets vanish at the waterline; dust does not. */
  sinks: boolean
}

function mulberry(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const DEFAULTS: Required<EffectsDef> = {
  splash: { color: '#cfefff', foam: '#ffffff' },
  hit: { colors: ['#ffffff', '#ffd23f'] },
  finish: { colors: ['#ff493d', '#ffbe1d', '#2ac7cf', '#ffffff'] },
  land: { color: '#f3ead8' },
}

export class Effects {
  readonly group = new THREE.Group()
  private readonly spheres: Particle[] = []
  private readonly flakes: Particle[] = []
  private readonly sphereMesh: THREE.InstancedMesh
  private readonly flakeMesh: THREE.InstancedMesh
  private readonly splashes: Ripple[] = []
  private readonly dummy = new THREE.Object3D()

  constructor(replay: Replay, course: CourseSpec, def: EffectsDef | undefined) {
    const look = { ...DEFAULTS, ...def }
    const sphereMaterial = new THREE.MeshStandardNodeMaterial({ roughness: 0.25 })
    this.sphereMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), sphereMaterial, MAX_SPHERES)
    const flakeMaterial = new THREE.MeshStandardNodeMaterial({ roughness: 0.6, side: THREE.DoubleSide })
    this.flakeMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 0.6), flakeMaterial, MAX_FLAKES)
    for (const mesh of [this.sphereMesh, this.flakeMesh]) {
      mesh.frustumCulled = false
      mesh.castShadow = true
      mesh.count = 0
      this.group.add(mesh)
    }
    replay.events.forEach((event, index) => {
      if (event.duck !== undefined && replay.ducks[event.duck]?.ghost) return
      this.addEvent(event, index, course, look)
    })
    this.sphereMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SPHERES * 3), 3)
    this.flakeMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_FLAKES * 3), 3)
  }

  /** Adds the particles of one event. Also used for events that arrive during live play. */
  addEvent(event: ReplayEvent, index: number, course: CourseSpec, look: Required<EffectsDef> = DEFAULTS): void {
    const random = mulberry(index * 7919 + 17)
    const spread = (): number => random() * 2 - 1
    const pos = event.pos
    if (event.type === 'splash' && pos) {
      const energy = THREE.MathUtils.clamp((event.speed ?? 0.8) / 1.2, 0.5, 1.6)
      const surface: [number, number, number] = [pos[0], pos[1], course.water_z]
      const water = new THREE.Color(look.splash.color)
      const foam = new THREE.Color(look.splash.foam)
      for (let i = 0; i < 110; i++) {
        const angle = random() * 2 * Math.PI
        // A crown thrown outward plus a taller, narrower central jet.
        const jet = i % 4 === 0
        const out = (jet ? 0.12 : 0.55) * (0.5 + random()) * energy
        const up = (jet ? 2.1 : 1.35) * (0.55 + 0.6 * random()) * energy
        this.spheres.push({
          t0: event.t + random() * 0.05, life: 0.9, origin: [surface[0] + spread() * 0.02, surface[1] + spread() * 0.02, surface[2]],
          velocity: [Math.cos(angle) * out, Math.sin(angle) * out, up], size: 0.004 + random() * 0.008,
          color: random() < 0.45 ? foam : water, gravity: 1, spin: 0, sinks: true,
        })
      }
      this.splashes.push({ x: pos[0], y: pos[1], t0: event.t, strength: 1.2 * energy })
      this.splashes.push({ x: pos[0], y: pos[1], t0: event.t + 0.22, strength: 0.7 * energy })
    } else if (event.type === 'hit' && pos) {
      const energy = THREE.MathUtils.clamp((event.speed ?? 0.5) / 0.8, 0.5, 1.8)
      for (let i = 0; i < 14; i++) {
        const direction = new THREE.Vector3(spread(), spread(), spread() * 0.6 + 0.4).normalize().multiplyScalar(0.5 * energy * (0.5 + random()))
        this.spheres.push({
          t0: event.t, life: 0.32, origin: [pos[0], pos[1], pos[2]], velocity: [direction.x, direction.y, direction.z],
          size: 0.005 + random() * 0.006, color: new THREE.Color(look.hit.colors[i % look.hit.colors.length]), gravity: 0.15, spin: 0, sinks: false,
        })
      }
    } else if (event.type === 'land' && pos) {
      for (let i = 0; i < 8; i++) {
        const angle = (i / 8) * 2 * Math.PI + random()
        const out = 0.22 * (0.6 + random() * 0.6)
        this.spheres.push({
          t0: event.t, life: 0.28, origin: [pos[0], pos[1], course.deck.top_z + 0.004], velocity: [Math.cos(angle) * out, Math.sin(angle) * out, 0.12],
          size: 0.004 + random() * 0.003, color: new THREE.Color(look.land.color), gravity: 0.1, spin: 0, sinks: false,
        })
      }
    } else if (event.type === 'finish') {
      const x = pos?.[0] ?? course.finish_x
      for (let i = 0; i < 160; i++) {
        this.flakes.push({
          t0: event.t + random() * 0.5, life: 3.2,
          origin: [x + spread() * 0.12, spread() * (course.deck.half_width + 0.1), course.deck.top_z + 0.42 + random() * 0.15],
          velocity: [spread() * 0.18, spread() * 0.18, 0.25 + random() * 0.35], size: 0.012 + random() * 0.008,
          color: new THREE.Color(look.finish.colors[i % look.finish.colors.length]), gravity: 0.045, spin: 4 + random() * 9, sinks: false,
        })
      }
    }
  }

  /** Rings on the water from splash events that are still spreading at `t`. */
  ripples(t: number, life: number): Ripple[] {
    return this.splashes.filter((ripple) => t >= ripple.t0 && t - ripple.t0 < life)
  }

  update(t: number, waterZ: number): void {
    this.fill(this.sphereMesh, this.spheres, t, waterZ)
    this.fill(this.flakeMesh, this.flakes, t, waterZ)
  }

  private fill(mesh: THREE.InstancedMesh, particles: Particle[], t: number, waterZ: number): void {
    let count = 0
    const { dummy } = this
    for (const particle of particles) {
      const age = t - particle.t0
      if (age < 0 || age > particle.life || count >= mesh.instanceMatrix.count) continue
      const [vx, vy, vz] = particle.velocity
      const g = GRAVITY * particle.gravity
      const z = particle.origin[2] + vz * age - 0.5 * g * age * age
      if (particle.sinks && z < waterZ) continue
      const fade = 1 - age / particle.life
      dummy.position.set(particle.origin[0] + vx * age, particle.origin[1] + vy * age, z)
      if (particle.spin) {
        dummy.position.x += Math.sin(age * particle.spin * 0.7) * 0.03
        dummy.rotation.set(age * particle.spin, age * particle.spin * 0.61, particle.spin)
      } else {
        dummy.rotation.set(0, 0, 0)
      }
      dummy.scale.setScalar(particle.size * (particle.gravity < 0.5 && !particle.spin ? 0.6 + 1.6 * (1 - fade) : 1) * Math.min(1, fade * 3))
      dummy.updateMatrix()
      mesh.setMatrixAt(count, dummy.matrix)
      mesh.setColorAt(count, particle.color)
      count++
    }
    mesh.count = count
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }

  dispose(): void {
    for (const mesh of [this.sphereMesh, this.flakeMesh]) {
      mesh.geometry.dispose()
      ;(mesh.material as THREE.Material).dispose()
    }
  }
}
