#!/usr/bin/env node
import { startStudio } from './start.js';

function portFrom(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`XUEMINT_STUDIO_PORT must be a port number, not "${value}".`);
  }
  return port;
}

/* A chosen token lets scripts call the Studio without scraping stdout; unset keeps the random one. */
const chosenToken = process.env.XUEMINT_STUDIO_TOKEN?.trim();

const studio = await startStudio({
  root: process.env.XUEMINT_STUDIO_ROOT ?? './studio',
  port: portFrom(process.env.XUEMINT_STUDIO_PORT),
  uiDir: process.env.XUEMINT_STUDIO_UI,
  version: process.env.npm_package_version ?? '0.0.0',
  ...(chosenToken === undefined || chosenToken === '' ? {} : { token: chosenToken }),
});

process.stdout.write(`Xuemint Studio is listening at ${studio.url}?token=${encodeURIComponent(studio.token)}\n`);

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  await studio.close();
  process.exit(0);
}

process.on('SIGINT', () => {
  void shutdown();
});
process.on('SIGTERM', () => {
  void shutdown();
});
