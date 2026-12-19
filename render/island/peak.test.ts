import { Box3, Group, InstancedMesh, Matrix4, Mesh, Triangle, Vector3 } from 'three/webgpu'
import type { Replay } from '../types'
import { snowPeak, trails } from './peak'

// Check the shared set, including the next lane's ledges. A single replay
// on its own cannot reveal a cliff cutting into a neighbouring course.
export async function blockedTrails() {
  const fixtures = import.meta.glob<Replay>('../../astra/fixtures/peak-*.replay.json', { import: 'default' })
  const courses = await Promise.all(
    trails.map(async ([id]) => (await fixtures['../../astra/fixtures/' + id + '.replay.json']()).course),
  )
  const root = new Group()
  snowPeak(root).dress(courses)
  root.updateMatrixWorld()
  const blocked = new Set<string>()
  const triangle = new Triangle()
  trails.forEach(([id, , x, y, rotation, z], i) => {
    const { deck, finish_x } = courses[i]
    const local = new Matrix4().makeRotationZ(rotation).setPosition(x, y, z).invert()
    const lane = new Box3(
      new Vector3(-0.2, -deck.half_width, 0),
      new Vector3(finish_x + deck.runout, deck.half_width, deck.top_z + 0.5),
    )
    root.traverse((mesh) => {
      if (!(mesh instanceof Mesh) || mesh instanceof InstancedMesh) return
      const geometry = mesh.geometry
        .clone()
        .applyMatrix4(new Matrix4().multiplyMatrices(local, mesh.matrixWorld))
      const indices = geometry.index!.array
      for (let j = 0; j < indices.length; j += 3) {
        triangle.setFromAttributeAndIndices(
          geometry.attributes.position,
          indices[j],
          indices[j + 1],
          indices[j + 2],
        )
        if (lane.intersectsTriangle(triangle)) {
          blocked.add(id)
          break
        }
      }
    })
  })
  return [...blocked]
}
