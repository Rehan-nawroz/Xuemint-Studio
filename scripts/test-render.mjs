#!/usr/bin/env node
/* Run the pixel render suite against the development libx264 encoder. */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const vitest = require.resolve('vitest/vitest.mjs');
const result = spawnSync(process.execPath, [vitest, 'run', '-c', 'vitest.render.config.ts'], {
  cwd: process.cwd(),
  stdio: 'inherit',
  env: { ...process.env, MINTDIT_ENCODER: 'libx264' },
});
process.exit(result.status ?? 1);
