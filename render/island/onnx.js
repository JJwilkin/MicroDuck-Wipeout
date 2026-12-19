// The exhibition worker can run the standard trainer's graphs without ONNX Runtime.
import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm'
import { runLevel } from './level-pilot.js'

export async function loadNetwork({ manifest, weights, runtime, level }) {
  const { version, drives, senses, memory = 0, gear = [] } = manifest?.wipeout ?? {}
  if (
    ![1, 2].includes(version) ||
    !['skills', 'joints'].includes(drives) ||
    !Array.isArray(senses) ||
    !senses.length ||
    !Number.isInteger(memory) ||
    memory < 0 ||
    memory > 1024 ||
    new Set(senses).size !== senses.length ||
    !Array.isArray(gear) ||
    gear.some((g) => g !== 'skates') ||
    new Set(gear).size !== gear.length ||
    !(weights instanceof ArrayBuffer) ||
    !weights.byteLength ||
    weights.byteLength > 25 * 1024 * 1024
  )
    throw Error('Choose a Wipeout manifest and a duck.onnx under 25 MB.')
  if (senses.includes('camera'))
    throw Error('Camera ducks need the race server. Open the duck profile to watch its runs.')
  if (senses.some((s) => !['course', 'body', 'terrain', 'surface'].includes(s)))
    throw Error('Unknown model input.')
  if (level) return { senses, memory, gear, run: (values) => runLevel(level, values) }
  env.wasm.numThreads = 1
  env.wasm.wasmBinary ??= await runtime.arrayBuffer()
  const session = await InferenceSession.create(new Uint8Array(weights), {
    executionProviders: ['wasm'],
  }).catch(() => {
    throw Error('Cannot open this ONNX model in the browser. Check the file and try again.')
  })
  const inputs = { body: 61, course: 34, terrain: 81, surface: 3 }
  const outputs = drives === 'skills' ? { command: 3, skill: 3 } : { joints: 14 }
  if (gear.includes('skates')) outputs.blades = 1
  const sizes = Object.fromEntries(senses.map((s) => [s, inputs[s]]))
  if (memory) {
    sizes.memory = memory
    outputs.memory_next = memory
  }
  function check(meta, expected) {
    if (
      meta.length !== Object.keys(expected).length ||
      meta.some(
        (m) =>
          m.type !== 'float32' ||
          !m.isTensor ||
          m.shape.length !== 2 ||
          (typeof m.shape[0] === 'number' && m.shape[0] !== 1) ||
          m.shape[1] !== expected[m.name],
      )
    )
      throw Error('The network inputs or outputs do not match the duck manifest.')
  }
  check(session.inputMetadata, sizes)
  check(session.outputMetadata, outputs)
  return {
    senses,
    memory,
    gear,
    release: () => session.release(),
    async run(values) {
      const feeds = {}
      for (const [key, value] of Object.entries(values))
        feeds[key] = new Tensor('float32', value, [1, value.length])
      const tensors = await session.run(feeds)
      const result = {}
      for (const [name, tensor] of Object.entries(tensors)) {
        if (tensor.dims[0] !== 1 || !tensor.data.every(Number.isFinite))
          throw Error('Duck returned an invalid movement.')
        result[name] = tensor.data
      }
      return result
    },
  }
}
