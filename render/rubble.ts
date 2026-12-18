// Match Random(integer).uniform(.2, 1) in the course generator. Each
// cell consumes two MT19937 words. The stream continues across segments.
export function rubble(seed: number) {
  if (!Number.isSafeInteger(seed)) throw Error('Unsafe course seed')
  const key = [Math.abs(seed) >>> 0]
  if (Math.abs(seed) >= 2 ** 32) key.push(Math.floor(Math.abs(seed) / 2 ** 32))
  const a = new Uint32Array(624)
  a[0] = 19650218
  const scramble = (i: number, k: number) => Math.imul(a[i - 1] ^ (a[i - 1] >>> 30), k)
  for (let i = 1; i < 624; i++) a[i] = scramble(i, 1812433253) + i
  let i = 1
  for (let j = 0; j < 1247; j++) {
    const k = j % key.length
    a[i] = (a[i] ^ scramble(i, j < 624 ? 1664525 : 1566083941)) + (j < 624 ? key[k] + k : -i)
    if (++i === 624) {
      a[0] = a[623]
      i = 1
    }
  }
  a[0] = 0x80000000
  i = 0
  function next() {
    const y = (a[i] & 0x80000000) | (a[(i + 1) % 624] & 0x7fffffff)
    let x = (a[i] = a[(i + 397) % 624] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0))
    i = (i + 1) % 624
    x ^= x >>> 11
    x ^= (x << 7) & 0x9d2c5680
    x ^= (x << 15) & 0xefc60000
    return (x ^ (x >>> 18)) >>> 0
  }
  return () => 0.2 + (0.8 * ((next() >>> 5) * 67108864 + (next() >>> 6))) / 9007199254740992
}
