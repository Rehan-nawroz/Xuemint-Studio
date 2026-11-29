import { defineConfig } from 'vitest/config';
import { alias } from './vitest.shared.js';

export default defineConfig({
  resolve: { alias },
  test: {
    include: ['packages/*/test/**/*.render.test.ts'],
    env: { MINTDIT_ENCODER: 'libx264' },
    testTimeout: 120_000,
    fileParallelism: false,
    passWithNoTests: true,
  },
});
