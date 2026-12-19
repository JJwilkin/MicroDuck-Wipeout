// The slot defines the interface. Downloads supply weights and a name, never controls or code.
export const motors = {
  walk: { title: 'Walk', stock: 'Velstand', control: 'Steer', icon: '↔' },
  trail: { title: 'Run', stock: 'Trail', control: 'Push up', icon: '»' },
  jump: { title: 'Jump', stock: 'Jump', control: 'Space', icon: '↗' },
  skate: { title: 'Skate', stock: 'Skate', control: 'B · Skates', icon: '⛸' },
}

export function skillSlots(block) {
  if (block?.version === 1 && block.skills === undefined) return []
  const slots = block?.skills
  if (
    block?.version !== 2 ||
    block.drives !== 'skills' ||
    !Array.isArray(slots) ||
    !slots.length ||
    new Set(slots).size !== slots.length ||
    slots.some((s) => typeof s !== 'string' || !Object.hasOwn(motors, s)) ||
    (slots.includes('skate') && (!Array.isArray(block.gear) || !block.gear.includes('skates')))
  )
    throw Error('Choose a v1 duck or a v2 pilot with compatible motor skills and gear.')
  return slots
}

export function readSkill(pack, slot = pack?.slot) {
  if (
    typeof slot !== 'string' ||
    !Object.hasOwn(motors, slot) ||
    pack?.slot !== slot ||
    pack.version !== 1 ||
    Object.keys(pack).length !== 4 ||
    typeof pack.name !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,47}$/.test(pack.name) ||
    typeof pack.weights !== 'string' ||
    pack.weights.length > 1500000
  )
    throw Error('Choose a compatible .skill.json exported by pack-skill.')
  const raw = atob(pack.weights)
  if (btoa(raw) !== pack.weights) throw Error('Invalid skill encoding.')
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0))
  const walk = slot === 'walk'
  if (bytes.length !== (walk ? 791584 : 800324)) throw Error('Wrong weight count for ' + slot)
  const weights = new Float32Array(bytes.buffer)
  const width = walk ? 61 : 65
  if (
    !weights.every((v) => Math.abs(v) <= 1000) ||
    weights.subarray(width, 2 * width).some((v) => v < Math.fround(1e-6))
  )
    throw Error('Invalid motor weights for ' + slot)
  return pack
}

export function equipped(stock, packs = {}) {
  const policies = { ...stock }
  for (const [slot, pack] of Object.entries(packs)) {
    readSkill(pack, slot)
    policies[slot] = { ...stock[slot], source: pack.name, weights: pack.weights, policy: undefined }
  }
  return policies
}

export function defaultSkates(challenge) {
  if (challenge) return true
  try {
    return localStorage.getItem('splash-skates') === '1'
  } catch {
    return false
  }
}
