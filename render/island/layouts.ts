// Seeded layouts for the island and mountain levels. A level keeps its theme and its start gate.
// Its pieces, their sizes and the turns between them change. A layout must stay inside the level's
// plot, the free space round its start gate, so decks never cross scenery or another level. Snow
// Peak's levels follow their mountain round instead (`ledge`), and peak.ts builds rock under them.
// A layout number gives the same courses in every browser. These numbers are public: never use
// this file to make the race server's hidden courses.
import type { Course, Replay, Segment } from '../types'
import { track } from '../track.ts'
import { ledge } from './trails.ts'

type Rng = {
  between(low: number, high: number, digits?: number): number
  whole(low: number, high: number): number
  pick<V>(items: V[]): V
  shuffle<V>(items: V[]): V[]
}
type Piece = Segment

const MAX_LAYOUT = 99999
export const randomLayout = () => 1 + Math.floor(Math.random() * MAX_LAYOUT)

/** The layout number in a link, or undefined when it has none or is not a layout. */
export function parseLayout(text: string | null) {
  const layout = /^\d+$/.test(text ?? '') ? Number(text) : 0
  return layout >= 1 && layout <= MAX_LAYOUT ? layout : undefined
}

const round = (value: number, digits = 3) => +value.toFixed(digits)

function generator(layout: number, name: string): Rng {
  let state = layout
  for (const letter of name) state = Math.imul(state ^ letter.charCodeAt(0), 0x01000193) >>> 0
  // mulberry32
  function random() {
    state = (state + 0x6d2b79f5) | 0
    let x = Math.imul(state ^ (state >>> 15), 1 | state)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32
  }
  const whole = (low: number, high: number) => low + Math.floor(random() * (high - low + 1))
  return {
    between: (low, high, digits = 3) => round(low + random() * (high - low), digits),
    whole,
    pick: (items) => items[whole(0, items.length - 1)],
    shuffle(items) {
      const out = [...items]
      for (let i = out.length - 1; i > 0; i--) {
        const j = whole(0, i)
        ;[out[i], out[j]] = [out[j], out[i]]
      }
      return out
    },
  }
}

const flat = (length: number): Piece => ({ type: 'flat', length })
const steps = (r: Rng, length: number, low = 0.008, high = 0.015): Piece => ({
  type: 'steps',
  length,
  size: r.between(low, high),
  count: length < 0.5 ? 1 : r.whole(1, 3),
})
const beam = (r: Rng, low: number, high: number): Piece => ({
  type: 'beam',
  length: r.between(0.45, 0.65, 2),
  size: r.between(low, high),
})
const slick = (r: Rng, low: number, high: number): Piece => ({
  type: 'slick',
  length: r.between(0.4, 0.6, 2),
  size: r.between(low, high, 2),
})
const rubble = (r: Rng, length: number, low: number, high: number): Piece => ({
  type: 'rubble',
  length,
  size: r.between(low, high),
})
const turntable = (r: Rng, length: number, low: number, high: number): Piece => ({
  type: 'turntable',
  length,
  size: r.pick([-1, 1]) * r.between(low, high, 2),
  rate: r.between(0, 6.28, 2),
})
const sweeper = (r: Rng): Piece => ({
  type: 'sweeper',
  length: 0.6,
  size: r.pick([-1, 1]) * r.between(0.9, 1.4, 2),
  rate: r.between(0, 6.28, 2),
})
const balls = (r: Rng, count: number, low: number, high: number): Piece => ({
  type: 'swing_ball',
  length: r.between(0.55, 0.7, 2),
  size: r.between(0.17, 0.22, 2),
  count,
  rate: r.between(low, high, 2),
})
const paddles = (r: Rng, count: number, low: number, high: number): Piece => ({
  type: 'pusher',
  length: r.between(0.6, 0.8, 2),
  size: r.between(low, high),
  count,
  rate: r.between(0.4, 0.65, 2),
})
/** `count` snowballs, spaced along the piece, that roll across the deck from the left. */
const snowballs = (
  r: Rng,
  count: number,
  low: number,
  high: number,
  length = r.between(0.5, 0.75, 2),
): Piece => ({
  type: 'snowball',
  length,
  size: r.between(0.045, 0.07),
  count,
  rate: r.between(low, high, 2),
})
const gap = (r: Rng, low: number, high: number): Piece => ({
  type: 'gap',
  length: r.between(low, high, 2),
  size: 0,
})

/** Slopes of random length and grade that climb `rise` metres between them. */
function climbs(r: Rng, rise: number, lengths: number[]): Piece[] {
  const weights = lengths.map((l) => l * r.between(0.8, 1.25))
  const sum = weights.reduce((a, b) => a + b)
  return lengths.map((length, i) => ({
    type: 'slope',
    length,
    size: round((rise * weights[i]) / sum / length, 4),
  }))
}
const ice = (length: number, size: number, friction: number): Piece => ({
  type: 'slope',
  length,
  size,
  surface: { friction },
  walls: 0.03,
})
const riseOf = (course: Course) =>
  course.segments.reduce(
    (z, s) => z + (s.type === 'slope' ? (s.size ?? 0) * s.length : s.type === 'gap' ? (s.size ?? 0) : 0),
    0,
  )

type Rect = [x0: number, x1: number, y0: number, y1: number]
type Level = {
  /** Free ground in the level's own frame: metres from its start gate, x ahead and y to the left. */
  plot?: Rect[]
  /** Furthest the course may point away from its start direction, degrees. */
  swing: number
  /** The level's pieces in order, given the original's climb. Turns or deck go between them. */
  pieces(r: Rng, rise: number): Piece[]
}
const several = (count: number, make: () => Piece) => Array.from({ length: count }, make)

const LEVELS: Record<string, Level> = {
  // Spin Pier: one or two turntables, either way round.
  'drill-turntable-d1': {
    plot: [[-0.5, 1.93, -1.05, 0.75]],
    swing: 100,
    pieces: (r) => several(r.whole(1, 2), () => turntable(r, r.between(0.4, 0.55, 2), 0.35, 0.85)),
  },
  // Coral Steps: one or two stepped pyramids.
  'drill-steps-d1': {
    plot: [[-0.5, 1.95, -0.9, 0.65]],
    swing: 85,
    pieces: (r) => several(r.whole(1, 2), () => steps(r, r.between(0.4, 0.6, 2))),
  },
  // The Sweeper: speed, direction and start angle change, sometimes with rough ground before it.
  'drill-sweeper-d3': {
    plot: [[-0.5, 2.3, -0.9, 0.7]],
    swing: 85,
    pieces: (r) =>
      r.whole(0, 1) ? [sweeper(r)] : [r.pick([rubble(r, 0.3, 0.004, 0.008), steps(r, 0.35)]), sweeper(r)],
  },
  // Pendulum Point: one to three balls.
  'drill-swing_ball-d2': {
    plot: [
      [-0.5, 2.6, -0.4, 0.7],
      [1.1, 2.7, -1.45, 0.7],
    ],
    swing: 100,
    pieces: (r) => [balls(r, r.whole(1, 3), 0.22, 0.34)],
  },
  // Spring Run: pads and two or three other easy obstacles, in any order.
  'course-d1-s100': {
    plot: [[-0.5, 4.7, -0.7, 0.65]],
    swing: 60,
    pieces: (r) => {
      const pads: Piece = {
        type: 'bouncy',
        length: 0.6,
        size: r.between(0.02, 0.035),
        count: r.whole(2, 4),
      }
      const others = r.shuffle([
        slick(r, 0.33, 0.42),
        beam(r, 0.1, 0.13),
        paddles(r, 1, 0.09, 0.13),
        steps(r, 0.6),
        rubble(r, 0.5, 0.006, 0.01),
        turntable(r, 0.5, 0.4, 0.75),
        balls(r, 1, 0.2, 0.28),
      ])
      return r.shuffle([pads, ...others.slice(0, r.whole(2, 3))])
    },
  },
  // Paddle Alley: two to four paddles.
  'drill-pusher-d3': {
    plot: [[-0.5, 2.5, -0.55, 0.8]],
    swing: 75,
    pieces: (r) => [paddles(r, r.whole(2, 4), 0.18, 0.25)],
  },
  // Hilltop Leap: up a hill, over one or two gaps with room to run up, down again.
  'hill-gap': {
    plot: [[-0.5, 3.4, -0.6, 0.9]],
    swing: 65,
    pieces: (r) => {
      const height = r.between(0.075, 0.105)
      const up = r.between(0.45, 0.58, 2),
        down = r.between(0.45, 0.58, 2)
      const gaps = r.whole(0, 2) ? [gap(r, 0.05, 0.09)] : several(2, () => gap(r, 0.04, 0.06))
      return [
        { type: 'slope', length: up, size: round(height / up, 4) },
        ...gaps,
        { type: 'slope', length: down, size: round(-height / down, 4) },
      ]
    },
  },
  // Glacier Slide: a climb, then one long slide or two short ones.
  'ice-slide': {
    plot: [[-0.5, 4.7, -0.6, 0.85]],
    swing: 65,
    pieces: (r) => {
      const height = r.between(0.09, 0.125),
        up = r.between(0.75, 0.95, 2),
        friction = r.between(0.06, 0.12, 2)
      const slides = r.whole(0, 1) ? [r.between(0.7, 0.95, 2)] : [0.45, 0.45]
      const run = slides.reduce((a, b) => a + b)
      return [
        { type: 'slope', length: up, size: round(height / up, 4) },
        ...slides.map((length) => ice(length, round(-height / run, 4), friction)),
      ]
    },
  },
  // Base Camp: easy climbs, then one run of snowballs rolling across.
  'peak-base-camp': {
    swing: 45,
    pieces: (r, rise) => {
      const hills = climbs(r, rise, r.whole(0, 1) ? [r.between(0.6, 0.8, 2), 0.7] : [0.5, 0.5, 0.5])
      return [...hills.slice(0, -1), snowballs(r, r.whole(1, 2), 0.22, 0.32), hills[hills.length - 1]]
    },
  },
  // Mogul Meadow: moguls, with a swinging ball or a snowball run among them.
  'peak-mogul-meadow': {
    swing: 45,
    pieces: (r, rise) =>
      r.shuffle([
        ...climbs(r, rise, [0.55, 0.55]),
        ...several(r.whole(2, 3), () => rubble(r, r.pick([0.4, 0.5]), 0.006, 0.012)),
        r.whole(0, 1) ? balls(r, 1, 0.2, 0.28) : snowballs(r, r.whole(1, 2), 0.24, 0.34),
      ]),
  },
  // Snow Stairs: two or three staircases, up to three steps of up to 2 cm, and a paddle.
  'peak-snow-stairs': {
    swing: 45,
    pieces: (r, rise) =>
      r.shuffle([
        ...climbs(r, rise, [0.6]),
        ...several(r.whole(2, 3), () => steps(r, r.between(0.5, 0.7, 2), 0.011, 0.02)),
        slick(r, 0.28, 0.36),
        paddles(r, r.whole(1, 2), 0.1, 0.15),
      ]),
  },
  // Ice Shelf: ice sheets, and a run of snowballs between them.
  'peak-ice-shelf': {
    swing: 45,
    pieces: (r, rise) =>
      r.shuffle([
        ...climbs(r, rise, [0.6]),
        ...several(r.whole(2, 3), () => slick(r, 0.24, 0.34)),
        snowballs(r, 1, 0.22, 0.3),
      ]),
  },
  // Ridge Walk: two or three narrow ridges, under cables that follow the course.
  'peak-ridge-walk': {
    plot: [[-0.5, 3.5, -1.3, 1]],
    swing: 45,
    pieces: (r, rise) => [...climbs(r, rise, [0.7]), ...several(r.whole(2, 3), () => beam(r, 0.09, 0.13))],
  },
  'peak-frozen-chute': {
    swing: 45,
    pieces: (r, rise) => {
      const slide = r.between(0.7, 0.95, 2),
        grade = r.between(0.06, 0.1)
      return [
        ...climbs(r, rise + slide * grade, [r.between(0.75, 0.9, 2)]),
        r.whole(0, 1) ? steps(r, r.between(0.5, 0.65, 2), 0.011, 0.018) : snowballs(r, 2, 0.24, 0.34),
        ice(slide, -grade, r.between(0.12, 0.2, 2)),
      ]
    },
  },
  'peak-crevasse': {
    swing: 45,
    pieces: (r, rise) => {
      const [first, last] = climbs(r, rise, [0.55, 0.45])
      return [
        first,
        paddles(r, r.whole(1, 2), 0.1, 0.15),
        ...several(r.whole(1, 3), () => gap(r, 0.04, 0.07)),
        last,
      ]
    },
  },
  // Summit Run: the mountain's whole menu in a new order, snowballs included, with the ice slide
  // always last.
  'peak-summit-run': {
    swing: 45,
    pieces: (r, rise) => {
      const slide = r.between(0.5, 0.65, 2),
        grade = r.between(0.06, 0.09)
      const menu = [
        rubble(r, 0.5, 0.008, 0.012),
        slick(r, 0.36, 0.44),
        beam(r, 0.09, 0.12),
        gap(r, 0.04, 0.07),
        snowballs(r, 1, 0.24, 0.32, 0.4),
        ...climbs(r, rise + slide * grade, [0.7, 0.7, 0.7]),
      ]
      return [...r.shuffle(menu), ice(slide, -grade, r.between(0.08, 0.14, 2))]
    },
  },
}

/**
 * What goes between two pieces: a turn towards somewhere within `swing` degrees of `aim`,
 * the way the ground runs, or straight deck. A gap gets a straight run-up and landing.
 */
function joint(r: Rng, heading: number, aim: number, swing: number, before?: Piece, after?: Piece): Piece[] {
  const degrees = Math.round(aim + r.between(-swing, swing, 0) - heading)
  const nearGap = before?.type === 'gap' || after?.type === 'gap'
  if (Math.abs(degrees) < 25 || r.whole(1, 8) === 1)
    return [flat(nearGap ? r.between(0.3, 0.4, 2) : r.between(0.15, 0.3, 2))]
  const length = r.between(0.32, 0.55) * Math.abs(degrees) * (Math.PI / 180)
  return [
    ...(before ? [flat(before.type === 'gap' ? 0.2 : 0.08)] : []),
    { type: 'bend', length: round(length, 2), size: degrees },
    ...(after ? [flat(after.type === 'gap' ? 0.3 : 0.1)] : []),
  ]
}

const SIDE = 0.32,
  STEP = 0.06

/**
 * Whether the deck from course x `from` on, with room for the gates and rails, stays in the plot
 * and clear of the deck before it.
 */
function fits(course: Course, free: (x: number, y: number) => boolean, from: number) {
  const line = track(course)
  const inside = (x: number, y: number) => {
    const p = line.at(x, y)
    return free(p.x, p.y)
  }
  const end = course.finish_x + course.deck.runout
  // The far end is the likeliest to stick out.
  for (let x = end; x >= from; x -= STEP) if (!inside(x, -SIDE) || !inside(x, SIDE)) return false
  for (let x = end; x >= from; x -= 2 * STEP) {
    const here = line.at(x)
    // Half a turn of the tightest bend passes its own start about 1 m later.
    for (let back = -0.2; back < x - 0.9; back += 2 * STEP) {
      const there = line.at(back)
      if (Math.hypot(there.x - here.x, there.y - here.y) < 2 * SIDE) return false
    }
  }
  return true
}

const RESTARTS = 60,
  CHECKS = 400,
  BRANCHES = 4

/** Level `title`'s course in a layout. It has its own name, so results never mix with the original's. */
export function layoutCourse(original: Course, layout: number, title: string): Course {
  const level = LEVELS[original.name]
  if (!level) return original
  const r = generator(layout, original.name)
  const packed = original.world === 'snow-peak' ? { surface: { friction: 0.5 } } : {}
  const rise = riseOf(original)
  const shelf = ledge(original.name)
  const free =
    shelf?.free ??
    ((x: number, y: number) =>
      level.plot!.some(([x0, x1, y0, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1))
  const leastTurning = Math.min(60, 0.75 * level.swing)
  const { runup, runout } = original.deck
  function complete(pieces: Piece[]): Course {
    const finish_x = round(runup + pieces.reduce((sum, s) => sum + s.length, 0), 4)
    return {
      ...original,
      name: original.name + '-v' + layout,
      title: title + ' #' + layout,
      kind: 'custom',
      seed: layout,
      segments: pieces.map((piece) => ({
        size: 0,
        count: 0,
        rate: 0,
        ...(piece.type === 'slick' || piece.type === 'gap' ? {} : packed),
        ...piece,
      })),
      finish_x,
      // The time course.py gives a generated course: 15 s plus a slow 6 cm/s walk.
      time_limit_s: round(15 + (finish_x + runout) / 0.06, 1),
    }
  }
  const turning = (pieces: Piece[]) =>
    pieces.reduce((sum, s) => sum + (s.type === 'bend' ? Math.abs(s.size!) : 0), 0)
  for (let i = 0; i < RESTARTS; i++) {
    const pieces = level.pieces(r, rise)
    let checks = 0
    // Lay one piece at a time, backing up to try another turn when nothing after it fits.
    const lay = (laid: Piece[], heading: number, j: number): Piece[] | undefined => {
      if (j > pieces.length) return turning(laid) >= leastTurning ? laid : undefined
      for (let k = 0; k < BRANCHES && checks < CHECKS; k++) {
        const here = track(complete(laid)).finish
        const aim = shelf ? shelf.round(here.x, here.y) : 0
        const between = joint(r, heading, aim, level.swing, pieces[j - 1], pieces[j])
        const next = [...laid, ...between, pieces[j] ?? flat(0.15)]
        const from = laid.reduce((sum, s) => sum + s.length, runup)
        checks++
        if (!fits(complete(next), free, from)) continue
        const turned = between.reduce((sum, s) => sum + (s.type === 'bend' ? s.size! : 0), 0)
        const found = lay(next, heading + turned, j + 1)
        if (found) return found
      }
    }
    const laid = lay([], 0, 0)
    if (laid) return complete(laid)
  }
  return original
}

/**
 * A one-frame Replay of a course nobody has raced yet: the duck from `recorded` on the start line
 * and every obstacle at rest. Obstacles are listed in the physics scene's order.
 */
export function waiting(recorded: Replay, course: Course): Replay {
  const { top_z: top, half_width: half, runup } = course.deck
  const names: string[] = [],
    poses: number[] = []
  const pushers: [string, number[]][] = []
  const line = track(course)
  let start = runup,
    base = 0
  course.segments.forEach(({ type, length, size = 0, count = 0, rate = 0 }, i) => {
    const add = (name: string, x: number, y: number, z: number) => {
      const p = line.at(x, y)
      const turned = [Math.cos(p.heading / 2), 0, 0, Math.sin(p.heading / 2)]
      const body: [string, number[]] = ['s' + i + '_' + name, [p.x, p.y, z, ...turned]]
      if (type === 'pusher') return void pushers.push(body)
      names.push(body[0])
      poses.push(...body[1])
    }
    const middle = start + length / 2
    if (type === 'sweeper') add('sweeper', middle, 0, base)
    if (type === 'turntable') add('turntable', middle, 0, base + top / 2)
    for (let k = 0; k < count; k++) {
      const x = start + (length * (k + 1)) / (count + 1)
      if (type === 'swing_ball') add('ball' + k, x, 0, base + top + 0.13)
      if (type === 'snowball') add('snow' + k, x, 0, base + top + size)
      if (type === 'pusher') add('paddle' + k, x, (k % 2 ? -1 : 1) * (half + 0.03), base + top + 0.07)
    }
    start += length
    if (type === 'slope') base += size * length
    if (type === 'bend') base += rate * length
    if (type === 'gap') base += size
  })
  for (const [name, pose] of pushers) {
    names.push(name)
    poses.push(...pose)
  }
  return {
    version: 1,
    hz: recorded.hz,
    course,
    ducks: [recorded.ducks[0]],
    obstacles: names,
    frames: { t: [0], ducks: [[recorded.frames.ducks[0][0]]], obstacles: [poses] },
    events: [],
  }
}
