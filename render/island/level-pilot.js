// starter/train_level.py exports a fixed two-layer network. Run that graph without
// a second WebAssembly engine on phones. These are byte offsets, never weights.
// The digest covers the entire ONNX file except the 11 learned float arrays,
// including every operator, dimension, input name, clip limit and output.
const layouts = {
  28622: {
    offsets: [469, 620, 770, 1040, 1308, 1332, 1360, 1784, 10506, 26906, 27690],
    digest: '47d87cd6533698d143b921fea3a50c350fc614e232a984fe17b48a3c0506e955',
    senses: ['course'],
    gear: [],
  },
  30567: {
    offsets: [725, 888, 1050, 1320, 1588, 1612, 1652, 2112, 11602, 28002, 28786],
    digest: '152103590cf62fc6a9c9ddbec8eda5cdd36da178f377f122b35014cc146db1b4',
    senses: ['course', 'surface'],
    gear: ['skates'],
  },
}

export async function levelWeights(manifest, weights) {
  const layout = layouts[weights.byteLength]
  const spec = manifest?.wipeout
  if (
    !layout ||
    !globalThis.crypto?.subtle ||
    spec?.drives !== 'skills' ||
    (spec.memory ?? 0) !== 0 ||
    JSON.stringify(spec.senses) !== JSON.stringify(layout.senses) ||
    JSON.stringify(spec.gear ?? []) !== JSON.stringify(layout.gear)
  )
    return
  const n = layout.gear.length ? 37 : 34
  const options = layout.gear.length ? 6 : 3
  const counts = [n, n, 64, 64, 3, options, n * 3, 64 * n, 64 * 64, 3 * 64, options * 64]
  const graph = new Uint8Array(weights.slice(0))
  const arrays = layout.offsets.map((start, i) => {
    const end = start + 4 * counts[i]
    graph.fill(0, start, end)
    return new Float32Array(weights.slice(start, end))
  })
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', graph))
  if (Array.from(hash, (v) => v.toString(16).padStart(2, '0')).join('') !== layout.digest) return
  if (!arrays.every((a) => a.every(Number.isFinite))) throw Error('Invalid pilot weights.')
  return arrays
}

function dense(x, weights, bias, activation = false) {
  return bias.map((b, row) => {
    let sum = b
    for (let i = 0; i < x.length; i++) sum += weights[row * x.length + i] * x[i]
    return activation ? Math.tanh(sum) : sum
  })
}

const low = [-0.5, -0.3, -1.5],
  high = [0.8, 0.3, 1.5]
export function runLevel([mean, std, b1, b2, bc, bk, Ws, W1, W2, Wc, Wk], { course, surface }) {
  const obs = surface ? new Float32Array([...course, ...surface]) : course
  const x = obs.map((v, i) => Math.max(-5, Math.min(5, (v - mean[i]) / std[i])))
  const h = dense(dense(x, W1, b1, true), W2, b2, true)
  const command = dense(h, Wc, bc).map((v, j) => {
    for (let i = 0; i < obs.length; i++) v += obs[i] * Ws[3 * i + j]
    return Math.max(low[j], Math.min(high[j], v))
  })
  const options = dense(h, Wk, bk)
  if (!command.every(Number.isFinite) || !options.every(Number.isFinite))
    throw Error('Duck returned an invalid movement.')
  if (options.length === 3) return { command, skill: options }
  const up = options.subarray(0, 3),
    down = options.subarray(3)
  return {
    command,
    skill: up.map((v, i) => Math.max(v, down[i])),
    blades: new Float32Array([Math.max(...down) - Math.max(...up)]),
  }
}
