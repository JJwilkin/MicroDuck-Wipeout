import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const server = await createServer({ server: { host: '127.0.0.1', port: 0 } })
await server.listen()
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 700 }, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(server.resolvedUrls.local[0] + 'design/')
  await page.waitForSelector('#play:enabled')
  await page.locator('#seek').press('End')
  await page.waitForSelector('.result')
  for (const theme of ['race', 'poolside', 'club']) {
    await page.click('[data-theme=' + theme + ']')
    await page.evaluate(() => document.fonts.ready)
    const result = await page.evaluate(() => {
      const deck = document.querySelector('.deck')
      return {
        fits: deck.scrollWidth === deck.clientWidth,
        title: document.querySelector('#title').textContent,
        result: document.querySelector('#pilot').textContent.replace(/\s+/g, ' '),
        control: document.querySelector('#play').textContent,
      }
    })
    assert.deepEqual(result, {
      fits: true,
      title: 'Wipeout!',
      result: 'Straight Line · 5.24 s · 42.98 pts',
      control: 'Replay',
    })
  }
  await page.click('.pilot:first-child summary')
  await page.click('.pilot:first-child button')
  await page.waitForURL('**/?style=club&clip=hits-but-finishes')
  assert.equal(await page.locator('#title').textContent(), 'Last ball standing')
  await page.click('[data-theme=tv]')
  await page.click('[data-category=finish]')
  await page.click('#advance')
  await page.waitForURL('**/?style=tv&clip=jump-and-finish')
  await page.check('#autoplay')
  await page.locator('#seek').press('End')
  await page.waitForURL('**/?style=tv&clip=three-duck-race')

  await page.click('[data-theme=podium]')
  await page.click('#compare')
  await page.waitForSelector('#play:enabled')
  // The finish events are 260 ms apart. Only the blue robot has finished at 20.6 s.
  async function atFinish() {
    return page.evaluate(async () => {
      const seek = document.querySelector('#seek')
      seek.value = '20.60'
      seek.dispatchEvent(new Event('input'))
      await new Promise(requestAnimationFrame)
      return Array.from(document.querySelectorAll('#lineup>div'), (card, i) => [
        card.querySelector('select').selectedOptions[0].text,
        card.querySelector('strong').textContent,
        document.querySelectorAll('.feeds .screen')[i].hasAttribute('data-finished'),
      ])
    })
  }
  const left = ['Dodger v2', '20.74 s', false],
    right = ['Dodger v1', '20.48 s', true]
  assert.deepEqual(await atFinish(), [left, right])
  await page.locator('#lineup select').first().selectOption('1')
  await page.reload()
  await page.waitForSelector('#play:enabled')
  assert.deepEqual(await atFinish(), [right, left])
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
