// The G1 pose test, run in the real renderer: for sampled frames of every fixture, each drawn
// duck body's world matrix must equal the replay pose within 1e-4 m and 1e-4 rad.
//
//   pnpm check:poses

import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs, repoDir, startCapture } from './lib/capture.mjs'

const args = parseArgs(process.argv.slice(2), { world: 'default', backend: 'webgl2', samples: '25' })
const names = readdirSync(join(repoDir, 'astra/fixtures')).filter((file) => file.endsWith('.replay.json')).map((file) => file.replace('.replay.json', '')).sort()
const capture = await startCapture()
let failed = false
for (const name of names) {
  const { page, errors } = await capture.page(320, 180, args.backend)
  const worst = await page.evaluate(([world, fixture, samples]) => window.capture.poseErrors(world, fixture, samples), [args.world, name, Number(args.samples)])
  const real = errors.filter((text) => !text.includes('favicon'))
  const ok = worst.metres < 1e-4 && worst.radians < 1e-4 && real.length === 0
  failed ||= !ok
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${worst.bodies} body poses, worst ${worst.metres.toExponential(1)} m, ${worst.radians.toExponential(1)} rad${real.length ? `, console: ${real[0]}` : ''}`)
  await page.close()
}
await capture.close()
process.exit(failed ? 1 : 0)
