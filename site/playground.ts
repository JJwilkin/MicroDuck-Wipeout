// Playground: build a course from obstacles, watch the duck try it in real physics, hand the
// course to a coding agent or a trainer. The physics runs in sim/web/playground-worker.js; this
// page only edits the CourseSpec and draws what the worker sends.
import { $, manualPlay } from './shared'
import { appendFrame, createRenderer } from '../render/renderer'
import { completeCourse } from '../sim/web/scene.js'
import type { Replay, World, Frame, Segment } from '../render/types'
import world from '../worlds/pool-party/world.json'
import type { LiveDuck } from '../render/island/island'
import { download, hubDuck, prepareDuck, type DuckMessage } from './duck-files'
import { savedDucks } from './arena'
import coursePilot from '../starter/examples/course-pilot/manifest.json'
import blindWalker from '../starter/examples/blind-walker/manifest.json'
import coursePilotFile from '../starter/examples/course-pilot/duck.onnx?url&no-inline'
import blindWalkerFile from '../starter/examples/blind-walker/duck.onnx?url&no-inline'

type Field = {
  key: 'length' | 'size' | 'count' | 'rate' | 'walls' | 'friction'
  label: string
  min: number
  max: number
  step: number
}
type Piece = {
  label: string
  color: string
  about: string
  start: Segment
  fields: Field[]
}
type Draft = { title: string; seed: number; segments: Segment[] }

const length = (min: number, max: number): Field => ({
  key: 'length',
  label: 'Length (m)',
  min,
  max,
  step: 0.01,
})
const walls: Field = {
  key: 'walls',
  label: 'Side walls (m)',
  min: 0,
  max: 0.06,
  step: 0.005,
}
const ice: Field = {
  key: 'friction',
  label: 'Friction (1 = deck)',
  min: 0.03,
  max: 1,
  step: 0.01,
}
/** Every segment type in contracts/README.md, with a level-2 starting size and sensible ranges. */
const PIECES: Record<Segment['type'], Piece> = {
  flat: {
    label: 'Flat deck',
    color: '#f7c531',
    about: 'plain deck, a breather',
    start: { type: 'flat', length: 0.3 },
    fields: [length(0.1, 1), walls, ice],
  },
  steps: {
    label: 'Steps',
    color: '#e2553f',
    about: 'a stepped pyramid, up then down',
    start: { type: 'steps', length: 0.6, size: 0.018, count: 2 },
    fields: [
      length(0.3, 1),
      {
        key: 'size',
        label: 'Step rise (m)',
        min: 0.004,
        max: 0.04,
        step: 0.001,
      },
      { key: 'count', label: 'Steps up', min: 1, max: 4, step: 1 },
    ],
  },
  ramp: {
    label: 'Ramp',
    color: '#e2553f',
    about: 'up-slope, flat top, down-slope',
    start: { type: 'ramp', length: 0.9, size: 0.11 },
    fields: [
      length(0.45, 1.5),
      {
        key: 'size',
        label: 'Slope (rise/run)',
        min: 0.02,
        max: 0.35,
        step: 0.01,
      },
    ],
  },
  rubble: {
    label: 'Rubble',
    color: '#8c8377',
    about: '5 cm blocks of random height',
    start: { type: 'rubble', length: 0.5, size: 0.012 },
    fields: [
      length(0.1, 1),
      {
        key: 'size',
        label: 'Max height (m)',
        min: 0.002,
        max: 0.03,
        step: 0.001,
      },
    ],
  },
  slick: {
    label: 'Ice sheet',
    color: '#bfeaff',
    about: 'low-friction sheet, optionally banked so standing slides off',
    start: { type: 'slick', length: 0.5, size: 0.3, rate: 0.08 },
    fields: [
      length(0.2, 1),
      { key: 'size', label: 'Friction', min: 0.02, max: 0.6, step: 0.01 },
      { key: 'rate', label: 'Sideways bank', min: 0, max: 0.15, step: 0.01 },
      walls,
    ],
  },
  bouncy: {
    label: 'Bouncy pads',
    color: '#ff6fb1',
    about: 'soft springy pads',
    start: { type: 'bouncy', length: 0.6, size: 0.04, count: 3 },
    fields: [
      length(0.2, 1),
      { key: 'size', label: 'Softness', min: 0.01, max: 0.1, step: 0.005 },
      { key: 'count', label: 'Pads', min: 1, max: 6, step: 1 },
    ],
  },
  beam: {
    label: 'Narrow beam',
    color: '#b9824a',
    about: 'the deck narrows, water on both sides',
    start: { type: 'beam', length: 0.6, size: 0.09 },
    fields: [
      length(0.2, 1.2),
      {
        key: 'size',
        label: 'Half-width (m)',
        min: 0.04,
        max: 0.2,
        step: 0.005,
      },
    ],
  },
  sweeper: {
    label: 'Sweeper',
    color: '#e8402a',
    about: 'a spinning post with a high arm and a low arm',
    start: { type: 'sweeper', length: 0.6, size: 1, rate: 0 },
    fields: [
      length(0.6, 1),
      { key: 'size', label: 'Spin (rad/s)', min: 0, max: 3, step: 0.05 },
      {
        key: 'rate',
        label: 'Start angle (rad)',
        min: 0,
        max: 6.28,
        step: 0.01,
      },
    ],
  },
  swing_ball: {
    label: 'Swinging balls',
    color: '#b3261a',
    about: 'balls swinging across the deck',
    start: { type: 'swing_ball', length: 0.6, size: 0.2, count: 2, rate: 0.31 },
    fields: [
      length(0.3, 1.2),
      { key: 'size', label: 'Swing (m)', min: 0.05, max: 0.3, step: 0.01 },
      { key: 'count', label: 'Balls', min: 1, max: 4, step: 1 },
      { key: 'rate', label: 'Swings per s', min: 0.05, max: 0.8, step: 0.01 },
    ],
  },
  turntable: {
    label: 'Turntable',
    color: '#3fbf6a',
    about: 'a spinning disc replaces the deck',
    start: { type: 'turntable', length: 0.5, size: 1, rate: 0 },
    fields: [
      length(0.3, 0.8),
      { key: 'size', label: 'Spin (rad/s)', min: -2, max: 2, step: 0.05 },
      {
        key: 'rate',
        label: 'Start angle (rad)',
        min: 0,
        max: 6.28,
        step: 0.01,
      },
    ],
  },
  pusher: {
    label: 'Punch paddles',
    color: '#2a62e8',
    about: 'paddles punch in from alternating sides',
    start: { type: 'pusher', length: 0.7, size: 0.17, count: 2, rate: 0.5 },
    fields: [
      length(0.3, 1.2),
      { key: 'size', label: 'Reach (m)', min: 0.05, max: 0.3, step: 0.01 },
      { key: 'count', label: 'Paddles', min: 1, max: 4, step: 1 },
      { key: 'rate', label: 'Punches per s', min: 0.1, max: 1.2, step: 0.05 },
    ],
  },
  snowball: {
    label: 'Snowballs',
    color: '#dfe9f5',
    about: 'snowballs roll across the deck from left to right',
    start: { type: 'snowball', length: 0.6, size: 0.06, count: 2, rate: 0.28 },
    fields: [
      length(0.3, 1.2),
      { key: 'size', label: 'Radius (m)', min: 0.03, max: 0.1, step: 0.005 },
      { key: 'count', label: 'Snowballs', min: 1, max: 4, step: 1 },
      { key: 'rate', label: 'Speed (m/s)', min: 0.1, max: 0.6, step: 0.01 },
    ],
  },
  slope: {
    label: 'Hill',
    color: '#e2553f',
    about: 'the deck climbs or drops, and later pieces start at the new height',
    start: { type: 'slope', length: 0.48, size: 0.2 },
    fields: [
      length(0.1, 1.5),
      {
        key: 'size',
        label: 'Grade (rise/run)',
        min: -0.3,
        max: 0.3,
        step: 0.01,
      },
      walls,
      ice,
    ],
  },
  gap: {
    label: 'Gap',
    color: '#1b8fd8',
    about: 'open water to jump over',
    start: { type: 'gap', length: 0.08, size: 0 },
    fields: [
      length(0.02, 0.25),
      {
        key: 'size',
        label: 'Landing height (m)',
        min: -0.06,
        max: 0.06,
        step: 0.005,
      },
    ],
  },
  bend: {
    label: 'Bend',
    color: '#f0a63a',
    about: 'a turn to the left or right',
    start: { type: 'bend', length: 0.6, size: 45 },
    fields: [
      length(0.2, 2),
      { key: 'size', label: 'Turn (degrees, + is left)', min: -180, max: 180, step: 1 },
      { key: 'rate', label: 'Uphill (rise per m)', min: -0.25, max: 0.25, step: 0.01 },
    ],
  },
}

type Result = {
  outcome: string
  points: number
  progress: number
  finish_time_s: number | null
  stuck_on?: string
}
/** A course in a training set. `of` names the course a variation was made from; `random` marks random ones. */
type Entry = { draft: Draft; result?: Result; results?: Result[]; by?: string; of?: string; random?: true }
/** A course's test races. Older saves kept only one race, in `result`. */
const runsOf = (e: Entry) => e.results ?? (e.result ? [e.result] : [])
const finishes = (runs: Result[]) => runs.filter((r) => r.outcome === 'finished').length
const meanPoints = (runs: Result[]) => runs.reduce((sum, r) => sum + r.points, 0) / runs.length
type CourseSet = { name: string; courses: Entry[] }

const STORE = 'playground-course',
  SETS = 'playground-sets'
const status = $('runStatus'),
  result = $('result')
let draft: Draft = restore() ?? starter()
let selected = 0

function starter(): Draft {
  return {
    title: 'My course',
    seed: 1,
    segments: [
      PIECES.flat.start,
      PIECES.sweeper.start,
      PIECES.flat.start,
      PIECES.gap.start,
      PIECES.flat.start,
    ].map((s) => ({ ...s })),
  }
}
function restore(): Draft | null {
  const hash = new URLSearchParams(location.hash.slice(1)).get('course')
  try {
    if (hash)
      return parse(
        new TextDecoder().decode(
          Uint8Array.from(atob(hash.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
        ),
      )
    const saved = localStorage.getItem(STORE)
    return saved ? parse(saved) : null
  } catch {
    return null
  }
}

/** Reads one course: a CourseSpec, or just `{ title, segments }`. Throws on anything else. */
function toDraft(data: { title?: unknown; name?: unknown; seed?: unknown; segments?: unknown }): Draft {
  if (!Array.isArray(data?.segments) || !data.segments.length) throw Error('Expected a "segments" list')
  const segments = data.segments.map((s: Segment, i: number) => {
    const piece = PIECES[s?.type]
    if (!piece) throw Error(`Segment ${i + 1}: unknown type "${s?.type}"`)
    for (const key of ['length', 'size', 'count', 'rate', 'walls'] as const)
      if (s[key] !== undefined && !Number.isFinite(s[key]))
        throw Error(`Segment ${i + 1}: ${key} must be a number`)
    if (!(s.length > 0)) throw Error(`Segment ${i + 1}: length must be above 0`)
    // Numbers an agent leaves out take the piece's starting values, and counts are whole.
    const segment = { ...piece.start, ...s }
    if (piece.fields.some((f) => f.key === 'count'))
      segment.count = Math.max(1, Math.round(segment.count ?? 1))
    return segment
  })
  return {
    title: String(data.title ?? data.name ?? 'Pasted course').slice(0, 40),
    seed: Number.isInteger(data.seed) ? (data.seed as number) : 1,
    segments,
  }
}
function parse(text: string) {
  return toDraft(JSON.parse(text.trim().replace(/^```(json)?|```$/g, '')))
}

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'course'

/** The CourseSpec the worker, the renderer and the trainer read. */
function spec(d: Draft = draft) {
  return {
    version: 1,
    kind: 'custom',
    deck: { top_z: 0.03, half_width: 0.22, runup: 0.35, runout: 0.3 },
    water_z: 0,
    ...completeCourse({
      name: 'playground-' + slug(d.title),
      title: d.title,
      difficulty: 1,
      seed: d.seed,
      segments: d.segments.map((s) => ({ size: 0, count: 0, rate: 0, ...s })),
    }),
  }
}

// ---------- random courses ----------
const pick = <T>(items: T[]) => items[Math.floor(Math.random() * items.length)]
const jitter = (value: number, spread = 0.15) => value * (1 + (Math.random() * 2 - 1) * spread)
const round = (value: number, digits = 3) => +value.toFixed(digits)
/**
 * Obstacles at a level (1 to 3), sized like course.py's generator, plus hills and gaps. Each
 * returns the segments it adds, so a hill can climb, rest and come back down.
 */
const RANDOM: Record<string, (d: number) => Segment[]> = {
  steps: (d) => [{ type: 'steps', length: 0.6, size: round(jitter(0.008 + 0.005 * d)), count: 2 }],
  ramp: (d) => [{ type: 'ramp', length: 0.9, size: round(jitter(0.05 + 0.03 * d)) }],
  rubble: (d) => [{ type: 'rubble', length: 0.5, size: round(jitter(0.004 + 0.004 * d)) }],
  slick: (d) => [
    { type: 'slick', length: 0.5, size: round(jitter(0.4 - 0.05 * d)), rate: d >= 2 ? 0.08 : 0 },
  ],
  bouncy: (d) => [{ type: 'bouncy', length: 0.6, size: round(jitter(0.01 + 0.015 * d)), count: 3 }],
  beam: (d) => [{ type: 'beam', length: 0.6, size: round(Math.max(jitter(0.14 - 0.025 * d), 0.06)) }],
  sweeper: (d) => [
    {
      type: 'sweeper',
      length: 0.6,
      size: round(jitter(0.4 + 0.3 * d), 2),
      rate: round(Math.random() * 6.28, 2),
    },
  ],
  swing_ball: (d) => [
    {
      type: 'swing_ball',
      length: 0.6,
      size: 0.2,
      count: Math.min(d, 3),
      rate: round(jitter(0.15 + 0.08 * d)),
    },
  ],
  pusher: (d) => [
    {
      type: 'pusher',
      length: 0.7,
      size: round(jitter(0.1 + 0.07 * (d - 1) + 0.02)),
      count: Math.min(d, 3),
      rate: round(jitter(0.3 + 0.1 * d)),
    },
  ],
  snowball: (d) => [
    {
      type: 'snowball',
      length: 0.6,
      size: round(jitter(0.045 + 0.01 * d), 3),
      count: Math.min(d, 3),
      rate: round(jitter(0.18 + 0.06 * d)),
    },
  ],
  turntable: (d) => [
    {
      type: 'turntable',
      length: 0.5,
      size: round(jitter(0.3 + 0.35 * d), 2),
      rate: round(Math.random() * 6.28, 2),
    },
  ],
  hill: (d) => {
    const grade = round(jitter(0.06 + 0.05 * d), 2)
    return [
      { type: 'slope', length: 0.48, size: grade },
      { type: 'flat', length: 0.3 },
      { type: 'slope', length: 0.48, size: -grade },
    ]
  },
  gap: (d) => [{ type: 'gap', length: round(jitter(0.02 + 0.02 * d), 2), size: 0 }],
}
/**
 * A copy of a course with every piece resized by up to `spread` (a fraction) either way, within the
 * builder's limits. The pieces and their order stay, so it is still recognisably the same course.
 */
function variation(base: Draft, n: number, spread: number): Draft {
  const segments = base.segments.map((s) => {
    const copy = structuredClone(s)
    for (const f of PIECES[s.type].fields) {
      const v = value(s, f.key)
      // Walls, plain decks' friction and zero-sized settings stay as built.
      if (f.key === 'walls' || (f.key === 'friction' && v >= 1) || v === 0) continue
      const next = Math.round((v * (1 + (Math.random() * 2 - 1) * spread)) / f.step) * f.step
      set(copy, f.key, +Math.min(f.max, Math.max(f.min, next)).toFixed(4))
    }
    return copy
  })
  const tag = ` v${n}`
  return {
    title: base.title.slice(0, 40 - tag.length) + tag,
    seed: Math.floor(Math.random() * 100000),
    segments,
  }
}

function randomCourse(level: number): Draft {
  const seed = Math.floor(Math.random() * 100000)
  const segments: Segment[] = [{ type: 'flat', length: 0.3 }]
  const count = 3 + Math.floor(Math.random() * 3)
  for (let i = 0; i < count; i++)
    segments.push(...RANDOM[pick(Object.keys(RANDOM))](level), { type: 'flat', length: 0.3 })
  return { title: `Random level ${level} #${seed}`, seed, segments }
}

// ---------- editor ----------
const short = (n: number) => String(+n.toFixed(3))
function summary(s: Segment) {
  const piece = PIECES[s.type]
  const parts = piece.fields
    .filter((f) => f.key !== 'walls' && f.key !== 'friction')
    .map((f) =>
      f.key === 'length'
        ? short(s.length) + ' m'
        : `${f.label.replace(/ \(.*\)/, '').toLowerCase()} ${short(value(s, f.key))}`,
    )
  if (s.surface) parts.push('icy')
  if (s.walls) parts.push('walls')
  return parts.join(' · ')
}

function fillPieces() {
  $('pieces').replaceChildren(
    ...Object.entries(PIECES).map(([type, piece]) => {
      const b = document.createElement('button')
      b.textContent = piece.label
      b.setAttribute('aria-label', 'Add ' + piece.label)
      b.title = 'Add after the selected piece: ' + piece.about
      b.style.setProperty('--seg', piece.color)
      b.onclick = () => {
        selected = Math.min(selected + 1, draft.segments.length)
        draft.segments.splice(selected, 0, { ...PIECES[type as Segment['type']].start })
        changed()
        reveal()
      }
      return b
    }),
  )
}

function value(s: Segment, key: Field['key']) {
  if (key === 'friction') return s.surface?.friction ?? 1
  return s[key] ?? 0
}
function set(s: Segment, key: Field['key'], v: number) {
  if (key === 'friction') {
    if (v >= 1) delete s.surface
    else s.surface = { friction: v }
  } else if (key === 'walls' && !v) delete s.walls
  else s[key] = v
}

function select(i: number) {
  selected = i
  fillSegments()
  reveal()
}
function reveal() {
  $('segments').children[selected]?.scrollIntoView({ block: 'nearest' })
}

/** The course as a strip of coloured blocks, one per piece, sized by length. Click one to edit it. */
function fillStrip() {
  const total = draft.segments.reduce((sum, s) => sum + s.length, 0)
  $('strip').replaceChildren(
    ...draft.segments.map((s, i) => {
      const b = document.createElement('button')
      b.style.flexGrow = String(s.length / total)
      b.style.setProperty('--seg', PIECES[s.type].color)
      b.title = `${i + 1}. ${PIECES[s.type].label}`
      b.setAttribute('aria-label', 'Edit ' + b.title)
      b.setAttribute('aria-current', String(i === selected))
      b.onclick = () => select(i)
      return b
    }),
  )
}

function fillSegments() {
  fillStrip()
  $('segments').replaceChildren(
    ...draft.segments.map((s, i) => {
      const piece = PIECES[s.type],
        li = document.createElement('li'),
        open = i === selected
      li.style.setProperty('--seg', piece.color)
      li.setAttribute('aria-current', String(open))
      const head = document.createElement('div')
      head.className = 'head'
      const name = document.createElement('button')
      name.className = 'name'
      name.setAttribute('aria-expanded', String(open))
      const label = document.createElement('b'),
        about = document.createElement('small')
      label.textContent = `${i + 1}. ${piece.label}`
      about.textContent = summary(s)
      name.append(label, about)
      name.onclick = () => select(open ? -1 : i)
      // Drag the grip to reorder. With the keyboard, focus it and use the arrow keys.
      const grip = document.createElement('button')
      grip.className = 'grip'
      grip.append(icon('grip'))
      grip.title = 'Drag to reorder'
      grip.setAttribute(
        'aria-label',
        `Reorder ${piece.label} ${i + 1}: drag, or use the up and down arrow keys`,
      )
      grip.onpointerdown = () => (li.draggable = true)
      grip.onpointerup = () => (li.draggable = false)
      grip.onkeydown = (e) => {
        const to = i + (e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0)
        if (to === i || to < 0 || to >= draft.segments.length) return
        e.preventDefault()
        move(i, to)
        changed()
        ;($('segments').children[to]?.querySelector('.grip') as HTMLElement | null)?.focus()
      }
      li.ondragstart = (e) => {
        dragging = i
        e.dataTransfer?.setData('text/plain', String(i))
        li.classList.add('dragging')
      }
      li.ondragend = () => {
        li.draggable = false
        dragging = -1
        clearDrop()
        li.classList.remove('dragging')
      }
      const tools = (
        [
          ['edit', open ? 'Close settings' : 'Edit settings', () => (selected = open ? -1 : i)],
          ['copy', 'Duplicate', () => draft.segments.splice(i + 1, 0, structuredClone(s))],
          ['x', 'Remove', () => draft.segments.length > 1 && draft.segments.splice(i, 1)],
        ] as const
      ).map(([text, title, act]) => {
        const b = document.createElement('button')
        b.append(icon(text))
        b.title = title
        b.setAttribute('aria-label', `${title}: ${piece.label} ${i + 1}`)
        if (text === 'edit') {
          b.className = 'edit'
          b.setAttribute('aria-pressed', String(open))
        }
        b.onclick = () => {
          act()
          selected = Math.min(selected, draft.segments.length - 1)
          changed()
          if (selected >= 0) reveal()
        }
        return b
      })
      head.append(grip, name, ...tools)
      li.append(head)
      if (open)
        for (const field of piece.fields) {
          const row = document.createElement('label'),
            input = document.createElement('input'),
            out = document.createElement('output')
          Object.assign(input, { type: 'range', min: field.min, max: field.max, step: field.step })
          input.value = String(value(s, field.key))
          out.textContent = input.value
          input.oninput = () => {
            set(s, field.key, +input.value)
            out.textContent = input.value
            about.textContent = summary(s)
            changed(false)
          }
          row.append(field.label, input, out)
          li.append(row)
        }
      return li
    }),
  )
}
// Dropping a dragged piece: the insertion point is above or below the row under the pointer.
let dragging = -1,
  dropAt = -1
function clearDrop() {
  for (const el of $('segments').querySelectorAll('.drop-before, .drop-after'))
    el.classList.remove('drop-before', 'drop-after')
}
$('segments').ondragover = (e) => {
  if (dragging < 0) return
  e.preventDefault()
  const rows = [...$('segments').children] as HTMLElement[]
  const below = rows.findIndex((row) => e.clientY < row.getBoundingClientRect().top + row.offsetHeight / 2)
  dropAt = below < 0 ? rows.length : below
  clearDrop()
  if (below < 0) rows.at(-1)?.classList.add('drop-after')
  else rows[below].classList.add('drop-before')
}
$('segments').ondrop = (e) => {
  e.preventDefault()
  if (dragging < 0 || dropAt < 0) return
  const to = dropAt > dragging ? dropAt - 1 : dropAt
  if (to !== dragging) {
    move(dragging, to)
    changed()
  }
}

function move(from: number, to: number) {
  const open = draft.segments[selected]
  draft.segments.splice(to, 0, ...draft.segments.splice(from, 1))
  // The open piece stays open wherever it lands.
  selected = open ? draft.segments.indexOf(open) : -1
}

let previewTimer = 0
/** Saves the draft and redraws. `rebuild` is false while a slider is dragged, to keep focus. */
function changed(rebuild = true) {
  if (rebuild) fillSegments()
  else fillStrip()
  const course = spec()
  $('length').textContent =
    `${draft.segments.length} pieces · ${course.finish_x.toFixed(2)} m · ${course.time_limit_s} s limit`
  const title = $<HTMLInputElement>('title')
  if (document.activeElement !== title) title.value = draft.title
  try {
    localStorage.setItem(STORE, JSON.stringify(draft))
  } catch {}
  fillSaveButton()
  clearTimeout(previewTimer)
  previewTimer = window.setTimeout(() => {
    // Editing ends the run in progress and shows the new course.
    if (running) status.textContent = 'Course changed. Race it again.'
    running = false
    worker.postMessage({ type: 'preview', course })
    $('stop').hidden = $('keys').hidden = true
  }, 150)
}

// ---------- physics and view ----------
const canvas = document.querySelector('canvas')!
const app = await createRenderer(canvas, {
  world: world as World,
  forceWebGL: new URLSearchParams(location.search).has('gl'),
})
const worker = new Worker(new URL('../sim/web/playground-worker.js', import.meta.url), { type: 'module' })
let running = false,
  lastReplay: Replay | null = null,
  live: Replay | null = null
// Frames arrive at 50 Hz. Draw once per screen refresh, or a slow GPU falls behind and the page stops responding.
let queued: Frame[] = []
function drawQueued() {
  const last = queued.pop()
  if (live && last) {
    for (const f of queued) appendFrame(live, f)
    app.pushFrame(last)
  }
  queued = []
  requestAnimationFrame(drawQueued)
}
requestAnimationFrame(drawQueued)

function describe(r: Result) {
  if (r.outcome === 'finished')
    return `Finished in ${r.finish_time_s?.toFixed(1)} s, ${Math.round(r.points)} points.`
  const what =
    { splashed: 'Splashed', fell: 'Fell over', timed_out: 'Ran out of time' }[r.outcome] ?? r.outcome
  const where = r.stuck_on
    ? `, on the ${PIECES[r.stuck_on as Segment['type']]?.label.toLowerCase() ?? r.stuck_on}`
    : ''
  return `${what} ${Math.round(r.progress * 100)}% of the way${where}.`
}

worker.onmessage = ({
  data,
}: {
  data: {
    ready?: boolean
    run?: Replay
    frame?: Frame
    result?: Result
    replay?: Replay
    tested?: { id: string; result?: Result; error?: string }
    duck?: string | null
    duckError?: string
    error?: string
  }
}) => {
  if (data.tested) return tested(data.tested)
  if ('duck' in data || data.duckError) return duckLoaded(data.duckError)
  if (data.error) {
    status.textContent = 'The course could not be simulated: ' + data.error
    running = false
  } else if (data.ready) status.textContent = 'Ready.'
  else if (data.run) {
    queued = []
    live = data.run
    app.load([live])
    if (running) status.textContent = 'Racing…'
  } else if (data.frame && running) queued.push(data.frame)
  else if (data.result && running) {
    running = false
    lastReplay = data.replay ?? null
    result.dataset.outcome = data.result.outcome
    result.textContent = describe(data.result)
    status.textContent = 'Run over. Change the course or race again.'
  }
  $('stop').hidden = !running
  $('saveReplay').hidden = running || !lastReplay
  $('keys').hidden = !(running && pilot === 'drive')
}

const pace = () => +$<HTMLSelectElement>('pace').value
let pilot: 'auto' | 'duck' | 'drive' = 'auto'
function run(kind: 'auto' | 'duck' | 'drive') {
  clearTimeout(previewTimer)
  pilot = kind
  running = true
  result.textContent = ''
  worker.postMessage({ type: 'run', course: spec(), pilot: kind, speed: pace() })
  $('stop').hidden = false
  $('keys').hidden = kind !== 'drive'
  if (kind === 'drive') canvas.focus()
}
$('auto').onclick = () => run(racer.key === 'auto' ? 'auto' : 'duck')

// ---------- choosing the duck ----------
// The autopilot jumps gaps by itself. Any other duck is the island's pilot code running its own model.
type Choice = {
  key: string
  name: string
  note: string
  load?: (signal: AbortSignal) => Promise<LiveDuck>
  /** The loaded duck, kept so the island can race it too. */
  model?: LiveDuck
  /** Picked on the island, so not sent back to it. */
  fromIsland?: boolean
}
const builtIn = (kind: LiveDuck['kind'], name: string, color: string) => async () => ({ kind, name, color })
const starterDuck = (manifest: { name: string }, url: string, color: string) => async (signal: AbortSignal) =>
  ({
    kind: 'network',
    name: manifest.name,
    color,
    manifest,
    weights: await download(url, signal),
  }) as LiveDuck
const fromHub = (id: string) => (signal: AbortSignal) => hubDuck(id, signal)
const HOUSE: Choice[] = [
  { key: 'auto', name: 'Autopilot', note: 'Walks the centre line and jumps gaps' },
  { key: 'trail', name: 'Trail', note: 'Stock trail walker', load: builtIn('trail', 'Trail', 'yellow') },
  { key: 'dodger', name: 'Dodger v2', note: 'Times obstacles', load: builtIn('dodger', 'Dodger v2', 'blue') },
  {
    key: 'straight',
    name: 'Straight Line',
    note: 'Walks the centre',
    load: builtIn('straight', 'Straight Line', 'purple'),
  },
  {
    key: 'starter:course',
    name: coursePilot.name,
    note: 'Starter ONNX',
    load: starterDuck(coursePilot, coursePilotFile, 'blue'),
  },
  {
    key: 'starter:walker',
    name: blindWalker.name,
    note: 'Starter ONNX',
    load: starterDuck(blindWalker, blindWalkerFile, 'yellow'),
  },
]
const FEATURED = ['jjwilkin/island-pilot', 'jjwilkin/island-pilot-skates']
const hubChoice = (id: string): Choice => ({
  key: 'hub:' + id,
  name: id,
  note: 'Hugging Face',
  load: fromHub(id),
})
const DUCK_STORE = 'playground-duck'
let racer = HOUSE[0],
  choosing: { choice: Choice; request: AbortController } | undefined

function fillDucks() {
  const menu = $('duckMenu')
  const option = (c: Choice) => {
    const b = document.createElement('button'),
      label = document.createElement('span'),
      note = document.createElement('small')
    b.setAttribute('role', 'menuitemradio')
    b.setAttribute('aria-checked', String(c.key === racer.key))
    label.textContent = c.name
    note.textContent = c.note
    b.append(label, note)
    b.onclick = () => chooseDuck(c)
    return b
  }
  const heading = (text: string) => {
    const h = document.createElement('small')
    h.className = 'eyebrow'
    h.textContent = text
    return h
  }
  const hub = [...new Set([...savedDucks(), ...FEATURED])].map(hubChoice)
  const form = document.createElement('form'),
    input = document.createElement('input'),
    go = document.createElement('button')
  Object.assign(input, {
    placeholder: 'owner/duck-name',
    ariaLabel: 'Hugging Face duck repo',
    required: true,
  })
  go.textContent = 'Race it'
  form.append(input, go)
  form.onsubmit = (e) => {
    e.preventDefault()
    const id = input.value
      .trim()
      .replace(/^https:\/\/huggingface\.co\//, '')
      .replace(/\/$/, '')
    if (id) chooseDuck(hubChoice(id))
  }
  menu.replaceChildren(
    heading('House pilots'),
    ...HOUSE.map(option),
    heading('Hugging Face'),
    ...hub.map(option),
    form,
  )
}

function showDuck() {
  $('duckName').textContent = racer.name
  $('remixHere').hidden = !racer.key.startsWith('hub:')
  $('remixHere').textContent = `Remix ${racer.name} on this set`
  // Speed sets the pace of the autopilot and the trail walker. Other ducks choose their own.
  $('pace').hidden = !['auto', 'trail'].includes(racer.key)
}

async function chooseDuck(choice: Choice, fromIsland = false) {
  $('duckMenu').hidePopover()
  choice.fromIsland = fromIsland
  if (testing)
    return void (fromIsland || (status.textContent = 'Wait for the test to finish, then change ducks.'))
  if (running) $('stop').click()
  choosing?.request.abort()
  if (!choice.load) {
    choosing = undefined
    worker.postMessage({ type: 'duck', model: null })
    return settle(choice)
  }
  const request = new AbortController()
  choosing = { choice, request }
  status.textContent = 'Loading ' + choice.name + '…'
  try {
    const model = await prepareDuck(await choice.load(request.signal), request.signal, (text) => {
      if (!request.signal.aborted) status.textContent = text
    })
    if (request.signal.aborted) return
    if (choice.key.startsWith('hub:')) choice.name = model.name
    choice.model = model
    worker.postMessage({ type: 'duck', model })
  } catch (error) {
    if (request.signal.aborted) return
    choosing = undefined
    status.textContent = 'Could not load ' + choice.name + ': ' + (error as Error).message
  }
}
function duckLoaded(error?: string) {
  const choice = choosing?.choice
  choosing = undefined
  if (!choice) return
  if (error) {
    status.textContent = 'Could not start ' + choice.name + ': ' + error
    worker.postMessage({ type: 'duck', model: null })
    return settle(HOUSE[0])
  }
  settle(choice)
}
function settle(choice: Choice) {
  const picked = racer !== choice && choice.model && !choice.fromIsland
  racer = choice
  // Inside the island, the island races the duck picked here.
  if (picked && embedded)
    parent.postMessage({ wipeoutDuck: choice.model! } satisfies DuckMessage, location.origin)
  try {
    if (!choice.key.startsWith('island:')) localStorage.setItem(DUCK_STORE, choice.key)
  } catch {}
  showDuck()
  fillDucks()
  if (!running) status.textContent = choice.name + ' is ready. Press Race.'
}
$('duckPick').addEventListener('click', fillDucks)

// Inside the island's panel, start with the island's duck and follow its picker.
const embedded = parent !== window
addEventListener('message', (e: MessageEvent<DuckMessage>) => {
  const duck = e.data?.wipeoutDuck
  if (e.origin !== location.origin || e.source !== parent || !duck || duck === 'get') return
  const house = HOUSE.find((c) => c.key === duck.kind)
  if (house) return racer !== house && void chooseDuck(house, true)
  if (racer.model?.name === duck.name && racer.model?.repo === duck.repo) return
  void chooseDuck(
    {
      key: duck.repo ? 'hub:' + duck.repo : 'island:' + duck.name,
      name: duck.name,
      note: 'Picked on the island',
      load: async () => duck,
    },
    true,
  )
})
if (embedded) parent.postMessage({ wipeoutDuck: 'get' } satisfies DuckMessage, location.origin)
else {
  const key = localStorage.getItem(DUCK_STORE) ?? 'auto'
  const saved =
    HOUSE.find((c) => c.key === key) ?? (key.startsWith('hub:') ? hubChoice(key.slice(4)) : HOUSE[0])
  if (saved.load) void chooseDuck(saved)
}
showDuck()
fillDucks()
$('drive').hidden = !manualPlay
$('drive').onclick = () => run('drive')
$('stop').onclick = () => {
  running = false
  worker.postMessage({ type: 'stop' })
  $('stop').hidden = true
  status.textContent = 'Stopped.'
}
$('saveReplay').onclick = () => lastReplay && save(`${spec().name}.replay.json`, lastReplay)

// Keyboard driving, the same keys and commands as the game.
canvas.tabIndex = 0
const held = new Set<string>()
function sendKeys() {
  const on = (...codes: string[]) => codes.some((c) => held.has(c))
  worker.postMessage({
    type: 'drive',
    vx: on('KeyW', 'ArrowUp') ? 0.35 : on('KeyS', 'ArrowDown') ? -0.5 : 0,
    vy: (on('KeyQ') ? 0.3 : 0) - (on('KeyE') ? 0.3 : 0),
    wz: (on('KeyA', 'ArrowLeft') ? 1 : 0) - (on('KeyD', 'ArrowRight') ? 1 : 0),
    sprint: on('ShiftLeft', 'ShiftRight') && on('KeyW', 'ArrowUp'),
    jump: on('Space'),
  })
}
const DRIVE_KEYS = [
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyQ',
  'KeyE',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'ShiftLeft',
  'ShiftRight',
]
addEventListener('keydown', (e) => {
  if (
    !running ||
    pilot !== 'drive' ||
    !DRIVE_KEYS.includes(e.code) ||
    (e.target as HTMLElement).matches('input, textarea, select')
  )
    return
  e.preventDefault()
  held.add(e.code)
  sendKeys()
})
addEventListener('keyup', (e) => {
  if (held.delete(e.code)) sendKeys()
})
addEventListener('blur', () => {
  held.clear()
  sendKeys()
})

// ---------- course sets ----------
// A set is a named collection of courses kept in this browser. It downloads as one JSON list of
// CourseSpecs, which `wipeout.py train --courses <file>` trains on.
let sets: { active: number; sets: CourseSet[] } = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(SETS) ?? '')
    if (Array.isArray(saved?.sets) && saved.sets.length) return saved
  } catch {}
  return { active: 0, sets: [{ name: 'My training set', courses: [] }] }
})()
const current = () => sets.sets[sets.active]
function storeSets() {
  try {
    localStorage.setItem(SETS, JSON.stringify(sets))
  } catch {}
}
function setFile() {
  return slug(current().name) + '.courses.json'
}
/** The set as CourseSpecs, with titles made unique, because the trainer keys courses by name. */
function setSpecs(entries = current().courses) {
  const seen = new Set<string>()
  return entries.map(({ draft: d }) => {
    let title = d.title
    for (let n = 2; seen.has(slug(title)); n++) title = `${d.title} ${n}`
    seen.add(slug(title))
    return spec({ ...d, title })
  })
}
// The set course being edited: the one opened from the set or last saved, else one with the same title.
let linked: Entry | null = null
function savedCourse() {
  const entries = current().courses
  return (
    (linked && entries.includes(linked) ? linked : entries.find((e) => e.draft.title === draft.title)) ?? null
  )
}
/** Save course, Saved, or (once a saved course is edited) a choice between updating it and saving a new one. */
function fillSaveButton() {
  const button = $('addToSet'),
    saved = savedCourse()
  const edited = saved !== null && JSON.stringify(saved.draft) !== JSON.stringify(draft)
  button.querySelector('span')!.textContent = !saved
    ? 'Add to training set'
    : edited
      ? 'Save changes…'
      : 'In training set'
  button.title = !saved
    ? 'Add this course to the training set'
    : edited
      ? `Update “${saved.draft.title}” or save this as a new course`
      : 'This course is in the training set'
  button.classList.toggle('gold', !saved || edited)
  // An edited course asks first, from the menu the button opens.
  if (edited) button.setAttribute('popovertarget', 'saveMenu')
  else button.removeAttribute('popovertarget')
  $('updateCourse').textContent = saved ? `Update “${saved.draft.title}”` : ''
}

function fillSets() {
  const picker = $<HTMLSelectElement>('setPick')
  picker.replaceChildren(...sets.sets.map((s, i) => new Option(`${s.name} (${s.courses.length})`, String(i))))
  picker.value = String(sets.active)
  const name = $<HTMLInputElement>('setName')
  if (document.activeElement !== name) name.value = current().name
  const list = $('setList'),
    entries = current().courses
  list.replaceChildren(
    ...entries.map((entry, i) => {
      const li = document.createElement('li'),
        open = document.createElement('button'),
        badge = document.createElement('span'),
        remove = document.createElement('button')
      const course = spec(entry.draft)
      open.className = 'name'
      open.title = 'Open in the builder'
      const b = document.createElement('b'),
        small = document.createElement('small')
      b.textContent = entry.draft.title
      small.textContent =
        (entry.of ? `Variation of ${entry.of} · ` : '') +
        `${entry.draft.segments.length} pieces · ${course.finish_x.toFixed(2)} m`
      open.append(b, small)
      open.onclick = () => {
        draft = structuredClone(entry.draft)
        linked = entry
        selected = 0
        result.textContent = ''
        changed()
      }
      badge.className = 'badge'
      const runs = runsOf(entry),
        finished = finishes(runs)
      badge.dataset.outcome = !runs.length
        ? ''
        : finished === runs.length
          ? 'finished'
          : finished
            ? 'partial'
            : runs[0].outcome
      badge.textContent = !runs.length
        ? 'Untested'
        : runs.length > 1
          ? `${finished}/${runs.length} · ${Math.round(meanPoints(runs))} pts`
          : runs[0].outcome === 'finished'
            ? 'Finished'
            : `${Math.round(runs[0].progress * 100)}%`
      badge.title = runs.length
        ? `${entry.by ?? 'Autopilot'}, ${plural(runs.length, 'race')}:\n` + runs.map(describe).join('\n')
        : 'Not tested yet'
      remove.append(icon('x'))
      remove.title = 'Remove from the training set'
      remove.setAttribute('aria-label', 'Remove ' + entry.draft.title + ' from the training set')
      remove.onclick = () => {
        entries.splice(i, 1)
        storeSets()
        fillSets()
      }
      li.append(open, badge, remove)
      return li
    }),
  )
  fillSummary(entries)
  $('trainSet').textContent =
    `python starter/wipeout.py train --courses ${setFile()} --name my-duck --hub <your-hf-user>/wipeout-training`
  for (const id of ['downloadSet', 'testSet', 'trainButton', 'copyTrainSet'])
    $<HTMLButtonElement>(id).disabled = !entries.length || testing
  for (const id of ['addVariations', 'addRandom']) $<HTMLButtonElement>(id).disabled = testing
  $<HTMLSelectElement>('variationOf').options[1].textContent =
    `Every course you built in this training set (${designed().length})`
  for (const el of document.querySelectorAll('.raceWith'))
    el.textContent = `Race them with ${racer.name} as they are added`
  $('testWith').textContent =
    `Races ${racer.name} over every course in the training set and scores each race.`
  fillSaveButton()
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
/** The course count, then how the duck did overall and on each built course's variations. */
function fillSummary(entries: Entry[]) {
  const lines: string[] = []
  const score = (list: Entry[]) => {
    const runs = list.flatMap(runsOf)
    return runs.length
      ? `finished ${finishes(runs)} of ${plural(runs.length, 'race')} (${Math.round((100 * finishes(runs)) / runs.length)}%), ${Math.round(meanPoints(runs))} points on average`
      : ''
  }
  if (!entries.length)
    lines.push('This training set is empty. Add the course you built, its variations, or random courses.')
  else {
    const all = score(entries),
      tester = entries.find((e) => runsOf(e).length)?.by ?? 'Autopilot'
    lines.push(plural(entries.length, 'course') + (all ? ` · ${tester} ${all}` : ''))
    for (const title of new Set(entries.flatMap((e) => (e.of ? [e.of] : [])))) {
      const own = score(entries.filter((e) => e.of === title))
      if (own) lines.push(`Variations of ${title}: ${own}`)
    }
  }
  $('setSummary').replaceChildren(
    ...lines.map((text) => {
      const p = document.createElement('p')
      p.textContent = text
      return p
    }),
  )
}
const designed = () => current().courses.filter((e) => !e.of && !e.random)

function saveCourse(as: 'new' | 'update') {
  const entries = current().courses,
    saved = savedCourse()
  if (as === 'new') {
    // A new course needs its own title, or the set would hold two courses of one name.
    const base = draft.title.replace(/ \d+$/, '')
    for (let n = 2; entries.some((e) => e.draft.title === draft.title); n++)
      draft.title = `${base.slice(0, 40 - String(n).length - 1)} ${n}`
  }
  const entry = { draft: structuredClone(draft) }
  if (as === 'update' && saved) entries[entries.indexOf(saved)] = entry
  else entries.push(entry)
  linked = entry
  storeSets()
  fillSets()
  changed(false)
}
$('addToSet').onclick = () => {
  if (!$('addToSet').hasAttribute('popovertarget')) saveCourse(savedCourse() ? 'update' : 'new')
}
$('updateCourse').onclick = () => saveCourse('update')
$('saveAsNew').onclick = () => saveCourse('new')
/** Adds courses to the training set and, if asked, races the chosen duck over just those. */
function addCourses(added: Entry[], race: boolean, alsoRace: Entry[] = []) {
  current().courses.push(...added)
  storeSets()
  fillSets()
  if (race) testCourses([...alsoRace, ...added])
}
$('addVariations').onclick = () => {
  $('variationSheet').hidePopover()
  const count = +$<HTMLSelectElement>('variationCount').value,
    spread = +$<HTMLSelectElement>('variationSpread').value
  let bases: Draft[]
  if ($<HTMLSelectElement>('variationOf').value === 'designed') bases = designed().map((e) => e.draft)
  else {
    // Variations of this course come with the course itself.
    if (!savedCourse()) saveCourse('new')
    bases = [savedCourse()!.draft]
  }
  if (!bases.length) return void (status.textContent = 'Add a course you built to the training set first.')
  const taken = new Set(current().courses.map((e) => e.draft.title))
  const added: Entry[] = []
  for (const base of bases)
    for (let n = 1, made = 0; made < count; n++) {
      const copy = variation(base, n, spread)
      if (taken.has(copy.title)) continue
      taken.add(copy.title)
      added.push({ draft: copy, of: base.title })
      made++
    }
  // An untested original races too, to compare with its variations.
  const originals = current().courses.filter((e) => bases.includes(e.draft) && !runsOf(e).length)
  addCourses(added, $<HTMLInputElement>('variationTest').checked, originals)
}
$('addRandom').onclick = () => {
  $('randomSheet').hidePopover()
  const count = +$<HTMLSelectElement>('randomCount').value,
    chosen = +$<HTMLSelectElement>('randomLevel').value
  const added: Entry[] = Array.from({ length: count }, () => ({
    draft: randomCourse(chosen || 1 + Math.floor(Math.random() * 3)),
    random: true as const,
  }))
  addCourses(added, $<HTMLInputElement>('randomTest').checked)
}
$('setPick').onchange = (e) => {
  sets.active = +(e.target as HTMLSelectElement).value
  storeSets()
  fillSets()
}
$('setName').oninput = (e) => {
  current().name = (e.target as HTMLInputElement).value.slice(0, 40) || 'My training set'
  storeSets()
  fillSets()
}
$('newSet').onclick = () => {
  sets.sets.push({ name: `Training set ${sets.sets.length + 1}`, courses: [] })
  sets.active = sets.sets.length - 1
  storeSets()
  fillSets()
  $('setName').focus()
}
$('deleteSet').onclick = () => {
  if (
    current().courses.length &&
    !confirm(`Delete “${current().name}” and its ${current().courses.length} courses?`)
  )
    return
  sets.sets.splice(sets.active, 1)
  if (!sets.sets.length) sets.sets.push({ name: 'My training set', courses: [] })
  sets.active = Math.min(sets.active, sets.sets.length - 1)
  storeSets()
  fillSets()
}
$('downloadSet').onclick = () => save(setFile(), setSpecs())
// A new tab, because Hugging Face's sign-in page cannot open inside the frame the Space runs in. The
// set travels in the URL: the framed page and the new tab do not share storage.
function openTraining(duck?: string) {
  const set = { name: current().name, courses: setSpecs(), duck }
  window.open('launch.html#' + encodeURIComponent(JSON.stringify(set)), '_blank')
}
$('trainHere').onclick = () => openTraining()
$('remixHere').onclick = () => openTraining(racer.key.replace('hub:', ''))
$('copyTrainSet').onclick = () => copyText($('trainSet').textContent ?? '')
$('loadSet').onclick = () => $<HTMLInputElement>('setFile').click()
$<HTMLInputElement>('setFile').onchange = async (e) => {
  const input = e.target as HTMLInputElement,
    file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const data = JSON.parse(await file.text())
    const courses = (Array.isArray(data) ? data : [data]).map((c) => ({ draft: toDraft(c) }))
    sets.sets.push({
      name: file.name.replace(/\.(courses|course)?\.?json$/, '').slice(0, 40) || 'Loaded training set',
      courses,
    })
    sets.active = sets.sets.length - 1
    storeSets()
    fillSets()
    $('setSummary').textContent = `Loaded ${courses.length} courses from ${file.name}.`
  } catch (error) {
    $('setSummary').textContent = 'Could not read that file: ' + (error as Error).message
  }
}

// Testing races every course of the set with the chosen duck, without drawing, one after another.
let testing = false,
  testEntries: Entry[] = [],
  testSpecs: ReturnType<typeof setSpecs> = [],
  testAt = 0
function nextTest() {
  if (testAt >= testEntries.length) {
    testing = false
    $('testSet').querySelector('span')!.textContent = 'Test'
    return fillSets()
  }
  $('testSet').querySelector('span')!.textContent = `${testAt + 1} of ${testEntries.length}…`
  worker.postMessage({
    type: 'test',
    id: String(testAt),
    course: testSpecs[testAt],
    pilot: racer.key === 'auto' ? 'auto' : 'duck',
    speed: pace(),
  })
}
function tested({ id, result: r }: { id: string; result?: Result; error?: string }) {
  const entry = testEntries[+id]
  if (entry && r) {
    entry.results = [...(entry.results ?? []), r]
    entry.by = racer.name
    delete entry.result
  }
  storeSets()
  fillSets()
  testAt++
  nextTest()
}
/**
 * Races the chosen duck over each course `repeats` times. Every race draws a new servo-lag seed in the
 * worker, so repeats differ the way real races do.
 */
function testCourses(entries: Entry[], repeats = +$<HTMLSelectElement>('testRepeats').value) {
  if (testing || !entries.length) return
  testing = true
  for (const e of entries) {
    e.results = []
    delete e.result
  }
  testEntries = entries.flatMap((e) => Array<Entry>(repeats).fill(e))
  // Specs keep the names they have in the whole training set.
  const all = current().courses,
    specs = setSpecs(all)
  testSpecs = testEntries.map((e) => specs[all.indexOf(e)])
  testAt = 0
  fillSets()
  nextTest()
}
$('runTests').onclick = () => {
  $('testSheet').hidePopover()
  testCourses([...current().courses])
}
$('testRepeats').onchange = () => {
  const n = +$<HTMLSelectElement>('testRepeats').value
  $('runTests').querySelector('span')!.textContent = `Race every course ${n === 1 ? 'once' : n + ' times'}`
}

// ---------- menus, sharing and agents ----------
// Menus and sheets are popovers. Each opens under (or, near the bottom of the window, above) its button.
for (const pop of document.querySelectorAll<HTMLElement>('[popover]')) {
  pop.addEventListener('toggle', (e) => {
    if ((e as ToggleEvent).newState !== 'open') return
    const opener = document.querySelector(`[popovertarget="${pop.id}"]`)
    if (!opener) return
    const at = opener.getBoundingClientRect(),
      box = pop.getBoundingClientRect()
    const below = at.bottom + 6 + box.height <= innerHeight
    pop.style.top = `${Math.max(6, below ? at.bottom + 6 : at.top - 6 - box.height)}px`
    pop.style.left = `${Math.max(6, Math.min(at.left, innerWidth - box.width - 6))}px`
  })
  // A menu closes once one of its items is chosen.
  if (pop.classList.contains('menu'))
    pop.addEventListener('click', (e) => {
      if ((e.target as Element).closest('button')) pop.hidePopover()
    })
}
async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value)
  } catch {
    return window.prompt('Copy this text', value)
  }
  const toast = $('toast')
  toast.textContent = 'Copied'
  toast.hidden = false
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (toast.hidden = true), 1500)
}
let toastTimer = 0
function icon(name: string) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
    use = document.createElementNS('http://www.w3.org/2000/svg', 'use')
  svg.setAttribute('class', 'i')
  svg.setAttribute('aria-hidden', 'true')
  use.setAttribute('href', '#i-' + name)
  svg.append(use)
  return svg
}

function save(name: string, data: unknown) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }))
  a.download = name
  a.click()
  URL.revokeObjectURL(a.href)
}
function link() {
  const bytes = new TextEncoder().encode(JSON.stringify(draft))
  const code = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
  return `${location.origin}${location.pathname}#course=${code}`
}
function prompt() {
  const table = Object.entries(PIECES)
    .map(([type, p]) => {
      const fields = p.fields
        .filter((f) => !['walls', 'friction'].includes(f.key))
        .map((f) => `${f.key}: ${f.label.replace(/ \(.*\)/, '')} ${f.min} to ${f.max}`)
      return `- ${type}: ${p.about}. ${fields.join('; ')}.`
    })
    .join('\n')
  return `You are designing an obstacle course for MicroDuck Wipeout, where a small walking robot duck (about 20 cm tall, walking 0.3 m/s, sprinting 0.5 m/s, hopping about 5 cm high) crosses a deck over water. Falling in the water or falling over ends the run.

A course is a JSON object: {"title": "...", "seed": 1, "segments": [...]}. Segments run in order from the start line to the finish. Each segment is {"type", "length", "size", "count", "rate"}, lengths in metres; leave out numbers a type does not use. The deck is 0.44 m wide. Types and sensible ranges:
${table}
Optional on any segment: "surface": {"friction": 0.05} makes it icy (deck is 1), and on flat, slope and slick segments "walls": 0.03 adds low side walls. Put a short flat segment (0.2 to 0.3 m) between hard obstacles so the duck can recover. Full format: https://github.com/JJwilkin/MicroDuck-Wipeout/blob/main/contracts/README.md

Here is my current course:
${JSON.stringify(draft)}

What I want: [describe the course or situation here]

Reply with only JSON, no explanation, so I can paste it into the playground: one course object, or a list of course objects if I asked for several (a training set). If you can write files, also save it as <short-name>.course.json (one course) or <short-name>.courses.json (a list).`
}
$('copyPrompt').onclick = () => copyText(prompt())
$('copyJson').onclick = () => copyText(JSON.stringify(draft, null, 1))
$('copyLink').onclick = () => copyText(link())
$('download').onclick = () => save(`${spec().name}.course.json`, spec())
$('copyTrain').onclick = () =>
  copyText(
    `python starter/wipeout.py train --courses ${spec().name}.course.json,island --name my-duck --hub <your-hf-user>/wipeout-training`,
  )
$('load').onclick = () => {
  try {
    const data = JSON.parse(
      $<HTMLTextAreaElement>('paste')
        .value.trim()
        .replace(/^```(json)?|```$/g, ''),
    )
    if (Array.isArray(data)) {
      // A list becomes a new set, so an agent can write a whole training collection at once.
      const courses = data.map((c) => ({ draft: toDraft(c) }))
      sets.sets.push({ name: `Pasted training set ${sets.sets.length + 1}`, courses })
      sets.active = sets.sets.length - 1
      storeSets()
      fillSets()
      draft = structuredClone(courses[0].draft)
      linked = courses[0]
      $('pasteStatus').textContent = `Loaded ${courses.length} courses as a new set.`
    } else {
      draft = toDraft(data)
      linked = null
      $('pasteStatus').textContent = `Loaded ${draft.segments.length} pieces.`
    }
    selected = 0
    changed()
  } catch (error) {
    $('pasteStatus').textContent = 'Could not read that: ' + (error as Error).message
  }
}
$<HTMLInputElement>('title').oninput = (e) => {
  draft.title = (e.target as HTMLInputElement).value || 'My course'
  changed(false)
}
// Random courses use the difficulty last picked from the menu beside the dice.
let level = 2
const levels = [...document.querySelectorAll<HTMLButtonElement>('[data-level]')]
function fillLevels() {
  for (const b of levels) b.setAttribute('aria-checked', String(+b.dataset.level! === level))
}
for (const b of levels)
  b.onclick = () => {
    level = +b.dataset.level!
    fillLevels()
    $('randomize').click()
  }
fillLevels()
$('randomize').onclick = () => {
  draft = randomCourse(level)
  linked = null
  selected = -1
  result.textContent = ''
  changed()
}
$('clear').onclick = () => {
  draft = { title: 'My course', seed: 1, segments: [{ ...PIECES.flat.start }] }
  linked = null
  selected = 0
  result.textContent = ''
  changed()
}

// Start from any course on the site, so a level can be remixed.
const presets: (Draft & { name: string })[] = await fetch(new URL('../sim/web/courses.json', import.meta.url))
  .then((r) => r.json())
  .then((all: (Draft & { name: string })[]) =>
    all.map(({ name, title, seed, segments }) => ({ name, title: title ?? name, seed, segments })),
  )
  .catch(() => [])
const presetPicker = $<HTMLSelectElement>('preset')
presetPicker.replaceChildren(
  new Option('Remix a level…', ''),
  ...presets.map((p) => new Option(p.title, p.name)),
)
presetPicker.onchange = () => {
  $('courseMenu').hidePopover()
  const p = presets.find((c) => c.name === presetPicker.value)
  if (p)
    draft = structuredClone({ title: (p.title + ' remix').slice(0, 40), seed: p.seed, segments: p.segments })
  linked = null
  selected = 0
  presetPicker.value = ''
  changed()
}

fillPieces()
fillSets()
changed()
