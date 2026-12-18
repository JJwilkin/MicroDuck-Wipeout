// Live tracker: how many ducks have entered, the race happening now (each run plays as it
// lands), the best ducks so far and a feed of what just happened. Polls GET /api/live.
import { $ } from './shared'
import { arena, arenaReplay } from './arena'
import { element, profile, type Duck } from './season'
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
  top: (Duck & { best_run: Run | null })[]
  events: Event[]
}
type Clip = { key: string; url: string; duck: Duck | { id: string; name: string }; label: string; live: boolean }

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

function counts(c: Live['counts']) {
  const tiles: [string, number][] = [
    ['ducks entered', c.ducks],
    ['builders', c.builders],
    ['entered today', c.entered_today],
    ['races run', c.races],
  ]
  $('counts').replaceChildren(
    ...tiles.map(([label, value]) => {
      const tile = element('div')
      tile.append(element('dd', value.toLocaleString()), element('dt', label))
      return tile
    }),
  )
  $('headline').textContent = c.ducks === 1 ? '1 duck entered' : c.ducks.toLocaleString() + ' ducks entered'
}

function describe(e: Event) {
  const who = e.name + (e.house ? '' : ' by @' + e.author)
  switch (e.type) {
    case 'entered':
      return who + ' entered'
    case 'racing':
      return who + ' started racing'
    case 'run':
      return who + ': ' + (e.title ?? 'hidden course') + ', ' + e.outcome!.replaceAll('_', ' ') + ', ' + e.points + ' pts'
    case 'scored':
      return who + ' finished the season at #' + e.rank + ' with ' + e.points + ' pts'
    case 'rejected':
      return who + ' was rejected: ' + e.reason
  }
}

function render(live: Live) {
  counts(live.counts)
  $('top').replaceChildren(
    ...live.top.map((d) => {
      const item = element('li')
      const link = element('a', d.name)
      link.href = profile(d.id)
      item.append(link, ' · ' + d.points + ' pts · ' + d.finished + '/' + d.progress.total + ' finished')
      return item
    }),
  )
  if (!live.top.length) $('top').append(element('li', 'No scores yet.'))
  $('events').replaceChildren(
    ...live.events.slice(0, 12).map((e) => {
      const item = element('li', describe(e))
      item.prepend(element('time', new Date(e.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' '))
      return item
    }),
  )
  const racing = live.now_racing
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
      label: (run.title ?? 'Hidden course') + ' · ' + run.outcome.replaceAll('_', ' ') + ' · ' + run.points + ' pts',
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
    label: 'Best run · ' + (d.best_run!.title ?? 'Hidden course') + ' · ' + d.best_run!.points + ' pts',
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
    $('duck').textContent = clip.duck.name
    $('detail').textContent = clip.label
    const link = $<HTMLAnchorElement>('profile')
    link.href = profile(clip.duck.id)
    link.hidden = false
    busyUntil = 0
  } catch {
    busyUntil = performance.now() + 3000
  }
}

async function poll() {
  try {
    render(await arena<Live>('api/live'))
    $('message').textContent = ''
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
