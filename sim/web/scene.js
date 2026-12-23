// Builds a course's MuJoCo scene in the browser, so any CourseSpec can be simulated, not only
// the ones exported to scenes.json. A port of duck_rl/course.py's course_xml and
// build_scene_xml: for every exported course it writes the same XML, character for character.
import { layout } from './scoring.js'
import { Track } from './track.js'

const DECK_TOP = 0.03, HALF = 0.22, RUNUP = 0.35, RUNOUT = 0.3
const DECK_RGBA = '0.95 0.8 0.25 1', WATER_RGBA = '0.15 0.45 0.85 1', WALL_RGBA = '1 1 1 1'
const RED = '0.85 0.35 0.3 1', WALL_HALF_THICKNESS = 0.006
const COLLIDES = 'contype="1" conaffinity="1" condim="3" '
const BEND_PIECE_DEG = 3

/** Python's `f"{x:.nf}"`: round half to even on exact ties, and keep the sign of -0. */
function f(x, n) {
  let text = x.toFixed(n)
  // toFixed rounds exact ties away from zero. The exact expansion shows a tie.
  const exact = Math.abs(x).toFixed(100), dot = exact.indexOf('.')
  if (/^50*$/.test(exact.slice(dot + 1 + n))) {
    const down = exact.slice(0, dot + 1 + n).replace(/\.$/, '')
    if (+down.at(-1) % 2 === 0) text = (x < 0 ? '-' : '') + down
  }
  return Object.is(x, -0) || (x < 0 && !text.startsWith('-')) ? '-' + text : text
}
/** Python's `f"{x}"` for a float. */
const repr = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x))

/** Python's `random.Random(seed)`: MT19937 seeded by init_by_array, and `random()`. */
function pythonRandom(seed) {
  const s = Math.abs(seed), key = [s >>> 0]
  if (s >= 2 ** 32) key.push(Math.floor(s / 2 ** 32))
  const a = new Uint32Array(624)
  a[0] = 19650218
  const mix = (i, k) => Math.imul(a[i - 1] ^ (a[i - 1] >>> 30), k)
  for (let i = 1; i < 624; i++) a[i] = mix(i, 1812433253) + i
  let i = 1
  for (let j = 0; j < 1247; j++) {
    const k = j % key.length
    a[i] = (a[i] ^ mix(i, j < 624 ? 1664525 : 1566083941)) + (j < 624 ? key[k] + k : -i)
    if (++i === 624) {
      a[0] = a[623]
      i = 1
    }
  }
  a[0] = 0x80000000
  i = 0
  function word() {
    const y = (a[i] & 0x80000000) | (a[(i + 1) % 624] & 0x7fffffff)
    let x = (a[i] = a[(i + 397) % 624] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0))
    i = (i + 1) % 624
    x ^= x >>> 11
    x ^= (x << 7) & 0x9d2c5680
    x ^= (x << 15) & 0xefc60000
    return (x ^ (x >>> 18)) >>> 0
  }
  return () => ((word() >>> 5) * 67108864 + (word() >>> 6)) / 9007199254740992
}

/** MuJoCo uses the larger friction of two geoms unless one has priority, and the feet are 1. */
const friction = (mu) => `priority="1" friction="${repr(mu)} 0.005 0.0001" `

function box(name, pos, size, rgba = DECK_RGBA, extra = '') {
  return `<geom name="${name}" type="box" pos="${f(pos[0], 4)} ${f(pos[1], 4)} ${f(pos[2], 4)}" ` +
    `size="${f(size[0], 4)} ${f(size[1], 4)} ${f(size[2], 4)}" rgba="${rgba}" ` +
    `${extra.includes('contype') ? '' : COLLIDES}${extra}/>`
}

/** Deck from the water up to `base` above the usual deck top. */
function deck(name, x0, length, { half = HALF, extra = '', rgba = DECK_RGBA, base = 0 } = {}) {
  const top = DECK_TOP + base
  return box(name, [x0 + length / 2, 0, top / 2], [length / 2, half, top / 2], rgba, extra)
}

/** A box whose top face runs from `z0` at `x0` to `z1` at `x0 + length`. */
function slab(name, x0, length, z0, z1, rgba, { extra = '', half = HALF, y = 0, thickness = 0.01, lift = 0 } = {}) {
  const angle = Math.atan2(z1 - z0, length)
  const nx = -Math.sin(angle), nz = Math.cos(angle), offset = lift - thickness / 2
  return box(name, [x0 + length / 2 + nx * offset, y, (z0 + z1) / 2 + nz * offset],
    [Math.hypot(length, z1 - z0) / 2, half, thickness / 2], rgba, `${extra}euler="0 ${f(-angle, 5)} 0"`)
}

/** Static geoms and moving bodies for the course, as course_xml returns them. */
export function courseXml(course) {
  const geoms = [deck('deck_start', -0.2, RUNUP + 0.2)], bodies = []
  const random = pythonRandom(course.seed)
  const segs = layout(course), track = new Track(course)
  segs.forEach((seg, i) => {
    const p = 's' + i, x = seg.x0, e = seg.base, top = DECK_TOP + e
    const size = seg.size ?? 0, count = seg.count ?? 0, rate = seg.rate ?? 0
    const surface = seg.surface ? friction(seg.surface.friction) : ''
    const mark = [geoms.length, bodies.length]
    if (seg.type === 'bend') {
      geoms.push(...bend(p, seg, x, top, e, surface))
    } else if (seg.type === 'slope') {
      const rise = size * seg.length
      geoms.push(deck(p + '_deck', x, seg.length, { base: e + Math.min(rise, 0) }))
      geoms.push(slab(p + '_slope', x, seg.length, top, top + rise, seg.surface ? '0.75 0.93 1 1' : RED, { extra: surface }))
    } else if (!['beam', 'turntable', 'gap', 'bend'].includes(seg.type)) {
      let extra = surface, rgba = DECK_RGBA
      if (seg.type === 'slick') {
        extra = friction(size)
        rgba = '0.6 0.9 1 1'
      }
      if (seg.type === 'slick' && rate) {
        const drop = rate * HALF, bank = Math.atan(rate), thick = 0.01
        if (top - Math.abs(drop) - thick > 0.002) geoms.push(deck(p + '_deck', x, seg.length, { base: e - Math.abs(drop) - thick }))
        geoms.push(box(p + '_ice', [x + seg.length / 2, 0, top - thick / (2 * Math.cos(bank))],
          [seg.length / 2, HALF / Math.cos(bank), thick / 2], rgba, `${extra}euler="${f(bank, 5)} 0 0"`))
      } else geoms.push(deck(p + '_deck', x, seg.length, { extra, rgba, base: e }))
    }
    if (seg.walls && ['flat', 'slope', 'slick'].includes(seg.type)) {
      const rise = seg.type === 'slope' ? size * seg.length : 0
      for (const side of [-1, 1])
        geoms.push(slab(`${p}_wall${side > 0 ? 'l' : 'r'}`, x, seg.length, top, top + rise, WALL_RGBA, {
          extra: surface, half: WALL_HALF_THICKNESS, y: side * (HALF - WALL_HALF_THICKNESS), thickness: seg.walls, lift: seg.walls,
        }))
    }
    if (seg.type === 'steps') {
      const depth = seg.length / (2 * count + 1)
      for (let k = 0; k < count; k++) {
        const h = size * (k + 1)
        geoms.push(box(`${p}_step${k}`, [x + seg.length / 2, 0, top + h / 2], [seg.length / 2 - depth * (k + 0.5), HALF, h / 2], RED, surface))
      }
    } else if (seg.type === 'ramp') {
      const run = seg.length / 3, angle = Math.atan(size), rise = run * size, thick = 0.01
      const half = run / (2 * Math.cos(angle))
      for (const [side, cx, sign] of [['up', x + run / 2, -1], ['down', x + 2.5 * run, 1]])
        geoms.push(box(`${p}_${side}`, [cx, 0, top + rise / 2 - thick / 2], [half, HALF, thick / 2], RED,
          `${surface}euler="0 ${f(sign * angle, 5)} 0"`))
      geoms.push(box(p + '_top', [x + 1.5 * run, 0, top + rise / 2], [run / 2, HALF, rise / 2], RED, surface))
    } else if (seg.type === 'rubble') {
      const cell = 0.05
      for (let a = 0; a < Math.floor(seg.length / cell); a++)
        for (let b = 0; b < Math.floor((2 * HALF) / cell); b++) {
          const h = (0.2 + 0.8 * random()) * size
          geoms.push(box(`${p}_r${a}_${b}`, [x + cell * (a + 0.5), -HALF + cell * (b + 0.5), top + h / 2],
            [cell / 2, cell / 2, h / 2], '0.55 0.5 0.45 1', surface))
        }
    } else if (seg.type === 'bouncy') {
      const pad = seg.length / count
      for (let k = 0; k < count; k++)
        geoms.push(box(`${p}_pad${k}`, [x + pad * (k + 0.5), 0, top + 0.006], [pad / 2 - 0.01, HALF, 0.006], '1 0.4 0.7 1',
          `${surface}solref="${f(size, 3)} 0.15" solimp="0.5 0.9 0.02"`))
    } else if (seg.type === 'beam') {
      geoms.push(deck(p + '_beam', x, seg.length, { half: size, rgba: '0.75 0.55 0.35 1', extra: surface, base: e }))
    } else if (seg.type === 'turntable') {
      const r = seg.length / 2, grip = surface || 'friction="1.2 0.005 0.0001" '
      geoms.push(deck(p + '_rim', x, seg.length, { extra: 'contype="0" conaffinity="0" group="3"', base: e }))
      bodies.push(
        `<body name="${p}_turntable" pos="${f(x + r, 4)} 0 ${f(e + DECK_TOP / 2, 4)}">` +
        `<joint name="${p}_turntable_spin" type="hinge" axis="0 0 1" armature="100"/>` +
        `<geom type="cylinder" size="${f(r, 4)} ${f(DECK_TOP / 2, 4)}" rgba="0.3 0.8 0.4 1" ` +
        `${grip}contype="1" conaffinity="1"/>` +
        `<geom type="box" pos="${f(r * 0.6, 4)} 0 ${f(DECK_TOP / 2 + 0.001, 4)}" ` +
        `size="0.03 0.01 0.001" rgba="1 1 1 1" contype="0" conaffinity="0"/></body>`)
    } else if (seg.type === 'sweeper') {
      const arm = HALF + 0.05, hi = f(DECK_TOP + 0.17, 3), lo = f(DECK_TOP + 0.04, 3)
      bodies.push(
        `<body name="${p}_sweeper" mocap="true" pos="${f(x + seg.length / 2, 4)} 0 ${f(e, 4)}">` +
        `<geom type="cylinder" fromto="0 0 0 0 0 ${f(DECK_TOP + 0.2, 3)}" size="0.015" ` +
        `rgba="0.3 0.3 0.3 1" contype="0" conaffinity="0"/>` +
        `<geom type="capsule" fromto="0 0 ${hi} ${f(arm, 3)} 0 ${hi}" ` +
        `size="0.018" rgba="0.95 0.2 0.15 1" contype="1" conaffinity="1"/>` +
        `<geom type="capsule" fromto="0 0 ${lo} ${f(-arm, 3)} 0 ${lo}" ` +
        `size="0.012" rgba="0.95 0.2 0.15 1" contype="1" conaffinity="1"/></body>`)
    } else if (seg.type === 'swing_ball') {
      for (let k = 0; k < count; k++)
        bodies.push(
          `<body name="${p}_ball${k}" mocap="true" pos="${f(x + (seg.length * (k + 1)) / (count + 1), 4)} 0 ${f(top + 0.13, 4)}">` +
          `<geom type="sphere" size="0.07" rgba="0.9 0.15 0.15 1" contype="1" conaffinity="1"/></body>`)
    } else if (seg.type === 'snowball') {
      for (let k = 0; k < count; k++)
        bodies.push(
          `<body name="${p}_snow${k}" mocap="true" pos="${f(x + (seg.length * (k + 1)) / (count + 1), 4)} 0 ${f(top + seg.size, 4)}">` +
          `<geom type="sphere" size="${f(seg.size, 4)}" rgba="0.97 0.97 1 1" contype="1" conaffinity="1"/></body>`)
    }
    place(geoms, bodies, mark, track, i, x)
  })
  segs.forEach((seg, i) => {
    if (seg.type !== 'pusher') return
    const mark = [geoms.length, bodies.length]
    for (let k = 0; k < (seg.count ?? 0); k++) {
      const side = k % 2 === 0 ? 1 : -1
      bodies.push(
        `<body name="s${i}_paddle${k}" mocap="true" ` +
        `pos="${f(seg.x0 + (seg.length * (k + 1)) / (seg.count + 1), 4)} ${f(side * (HALF + 0.03), 4)} ${f(DECK_TOP + seg.base + 0.07, 4)}">` +
        `<geom type="box" size="0.05 0.02 0.07" rgba="0.15 0.35 0.95 1" contype="1" conaffinity="1"/></body>`)
    }
    place(geoms, bodies, mark, track, i, seg.x0)
  })
  const mark = [geoms.length, bodies.length]
  const finishBase = finishHeight(segs)
  geoms.push(deck('deck_finish', course.finish_x, RUNOUT, { base: finishBase }))
  geoms.push(box('finish_line', [course.finish_x, 0, DECK_TOP + finishBase + 0.0005], [0.008, HALF, 0.0005], '1 1 1 1',
    'contype="0" conaffinity="0"'))
  place(geoms, bodies, mark, track, segs.length, course.finish_x)
  return { geoms, bodies }
}

/** Lays the parts added since `mark`, built along +x from `x0`, at segment `i`'s pose. */
function place(geoms, bodies, mark, track, i, x0) {
  const [X, Y, h] = track.start(i)
  if (Math.abs(X - x0) < 1e-9 && Math.abs(Y) < 1e-9 && Math.abs(h) < 1e-9) return
  const frame = `<frame pos="${f(X - x0 * Math.cos(h), 5)} ${f(Y - x0 * Math.sin(h), 5)} 0" euler="0 0 ${f(h, 6)}">`
  for (const [parts, start] of [[geoms, mark[0]], [bodies, mark[1]]])
    if (parts.length > start) parts.splice(start, parts.length - start, frame + parts.slice(start).join('') + '</frame>')
}

/**
 * Deck pieces that turn `seg.size` degrees over `seg.length`, built from `x0` along +x. Each piece
 * is a short straight deck turned to the arc's heading at its middle and long enough to cover the
 * outer edge; with a grade `rate` each is a sloped slab on a support, like a slope.
 */
function bend(p, seg, x0, top, base, surface) {
  const turn = seg.size * (Math.PI / 180), rate = seg.rate ?? 0
  const n = Math.max(1, Math.ceil(Math.abs(seg.size) / BEND_PIECE_DEG - 1e-9))
  const radius = turn ? seg.length / Math.abs(turn) : Infinity
  const piece = (seg.length / n) * (1 + HALF / radius) + 0.002, k = turn / seg.length
  const rgba = seg.surface ? '0.75 0.93 1 1' : DECK_RGBA
  const parts = []
  for (let j = 0; j < n; j++) {
    const u = (seg.length * (j + 0.5)) / n, h = k * u
    const [cx, cy] = k ? [x0 + Math.sin(h) / k, (1 - Math.cos(h)) / k] : [x0 + u, 0]
    const z0 = top + rate * (u - piece / 2), z1 = top + rate * (u + piece / 2)
    const inner = [deck(`${p}_bend${j}`, -piece / 2, piece, {
      extra: rate ? '' : surface, rgba, base: rate ? base + rate * u + Math.min(0, -Math.abs(rate) * piece / 2) : base,
    })]
    if (rate) inner.push(slab(`${p}_bend${j}_top`, -piece / 2, piece, z0, z1, rgba, { extra: surface }))
    if (seg.walls)
      for (const side of [-1, 1])
        inner.push(slab(`${p}_bend${j}_wall${side > 0 ? 'l' : 'r'}`, -piece / 2, piece, z0, z1, WALL_RGBA, {
          extra: surface, half: WALL_HALF_THICKNESS, y: side * (HALF - WALL_HALF_THICKNESS), thickness: seg.walls, lift: seg.walls,
        }))
    parts.push(`<frame pos="${f(cx, 5)} ${f(cy, 5)} 0" euler="0 0 ${f(h, 6)}">` + inner.join('') + '</frame>')
  }
  return parts
}

/** Python 3.12's `sum` of floats (compensated), so lengths add up as course.py's do. */
function sum(values) {
  let total = 0, carry = 0
  for (const v of values) {
    const t = total + v
    carry += Math.abs(total) >= Math.abs(v) ? total - t + v : v - t + total
    total = t
  }
  return total + carry
}

function finishHeight(segs) {
  const last = segs.at(-1)
  if (!last) return 0
  return last.base + (last.type === 'slope' ? last.size * last.length
    : last.type === 'bend' ? (last.rate ?? 0) * last.length : last.type === 'gap' ? last.size : 0)
}

/** The scene that build_scene_xml writes, including robot.xml from the working directory. */
export function sceneXml(course) {
  const { geoms, bodies } = courseXml(course)
  const deckLength = RUNUP + sum(course.segments.map((s) => s.length)) + RUNOUT
  const track = new Track(course)
  let water = `size="${f(deckLength / 2 + 1, 2)} 1.5 0.01" pos="${f(deckLength / 2, 3)} 0 -0.01"`
  if (track.curved) {
    // Water under the whole course, wherever its bends take it.
    const ends = Array.from({ length: 64 }, (_, i) => track.at(i === 63 ? deckLength : -0.2 + i * ((deckLength + 0.2) / 63)))
    const lo = [0, 1].map((a) => Math.min(...ends.map((e) => e[a]))), hi = [0, 1].map((a) => Math.max(...ends.map((e) => e[a])))
    water = `size="${f((hi[0] - lo[0]) / 2 + 1, 2)} ${f((hi[1] - lo[1]) / 2 + 1.5, 2)} 0.01" ` +
      `pos="${f((lo[0] + hi[0]) / 2, 3)} ${f((lo[1] + hi[1]) / 2, 3)} -0.01"`
  }
  const lines = (items) => items.map((g) => '        ' + g).join('\n')
  return `<mujoco model="${course.name}">
    <include file="robot.xml" />
    <visual>
        <headlight diffuse="0.6 0.6 0.6" ambient="0.35 0.35 0.35" specular="0 0 0" />
        <global offwidth="1280" offheight="720" />
        <quality shadowsize="8192" />
        <map znear="0.02" zfar="20" shadowclip="0.4" />
    </visual>
    <asset>
        <texture type="skybox" builtin="gradient" rgb1="0.6 0.8 1" rgb2="0.2 0.3 0.5"
            width="512" height="3072" />
    </asset>
    <worldbody>
        <light pos="0 0 3.5" dir="0 0 -1" directional="true" castshadow="false" />
        <geom name="water" ${water} type="box"
            rgba="${WATER_RGBA}" contype="0" conaffinity="0" />
        ${lines(geoms)}
        ${lines(bodies)}
    </worldbody>
</mujoco>
`
}

/**
 * Fills in what a course needs to run from its segments: the finish line and the time limit
 * course.py gives generated courses (15 s plus a slow 6 cm/s walk of the deck).
 */
export function completeCourse(course) {
  const finish_x = +(RUNUP + sum(course.segments.map((s) => s.length))).toFixed(4)
  const time_limit_s = course.time_limit_s ?? Math.round(10 * (15 + (finish_x + RUNOUT) / 0.06)) / 10
  return { difficulty: 1, seed: 0, ...course, finish_x, time_limit_s }
}
