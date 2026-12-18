// Run from the repository root after tools/build_site.sh.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
const fromRender = createRequire(new URL('../render/package.json', import.meta.url))
const { chromium } = fromRender('playwright')
const { preview } = fromRender('vite')

const server = await preview({
  configFile: false,
  build: { outDir: 'dist/site' },
  preview: { host: '127.0.0.1', port: 0 },
})
const browser = await chromium.launch({ channel: 'chrome' })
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
  await page.goto(url + '?run=replays/highlights/hits-but-finishes.replay.json')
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

  await page.waitForSelector('#go:enabled')
  assert.equal(
    await page.locator('body').evaluate((body) => getComputedStyle(body).getPropertyValue('--ink').trim()),
    '#103654',
  )
  assert.deepEqual(
    await page.evaluate(() => [
      window.splashGame.sim.course.name,
      document.querySelector('#courseTitle').textContent,
    ]),
    ['course-d2-s101', 'Wipeout Alley'],
  )
  await page.getByRole('link', { name: 'Live island' }).click()
  await page.getByText('World 01 · Live local races', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
