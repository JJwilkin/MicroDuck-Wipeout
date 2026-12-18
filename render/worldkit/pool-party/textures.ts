// Textures of the pool party world, painted on a 2D canvas so the pack needs no source art.
// Each tiles seamlessly. `pnpm build:world --world pool-party` writes them as WebP.

export interface TextureSource {
  size: number
  paint(ctx: CanvasRenderingContext2D, size: number): void
}

/** Deterministic noise in [0, 1) so every build writes the same pixels. */
function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const textures: Record<string, TextureSource> = {
  // Height map for EVA foam: a fine regular stipple with slight irregularity. One tile is 2 cm.
  'foam-stipple': {
    size: 256,
    paint(ctx, size) {
      const next = random(11)
      ctx.fillStyle = '#6a6a6a'
      ctx.fillRect(0, 0, size, size)
      const cells = 8
      const step = size / cells
      for (let row = 0; row < cells; row++) {
        for (let column = 0; column < cells; column++) {
          const x = (column + (row % 2 ? 0.5 : 0)) * step
          const y = row * step
          for (const dx of [-size, 0, size]) {
            const dot = ctx.createRadialGradient(x + dx, y, 0, x + dx, y, step * 0.42)
            const peak = 200 + Math.floor(next() * 40)
            dot.addColorStop(0, `rgb(${peak},${peak},${peak})`)
            dot.addColorStop(1, 'rgba(106,106,106,0)')
            ctx.fillStyle = dot
            ctx.fillRect(x + dx - step, y - step, 2 * step, 2 * step)
            ctx.fillRect(x + dx - step, y - step + size, 2 * step, 2 * step)
          }
        }
      }
    },
  },
  // Pool floor: small square tiles with pale grout and a slight tone change tile to tile.
  // One texture tile covers 10 cm, so a tile is 1.25 cm: mosaic at duck scale.
  'pool-tile': {
    size: 512,
    paint(ctx, size) {
      const next = random(23)
      ctx.fillStyle = '#d9f1f2'
      ctx.fillRect(0, 0, size, size)
      const cells = 8
      const step = size / cells
      for (let row = 0; row < cells; row++) {
        for (let column = 0; column < cells; column++) {
          const tone = next()
          const light = 62 + tone * 10
          ctx.fillStyle = `hsl(${186 + next() * 8}, 62%, ${light}%)`
          ctx.fillRect(column * step + 3, row * step + 3, step - 6, step - 6)
        }
      }
    },
  },
  // Terrace around the pool: warm stone pavers with speckle. One tile covers 40 cm.
  'terrace': {
    size: 512,
    paint(ctx, size) {
      const next = random(37)
      ctx.fillStyle = '#c9bca6'
      ctx.fillRect(0, 0, size, size)
      const step = size / 2
      for (let row = 0; row < 2; row++) {
        for (let column = 0; column < 2; column++) {
          ctx.fillStyle = `hsl(${34 + next() * 6}, ${24 + next() * 8}%, ${78 + next() * 6}%)`
          ctx.fillRect(column * step + 4, row * step + 4, step - 8, step - 8)
        }
      }
      for (let i = 0; i < 2600; i++) {
        ctx.fillStyle = next() < 0.5 ? 'rgba(255,255,255,0.16)' : 'rgba(90,70,50,0.10)'
        ctx.fillRect(next() * size, next() * size, 1 + next() * 2, 1 + next() * 2)
      }
    },
  },
}
