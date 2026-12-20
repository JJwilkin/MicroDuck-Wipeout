import { skillSlots, readSkill, motors } from '../../sim/web/skills.js'
import { communitySkills, openBuilder, takeBuild } from './builder'
import { levelWeights } from '../../render/island/level-pilot.js'
import {
  followLive,
  liveDuck,
  liveEvents,
  localRaces,
  runtimeUrl,
  trail,
  type LiveDuck,
} from '../../render/island/island'
import { $ } from '../shared'
import { badges, element, loadSeason, profile, type Capabilities, type Duck } from '../season'
import { latestSeason, standings } from './rankings'
import { rememberDuck, savedDucks } from '../arena'
import yellow from '../../render/design/pilot-0.webp'
import blue from '../../render/design/pilot-1.webp'
import purple from '../../render/design/pilot-2.webp'
import course from '../../starter/examples/course-pilot/manifest.json'
import walker from '../../starter/examples/blind-walker/manifest.json'
import courseFile from '../../starter/examples/course-pilot/duck.onnx?url&no-inline'
import walkerFile from '../../starter/examples/blind-walker/duck.onnx?url&no-inline'

const dialog = $<HTMLDialogElement>('picker')
const swap = $<HTMLButtonElement>('swapDuck')
const status = $('pickStatus')
const list = $('duckList')
const tabs = document.querySelectorAll<HTMLButtonElement>('#duckTabs button')
const files = $<HTMLInputElement>('modelFiles')
const portrait = (color: string) => (color === 'blue' ? blue : color === 'purple' ? purple : yellow)
const straight: LiveDuck = {
  kind: 'straight',
  name: 'Straight Line',
  color: 'purple',
}
const dodger: LiveDuck = { kind: 'dodger', name: 'Dodger v2', color: 'blue' }
const house = (id: string) =>
  id === 'house/dodger-v2' ? dodger : id === 'house/straight-line' ? straight : null
// Match the picker portrait to the lane, including the three leading community pilots.
const raceColor = (duck: Duck) =>
  house(duck.id)?.color ?? ['purple', 'blue', 'yellow'][((duck.rank ?? 1) - 1) % 3]
export const duckPortrait = (duck: Duck) => portrait(raceColor(duck))
const local: LiveDuck[] = []
let pending: AbortController | undefined
let trying: { model: LiveDuck; file: boolean } | undefined
let version = 0
export function openPicker(page = 'top') {
  dialog.showModal()
  show(page)
}

function badge(name: string) {
  $('activeDuck').textContent = name
  swap.querySelector('img')!.src = portrait(liveDuck.color)
  swap.setAttribute('aria-label', 'Switch pilot ' + name)
}
badge('Starting…')
swap.disabled = false
swap.onclick = () => openPicker()
dialog.onclose = () => {
  trying = undefined
  pending?.abort()
  version++
}
dialog.onclick = (e) => {
  if (e.target === dialog && !dialog.matches(':hover')) dialog.close()
}
for (const button of tabs) button.onclick = () => show(button.dataset.list!)

liveEvents.addEventListener('motor', (event) => {
  const slot = (event as CustomEvent).detail as keyof typeof motors | 'joints' | ''
  $('motorNow').textContent = !slot
    ? ''
    : slot === 'joints'
      ? 'Direct joints'
      : 'Motor · ' + (liveDuck.motors?.[slot]?.name ?? motors[slot].stock)
})
liveEvents.addEventListener('loading', () => {
  $('motorNow').textContent = ''
  badge('Starting…')
})
liveEvents.addEventListener('ready', () => {
  badge(liveDuck.name)
  if (trying?.model === liveDuck) {
    takeBuild(liveDuck)
    if (liveDuck.repo) rememberDuck(liveDuck.repo)
    if (trying.file) {
      local.unshift(liveDuck)
      local.length = Math.min(local.length, 4)
    }
    trying = undefined
    status.textContent = ''
    dialog.close()
    followLive()
  }
})
liveEvents.addEventListener('failed', (e) => {
  trying = undefined
  if (!dialog.open && liveDuck !== trail) openPicker()
  status.textContent =
    'Could not start ' + liveDuck.name + '. Tap a pilot to retry. ' + (e as CustomEvent).detail
  badge('Recorded demo')
})
const recent = $('recent')
const results = new Map<string, HTMLElement>()
liveEvents.addEventListener('outcome', (e) => {
  const { course, event } = (e as CustomEvent).detail
  if (!recent.childElementCount) recent.textContent = ''
  const key = JSON.stringify([course, liveDuck.repo ?? liveDuck.name])
  const row = results.get(key) ?? element('div')
  results.delete(key)
  results.set(key, row)
  row.replaceChildren(
    element('span', liveDuck.name + ' · ' + course),
    element('b', event.type + ' · ' + event.t.toFixed(2) + ' s'),
  )
  recent.prepend(row)
  if (results.size > 48) {
    results.delete(results.keys().next().value!)
    recent.lastElementChild!.remove()
  }
})

// Share the runtime across pilots and worlds. Download before replacing the running
// worker so a slow connection cannot use up the simulation's startup timeout.
let runtime: Blob | undefined
async function loadRuntime(signal: AbortSignal, name: string) {
  if (runtime) return runtime
  status.textContent = 'Preparing ' + name + '…'
  try {
    const bytes = await download(runtimeUrl, signal, 16 * 1024 * 1024, (size) => {
      if (!signal.aborted) status.textContent = 'Preparing ' + name + ' · ' + (size / 1e6).toFixed(1) + ' MB'
    })
    const raw = new Blob([bytes])
    // Development and hosts that decode gzip automatically return plain WASM.
    const binary =
      new Uint8Array(bytes)[0] === 0x1f
        ? await new Response(raw.stream().pipeThrough(new DecompressionStream('gzip'))).blob()
        : raw
    if ((await binary.slice(0, 4).text()) !== '\0asm') throw Error()
    runtime = binary
    return runtime
  } catch {
    throw Error('Could not load the pilot engine. Tap a pilot to retry.')
  }
}

async function pick(load: (signal: AbortSignal) => Promise<LiveDuck> | LiveDuck, file = false) {
  trying = undefined
  pending?.abort()
  const request = (pending = new AbortController())
  status.textContent = 'Loading pilot…'
  try {
    const model = await load(request.signal)
    if (request.signal.aborted) return
    if (model.kind === 'network') {
      model.level = await levelWeights(model.manifest, model.weights)
      if (request.signal.aborted) return
      if (!model.level) model.runtime = await loadRuntime(request.signal, model.name)
      if (request.signal.aborted) return
    }
    trying = { model, file }
    status.textContent = 'Starting ' + model.name + '…'
    localRaces(model)
  } catch (error) {
    if (request.signal.aborted) return
    status.textContent =
      error instanceof SyntaxError ? 'Could not read the model manifest.' : (error as Error).message
  }
}

function modelInfo(
  manifest: { name?: string; wipeout?: { senses?: string[]; file?: string } },
  fallback = 'Local duck',
) {
  if (!Array.isArray(manifest?.wipeout?.senses)) throw Error('Choose a Wipeout manifest.')
  if (manifest.wipeout.senses.includes('camera'))
    throw Error('Camera ducks need the race server. Watch their races from Top pilots.')
  const file = manifest.wipeout.file ?? 'duck.onnx'
  if (typeof file !== 'string' || !/^[\w.-]+\.onnx$/i.test(file))
    throw Error('Choose a duck with one ONNX file at the top of its repo.')
  return { file, name: (typeof manifest.name === 'string' && manifest.name.trim().slice(0, 60)) || fallback }
}

async function download(
  url: string,
  signal: AbortSignal,
  max = 25 * 1024 * 1024,
  progress?: (size: number) => void,
) {
  const r = await fetch(url, { signal, credentials: 'omit' })
  if (!r.ok || !r.body) throw Error('Cannot read this public model. Check the repo ID and duck files.')
  const reader = r.body.getReader(),
    parts: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > max) {
      await reader.cancel()
      throw Error('File exceeds the ' + max + ' byte limit.')
    }
    parts.push(value)
    progress?.(size)
  }
  return new Blob(parts).arrayBuffer()
}
async function modelRoot(id: string, signal: AbortSignal, commit?: string) {
  if (!/^[\w-]+\/[\w-][\w.-]*$/.test(id)) throw Error('Enter a public model as owner/duck-name.')
  const json = async (url: string) =>
    JSON.parse(new TextDecoder().decode(await download(url, signal, 512 * 1024)))
  // A leaderboard entry refers to the version that raced, even after the next push.
  if (commit && !/^[a-f0-9]{7}$/.test(commit)) throw Error('Unknown model version.')
  const revision = commit ? '/revision/' + commit : ''
  const { sha } = await json('https://huggingface.co/api/models/' + id + revision)
  if (typeof sha !== 'string' || !/^[a-f0-9]{40}$/.test(sha))
    throw Error('Could not resolve the model version.')
  if (commit && sha.slice(0, 7) !== commit) throw Error('Could not verify the ranked model version.')
  return 'https://huggingface.co/' + id + '/resolve/' + sha + '/'
}
async function motorFile(url: string, signal: AbortSignal) {
  if (!url.startsWith('/skills/')) {
    const [id, spec] = url.split('@')
    const [commit, slot] = spec.split('/')
    if (!/^[a-f0-9]{7}$/.test(commit) || !Object.hasOwn(motors, slot)) throw Error('Unknown skill source.')
    url = (await modelRoot(id, signal, commit)) + slot + '.skill.json'
  }
  return JSON.parse(new TextDecoder().decode(await download(url, signal, 1500000)))
}
function fromHub(id: string, entry?: Duck) {
  pick(async (signal) => {
    const root = await modelRoot(id, signal, entry?.commit)
    const manifest = JSON.parse(
      new TextDecoder().decode(await download(root + 'manifest.json', signal, 512 * 1024)),
    )
    const { file, name } = modelInfo(manifest, id)
    const motors: NonNullable<LiveDuck['motors']> = {}
    const [weights] = await Promise.all([
      download(root + file, signal),
      ...skillSlots(manifest.wipeout).map(async (slot) => {
        const data = await download(root + slot + '.skill.json', signal, 1500000)
        motors[slot] = readSkill(JSON.parse(new TextDecoder().decode(data)), slot)
      }),
    ])
    return {
      kind: 'network',
      repo: id,
      motors,
      name: entry?.name || name,
      color: entry ? raceColor(entry) : 'purple',
      manifest,
      weights,
    }
  })
}
$('tryModel').onsubmit = (e) => {
  e.preventDefault()
  fromHub(
    $<HTMLInputElement>('modelRepo')
      .value.trim()
      .replace(/^https:\/\/huggingface\.co\//, '')
      .replace(/\/$/, ''),
  )
}
$('pickFiles').onclick = () => files.click()
files.onchange = () => {
  const chosen = Array.from(files.files ?? [])
  files.value = ''
  if (!chosen.length) return
  pick(async () => {
    const card = chosen.find((f) => f.name === 'manifest.json')
    if (!card || chosen.length > 6 || card.size > 512 * 1024)
      throw Error('Select manifest.json and the ONNX file together.')
    const manifest = JSON.parse(await card.text())
    const { file, name } = modelInfo(manifest)
    const motors: NonNullable<LiveDuck['motors']> = {}
    for (const slot of skillSlots(manifest.wipeout)) {
      const source = chosen.find((f) => f.name === slot + '.skill.json')
      if (!source || source.size > 1500000) throw Error('Choose ' + slot + '.skill.json with the pilot.')
      motors[slot] = readSkill(JSON.parse(await source.text()), slot)
    }
    if (chosen.length !== 2 + Object.keys(motors).length)
      throw Error('Choose only the files listed by this duck.')
    const model = chosen.find((f) => f.name === file)
    if (!model || model.size > 25 * 1024 * 1024) throw Error('Choose ' + file + ' (up to 25 MB).')
    return {
      kind: 'network',
      name,
      motors,
      color: 'blue',
      manifest,
      weights: await model.arrayBuffer(),
    }
  }, true)
}

function row(name: string, note: string, color: string, action?: () => void, entry?: Duck, current = false) {
  const line = element('div', '', 'duckChoice')
  const button = element('button')
  const pic = element('img')
  pic.src = portrait(color)
  pic.alt = ''
  const info = element('span')
  info.append(element('strong', name), element('small', note))
  if (entry && !$('myDuck').hidden) info.append(badges(entry))
  button.append(pic, info)
  if (action) {
    button.onclick = action
    if (current) button.setAttribute('aria-current', 'true')
    button.append(element('b', current ? '✓' : '▶'))
    button.setAttribute('aria-label', 'Race ' + name)
  } else button.disabled = true
  line.append(button)
  if (entry) {
    const link = element('a', 'Races ↗')
    link.href =
      '../' +
      profile(entry.id) +
      (new URLSearchParams(location.search).has('arena')
        ? '&arena=' + encodeURIComponent(new URLSearchParams(location.search).get('arena')!)
        : '')
    line.append(link)
  }
  list.append(line)
  return info
}
export function liveChoice(duck: Duck, sample: boolean) {
  const pilot = house(duck.id)
  if (duck.senses.includes('camera')) return
  if (pilot) return () => pick(() => pilot)
  if (sample || duck.house) return
  return () => fromHub(duck.id, duck)
}

async function show(page: string) {
  dialog.scrollTop = 0
  $('pickerTitle').textContent = page === 'skills' ? 'Build your duck' : 'Choose a pilot'
  $('pickerHint').hidden = page !== 'skills'
  trying = undefined
  const request = ++version
  pending?.abort()
  for (const button of tabs) button.setAttribute('aria-pressed', String(button.dataset.list === page))
  $('motorBuilder').hidden = page !== 'skills'
  $('myDuck').hidden = page !== 'mine'
  list.replaceChildren()
  status.textContent = ''
  if (page === 'skills') {
    openBuilder((model) => pick(() => model), motorFile)
    void communitySkills()
  } else if (page === 'pilots') {
    for (const [pilot, note] of [
      [trail, 'Varies its running speed each heat'],
      [dodger, 'Times obstacles and changes lanes'],
      [straight, 'Walks down the center'],
    ] as const)
      row(pilot.name, note, pilot.color, () => pick(() => pilot), undefined, liveDuck === pilot)
    for (const [manifest, url, color] of [
      [course, courseFile, 'blue'],
      [walker, walkerFile, 'yellow'],
    ] as const)
      row(
        manifest.name,
        'ONNX',
        color,
        () =>
          pick(async (signal) => ({
            kind: 'network',
            name: manifest.name,
            color,
            manifest,
            weights: await download(url, signal),
          })),
        undefined,
        liveDuck.manifest === manifest,
      ).append(badges(manifest.wipeout))
  } else if (page === 'mine') {
    // These models already passed the island worker's manifest checks.
    for (const model of local) {
      const info = row(
        model.name,
        'Local · this tab',
        model.color,
        () => pick(() => model),
        undefined,
        model === liveDuck,
      )
      info.append(
        badges({
          ...(model.manifest as { wipeout: Capabilities }).wipeout,
          skills: Object.fromEntries(
            Object.entries(model.motors ?? {}).map(([key, pack]) => [key, pack.name]),
          ),
        }),
      )
    }
    const ids = savedDucks()
    const season = ids.length ? await loadSeason().catch(() => null) : null
    if (request !== version) return
    for (const id of ids) {
      const duck = season?._note ? undefined : season?.ducks.find((d) => d.id === id && d.status === 'scored')
      row(
        duck?.name ?? id,
        duck ? id + ' · Stats from ' + duck.commit + ' · Try latest' : 'Hugging Face · latest version',
        'purple',
        duck?.senses.includes('camera') ? undefined : () => fromHub(id),
        duck,
        id === liveDuck.repo,
      )
    }
  } else {
    status.textContent = 'Loading standings…'
    const season = latestSeason ?? (await loadSeason(true).catch(() => null))
    if (request !== version) return
    const { ducks, rankings, rank } = standings(season)
    const ranked = ducks.filter((d) => Number.isFinite(rank(d))).slice(0, 10)
    status.textContent = !ranked.length
      ? 'No standings available. Try House or My ducks.'
      : season?._note
        ? 'Sample standings · Only house pilots run live.'
        : 'Choose a pilot to race on ' + $('name').textContent + '.'
    for (const d of ranked) {
      const action = liveChoice(d, !!season?._note)
      const record = rankings.get(d.id)
      const score = record ? record.score.toFixed(2) + ' / 100' : d.points + ' pts'
      row(
        '#' + rank(d) + '  ' + d.name,
        score + ' · ' + (d.house ? 'House' : '@' + d.author) + (action ? '' : ' · Replay only'),
        raceColor(d),
        action,
        d,
        liveDuck === house(d.id) || liveDuck.repo === d.id,
      )
    }
  }
}
