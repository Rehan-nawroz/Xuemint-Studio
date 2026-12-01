import { fileURLToPath } from 'node:url';

/** Dev-time resolution: workspace packages point at their source, so tests need no build step. */
export const alias: Record<string, string> = {
  '@mintdit/core': fileURLToPath(new URL('./packages/core/src/index.ts', import.meta.url)),
  '@mintdit/schema': fileURLToPath(new URL('./packages/schema/src/index.ts', import.meta.url)),
  '@mintdit/plugins': fileURLToPath(new URL('./packages/plugins/src/index.ts', import.meta.url)),
  '@mintdit/render': fileURLToPath(new URL('./packages/render/src/index.ts', import.meta.url)),
};
