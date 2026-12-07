import { defineConfig } from 'vitest/config';
import { alias } from './vitest.shared.js';

/**
 * The suites that talk to a live model and drive a real browser. Separate from `pnpm test` so the
 * default run stays offline and deterministic; `test:motion:e2e` runs this one with a key.
 */
export default defineConfig({
  resolve: { alias },
  test: {
    include: ['packages/*/test/**/*.e2e.test.ts'],
    testTimeout: 900_000,
    hookTimeout: 300_000,
    fileParallelism: false,
    passWithNoTests: true,
  },
});