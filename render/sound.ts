import { slidingFoot } from './snow'
import type { Replay, World } from './types'

const files = import.meta.glob<string>('../worlds/*/audio/*.wav', {
  query: '?url',
  import: 'default',
  eager: true,
})
const rate = 24000
// The viewer and the MP4 exporter share the same event timeline.
export async function mix(run: Replay, world: World) {
  const snow = run.course.world === 'snow-peak' || !!world.snow
  const length = run.frames.t.at(-1)! + 0.85
  const ctx = new OfflineAudioContext(2, Math.ceil(rate * length), rate)
  const buffers = new Map<string, AudioBuffer>()
  const clips = { ...files, chirp: import.meta.env.BASE_URL + 'duck/chirp.wav' }
  await Promise.all(
    Object.entries(clips).map(async ([path, url]) => {
      if (!snow && path.startsWith('../worlds/snow-peak/')) return
      const response = await fetch(url)
      if (!response.ok) throw Error('Missing audio ' + path)
      buffers.set(
        path.split('/').pop()!.split('.')[0],
        await ctx.decodeAudioData(await response.arrayBuffer()),
      )
    }),
  )
  function cue(name: string, t: number, volume: number, pitch = 1, loop = false) {
    const source = ctx.createBufferSource()
    source.buffer = buffers.get(name)!
    source.loop = loop
    source.playbackRate.value = pitch
    const gain = ctx.createGain()
    gain.gain.value = volume
    source.connect(gain)
    source.start(t)
    return gain
  }
  const out = ctx.createDynamicsCompressor()
  out.connect(ctx.destination)
  if (snow) {
    cue('wind', 0, 0.47, 1, true).connect(out)
    run.ducks.forEach((duck, d) => {
      if (duck.ghost) return
      let last = -1
      run.frames.t.forEach((t, f) => {
        if (t - last > 0.17 && slidingFoot(run, d, f)) {
          cue('skid', t, 0.37, 0.94 + 0.08 * Math.sin(f)).connect(out)
          last = t
        }
      })
    })
  } else cue('ambience', 0, world.pool ? 0.44 : 0.26, world.pool ? 1 : 0.8, true).connect(out)
  if (world.pool && !snow) {
    // Low crowd wash and air on separate pitches.
    cue('ambience', 0, 0.27, 1.6, true).connect(out)
    cue('ambience', 0, 0.22, 0.54, true).connect(out)
  }
  const { frames } = run
  for (const [i, name] of run.obstacles.entries()) {
    const paddle = name.includes('paddle')
    if (!paddle && !name.endsWith('sweeper')) continue
    const pan = ctx.createPanner()
    pan.refDistance = 0.26
    pan.rolloffFactor = 1.6
    pan.connect(out)
    const whoosh = cue('ambience', 0, 0.1, paddle ? 0.56 : 1.9, true)
    whoosh.connect(pan)
    const k = i * 7,
      body = 7 * run.ducks[0].bodies.indexOf('trunk_base')
    for (let f = 1; f < frames.t.length; f++) {
      const t = frames.t[f],
        o = frames.obstacles[f],
        prev = frames.obstacles[f - 1],
        duck = frames.ducks[0][f]
      const moving = Math.abs(o[k + 1] - prev[k + 1])
      const arm = 0.27 * (1 - 2 * o[k + 6] ** 2)
      pan.positionX.linearRampToValueAtTime(
        duck[body + 1] - o[k + 1] - (paddle ? 0 : 0.54 * o[k + 3] * o[k + 6]),
        t,
      )
      pan.positionY.linearRampToValueAtTime(o[k + 2] - duck[body + 2], t)
      pan.positionZ.linearRampToValueAtTime(duck[body] - o[k] - (paddle ? 0 : arm), t)
      whoosh.gain.linearRampToValueAtTime(
        paddle ? Math.min(0.85, moving * 22) : 0.22 + (0.56 * Math.abs(arm)) / 0.27,
        t,
      )
      if (
        paddle &&
        f > 1 &&
        moving < 0.012 &&
        Math.abs(prev[k + 1] - frames.obstacles[f - 2][k + 1]) >= 0.012
      )
        cue('land', t, 0.5, 0.82).connect(pan)
    }
  }
  const starts = new Set<number>()
  for (const e of run.events) {
    if (run.ducks[e.duck ?? 0]?.ghost) continue
    const speed = e.speed ?? 0
    switch (e.type) {
      case 'start':
        if (!starts.has(e.t)) cue('start', e.t, 0.72).connect(out)
        starts.add(e.t)
        break
      case 'splash':
        if (snow) {
          cue('crunch', e.t, 0.89, 0.43).connect(out)
          break
        }
        cue('splash', e.t, 0.28 + Math.min(speed, 2) * 0.21, 0.84).connect(out)
        // Stagger short upward glissandi for bubbles returning to the surface.
        for (let i = 0; i < 13; i++) {
          const at = e.t + 0.05 + i * 0.038,
            base = 310 + ((i * 179) % 650)
          const bubble = ctx.createOscillator(),
            gain = ctx.createGain()
          bubble.frequency.setValueAtTime(base, at)
          bubble.frequency.exponentialRampToValueAtTime(base * 1.8, at + 0.06)
          gain.gain.setValueAtTime(0.0001, at)
          gain.gain.linearRampToValueAtTime(0.078 / (1 + i * 0.14), at + 0.006)
          gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.075)
          bubble.connect(gain).connect(out)
          bubble.start(at)
          bubble.stop(at + 0.08)
        }
        break
      case 'hit':
        cue(
          'hit',
          e.t,
          0.55 + Math.min(speed, 1) * 0.2,
          e.body?.includes('ball') ? 0.77 : e.body?.includes('paddle') ? 1.35 : 1,
        ).connect(out)
        break
      case 'land':
        cue(snow ? 'crunch' : 'land', e.t, 0.66).connect(out)
        break
      case 'finish':
        cue('finish', e.t, 0.89).connect(out)
        break
      case 'timeout':
        cue('start', e.t, 0.65, 0.52).connect(out)
        break
      case 'fall':
        if (snow) {
          cue('crunch', e.t, 0.82, 0.78).connect(out)
          break
        }
      case 'jump':
        cue('chirp', e.t, 0.58, e.type === 'jump' ? 1.22 : 0.82).connect(out)
        break
    }
  }
  return ctx.startRendering()
}

export function soundtrack(world: World) {
  let ctx: AudioContext | undefined, source: AudioBufferSourceNode | undefined, volume: GainNode | undefined
  let track: AudioBuffer | undefined,
    selected: Replay,
    offset = 0
  function stop() {
    source?.stop()
    source = undefined
  }
  async function load(r: Replay) {
    selected = r
    stop()
    track = undefined
    if (ctx) {
      const result = await mix(r, world)
      if (selected === r) track = result
    }
  }
  return {
    load,
    async enable() {
      if (!ctx) {
        ctx = new AudioContext()
        volume = ctx.createGain()
        volume.connect(ctx.destination)
        await ctx.resume()
        await load(selected)
      }
    },
    volume(v: number) {
      if (volume) volume.gain.value = v
    },
    sync(t: number, playing: boolean, speed: number) {
      if (!ctx || !track) return
      if (!playing) {
        if (t < selected.frames.t.at(-1)!) stop()
        return
      }
      if (
        source &&
        source.playbackRate.value === speed &&
        Math.abs((ctx.currentTime - offset) * speed - t) < 0.075
      )
        return
      stop()
      source = ctx.createBufferSource()
      source.buffer = track
      source.playbackRate.value = speed
      source.connect(volume!)
      source.start(0, t)
      offset = ctx.currentTime - t / speed
    },
  }
}
