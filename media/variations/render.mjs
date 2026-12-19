// From the repo root: node media/variations/render.mjs [v01-triptych ...]
// Requires render/'s dependencies, Chrome and ffmpeg.
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { mkdir, writeFile, rm, stat } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { setup } from './studio.mjs'
const require = createRequire(resolve('render/package.json'))
const { chromium } = require('playwright')
const { createServer } = require('vite')
const edits = {
  'v01-triptych': [
    13.5,
    10.3,
    'Three checkpoints share a clock, with a cut to the timeout.',
    'Can you see where the three runs diverge?',
  ],
  'v02-ghost-parade': [
    12.5,
    9.95,
    'Eleven runs share the ice. The highest scoring duck stays solid.',
    'Can you follow the leaders through the pack?',
  ],
  'v03-evolution-cut': [
    13,
    9.8,
    'At the fall, hold the clock and advance through the training rounds.',
    'Does the switch from falling to stalling to finishing read clearly?',
  ],
  'v04-wipeout-reel': [
    13.5,
    1.5,
    'A slow-motion beat for each failure, then a finish on Glacier Slide.',
    'Does the change of course make the payoff clear?',
  ],
  'v05-score-climb': [
    13,
    11.5,
    'A chart of mean points across three ice courses drives the checkpoint cuts.',
    'Can you follow both the dip in points and the recovery?',
  ],
  'v06-level-grid': [
    15,
    14.4,
    'Eight courses at once, with the closing seconds of each run aligned in two heats.',
    'Are the eight outcomes and the change in total clear on a small screen?',
  ],
  'v07-slider-wipe': [
    12,
    6.97,
    'One fixed camera wipes between two pilots on the same sweeper clock.',
    'Can you see how their timing differs as the wipe passes?',
  ],
  'v08-path-traces': [
    14,
    10.75,
    'Recorded trunk paths build up over a plan view, then cut to ice level.',
    'Can you distinguish the stall point from the paths that reach the finish?',
  ],
  'v09-broadcast': [
    15.5,
    5.3,
    'A replay booth breaks down the first fall, then follows the last checkpoint.',
    'Do the arrows explain the fall without hiding the feet?',
  ],
  'v10-vertical-short': [
    10.5,
    7.6,
    'A vertical three-beat edit moves from fall to stall to finish.',
    'Can you read the whole story muted on a phone?',
  ],
}
const args = process.argv.slice(2)
const stills = args.includes('--stills')
const ids = args.filter((x) => x !== '--stills')
for (const id of ids) assert(Object.hasOwn(edits, id), id)
const server = await createServer({
  root: resolve('render'),
  server: { host: '127.0.0.1', port: 0, fs: { allow: [resolve('.')] } },
  logLevel: 'error',
})
await server.listen()
const browser = await chromium.launch({ channel: 'chrome' })
try {
  for (const id of ids.length ? ids : Object.keys(edits)) {
    const [length, cover, idea, judge] = edits[id]
    const dir = stills ? 'render/dist/tv/' + id : 'media/variations/' + id
    await mkdir(dir, { recursive: true })
    console.log(new Date().toISOString(), id)
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    // Avoid booting the interactive viewer with its default replay.
    await page.route('**/studio.html', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }),
    )
    await page.goto(server.resolvedUrls.local[0] + 'studio.html')
    const fixtures = await page.evaluate(setup, { id, length, root: resolve('.') })
    const base = dir + '/' + id
    const enc = stills
      ? null
      : spawn(
          'ffmpeg',
          [
            '-v',
            'error',
            '-y',
            '-f',
            'image2pipe',
            '-framerate',
            '30',
            '-vcodec',
            'mjpeg',
            '-i',
            '-',
            '-c:v',
            'libx264',
            '-pix_fmt',
            'yuv420p',
            '-preset',
            'veryfast',
            '-crf',
            '17',
            '-maxrate',
            '5700k',
            '-bufsize',
            '4200k',
            '-threads',
            '4',
            base + '.tmp.mp4',
          ],
          { stdio: ['pipe', 'inherit', 'inherit'] },
        )
    const done = enc && once(enc, 'exit')
    const frames = stills
      ? [0.25, length * 0.36, cover, length - 1, length + 0.8].map((t) => Math.round(t * 30))
      : Array.from({ length: (length + 2.5) * 30 }, (_, i) => i)
    for (const f of frames) {
      const best = f === Math.round(cover * 30)
      const { image, poster } = await page.evaluate(([frame, best]) => window.paint(frame, best), [f, best])
      const bytes = Buffer.from(image, 'base64')
      if (stills) await writeFile(dir + '/' + f + '.jpg', bytes)
      else if (!enc.stdin.write(bytes)) await once(enc.stdin, 'drain')
      if (best) await writeFile(dir + '/cover.jpg', Buffer.from(poster, 'base64'))
    }
    if (enc) {
      enc.stdin.end()
      assert.equal((await done)[0], 0)
      await writeFile(base + '.pcm', Buffer.from(await page.evaluate(() => window.audio()), 'base64'))
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-y',
        '-i',
        base + '.tmp.mp4',
        '-f',
        's16le',
        '-ar',
        '24000',
        '-ac',
        '2',
        '-i',
        base + '.pcm',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-movflags',
        '+faststart',
        base + '.mp4',
      ])
      await rm(base + '.tmp.mp4')
      await rm(base + '.pcm')
      assert((await stat(base + '.mp4')).size < 15000000)
      await writeFile(
        dir + '/NOTES.md',
        [
          idea,
          'Fixtures under `astra/fixtures/training/` — ' + fixtures.map((s) => '`' + s + '`').join(', '),
          judge,
        ]
          .map((line) => '- ' + line)
          .join('\n') + '\n',
      )
    }
    await page.close()
    assert.deepEqual(errors, [])
  }
} finally {
  await browser.close()
  await server.close()
}
