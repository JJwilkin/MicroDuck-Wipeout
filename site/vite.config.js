import { readFileSync } from 'node:fs'

// tools/build_site.sh adds Play and the Cup recordings after Vite finishes.
export default {
  publicDir: '../render/public',
  server: { fs: { allow: ['..'] } },
  worker: { format: 'es' },
  plugins: [
    {
      name: 'island',
      transformIndexHtml: {
        order: 'pre',
        handler(html, ctx) {
          if (!ctx.filename.endsWith('/island/index.html')) return html
          return readFileSync(new URL('../render/island/index.html', import.meta.url), 'utf8')
            .replaceAll('"./island.', '"../../render/island/island.')
            .replace('"../design/', '"../../render/design/')
            .replace(
              '<div class="logo">',
              '<a href="../" class="logo" style="pointer-events:auto;text-decoration:none">',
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
      input: { watch: 'index.html', island: 'island/index.html' },
      output: {
        assetFileNames: (asset) =>
          asset.names[0] === 'watch.css'
            ? 'pool.css'
            : asset.names[0] === 'pilot-0.webp'
              ? 'pilot.webp'
              : 'assets/[name]-[hash][extname]',
      },
    },
  },
}
