// Renders one short MP4 per fixture replay from fixed cameras.
//
//   pnpm render:fixtures --world default --out ../worlds/default/preview
//
// Options: --only <name,name>  --size 960x540  --fps 30  --max-seconds 14  --jobs 3
//          --quality high|low  --backend webgl2|auto  --stills (also write a PNG per shot)
//
// Frames are drawn at exact replay times (seek, draw, read), so the videos are the same on a
// slow machine as on a fast one. Needs ffmpeg on PATH and a Chromium (CHROMIUM_PATH, or an
// installed Chrome).

import { spawn } from 'node:child_process'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { dataUrlBytes, parseArgs, repoDir, startCapture } from './lib/capture.mjs'

const args = parseArgs(process.argv.slice(2), {
  world: 'default', size: '960x540', fps: '30', 'max-seconds': '14', jobs: '3', quality: 'high', backend: 'webgl2',
})
const [width, height] = args.size.split('x').map(Number)
const fps = Number(args.fps)
const maxSeconds = Number(args['max-seconds'])
const out = resolve(args.out ?? join(repoDir, 'worlds', args.world, 'preview'))
mkdirSync(out, { recursive: true })

const all = readdirSync(join(repoDir, 'astra/fixtures')).filter((file) => file.endsWith('.replay.json')).map((file) => file.replace('.replay.json', '')).sort()
const names = args.only ? all.filter((name) => args.only.split(',').includes(name)) : all

const DECISIVE = new Set(['jump', 'land', 'hit', 'fall', 'splash', 'finish', 'timeout'])
const EVENT_CAMERA = { jump: 'side', land: 'side', hit: 'side', fall: 'side', splash: 'side', finish: 'chase', timeout: 'overhead' }

/**
 * The shots of a fixture's video: [from, to, camera] in replay seconds. A short replay is
 * shown whole; a long one keeps its opening and the moments around each decisive event.
 */
function shotList(duration, events) {
  const shots = [[0, Math.min(1.6, duration), 'wide']]
  const decisive = events.filter((event) => DECISIVE.has(event.type))
  if (duration <= maxSeconds) {
    let cursor = shots[0][1]
    for (const event of decisive) {
      const from = Math.max(cursor, event.t - 1.6)
      if (from > cursor) shots.push([cursor, from, 'chase'])
      const to = Math.min(duration, Math.max(event.t + 1.8, from))
      if (to > from) shots.push([from, to, EVENT_CAMERA[event.type]])
      cursor = Math.max(cursor, to)
    }
    if (cursor < duration) shots.push([cursor, duration, decisive.length ? 'overhead' : 'chase'])
    return shots
  }
  let budget = maxSeconds - 1.6 - 2.5
  shots.push([1.6, 4.1, 'chase'])
  let cursor = 4.1
  for (const event of decisive.slice(-Math.max(1, Math.floor(budget / 3.4)))) {
    const from = Math.max(cursor, event.t - 1.8)
    const to = Math.min(duration, event.t + 1.6)
    if (to <= from) continue
    shots.push([from, to, EVENT_CAMERA[event.type]])
    cursor = to
  }
  if (decisive.length === 0) shots.push([duration / 2, duration / 2 + budget, 'side'])
  return shots
}

function encoder(file) {
  const ffmpeg = spawn('ffmpeg', [
    '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '27', '-preset', 'medium', '-movflags', '+faststart', file,
  ], { stdio: ['pipe', 'inherit', 'inherit'] })
  const done = new Promise((resolveDone, reject) => {
    ffmpeg.on('error', reject)
    ffmpeg.on('close', (code) => (code === 0 ? resolveDone() : reject(new Error(`ffmpeg exited with ${code}`))))
  })
  return { write: (bytes) => new Promise((ok) => ffmpeg.stdin.write(bytes, ok)), end: () => (ffmpeg.stdin.end(), done) }
}

const capture = await startCapture()
const queue = [...names]
const failures = []
const report = []

async function worker() {
  for (let name = queue.shift(); name; name = queue.shift()) {
    const started = Date.now()
    const { page, errors } = await capture.page(width, height, args.backend)
    try {
      const info = await page.evaluate(([world, fixture, quality]) => window.capture.load(world, [fixture], quality), [args.world, name, args.quality])
      const shots = shotList(info.duration, info.events)
      const video = encoder(join(out, `${name}.mp4`))
      let frames = 0
      for (const [index, [from, to, camera]] of shots.entries()) {
        const count = Math.max(1, Math.round((to - from) * fps))
        for (let f = 0; f < count; f++) {
          const url = await page.evaluate(([t, cam]) => window.capture.frame(t, cam), [from + f / fps, camera])
          await video.write(dataUrlBytes(url))
          frames++
        }
        if (args.stills) {
          const still = await page.evaluate(([t, cam]) => window.capture.frame(t, cam, false, 'image/png'), [(from + to) / 2, camera])
          writeFileSync(join(out, `${name}-${index}-${camera}.png`), dataUrlBytes(still))
        }
      }
      await video.end()
      const real = errors.filter((text) => !text.includes('favicon'))
      if (real.length) failures.push(`${name}: ${real.length} console error(s): ${real[0]}`)
      report.push(`${name}: ${frames} frames, ${shots.length} shots, ${info.backend}, ${((Date.now() - started) / 1000).toFixed(0)} s`)
      console.log(report[report.length - 1])
    } catch (error) {
      failures.push(`${name}: ${error.message}`)
    } finally {
      await page.close()
    }
  }
}

await Promise.all(Array.from({ length: Math.min(Number(args.jobs), names.length) }, worker))
await capture.close()
if (failures.length) {
  console.error(`\n${failures.length} fixture(s) failed:\n  ${failures.join('\n  ')}`)
  process.exit(1)
}
console.log(`\n${names.length} videos in ${out}`)
