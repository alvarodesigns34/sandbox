import { defineConfig } from 'vite';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    // Cross-origin isolation enables SharedArrayBuffer, which the roadmap needs to
    // move the physics step onto a worker thread without copying transforms.
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  // Relative asset paths, so the same build works served from the root in
  // development and from /<repo>/ on GitHub Pages, without the deploy having
  // to know the repository's name.
  base: './',
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  optimizeDeps: {
    exclude: ['@dimforge/rapier3d-compat'],
  },
});
