import { defineConfig } from 'vitest/config';
import { alias } from './vitest.shared.js';

export default defineConfig({
  resolve: { alias },
  test: {
    include: ['packages/*/test/**/*.test.{ts,tsx}'],
    exclude: ['**/*.render.test.ts', '**/node_modules/**'],
    passWithNoTests: true,
  },
});
