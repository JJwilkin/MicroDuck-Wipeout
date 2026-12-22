// Where Snow Peak's courses run, in mountain coordinates. Courses 1 to 4 wind up round the west
// peak and 6 to 8 round the east one, with Ridge Walk over the saddle between them.
import type { Course } from '../types'

const deg = Math.PI / 180
/**
 * Start pose of each course, and the side its mountain is on (the sign of local course y,
 * independent of which compass direction a lane faces).
 */
export const trails = [
  ['peak-base-camp', 'Base Camp', -6.59, 5.43, -147 * deg, 1.5, 1],
  ['peak-mogul-meadow', 'Mogul Meadow', -9.94, 2.47, -100 * deg, 2.46, 1],
  ['peak-snow-stairs', 'Snow Stairs', -9.56, -2.95, -42 * deg, 3.46, 1],
  ['peak-ice-shelf', 'Ice Shelf', -4.86, -5.5, 15 * deg, 4.42, 1],
  ['peak-ridge-walk', 'Ridge Walk', -1.68, -1.9, 12 * deg, 5.22, 1],
  ['peak-frozen-chute', 'Frozen Chute', 2.11, -0.5, 72 * deg, 6.04, -1],
  ['peak-crevasse', 'Crevasse Crossing', 3.57, 3.45, 11 * deg, 6.86, -1],
  ['peak-summit-run', 'Summit Run', 8.27, 3.05, -66 * deg, 7.74, -1],
] as const
/** Where a course sits on the mountain. Layouts of a course are named after it: `peak-ridge-walk-v12`. */
export const trailOf = ({ name }: Pick<Course, 'name'>) =>
  trails.find(([id]) => name === id || name.startsWith(id + '-v')) ?? trails[0]

/** The bare peaks: x, y, height and radius at sea level. The first of each three is its mountain's middle. */
export const summits = [
  [-4.86, 0.42, 8.45, 3.44],
  [-6.3, -0.58, 6.6, 2.18],
  [-3.48, 1.08, 6.86, 2.32],
  [5.51, -0.47, 11.65, 3.76],
  [4.1, -1.6, 9.27, 2.61],
  [6.92, 0.33, 9.59, 2.23],
] as const
/** The cable car's top station. */
export const station = { x: 7.1, y: -4.62 }

/** Distance from (x, y) to the nearest bare rock at height z. Negative is inside a peak. */
export function toRock(x: number, y: number, z: number) {
  return Math.min(
    ...summits.map(([px, py, h, r]) => {
      const flank = z < 0.72 * h ? r * (1 - (0.65 * z) / (0.73 * h)) : 0
      // The snow cap flares out over the rock.
      const cap = z > 0.54 * h ? Math.max(0, 0.6 * r * (1 - (z / h - 0.6) / 0.41)) : 0
      return Math.hypot(x - px, y - py) - Math.max(flank, Math.min(cap, 0.6 * r))
    }),
  )
}

/** The middle of the mountain that a course winds round. */
export const mountainOf = (course: Pick<Course, 'name'>) => {
  const [x, y] = summits[trails.indexOf(trailOf(course)) < 5 ? 0 : 3]
  return { x, y }
}

/**
 * The ground a course's layouts may use: a band round its mountain, from its start gate to the next
 * one. Takes and returns the course's own coordinates. Ridge Walk crosses open air instead.
 */
export function ledge(name: string) {
  const index = trails.findIndex(([id]) => id === name)
  if (index < 0 || name === 'peak-ridge-walk') return
  const [, , x0, y0, rotation, z, side] = trails[index],
    next = trails[index + 1],
    middle = mountainOf({ name })
  const world = (x: number, y: number) => ({
    x: x0 + x * Math.cos(rotation) - y * Math.sin(rotation),
    y: y0 + x * Math.sin(rotation) + y * Math.cos(rotation),
  })
  // How far round the mountain a point is from the start gate, in the direction the course runs.
  const turned = (x: number, y: number) => {
    const angle = side * (Math.atan2(y - middle.y, x - middle.x) - Math.atan2(y0 - middle.y, x0 - middle.x))
    return Math.atan2(Math.sin(angle - 2), Math.cos(angle - 2)) + 2
  }
  // Summit Run stops short of the cable car. Ice Shelf ends below the start of Ridge Walk.
  const end = next ? turned(next[2], next[3]) : 104 * deg
  const reach = Math.hypot(x0 - middle.x, y0 - middle.y)
  return {
    free(x: number, y: number) {
      const p = world(x, y),
        r = Math.hypot(p.x - middle.x, p.y - middle.y)
      const spare = next ? 0.35 : 0
      return (
        r < Math.max(reach, 4.7) + 0.8 &&
        turned(p.x, p.y) * r > -0.75 &&
        (end - turned(p.x, p.y)) * r > spare &&
        toRock(p.x, p.y, z) > 0.5 &&
        toRock(p.x, p.y, z + 0.6) > 0.5
      )
    },
    /** The heading, in degrees, that keeps the same distance from the mountain's middle. */
    round(x: number, y: number) {
      const p = world(x, y)
      const heading = Math.atan2(p.y - middle.y, p.x - middle.x) + (side * Math.PI) / 2 - rotation
      return Math.atan2(Math.sin(heading), Math.cos(heading)) / deg
    },
  }
}
