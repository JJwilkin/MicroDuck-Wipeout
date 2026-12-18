// The dev page: pick a world and a fixture, play it, scrub, switch cameras, and overlay the
// collision shapes to check that skins match what the duck hits.

import { CAMERA_NAMES, createRenderer, type CameraName, type DuckRenderer, type Replay, type ReplayEvent } from '../src/index'

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T
const params = new URLSearchParams(location.search)
const state = {
  world: params.get('world') ?? 'default',
  fixture: params.get('fixture') ?? '',
  camera: (params.get('camera') ?? 'chase') as CameraName,
  quality: params.get('quality') === 'low' ? 'low' as const : 'high' as const,
}
let renderer: DuckRenderer | undefined
let replay: Replay | undefined

const json = async <T>(url: string): Promise<T> => {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  return response.json() as Promise<T>
}

function describe(event: ReplayEvent): string {
  const detail = event.body ?? (event.segment !== undefined ? `segment ${event.segment}` : '')
  const speed = event.speed !== undefined ? ` ${event.speed.toFixed(2)} m/s` : ''
  return `${event.t.toFixed(2).padStart(6)}  ${event.type} ${detail}${speed}`
}

function showCard(): void {
  if (!replay) return
  // Outcomes and scores are shown as recorded; nothing here is computed.
  const lines = replay.ducks.map((duck, d) => {
    const result = replay!.results?.[d] as { outcome?: string; finish_time_s?: number | null; points?: number } | undefined
    const time = typeof result?.finish_time_s === 'number' ? ` ${result.finish_time_s.toFixed(2)} s` : ''
    const points = typeof result?.points === 'number' ? ` ${result.points.toFixed(1)} pts` : ''
    return `${duck.ghost ? '(ghost) ' : ''}${duck.label ?? duck.id}: ${result?.outcome ?? 'no result'}${time}${points}`
  })
  $('card').textContent = `${replay.course.name}\n${lines.join('\n')}`
}

async function open(): Promise<void> {
  $('error').textContent = ''
  try {
    renderer?.dispose()
    const canvas = $<HTMLCanvasElement>('view')
    // A canvas keeps its first context, so each renderer gets a fresh one.
    const fresh = canvas.cloneNode() as HTMLCanvasElement
    canvas.replaceWith(fresh)
    renderer = createRenderer(fresh, { world: `/worlds/${state.world}`, quality: state.quality })
    renderer.setCamera(state.camera)
    replay = await json<Replay>(`/fixtures/${state.fixture}.replay.json`)
    const log: string[] = []
    renderer.on('event', (event) => {
      log.push(describe(event))
      $('log').textContent = log.slice(-8).join('\n')
    })
    renderer.on('time', (t) => {
      $<HTMLInputElement>('scrub').value = String(t / Math.max(renderer!.duration, 1e-6))
      $('clock').textContent = `${t.toFixed(2)} / ${renderer!.duration.toFixed(2)} s`
    })
    renderer.on('end', () => ($('toggle').textContent = 'Play'))
    await renderer.load([replay])
    $('stats').textContent = `Backend: ${renderer.backend}`
    $('log').textContent = ''
    showCard()
    renderer.play()
    $('toggle').textContent = 'Pause'
    history.replaceState(null, '', `?world=${state.world}&fixture=${state.fixture}&camera=${state.camera}&quality=${state.quality}`)
  } catch (error) {
    $('error').textContent = String(error)
    throw error
  }
}

function buttons<T extends string>(host: string, values: readonly T[], label: (value: T) => string, current: () => T, pick: (value: T) => void): void {
  const element = $(host)
  const draw = (): void => {
    element.replaceChildren(...values.map((value) => {
      const button = document.createElement('button')
      button.textContent = label(value)
      button.setAttribute('aria-pressed', String(value === current()))
      button.addEventListener('click', () => {
        pick(value)
        draw()
      })
      return button
    }))
  }
  draw()
}

async function main(): Promise<void> {
  const [fixtures, worlds] = await Promise.all([json<string[]>('/fixtures/index.json'), json<string[]>('/worlds/index.json')])
  state.fixture ||= fixtures[0]
  const worldSelect = $<HTMLSelectElement>('world')
  worldSelect.replaceChildren(...worlds.map((name) => new Option(name, name, false, name === state.world)))
  worldSelect.addEventListener('change', () => {
    state.world = worldSelect.value
    void open()
  })
  buttons('fixtures', fixtures, (name) => name, () => state.fixture, (name) => {
    state.fixture = name
    void open()
  })
  buttons('cameras', CAMERA_NAMES, (name) => name, () => state.camera, (name) => {
    state.camera = name
    renderer?.setCamera(name)
  })
  let speed = 1
  buttons('speeds', ['0.25', '0.5', '1', '2', '4'] as const, (value) => `${value}x`, () => String(speed) as '1', (value) => {
    speed = Number(value)
    renderer?.setSpeed(speed)
  })
  $('toggle').addEventListener('click', () => {
    if (!renderer) return
    if (renderer.playing) renderer.pause()
    else renderer.play()
    $('toggle').textContent = renderer.playing ? 'Pause' : 'Play'
  })
  $('scrub').addEventListener('input', (event) => {
    if (!renderer) return
    renderer.pause()
    $('toggle').textContent = 'Play'
    renderer.seek(Number((event.target as HTMLInputElement).value) * renderer.duration)
  })
  let overlay = false
  $('overlay').addEventListener('click', () => {
    overlay = !overlay
    $('overlay').setAttribute('aria-pressed', String(overlay))
    renderer?.setOverlay(overlay)
  })
  $('quality').addEventListener('click', () => {
    state.quality = state.quality === 'high' ? 'low' : 'high'
    $('quality').setAttribute('aria-pressed', String(state.quality === 'high'))
    void open()
  })
  await open()
}

void main()
