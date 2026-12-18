import prompt from '../starter/PROMPT.md?raw'
import gold from '../render/design/pilot-0.webp'
import silver from '../render/design/pilot-1.webp'
import bronze from '../render/design/pilot-2.webp'
// Watch page: plays recorded replays with Astra's renderer, lists the autopilot leaderboard,
// the highlight reel and the visitor's own runs from the Play page.
import { createRenderer, cameras, type Camera } from '../render/renderer'
import { soundtrack } from '../render/sound'
import type { Replay, World } from '../render/types'
import world from '../worlds/pool-party/world.json'
import { ARENA, ducksTab } from './ducks'

type Run = { course: string; title?: string; outcome: string; points: number; time_s: number; replay: string }
type Build = {
  id: string
  name: string
  about: string
  points: number
  finished: number
  splashed: number
  fell: number
  runs: Run[]
}
type Board = {
  cup: { name: string; about: string; courses: string[] }
  builds: Build[]
  highlights: { title: string; replay: string }[]
}
type HumanBest = {
  course: string
  title?: string
  outcome: string
  points: number
  time_s: number
  at: string
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const training = $<HTMLDialogElement>('training')
$('prompt').textContent = prompt
$('train').onclick = () => training.showModal()
if (location.hash === '#train') training.showModal()
$('upload').onclick = () => $<HTMLInputElement>('file').click()
async function copy(button: HTMLElement, value: string) {
  const label = button.textContent
  try {
    await navigator.clipboard.writeText(value)
    button.textContent = 'Copied'
  } catch {
    window.prompt('Copy this text', value)
  }
  setTimeout(() => (button.textContent = label), 1700)
}
$('copyPrompt').onclick = () => copy($('copyPrompt'), prompt)
function drive(course: string) {
  return 'play/?course=' + encodeURIComponent(course)
}
const canvas = document.querySelector('canvas')!
const params = new URLSearchParams(location.search)
const app = await createRenderer(canvas, { world: world as World, forceWebGL: params.has('gl') })
const audio = soundtrack(world as World)
const board: Board = await fetch('data/leaderboard.json')
  .then((r) => r.json())
  .catch(() => {
    $('now').textContent = 'The Cup is unavailable'
    $('notice').textContent =
      'Reload the page to try again. You can still visit the live island or play a course.'
    return { cup: { name: 'Pool Party Cup', about: '', courses: [] }, builds: [], highlights: [] }
  })

const modes = ['auto', ...cameras.filter((c) => c !== 'auto' && c !== 'photo')] as Camera[]
const choices = modes.map((name, i) => {
  const b = document.createElement('button')
  b.textContent = name
  b.title = i + 1 + ' · ' + name
  b.setAttribute('aria-keyshortcuts', String(i + 1))
  b.onclick = () => {
    app.setCamera(name)
    choices.forEach((other) => other.setAttribute('aria-pressed', String(b === other)))
  }
  $('camera').append(b)
  return b
})
choices[0].click()
$<HTMLSelectElement>('speed').onchange = (e) => app.setSpeed(+(e.target as HTMLSelectElement).value)

let reelIndex: number | null = null
let current = ''

function describe(replay: Replay, title?: string) {
  const course = replay.course as Replay['course'] & { title?: string }
  const who = replay.ducks[0].label ?? replay.ducks[0].id
  $('now').textContent = course.title ?? course.name
  const obstacles = course.segments.filter((s) => s.type !== 'flat').map((s) => s.type.replaceAll('_', ' '))
  $('obstacles').textContent = obstacles.join(' · ') || 'Flat sprint'
  const link = $<HTMLAnchorElement>('try')
  const playable =
    board.cup.courses.includes(course.name) ||
    course.name.startsWith('drill-') ||
    course.name.startsWith('gauntlet-') ||
    course.name.startsWith('course-')
  link.href = playable ? drive(course.name) : 'play/'
  link.textContent = playable ? 'Play course' : 'Play a course'
  $('markers').replaceChildren()
  $('events').replaceChildren()
  const description = document.createElement('span')
  description.textContent = title ?? who
  $('events').append(description)
  const groups = new Map<string, number[]>()
  for (const event of replay.events) {
    if (
      !['jump', 'hit', 'fall', 'splash', 'finish'].includes(event.type) ||
      replay.ducks[event.duck ?? 0]?.ghost
    )
      continue
    const mark = document.createElement('i')
    mark.className = event.type
    mark.style.left = (100 * event.t) / app.duration + '%'
    $('markers').append(mark)
    if (!groups.has(event.type)) groups.set(event.type, [])
    groups.get(event.type)!.push(event.t)
  }
  for (const [type, times] of groups) {
    const button = document.createElement('button')
    button.className = type
    button.textContent = type
    button.title = 'Jump to ' + type + ' · ' + times.join(', ') + ' s'
    button.onclick = () => {
      reelIndex = null
      const t = times.find((t) => t > app.time + 0.1) ?? times[0]
      app.pause()
      app.seek(t)
    }
    $('events').append(button)
  }
}
let request = 0
async function show(replay: Replay, opts: { title?: string; link?: string } = {}) {
  const id = ++request
  endedAt = 0
  app.pause()
  app.load([replay])
  await audio.load(replay)
  if (id !== request) return
  $<HTMLInputElement>('seek').max = String(app.duration)
  app.seek(0)
  app.play()
  describe(replay, opts.title)
  current = opts.link ?? ''
  $('share').hidden = !current
  for (const el of document.querySelectorAll('.playing')) el.classList.remove('playing')
  if (current) document.querySelector(`[data-replay="${current}"]`)?.classList.add('playing')
}

async function open(path: string, title?: string) {
  const id = ++request
  $('notice').textContent = ''
  try {
    const replay: Replay = await fetch(path).then((r) => r.json())
    if (id === request) await show(replay, { title, link: path })
  } catch {
    if (id === request) {
      reelIndex = null
      $('notice').textContent = 'Unable to load that run. Pick another from the leaderboard.'
    }
  }
}

// ---------- leaderboard ----------
function renderBoard() {
  const root = $('tab-board')
  const heading = document.createElement('h2')
  heading.textContent = board.cup.name
  const info = document.createElement('p')
  info.className = 'note'
  info.textContent = board.cup.courses.length + ' courses · Ranked by average points'
  root.append(heading, info)
  $('leader').textContent = board.builds[0]?.name ?? 'the leader'
  const list = document.createElement('div')
  list.className = 'breakdown'
  const buttons = board.builds.map((build, i) => {
    const button = document.createElement('button')
    button.className = 'build'
    button.innerHTML =
      '<b></b><img alt=""><span><strong></strong><small></small></span><span class="points"><strong></strong><small></small></span>'
    button.querySelector('b')!.textContent = String(i + 1)
    button.querySelector('img')!.src = [gold, silver, bronze][i] ?? gold
    button.querySelector('strong')!.textContent = build.name
    const about = button.querySelector('small')!
    about.textContent = build.about.replace(/^Stock duck\. /, '').split(/[;]/)[0]
    button.title = build.about
    button.querySelector('.points strong')!.textContent = build.points + ' pts'
    button.querySelector('.points small')!.textContent =
      build.finished + '/' + build.runs.length + ' finished'
    button.onclick = () => {
      buttons.forEach((el) => el.setAttribute('aria-pressed', String(el === button)))
      const title = document.createElement('h3')
      title.textContent = build.name + ' · Course results'
      list.replaceChildren(title)
      for (const run of build.runs) {
        const name = run.title ?? run.course
        const row = document.createElement('div')
        row.className = 'run'
        const watch = document.createElement('button')
        watch.dataset.replay = run.replay
        watch.classList.toggle('playing', current === run.replay)
        watch.innerHTML = '<strong></strong><span></span><b></b>'
        watch.querySelector('strong')!.textContent = '▶ ' + name
        const status = watch.querySelector('span')!
        status.textContent =
          run.outcome === 'finished' ? '✓ ' + run.time_s + ' s' : run.outcome.replaceAll('_', ' ')
        status.className = run.outcome
        watch.querySelector('b')!.textContent = run.points + ' pts'
        watch.onclick = () => {
          reelIndex = null
          open(run.replay, build.name)
        }
        const play = document.createElement('a')
        play.href = drive(run.course)
        play.textContent = 'Play'
        play.setAttribute('aria-label', 'Play ' + name)
        row.append(watch, play)
        list.append(row)
      }
    }
    root.append(button)
    return button
  })
  root.append(list)
  buttons[0]?.click()
}

// ---------- highlight reel ----------
function renderReel() {
  const root = $('tab-reel')
  const list = document.createElement('div')
  list.className = 'reel'
  board.highlights.forEach((h, i) => {
    const b = document.createElement('button')
    b.textContent = '▶ ' + h.title
    b.dataset.replay = h.replay
    b.onclick = () => playReel(i)
    list.append(b)
  })
  const p = document.createElement('p')
  p.className = 'note'
  p.textContent = 'The reel plays on its own until you pick something.'
  root.append(list, p)
}
function playReel(i: number) {
  reelIndex = i % board.highlights.length
  const h = board.highlights[reelIndex]
  open(h.replay, h.title)
}

// ---------- your runs (from the Play page, kept in this browser) ----------
function renderYou() {
  const root = $('tab-you')
  root.innerHTML = ''
  let bests: Record<string, HumanBest> = {}
  try {
    bests = JSON.parse(localStorage.getItem('wipeout-human-bests') ?? '{}')
  } catch {}
  let last: string | null = null
  try {
    last = localStorage.getItem('wipeout-last-replay')
  } catch {}
  const h = document.createElement('h2')
  h.textContent = 'Your best runs'
  root.append(h)
  const rows = Object.values(bests).sort((a, b) => a.course.localeCompare(b.course))
  if (!rows.length) {
    const p = document.createElement('p')
    p.className = 'note'
    p.innerHTML = 'No runs yet. Drive a course and your best on each one shows up here.'
    root.append(p)
  } else {
    const table = document.createElement('table')
    table.innerHTML =
      '<thead><tr><th>Course</th><th class="num">Points</th><th class="num">Result</th></tr></thead>'
    const body = document.createElement('tbody')
    for (const r of rows) {
      const tr = document.createElement('tr')
      for (const [t, c] of [
        [r.title ?? r.course, ''],
        [r.points.toFixed(0), 'num'],
        [r.outcome === 'finished' ? r.time_s.toFixed(1) + ' s' : r.outcome, 'num outcome-' + r.outcome],
      ]) {
        const td = document.createElement('td')
        td.textContent = t
        td.className = c
        tr.append(td)
      }
      body.append(tr)
    }
    table.append(body)
    root.append(table)
  }
  if (last) {
    const b = document.createElement('button')
    b.textContent = '▶ Watch your last run'
    b.style.marginTop = '12px'
    b.onclick = () => {
      reelIndex = null
      show(JSON.parse(last), { title: 'Your last run' })
    }
    root.append(b)
  }
  const p = document.createElement('p')
  p.className = 'note'
  p.textContent =
    'Your runs stay in this browser for now. To share one, use "Download last replay" after a run; anyone can open the file here. A shared human leaderboard comes with sign-in.'
  const cta = document.createElement('a')
  cta.className = 'button'
  cta.href = 'play/'
  cta.textContent = 'Drive a duck'
  root.append(p, cta)
}

// ---------- tabs, controls ----------
for (const tab of document.querySelectorAll<HTMLButtonElement>('[role=tab]'))
  tab.onclick = () => {
    for (const t of document.querySelectorAll<HTMLButtonElement>('[role=tab]')) {
      t.setAttribute('aria-selected', String(t === tab))
      $('tab-' + t.dataset.tab).hidden = t !== tab
    }
    if (tab.dataset.tab === 'you') renderYou()
    if (tab.dataset.tab === 'ducks' && !ducksOpened) ducks.refresh()
    ducksOpened = tab.dataset.tab === 'ducks'
  }
const ducksTabButton = document.querySelector<HTMLButtonElement>('[data-tab=ducks]')!
let ducksOpened = false
const ducks = ducksTab(
  $('tab-ducks'),
  (url, title) => {
    reelIndex = null
    open(url, title)
  },
  () => {
    ducksOpened = true
    if (ducksTabButton.getAttribute('aria-selected') !== 'true') {
      ducksTabButton.click()
    }
  },
)

const play = $<HTMLButtonElement>('play'),
  seek = $<HTMLInputElement>('seek')
play.onclick = () => {
  reelIndex = null
  if (app.playing) app.pause()
  else {
    if (app.time >= app.duration) app.seek(0)
    app.play()
  }
}
seek.oninput = () => {
  reelIndex = null
  app.seek(+seek.value)
}
document.onkeydown = (e) => {
  if (
    training.open ||
    e.metaKey ||
    e.altKey ||
    e.ctrlKey ||
    e.target instanceof HTMLSelectElement ||
    e.target instanceof HTMLInputElement
  )
    return
  if (choices[Number(e.key) - 1]) choices[Number(e.key) - 1].click()
  if (e.key === ' ' && e.target instanceof HTMLButtonElement) return
  if (e.key === ' ') {
    e.preventDefault()
    play.click()
  }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault()
    reelIndex = null
    app.seek(app.time + (e.key === 'ArrowRight' ? 1 : -1))
  }
}
let muted = true
$('sound').onclick = async () => {
  await audio.enable()
  muted = !muted
  audio.volume(muted ? 0 : 0.6)
  $('sound').textContent = muted ? 'Sound off' : 'Sound on'
  $('sound').setAttribute('aria-pressed', String(!muted))
}
$('share').onclick = async () => {
  const url = new URL(location.href)
  url.hash = ''
  const arena = current.startsWith(ARENA.href) && current.slice(ARENA.href.length).match(/^api\/replay\/([\w.-]+\/[\w.-]+)\/(\d+)$/)
  url.search = arena ? '?duck=' + arena[1] + '&n=' + arena[2] : '?run=' + encodeURIComponent(current)
  await copy($('share'), url.toString())
}
$<HTMLInputElement>('file').onchange = async (e) => {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  reelIndex = null
  try {
    await show(JSON.parse(await file.text()), { title: file.name })
  } catch {
    $('now').textContent = 'That file is not a replay this page can read.'
  }
}

let endedAt = 0
function tick() {
  audio.sync(app.time, app.playing, app.playbackRate)
  play.textContent = app.playing ? 'Pause' : app.time >= app.duration ? 'Replay' : 'Play'
  seek.value = String(app.time)
  $('time').textContent = app.time.toFixed(2) + ' s'
  if (reelIndex !== null && !app.playing && app.time >= app.duration) {
    endedAt ||= performance.now()
    if (performance.now() - endedAt > 2500) {
      endedAt = 0
      playReel(reelIndex + 1)
    }
  }
  requestAnimationFrame(tick)
}

renderBoard()
renderReel()
app.benchmark().then((tier) => app.setQuality(tier))
const run = params.get('run')
const mine = params.has('mine') && localStorage.getItem('wipeout-last-replay')
if (mine) {
  document.querySelector<HTMLButtonElement>('[data-tab=you]')!.click()
  await show(JSON.parse(mine), { title: 'Your last run' })
} else if (params.get('duck')) {
  if (board.highlights.length) playReel(0)
  ducks.open(params.get('duck')!, params.has('n') ? Number(params.get('n')) : undefined)
} else if (run && /^replays\/[\w./-]+\.replay\.json$/.test(run) && !run.includes('..')) {
  await open(run)
} else if (board.highlights.length) playReel(0)
tick()
Object.assign(window, { wipeout: { app, board } })
