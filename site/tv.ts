import { createRenderer } from '../render/renderer'
import { soundtrack } from '../render/sound'
import type { Replay } from '../render/types'
import world from '../worlds/pool-party/world.json'
import { arenaReplay, isReplay } from './arena'
import { element, loadSeason } from './season'
import { $ } from './shared'
import { highlights, lead } from './highlights'
import type { islandMedia } from '../render/island/island'

type Clip = {
  pilot: string
  course: string
  kind: 'finish' | 'wipeout'
  path: string
  compact?: string
  image?: string
}
const covers = import.meta.glob<string>('../render/design/*.webp', { eager: true, import: 'default' })
// Start with local recordings even when the arena is asleep.
const clips: Clip[] = highlights.map(([id, pilot, course, kind]) => ({
  pilot,
  course,
  kind,
  path: 'replays/highlights/' + id + '.replay.json',
  compact: 'clips/' + id + '.gz',
  image: covers['../render/design/' + id + '.webp'],
}))
let filter = 'all'
let current = clips[0]
const list = () => (filter === 'all' ? clips : clips.filter((c) => filter === c.kind))
const filters = document.querySelectorAll<HTMLButtonElement>('#filters button')
const toggle = $<HTMLButtonElement>('toggle')
const sound = $<HTMLButtonElement>('audio')
const full = $<HTMLAnchorElement>('full')
const bar = $('progress')
const audio = soundtrack(world)
const media = (window.frameElement as (Element & { islandMedia?: typeof islandMedia }) | null)?.islandMedia
let next: { clip: Clip; run: Promise<Replay | null> } | undefined = { clip: current, run: read(current) }
const app = await createRenderer(document.querySelector('canvas')!, {
  world,
  showHud: false,
  model: media?.model,
})
app.setQuality(matchMedia('(pointer: coarse)').matches ? 'low' : 'medium')

let muted = true
let paused = false
let loading = false
let start = 0
let end = 0
let advanceAt = 0
let slowAt = Infinity
let request = 0
const visible = () => !document.hidden && !window.frameElement?.hasAttribute('hidden')
const label = (clip: Clip) => (clip.kind === 'finish' ? 'Fast finish' : 'Wipeout')
function step(delta: number, items = list()) {
  return items[(items.indexOf(current) + delta + items.length) % items.length]
}

function queue() {
  const rows = []
  const items = list()
  for (let i = 1; i < Math.min(7, items.length); i++) {
    const clip = step(i, items)
    const button = element('button')
    const image = element('img')
    image.alt = ''
    image.loading = 'lazy'
    image.src = clip.image ?? covers['../render/design/pilot-0.webp']
    if (!clip.image) image.className = 'portrait'
    const text = element('span')
    text.append(
      element('small', label(clip), clip.kind),
      element('strong', clip.pilot),
      element('span', clip.course),
    )
    const arrow = element('span', '▶')
    arrow.setAttribute('aria-hidden', 'true')
    button.append(image, text, arrow)
    button.onclick = () => show(clip)
    rows.push(button)
  }
  $('queue').replaceChildren(...rows)
  $('queue').scrollTop = 0
}

// Keep at most one upcoming recording in memory.
async function read(clip: Clip): Promise<Replay | null> {
  try {
    const loaded = media?.recordings.get(clip.path)
    if (loaded) return loaded
    if (import.meta.env.PROD && clip.compact && typeof DecompressionStream !== 'undefined') {
      try {
        const response = await fetch(clip.compact, { signal: AbortSignal.timeout(8000) })
        if (response.ok) {
          const bytes = await response.arrayBuffer()
          // Some hosts already decode gzip in transit.
          const stream = new Blob([bytes]).stream()
          return await new Response(
            new Uint8Array(bytes)[0] === 0x1f ? stream.pipeThrough(new DecompressionStream('gzip')) : stream,
          ).json()
        }
      } catch {
        // The full recording also works on older hosts.
      }
    }
    const response = await fetch(clip.path, { signal: AbortSignal.timeout(8000) })
    if (response.ok) return await response.json()
  } catch {}
  return null
}
function prefetch() {
  const clip = step(1)
  if (clip && clip !== current && next?.clip !== clip && visible()) next = { clip, run: read(clip) }
}

function playback() {
  const playing = !paused && !loading && visible()
  audio.volume(visible() && !muted ? 0.65 : 0)
  if (playing && !advanceAt) app.play()
  else app.pause()
  audio.sync(app.time, app.playing, app.playbackRate)
  toggle.setAttribute('aria-label', paused ? 'Play' : 'Pause')
  $('state').setAttribute('d', paused ? 'M6 4l13 8-13 8z' : 'M6 5h3v14H6zm9 0h3v14h-3z')
}

async function show(clip: Clip) {
  if (!clip) return
  const id = ++request
  current = clip
  advanceAt = 0
  loading = true
  paused = false
  playback()
  toggle.disabled = sound.disabled = full.hidden = true
  bar.style.transform = 'scaleX(0)'
  screen.classList.remove('slow')
  screen.classList.add('loading')
  $('badge').removeAttribute('class')
  $('pilot').textContent = clip.pilot
  $('course').textContent = clip.course
  const run = await (next?.clip === clip ? next.run : read(clip))
  if (id !== request) return
  next = undefined
  try {
    const result = run?.results?.[0]
    if (!run || !result) throw Error()
    const finish = result.outcome === 'finished'
    if (
      finish !== (clip.kind === 'finish') ||
      (!finish && !['fell', 'splashed'].includes(String(result.outcome)))
    )
      throw Error()
    const event = run.events.find(
      (e) => e.type === (finish ? 'finish' : result.outcome === 'fell' ? 'fall' : 'splash'),
    )
    const time = event?.t ?? Number(finish ? result.finish_time_s : result.duration_s)
    if (!Number.isFinite(time)) throw Error()
    // Include the lead-in and the recorded splash after a knockdown.
    start = Math.max(0, time - lead[clip.kind])
    end = Math.min(run.frames.t.at(-1)!, time + 1.3)
    if (end <= start) throw Error()
    const hit = run.events.find((e) => e.type === 'hit' && e.t >= time - 1.2 && e.t <= time)
    slowAt = finish ? Infinity : (hit?.t ?? time) - 0.35
    app.setSpeed(1)
    app.setCamera(finish ? 'chase' : 'side')
    app.load([run])
    app.seek(start)
    void audio.load(run).catch(() => {
      if (id === request) sound.disabled = true
    })
    const badge = $('badge')
    badge.className = clip.kind
    badge.querySelector('use')!.setAttribute('href', finish ? '#bolt' : '#splash')
    badge.querySelector('span')!.textContent = label(clip)
    $('course').textContent =
      clip.course +
      ' · ' +
      (finish ? 'Finished in ' : result.outcome === 'fell' ? 'Fell at ' : 'Splash at ') +
      time.toFixed(2) +
      ' s'
    full.href = './?run=' + encodeURIComponent(clip.path)
    full.hidden = toggle.disabled = sound.disabled = false
    loading = false
    screen.classList.remove('loading')
    playback()
    queue()
    prefetch()
  } catch {
    const following = step(1)
    clips.splice(clips.indexOf(clip), 1)
    if (following !== clip) return void show(following)
    $('pilot').textContent = 'Clips unavailable'
    $('course').textContent = 'Try another channel or reload.'
    $('queue').replaceChildren()
  }
}
for (const button of filters)
  button.onclick = () => {
    const kind = button.dataset.kind!
    if (kind === filter) return
    const first = clips.find((c) => kind === 'all' || c.kind === kind)
    if (!first) return
    filter = kind
    filters.forEach((b) => b.setAttribute('aria-pressed', String(b === button)))
    show(first)
  }
$('prev').onclick = () => show(step(-1))
$('next').onclick = () => show(step(1))
toggle.onclick = () => {
  paused = !paused
  if (!paused && advanceAt) {
    advanceAt = 0
    app.seek(start)
  }
  playback()
}
sound.onclick = async () => {
  try {
    await audio.enable()
  } catch {
    sound.disabled = true
    return
  }
  muted = !muted
  audio.volume(muted ? 0 : 0.65)
  sound.setAttribute('aria-pressed', String(!muted))
  $('waves').setAttribute('d', muted ? 'm16 10 5 5m-5 0 5-5' : 'M16 8q4 4 0 8m3-11q7 7 0 14')
}
document.onkeydown = (e) => {
  if (e.metaKey || e.altKey || e.ctrlKey) return
  if (e.key === 'ArrowLeft') $('prev').click()
  if (e.key === 'ArrowRight') $('next').click()
  if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) {
    e.preventDefault()
    toggle.click()
  }
}
const screen = $('screen')
let x = 0,
  y = 0
screen.onpointerdown = (e) => {
  if (!e.isPrimary || (e.target as Element).closest('button')) return
  screen.setPointerCapture(e.pointerId)
  x = e.clientX
  y = e.clientY
}
screen.onpointerup = (e) => {
  if (!screen.hasPointerCapture(e.pointerId)) return
  const dx = e.clientX - x
  if (Math.abs(dx) > Math.max(44, Math.abs(e.clientY - y))) show(step(dx < 0 ? 1 : -1))
  else if (Math.hypot(dx, e.clientY - y) < 8) toggle.click()
}
window.addEventListener('suspend', playback)
window.addEventListener('resume', playback)
document.addEventListener('visibilitychange', playback)
function tick(now: number) {
  requestAnimationFrame(tick)
  if (paused || loading || !visible()) return
  if (advanceAt) {
    if (now >= advanceAt) show(step(1))
    return
  }
  const slow = app.time >= slowAt && app.time < slowAt + 1.55
  app.setSpeed(slow ? 0.5 : 1)
  screen.classList.toggle('slow', slow)
  audio.sync(app.time, app.playing, app.playbackRate)
  bar.style.transform = 'scaleX(' + Math.min(1, (app.time - start) / (end - start)) + ')'
  if (app.time >= end) {
    app.pause()
    audio.sync(app.time, false, app.playbackRate)
    advanceAt = now + 650
  }
}
show(current)
requestAnimationFrame(tick)

// Ranked results are in course order. Pick each pilot's shortest finish and a splash or fall.
loadSeason(true)
  .then((season) => {
    if (!season?.overall || season._note) return
    const { courses, rankings } = season.overall
    const ranked: Clip[] = []
    for (const { id, results } of rankings) {
      const duck = season.ducks.find((d) => d.id === id)
      if (!duck) continue
      const runs = results.map((r, n) => ({ ...r, n })).sort((a, b) => a.time_s - b.time_s)
      const finish = runs.find((r) => r.outcome === 'finished')
      const wipeout = runs.find((r) => r.outcome === 'splashed') ?? runs.find((r) => r.outcome === 'fell')
      for (const run of [finish, wipeout]) {
        if (!run) continue
        const path = arenaReplay('api/replay/' + id + '/' + run.n)
        if (isReplay(path))
          ranked.push({
            pilot: duck.name,
            course: courses[run.n].title,
            kind: run === finish ? 'finish' : 'wipeout',
            path,
          })
      }
    }
    // Pair finishes with a different pilot's wipeout, leaving the opening pair intact.
    const finishes = ranked.filter((c) => c.kind === 'finish')
    const falls = ranked.filter((c) => c.kind === 'wipeout')
    if (falls.length > 1) falls.push(falls.shift()!)
    for (let i = 0; i < Math.max(finishes.length, falls.length); i++) {
      const pair = [falls[i], finishes[i]].filter(Boolean)
      clips.splice(2 + 4 * i, 0, ...pair)
    }
    if (!loading) {
      queue()
      prefetch()
    }
  })
  .catch(() => {})
