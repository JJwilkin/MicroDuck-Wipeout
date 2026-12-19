import { readFileSync } from 'node:fs'

// tools/build_site.sh adds Play and the Cup recordings after Vite finishes.
export default {
  publicDir: '../render/public',
  server: { fs: { allow: ['..'] } },
  worker: { format: 'es' },
  plugins: [
    {
      name: 'site-pages',
      transformIndexHtml: {
        order: 'pre',
        handler(html, ctx) {
          if (!ctx.filename.endsWith('/island/index.html')) {
            let mast = readFileSync(new URL('./mast.html', import.meta.url), 'utf8')
            if (ctx.filename.endsWith('/index.html'))
              mast = mast.replace('href="./?watch">Watch', 'href="./?watch" aria-current="page">Watch')
            if (ctx.filename.endsWith('/tracker.html'))
              mast = mast.replace('href="tracker.html"', 'href="tracker.html" aria-current="page"')
            if (ctx.filename.endsWith('/training.html'))
              mast = mast.replace('href="training.html"', 'href="training.html" aria-current="page"')
            return html.replace('<!-- mast -->', mast)
          }
          return readFileSync(new URL('../render/island/index.html', import.meta.url), 'utf8')
            .replace('"./island.css"', '"../../render/island/island.css"')
            .replace('<script type="module" src="./island.ts"></script>', html)
            .replace('"../design/', '"../../render/design/')
            .replace(
              '<div class="logo">',
              '<a href="../?watch" aria-label="Watch replays" class="logo" style="pointer-events:auto;text-decoration:none">',
            )
            .replace('</div>\n      <button id="back"', '</a>\n      <button id="back"')
        },
      },
    },
  ],
  build: {
    outDir: '../dist/site',
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      input: { watch: 'index.html', train: 'train.html', duck: 'duck.html', tracker: 'tracker.html', training: 'training.html', island: 'island/index.html' },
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
