// Renders a turntable MP4 of every model in a world pack, or of the duck.
//
//   pnpm render:turntable --world pool-party            every models/*.glb in the pack
//   pnpm render:turntable --world default --duck        the four duck colour variants
//
// Options: --only <file.glb,...>  --out <dir>  --size 720  --seconds 6  --fps 30
// The camera swings above and below its usual height on the way round, so a model that
// was only finished on its camera side shows it.

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { dataUrlBytes, parseArgs, repoDir, startCapture } from './lib/capture.mjs'

const args = parseArgs(process.argv.slice(2), { world: 'default', size: '720', seconds: '6', fps: '30', backend: 'webgl2' })
const size = Number(args.size)
const frames = Math.round(Number(args.seconds) * Number(args.fps))
const modelDir = join(repoDir, 'worlds', args.world, 'models')
const out = resolve(args.out ?? (args.duck ? join(repoDir, 'render/preview') : join(repoDir, 'worlds', args.world, 'preview')))
mkdirSync(out, { recursive: true })

let subjects = args.duck
  ? ['yellow', 'blue', 'purple', 'gray'].map((color) => ({ subject: `duck:${color}`, file: `turntable-duck-${color}.mp4` }))
  : (existsSync(modelDir) ? readdirSync(modelDir) : []).filter((file) => file.endsWith('.glb')).sort()
      .map((file) => ({ subject: `models/${file}`, file: `turntable-${basename(file, '.glb')}.mp4` }))
if (args.only) subjects = subjects.filter(({ subject }) => args.only.split(',').some((name) => subject.endsWith(name)))
if (subjects.length === 0) {
  console.error(`nothing to render: ${args.duck ? 'no duck' : `no .glb in ${modelDir}`}`)
  process.exit(1)
}

const capture = await startCapture()
const queue = [...subjects]
async function worker() {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const page = await capture.browserPage(`${capture.origin}/turntable.html?width=${size}&height=${size}&backend=${args.backend}`, size, size)
    await page.waitForFunction(() => Boolean(window.turntable))
    await page.evaluate(([world, subject]) => window.turntable.load(world, subject), [args.world, job.subject])
    const ffmpeg = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', args.fps, '-i', '-', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '27', '-movflags', '+faststart', join(out, job.file)], { stdio: ['pipe', 'inherit', 'inherit'] })
    const done = new Promise((ok, fail) => ffmpeg.on('close', (code) => (code === 0 ? ok() : fail(new Error(`ffmpeg exited with ${code}`)))))
    for (let f = 0; f < frames; f++) {
      const url = await page.evaluate((turn) => window.turntable.frame(turn), f / frames)
      await new Promise((ok) => ffmpeg.stdin.write(dataUrlBytes(url), ok))
    }
    ffmpeg.stdin.end()
    await done
    await page.close()
    console.log(job.file)
  }
}
await Promise.all(Array.from({ length: Math.min(3, subjects.length) }, worker))
await capture.close()
console.log(`${subjects.length} turntables in ${out}`)
