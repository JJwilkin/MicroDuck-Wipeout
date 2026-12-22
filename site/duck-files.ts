// Loading a duck file (manifest.json, its ONNX network and any motor skills) for a race in the browser.
// The island's pilot picker and the Playground both use it.
import { skillSlots, readSkill } from '../sim/web/skills.js'
import { levelWeights } from '../render/island/level-pilot.js'
import { runtimeUrl } from '../render/island/runtime'
import type { LiveDuck } from '../render/island/island'

/** Downloads a public file, refusing anything over `max` bytes. */
export async function download(
  url: string,
  signal: AbortSignal,
  max = 25 * 1024 * 1024,
  progress?: (size: number) => void,
) {
  const r = await fetch(url, { signal, credentials: 'omit' })
  if (!r.ok || !r.body) throw Error('Cannot read this public model. Check the repo ID and duck files.')
  const reader = r.body.getReader(),
    parts: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > max) {
      await reader.cancel()
      throw Error('File exceeds the ' + max + ' byte limit.')
    }
    parts.push(value)
    progress?.(size)
  }
  return new Blob(parts).arrayBuffer()
}

/** The download root of a public Hugging Face model at one commit (the latest unless `commit` is given). */
export async function modelRoot(id: string, signal: AbortSignal, commit?: string) {
  if (!/^[\w-]+\/[\w-][\w.-]*$/.test(id)) throw Error('Enter a public model as owner/duck-name.')
  const json = async (url: string) =>
    JSON.parse(new TextDecoder().decode(await download(url, signal, 512 * 1024)))
  // A leaderboard entry refers to the version that raced, even after the next push.
  if (commit && !/^[a-f0-9]{7}$/.test(commit)) throw Error('Unknown model version.')
  const revision = commit ? '/revision/' + commit : ''
  const { sha } = await json('https://huggingface.co/api/models/' + id + revision)
  if (typeof sha !== 'string' || !/^[a-f0-9]{40}$/.test(sha))
    throw Error('Could not resolve the model version.')
  if (commit && sha.slice(0, 7) !== commit) throw Error('Could not verify the ranked model version.')
  return 'https://huggingface.co/' + id + '/resolve/' + sha + '/'
}

/** The ONNX file name and display name a manifest declares. */
export function modelInfo(
  manifest: { name?: string; wipeout?: { senses?: string[]; file?: string } },
  fallback = 'Local duck',
) {
  if (!Array.isArray(manifest?.wipeout?.senses)) throw Error('Choose a Wipeout manifest.')
  if (manifest.wipeout.senses.includes('camera'))
    throw Error('Camera ducks need the race server. Watch their races from Top pilots.')
  const file = manifest.wipeout.file ?? 'duck.onnx'
  if (typeof file !== 'string' || !/^[\w.-]+\.onnx$/i.test(file))
    throw Error('Choose a duck with one ONNX file at the top of its repo.')
  return { file, name: (typeof manifest.name === 'string' && manifest.name.trim().slice(0, 60)) || fallback }
}

/** Downloads a duck from a public Hugging Face model repo. */
export async function hubDuck(
  id: string,
  signal: AbortSignal,
  { commit, name: label, color = 'purple' }: { commit?: string; name?: string; color?: string } = {},
): Promise<LiveDuck> {
  const root = await modelRoot(id, signal, commit)
  const manifest = JSON.parse(
    new TextDecoder().decode(await download(root + 'manifest.json', signal, 512 * 1024)),
  )
  const { file, name } = modelInfo(manifest, id)
  const packs: NonNullable<LiveDuck['motors']> = {}
  const [weights] = await Promise.all([
    download(root + file, signal),
    ...skillSlots(manifest.wipeout).map(async (slot: string) => {
      const data = await download(root + slot + '.skill.json', signal, 1500000)
      packs[slot] = readSkill(JSON.parse(new TextDecoder().decode(data)), slot)
    }),
  ])
  return { kind: 'network', repo: id, motors: packs, name: label || name, color, manifest, weights }
}

// One copy of the engine serves every pilot. Decompress it here when the host serves it gzipped.
let runtime: Blob | undefined
async function loadRuntime(signal: AbortSignal, progress: (size: number) => void) {
  if (runtime) return runtime
  try {
    const bytes = await download(runtimeUrl, signal, 16 * 1024 * 1024, progress)
    const raw = new Blob([bytes])
    // Development and hosts that decode gzip automatically return plain WASM.
    const binary =
      new Uint8Array(bytes)[0] === 0x1f
        ? await new Response(raw.stream().pipeThrough(new DecompressionStream('gzip'))).blob()
        : raw
    if ((await binary.slice(0, 4).text()) !== '\0asm') throw Error()
    runtime = binary
    return runtime
  } catch {
    throw Error('Could not load the pilot engine. Tap a pilot to retry.')
  }
}

/**
 * Readies a network duck to race: reads a fixed level-pilot graph directly, or loads the ONNX engine.
 *
 * @param progress Called with a status line while the engine downloads.
 */
export async function prepareDuck(model: LiveDuck, signal: AbortSignal, progress: (text: string) => void) {
  if (model.kind !== 'network' || model.level || model.runtime) return model
  model.level = await levelWeights(model.manifest, model.weights)
  if (!model.level && !runtime) {
    progress('Preparing ' + model.name + '…')
    model.runtime = await loadRuntime(signal, (size) => {
      if (!signal.aborted) progress('Preparing ' + model.name + ' · ' + (size / 1e6).toFixed(1) + ' MB')
    })
  } else if (!model.level) model.runtime = runtime
  return model
}

/**
 * The message the island and an embedded Playground exchange to race the same duck: `'get'` asks for
 * the island's current duck, and a LiveDuck is a ready-to-race duck (picked on either page).
 */
export type DuckMessage = { wipeoutDuck: 'get' | LiveDuck }
