export default {
  server: { fs: { allow: ['.', '../astra/fixtures', '../worlds', '../sim/web'] } },
  worker: { format: 'es' },
  build: { rollupOptions: { input: ['index.html', 'island/index.html', 'design/index.html'] } },
}
