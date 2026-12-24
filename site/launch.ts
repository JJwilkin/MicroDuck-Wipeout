// "Train on this": shows what a training run will use and cost, then starts it on the visitor's
// Hugging Face account. The hash may hold a course set (from the Playground), a duck to train on top
// of (from a duck's page), or both.
import { $ } from './shared'
import practice from '../sim/web/courses.json'
import {
  cpuHardware,
  datasetOf,
  explain,
  finishSignIn,
  framed,
  readBase,
  session,
  signIn,
  startTraining,
  type Base,
  type Course,
  type Hardware,
} from './hub'

const SET = 'launch-set',
  FORM = 'launch-form'
const status = $('status')
const start = $<HTMLButtonElement>('start')
const duck = $<HTMLInputElement>('duck')
const hardware = $<HTMLSelectElement>('hardware')
const minutes = $<HTMLSelectElement>('minutes')
const iterations = $<HTMLSelectElement>('iterations')
const from = $<HTMLInputElement>('from')
const fields = [duck, iterations, hardware, minutes, from]
type Plan = { name: string; courses: Course[] }
// The same eight courses and names as ISLAND in sim/python/duck_rl/training_run.py.
const ISLAND: Record<string, string> = {
  'drill-turntable-d1': 'Spin Pier',
  'drill-steps-d1': 'Coral Steps',
  'drill-sweeper-d3': 'The Sweeper',
  'drill-swing_ball-d2': 'Pendulum Point',
  'course-d1-s100': 'Spring Run',
  'drill-pusher-d3': 'Paddle Alley',
  'hill-gap': 'Hilltop Leap',
  'ice-slide': 'Glacier Slide',
}

/** The set in the hash. Anyone can write a link, so it is checked before it can name files in a job. */
function readSet(set: { name?: unknown; courses?: Course[] }): Plan {
  if (!set.courses)
    return {
      name: 'Pool Party Island',
      courses: Object.entries(ISLAND).map(([name, title]) => ({
        ...(practice as Course[]).find((c) => c.name === name)!,
        title,
      })),
    }
  const names = new Set<string>()
  if (!Array.isArray(set.courses) || !set.courses.length || set.courses.length > 60)
    throw Error('A set needs 1 to 60 courses.')
  for (const c of set.courses) {
    if (!/^[\w-]{1,80}$/.test(c?.name) || names.has(c.name))
      throw Error('A course has a missing or repeated name.')
    if (!Array.isArray(c.segments) || !(c.time_limit_s > 0)) throw Error(c.name + ' is not a course.')
    names.add(c.name)
  }
  return {
    name: String(set.name || 'My set').slice(0, 40),
    courses: set.courses,
  }
}

// Signing in leaves this page, so the set and the choices wait in the tab's storage.
if (location.hash.length > 1) {
  sessionStorage.setItem(SET, location.hash.slice(1))
  sessionStorage.removeItem(FORM)
  history.replaceState(null, '', location.pathname)
}
await finishSignIn().catch((error) => (status.textContent = explain(error)))

let prices: Hardware[] = []
const cost = () => prices.find((h) => h.name === hardware.value)!.unitCostUSD * +minutes.value
const dollars = (usd: number) => '$' + (Math.ceil(usd * 100 - 0.1) / 100).toFixed(2)

function fill() {
  const s = session()
  $('cost').textContent = dollars(cost())
  $('costNote').textContent =
    `${dollars(prices.find((h) => h.name === hardware.value)!.unitCostUSD * 60)} an hour. ` +
    'Hugging Face ends the job at the time limit.'
  start.textContent = framed
    ? 'Open in a new tab to sign in'
    : s
      ? `Start training as ${s.user} · up to ${dollars(cost())}`
      : 'Sign in with Hugging Face'
}

/** Reads the duck named in "Start from", and says what a remix keeps. Null means a new pilot. */
async function chooseBase(): Promise<Base | null> {
  const id = from.value.trim().replace(/^https:\/\/huggingface\.co\/|\/$/g, '')
  const note = $('fromNote')
  note.textContent = id ? 'Looking up ' + id + '…' : ''
  if (!id) return null
  try {
    const base = await readBase(id)
    const gear = base.gear.length ? ', its ' + base.gear.join(' and ') : ''
    note.textContent =
      `Your duck starts out about as good as ${base.name}. It keeps the same senses (${base.senses.join(', ')})` +
      `${gear} and motor skills. The original does not change.`
    if (duck.value === duck.defaultValue) duck.value = (base.name + ' Remix').slice(0, 40)
    return base
  } catch (error) {
    note.textContent = ''
    throw error
  }
}

async function press(set: Plan, browser?: string) {
  sessionStorage.setItem(FORM, JSON.stringify(fields.map((f) => f.value)))
  if (framed) {
    window.open(location.pathname + '#' + sessionStorage.getItem(SET), '_blank')
    return
  }
  const s = session()
  if (!s) return signIn()
  // The job saves its results with this sign-in, so it must not outlive it.
  if (s.expires < Date.now() + (+minutes.value + 15) * 60_000) {
    status.textContent = 'Your sign-in would expire before this run ends. Signing in again…'
    return signIn()
  }
  const base = await chooseBase()
  status.textContent = 'Starting your run…'
  const id = await startTraining(s, {
    name: duck.value.trim(),
    set: set.name,
    courses: set.courses,
    iterations: +iterations.value,
    flavor: hardware.value,
    minutes: +minutes.value,
    base,
    browser,
  })
  location.href = 'training.html?' + new URLSearchParams({ hub: datasetOf(s.user), run: id })
}

try {
  const link = JSON.parse(decodeURIComponent(sessionStorage.getItem(SET) ?? '{}')) ?? {}
  const set = readSet(link)
  $('coursesNote').hidden = !!link.courses
  $('setName').textContent = set.name
  $('courses').replaceChildren(
    ...set.courses.map((c) => {
      const item = document.createElement('li')
      const detail = document.createElement('small')
      const obstacles = c.segments.map((p) => p.type).filter((t) => t !== 'flat')
      detail.textContent = obstacles.join(', ').replaceAll('_', ' ') || 'flat deck'
      item.append(c.title ?? c.name, detail)
      return item
    }),
  )
  prices = await cpuHardware()
  hardware.replaceChildren(
    ...prices.map(
      (h) => new Option(`${h.prettyName} · ${h.cpu} · ${dollars(h.unitCostUSD * 60)}/hour`, h.name),
    ),
  )
  hardware.value = 'cpu-upgrade'
  const choices: string[] = JSON.parse(sessionStorage.getItem(FORM) ?? '[]')
  choices.forEach((value, i) => (fields[i].value = value))
  if (!hardware.value) hardware.selectedIndex = 0
  $('plan').hidden = false
  fill()
  hardware.onchange = minutes.onchange = fill
  if (!choices.length && typeof link.duck === 'string') from.value = link.duck
  from.onchange = () => {
    status.textContent = ''
    chooseBase().catch((error) => (status.textContent = explain(error)))
  }
  if (from.value) from.dispatchEvent(new Event('change'))
  void fetch('https://huggingface.co/api/models?filter=microduck-wipeout&limit=50')
    .then((r) => r.json())
    .then((ducks: { id: string }[]) => $('ducks').replaceChildren(...ducks.map((d) => new Option('', d.id))))
    .catch(() => {}) // only suggestions
  $<HTMLFormElement>('plan').onsubmit = async (e) => {
    e.preventDefault()
    start.disabled = true
    try {
      await press(set, typeof link.browser === 'string' ? link.browser.slice(0, 40) : undefined)
    } catch (error) {
      status.textContent = explain(error)
      fill()
    }
    start.disabled = false
  }
} catch (error) {
  status.textContent = explain(error)
}
