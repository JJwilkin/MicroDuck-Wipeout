// Shared by the headless tools: starts the Vite dev server, opens the capture page in
// Chromium and hands back a page whose `window.capture` draws frames at exact replay times.

import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

export const renderDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
export const repoDir = resolve(renderDir, '..')

/** `--name value` and `--flag` arguments as an object. */
export function parseArgs(argv, defaults = {}) {
  const args = { ...defaults }
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue
    const key = argv[i].slice(2)
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) args[key] = true
    else args[key] = argv[++i]
  }
  return args
}

function chromiumPath() {
  const candidates = [process.env.CHROMIUM_PATH, '/opt/pw-browsers/chromium']
  return candidates.find((path) => path && existsSync(path))
}

export async function startCapture() {
  const server = await createServer({ root: renderDir, logLevel: 'warn', server: { port: 0, host: '127.0.0.1' } })
  await server.listen()
  const address = server.httpServer.address()
  const origin = `http://127.0.0.1:${address.port}`
  const executablePath = chromiumPath()
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : { channel: 'chrome' }),
    args: ['--no-sandbox', '--enable-unsafe-webgpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  })
  return {
    origin,
    /** Opens a capture page. `width` and `height` are the frame size in pixels. */
    async page(width, height, backend = 'auto') {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
      const errors = []
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text())
      })
      page.on('pageerror', (error) => errors.push(String(error)))
      await page.goto(`${origin}/capture.html?width=${width}&height=${height}&backend=${backend}`)
      await page.waitForFunction(() => Boolean(window.capture))
      return { page, errors }
    },
    /** Opens any page of the dev server. */
    async browserPage(url, width, height) {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
      await page.goto(url)
      return page
    },
    async close() {
      await browser.close()
      await server.close()
    },
  }
}

/** Decodes a `data:` URL to bytes. */
export function dataUrlBytes(url) {
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
}
