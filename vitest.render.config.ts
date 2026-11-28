import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.render.test.ts'],
    testTimeout: 120_000,
    fileParallelism: false,
    passWithNoTests: true,
  },
});
