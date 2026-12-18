// Turntable page for the headless tool: one model (or the duck) under a world's light, seen
// from all sides including above and below the usual camera height.

import * as THREE from 'three/webgpu'
import type { Replay } from '../src/contracts'
import { Duck } from '../src/duck/duck'
import { loadDuckModel } from '../src/duck/model'
import { MaterialLibrary } from '../src/world/materials'
import { ModelLibrary } from '../src/world/models'
import { buildSky, sunDirection } from '../src/world/sky'
import type { WorldPack } from '../src/world/types'

const params = new URLSearchParams(location.search)
const width = Number(params.get('width') ?? 720)
const height = Number(params.get('height') ?? 720)
const canvas = document.getElementById('view') as HTMLCanvasElement
canvas.width = width
canvas.height = height

const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, forceWebGL: params.get('backend') === 'webgl2' })
const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(30, width / height, 0.01, 50)
let centre = new THREE.Vector3()
let radius = 0.2
let waiting: (() => void)[] = []

const api = {
  /** `subject` is a model path inside the pack, or `duck:<colour>`. */
  async load(worldName: string, subject: string): Promise<void> {
    const baseUrl = `/worlds/${worldName}/`
    const world = await (await fetch(`${baseUrl}world.json`)).json() as WorldPack
    await renderer.init()
    renderer.setSize(width, height, false)
    renderer.toneMapping = THREE.NeutralToneMapping
    renderer.shadowMap.enabled = true
    const sky = buildSky(renderer, scene, world.sky)
    scene.fog = null
    const materials = new MaterialLibrary(world, baseUrl)
    const models = new ModelLibrary({ ...world, set: [{ model: subject }] } as WorldPack, baseUrl, materials)

    const frame = new THREE.Group()
    frame.rotation.x = -Math.PI / 2
    scene.add(frame)
    if (subject.startsWith('duck:')) {
      const replay = await (await fetch('/fixtures/idle-timeout.replay.json')).json() as Replay
      const duck = new Duck({ ...replay.ducks[0], color: subject.slice(5) }, await loadDuckModel('/microduck.glb'))
      duck.pose(replay.frames.ducks[0][0], undefined, 0)
      frame.add(duck.root)
    } else {
      await models.load()
      frame.add(models.instance(subject))
    }
    frame.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(frame)
    centre = box.getCenter(new THREE.Vector3())
    radius = box.getSize(new THREE.Vector3()).length() / 2
    const floor = new THREE.Mesh(new THREE.CircleGeometry(radius * 2.2, 64).rotateX(-Math.PI / 2), new THREE.MeshStandardNodeMaterial({ color: 0xe8eef2, roughness: 0.9 }))
    floor.position.set(centre.x, box.min.y - 0.0005, centre.z)
    floor.receiveShadow = true
    scene.add(floor)
    sky.light.target.position.copy(centre)
    sky.light.position.copy(centre).addScaledVector(sunDirection(world.sky), radius * 6)
    const shadow = sky.light.shadow
    shadow.mapSize.set(2048, 2048)
    Object.assign(shadow.camera, { left: -radius * 2.4, right: radius * 2.4, top: radius * 2.4, bottom: -radius * 2.4, near: radius, far: radius * 14 })
    shadow.camera.updateProjectionMatrix()
    shadow.normalBias = radius * 0.004
    await renderer.setAnimationLoop(() => {
      if (!waiting.length) return
      renderer.render(scene, camera)
      const resolvers = waiting
      waiting = []
      for (const resolve of resolvers) resolve()
    })
  },
  /** `turn` runs 0 to 1 for one revolution; elevation swings high and low on the way. */
  async frame(turn: number): Promise<string> {
    const angle = turn * 2 * Math.PI
    const elevation = 0.35 + 0.55 * Math.sin(angle * 2 - 0.6)
    const distance = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.15
    camera.position.set(
      centre.x + Math.cos(angle) * Math.cos(elevation) * distance,
      centre.y + Math.sin(elevation) * distance,
      centre.z + Math.sin(angle) * Math.cos(elevation) * distance,
    )
    camera.lookAt(centre)
    await new Promise<void>((resolve) => waiting.push(resolve))
    return canvas.toDataURL('image/jpeg', 0.92)
  },
}

declare global {
  interface Window { turntable: typeof api }
}
window.turntable = api
