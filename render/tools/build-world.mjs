// Builds a world pack's models and textures from its kit in render/worldkit/<name>/.
//
//   pnpm build:world --world pool-party
//
// Writes worlds/<name>/models/*.glb (meshopt-compressed) and worlds/<name>/textures/*.webp.

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs, renderDir, repoDir, startCapture } from './lib/capture.mjs'

const args = parseArgs(process.argv.slice(2), {})
if (!args.world) {
  console.error('usage: pnpm build:world --world <name>')
  process.exit(1)
}
const folder = join(repoDir, 'worlds', args.world)
mkdirSync(join(folder, 'models'), { recursive: true })
mkdirSync(join(folder, 'textures'), { recursive: true })

const capture = await startCapture()
const page = await capture.browserPage(`${capture.origin}/kit.html`, 400, 300)
await page.waitForFunction(() => Boolean(window.kit))
const built = await page.evaluate((world) => window.kit.build(world), args.world)
await capture.close()

const scratch = mkdtempSync(join(tmpdir(), 'world-kit-'))
for (const [name, data] of Object.entries(built.models)) {
  const raw = join(scratch, `${name}.glb`)
  const out = join(folder, 'models', `${name}.glb`)
  writeFileSync(raw, Buffer.from(data, 'base64'))
  execFileSync(join(renderDir, 'node_modules/.bin/gltf-transform'), ['optimize', raw, out, '--compress', 'meshopt', '--texture-compress', 'webp', '--simplify', 'false', '--flatten', 'false', '--join', 'true'], { stdio: 'pipe' })
  console.log(`models/${name}.glb`)
}
for (const [name, data] of Object.entries(built.textures)) {
  writeFileSync(join(folder, 'textures', `${name}.webp`), Buffer.from(data, 'base64'))
  console.log(`textures/${name}.webp`)
}
