#!/usr/bin/env node
import { startStudio, type StudioHandle } from './start.js';
import { controlPortFromArgv } from './control-server.js';

function portFrom(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`XUEMINT_STUDIO_PORT must be a port number, not "${value}".`);
  }
  return port;
}

let controlPort: number | undefined;
try {
  controlPort = controlPortFromArgv(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}

/* A chosen token lets scripts call the Studio without scraping stdout; unset keeps the random one. */
const chosenToken = process.env.XUEMINT_STUDIO_TOKEN?.trim();
const controlToken = process.env.XUEMINT_CONTROL_TOKEN?.trim();
const controlDir = process.env.XUEMINT_CONTROL_DIR?.trim();

let studio: StudioHandle;
try {
  studio = await startStudio({
    root: process.env.XUEMINT_STUDIO_ROOT ?? './studio',
    port: portFrom(process.env.XUEMINT_STUDIO_PORT),
    uiDir: process.env.XUEMINT_STUDIO_UI,
    version: process.env.npm_package_version ?? '0.0.0',
    ...(chosenToken === undefined || chosenToken === '' ? {} : { token: chosenToken }),
    ...(controlPort === undefined ? {} : { controlPort }),
    ...(controlToken === undefined || controlToken === '' ? {} : { controlToken }),
    ...(controlDir === undefined || controlDir === '' ? {} : { controlDir }),
  });
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}

process.stdout.write(`Xuemint Studio is listening at ${studio.url}?token=${encodeURIComponent(studio.token)}\n`);
if (studio.control !== undefined) {
  process.stdout.write(
    `Xuemint Studio control channel is listening at 127.0.0.1:${studio.control.port} (token file: ${studio.control.tokenFile})\n`,
  );
}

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
