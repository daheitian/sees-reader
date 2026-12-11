import { defineConfig } from 'vite';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  // GitHub Pages 项目页挂在 /<repo>/ 子路径，用相对路径才不会 404
  base: './',
  root: here,
  resolve: {
    alias: {
      '@sees/reader/reader.css': resolve(here, '../../packages/reader/src/reader.css'),
      '@sees/reader': resolve(here, '../../packages/reader/src/index.ts'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
