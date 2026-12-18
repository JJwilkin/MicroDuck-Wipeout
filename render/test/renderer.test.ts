import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import * as THREE from 'three/webgpu'
import { describe, expect, test } from 'vitest'
import type { Replay } from '../src/contracts'
import { movingBodies, segmentLayouts, staticParts } from '../src/course/layout'
import { PyRandom } from '../src/course/pyrandom'
import { Duck } from '../src/duck/duck'
import { Effects } from '../src/effects'
import { sampleAt } from '../src/timeline'

const fixtureDir = join(import.meta.dirname, '../../astra/fixtures')
const fixture = (name: string): Replay => JSON.parse(readFileSync(join(fixtureDir, `${name}.replay.json`), 'utf8')) as Replay
const fixtureNames = readdirSync(fixtureDir).filter((file) => file.endsWith('.replay.json')).map((file) => file.replace('.replay.json', ''))

/** The course frame the renderer uses: contract axes (z up) inside a y-up scene. */
function courseFrame(): THREE.Group {
  const root = new THREE.Group()
  root.rotation.x = -Math.PI / 2
  return root
}

/** A recorded pose as a world matrix in three.js axes, computed without the renderer's code path. */
function expectedWorld(row: number[], body: number): { position: THREE.Vector3; quaternion: THREE.Quaternion } {
  const [x, y, z, qw, qx, qy, qz] = row.slice(body * 7, body * 7 + 7)
  const toYUp = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2)
  return {
    position: new THREE.Vector3(x, z, -y),
    quaternion: toYUp.multiply(new THREE.Quaternion(qx, qy, qz, qw).normalize()),
  }
}

describe('duck poses', () => {
  test.each(fixtureNames)('%s: every body is drawn at its recorded pose', (name) => {
    const replay = fixture(name)
    const root = courseFrame()
    const ducks = replay.ducks.map((spec) => new Duck(spec, new Map()))
    for (const duck of ducks) root.add(duck.root)
    const frames = replay.frames.t.length
    const position = new THREE.Vector3()
    const quaternion = new THREE.Quaternion()
    const scale = new THREE.Vector3()
    let worstMetres = 0
    let worstRadians = 0
    for (let f = 0; f < frames; f += Math.max(1, Math.floor(frames / 40))) {
      ducks.forEach((duck, d) => {
        const row = replay.frames.ducks[d][f]
        duck.pose(row, undefined, 0)
        root.updateMatrixWorld(true)
        replay.ducks[d].bodies.forEach((_, b) => {
          const expected = expectedWorld(row, b)
          duck.body(b).matrixWorld.decompose(position, quaternion, scale)
          expect(scale.distanceTo(new THREE.Vector3(1, 1, 1))).toBeLessThan(1e-6)
          worstMetres = Math.max(worstMetres, position.distanceTo(expected.position))
          worstRadians = Math.max(worstRadians, quaternion.angleTo(expected.quaternion))
        })
      })
    }
    expect(worstMetres).toBeLessThan(1e-4)
    expect(worstRadians).toBeLessThan(1e-4)
  })

  test('a pose between two frames lies on the straight line and shortest arc between them', () => {
    const replay = fixture('sweeper-knockdown')
    const duck = new Duck(replay.ducks[0], new Map())
    const fall = replay.events.find((event) => event.type === 'fall')!
    const { i } = sampleAt(replay.frames.t, fall.t)
    const [a, b] = [replay.frames.ducks[0][i], replay.frames.ducks[0][i + 1]]
    duck.pose(a, b, 0.25)
    const trunk = duck.body(0)
    expect(trunk.position.x).toBeCloseTo(a[0] + (b[0] - a[0]) * 0.25, 9)
    const qa = new THREE.Quaternion(a[4], a[5], a[6], a[3]).normalize()
    const qb = new THREE.Quaternion(b[4], b[5], b[6], b[3]).normalize()
    expect(trunk.quaternion.angleTo(qa)).toBeCloseTo(qa.angleTo(qb) * 0.25, 6)
  })
})

describe('timeline lookup', () => {
  test('finds the surrounding frames, clamps at both ends and ignores a stale hint', () => {
    const times = [0, 0.02, 0.04, 0.06]
    expect(sampleAt(times, -1)).toEqual({ i: 0, a: 0 })
    expect(sampleAt(times, 9)).toEqual({ i: 3, a: 0 })
    const mid = sampleAt(times, 0.05, 0)
    expect(mid.i).toBe(2)
    expect(mid.a).toBeCloseTo(0.5, 9)
  })
})

describe('course layout', () => {
  test('rubble heights reproduce the course builder stream for the seed', () => {
    // First draws of CPython's random.Random(seed).uniform(0.2, 1.0).
    expect(new PyRandom(0).uniform(0.2, 1)).toBeCloseTo(0.8755374812200385, 15)
    expect(new PyRandom(101).uniform(0.2, 1)).toBeCloseTo(0.6649217060036517, 15)
    expect(new PyRandom(2 ** 40 + 7).uniform(0.2, 1)).toBeCloseTo(0.6909630223949208, 15)

    const course = fixture('hits-but-finishes').course
    const rubble = segmentLayouts(course).find((layout) => layout.segment.type === 'rubble')!
    const blocks = staticParts(course)[rubble.index].filter((part) => part.role === 'rubble')
    expect(blocks).toHaveLength(10 * 8)
    expect(blocks[0].box.size[2]).toBeCloseTo(0.6649217060036517 * 0.012, 12)
  })

  test('every obstacle body a replay names has a collision shape at its recorded start', () => {
    for (const name of fixtureNames) {
      const replay = fixture(name)
      const bodies = new Map(movingBodies(replay.course).map((body) => [body.name, body]))
      replay.obstacles.forEach((obstacle, n) => {
        const body = bodies.get(obstacle)
        expect(body, `${name}: ${obstacle}`).toBeDefined()
        const row = replay.frames.obstacles[0]
        // Sweepers and turntables stay at home; balls and paddles keep their home x and z.
        expect(row[n * 7]).toBeCloseTo(body!.home[0], 3)
        expect(row[n * 7 + 2]).toBeCloseTo(body!.home[2], 3)
      })
    }
  })
})

describe('effects', () => {
  test('a splash is identical when the same time is reached by seeking backwards', () => {
    const replay = fixture('pusher-splash')
    const splash = replay.events.find((event) => event.type === 'splash')!
    const effects = new Effects(replay, replay.course, undefined)
    const snapshot = (): number[] => {
      const mesh = effects.group.children[0] as THREE.InstancedMesh
      return [mesh.count, ...mesh.instanceMatrix.array.slice(0, 16 * 4)]
    }
    effects.update(splash.t + 0.2, replay.course.water_z)
    const first = snapshot()
    expect(first[0]).toBeGreaterThan(0)
    effects.update(splash.t + 1.5, replay.course.water_z)
    effects.update(-1, replay.course.water_z)
    expect(snapshot()[0]).toBe(0)
    effects.update(splash.t + 0.2, replay.course.water_z)
    expect(snapshot()).toEqual(first)
  })
})
