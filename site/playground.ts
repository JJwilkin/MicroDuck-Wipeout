// Playground: build a course from obstacles, watch the duck try it in real physics, hand the
// course to a coding agent or a trainer. The physics runs in sim/web/playground-worker.js; this
// page only edits the CourseSpec and draws what the worker sends.
import { $, copy, manualPlay } from './shared'
import { appendFrame, createRenderer } from '../render/renderer'
import { completeCourse } from '../sim/web/scene.js'
import type { Replay, World, Frame, Segment } from '../render/types'
import world from '../worlds/pool-party/world.json'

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
}

const STORE = 'playground-course'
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

/** Reads a course someone pasted: a CourseSpec, or just `{ title, segments }`. Throws on anything else. */
function parse(text: string): Draft {
  const data = JSON.parse(text.trim().replace(/^```(json)?|```$/g, ''))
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
    seed: Number.isInteger(data.seed) ? data.seed : 1,
    segments,
  }
}

/** The CourseSpec the worker, the renderer and the trainer read. */
function spec() {
  const slug =
    draft.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'course'
  return {
    version: 1,
    kind: 'custom',
    deck: { top_z: 0.03, half_width: 0.22, runup: 0.35, runout: 0.3 },
    water_z: 0,
    ...completeCourse({
      name: 'playground-' + slug,
      title: draft.title,
      difficulty: 1,
      seed: draft.seed,
      segments: draft.segments.map((s) => ({
        size: 0,
        count: 0,
        rate: 0,
        ...s,
      })),
    }),
  }
}

// ---------- editor ----------
function fillPieces() {
  $('pieces').replaceChildren(
    ...Object.entries(PIECES).map(([type, piece]) => {
      const b = document.createElement('button')
      b.textContent = piece.label
      b.setAttribute('aria-label', 'Add ' + piece.label)
      b.title = piece.about
      b.style.setProperty('--seg', piece.color)
      b.onclick = () => {
        selected = Math.min(selected + 1, draft.segments.length)
        draft.segments.splice(selected, 0, {
          ...PIECES[type as Segment['type']].start,
        })
        changed()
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

function fillSegments() {
  const list = $('segments')
  list.replaceChildren(
    ...draft.segments.map((s, i) => {
      const piece = PIECES[s.type],
        li = document.createElement('li')
      li.style.setProperty('--seg', piece.color)
      li.setAttribute('aria-current', String(i === selected))
      li.onclick = () => {
        if (selected === i) return
        selected = i
        for (const [j, el] of [...list.children].entries()) el.setAttribute('aria-current', String(j === i))
      }
      const head = document.createElement('div')
      head.className = 'head'
      const name = document.createElement('span')
      name.textContent = `${i + 1}. ${piece.label}`
      const tools = (
        [
          ['↑', 'Move up', () => i > 0 && move(i, i - 1)],
          ['↓', 'Move down', () => i < draft.segments.length - 1 && move(i, i + 1)],
          ['⧉', 'Duplicate', () => draft.segments.splice(i + 1, 0, structuredClone(s))],
          ['✕', 'Remove', () => draft.segments.length > 1 && draft.segments.splice(i, 1)],
        ] as const
      ).map(([text, label, act]) => {
        const b = document.createElement('button')
        b.textContent = text
        b.title = label
        b.setAttribute('aria-label', `${label}: ${piece.label} ${i + 1}`)
        b.onclick = (e) => {
          e.stopPropagation()
          act()
          selected = Math.min(selected, draft.segments.length - 1)
          changed()
        }
        return b
      })
      head.append(name, ...tools)
      li.append(head)
      for (const field of piece.fields) {
        const label = document.createElement('label'),
          input = document.createElement('input'),
          out = document.createElement('output')
        Object.assign(input, {
          type: 'range',
          min: field.min,
          max: field.max,
          step: field.step,
        })
        input.value = String(value(s, field.key))
        out.textContent = input.value
        input.oninput = () => {
          set(s, field.key, +input.value)
          out.textContent = input.value
          changed(false)
        }
        label.append(field.label, input, out)
        li.append(label)
      }
      return li
    }),
  )
}
function move(from: number, to: number) {
  draft.segments.splice(to, 0, ...draft.segments.splice(from, 1))
  selected = to
}

let previewTimer = 0
/** Saves the draft and redraws. `rebuild` is false while a slider is dragged, to keep focus. */
function changed(rebuild = true) {
  if (rebuild) fillSegments()
  const course = spec()
  $('length').textContent =
    `${draft.segments.length} pieces, ${course.finish_x.toFixed(2)} m to the finish, ${course.time_limit_s} s limit.`
  $<HTMLInputElement>('title').value = draft.title
  $('trainCommand').textContent =
    `python starter/wipeout.py train --courses ${course.name}.course.json,island --name my-duck --hub <your-hf-user>/wipeout-training`
  try {
    localStorage.setItem(STORE, JSON.stringify(draft))
  } catch {}
  clearTimeout(previewTimer)
  previewTimer = window.setTimeout(() => {
    // Editing ends the run in progress and shows the new course.
    if (running) status.textContent = 'Course changed. Run it again.'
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
worker.onmessage = ({
  data,
}: {
  data: {
    ready?: boolean
    run?: Replay
    frame?: Frame
    result?: {
      outcome: string
      points: number
      progress: number
      finish_time_s: number | null
      stuck_on?: string
    }
    replay?: Replay
    error?: string
  }
}) => {
  if (data.error) {
    status.textContent = 'The course could not be simulated: ' + data.error
    running = false
  } else if (data.ready) status.textContent = 'Ready. Add obstacles, then race your duck.'
  else if (data.run) {
    queued = []
    live = data.run
    app.load([live])
    if (running) status.textContent = 'Running…'
  } else if (data.frame && running) queued.push(data.frame)
  else if (data.result && running) {
    running = false
    lastReplay = data.replay ?? null
    const r = data.result
    result.dataset.outcome = r.outcome
    result.textContent =
      r.outcome === 'finished'
        ? `Finished in ${r.finish_time_s?.toFixed(1)} s, ${Math.round(r.points)} points.`
        : `${{ splashed: 'Splashed', fell: 'Fell over', timed_out: 'Ran out of time' }[r.outcome] ?? r.outcome} ${Math.round(r.progress * 100)}% of the way` +
          (r.stuck_on
            ? `, on the ${PIECES[r.stuck_on as Segment['type']]?.label.toLowerCase() ?? r.stuck_on}.`
            : '.')
    status.textContent = 'Run over. Change the course or run again.'
  }
  $('stop').hidden = !running
  $('saveReplay').hidden = running || !lastReplay
  $('keys').hidden = !(running && pilot === 'drive')
}

let pilot: 'auto' | 'drive' = 'auto'
function run(kind: 'auto' | 'drive') {
  clearTimeout(previewTimer)
  pilot = kind
  running = true
  result.textContent = ''
  worker.postMessage({
    type: 'run',
    course: spec(),
    pilot: kind,
    speed: +$<HTMLSelectElement>('pace').value,
  })
  $('stop').hidden = false
  $('keys').hidden = kind !== 'drive'
  if (kind === 'drive') canvas.focus()
}
$('auto').onclick = () => run('auto')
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

// ---------- sharing, agents and training ----------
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
  return `You are designing an obstacle course for MicroDuck Wipeout, where a small walking robot duck (about 20 cm tall, walking 0.3 m/s, sprinting 0.5 m/s, hopping about 5 cm high) crosses a straight deck over water. Falling in the water or falling over ends the run.

A course is a JSON object: {"title": "...", "seed": 1, "segments": [...]}. Segments run in order from the start line to the finish. Each segment is {"type", "length", "size", "count", "rate"}, lengths in metres; leave out numbers a type does not use. The deck is 0.44 m wide. Types and sensible ranges:
${table}
Optional on any segment: "surface": {"friction": 0.05} makes it icy (deck is 1), and on flat, slope and slick segments "walls": 0.03 adds low side walls. Put a short flat segment (0.2 to 0.3 m) between hard obstacles so the duck can recover. Full format: https://github.com/JJwilkin/MicroDuck-Wipeout/blob/main/contracts/README.md

Here is my current course:
${JSON.stringify(draft)}

What I want: [describe the course or situation here]

Reply with only the new course as one JSON object, no explanation, so I can paste it into the playground. If you can write files, also save it as <short-name>.course.json.`
}
$('copyPrompt').onclick = () => copy($('copyPrompt'), prompt())
$('copyJson').onclick = () => copy($('copyJson'), JSON.stringify(draft, null, 1))
$('copyLink').onclick = () => copy($('copyLink'), link())
$('download').onclick = () => save(`${spec().name}.course.json`, spec())
$('copyTrain').onclick = () => copy($('copyTrain'), $('trainCommand').textContent ?? '')
$('load').onclick = () => {
  try {
    draft = parse($<HTMLTextAreaElement>('paste').value)
    selected = 0
    $('pasteStatus').textContent = `Loaded ${draft.segments.length} pieces.`
    changed()
  } catch (error) {
    $('pasteStatus').textContent = 'Could not read that course: ' + (error as Error).message
  }
}
$<HTMLInputElement>('title').oninput = (e) => {
  draft.title = (e.target as HTMLInputElement).value || 'My course'
  changed(false)
}

// Start from any course on the site, so a level can be remixed.
const presets: (Draft & { name: string })[] = await fetch(new URL('../sim/web/courses.json', import.meta.url))
  .then((r) => r.json())
  .then((all: (Draft & { name: string })[]) =>
    all.map(({ name, title, seed, segments }) => ({
      name,
      title: title ?? name,
      seed,
      segments,
    })),
  )
  .catch(() => [])
const select = $<HTMLSelectElement>('preset')
select.replaceChildren(
  new Option('Start from…', ''),
  new Option('Empty deck', 'empty'),
  ...presets.map((p) => new Option(p.title, p.name)),
)
select.onchange = () => {
  const p = presets.find((c) => c.name === select.value)
  draft = p
    ? structuredClone({
        title: p.title + ' remix',
        seed: p.seed,
        segments: p.segments,
      })
    : { title: 'My course', seed: 1, segments: [{ ...PIECES.flat.start }] }
  selected = 0
  select.value = ''
  changed()
}

fillPieces()
changed()
