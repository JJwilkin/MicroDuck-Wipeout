// Builds the Watch page. tools/build_site.sh adds the game under play/ and the replays under data/ and replays/.
export default {
  base: './',
  publicDir: '../render/public',
  server: { fs: { allow: ['..'] } },
  build: { outDir: '../dist/site', emptyOutDir: true, target: 'es2022' },
}
