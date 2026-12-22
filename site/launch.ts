// "Train on this": shows what a training run will use and cost, then starts it on the visitor's
// Hugging Face account. The Playground opens it with the course set in the URL's hash.
import { $ } from './shared'
import {
  cpuHardware,
  datasetOf,
  explain,
  finishSignIn,
  framed,
  session,
  signIn,
  startTraining,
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
const fields = [duck, iterations, hardware, minutes]

/** The set in the hash. Anyone can write a link, so it is checked before it can name files in a job. */
function readSet(value: string): { name: string; courses: Course[] } {
  const set = JSON.parse(value)
  const names = new Set<string>()
  if (!Array.isArray(set?.courses) || !set.courses.length || set.courses.length > 60)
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

async function press(set: { name: string; courses: Course[] }) {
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
  status.textContent = 'Starting your run…'
  const id = await startTraining(s, {
    name: duck.value.trim(),
    set: set.name,
    courses: set.courses,
    iterations: +iterations.value,
    flavor: hardware.value,
    minutes: +minutes.value,
  })
  location.href = 'training.html?' + new URLSearchParams({ hub: datasetOf(s.user), run: id })
}

try {
  const saved = sessionStorage.getItem(SET)
  if (!saved)
    throw Error('No courses yet. Save some to a set in the Playground, then press “Train on this set”.')
  const set = readSet(decodeURIComponent(saved))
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
  $<HTMLFormElement>('plan').onsubmit = async (e) => {
    e.preventDefault()
    start.disabled = true
    try {
      await press(set)
    } catch (error) {
      status.textContent = explain(error)
      fill()
    }
    start.disabled = false
  }
} catch (error) {
  status.textContent = explain(error)
}
