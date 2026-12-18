export default {
  server: { fs: { allow: ['.', '../astra/fixtures', '../worlds'] } },
  build: { rollupOptions: { input: ['index.html', 'island/index.html', 'design/index.html'] } },
}
