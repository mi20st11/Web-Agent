import path from 'node:path';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// 前端源码在 ui/，构建产物输出到 ui/dist/（由 src/server.mjs 托管，并打进 exe）。
export default defineConfig({
  root: path.resolve(import.meta.dirname, 'ui'),
  base: './',
  plugins: [vue()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome110',
  },
});
