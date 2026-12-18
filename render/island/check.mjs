import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const server = await createServer({ server: { host: '127.0.0.1', port: 0 } })
await server.listen()
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(server.resolvedUrls.local[0] + 'island/')
  await page.waitForSelector('#go:enabled')
  const canvas = await page.locator('canvas').elementHandle()
  const finish = async () => {
    await page.waitForSelector('body[data-mode=run]')
    await page.locator('#seek').press('End')
    await page.waitForSelector('#result')
    return page.locator('#resultName, #verdict, #stats, #continue').allTextContents()
  }
  await page.click('#go')
  assert.deepEqual(await finish(), [
    'Spin Pier · Dodger v2',
    'Finish!',
    '5.82 s · 133.38 pts · 1/1 cleared',
    'Next course →',
  ])
  await page.click('#continue')
  await page.waitForSelector('body[data-mode=run]')
  assert.equal(await page.locator('#current').textContent(), '02 · Coral Steps')
  await page.click('#scores')
  await page.setInputFiles('#runFile', '../astra/fixtures/sprint.replay.json')
  await page.waitForSelector('#fileNotice:not(:empty)')
  assert.equal(
    await page.locator('#fileNotice').textContent(),
    'This course is outside the eight island tracks.',
  )
  await page.setInputFiles('#runFile', '../astra/fixtures/idle-timeout.replay.json')
  await page
    .getByRole('button', { name: 'Coral Steps, Local run, timed_out, 0.26 points', exact: true })
    .click()
  assert.deepEqual(await finish(), [
    'Coral Steps · Local run',
    'Time up',
    '40.72 s · 0.26 pts · 0/1 cleared',
    'Next course →',
  ])
  await page.click('#back')
  await page.waitForSelector('body[data-mode=map]')
  assert.deepEqual(await page.locator('.pin.visited').allTextContents(), ['1', '2'])
  assert.equal(await canvas.evaluate((c) => c === document.querySelector('canvas')), true)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
