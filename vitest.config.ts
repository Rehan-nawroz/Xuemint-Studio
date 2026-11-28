import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts'],
    exclude: ['**/*.render.test.ts', '**/node_modules/**'],
    passWithNoTests: true,
  },
});
