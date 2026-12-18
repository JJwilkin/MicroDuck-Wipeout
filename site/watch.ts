// Watch page: plays recorded replays with Astra's renderer, lists the autopilot leaderboard,
// the highlight reel and the visitor's own runs from the Play page.
import { createRenderer, cameras, type Camera } from '../render/renderer'
import { soundtrack } from '../render/sound'
import type { Replay, World } from '../render/types'
import world from '../worlds/pool-party/world.json'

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
type HumanBest = { course: string; title?: string; outcome: string; points: number; time_s: number; at: string }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const canvas = document.querySelector('canvas')!
const params = new URLSearchParams(location.search)
const app = await createRenderer(canvas, { world: world as World, forceWebGL: params.has('gl') })
const audio = soundtrack(world as World)
const board: Board = await fetch('data/leaderboard.json').then((r) => r.json())

const camera = $<HTMLSelectElement>('camera')
for (const name of cameras) if (name !== 'photo') camera.add(new Option(name))
camera.value = 'auto'
app.setCamera('auto')
camera.onchange = () => app.setCamera(camera.value as Camera)
$<HTMLSelectElement>('speed').onchange = (e) => app.setSpeed(+(e.target as HTMLSelectElement).value)

let reelIndex: number | null = null
let current = ''

function describe(replay: Replay, title?: string) {
  const duck = replay.ducks[0]
  const result = replay.results?.[0] as { outcome?: string; points?: number } | undefined
  const who = duck?.build?.pilot === 'human' ? 'A human driver' : (duck?.label ?? 'A duck')
  $('now').innerHTML = ''
  const line = document.createElement('div')
  line.textContent = title ?? `${who} on ${(replay.course as { title?: string }).title ?? replay.course.name}`
  const sub = document.createElement('small')
  sub.textContent = [
    replay.course.segments.map((s) => s.type).filter((t) => t !== 'flat').join(' · '),
    result?.outcome && `${result.outcome}, ${Math.round(result.points ?? 0)} points`,
  ]
    .filter(Boolean)
    .join('   ·   ')
  $('now').append(line, sub)
}

async function show(replay: Replay, opts: { title?: string; link?: string } = {}) {
  app.pause()
  app.load([replay])
  await audio.load(replay)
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
  const replay: Replay = await fetch(path).then((r) => r.json())
  await show(replay, { title, link: path })
}

// ---------- leaderboard ----------
function fmt(run: Run) {
  return run.outcome === 'finished' ? run.time_s.toFixed(1) + ' s' : run.outcome
}
function renderBoard() {
  const root = $('tab-board')
  root.innerHTML = ''
  const h = document.createElement('h2')
  h.innerHTML = `<b>${board.cup.name}</b>`
  const p = document.createElement('p')
  p.className = 'note'
  p.textContent = board.cup.about
  const table = document.createElement('table')
  table.innerHTML =
    '<thead><tr><th>#</th><th>Build</th><th class="num">Points</th><th class="num">Finished</th></tr></thead>'
  const body = document.createElement('tbody')
  board.builds.forEach((b, i) => {
    const row = document.createElement('tr')
    row.className = 'build'
    row.title = b.about
    for (const [text, num] of [
      [String(i + 1), false],
      [b.name, false],
      [b.points.toFixed(0), true],
      [`${b.finished}/${b.runs.length}`, true],
    ] as const) {
      const td = document.createElement('td')
      td.textContent = text
      if (num) td.className = 'num'
      row.append(td)
    }
    const rows = b.runs.map((run) => {
      const r = document.createElement('tr')
      r.className = 'run'
      r.hidden = i !== 0
      r.dataset.replay = run.replay
      const a = document.createElement('td')
      a.textContent = '▶ ' + (run.title ?? run.course)
      a.colSpan = 2
      const pts = document.createElement('td')
      pts.className = 'num'
      pts.textContent = run.points.toFixed(0)
      const out = document.createElement('td')
      out.className = 'num outcome-' + run.outcome
      out.textContent = fmt(run)
      r.append(a, pts, out)
      r.onclick = () => {
        reelIndex = null
        open(run.replay, `${b.name} on ${run.title ?? run.course}`)
      }
      return r
    })
    row.onclick = () => rows.forEach((r) => (r.hidden = !r.hidden))
    body.append(row, ...rows)
  })
  table.append(body)
  const how = document.createElement('p')
  how.className = 'note'
  how.textContent =
    'Points per course: 100 plus seconds to spare for a finish, otherwise 100 × the share of the course covered. ' +
    'Click a build to see its runs, and a run to watch it.'
  root.append(h, p, table, how)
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
  const last = localStorage.getItem('wipeout-last-replay')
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
    table.innerHTML = '<thead><tr><th>Course</th><th class="num">Points</th><th class="num">Result</th></tr></thead>'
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
  cta.className = 'cta'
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
  }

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
canvas.onkeydown = (e) => {
  if (e.key === ' ') {
    e.preventDefault()
    play.click()
  }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault()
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
  url.search = '?run=' + encodeURIComponent(current)
  await navigator.clipboard.writeText(url.toString())
  $('share').textContent = 'Copied'
  setTimeout(() => ($('share').textContent = 'Copy link'), 1500)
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
    if (performance.now() - endedAt > 1500) {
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
} else if (run && /^replays\/[\w./-]+\.replay\.json$/.test(run) && !run.includes('..')) {
  await open(run)
} else playReel(0)
tick()
Object.assign(window, { wipeout: { app, board } })
