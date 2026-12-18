/**
 * CPython's `random.Random(seed).random()` for a non-negative integer seed: MT19937 seeded
 * with `init_by_array`, 53-bit doubles. The course generator draws rubble block heights from
 * this generator, and a CourseSpec carries only the seed, so the renderer has to reproduce the
 * stream to draw the blocks the duck actually walked on.
 */
export class PyRandom {
  private mt = new Uint32Array(624)
  private index = 624

  constructor(seed: number) {
    const key: number[] = []
    let rest = BigInt(Math.abs(Math.trunc(seed)))
    do {
      key.push(Number(rest & 0xffffffffn))
      rest >>= 32n
    } while (rest > 0n)

    const mt = this.mt
    mt[0] = 19650218
    for (let i = 1; i < 624; i++) {
      const prev = mt[i - 1] ^ (mt[i - 1] >>> 30)
      mt[i] = Math.imul(prev, 1812433253) + i
    }
    let i = 1
    let j = 0
    for (let k = Math.max(624, key.length); k > 0; k--) {
      const prev = mt[i - 1] ^ (mt[i - 1] >>> 30)
      mt[i] = (mt[i] ^ Math.imul(prev, 1664525)) + key[j] + j
      i++
      j++
      if (i >= 624) {
        mt[0] = mt[623]
        i = 1
      }
      if (j >= key.length) j = 0
    }
    for (let k = 623; k > 0; k--) {
      const prev = mt[i - 1] ^ (mt[i - 1] >>> 30)
      mt[i] = (mt[i] ^ Math.imul(prev, 1566083941)) - i
      i++
      if (i >= 624) {
        mt[0] = mt[623]
        i = 1
      }
    }
    mt[0] = 0x80000000
  }

  private next32(): number {
    const mt = this.mt
    if (this.index >= 624) {
      for (let k = 0; k < 624; k++) {
        const y = (mt[k] & 0x80000000) | (mt[(k + 1) % 624] & 0x7fffffff)
        mt[k] = mt[(k + 397) % 624] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0)
      }
      this.index = 0
    }
    let y = mt[this.index++]
    y ^= y >>> 11
    y ^= (y << 7) & 0x9d2c5680
    y ^= (y << 15) & 0xefc60000
    y ^= y >>> 18
    return y >>> 0
  }

  random(): number {
    const a = this.next32() >>> 5
    const b = this.next32() >>> 6
    return (a * 67108864 + b) / 9007199254740992
  }

  uniform(low: number, high: number): number {
    return low + (high - low) * this.random()
  }
}
