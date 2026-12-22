import { Box3, Group, InstancedMesh, Matrix4, Mesh, Triangle, Vector3 } from 'three/webgpu'
import { elevation } from '../course'
import { track } from '../track'
import type { Course, Replay } from '../types'
import { layoutCourse } from './layouts'
import { snowPeak, trails } from './peak'

const STEP = 0.05

/** Names of the courses that something on the mountain cuts into. */
function blocked(root: Group, courses: Course[]) {
  const names = new Set<string>()
  const triangle = new Triangle(),
    turned = new Triangle(),
    bounds = new Box3()
  trails.forEach(([, , x, y, rotation, z], i) => {
    const course = courses[i],
      { deck, finish_x } = course,
      line = track(course)
    const local = new Matrix4().makeRotationZ(rotation).setPosition(x, y, z).invert()
    // Boxes over the deck, each turned with the stretch of the course it covers.
    const boxes: { box: Box3; pose: Matrix4 }[] = []
    const lane = new Box3()
    for (let u = -0.2; u < finish_x + deck.runout; u += STEP) {
      const { x, y, heading } = line.at(u)
      const box = new Box3(
        new Vector3(0, -deck.half_width, 0),
        new Vector3(Math.min(STEP, finish_x + deck.runout - u), deck.half_width, deck.top_z + 0.5),
      )
      const pose = new Matrix4().makeRotationZ(heading).setPosition(x, y, elevation(course, u))
      boxes.push({ box, pose: pose.clone().invert() })
      lane.union(box.clone().applyMatrix4(pose))
    }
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
        if (!lane.intersectsBox(bounds.setFromPoints([triangle.a, triangle.b, triangle.c]))) continue
        const hit = boxes.some(({ box, pose }) => {
          turned.copy(triangle)
          for (const corner of [turned.a, turned.b, turned.c]) corner.applyMatrix4(pose)
          return box.intersectsTriangle(turned)
        })
        if (hit) {
          names.add(course.name)
          break
        }
      }
    })
  })
  return [...names]
}

// Check the shared set, including the next lane's ledges. A single replay
// on its own cannot reveal a cliff cutting into a neighbouring course.
export async function checkMountain() {
  const fixtures = import.meta.glob<Replay>('../../astra/fixtures/peak-*.replay.json', { import: 'default' })
  const courses = await Promise.all(
    trails.map(async ([id]) => (await fixtures['../../astra/fixtures/' + id + '.replay.json']()).course),
  )
  const root = new Group()
  const peak = snowPeak(root)
  const cut: string[] = []
  // The original courses first, then a few random layouts of them.
  for (const layout of [0, 1, 2, 3, 4, 5, 6]) {
    const laid = layout ? courses.map((c) => layoutCourse(c, layout, c.name)) : courses
    peak.dress(laid)
    root.updateMatrixWorld()
    cut.push(...blocked(root, laid))
  }
  // Check the passenger floor at both stations and below the straight line
  // between them. The cable tilts, but the floor must remain level.
  const ride = [0, 0.5, 1, 0].map((progress) => {
    peak.ride(progress)
    const floor = peak.seat.getWorldPosition(new Vector3())
    const up = peak.seat.getWorldDirection(new Vector3())
    return { cm: floor.multiplyScalar(100).round().toArray(), up: up.toArray() }
  })
  return { blocked: cut, ride }
}
