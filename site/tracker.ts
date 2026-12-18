// Live tracker: how many ducks have entered, the race happening now (each run plays as it
// lands), the best ducks so far and a feed of what just happened. Polls GET /api/live.
import { $ } from './shared'
import { arena, arenaReplay } from './arena'
import { element, entry, profile, type Duck } from './season'
import type { Replay, World } from '../render/types'

type Run = { n: number; title?: string; outcome: string; points: number; replay: string }
type Event = {
  t: string
  type: 'entered' | 'racing' | 'run' | 'scored' | 'rejected'
  duck: string
  name: string
  author: string
  house: boolean
  title?: string
  outcome?: string
  points?: number
  rank?: number
  reason?: string
}
type Live = {
  counts: { ducks: number; builders: number; entered_today: number; races: number; queued: number }
  now_racing: { duck: Duck; runs: Run[] } | null
  top: Duck[]
  events: Event[]
}
type Clip = { key: string; url: string; duck: Duck; run: NonNullable<Duck['best_run']>; live: boolean }

const [{ createRenderer }, { default: world }] = await Promise.all([
  import('../render/renderer'),
  import('../worlds/pool-party/world.json'),
])
const app = await createRenderer(document.querySelector('canvas')!, { world: world as World })
app.setCamera('auto')

const seen = new Set<string>()
const waiting: Clip[] = []
let latest: Live | null = null
let playing: Clip | null = null
let bestIndex = 0
let busyUntil = 0

const tracker = $('tracker')
const expand = $('expand')
function wallMode(on: boolean) {
  tracker.classList.toggle('wall', on)
  expand.setAttribute('aria-pressed', String(on))
  expand.title = on ? 'Exit full screen' : 'Full screen'
}
document.onfullscreenchange = () => wallMode(!!document.fullscreenElement)
document.onkeydown = (e) => {
  if (e.key === 'Escape' && !document.fullscreenElement) wallMode(false)
}
expand.onclick = async () => {
  if (document.fullscreenElement) return document.exitFullscreen()
  if (tracker.classList.contains('wall')) return wallMode(false)
  try {
    await tracker.requestFullscreen()
  } catch {
    // Embedded Spaces can disallow native fullscreen. Fill the iframe instead.
    wallMode(true)
  }
}

function counts(c: Live['counts']) {
  const values = [c.ducks, c.builders, c.entered_today, c.races]
  $('totals')
    .querySelectorAll('dd')
    .forEach((tile, i) => {
      const text = values[i].toLocaleString()
      if (tile.textContent === text) return
      tile.textContent = text
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
        tile.animate([{ transform: 'translateY(5px)', opacity: 0.3 }, {}], { duration: 300 })
    })
}

function describe(e: Event) {
  switch (e.type) {
    case 'entered':
      return 'Entered'
    case 'racing':
      return 'Started racing'
    case 'run':
      return (e.title ?? 'hidden course') + ', ' + e.outcome!.replaceAll('_', ' ') + ', ' + e.points + ' pts'
    case 'scored':
      return 'Scored #' + e.rank + ' with ' + e.points + ' pts'
    case 'rejected':
      return 'Rejected · ' + e.reason
  }
}

function render(live: Live) {
  counts(live.counts)
  if (JSON.stringify(latest?.top) !== JSON.stringify(live.top)) {
    const rows = live.top.map((d) => {
      const item = element('li')
      item.append(entry(d, false))
      return item
    })
    $('top').replaceChildren(...rows)
    if (!rows.length) $('top').append(element('li', 'Waiting for the first score.'))
  }
  if (JSON.stringify(latest?.events) !== JSON.stringify(live.events)) {
    const feed = $('feed')
    const items = live.events.map((e) => {
      const item = element('li')
      item.dataset.type = e.type
      const time = element(
        'time',
        new Date(e.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      )
      time.dateTime = e.t
      const text = element('div')
      const link = element('a', e.name)
      link.href = profile(e.duck)
      text.append(link, e.house ? '' : ' · @' + e.author, element('p', describe(e)))
      item.append(text, time)
      return item
    })
    feed.replaceChildren(...items)
    if (!items.length) feed.append(element('li', 'New entries and results will appear here.'))
    feed.scrollTop = 0
  }
  const racing = live.now_racing
  if (!live.counts.ducks) $('message').textContent = 'No community entries yet. Be the first to enter a duck!'
  else if (racing && !racing.runs.length)
    $('message').textContent = racing.duck.name + ' is getting ready to race.'
  else $('message').textContent = ''
  if (!playing && !racing?.runs.length && !live.top.some((d) => d.best_run))
    $('profile').textContent = racing ? 'Waiting for the first run' : 'Nothing racing yet'
  for (const run of racing?.runs ?? []) {
    const key = racing!.duck.id + '/' + run.n
    if (seen.has(key)) continue
    seen.add(key)
    // On first load only the newest finished run is worth showing.
    if (latest === null && run !== racing!.runs.at(-1)) continue
    waiting.push({
      key,
      url: arenaReplay(run.replay),
      duck: racing!.duck,
      run,
      live: true,
    })
  }
  // Keep up with the race: only the two newest runs wait their turn.
  waiting.splice(0, waiting.length - 2)
  latest = live
}

function nextClip(): Clip | null {
  if (waiting.length) return waiting.shift()!
  const best = latest?.top.filter((d) => d.best_run) ?? []
  if (!best.length) return null
  const d = best[bestIndex++ % best.length]
  return {
    key: 'best/' + d.id,
    url: arenaReplay(d.best_run!.replay),
    duck: d,
    run: d.best_run!,
    live: false,
  }
}

async function play(clip: Clip) {
  playing = clip
  busyUntil = Infinity
  try {
    const replay: Replay = await fetch(clip.url).then((r) => r.json())
    if (playing !== clip) return
    app.load([replay])
    app.seek(0)
    app.play()
    $('showing').textContent = clip.live ? 'Racing now' : 'Best so far'
    const { run, duck } = clip
    $('view').classList.add('ready')
    $('course').textContent = run.title ?? 'Hidden course'
    $('result').textContent =
      run.outcome[0].toUpperCase() + run.outcome.slice(1).replaceAll('_', ' ') + ' · ' + run.points + ' pts'
    $('progress').textContent = clip.live
      ? 'Season progress · ' + duck.progress.done + '/' + duck.progress.total + ' courses'
      : 'Highlight replay · New runs play as they arrive'
    const link = $<HTMLAnchorElement>('profile')
    link.href = profile(clip.duck.id)
    link.textContent = duck.name
    busyUntil = 0
  } catch {
    playing = null
    $('progress').textContent = 'Replay unavailable. Trying again…'
    busyUntil = performance.now() + 3000
  }
}

async function poll() {
  try {
    render(await arena<Live>('api/live'))
  } catch (e) {
    $('message').textContent = (e as Error).message
  }
  setTimeout(poll, 4000)
}

function tick() {
  if (performance.now() < busyUntil) return void requestAnimationFrame(tick)
  const done = !playing || (!app.playing && app.time >= app.duration)
  // A new live run cuts into a best-run replay; live runs play to the end.
  const cut = playing && !playing.live && waiting.length
  if (done || cut) {
    const clip = nextClip()
    if (clip && (clip.key !== playing?.key || done)) play(clip)
  }
  requestAnimationFrame(tick)
}

await poll()
app.benchmark().then((tier) => app.setQuality(tier))
tick()
