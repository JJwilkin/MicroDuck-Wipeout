import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'

const repo = resolve(import.meta.dirname, '..')
const MIME: Record<string, string> = {
  '.json': 'application/json', '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.png': 'image/png',
  '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.md': 'text/markdown',
}

/**
 * Serves the repository's fixtures and world packs to the dev page and the capture script:
 * /fixtures/<name>.replay.json, /worlds/<name>/..., plus an index.json for each.
 */
function repoData(): Plugin {
  const mounts = { '/fixtures/': join(repo, 'astra/fixtures'), '/worlds/': join(repo, 'worlds') }
  const serve: Parameters<import('vite').Connect.Server['use']>[1] = (req: { url?: string }, res: import('node:http').ServerResponse, next: () => void) => {
    const url = decodeURIComponent((req.url ?? '').split('?')[0])
    for (const [prefix, folder] of Object.entries(mounts)) {
      if (!url.startsWith(prefix)) continue
      const rest = url.slice(prefix.length)
      if (rest === 'index.json') {
        const names = prefix === '/fixtures/'
          ? readdirSync(folder).filter((file) => file.endsWith('.replay.json')).map((file) => file.replace('.replay.json', ''))
          : readdirSync(folder).filter((entry) => existsSync(join(folder, entry, 'world.json')))
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(names.sort()))
        return
      }
      const file = normalize(join(folder, rest))
      if (!file.startsWith(folder) || !existsSync(file) || !statSync(file).isFile()) break
      res.setHeader('content-type', MIME[extname(file)] ?? 'application/octet-stream')
      createReadStream(file).pipe(res)
      return
    }
    next()
  }
  return {
    name: 'microduck-repo-data',
    configureServer: (server) => void server.middlewares.use(serve),
    configurePreviewServer: (server) => void server.middlewares.use(serve),
  }
}

export default defineConfig({
  plugins: [repoData()],
  build: { target: 'es2022' },
  server: { port: 5174 },
})
