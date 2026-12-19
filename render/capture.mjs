import { createServer } from 'vite'
import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, unlink } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import assert from 'node:assert/strict'
const {
  values: { world, out, gl, only, short },
  positionals: [mode],
} = parseArgs({
  options: {
    world: { type: 'string', default: 'default' },
    out: { type: 'string', default: 'preview' },
    short: { type: 'boolean' },
    gl: { type: 'boolean' },
    only: { type: 'string' },
  },
  allowPositionals: true,
})
const hud = mode === 'phone' || mode === 'desktop'
const reel = mode === 'reels'
const server = await createServer({ server: { port: 0, host: '127.0.0.1' }, logLevel: 'error' })
await server.listen()
const browser = await chromium.launch({ channel: 'chrome' })
const errors = []
try {
  const page = await browser.newPage({
    viewport:
      mode === 'phone'
        ? { width: 390, height: 720 }
        : mode === 'test'
          ? { width: 1440, height: 900 }
          : reel
            ? { width: 480, height: 270 }
            : { width: 768, height: 432 },
  })
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
    if (m.type() !== 'debug') console.log(m.text().slice(0, 300))
  })
  await page.goto(
    server.resolvedUrls.local[0] + '?capture&world=' + encodeURIComponent(world) + (gl ? '&gl' : ''),
  )
  await page.addStyleTag({ content: 'main{position:fixed!important;inset:0;width:100vw;height:100vh}' })
  await page.waitForFunction(() => window.studio !== undefined)
  const paths = await page.evaluate(() => studio.paths)
  if (mode === 'sound') {
    await mkdir(out, { recursive: true })
    for (const path of paths) {
      const name = path.split('/').pop().split('.')[0] + '.mp4'
      const pcm = await page.evaluate(async (path) => {
        const audio = await studio.mix(await studio.open(path))
        const left = audio.getChannelData(0),
          right = audio.getChannelData(1)
        const samples = new Int16Array(audio.length * 2)
        for (let i = 0; i < audio.length; i++) {
          samples[i * 2] = Math.max(-1, Math.min(1, left[i])) * 32767
          samples[i * 2 + 1] = Math.max(-1, Math.min(1, right[i])) * 32767
        }
        const bytes = new Uint8Array(samples.buffer)
        let result = ''
        for (let i = 0; i < bytes.length; i += 32768)
          result += String.fromCharCode(...bytes.subarray(i, i + 32768))
        return btoa(result)
      }, path)
      const ff = spawn(
        'ffmpeg',
        [
          '-v',
          'error',
          '-y',
          '-i',
          'preview/effects/' + name,
          '-f',
          's16le',
          '-ar',
          '24000',
          '-ac',
          '2',
          '-i',
          '-',
          '-vf',
          'tpad=stop_mode=clone:stop_duration=0.8',
          '-c:v',
          'libx264',
          '-preset',
          'fast',
          '-crf',
          '26',
          '-c:a',
          'aac',
          '-b:a',
          '96k',
          '-movflags',
          '+faststart',
          out + '/' + name,
        ],
        { stdio: ['pipe', 'inherit', 'inherit'] },
      )
      ff.stdin.end(Buffer.from(pcm, 'base64'))
      assert.deepEqual(await once(ff, 'close'), [0, null])
      console.log(name)
    }
  } else if (mode === 'test') {
    // Probe the actual surfaces in millimetres, including open water between the lips.
    const { Group, Raycaster, Vector3 } = await import('three/webgpu')
    const { course } = await server.ssrLoadModule('/course.ts')
    const { default: pack } = await import('../worlds/default/world.json', { with: { type: 'json' } })
    const root = new Group()
    course(
      root,
      {
        deck: { top_z: 0.03, half_width: 0.22, runup: 0.35, runout: 0.3 },
        water_z: 0,
        finish_x: 1.6,
        seed: 0,
        segments: [
          { type: 'slope', length: 0.5, size: 0.2, walls: 0.03 },
          { type: 'gap', length: 0.25, size: 0.04 },
          { type: 'slick', length: 0.5, rate: 0.08 },
        ],
      },
      pack,
    )
    root.updateMatrixWorld()
    const height = (x, y = 0) => {
      const ray = new Raycaster(new Vector3(x, y, 1), new Vector3(0, 0, -1))
      return Math.round(ray.intersectObject(root)[0].point.z * 1000)
    }
    assert.deepEqual(
      [height(0.6), height(0.6, 0.214), height(0.98), height(1.3, 0.15), height(1.3, -0.15), height(1.75)],
      [80, 111, 0, 182, 158, 170],
    )
    const dock = { cm: [-675, -2533, 113], up: [0, 0, 1] }
    assert.deepEqual(
      await page.evaluate(async () => (await import('/island/peak.test.ts')).checkMountain()),
      {
        blocked: [],
        ride: [dock, { cm: [5, -1547, 429], up: [0, 0, 1] }, { cm: [685, -561, 885], up: [0, 0, 1] }, dock],
      },
    )
    const mismatches = await page.evaluate(async () => {
      const { app, paths, open } = studio,
        failures = []
      for (const path of paths) {
        const r = await open(path)
        for (const f of [0, Math.floor(r.frames.t.length / 2), r.frames.t.length - 1]) {
          app.seek(r.frames.t[f])
          const expected = r.ducks.map((d, i) =>
            d.bodies.map((name, j) => [name, r.frames.ducks[i][f].slice(j * 7, j * 7 + 7)]),
          )
          const actual = app.bodies.map((row) =>
            row.map((o) => {
              const inverse = o.parent.matrixWorld.clone().invert(),
                m = inverse.multiply(o.matrixWorld)
              const p = o.position.clone(),
                q = o.quaternion.clone()
              m.decompose(p, q, o.scale.clone())
              return [o.name, [...p.toArray(), q.w, q.x, q.y, q.z]]
            }),
          )
          for (let i = 0; i < expected.length; i++)
            for (let j = 0; j < expected[i].length; j++) {
              const [name, a] = expected[i][j],
                [drawn, b] = actual[i][j]
              const v = app.bodies[i][j].position.clone()
              const q = app.bodies[i][j].quaternion.clone(),
                read = (x) => q.clone().set(x[4], x[5], x[6], x[3]).normalize()
              if (!(
                name === drawn &&
                v.fromArray(a).distanceTo(v.clone().fromArray(b)) <= 1e-4 &&
                read(a).angleTo(read(b)) <= 1e-4
              ))
                failures.push({ path, f, name, a, b })
            }
        }
      }
      return failures
    })
    assert.deepEqual(mismatches, [])
    const aligned = await page.evaluate(async () => {
      const { app, paths, open } = studio
      const run = await open(paths[0]),
        delayed = structuredClone(run)
      delayed.frames.t = delayed.frames.t.map((t) => t + 2)
      delayed.events.forEach((e) => (e.t += 2))
      app.load([run, delayed])
      app.seek(3.7)
      return app.bodies.map((row) =>
        row.map((o) => [o.name, ...o.matrixWorld.elements.map((x) => +x.toFixed(7))]),
      )
    })
    assert.deepEqual(aligned, [aligned[0], aligned[0]])
    console.log(
      '1440x900 fps',
      await page.evaluate(async () => {
        const { app, open, paths } = studio
        await open(paths.find((p) => p.endsWith('three-duck-race.replay.json')))
        const start = performance.now()
        for (let i = 0; i < 180; i++) {
          await new Promise(requestAnimationFrame)
          app.seek(1 + i / 60)
        }
        return 180000 / (performance.now() - start)
      }),
    )
  } else {
    await mkdir(out, { recursive: true })
    const fps = hud || reel ? 15 : 30
    const turn = mode === 'turntable'
    for (const variant of turn ? ['yellow', 'blue', 'purple', 'gray'] : [''])
      for (const path of paths) {
        const name = path.split('/').pop().split('.')[0]
        if (only && only !== name) continue

        const [duration, start] = await page.evaluate(
          async ([path, turn, variant, short, reel, hud]) => {
            const { app, open } = studio
            const r = await open(path)
            if (turn) {
              const copy = structuredClone(r)
              copy.ducks[0].color = variant
              app.load([copy])
            }
            app.setCamera(turn ? 'orbit' : r.ducks.length > 1 ? 'auto' : 'side')
            if (turn) {
              const row = app.bodies[0]
              for (const o of row[0].parent.children) o.visible = row.includes(o)
              app.seek(0.5)
              app.orbit.target
                .copy(app.bodies[0][0].position)
                .applyQuaternion(app.bodies[0][0].parent.quaternion)
            }
            if (reel) {
              app.setCamera('auto')
              return [app.directedDuration, 0]
            }
            if (hud) return [6, Math.max(0, app.duration - 4.6)]
            if (!short || turn) return [turn ? 4 : app.duration, 0]
            const action = r.events.find((e) =>
              ['hit', 'jump', 'finish', 'fall', 'splash', 'timeout'].includes(e.type),
            )
            const start = Math.max(0, Math.min(app.duration - 3, (action?.t ?? 2) - 1.5))
            return [Math.min(3, app.duration), start]
          },
          [path, turn, variant, short, reel, hud],
        )
        const output = out + '/' + (turn ? 'duck-' + variant : name) + '.mp4'
        const ff = spawn(
          'ffmpeg',
          [
            '-loglevel',
            'error',
            '-y',
            '-f',
            'image2pipe',
            '-framerate',
            String(fps),
            '-vcodec',
            'mjpeg',
            '-i',
            '-',
            '-c:v',
            'libx264',
            '-pix_fmt',
            'yuv420p',
            '-preset',
            'fast',
            '-crf',
            reel ? '29' : hud || short ? '26' : '21',
            '-movflags',
            '+faststart',
            reel ? output + '.part.mp4' : output,
          ],
          { stdio: ['pipe', 'inherit', 'inherit'] },
        )
        const exit = once(ff, 'close')
        for (let f = 0; f <= Math.ceil(fps * duration); f++) {
          const data = await page.evaluate(
            ([t, turn, reel, hud]) => {
              const { app, canvas } = studio
              if (turn) {
                const a = (Math.PI * t) / 2
                app.camera.position.copy(app.orbit.target)
                app.camera.position.x += 0.47 * Math.cos(a)
                app.camera.position.z += 0.47 * Math.sin(a)
                app.camera.position.y += 0.135
                app.orbit.update()
              }
              if (reel) app.seekDirected(t)
              else app.seek(turn ? 0.5 : t)
              return (hud || app.bodies.length > 1 ? app.snapshot() : canvas)
                .toDataURL('image/jpeg', 0.94)
                .split(',')[1]
            },
            [start + f / fps, turn, reel, hud],
          )
          if (!ff.stdin.write(Buffer.from(data, 'base64'))) await once(ff.stdin, 'drain')
        }
        ff.stdin.end()
        assert.deepEqual(await exit, [0, null])
        if (reel) {
          const loop = spawn(
            'ffmpeg',
            [
              '-v',
              'error',
              '-y',
              '-stream_loop',
              '-1',
              '-i',
              output + '.part.mp4',
              '-t',
              '60',
              '-c',
              'libx264',
              '-preset',
              'fast',
              '-crf',
              '28',
              '-movflags',
              '+faststart',
              output,
            ],
            { stdio: 'inherit' },
          )
          assert.deepEqual(await once(loop, 'close'), [0, null])
          await unlink(output + '.part.mp4')
        }
        console.log(output)
        if (turn) break
      }
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
