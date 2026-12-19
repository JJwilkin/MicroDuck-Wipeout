import { readFileSync } from 'node:fs'

// tools/build_site.sh adds Play and the Cup recordings after Vite finishes.
export default {
  publicDir: '../render/public',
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
      name: 'site-pages',
      transformIndexHtml: {
        order: 'pre',
        handler(html, ctx) {
          const challenge = ctx.filename.endsWith('/challenge.html')
          if (!challenge && !ctx.filename.endsWith('/island/index.html')) {
            let mast = readFileSync(new URL('./mast.html', import.meta.url), 'utf8')
            if (ctx.filename.endsWith('/playground.html'))
              mast = mast.replace('href="playground.html"', 'href="playground.html" aria-current="page"')
            if (ctx.filename.endsWith('/tracker.html'))
              mast = mast.replace('href="tracker.html"', 'href="tracker.html" aria-current="page"')
            if (ctx.filename.endsWith('/training.html'))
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
        challenge: 'challenge.html',
        train: 'train.html',
        duck: 'duck.html',
        tracker: 'tracker.html',
        playground: 'playground.html',
        training: 'training.html',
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
