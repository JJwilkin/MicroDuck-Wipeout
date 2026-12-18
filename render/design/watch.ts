import { createRenderer, cameras, type Camera } from '../renderer'
import type { Replay } from '../types'
import { soundtrack } from '../sound'
import world from '../../worlds/pool-party/world.json'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const params = new URLSearchParams(location.search)
const motion = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
const themes = document.querySelectorAll<HTMLButtonElement>('[data-theme]')
function style(name: string) {
  document.documentElement.dataset.style = name
  for (const button of themes) button.setAttribute('aria-pressed', String(button.dataset.theme === name))
  params.set('style', name)
  history.replaceState(null, '', '?' + params)
}
style([...themes].find((button) => button.dataset.theme === params.get('style'))?.dataset.theme ?? 'club')
const duel = params.get('style') === 'duel'
function switchTo(name: string) {
  if (duel || name === 'duel') {
    if (name === params.get('style')) return
    // A duel uses two renderers. Give it a separate lifetime so both are released on exit.
    location.search = '?style=' + name
    return
  }
  style(name)
  queueNext()
  arrows()
}

const fixtures = import.meta.glob<Replay>('../../astra/fixtures/*.replay.json', { import: 'default' })
const clips = [
  ['ball-knockoff', 'Swing ball showdown', 'wipeout'],
  ['turntable-spinout', 'The spin cycle', 'wipeout'],
  ['three-duck-race', 'Three ducks, two ghosts', 'finish'],
  ['sweeper-splash', 'Swept away', 'wipeout'],
  ['hits-but-finishes', 'Last ball standing', 'finish'],
  ['steps-trip', 'Watch your step', 'wipeout'],
  ['jump-and-finish', 'One giant leap', 'finish'],
  ['pusher-splash', 'Paddle trouble', 'wipeout'],
]
// Display snapshot from the Pool Party Cup report in #19. Pilot links open separate fixture highlights.
const pilots = [
  ['dodge-v2', 'Dodger v2', 137, 9, '#ffd34e', '#fff1b8', '#fffefa', 'hits-but-finishes'],
  ['dodge-v1', 'Dodger v1', 91, 5, '#c3d7e4', '#baebff', '#86cdff', 'three-duck-race'],
  ['centerline-v0', 'Straight Line', 71, 3, '#f6a26f', '#e7d6ff', '#b596f2', 'sweeper-splash'],
] as const
const canvas = $<HTMLCanvasElement>('view')
const player = $<HTMLButtonElement>('play')
const angle = $<HTMLSelectElement>('angle')
const speed = $<HTMLSelectElement>('speed')
const seek = $<HTMLInputElement>('seek')
const audio = soundtrack(world)
const app = await createRenderer(canvas, { world, forceWebGL: params.has('gl') })
const icon = (name: string) => '<svg aria-hidden="true"><use href="#' + name + '"/></svg>'
let ticket = 0,
  messageTimer = 0,
  lastControl = ''
function message(text: string) {
  clearTimeout(messageTimer)
  $('status').textContent = text
  messageTimer = window.setTimeout(() => ($('status').textContent = ''), 3500)
}
const clock = (t: number) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0')
let current: Replay,
  activeTitle = ''
function caption() {
  const names = current.ducks
    .filter((d) => !d.ghost)
    .map((d) => pilots.find((p) => p[0] === d.build?.pilot)?.[1] ?? d.label ?? d.id)
  const r = current.results?.[0]
  const end = app.time >= app.duration && r && names.length === 1
  const label = end
    ? { finished: 'Finish!', splashed: 'Splash!', fell: 'Wipeout!', timed_out: 'Time up!' }[String(r.outcome)]
    : null
  $('title').textContent = label ?? activeTitle
  $('pilot').textContent =
    names.join(' · ') +
    (end ? '  ·  ' + (r.finish_time_s ?? r.duration_s) + ' s  ·  ' + r.points + ' pts' : '')
  canvas.parentElement!.classList.toggle('result', !!label)
}
let lastTime = -1
let syncLanes: ((t: number) => void) | undefined
let rival: typeof app | undefined
let refresh = 0
function play() {
  app.play()
  // Sample the second lane after the main renderer advances on this animation frame.
  cancelAnimationFrame(refresh)
  refresh = requestAnimationFrame(draw)
}
const autoplay = $<HTMLInputElement>('autoplay')
let nextTimer = 0
function queueNext() {
  clearTimeout(nextTimer)
  if (autoplay.checked && params.get('style') === 'tv' && app.time >= app.duration)
    nextTimer = window.setTimeout(advance, 1400)
}
autoplay.onchange = queueNext
function draw() {
  refresh = requestAnimationFrame(draw)
  audio.sync(app.time, app.playing, app.playbackRate)
  const ended = app.time >= app.duration
  const text = app.playing ? 'Pause' : ended ? 'Replay' : 'Play'
  if (lastControl !== text) {
    lastControl = text
    player.innerHTML =
      icon(app.playing ? 'pause' : ended ? 'again' : 'triangle') + '<span>' + text + '</span>'
    caption()
    queueNext()
  }
  if (lastTime === app.time) return
  lastTime = app.time
  syncLanes?.(app.time)
  seek.value = String(app.time)
  seek.style.setProperty('--progress', (100 * app.time) / app.duration + '%')
  const value = duel ? app.time.toFixed(2) + ' s' : clock(app.time) + ' / ' + clock(app.duration)
  if ($('time').textContent !== value) $('time').textContent = value
}
async function show(id: string, start = 0, local?: Replay) {
  clearTimeout(nextTimer)
  const request = ++ticket
  const clip = clips.find((c) => c[0] === id)
  const replay = local ?? (await fixtures['../../astra/fixtures/' + id + '.replay.json']())
  if (request !== ticket) return
  const previous = app.time
  try {
    app.load([replay])
  } catch (error) {
    if (current) {
      app.load([current])
      app.seek(previous)
    }
    throw error
  }
  current = replay
  lastTime = -1
  seek.max = String(app.duration)
  app.seek(start)
  activeTitle = clip?.[1] ?? replay.course.name
  caption()
  canvas.parentElement!.classList.toggle('multi', replay.ducks.length > 1)
  $('share').hidden = !!local
  player.disabled = false
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-clip]')) {
    const active = b.dataset.clip === id
    b.setAttribute('aria-current', String(active))
    b.querySelector('span')!.innerHTML = icon('triangle') + (active ? 'Selected' : '')
  }
  if (local) params.delete('clip')
  else params.set('clip', id)
  history.replaceState(null, '', '?' + params)
  await audio.load(replay)
  if (request === ticket && request > 1 && !duel) {
    play()
    canvas.scrollIntoView({ block: 'nearest', behavior: motion })
  }
}
for (const camera of cameras) {
  if (camera === 'photo' || (duel && ['auto', 'orbit'].includes(camera))) continue
  angle.add(new Option(camera, camera))
}
angle.value = 'chase'
angle.onchange = () => {
  app.setCamera(angle.value as Camera)
  rival?.setCamera(angle.value as Camera)
}
speed.onchange = () => app.setSpeed(+speed.value)
player.onclick = () => (app.playing ? app.pause() : play())
canvas.onkeydown = (e) => {
  if (e.key === ' ') player.click()
  else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft')
    app.seek(app.time + (e.key === 'ArrowRight' ? 1 : -1))
  else return
  e.preventDefault()
}
seek.oninput = () => app.seek(+seek.value)
$('audio').onclick = async () => {
  const on = $('audio').getAttribute('aria-pressed') !== 'true'
  await audio.enable()
  audio.volume(on ? 0.64 : 0)
  $('audio').setAttribute('aria-pressed', String(on))
  $('audio').innerHTML = icon(on ? 'volume' : 'mute')
}
$('share').onclick = async () => {
  try {
    await navigator.clipboard.writeText(location.href)
    message('Replay link copied')
  } catch {
    message('Copy the address from your browser to share this replay.')
  }
}
const file = $<HTMLInputElement>('file')
$('import').onclick = () => file.click()
file.onchange = async () => {
  if (!file.files?.length) return
  try {
    await show('', 0, JSON.parse(await file.files[0].text()))
  } catch {
    message('Could not open that file. Choose a MicroDuck replay JSON.')
  }
  file.value = ''
}

pilots.forEach(([, name, pts, finished, medal, wash, shell, clip], i) => {
  const podium = document.createElement('button')
  podium.style.setProperty('--medal', medal)
  podium.innerHTML = `<img src="./pilot-${i}.webp" alt=""><span class="plinth"><b>${i + 1}</b><strong>${name}</strong><span>${icon('triangle')}${pts} avg pts</span><small>${finished}/12 finished</small></span>`
  podium.title = 'Watch a highlight featuring ' + name
  podium.onclick = () => show(clip)
  $('roster').append(podium)
  const item = document.createElement('details')
  item.className = 'pilot'
  item.name = 'pilot'
  item.style.cssText = '--medal:' + medal + ';--wash:' + wash
  item.innerHTML =
    '<summary><span class="rank">' +
    (i + 1) +
    '</span><span class="avatar" style="color:' +
    shell +
    '">' +
    icon('duck') +
    '</span><span class="name">' +
    name +
    '<small>' +
    finished +
    ' / 12 finished</small></span><span class="score">' +
    pts +
    '</span>' +
    icon('right') +
    '</summary><button>' +
    icon('triangle') +
    ' Watch pilot highlight</button>'
  item.querySelector('button')!.onclick = () => show(clip)
  $('rows').append(item)
})
function yourRuns() {
  const root = $('personal')
  root.replaceChildren()
  try {
    const bests: Record<string, { course: string; points: number }> = JSON.parse(
      localStorage.getItem('wipeout-human-bests') ?? '{}',
    )
    const last = localStorage.getItem('wipeout-last-replay')
    root.innerHTML = '<h2>Personal bests</h2><p>Saved in this browser</p>'
    for (const run of Object.values(bests)) {
      const p = document.createElement('p')
      p.textContent = run.course + ' · ' + run.points + ' pts'
      root.append(p)
    }
    if (last) {
      const button = document.createElement('button')
      button.className = 'action'
      button.textContent = 'Watch last run'
      const replay = JSON.parse(last)
      button.onclick = () => show('', 0, replay).catch(() => message('Saved replay unavailable'))
      root.append(button)
    }
    if (last || Object.keys(bests).length) return
  } catch {
    /* Private browsing can disable local storage. */
  }
  root.innerHTML =
    '<h2>No saved runs yet</h2><p>Your course bests from Play appear here on this browser. You can also watch a replay file from your device.</p><button class="action">Open replay</button>'
  root.querySelector('button')!.onclick = () => file.click()
}
const panels = document.querySelectorAll<HTMLButtonElement>('[data-panel]')
for (const tab of panels)
  tab.onclick = () => {
    for (const other of panels) {
      other.setAttribute('aria-pressed', String(tab === other))
      $(other.dataset.panel!).hidden = tab !== other
    }
    if (tab.dataset.panel === 'personal') yourRuns()
  }
const strip = $('clips')
for (const [id, title, category] of clips) {
  const b = document.createElement('button')
  b.className = 'clip'
  b.dataset.clip = id
  b.dataset.kind = category
  b.innerHTML = '<img alt="" src="./' + id + '.webp"><b>' + title + '</b><span></span>'
  b.onclick = () => show(id)
  strip.append(b)
}
const filters = document.querySelectorAll<HTMLButtonElement>('[data-category]')
for (const filter of filters)
  filter.onclick = () => {
    for (const other of filters) other.setAttribute('aria-pressed', String(other === filter))
    for (const b of strip.querySelectorAll('button'))
      b.hidden = filter.dataset.category !== 'all' && b.dataset.kind !== filter.dataset.category
    strip.scrollTop = strip.scrollLeft = 0
    arrows()
  }
function arrows() {
  $('next').hidden = $('back').hidden = strip.scrollWidth <= strip.clientWidth + 1
}
new ResizeObserver(arrows).observe(strip)
function slide(dir: number) {
  const end = strip.scrollWidth - strip.clientWidth
  const step =
    strip.querySelector('button:not([hidden])')!.clientWidth + parseInt(getComputedStyle(strip).columnGap)
  const left =
    dir > 0 && strip.scrollLeft >= end - 2
      ? 0
      : dir < 0 && strip.scrollLeft < 2
        ? end
        : strip.scrollLeft + dir * step
  strip.scrollTo({ left, behavior: motion })
}
$('next').onclick = () => slide(1)
$('back').onclick = () => slide(-1)
function advance() {
  const visible = Array.from(strip.querySelectorAll<HTMLButtonElement>('button:not([hidden])'))
  const index = visible.findIndex((b) => b.getAttribute('aria-current') === 'true')
  const next = visible[(index + 1) % visible.length]
  next.click()
  if (
    next.offsetTop < strip.scrollTop ||
    next.offsetTop + next.offsetHeight > strip.scrollTop + strip.clientHeight
  )
    strip.scrollTop = next.offsetTop
}
$('advance').onclick = advance
$('moment').onclick = () => {
  const event = current.events.find((e) => ['hit', 'jump', 'fall', 'splash', 'finish'].includes(e.type))
  if (!event) return message('No key event recorded in this replay.')
  app.seek(Math.max(0, event.t - 1.5))
  play()
}

// Keep the recorded sample order and shared obstacle timeline when isolating a lane.
function lane(race: Replay, i: number): Replay {
  const f = race.frames
  return {
    ...race,
    ducks: [race.ducks[i]],
    results: [race.results![i]],
    frames: {
      ...f,
      ducks: [f.ducks[i]],
      skill: f.skill && [f.skill[i]],
      command: f.command && [f.command[i]],
    },
    events: race.events
      .filter((e) => e.duck === undefined || e.duck === i)
      .map((e) => (e.duck === undefined ? e : { ...e, duck: 0 })),
  }
}
async function comparison() {
  const race = await fixtures['../../astra/fixtures/three-duck-race.replay.json']()
  const runners = pilots.map(([key, name], i) => {
    const index = race.ducks.findIndex((d) => !d.ghost && d.build?.pilot === key)
    const replay = lane(race, index)
    return { name, replay, i, finish: replay.events.find((e) => e.type === 'finish')!.t }
  })
  const pair = ['left', 'right'].map((key, i) => runners[Number(params.get(key) ?? i)] ?? runners[i])
  if (pair[0] === pair[1]) pair[1] = runners[pair[0].i === 0 ? 1 : 0]
  const other = await createRenderer($<HTMLCanvasElement>('rival'), { world, forceWebGL: params.has('gl') })
  rival = other
  $('audio').title = 'Lane 1 sound'
  $('audio').setAttribute('aria-label', 'Lane 1 sound')
  const feeds = document.querySelectorAll('.feeds .screen')
  syncLanes = (t) => {
    other.seek(t)
    pair.forEach((runner, i) => feeds[i].toggleAttribute('data-finished', t >= runner.finish))
  }
  const lineup = $('lineup')
  const cards = pair.map((_, index) => {
    const card = document.createElement('div')
    card.innerHTML = `<img alt=""><label><small>Lane 0${index + 1}</small><select aria-label="Pilot in lane ${index + 1}"></select></label><strong></strong>`
    const select = card.querySelector('select')!
    for (const r of runners) select.add(new Option(r.name, String(r.i)))
    select.onchange = () => {
      const chosen = runners[+select.value]
      if (pair[1 - index] === chosen) pair[1 - index] = pair[index]
      pair[index] = chosen
      loadPair(app.time)
    }
    lineup.append(card)
    return card
  })
  function loadPair(t: number) {
    pair.forEach((r, i) => {
      const card = cards[i]
      card.querySelector('img')!.src = './pilot-' + r.i + '.webp'
      card.querySelector('select')!.value = String(r.i)
      card.querySelector('strong')!.textContent = r.replay.results![0].finish_time_s + ' s'
      params.set(i ? 'right' : 'left', String(r.i))
    })
    other.load([pair[1].replay])
    return show('', t, pair[0].replay)
  }
  function restart(at: number, rate: number) {
    speed.value = rate === 1 ? '1' : '.5'
    app.setSpeed(rate)
    app.seek(at)
    play()
  }
  $('start').onclick = () => restart(0, 1)
  $('finish').onclick = () => restart(Math.min(pair[0].finish, pair[1].finish) - 1.6, 0.5)
  $('import').innerHTML = icon('link') + 'Copy match'
  $('import').onclick = () => $('share').click()
  await loadPair(6.8)
}
for (const button of themes) button.onclick = () => switchTo(button.dataset.theme!)
$('compare').onclick = () => switchTo('duel')
if (duel) await comparison()
else {
  const first = clips.find((c) => c[0] === params.get('clip')) ?? clips[0]
  await show(first[0], first === clips[0] ? 3.84 : 0)
}
draw()
