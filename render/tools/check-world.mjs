// Checks a world pack against everything that can be checked without looking at it:
// the schema, that every name it uses exists, the size budgets in astra/AGENTS.md, and
// that no set piece sits over the walking surface of any fixture course.
//
//   pnpm check:world --world pool-party

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import Ajv2020 from 'ajv/dist/2020.js'
import { parseArgs, renderDir, repoDir } from './lib/capture.mjs'

const args = parseArgs(process.argv.slice(2), { world: 'default' })
const folder = join(repoDir, 'worlds', args.world)
const problems = []
const notes = []
const MB = 1024 * 1024
const BUDGET = { pack: 15 * MB, model: 2 * MB, texturePx: 2048 }
/** A set piece's centre must clear the deck edge by at least this much, metres. */
const DECK_CLEARANCE = 0.12

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)])
}

/** Width and height from a WebP header (VP8, VP8L or VP8X). */
function webpSize(bytes) {
  const kind = bytes.toString('ascii', 12, 16)
  if (kind === 'VP8X') return [1 + bytes.readUIntLE(24, 3), 1 + bytes.readUIntLE(27, 3)]
  if (kind === 'VP8L') {
    const bits = bytes.readUInt32LE(21)
    return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1]
  }
  return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff]
}

/** The extensions a .glb says it needs, from its JSON chunk. */
function glbExtensions(bytes) {
  const length = bytes.readUInt32LE(12)
  return JSON.parse(bytes.toString('utf8', 20, 20 + length)).extensionsUsed ?? []
}

if (!existsSync(join(folder, 'world.json'))) {
  console.error(`no world.json in ${folder}`)
  process.exit(1)
}
const world = JSON.parse(readFileSync(join(folder, 'world.json'), 'utf8'))

const validate = new Ajv2020({ allErrors: true }).compile(JSON.parse(readFileSync(join(renderDir, 'world.schema.json'), 'utf8')))
if (!validate(world)) for (const error of validate.errors) problems.push(`world.json${error.instancePath}: ${error.message}`)
if (world.name !== args.world) problems.push(`world.json name "${world.name}" does not match its folder "${args.world}"`)

// Every material and file a pack names must exist.
const used = { materials: new Set(), files: new Set() }
const visit = (value, key) => {
  if (typeof value === 'string') {
    if (/^(models|textures|audio)\//.test(value)) used.files.add(value)
    else if (key !== undefined && !['name', 'title', 'description', 'anchor', 'sides', 'color', 'sheen_color', 'emissive', 'zenith', 'horizon', 'ground', 'shallow', 'deep', 'foam_color', 'foam'].includes(key) && !value.startsWith('#')) used.materials.add(value)
  } else if (Array.isArray(value)) value.forEach((item) => visit(item, key))
  else if (value && typeof value === 'object') for (const [childKey, child] of Object.entries(value)) visit(child, childKey)
}
for (const key of ['water', 'deck', 'start', 'finish', 'segments', 'set']) visit(world[key], key)
for (const def of Object.values(world.materials ?? {})) for (const key of ['map', 'bump_map']) if (def[key]) used.files.add(def[key])
for (const key of Object.values(world.audio?.events ?? {}).flat().concat(world.audio?.ambience ?? [])) used.files.add(key)
for (const name of used.materials) if (!(name in (world.materials ?? {}))) problems.push(`material "${name}" is used but not defined`)
for (const file of used.files) if (!existsSync(join(folder, file))) problems.push(`file "${file}" is named but missing`)

// Budgets.
let total = 0
for (const file of files(folder)) {
  const size = statSync(file).size
  const relative = file.slice(folder.length + 1)
  if (relative.startsWith('preview/') || relative.startsWith('source/')) continue
  total += size
  const extension = extname(file)
  if (extension === '.glb') {
    if (size > BUDGET.model) problems.push(`${relative} is ${(size / MB).toFixed(2)} MB (limit 2 MB)`)
    const extensions = glbExtensions(readFileSync(file))
    if (!extensions.some((name) => name === 'EXT_meshopt_compression' || name === 'KHR_draco_mesh_compression')) problems.push(`${relative} is not Draco or meshopt compressed`)
    if (!used.files.has(relative)) notes.push(`${relative} is not used by world.json`)
  } else if (relative.startsWith('textures/')) {
    if (extension === '.webp') {
      const [width, height] = webpSize(readFileSync(file))
      if (Math.max(width, height) > BUDGET.texturePx) problems.push(`${relative} is ${width} x ${height} (limit 2048 px)`)
    } else if (extension !== '.ktx2') problems.push(`${relative} must be WebP or KTX2`)
  }
}
if (total > BUDGET.pack) problems.push(`pack is ${(total / MB).toFixed(1)} MB without previews (limit 15 MB)`)

// Set pieces stay off the deck, on every fixture course.
const fixtureDir = join(repoDir, 'astra/fixtures')
const halfWidths = readdirSync(fixtureDir).filter((file) => file.endsWith('.replay.json'))
  .map((file) => JSON.parse(readFileSync(join(fixtureDir, file), 'utf8')).course.deck.half_width)
const widest = Math.max(...halfWidths)
;(world.set ?? []).forEach((piece, index) => {
  const reach = piece.at ? Math.abs(piece.at.y) : piece.along.y - (piece.along.jitter?.y ?? 0)
  if (reach < widest + DECK_CLEARANCE) problems.push(`set[${index}] (${piece.model}) is ${reach.toFixed(2)} m from the centre line; it must stay ${DECK_CLEARANCE} m clear of the ${widest} m deck edge`)
})

for (const type of ['preview']) if (!existsSync(join(folder, type))) notes.push(`no ${type}/ folder yet: run pnpm render:fixtures --world ${args.world}`)
if (existsSync(join(folder, 'models')) && !existsSync(join(folder, 'LICENSES.md'))) problems.push('LICENSES.md is missing')

console.log(`${args.world}: ${(total / MB).toFixed(2)} MB, ${Object.keys(world.materials ?? {}).length} materials, ${[...used.files].length} files named`)
for (const note of notes) console.log(`  note: ${note}`)
for (const problem of problems) console.log(`  FAIL: ${problem}`)
console.log(problems.length ? `${problems.length} problem(s)` : 'ok')
process.exit(problems.length ? 1 : 0)
