import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { highlights, lead } from './highlights.ts'

// tools/build_site.sh adds Play and the Cup recordings after Vite finishes.
export default {
  publicDir: '../render/public',
  // render/ holds the site's packages.
  resolve: {
    alias: {
      '@huggingface/hub': new URL(
        '../render/node_modules/@huggingface/hub/dist/browser/index.mjs',
        import.meta.url,
      ).pathname,
    },
  },
  server: { fs: { allow: ['..'] } },
  worker: {
    format: 'es',
    rolldownOptions: {
      output: {
        // Share Play's existing URLs so switching from live races reuses the browser cache.
        assetFileNames: ({ names }) =>
          ['mujoco.wasm', 'duck.json', 'courses.json', 'scenes.json'].includes(names[0])
            ? 'play/[name][extname]'
            : 'assets/[name]-[hash][extname]',
      },
    },
  },
  plugins: [
    {
      // Static Spaces serve large WASM files uncompressed. Ship the pilot engine at ~3.8 MB.
      name: 'compress-static-assets',
      apply: 'build',
      enforce: 'pre',
      buildStart() {
        for (const [id, , , kind] of highlights) {
          const path = new URL('../astra/fixtures/' + id + '.replay.json', import.meta.url)
          const run = JSON.parse(readFileSync(path, 'utf8'))
          // Keep exact timestamps and poses, including half a second for the camera rail.
          const { t, ducks, obstacles } = run.frames
          const start = run.results[0].duration_s - lead[kind] - 0.5
          const from = t.findIndex((time) => time >= start)
          run.frames = {
            t: t.slice(from),
            ducks: ducks.map((rows) => rows.slice(from)),
            obstacles: obstacles.slice(from),
          }
          this.emitFile({
            type: 'asset',
            fileName: 'clips/' + id + '.gz',
            source: gzipSync(JSON.stringify(run), { level: 9 }),
          })
        }
      },
      load(id) {
        if (!id.endsWith('/ort-wasm-simd-threaded.wasm?url')) return
        const ref = this.emitFile({
          type: 'asset',
          name: 'pilot-runtime.gz',
          source: gzipSync(readFileSync(id.split('?')[0]), { level: 9 }),
        })
        return 'export default import.meta.ROLLUP_FILE_URL_' + ref
      },
    },
    {
      name: 'site-pages',
      transformIndexHtml: {
        order: 'pre',
        handler(html, ctx) {
          const challenge = ctx.filename.endsWith('/challenge.html')
          if (!challenge && !ctx.filename.endsWith('/island/index.html')) {
            let mast = readFileSync(new URL('./mast.html', import.meta.url), 'utf8')
            if (ctx.filename.endsWith('/playground.html'))
              mast = mast.replace('href="playground.html"', 'href="playground.html" aria-current="page"')
            if (ctx.filename.endsWith('/training.html') || ctx.filename.endsWith('/launch.html'))
              mast = mast.replace('href="training.html"', 'href="training.html" aria-current="page"')
            return html.replace('<!-- mast -->', mast)
          }
          const base = challenge ? '../render/' : '../../render/'
          const hub = challenge
            ? readFileSync(new URL('./island/index.html', import.meta.url), 'utf8').replaceAll(
                '"./hub.',
                '"./island/hub.',
              )
            : html
          return readFileSync(new URL('../render/island/index.html', import.meta.url), 'utf8')
            .replace('</head>', challenge ? html + '</head>' : '</head>')
            .replace('<body ', challenge ? '<body data-challenge="drill-sweeper-d3" ' : '<body ')
            .replace('"./island.css"', '"' + base + 'island/island.css"')
            .replace('<script type="module" src="./island.ts"></script>', hub)
            .replace('"../design/', '"' + base + 'design/')
        },
      },
    },
  ],
  build: {
    outDir: '../dist/site',
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      input: {
        watch: 'index.html',
        tv: 'tv.html',
        challenge: 'challenge.html',
        train: 'train.html',
        duck: 'duck.html',
        tracker: 'tracker.html',
        playground: 'playground.html',
        training: 'training.html',
        launch: 'launch.html',
        island: 'island/index.html',
      },
      output: {
        // Play is copied without Vite and links the shared stylesheet and logo directly.
        assetFileNames: (asset) =>
          asset.names[0] === 'pool.css'
            ? 'pool.css'
            : asset.names[0] === 'pilot-0.webp'
              ? 'pilot.webp'
              : 'assets/[name]-[hash][extname]',
      },
    },
  },
}
