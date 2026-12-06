import { fileURLToPath } from 'node:url';

/** Dev-time resolution: workspace packages point at their source, so tests need no build step. */
export const alias: Record<string, string> = {
  '@xuemint/core': fileURLToPath(new URL('./packages/core/src/index.ts', import.meta.url)),
  '@xuemint/schema': fileURLToPath(new URL('./packages/schema/src/index.ts', import.meta.url)),
  '@xuemint/plugins': fileURLToPath(new URL('./packages/plugins/src/index.ts', import.meta.url)),
  '@xuemint/render': fileURLToPath(new URL('./packages/render/src/index.ts', import.meta.url)),
};
