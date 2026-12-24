// Run from the repository root after tools/build_site.sh.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
const fromRender = createRequire(new URL('../render/package.json', import.meta.url))
const { chromium } = fromRender('playwright')
const { preview } = fromRender('vite')

const server = await preview({
  configFile: false,
  build: { outDir: 'dist/site' },
  preview: { host: '127.0.0.1', port: 0 },
})
// CHROME=/path/to/chromium runs the check where Chrome itself is not installed.
const browser = await chromium.launch(
  process.env.CHROME
    ? { executablePath: process.env.CHROME, args: ['--enable-unsafe-swiftshader'] }
    : { channel: 'chrome' },
)
try {
  const url = server.resolvedUrls.local[0]
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  // Check against the bundled sample board, not the live race server.
  await page.route('https://jjwilkin-microduck-wipeout-arena.hf.space/**', (route) => route.abort())
  await page.goto(url + '?run=replays/highlights/hits-but-finishes.replay.json&manual=1')
  await page.waitForFunction(() => window.wipeout?.app.duration > 0)
  await page.click('#train')
  await page.click('#copyPrompt')
  await page.getByText('Copied', { exact: true }).waitFor()
  assert.equal(
    await page.evaluate(() => navigator.clipboard.readText()),
    await readFile('starter/PROMPT.md', 'utf8'),
  )
  await page.goBack()
  await page.waitForFunction(() => window.wipeout?.app.duration > 0)
  await page.click('#events .hit')
  await page.keyboard.press('2')
  assert.deepEqual(
    await page.evaluate(() => ({
      course: document.querySelector('#now').textContent,
      markers: Array.from(document.querySelectorAll('#markers i'), (e) => e.className),
      camera: document.querySelector('#camera [aria-pressed=true]').textContent,
      paused: !window.wipeout.app.playing,
      width: document.documentElement.scrollWidth,
    })),
    {
      course: 'Wipeout Alley',
      markers: ['hit', 'hit', 'finish'],
      camera: 'chase',
      paused: true,
      width: 390,
    },
  )
  await page.click('[data-tab=ducks]')
  await page.selectOption('#sense', 'no-course')
  assert.deepEqual(
    await page
      .locator('#entries a')
      .evaluateAll((rows) => rows.map((a) => new URL(a.href).searchParams.get('id'))),
    [
      'someone/microduck-zoomer',
      'another/terrain-trotter',
      'house/straight-line',
      'oops/broken-duck',
      'fresh/just-published',
    ],
  )
  await page.click('#try')

  const driver = page.locator('#driver')
  const course = async () => {
    // Loading MuJoCo, the scene and the policies takes over 30 s on a busy CI runner.
    await driver.locator('#go:enabled').waitFor({ timeout: 90_000 })
    return [
      await page.evaluate(() => window.splashGame.sim.course.name),
      await driver.locator('#courseTitle').textContent(),
    ]
  }
  assert.deepEqual(await course(), ['course-d2-s101', 'Wipeout Alley'])
  assert.equal(
    await driver.evaluate((panel) => getComputedStyle(panel).getPropertyValue('--ink').trim()),
    '#103654',
  )
  await driver.locator('#map').click()
  await page.getByText('World 01 · Live local races', { exact: true }).waitFor()
  const canvas = await page.locator('#ocean').elementHandle()
  // Both cups share a canvas, with a different live race and driving route per world.
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: 'Reset Pool Party Island view' }).click()
  const islandURL = page.url()
  // Switching pilots and worlds must work without a second physics download.
  await page.route('**/play/mujoco.wasm', (route) => route.abort())
  // A failed download must leave Trail selected. Retry once and reuse the engine in Snow Peak.
  let downloads = 0
  await page.route('**/pilot-runtime-*.gz', (route) =>
    ++downloads === 1 ? route.fulfill({ status: 503 }) : route.continue(),
  )
  await page.click('#swapDuck')
  await page.click('[data-list="pilots"]')
  await page.getByRole('button', { name: 'Race Course Pilot', exact: true }).click()
  await page.getByText('Could not load the pilot engine. Tap a pilot to retry.', { exact: true }).waitFor()
  assert.equal(await page.textContent('#activeDuck'), 'Trail')
  await page.click('[data-list="mine"]')
  await page.setInputFiles('#modelFiles', [
    'starter/examples/course-pilot/manifest.json',
    'starter/examples/course-pilot/duck.onnx',
  ])
  await page.waitForSelector('#picker', { state: 'hidden', timeout: 60000 })
  await page.locator('body[data-mode=follow] #back').click()
  await page.click('#visitPeak')
  await page.getByText('World 02 · Live local races', { exact: true }).waitFor({ timeout: 90000 })
  await page.getByRole('button', { name: 'Switch pilot Course Pilot', exact: true }).waitFor()
  assert.equal(downloads, 2)
  await page.unroute('**/play/mujoco.wasm')
  assert.deepEqual(await page.locator('#world, #worldName, #activeDuck').allTextContents(), [
    'World 02 · Live local races',
    'Snow Peak',
    'Course Pilot',
  ])
  await page.click('#night')
  assert.deepEqual(
    await page
      .locator('#lighting button')
      .evaluateAll((buttons) => buttons.map((b) => [b.id, b.getAttribute('aria-pressed')])),
    [
      ['day', 'false'],
      ['night', 'true'],
    ],
  )
  await page.click('#prev')
  await page.click('#go')
  await page.waitForSelector('body[data-mode=follow]')
  // Inspect a recording without replacing a live follow camera or its local model.
  await page.click('#scores')
  await page.click('#studio')
  const studio = page.frameLocator('#workspace iframe')
  await studio.locator('#camera button[aria-pressed=true]').waitFor({ timeout: 60000 })
  await studio.getByRole('button', { name: 'chase', exact: true }).click()
  assert.equal(await studio.locator('#camera [aria-pressed=true]').textContent(), 'chase')
  await page.click('#dock #scores')
  // Duck TV must reuse the island model and play compact clips without full downloads.
  const fullAssets = /\/(duck\/microduck\.glb|replays\/highlights\/[^/]+\.replay\.json)$/
  await page.route(fullAssets, (route) => route.abort())
  await page.getByRole('button', { name: 'Duck TV', exact: true }).click()
  const tv = page.frameLocator('#workspace iframe[data-keep=replays]')
  const clip = () => tv.locator('#badge span, #pilot, #course').allTextContents()
  await tv.locator('#full').waitFor({ timeout: 60000 })
  assert.deepEqual(await clip(), ['Wipeout', 'Straight Line', 'Swing Ball · Fell at 5.24 s'])
  // Without an arena, the reel must still advance to a different duck and a finish.
  await tv.getByText('Flat sprint · Finished in 4.56 s', { exact: true }).waitFor({ timeout: 30000 })
  await tv.getByRole('button', { name: 'Pause', exact: true }).click()
  assert.deepEqual(await clip(), ['Fast finish', 'Scripted', 'Flat sprint · Finished in 4.56 s'])
  await page.unroute(fullAssets)
  await tv.locator('#full').click()
  await page.frameLocator('#workspace iframe:not([hidden])').locator('#view canvas').first().waitFor()
  await page.getByRole('button', { name: 'Back to Duck TV' }).click()
  await tv.getByRole('button', { name: 'Play', exact: true }).waitFor()
  assert.deepEqual(
    await page
      .locator('#dock [aria-current], #panelTitle')
      .evaluateAll((nodes) => nodes.map((n) => (n.id === 'panelTitle' ? n.textContent : n.id))),
    ['Duck TV', 'replays'],
  )
  await page.click('#worldTab')
  await page.waitForSelector('body[data-mode=map] #go')
  assert.deepEqual(
    await page.evaluate(() => ({
      mode: document.body.dataset.mode,
      gate: document.querySelector('#watching').textContent,
      pilot: document.querySelector('#activeDuck').textContent,
      tab: document.querySelector('#dock [aria-current]')?.id,
      overlays: document.querySelectorAll('dialog[open]').length,
    })),
    { mode: 'map', gate: '08 · Summit Run', pilot: 'Course Pilot', tab: 'worldTab', overlays: 0 },
  )
  await page.click('#drive')
  assert.deepEqual(await course(), ['peak-summit-run', 'Summit Run'])
  await driver.locator('#next').click()
  await page.waitForFunction(() => window.splashGame.sim.course.name === 'peak-base-camp')
  assert.deepEqual(await course(), ['peak-base-camp', 'Base Camp'])
  // The island updates the course selector on its next rendered frame.
  await driver
    .locator('#mountainCourse option:checked[value="peak-base-camp"]')
    .waitFor({ state: 'attached' })
  assert.equal(await driver.locator('#mountainCourse').inputValue(), 'peak-base-camp')
  await driver.locator('#map').click()
  await page.click('#visitPeak')
  await page.waitForSelector('body[data-world=pool-party][data-mode=map]')
  assert.equal(page.url(), islandURL)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Leaderboard' }).click()
  await page.locator('#entries summary').first().waitFor()
  assert.equal(await page.locator('#seasonTitle').textContent(), 'Season 1 · Preview')
  await page.click('#close')
  // The map, skill labels and comparison must all reflect the arena's separate overall ranking.
  const duck = JSON.parse(await readFile('astra/fixtures/site/ducks.json', 'utf8')).ducks[0]
  const stats = {
    attempts: 1,
    completion_pct: 100,
    avg_finish_s: 12,
    total_finish_s: 12,
    falls: 0,
    falls_per_run: 0,
  }
  await page.route('**/api/overall', (route) =>
    route.fulfill({
      json: {
        season: { name: 'Sprint', courses: 1 },
        ducks: [
          {
            ...duck,
            name: 'Glider',
            house: false,
            senses: ['camera', 'surface'],
            camera: 'depth',
            gear: ['skates'],
            used: ['skates', 'walk'],
            finished: 1,
            fell: 0,
            splashed: 0,
            timed_out: 0,
            rank: 1,
            points: 118,
            progress: { done: 1, total: 1 },
          },
        ],
        overall: {
          rankings: [
            { ...stats, id: duck.id, rank: 1, score: 92, results: [{ outcome: 'finished', time_s: 12 }] },
          ],
          courses: [{ ...stats, title: 'Season course 1' }],
        },
      },
    }),
  )
  await page.click('#leaders')
  const leader = page.locator('#entries .competitor > summary').first()
  await leader.getByText('Glider', { exact: true }).waitFor()
  assert.deepEqual(
    await page.locator('#entries :is(summary, .totals, .badges, .raceActions):visible').allTextContents(),
    ['1Glider@' + duck.author + '92.00'],
  )
  await leader.click()
  await page.click('.comparison summary')
  assert.deepEqual(
    {
      podium: await page.locator('#podium > span > *').allTextContents(),
      controls: await page.locator('#entries .badges > *').allTextContents(),
      metrics: await page.locator('#entries .totals dd').allTextContents(),
      courses: await page.locator('.comparison tbody tr > *').allTextContents(),
    },
    {
      podium: ['1', 'Glider', '92.00'],
      controls: [
        'Depth camera',
        'Surface grip',
        'Pilot',
        '↔ Walk',
        '» Run',
        '↗ Jump',
        '⛸ Skate',
        'Gear · Skates',
        'Used in races · blades down, walk',
      ],
      metrics: ['100%', '12.00 s', '0', '0'],
      courses: ['#1', '12.00 s', '100%', '12.00 s', '0'],
    },
  )
  await page.click('#worldTab')
  await page.getByRole('button', { name: 'Course 1 · Spin Pier' }).click()
  assert.deepEqual(
    await page.locator('#dock > button:visible').evaluateAll((buttons) => buttons.map((b) => b.id)),
    ['worldTab', 'scores', 'replays', 'more'],
  )
  await page.locator('#mission #drive').click()
  assert.deepEqual(await course(), ['drill-turntable-d1', 'Spin Pier'])
  await driver.locator('#go').click()
  await page.keyboard.down('w')
  await page.waitForFunction(() => window.splashGame.frame.frames.t.at(-1) > 0.12)
  await page.keyboard.up('w')
  await driver.locator('#next').click()
  await page.waitForFunction(() => window.splashGame.sim.course.name === 'drill-steps-d1')
  assert.deepEqual(await course(), ['drill-steps-d1', 'Coral Steps'])
  assert.equal(await canvas.evaluate((c) => c === document.querySelector('#ocean')), true)
  // A shared highlight opens the same mobile dock, with a one-tap exit to the map.
  await page.goto(url + 'tv.html')
  await tv.locator('#full').waitFor({ timeout: 60000 })
  assert.deepEqual(
    await page
      .locator('#dock > button:visible')
      .evaluateAll((buttons) => buttons.map((b) => [b.innerText.trim(), b.getAttribute('aria-current')])),
    [
      ['World', null],
      ['Ranks', null],
      ['Duck TV', 'page'],
      ['More', null],
    ],
  )
  await page.click('#worldTab')
  await page.locator('body[data-mode=map] #go').waitFor()
  // A new server run must take over the idle highlight, including its result and profile.
  const sample = JSON.parse(await readFile('astra/fixtures/site/live.json', 'utf8'))
  await page.route('**/api/live', (route) => route.fulfill({ json: sample }))
  await page.route('**/api/replay/**', (route) =>
    route.fulfill({ path: 'astra/fixtures/clean-finish.replay.json' }),
  )
  await page.goto(url + 'tracker.html')
  await page.waitForSelector('#view.ready')
  const broadcast = () =>
    page
      .locator('#showing, #profile, #course, #progress, #result')
      .evaluateAll((nodes) => nodes.map((node) => node.textContent))
  assert.deepEqual(await broadcast(), [
    'Best so far',
    'Dodger v2',
    'Season course 4',
    'Highlight replay · New runs play as they arrive',
    'Finished · 169.5 pts',
  ])
  sample.now_racing = { duck: sample.top[1], runs: [sample.events[1]] }
  await page.getByText('Racing now', { exact: true }).waitFor()
  assert.deepEqual(await broadcast(), [
    'Racing now',
    'Course Pilot',
    'Season course 4',
    'Season progress · 4/4 courses',
    'Finished · 173.5 pts',
  ])
  // The Playground builds any course's physics scene in the browser. It must match the scenes
  // Python exported for the practice courses, then run a pasted course end to end.
  const { sceneXml } = await import('../sim/web/scene.js')
  const scenes = JSON.parse(await readFile('sim/web/scenes.json', 'utf8'))
  for (const course of JSON.parse(await readFile('sim/web/courses.json', 'utf8')))
    assert.equal(sceneXml(course), scenes[course.name], course.name)
  // Every visit gets new courses. A layout's link opens the same ones, and they race and remix too.
  await page.goto(url + 'island/?layout=4821')
  await page.getByText('World 01 · Live local races', { exact: true }).waitFor({ timeout: 60000 })
  const laid = () => page.locator('#remixLayout').getAttribute('href')
  const first = await laid()
  assert.equal(await page.textContent('#number'), 'Course 01 / 08 · Layout 4821')
  await page.click('[popovertarget=layoutMenu]')
  await page.click('#copyLayout')
  await page.getByText('Link copied', { exact: true }).waitFor()
  const layoutLink = await page.evaluate(() => navigator.clipboard.readText())
  await page.click('#newLayout')
  assert.notEqual(await laid(), first)
  await page.click('[popovertarget=layoutMenu]')
  await page.click('#originalLayout')
  assert.equal(await page.textContent('#number'), 'Course 01 / 08 · Original layout')
  await page.goto(layoutLink)
  await page.locator('body[data-mode=follow]').waitFor({ timeout: 60000 })
  assert.equal(await laid(), first)
  await page.goto(new URL(first, page.url()).href)
  await page.getByText('Ready.', { exact: false }).waitFor({ timeout: 60000 })
  assert.equal(await page.inputValue('#title'), 'Spin Pier #4821')
  await page.goto(url + 'playground.html')
  await page.getByText('Ready.', { exact: false }).waitFor({ timeout: 60000 })
  await page.click('[popovertarget=agentSheet]')
  await page.fill(
    '#paste',
    '{"title": "Two planks", "segments": [{"type": "flat", "length": 0.2}, {"type": "gap", "length": 0.03}]}',
  )
  await page.click('#load')
  assert.equal(await page.textContent('#length'), '2 pieces · 0.58 m · 29.7 s limit')
  await page.click('#auto')
  await page.locator('#result:not(:empty)').waitFor({ timeout: 90000 })
  // A course set collects courses, tests each with the autopilot and downloads as one list.
  await page.keyboard.press('Escape')
  await page.click('#addToSet')
  await page.click('#testSet')
  await page.selectOption('#testRepeats', '1')
  await page.click('#runTests')
  await page.locator('#setSummary', { hasText: 'Autopilot finished' }).waitFor({ timeout: 90000 })
  await page.click('[popovertarget=setMenu]')
  const download = page.waitForEvent('download')
  await page.click('#downloadSet')
  const set = JSON.parse(await readFile(await (await download).path(), 'utf8'))
  assert.deepEqual(
    set.map((c) => [c.name, c.segments.length]),
    [['playground-two-planks', 2]],
  )
  // "Train on this set" signs in with Hugging Face, saves the run and starts one CPU job, which the
  // Training page can then stop. The handler below plays Hugging Face.
  const hf = { files: {}, jobs: [], stage: 'RUNNING' }
  const context = page.context()
  await context.addInitScript(() => {
    window.huggingface = { variables: { OAUTH_CLIENT_ID: 'site', OAUTH_SCOPES: 'jobs contribute-repos' } }
  })
  await context.route('https://huggingface.co/**', async (route) => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization,content-type',
    }
    const json = (body, status = 200) => route.fulfill({ status, json: body, headers })
    if (request.method() === 'OPTIONS') return route.fulfill({ headers })
    if (pathname === '/oauth/authorize') {
      const back = new URLSearchParams({ code: 'ok', state: searchParams.get('state') })
      return route.fulfill({
        contentType: 'text/html',
        body: `<script>location.replace(${JSON.stringify(searchParams.get('redirect_uri') + '?' + back)})</script>`,
      })
    }
    if (pathname === '/.well-known/openid-configuration')
      return json({
        authorization_endpoint: 'https://huggingface.co/oauth/authorize',
        token_endpoint: 'https://huggingface.co/oauth/token',
        userinfo_endpoint: 'https://huggingface.co/oauth/userinfo',
      })
    if (pathname === '/oauth/token')
      return json({ access_token: 'hf_oauth_test', expires_in: 28800, scope: '' })
    if (pathname === '/oauth/userinfo') return json({ sub: '1', preferred_username: 'tinkerer' })
    if (pathname === '/api/jobs/hardware') {
      const cpu = { name: 'cpu-upgrade', prettyName: 'CPU Upgrade', cpu: '8 vCPU', ram: '32 GB' }
      const minute = { accelerator: null, unitCostUSD: 0.0005, unitLabel: 'minute' }
      return json([
        { ...cpu, ...minute },
        { ...cpu, ...minute, name: 't4-small', accelerator: { type: 'gpu' } },
      ])
    }
    if (pathname === '/api/repos/create') return json({ url: 'https://huggingface.co/x', id: 'x' })
    if (pathname.includes('/preupload/'))
      return json({
        files: request.postDataJSON().files.map((f) => ({ path: f.path, uploadMode: 'regular' })),
      })
    if (pathname.includes('/commit/')) {
      for (const line of request.postData().split('\n').filter(Boolean)) {
        const { key, value } = JSON.parse(line)
        if (key === 'file') hf.files[value.path] = Buffer.from(value.content, 'base64').toString()
      }
      return json({ commitUrl: 'https://huggingface.co/x/commit/1', commitOid: '1', hookOutput: '' })
    }
    if (pathname.startsWith('/api/jobs/tinkerer')) {
      if (pathname === '/api/jobs/tinkerer') hf.jobs.push(request.postDataJSON())
      if (pathname.endsWith('/cancel')) hf.stage = 'CANCELED'
      return json({ id: 'job1', status: { stage: hf.stage } })
    }
    if (pathname === '/api/models') return json([{ id: 'maker/skater' }])
    if (pathname === '/api/datasets') return json([{ id: 'tinkerer/wipeout-site-training' }])
    if (pathname.startsWith('/api/models/')) return json({ sha: 'a'.repeat(40) })
    if (pathname === `/maker/skater/resolve/${'a'.repeat(40)}/manifest.json`)
      return json({
        name: 'Skater',
        wipeout: { drives: 'skills', senses: ['course', 'surface'], gear: ['skates'] },
      })
    if (pathname === `/maker/walker/resolve/${'a'.repeat(40)}/manifest.json`)
      return json({ name: 'Walker', wipeout: { drives: 'joints', senses: ['body'] } })
    const file = hf.files[pathname.split('/resolve/main/')[1]]
    return file === undefined ? json({ error: 'Not found' }, 404) : route.fulfill({ body: file, headers })
  })
  await page.click('#trainButton')
  const [launch] = await Promise.all([context.waitForEvent('page'), page.click('#trainHere')])
  launch.on('pageerror', (e) => errors.push(e.message))
  launch.on('dialog', (dialog) => dialog.accept())
  await launch.getByRole('button', { name: 'Sign in with Hugging Face' }).waitFor()
  assert.deepEqual(await launch.locator('#hardware option, #cost').allTextContents(), [
    'CPU Upgrade · 8 vCPU · $0.03/hour',
    '$0.06',
  ])
  await launch.fill('#duck', 'Plank Walker')
  await launch.click('#start')
  await launch.getByRole('button', { name: 'Start training as tinkerer · up to $0.06' }).click()
  await launch.waitForURL('**/training.html?*')
  await launch.getByRole('button', { name: 'Stop this run' }).waitFor()
  const runId = new URL(launch.url()).searchParams.get('run')
  // SAVE_RUN=<file> keeps what the page wrote, to resume it with the Python trainer.
  if (process.env.SAVE_RUN) await writeFile(process.env.SAVE_RUN, JSON.stringify(hf.files))
  const listed = () => JSON.parse(hf.files['index.json']).runs.map((r) => [r.id, r.status, r.job.id])
  assert.deepEqual(
    {
      jobs: hf.jobs.map((j) => [j.flavor, j.timeoutSeconds, j.environment.RUN_ID, j.environment.RUN_HUB]),
      courses: JSON.parse(hf.files[runId + '/courses.json']).map((c) => c.name),
      state: await launch.textContent('#runState'),
      listed: listed(),
    },
    {
      jobs: [['cpu-upgrade', 7200, runId, 'tinkerer/wipeout-site-training']],
      courses: ['playground-two-planks'],
      state: 'queued',
      listed: [[runId, 'queued', 'job1']],
    },
  )
  await launch.getByRole('button', { name: 'Stop this run' }).click()
  await launch.locator('#runState[data-state=stopped]').waitFor()
  assert.deepEqual([hf.stage, listed()], ['CANCELED', [[runId, 'stopped', 'job1']]])
  // "Remix this duck" opens the same page with a duck to start from, on the island's courses.
  await launch.goto(url + 'launch.html#' + encodeURIComponent(JSON.stringify({ duck: 'maker/walker' })))
  await launch.locator('#status', { hasText: 'moves its own joints' }).waitFor()
  await launch.fill('#from', 'maker/skater')
  await launch.press('#from', 'Tab')
  hf.stage = 'RUNNING'
  await launch.locator('#fromNote', { hasText: 'as good as Skater' }).waitFor()
  await launch.click('#start')
  await launch.waitForURL('**/training.html?*')
  await launch.getByRole('button', { name: 'Stop this run' }).waitFor()
  const remixId = new URL(launch.url()).searchParams.get('run')
  const remixed = JSON.parse(hf.files[remixId + '/run.json'])
  if (process.env.SAVE_RUN) await writeFile(process.env.SAVE_RUN + '.remix', JSON.stringify(hf.files))
  assert.deepEqual(
    [remixed.name, remixed.senses, remixed.levels.length, remixed.config],
    [
      'Skater Remix',
      ['course', 'surface'],
      8,
      {
        iterations: 150,
        course_set: 'Pool Party Island',
        from_duck: 'maker/skater@' + 'a'.repeat(40),
        gear: 'skates',
      },
    ],
  )
  // Inside Hugging Face's frame the site cannot see the other tab's storage, so Training finds the
  // visitor's runs by the key the Playground's link carried. (Dropping the shortcut stands in for that.)
  await launch.evaluate(() => localStorage.removeItem('training-hub'))
  await launch.goto(url + 'training.html')
  await launch.locator('#name', { hasText: 'Skater Remix' }).waitFor()
  // A job that is cut off never writes its last status; its owner's next visit does.
  hf.stage = 'ERROR'
  await launch.reload()
  await launch.locator('#runState[data-state=failed]').waitFor()
  assert.deepEqual(listed(), [
    [remixId, 'failed', 'job1'],
    [runId, 'stopped', 'job1'],
  ])
  await launch.evaluate(() => localStorage.clear())
  await launch.close()
  await context.unroute('https://huggingface.co/**')
  // The Training page opens on the bundled sample run: a chart per course, and a checkpoint's replay.
  await page.goto(url + 'training.html')
  await page.waitForSelector('#view.ready')
  const kept = page.locator('#levels circle.on')
  assert.equal(await kept.count(), 1)
  // Spin Pier kept its original recording. The latest checkpoint still has its own results.
  const spin = page.locator('#levels figure:first-child circle')
  await spin.last().click()
  await page.waitForSelector('#view.ready')
  assert.deepEqual(await page.locator('#clipWhen, #clipResult, #recording, #outcome').allTextContents(), [
    'Checkpoint 10 · ' + (409600).toLocaleString() + ' steps',
    '135.51 pts · 3/3 finished',
    'Replay from checkpoint 0',
    'finished',
  ])
  await spin.first().click()
  await page.waitForSelector('#view.ready')
  assert.deepEqual(
    await page.evaluate(() => ({
      charts: document.querySelectorAll('#levels figure').length,
      rows: document.querySelectorAll('#rows tr').length,
      first: document.querySelector('#levels figcaption span').textContent,
      playing: document.querySelector('#clipTitle').textContent,
      when: document.querySelector('#clipWhen').textContent,
      width: document.documentElement.scrollWidth,
    })),
    {
      charts: 8,
      rows: 8,
      first: 'Spin Pier',
      playing: 'Spin Pier',
      when: 'Checkpoint 0 · 0 steps',
      width: 390,
    },
  )
  // A quick skate tap must survive between physics steps while the other thumb holds the stick.
  const card = await browser.newPage({ viewport: { width: 480, height: 480 }, hasTouch: true })
  card.on('pageerror', (e) => errors.push(e.message))
  await card.route('https://jjwilkin-microduck-wipeout-arena.hf.space/**', (route) => route.abort())
  await card.goto(url + 'challenge.html?play=1')
  // The card opens on a race, and choosing a ranked duck stays on that course.
  await card.locator('body[data-mode=follow] #swapDuck').tap()
  await card.getByRole('button', { name: 'Race #2 Dodger v2', exact: true }).tap()
  await card.locator('#picker').waitFor({ state: 'hidden', timeout: 60000 })
  await card.locator('#back').tap()
  await card.waitForSelector('body[data-mode=map]')
  assert.deepEqual(
    await card
      .locator('#roam:visible, #mission button:visible')
      .evaluateAll((buttons) => buttons.map((b) => b.id)),
    ['prev', 'next', 'go'],
  )
  await card.getByRole('button', { name: 'Race duck', exact: true }).tap()
  await card.waitForSelector('body[data-mode=follow]')
  // Touch spectators stay attached to the duck, even with a keyboard connected.
  await card.keyboard.press('f')
  assert.deepEqual(
    await card.locator('#spectate button:visible').evaluateAll((buttons) => buttons.map((b) => b.id)),
    ['previousDuck', 'nextDuck'],
  )
  assert.deepEqual(
    await card.evaluate(() => [
      document.body.dataset.mode,
      document.getElementById('activeDuck').textContent,
      document.getElementById('watching').textContent,
    ]),
    ['follow', 'Dodger v2', '03 · The Sweeper'],
  )
  // Retain coverage of the opt-in driving controls while the public card focuses on racing.
  await card.goto(url + 'challenge.html?play=1&manual=1&map=1')
  const island = await card.locator('#ocean').elementHandle()
  const controls = card.locator('#driver')
  await card.locator('#drive').tap()
  await controls.waitFor({ timeout: 90000 })
  await controls.locator('#restart').tap()
  await controls.locator('#jump').tap()
  await card.waitForFunction(() => window.splashGame.sim.t > 0.2)
  assert.deepEqual(await card.evaluate(() => window.splashGame.run.jumps), [0.06])
  await controls.locator('#map').tap()
  await card.locator('#swapDuck').tap()
  await card.locator('[data-list=skills]').tap()
  await card.locator('#humanPilot').tap()
  await card.selectOption('#skill-trail', '/skills/dash.skill.json')
  await card.selectOption('#skill-jump', 'off')
  await card.locator('#applyBuild').tap()
  await controls.waitFor({ timeout: 90000 })
  const stick = await controls.locator('#stick').boundingBox()
  await card.mouse.move(stick.x + stick.width / 2, stick.y + 5)
  await card.mouse.down()
  const drive = () =>
    card.evaluate(() => [
      window.splashGame.run.cmd,
      window.splashGame.sim.blades.down,
      window.splashGame.sim.skill.name,
    ])
  await card.waitForFunction(() => window.splashGame.run.sprinted)
  const sprint = await drive()
  assert.deepEqual(
    [await controls.locator('#skillNow').textContent(), await controls.locator('#jump').isVisible()],
    ['Dash', false],
  )
  await card.locator('#skate').tap()
  await card.waitForFunction(() => window.splashGame.sim.blades.down)
  const skate = await drive()
  await card.mouse.up()
  await card.waitForFunction(() => window.splashGame.run.cmd[0] === 0)
  assert.deepEqual(
    [sprint, skate, await drive()],
    [
      [[0.8, 0, 0], false, 'trail'],
      [[0.5, 0, 0], true, 'skate'],
      [[0, 0, 0], true, 'skate'],
    ],
  )
  await controls.locator('#map').tap()
  await card.waitForSelector('body[data-mode=map]')
  await card.locator('#scores').tap()
  await card.locator('#board').waitFor()
  assert.deepEqual(
    [
      await island.evaluate((canvas) => canvas === document.querySelector('#ocean')),
      await card.locator('#name, #boardTitle').allTextContents(),
      await controls.locator('#rival').textContent(),
    ],
    [true, ['The Sweeper', 'Leaderboard'], 'Ghost · 6.36 s'],
  )
  await card.close()
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
