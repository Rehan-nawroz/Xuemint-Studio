#!/usr/bin/env node
import { run } from './run.js';

const code = await run(process.argv.slice(2), {
  out: (line) => {
    process.stdout.write(`${line}\n`);
  },
  err: (line) => {
    process.stderr.write(`${line}\n`);
  },
  cwd: process.cwd(),
  env: process.env,
});

process.exitCode = code;
