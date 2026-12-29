import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/**
 * The browser-only build of the editor (BM13): `web.html` mounts the same UI with
 * `BrowserStudioApi` (in-browser project store, media cache, wasm kernel and MediaRecorder
 * export). `@xuemint/core` is aliased to its browser-safe entry so no `node:` module is pulled in.
 */
export default defineConfig({
  plugins: [react()],
  base: './',
  publicDir: here('../../public'),
  resolve: {
    alias: {
      '@xuemint/core': here('../core/src/browser.ts'),
      '@xuemint/schema': here('../schema/src/index.ts'),
    },
  },
  build: {
    outDir: 'dist-web',
    emptyOutDir: true,
    rollupOptions: { input: here('./web.html') },
  },
  server: { fs: { allow: [here('../..')] } },
});
